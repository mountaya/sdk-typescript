import { describe, expect, it, vi } from "vite-plus/test";

import {
  MountayaApiError,
  MountayaBillingError,
  MountayaConnectionError,
  MountayaError,
  MountayaNotFoundError,
} from "./errors.js";
import {
  isAborted,
  parseSuccessBody,
  readBytes,
  readFailure,
  readFailureText,
  readText,
  settleOnAbort,
} from "./responseBody.js";

/**
 * A body whose chunks a case hands over one at a time, and whose end, failure and cancellation the
 * case decides and reads.
 */
const scriptedBody = () => {
  const controllers: ReadableStreamDefaultController<Uint8Array>[] = [];
  const cancellations: unknown[] = [];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    cancel(reason) {
      cancellations.push(reason);
    },
    start(controller) {
      controllers.push(controller);
    },
  });

  return {
    /** Every reason the body was cancelled with, in order. */
    cancellations,
    end: (): void => controllers[0]?.close(),
    fail: (cause: unknown): void => controllers[0]?.error(cause),
    push: (chunk: string | Uint8Array): void =>
      controllers[0]?.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk),
    stream,
  };
};

/** What a read knows of the call it reads for, as a call that is safe to repeat states it. */
const reading = { idempotent: true, operationId: "getItinerary" } as const;

/** Lets the microtasks a read queued run, so a read parked on its next chunk is parked. */
const turn = async (): Promise<void> => {
  for (let step = 0; step < 16; step += 1) {
    await Promise.resolve();
  }
};

