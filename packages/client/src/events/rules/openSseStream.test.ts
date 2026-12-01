import { getEventListeners } from "node:events";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import {
  MountayaBillingError,
  MountayaConfigurationError,
  MountayaConnectionError,
  MountayaForbiddenError,
  MountayaRateLimitError,
  MountayaServerError,
} from "../../core/rules/errors.js";
import type { EventStreamOutcome } from "./eventStream.js";
import { type OpenSseStreamOptions, openSseStream } from "./openSseStream.js";
import { MAX_SSE_BUFFER_CHARS, SseBufferOverflowError, type SseFrame } from "./sse.js";

/**
 * TestEvent is a minimal decoded event: this reader is vocabulary-free, so a test
 * event is just the frame's `event:` line surfaced as a `type`.
 */
interface TestEvent {
  type: string;
}

/** The operation every stream in this suite opens, as a failure names it. */
const OPERATION_ID = "getTestEvents";

/**
 * sseResponse builds an ok Response whose body streams each text as one UTF-8 chunk
 * with a `text/event-stream` content type, standing in for a producer's body.
 */
const sseResponse = (...texts: string[]): Response => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const text of texts) {
        controller.enqueue(new TextEncoder().encode(text));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream" },
    status: 200,
  });
};

/**
 * refusal builds a non-ok Response carrying the API's error envelope, one entry with its
 * code under `extensions`, where the client reads it.
 */
const refusal = (status: number, code: string, message: string): Response =>
  new Response(JSON.stringify({ errors: [{ extensions: { code }, message }] }), {
    headers: { "Content-Type": "application/json" },
    status,
  });

/**
 * withBody answers ok with `body` set on the response directly rather than handed to the
 * constructor, so a read fails with exactly the error the stream fails with, and a body a runtime
 * leaves undefined can be stood in for.
 */
const withBody = (body: unknown): Response => {
  const response = new Response(null, {
    headers: { "Content-Type": "text/event-stream" },
    status: 200,
  });
  Object.defineProperty(response, "body", { value: body });

  return response;
};

/**
 * breakingOff streams `text` as one read and then fails the next read with `error`, standing in
 * for a connection that drops mid-stream.
 */
const breakingOff = (text: string, error: Error): ReadableStream<Uint8Array> => {
  let pulls = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (pulls === 1) {
        controller.enqueue(new TextEncoder().encode(text));
      } else {
        controller.error(error);
      }
    },
  });
};

/** decodeEvent surfaces each frame's `event:` line as a typed event, or null to skip. */
const decodeEvent = (frame: SseFrame): TestEvent | null =>
  frame.event ? { type: frame.event } : null;

/** applyAuth folds a session-cookie strategy in, so a test can assert it is threaded through. */
const applyAuth = (init: RequestInit): RequestInit => ({ ...init, credentials: "include" });

/** fakeFetch wraps a response factory in a vi.fn typed with the fetch signature. */
const fakeFetch = (respond: () => Response) =>
  vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(respond()));

/**
 * abortableFetch is a fetch that never answers on its own and rejects with the real fetch's
 * AbortError once its signal aborts, so the only way a request it hands out settles is the
 * teardown under test. `requests` keeps each one, in call order.
 *
 * A teardown test awaits the request's rejection rather than a timer. The reader awaited the
 * request before the test did, so the reader's catch runs first, and once the rejection reaches
 * the test any callback that catch was going to fire has fired. A teardown that stopped aborting
 * then fails the test instead of leaving a request that never answers and callbacks that never
 * fire, which reads exactly like a teardown that worked.
 */
const abortableFetch = () => {
  const requests: Promise<Response>[] = [];
  const doFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("Aborted", "AbortError")),
      );
    });
    requests.push(request);

    return request;
  });

  return { doFetch, requests };
};

/**
 * Settled is how one open ended: the outcome it closed with, or the error it failed with, and
 * the signal its request was made under.
 */
type Settled =
  | { readonly outcome: EventStreamOutcome; readonly signal: AbortSignal | undefined }
  | { readonly error: unknown; readonly signal: AbortSignal | undefined };

/**
 * settle opens one stream over `respond` and resolves once it closes or fails, with the signal
 * the request carried, so a case can assert what the stream did to its connection.
 */
const settle = (
  respond: () => Response | Promise<Response>,
  options: Partial<OpenSseStreamOptions<TestEvent>> = {},
): Promise<Settled> => {
  let signal: AbortSignal | undefined;
  const doFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;

    return respond();
  });

  return new Promise<Settled>((resolve) => {
    openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: doFetch as unknown as typeof fetch,
      onClose: (outcome) => resolve({ outcome, signal }),
      onError: (error) => resolve({ error, signal }),
      onFrame: () => false,
      operationId: OPERATION_ID,
      url: "https://api.test/stream",
      ...options,
    });
  });
};

/** failureOf reads the error a settled open failed with, failing the case when it closed. */
const failureOf = (settled: Settled): unknown => {
  if (!("error" in settled)) {
    throw new Error(`expected the open to fail; it closed ${settled.outcome}`);
  }

  return settled.error;
};

describe("opening an SSE stream", () => {
  test("decodes each frame through onFrame and closes with the read outcome", async () => {
    const events: Array<{ id: string | undefined; type: string }> = [];
    let outcome: EventStreamOutcome | undefined;
    const fetchImpl = fakeFetch(() =>
      sseResponse("id: 1\nevent: alpha\ndata: {}\n\nid: 2\nevent: beta\ndata: {}\n\n"),
    );

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: fetchImpl as unknown as typeof fetch,
        onClose: (result) => {
          outcome = result;
          resolve();
        },
        onFrame: (event, id) => {
          events.push({ id, type: event.type });

          return false;
        },
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://api.test/stream");
    expect(new Headers(init?.headers).get("Accept")).toBe("text/event-stream");
    expect(init?.credentials).toBe("include");
    expect(events).toEqual([
      { id: "1", type: "alpha" },
      { id: "2", type: "beta" },
    ]);
    // The body closed on its own with no stop request, so the outcome is `ended`.
    expect(outcome).toBe("ended");
  });

  test("stops the read on a terminal frame and reports the stopped outcome", async () => {
    const seen: string[] = [];
    let outcome: EventStreamOutcome | undefined;
    const fetchImpl = fakeFetch(() =>
      sseResponse(
        "id: 1\nevent: progress\ndata: {}\n\n" +
          "id: 2\nevent: final\ndata: {}\n\n" +
          "id: 3\nevent: progress\ndata: {}\n\n",
      ),
    );

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: fetchImpl as unknown as typeof fetch,
        onClose: (result) => {
          outcome = result;
          resolve();
        },
        // Awaiting exercises the backpressure path a terminal-aware caller uses: the
        // next frame is pulled only once the handler settles.
        onFrame: async (event) => {
          seen.push(event.type);
          await Promise.resolve();

          return event.type === "final";
        },
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    // The frame after `final` is never delivered: the read stops the moment onFrame
    // returns true, and the outcome is `stopped`.
    expect(seen).toEqual(["progress", "final"]);
    expect(outcome).toBe("stopped");
  });

  test("sets Last-Event-ID from the resume position", async () => {
    const fetchImpl = fakeFetch(() => sseResponse("id: 6\nevent: alpha\ndata: {}\n\n"));

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: fetchImpl as unknown as typeof fetch,
        lastEventId: "5",
        onClose: () => resolve(),
        onFrame: () => false,
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    const [, init] = fetchImpl.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("Last-Event-ID")).toBe("5");
  });

  test("sends a resume position that is a number as the text a header carries", async () => {
    // Typed as a string, and still whatever a caller outside the compiler passed: a position a
    // host kept as a number names the same frame, and the header carries it as its digits.
    const fetchImpl = fakeFetch(() => sseResponse("id: 18\nevent: alpha\ndata: {}\n\n"));
    const failures: unknown[] = [];

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: fetchImpl as unknown as typeof fetch,
        // A caller outside the compiler: the member is typed as a string.
        lastEventId: 17 as unknown as string,
        onClose: () => resolve(),
        onError: (error) => {
          failures.push(error);
          resolve();
        },
        onFrame: () => false,
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    expect(failures).toEqual([]);
    const [, init] = fetchImpl.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("Last-Event-ID")).toBe("17");
  });

  test("skips a frame that decodes to null and keeps reading", async () => {
    const seen: string[] = [];
    const fetchImpl = fakeFetch(() =>
      sseResponse(
        "id: 1\nevent: alpha\ndata: {}\n\n" +
          "id: 2\nevent: skip\ndata: {}\n\n" +
          "id: 3\nevent: beta\ndata: {}\n\n",
      ),
    );

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        // A `skip` frame decodes to null, so the reader drops it and reads on.
        decode: (frame) => (frame.event === "skip" ? null : { type: frame.event }),
        doFetch: fetchImpl as unknown as typeof fetch,
        onClose: () => resolve(),
        onFrame: (event) => {
          seen.push(event.type);

          return false;
        },
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    expect(seen).toEqual(["alpha", "beta"]);
  });

  test("hands an unnumbered frame to onFrame with no id rather than an empty string", async () => {
    // An ephemeral frame carries no `id:` line. The id is the caller's resume
    // cursor, so an absent one must read as absent: an empty string passed back
    // as Last-Event-ID would ask the server to resume from position "".
    const ids: (string | undefined)[] = [];
    const fetchImpl = fakeFetch(() =>
      sseResponse("event: alpha\ndata: {}\n\nid: 2\nevent: beta\ndata: {}\n\n"),
    );

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: fetchImpl as unknown as typeof fetch,
        onClose: () => resolve(),
        onFrame: (_event, id) => {
          ids.push(id);

          return false;
        },
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    expect(ids).toEqual([undefined, "2"]);
  });

  test("hands onLastEventId a position no frame carries, and a cleared one as absent", async () => {
    // `id: 7` alone dispatches no frame. The empty id the next read carries clears the position,
    // which the frame's id cannot say, since an absent id reads the same.
    const positions: Array<string | undefined> = [];

    await settle(() => sseResponse("id: 7\n\n", "id:\nevent: alpha\ndata: {}\n\n"), {
      onLastEventId: (lastEventId) => {
        positions.push(lastEventId);
      },
    });

    expect(positions).toEqual(["7", undefined]);
  });

  test("hands onLastEventId an empty id that opens a resumed stream, as absent", async () => {
    // The stream resumes from `5`, which the caller's cursor still holds. Its first record clears
    // that position, so the next reopen sends none.
    const positions: Array<string | undefined> = [];

    await settle(() => sseResponse("id:\n\n", "event: alpha\ndata: {}\n\n"), {
      lastEventId: "5",
      onLastEventId: (lastEventId) => {
        positions.push(lastEventId);
      },
    });

    expect(positions).toEqual([undefined]);
  });
});