describe("settleOnAbort", () => {
  it("rejects with the caller's reason when the work settles on the abort before the watch sees it", async () => {
    // A failure's body read swallows an abort that reaches it first and resolves as though nothing
    // happened. The work here does the same from a listener older than the watch's own, so it
    // settles first: the call still ends on the abort, not with what the work made of it.
    const controller = new AbortController();
    const reason = new Error("the reader left the page");
    const work = new Promise<string>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve("swallowed"), { once: true });
    });

    const settled = settleOnAbort(() => work, controller.signal);
    controller.abort(reason);

    await expect(settled).rejects.toBe(reason);
  });

  it("is the work itself with no signal, its value and its failure alike", async () => {
    const failure = new Error("the work failed");

    await expect(settleOnAbort(async () => "read", undefined)).resolves.toBe("read");
    await expect(settleOnAbort(() => Promise.reject(failure), undefined)).rejects.toBe(failure);
  });

  it("rejects with the caller's reason for a signal aborted before the call, and never starts the work", async () => {
    const controller = new AbortController();
    const reason = new Error("left before the read");
    controller.abort(reason);
    const work = vi.fn(async () => "read");

    await expect(settleOnAbort(work, controller.signal)).rejects.toBe(reason);
    expect(work).not.toHaveBeenCalled();
  });

  it("rejects at once when the signal aborts while the work is out", async () => {
    const controller = new AbortController();
    const reason = new Error("left during the read");
    const settled = settleOnAbort(() => new Promise<string>(() => {}), controller.signal);

    controller.abort(reason);

    await expect(settled).rejects.toBe(reason);
  });

  it("answers what the work answers when the work settles first, and a later abort changes nothing", async () => {
    const controller = new AbortController();

    const settled = await settleOnAbort(async () => "read", controller.signal);
    controller.abort(new Error("too late to matter"));

    expect(settled).toBe("read");
  });

  it("rejects with the work's own failure when the signal never aborts", async () => {
    const failure = new Error("the work failed");

    await expect(
      settleOnAbort(() => Promise.reject(failure), new AbortController().signal),
    ).rejects.toBe(failure);
  });

  it("rejects with an AbortError for a signal aborted with no reason of the caller's", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(settleOnAbort(async () => "read", controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it.each([
    ["resolves", () => Promise.resolve("read")],
    ["rejects", () => Promise.reject(new Error("the work failed"))],
  ] as const)("stops watching the signal once the work %s", async (_how, work) => {
    // A signal outlives the calls made under it: a listener left behind for each call is a leak
    // that grows with every read a long-lived page makes.
    const { signal } = new AbortController();
    const watched = vi.spyOn(signal, "addEventListener");
    const released = vi.spyOn(signal, "removeEventListener");

    await settleOnAbort(work, signal).catch(() => undefined);

    expect(watched).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    expect(released.mock.calls[0]?.[0]).toBe("abort");
    expect(released.mock.calls[0]?.[1]).toBe(watched.mock.calls[0]?.[1]);
  });
});

describe("isAborted", () => {
  it("reads the signal afresh at each call", () => {
    const controller = new AbortController();

    expect(isAborted(controller.signal)).toBe(false);
    controller.abort();
    expect(isAborted(controller.signal)).toBe(true);
  });
});

describe("readText and readBytes", () => {
  it("reads a streamed body whole, across chunks that split a character", async () => {
    // "é" is two bytes in UTF-8. Decoded chunk by chunk, each half reads as a replacement
    // character: the text is decoded once, over the whole body.
    const body = scriptedBody();
    const accented = new TextEncoder().encode("Brévent");
    body.push(accented.slice(0, 3));
    body.push(accented.slice(3));
    body.end();

    await expect(readText(new Response(body.stream), reading)).resolves.toBe("Brévent");
  });

  it("answers exactly the bytes that arrived, in order, and lets go of the body", async () => {
    const body = scriptedBody();
    body.push(new Uint8Array([1, 2, 3]));
    body.push(new Uint8Array([]));
    body.push(new Uint8Array([4, 5]));
    body.end();
    const response = new Response(body.stream);

    const bytes = await readBytes(response, reading);

    expect([...new Uint8Array(bytes)]).toEqual([1, 2, 3, 4, 5]);
    expect(bytes.byteLength).toBe(5);
    expect(response.body?.locked).toBe(false);
  });

  it("reads a response with no body as empty text and no bytes", async () => {
    await expect(readText(new Response(null, { status: 204 }), reading)).resolves.toBe("");
    await expect(readBytes(new Response(null, { status: 204 }), reading)).resolves.toHaveProperty(
      "byteLength",
      0,
    );
  });

  it.each([
    [true, "Retry the call, or check the network path to the API."],
    [
      false,
      "The call was answered, so check whether it took effect before repeating it, and check the network path to the API.",
    ],
  ] as const)(
    "reports a body that breaks off as a connection failure, whose next step follows idempotent: %s",
    async (idempotent, step) => {
      const body = scriptedBody();
      const dropped = new TypeError("terminated");
      body.push("half of an ans");
      const read = readText(new Response(body.stream), {
        idempotent,
        operationId: "updateItinerary",
      });
      await turn();
      body.fail(dropped);

      const failure = await read.catch((caught: unknown) => caught);

      expect(failure).toBeInstanceOf(MountayaConnectionError);
      expect(failure).toMatchObject({
        cause: dropped,
        message: `updateItinerary: the response arrived and its body broke off before it was complete. ${step}`,
      });
    },
  );

  it("ends the read on the caller's abort with the caller's reason, unwrapped, and cancels the body", async () => {
    const body = scriptedBody();
    const controller = new AbortController();
    const reason = new Error("the reader left the page");
    body.push("the first chunk");
    const response = new Response(body.stream);
    const read = readText(response, { ...reading, signal: controller.signal });
    await turn();

    controller.abort(reason);

    // Cancelled as the signal aborts, which is what settles a read parked on its next chunk.
    expect(body.cancellations[0]).toBe(reason);
    await expect(read).rejects.toBe(reason);
    expect(response.body?.locked).toBe(false);
  });

  it("cancels a body whose read the caller aborted before it began", async () => {
    const body = scriptedBody();
    const controller = new AbortController();
    const reason = new Error("left before the read");
    controller.abort(reason);
    const response = new Response(body.stream);

    await expect(readBytes(response, { ...reading, signal: controller.signal })).rejects.toBe(
      reason,
    );
    expect(body.cancellations).toEqual([reason]);
    expect(response.body?.locked).toBe(false);
  });

  it("stops watching the caller's signal once the body has ended", async () => {
    const body = scriptedBody();
    const { signal } = new AbortController();
    const watched = vi.spyOn(signal, "addEventListener");
    const released = vi.spyOn(signal, "removeEventListener");
    body.push("whole");
    body.end();

    await readText(new Response(body.stream), { ...reading, signal });

    expect(watched).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
    expect(released.mock.calls[0]?.[1]).toBe(watched.mock.calls[0]?.[1]);
  });

  it("reports a body something read before the client did as a body that broke off, never as empty", async () => {
    // A `fetch` wrapped around the runtime's own that reads a response without cloning it. Its
    // stream is at its end, so drained it would read as an empty body, an answer the API did not
    // give.
    const response = new Response("read by a wrapper");
    await response.text();

    const failure = await readText(response, reading).catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect(failure).toMatchObject({
      message: expect.stringMatching(/^getItinerary: the response arrived and its body broke off/),
    });
    expect(failure).toHaveProperty("cause", expect.any(TypeError));
  });

  it("never drains a used body whose stream a runtime leaves open to a new reader", async () => {
    // The runtime this suite runs on keeps a read body locked, so the case above ends on the
    // lock. Where a runtime lets go of it, the stream stands at its end and a drain reads it as
    // an empty body: the read is the runtime's own reader's to refuse.
    const ended = scriptedBody();
    ended.end();
    const response = new Response(ended.stream);
    Object.defineProperty(response, "bodyUsed", { value: true });
    const refused = new TypeError("Body is unusable: Body has already been read");
    vi.spyOn(response, "text").mockRejectedValue(refused);

    const failure = await readText(response, reading).catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect(failure).toHaveProperty("cause", refused);
  });

  it("reports a body something else holds a reader on the same way, inside the family", async () => {
    const response = new Response("held by another reader");
    const held = response.body?.getReader();

    const failure = await readBytes(response, reading).catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(MountayaError);
    expect(failure).toBeInstanceOf(MountayaConnectionError);
    held?.releaseLock();
  });

  it("gives the caller's abort over a body that hands out no reader", async () => {
    const response = new Response("held by another reader");
    const held = response.body?.getReader();
    const controller = new AbortController();
    const reason = new Error("left before the read");
    controller.abort(reason);

    await expect(readBytes(response, { ...reading, signal: controller.signal })).rejects.toBe(
      reason,
    );
    held?.releaseLock();
  });

  it("leaves a body that is no web stream to the runtime's own reader", async () => {
    // A `fetch` option built on another stream family answers a body with no `getReader`, a Node
    // `Readable` for one, and reads it through `text` and `arrayBuffer`.
    const response = new Response("read by the runtime");
    Object.defineProperty(response, "body", { value: { pipe: () => undefined } });
    const text = vi.spyOn(response, "text").mockResolvedValue("read by the runtime");

    await expect(readText(response, reading)).resolves.toBe("read by the runtime");
    expect(text).toHaveBeenCalledTimes(1);
  });

  it("abandons the runtime's own reader on the caller's abort, with the caller's reason", async () => {
    const response = new Response(null);
    vi.spyOn(response, "text").mockReturnValue(new Promise<string>(() => {}));
    const controller = new AbortController();
    const reason = new Error("the reader left the page");

    const read = readText(response, { ...reading, signal: controller.signal });
    controller.abort(reason);

    await expect(read).rejects.toBe(reason);
  });
});

describe("readFailureText", () => {
  it("reads what a refusal's body says", async () => {
    const body = scriptedBody();
    body.push('{"errors":[{"message":"No such itinerary."}]}');
    body.end();

    await expect(
      readFailureText(new Response(body.stream, { status: 404 }), undefined),
    ).resolves.toBe('{"errors":[{"message":"No such itinerary."}]}');
  });

  it("reads a body at the size bound whole, and one byte past it as empty", async () => {
    const BOUND = 64 * 1024;
    const atBound = scriptedBody();
    atBound.push(new Uint8Array(BOUND).fill(0x61));
    atBound.end();
    const pastBound = scriptedBody();
    pastBound.push(new Uint8Array(BOUND).fill(0x61));
    pastBound.push(new Uint8Array(1).fill(0x61));

    const whole = await readFailureText(new Response(atBound.stream, { status: 500 }), undefined);
    const cut = await readFailureText(new Response(pastBound.stream, { status: 500 }), undefined);

    expect(whole).toHaveLength(BOUND);
    expect(cut).toBe("");
    // Let go of without waiting for an end the sender may never write.
    expect(pastBound.cancellations).toHaveLength(1);
  });

  it("reads a body that broke off as far as it arrived, and fails on nothing", async () => {
    const body = scriptedBody();
    body.push('{"errors":[{"mess');
    const read = readFailureText(new Response(body.stream, { status: 502 }), undefined);
    await turn();
    body.fail(new TypeError("terminated"));

    await expect(read).resolves.toBe('{"errors":[{"mess');
  });

  it("cuts a body still arriving after five seconds, and answers what had arrived", async () => {
    vi.useFakeTimers();
    try {
      const body = scriptedBody();
      body.push("a proxy's page, never fin");
      const settled = vi.fn();
      const read = readFailureText(new Response(body.stream, { status: 504 }), undefined);
      void read.then(settled);

      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      expect(body.cancellations).toHaveLength(1);
      expect(settled).toHaveBeenCalledExactlyOnceWith("a proxy's page, never fin");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves no deadline behind for a body that ended in time", async () => {
    vi.useFakeTimers();
    try {
      const body = scriptedBody();
      body.push("{}");
      body.end();

      await readFailureText(new Response(body.stream, { status: 400 }), undefined);

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the read on the caller's abort, with the caller's reason", async () => {
    const body = scriptedBody();
    const controller = new AbortController();
    const reason = new Error("the reader left the page");
    body.push("{");
    const read = readFailureText(new Response(body.stream, { status: 500 }), controller.signal);
    await turn();

    controller.abort(reason);

    expect(body.cancellations[0]).toBe(reason);
    await expect(read).rejects.toBe(reason);
  });

  it("reads as empty where the runtime's own reader fails, since the status already classifies the refusal", async () => {
    const response = new Response(null, { status: 500 });
    vi.spyOn(response, "text").mockRejectedValue(new TypeError("the body was disturbed"));

    await expect(readFailureText(response, undefined)).resolves.toBe("");
  });
});

describe("readFailure", () => {
  it("builds the error the status maps to, with what the envelope says", async () => {
    const body = scriptedBody();
    body.push('{"errors":[{"message":"No such itinerary."}]}');
    body.end();

    const failure = await readFailure(new Response(body.stream, { status: 404 }), {
      operationId: "getItinerary",
    });

    expect(failure).toBeInstanceOf(MountayaNotFoundError);
    expect(failure.status).toBe(404);
    expect(failure.errors).toEqual([{ message: "No such itinerary." }]);
    expect(failure.message).toContain("getItinerary");
  });

  it.each([
    ["is no envelope", "<html>Sign in to the hotel's network</html>"],
    ["is past the size bound", "a".repeat(64 * 1024 + 1)],
    ["is empty", ""],
  ])("lets the status decide alone for a body that %s", async (_how, text) => {
    const body = scriptedBody();
    body.push(text);
    body.end();

    const failure = await readFailure(new Response(body.stream, { status: 402 }), {
      operationId: "createItinerary",
    });

    // A 402 that names no code is a call past what the agreement covers.
    expect(failure).toBeInstanceOf(MountayaBillingError);
    expect(failure.status).toBe(402);
    expect(failure.errors).toEqual([]);
  });

  it("classifies a refusal with no body through the runtime's own reader", async () => {
    const failure = await readFailure(new Response(null, { status: 404 }), {
      operationId: "getItinerary",
    });

    expect(failure).toBeInstanceOf(MountayaNotFoundError);
  });

  it("ends on the caller's abort, with the caller's reason", async () => {
    const body = scriptedBody();
    const controller = new AbortController();
    const reason = new Error("the reader left the page");
    const read = readFailure(new Response(body.stream, { status: 500 }), {
      operationId: "getItinerary",
      signal: controller.signal,
    });
    await turn();

    controller.abort(reason);

    expect(body.cancellations[0]).toBe(reason);
    await expect(read).rejects.toBe(reason);
  });
});

describe("parseSuccessBody", () => {
  const call = { operationId: "deleteItinerary", surface: "rest" } as const;

  /** An answer of `status` carrying `headers`, as the body read is handed it. */
  const answer = (status: number, headers: HeadersInit = {}) => ({
    headers: new Headers(headers),
    status,
  });

  it("reads an empty body as no body, which every delete answers with", () => {
    expect(parseSuccessBody("", answer(200), call)).toBeUndefined();
  });

  it("parses the JSON it is given and decodes no instant", () => {
    const parsed = parseSuccessBody(
      '{"data":{"created_at":"2026-01-02T03:04:05Z","name":"Tour du Mont Blanc"}}',
      answer(200),
      call,
    );

    expect(parsed).toEqual({
      data: { created_at: "2026-01-02T03:04:05Z", name: "Tour du Mont Blanc" },
    });
  });

  it.each([
    ["rest", 200],
    ["tiles", 203],
    ["data", 200],
  ] as const)(
    "reports a %s answer that is not JSON as the base API error naming the call, the status and the base URL to check",
    (surface, status) => {
      // An answer came, so it is an error the API answered, never a connection failure, and the
      // base class, since no status of the ladder classifies it.
      const read = (): unknown =>
        parseSuccessBody(
          "<html>Sign in to continue</html>",
          answer(status, { "X-Request-Id": "4bf92f3577b34da6a3ce929d0e0e4736" }),
          { idempotencyKey: "order-7f3a", operationId: "getItinerary", surface },
        );

      expect(read).toThrow(MountayaApiError);
      expect(read).toThrow(
        `getItinerary: the ${status} answer is not JSON, so it holds nothing this client can read; something on the network path may have answered in the API's place, such as a captive portal or a proxy. Check the network path to the API, and that baseUrls.${surface} names the API. (request 4bf92f3577b34da6a3ce929d0e0e4736)`,
      );
      expect(read).toThrow(
        expect.objectContaining({
          cause: expect.any(SyntaxError),
          errors: [],
          idempotencyKey: "order-7f3a",
          name: "MountayaApiError",
          requestId: "4bf92f3577b34da6a3ce929d0e0e4736",
          status,
        }),
      );
      expect(read).not.toThrow(MountayaConnectionError);
    },
  );

  it("reports a body cut inside its JSON the same way, ending on no request it was not told", () => {
    const read = () => parseSuccessBody('{"data":{"name":"Tour du', answer(200), call);

    expect(read).toThrow(MountayaApiError);
    expect(read).toThrow(/names the API\.$/);
  });
});