describe("an SSE stream that fails", () => {
  test("raises the error a request with the same refusal raises, naming the operation, and never closes", async () => {
    const error = failureOf(await settle(() => refusal(403, "FORBIDDEN", "Access is forbidden.")));

    expect(error).toBeInstanceOf(MountayaForbiddenError);
    expect((error as MountayaForbiddenError).status).toBe(403);
    expect((error as MountayaForbiddenError).code).toBe("FORBIDDEN");
    expect((error as MountayaForbiddenError).message).toMatch(
      /^getTestEvents: 403 FORBIDDEN Access is forbidden\. Check/,
    );
  });

  test("reads the refusal's first entry, so a 402 reports the agreement's code", async () => {
    // The class a request's 402 raises, carrying the code the entry names.
    const error = failureOf(
      await settle(() =>
        refusal(402, "PAYMENT_REQUIRED", "Map Studio is not part of the organization's agreement."),
      ),
    );

    expect(error).toBeInstanceOf(MountayaBillingError);
    expect((error as MountayaBillingError).code).toBe("PAYMENT_REQUIRED");
  });

  test("classifies a bodiless refusal by its status, naming the operation", async () => {
    const error = failureOf(await settle(() => new Response(null, { status: 500 })));

    expect(error).toBeInstanceOf(MountayaServerError);
    expect((error as MountayaServerError).message).toBe("getTestEvents: 500");
  });

  test("carries the wait a refusal's Retry-After asks for", async () => {
    const error = failureOf(
      await settle(
        () =>
          new Response(
            JSON.stringify({
              errors: [{ extensions: { code: "RATE_LIMITED" }, message: "Slow." }],
            }),
            { headers: { "Retry-After": "30" }, status: 429 },
          ),
      ),
    );

    expect(error).toBeInstanceOf(MountayaRateLimitError);
    expect((error as MountayaRateLimitError).retryAfter).toBe(30);
    expect((error as MountayaRateLimitError).code).toBe("RATE_LIMITED");
  });

  test("fails a refused open whose body never ends, once the wait for it runs out, by its status", async () => {
    // Something on the network path can answer with headers and then stall. A refusal waited on
    // without end never reaches onError, and a caller that reopens on a failure never reopens.
    const errors: unknown[] = [];
    let cancelled = false;
    const stalled = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: (async () => new Response(stalled, { status: 503 })) as typeof fetch,
        onError: (error) => {
          errors.push(error);
        },
        onFrame: () => false,
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });

      // Well past the few seconds a refusal's body is waited on.
      await vi.advanceTimersByTimeAsync(60_000);
    } finally {
      vi.useRealTimers();
    }

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).toBeInstanceOf(MountayaServerError);
    expect((errors[0] as MountayaServerError).message).toBe("getTestEvents: 503");
    expect(cancelled).toBe(true);
  });

  test("reads a refusal's body no further than an error envelope needs, and lets the rest go", async () => {
    // A body that never stops would otherwise be held whole before the refusal is classified.
    // The API's envelope is a few entries long, so a body past that bound comes from something
    // answering in the API's place, and the status alone classifies it.
    const chunk = new Uint8Array(16 * 1024).fill(0x20);
    const size = 4 * 1024 * 1024;
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
      pull(controller) {
        if (pulled >= size) {
          controller.close();

          return;
        }

        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });

    const error = failureOf(await settle(() => new Response(body, { status: 503 })));

    expect(error).toBeInstanceOf(MountayaServerError);
    expect(pulled).toBeLessThan(size);
    expect(cancelled).toBe(true);
  });

  test("classifies a refusal past the statuses a Response can be built with by its status alone", async () => {
    // A runtime hands back whatever status a server sent, 600 and past included, and reading the
    // refusal must not fail on it outside the client's family.
    const error = failureOf(
      await settle(() => {
        const response = refusal(500, "INTERNAL", "Something broke.");
        Object.defineProperty(response, "status", { value: 600 });

        return response;
      }),
    );

    expect(error).toBeInstanceOf(MountayaServerError);
    expect((error as MountayaServerError).status).toBe(600);
  });

  test("reports an ok answer with no body as a connection failure rather than a refusal or a close", async () => {
    // The contract answers a stream open with a body, so an ok answer with none (a 204) comes from
    // something on the network path. It is not a refusal, and read as one it would carry a status
    // no remedy matches. No runtime failure lies behind it, so it carries no cause.
    const error = failureOf(await settle(() => new Response(null, { status: 204 })));

    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect((error as MountayaConnectionError).message).toMatch(/^getTestEvents: the 204 answer/);
    expect((error as MountayaConnectionError).cause).toBeUndefined();
  });

  test("refuses a runtime whose fetch hands back no body to stream", async () => {
    // A runtime whose fetch buffers every body exposes none to read as it arrives, and every
    // reopen meets the same runtime, so the failure is configuration and final.
    const error = failureOf(await settle(() => withBody(undefined)));

    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect((error as MountayaConfigurationError).message).toMatch(
      /^getTestEvents: .*Pass a fetch that streams response bodies/,
    );
  });

  test("reports a network failure at open as a connection failure naming the operation", async () => {
    // The runtime rejects a failed fetch with a TypeError, outside the family a caller catches,
    // and a session that gives up on the stream reports what the stream failed with.
    const cause = new TypeError("fetch failed");

    const error = failureOf(
      await settle(() => {
        throw cause;
      }),
    );

    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect((error as MountayaConnectionError).message).toMatch(/^getTestEvents: /);
    expect((error as MountayaConnectionError).cause).toBe(cause);
  });

  test("passes a failure the fetch raised from inside the family through as it is", async () => {
    // A fetch wrapped by a layer on this package, a second copy of it included, can refuse with
    // one of its errors, which a caller classifies by name. Wrapped, it would read as a network
    // failure worth reopening.
    const refused = new MountayaConfigurationError("getTestEvents: refused before the open");

    const error = failureOf(
      await settle(() => {
        throw refused;
      }),
    );

    expect(error).toBe(refused);
  });

  test("reports a body that breaks off mid-read as a connection failure naming the operation", async () => {
    const cause = new TypeError("terminated");
    const seen: string[] = [];

    const error = failureOf(
      await settle(() => withBody(breakingOff("event: alpha\ndata: {}\n\n", cause)), {
        onFrame: (event) => {
          seen.push(event.type);

          return false;
        },
      }),
    );

    expect(seen).toEqual(["alpha"]);
    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect((error as MountayaConnectionError).message).toMatch(/^getTestEvents: /);
    expect((error as MountayaConnectionError).cause).toBe(cause);
  });

  test("hands a fault applyAuth throws to onError as it was thrown, and opens nothing", async () => {
    // applyAuth is the caller's seam, so what it throws is the caller's answer, never a request
    // that failed on the network.
    const fault = new TypeError("Cannot read properties of undefined (reading 'credential')");
    const doFetch = vi.fn(async () => sseResponse("event: alpha\ndata: {}\n\n"));

    const error = await new Promise<unknown>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth: () => {
          throw fault;
        },
        decode: decodeEvent,
        doFetch: doFetch as unknown as typeof fetch,
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => false,
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    expect(error).toBe(fault);
    expect(doFetch).not.toHaveBeenCalled();
  });

  test("hands a fault of decode or onFrame to onError as it was thrown", async () => {
    // The caller's own fault is not the connection's, so it is never rewrapped as one.
    const fault = new TypeError("Cannot read properties of undefined (reading 'type')");

    const fromDecode = failureOf(
      await settle(() => sseResponse("event: alpha\ndata: {}\n\n"), {
        decode: () => {
          throw fault;
        },
      }),
    );
    const fromFrame = failureOf(
      await settle(() => sseResponse("event: alpha\ndata: {}\n\n"), {
        onFrame: () => {
          throw fault;
        },
      }),
    );

    expect(fromDecode).toBe(fault);
    expect(fromFrame).toBe(fault);
  });

  test("hands a fault onLastEventId throws to onError as it was thrown", async () => {
    // The position is reported from inside the read, so a fault of the caller's there would
    // otherwise read as the connection breaking off under it.
    const fault = new TypeError("Cannot read properties of undefined (reading 'cursor')");

    const error = failureOf(
      await settle(() => sseResponse("id: 7\n\n"), {
        onLastEventId: () => {
          throw fault;
        },
      }),
    );

    expect(error).toBe(fault);
  });

  test("surfaces a producer that never terminates a frame through onError, never onClose", async () => {
    // The frame parser refuses to buffer without bound, so a body that streams past
    // its cap with no blank line faults the read. It reaches the caller as an error,
    // the path a consumer classifies, and reconnects or gives up on, rather than as
    // a close, which a consumer reads as a healthy stream the server cycled.
    const error = failureOf(await settle(() => sseResponse("x".repeat(MAX_SSE_BUFFER_CHARS + 1))));

    expect(error).toBeInstanceOf(SseBufferOverflowError);
  });

  test("names the stream's operation in the overflow it hands on, keeping the class and the limit", async () => {
    // The parser knows no operation, so what it throws names none. A reader of a log holding
    // several streams has to be told which one met a producer that never ends a record.
    const error = failureOf(await settle(() => sseResponse("x".repeat(MAX_SSE_BUFFER_CHARS + 1))));

    expect(error).toBeInstanceOf(SseBufferOverflowError);
    expect((error as SseBufferOverflowError).name).toBe("SseBufferOverflowError");
    expect((error as SseBufferOverflowError).limit).toBe(MAX_SSE_BUFFER_CHARS);
    expect((error as SseBufferOverflowError).message).toBe(
      `${OPERATION_ID}: sse frame parser: unterminated frame exceeded ${MAX_SSE_BUFFER_CHARS} characters. The producer never ended the record, and a reopen meets it again.`,
    );
    // What the parser threw travels as the cause.
    expect((error as SseBufferOverflowError).cause).toBeInstanceOf(SseBufferOverflowError);
    expect(((error as SseBufferOverflowError).cause as Error).message).toBe(
      `sse frame parser: unterminated frame exceeded ${MAX_SSE_BUFFER_CHARS} characters`,
    );
  });
});

describe("the connection behind an SSE stream", () => {
  test.each([
    ["a terminal frame stops the read", sseResponse, "event: final\ndata: {}\n\n"],
    ["the body ends", sseResponse, "event: alpha\ndata: {}\n\n"],
  ] as const)("closes once %s, before onClose", async (_label, respond, text) => {
    // A stopped read leaves the body mid-stream, and the socket under it stays open until the
    // request is aborted, which no caller of a closed stream thinks to do.
    let abortedAtClose: boolean | undefined;
    let signal: AbortSignal | undefined;

    await new Promise<void>((resolve) => {
      openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          signal = init?.signal ?? undefined;

          return respond(text);
        }) as typeof fetch,
        onClose: () => {
          abortedAtClose = signal?.aborted;
          resolve();
        },
        onFrame: (event) => event.type === "final",
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    expect(abortedAtClose).toBe(true);
  });

  test.each([
    ["onFrame throws", () => sseResponse("event: alpha\ndata: {}\n\n"), true],
    [
      "a producer passes the parser's cap",
      () => sseResponse("x".repeat(MAX_SSE_BUFFER_CHARS + 1)),
      false,
    ],
    ["the open is refused", () => new Response(null, { status: 503 }), false],
  ] as const)("closes when %s", async (_label, respond, throwsFromFrame) => {
    const settled = await settle(respond, {
      onFrame: () => {
        if (throwsFromFrame) {
          throw new Error("the handler failed");
        }

        return false;
      },
    });

    expect("error" in settled).toBe(true);
    expect(settled.signal?.aborted).toBe(true);
  });

  test.each([
    ["the stream ends", () => sseResponse("event: alpha\ndata: {}\n\n")],
    ["the stream fails", () => new Response(null, { status: 503 })],
  ] as const)("holds no listener on a caller's signal once %s", async (_label, respond) => {
    // One signal a host opens every stream under outlives each of them, and a listener left on
    // it keeps that stream's reader, handlers and everything they reach.
    const caller = new AbortController();

    await settle(respond, { signal: caller.signal });

    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  test("holds no listener on a caller's signal once the returned close tears the stream down", async () => {
    const caller = new AbortController();
    const { doFetch, requests } = abortableFetch();

    const close = openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: doFetch as unknown as typeof fetch,
      onFrame: () => false,
      operationId: OPERATION_ID,
      signal: caller.signal,
      url: "https://api.test/stream",
    });

    await vi.waitFor(() => expect(doFetch).toHaveBeenCalledOnce());
    close();
    await expect(requests[0]).rejects.toThrow("Aborted");

    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  test("delivers no further frame, and fires neither callback, once the caller closes it while a frame is handled", async () => {
    // Both frames arrive in one read, so the second is already parsed when the caller tears the
    // stream down from inside the first. The body is set on the response directly, so the
    // teardown's abort does not reach it and only the reader decides whether the second is read.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode("event: alpha\ndata: {}\n\nevent: beta\ndata: {}\n\n"),
        );
        controller.close();
      },
    });
    const seen: string[] = [];
    let closed = false;
    let errored = false;

    const close = openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: (async () => withBody(body)) as typeof fetch,
      onClose: () => {
        closed = true;
      },
      onError: () => {
        errored = true;
      },
      onFrame: (event) => {
        seen.push(event.type);
        close();

        return false;
      },
      operationId: OPERATION_ID,
      url: "https://api.test/stream",
    });

    // The reader holds the body's lock from the first frame until the read is over.
    await vi.waitFor(() => expect(seen).toEqual(["alpha"]));
    await vi.waitFor(() => expect(body.locked).toBe(false));

    expect(seen).toEqual(["alpha"]);
    expect(closed).toBe(false);
    expect(errored).toBe(false);
  });

  test("reports no position once the caller closes it while the read's last frame is handled", async () => {
    // The record naming `2` ends in the same read as the frame, so its position is reported once
    // the frame is handled, and by then the caller has torn the stream down from inside it.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("id: 1\nevent: alpha\ndata: {}\n\nid: 2\n\n"));
        controller.close();
      },
    });
    const seen: string[] = [];
    const positions: Array<string | undefined> = [];

    const close = openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: (async () => withBody(body)) as typeof fetch,
      onFrame: (event) => {
        seen.push(event.type);
        close();

        return false;
      },
      onLastEventId: (lastEventId) => {
        positions.push(lastEventId);
      },
      operationId: OPERATION_ID,
      url: "https://api.test/stream",
    });

    // The reader holds the body's lock until the read is over, the position's report included.
    await vi.waitFor(() => expect(seen).toEqual(["alpha"]));
    await vi.waitFor(() => expect(body.locked).toBe(false));

    expect(positions).toEqual([]);
  });

  test("the returned close tears the open stream down and fires neither callback", async () => {
    // The returned close is the caller's own teardown, equivalent to an external
    // abort: it aborts the in-flight fetch and the body read, and settles
    // silently rather than reporting the teardown back as a fault.
    const { doFetch, requests } = abortableFetch();

    let closed = false;
    let errored = false;
    const close = openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: doFetch as unknown as typeof fetch,
      onClose: () => {
        closed = true;
      },
      onError: () => {
        errored = true;
      },
      onFrame: () => false,
      operationId: OPERATION_ID,
      url: "https://api.test/stream",
    });

    await vi.waitFor(() => expect(doFetch).toHaveBeenCalledOnce());
    close();
    await expect(requests[0]).rejects.toThrow("Aborted");

    expect(closed).toBe(false);
    expect(errored).toBe(false);
  });

  test("the returned close is inert once the stream has closed", async () => {
    let closes = 0;
    let errors = 0;

    const close = await new Promise<() => void>((resolve) => {
      const handle = openSseStream<TestEvent>({
        applyAuth,
        decode: decodeEvent,
        doFetch: (async () => sseResponse("event: alpha\ndata: {}\n\n")) as typeof fetch,
        onClose: () => {
          closes += 1;
          resolve(handle);
        },
        onError: () => {
          errors += 1;
        },
        onFrame: () => false,
        operationId: OPERATION_ID,
        url: "https://api.test/stream",
      });
    });

    close();
    await Promise.resolve();

    expect(closes).toBe(1);
    expect(errors).toBe(0);
  });

  test("an already-aborted signal opens nothing and fires neither callback", async () => {
    // A caller that tears down between building the options and opening the stream must not
    // leave a live read behind, and has nothing to authenticate: the credential is not read (a
    // session token held as a function is not called) and no request is made.
    const controller = new AbortController();
    controller.abort();

    const fetchImpl = vi.fn(async () => sseResponse("id: 1\nevent: alpha\ndata: {}\n\n"));
    const authenticate = vi.fn(applyAuth);

    let closed = false;
    let errored = false;
    let framed = false;
    const close = openSseStream<TestEvent>({
      applyAuth: authenticate,
      decode: decodeEvent,
      doFetch: fetchImpl as unknown as typeof fetch,
      onClose: () => {
        closed = true;
      },
      onError: () => {
        errored = true;
      },
      onFrame: () => {
        framed = true;

        return false;
      },
      operationId: OPERATION_ID,
      signal: controller.signal,
      url: "https://api.test/stream",
    });

    // The read is driven on a microtask, so what it would have done has been done by now.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    expect(typeof close).toBe("function");
    expect(authenticate).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(closed).toBe(false);
    expect(errored).toBe(false);
    expect(framed).toBe(false);
  });

  test.each([
    ["a character outside Latin-1", "\u20ac1"],
    ["a line break", "17\n18"],
    [
      "a control character, which the runtime's own Headers holds and a request refuses",
      "17\u000118",
    ],
  ])(
    "hands a lastEventId holding %s to onError as a failed open, and still returns its close",
    async (_what, lastEventId) => {
      // No request header carries it. Thrown out of the call itself, where the header is set,
      // it would escape the one channel a caller reads a failed open from, before the close
      // exists; and sent, a position the request is refused for would read as the connection
      // failing, which a caller reopens on.
      const fetchImpl = vi.fn(async () => sseResponse("id: 1\nevent: alpha\ndata: {}\n\n"));
      let close: (() => void) | undefined;

      const error = await new Promise<unknown>((resolve) => {
        close = openSseStream<TestEvent>({
          applyAuth,
          decode: decodeEvent,
          doFetch: fetchImpl as unknown as typeof fetch,
          lastEventId,
          onClose: () => resolve(undefined),
          onError: resolve,
          onFrame: () => false,
          operationId: OPERATION_ID,
          url: "https://api.test/stream",
        });
      });

      expect(typeof close).toBe("function");
      expect(error).toBeInstanceOf(MountayaConfigurationError);
      expect((error as Error).message).toBe(
        `${OPERATION_ID}: lastEventId holds a character no request header carries, so the stream cannot be resumed from it. Pass the position the stream named, as it named it, or leave it out to read from the start.`,
      );
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  test("an external abort tears the open stream down and fires neither callback", async () => {
    const controller = new AbortController();
    // The fetch never resolves on its own; it rejects only when its signal aborts,
    // modelling the real fetch's AbortError so the catch sees the caller's teardown.
    const { doFetch, requests } = abortableFetch();

    let closed = false;
    let errored = false;
    openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: doFetch as unknown as typeof fetch,
      onClose: () => {
        closed = true;
      },
      onError: () => {
        errored = true;
      },
      onFrame: () => false,
      operationId: OPERATION_ID,
      signal: controller.signal,
      url: "https://api.test/stream",
    });

    await vi.waitFor(() => expect(doFetch).toHaveBeenCalledOnce());
    controller.abort();
    // The rejected fetch settles through the catch, which swallows a self-abort, before the
    // rejection reaches here.
    await expect(requests[0]).rejects.toThrow("Aborted");

    expect(closed).toBe(false);
    expect(errored).toBe(false);
  });
});

/**
 * STALL_WINDOW_MS is the silence the reader tolerates before it gives a stream up, which the
 * module states once and this suite pins: three of the heartbeat intervals the API writes to every
 * live stream.
 */
const STALL_WINDOW_MS = 45_000;

/**
 * RETENTION_CHUNKS is how many chunks the retention case reads while its stream stays open:
 * enough that a few bytes kept per chunk outgrow what a collection leaves behind by chance.
 */
const RETENTION_CHUNKS = 40_000;

/**
 * RETAINED_BYTES_PER_CHUNK bounds how far the heap may grow per chunk read, averaged over
 * {@link RETENTION_CHUNKS}: well above what a collection leaves behind by chance, and well below
 * what a promise reaction kept per chunk costs with the functions it holds.
 */
const RETAINED_BYTES_PER_CHUNK = 64;

/**
 * heldOpen answers ok with a body the case writes to by hand and never closes on its own: nothing
 * arrives that the case did not send, so a case can hold the stream silent for as long as it likes.
 */
const heldOpen = () => {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
    start(streamController) {
      controller = streamController;
    },
  });

  return {
    cancelled: () => cancelled,
    end: () => controller?.close(),
    response: new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
      status: 200,
    }),
    write: (text: string) => controller?.enqueue(new TextEncoder().encode(text)),
  };
};

/**
 * Outcome records what one open reported: each frame's type, the outcome it closed with, and the
 * errors it failed with.
 */
interface Outcome {
  closed: EventStreamOutcome[];
  errors: unknown[];
  frames: string[];
}

/**
 * openWatched opens one stream over `doFetch`, recording what it reports into the returned
 * {@link Outcome}, and returns the close too.
 */
const openWatched = (
  doFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  options: Partial<OpenSseStreamOptions<TestEvent>> = {},
): Outcome & { close: () => void } => {
  const outcome: Outcome = { closed: [], errors: [], frames: [] };
  const close = openSseStream<TestEvent>({
    applyAuth,
    decode: decodeEvent,
    doFetch: doFetch as typeof fetch,
    onClose: (closed) => {
      outcome.closed.push(closed);
    },
    onError: (error) => {
      outcome.errors.push(error);
    },
    onFrame: (event) => {
      outcome.frames.push(event.type);

      return false;
    },
    operationId: OPERATION_ID,
    url: "https://api.test/stream",
    ...options,
  });

  return { ...outcome, close };
};

describe("an SSE stream the network leaves waiting", () => {
  // A request whose answer never comes, and a connection a proxy or a sleeping network left
  // half-open, fail nothing and close nothing: a reader waiting on either waits for as long as
  // the page is open, and a caller that reopens on a failure never reopens. Every wait on the
  // network is bounded, so each one ends as a connection failure the caller recovers from.

  afterEach(() => {
    vi.useRealTimers();
  });

  test("gives an open up once timeoutMs passes with no response, naming the wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { doFetch, requests } = abortableFetch();
    const watched = openWatched(doFetch, { timeoutMs: 1_000 });

    await vi.advanceTimersByTimeAsync(999);
    expect(watched.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    // The request is let go, and the failure says what ran out.
    await expect(requests[0]).rejects.toThrow("Aborted");
    await vi.waitFor(() => expect(watched.errors).toHaveLength(1));
    expect(watched.errors[0]).toBeInstanceOf(MountayaConnectionError);
    expect((watched.errors[0] as MountayaConnectionError).message).toBe(
      "getTestEvents: no response within 1000 ms. Raise timeoutMs for a stream that is slow to answer, or check the network path to the API.",
    );
    expect(watched.closed).toEqual([]);
  });

  test("bounds an open by the stall window when it is given no timeoutMs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { doFetch, requests } = abortableFetch();
    const watched = openWatched(doFetch);

    await vi.advanceTimersByTimeAsync(STALL_WINDOW_MS - 1);
    expect(watched.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    await expect(requests[0]).rejects.toThrow("Aborted");
    await vi.waitFor(() => expect(watched.errors).toHaveLength(1));
    expect(watched.errors[0]).toBeInstanceOf(MountayaConnectionError);
    expect((watched.errors[0] as MountayaConnectionError).message).toBe(
      `getTestEvents: no response within ${STALL_WINDOW_MS} ms. Check the network path to the API.`,
    );
  });

  test("gives a stream up once it goes silent for the stall window, and lets its connection go", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = heldOpen();
    let signal: AbortSignal | undefined;
    const watched = openWatched(async (_input, init) => {
      signal = init?.signal ?? undefined;

      return stream.response;
    });

    stream.write("event: first\ndata: {}\n\n");
    await vi.advanceTimersByTimeAsync(STALL_WINDOW_MS - 1);
    expect(watched.frames).toEqual(["first"]);
    expect(watched.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    await vi.waitFor(() => expect(watched.errors).toHaveLength(1));
    expect(watched.errors[0]).toBeInstanceOf(MountayaConnectionError);
    expect((watched.errors[0] as MountayaConnectionError).message).toBe(
      `getTestEvents: the stream went silent for ${STALL_WINDOW_MS} ms, past the heartbeat every live stream carries. Reopen it from the last position it named, and check the network path to the API if it keeps going silent.`,
    );
    expect(watched.closed).toEqual([]);
    // The request is aborted, which is what lets a fetch's connection go, and the body is let
    // go as well; it stays its opener's to cancel.
    expect(signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(stream.response.body?.locked).toBe(false));
    expect(stream.cancelled()).toBe(false);
  });

  test("keeps a quiet stream that carries its heartbeat", async () => {
    // A run waiting on its reader's next message sends no event for minutes, and the API writes
    // a comment down the connection meanwhile. A comment is what a live connection sounds like,
    // so it holds the stream open though it dispatches nothing.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = heldOpen();
    const watched = openWatched(async () => stream.response);

    for (let beat = 0; beat < 12; beat += 1) {
      await vi.advanceTimersByTimeAsync(15_000);
      stream.write(": heartbeat\n\n");
    }

    expect(watched.errors).toEqual([]);

    stream.write("event: after\ndata: {}\n\n");
    stream.end();
    await vi.waitFor(() => expect(watched.closed).toEqual(["ended"]));
    expect(watched.frames).toEqual(["after"]);
    expect(watched.errors).toEqual([]);
  });

  test("keeps nothing per chunk it reads for as long as the stream stays open", async () => {
    // A stream stays open for a whole conversation, with a chunk per streamed token and one per
    // heartbeat, so whatever a read keeps past its chunk grows for as long as the stream does.
    // The collector is the runtime's own, which a test reaches through V8's flags.
    setFlagsFromString("--expose-gc");
    const collectGarbage = runInNewContext("gc") as () => void;
    const heapAfterCollection = (): number => {
      collectGarbage();

      return process.memoryUsage().heapUsed;
    };

    let source: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        source = controller;
      },
    });
    let positions = 0;
    const watched = openWatched(
      async () =>
        new Response(body, { headers: { "Content-Type": "text/event-stream" }, status: 200 }),
      {
        onLastEventId: () => {
          positions += 1;
        },
      },
    );

    // Each chunk names a position of its own and dispatches nothing, so the count of positions
    // says how many chunks the read has taken in, and the case keeps nothing of any of them.
    const encoder = new TextEncoder();
    const readChunks = async (count: number): Promise<void> => {
      const target = positions + count;
      for (let chunk = positions + 1; chunk <= target; chunk += 1) {
        source?.enqueue(encoder.encode(`id: ${chunk}\n\n`));
      }

      await vi.waitFor(() => expect(positions).toBe(target), { timeout: 10_000 });
    };

    // A first batch pays for what the first reads compile and allocate once.
    await readChunks(5_000);
    const before = heapAfterCollection();
    await readChunks(RETENTION_CHUNKS);
    const kept = heapAfterCollection() - before;

    expect(
      kept / RETENTION_CHUNKS,
      `${kept} bytes kept over ${RETENTION_CHUNKS} chunks`,
    ).toBeLessThan(RETAINED_BYTES_PER_CHUNK);
    expect(watched.errors).toEqual([]);

    source?.close();
    await vi.waitFor(() => expect(watched.closed).toEqual(["ended"]));
  }, 30_000);

  test("never counts the time its caller holds a frame as silence", async () => {
    // A frame handler that waits (on a person approving a tool, say) holds the read, so nothing
    // is read meanwhile whatever the network does. That wait is the caller's, not the stream's.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = heldOpen();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const frames: string[] = [];
    const errors: unknown[] = [];
    const closed: EventStreamOutcome[] = [];

    openSseStream<TestEvent>({
      applyAuth,
      decode: decodeEvent,
      doFetch: (async () => stream.response) as typeof fetch,
      onClose: (outcome) => {
        closed.push(outcome);
      },
      onError: (error) => {
        errors.push(error);
      },
      onFrame: async (event) => {
        frames.push(event.type);
        if (event.type === "ask") {
          await held;
        }

        return false;
      },
      operationId: OPERATION_ID,
      url: "https://api.test/stream",
    });

    stream.write("event: ask\ndata: {}\n\n");
    await vi.advanceTimersByTimeAsync(3 * STALL_WINDOW_MS);
    expect(errors).toEqual([]);

    stream.write("event: answered\ndata: {}\n\n");
    stream.end();
    release();

    await vi.waitFor(() => expect(closed).toEqual(["ended"]));
    expect(frames).toEqual(["ask", "answered"]);
    expect(errors).toEqual([]);
  });

  test("leaves no timer behind once its caller closes it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = heldOpen();
    const watched = openWatched(async () => stream.response);

    stream.write("event: first\ndata: {}\n\n");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(watched.frames).toEqual(["first"]);

    // The body's fetch does not tie it to the request's signal, so only the reader's own hold on
    // the abort ends the wait still pending on it.
    watched.close();
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.getTimerCount()).toBe(0);
    expect(stream.response.body?.locked).toBe(false);
    expect(stream.cancelled()).toBe(false);
    expect(watched.errors).toEqual([]);
    expect(watched.closed).toEqual([]);
  });

  test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])(
    "refuses a timeoutMs of %s before it opens anything",
    async (timeoutMs) => {
      const doFetch = fakeFetch(() => sseResponse());
      const watched = openWatched(doFetch, { timeoutMs });

      await vi.waitFor(() => expect(watched.errors).toHaveLength(1));
      expect(watched.errors[0]).toBeInstanceOf(MountayaConfigurationError);
      expect((watched.errors[0] as MountayaConfigurationError).message).toMatch(
        /^getTestEvents: timeoutMs is .+; pass a whole number of milliseconds from 1 to 2147483647, or leave it out/,
      );
      expect(doFetch).not.toHaveBeenCalled();
    },
  );
});
