import { describe, expect, test, vi } from "vite-plus/test";

import type { Credential } from "../../core/rules/auth.js";
import {
  MountayaApiError,
  MountayaBillingError,
  MountayaConfigurationError,
  MountayaConflictError,
  MountayaConnectionError,
} from "../../core/rules/errors.js";
import { MountayaTransport, type RequestArgs } from "../../core/rules/transport.js";
import { getAgentRunEvents, type postAgentRun } from "../../rest/operations.gen.js";
import { agentTerminalEventTypes, createAgentTransport, decodeAgentFrame } from "./agent.js";
import type { SseFrame } from "./sse.js";

/** frame builds one parsed SSE record, in the three-field shape the parser always yields. */
const frame = (event: string, data: string, id = ""): SseFrame => ({ data, event, id });

/** sseResponse streams `text` as one UTF-8 chunk under a `text/event-stream` content type. */
const sseResponse = (text: string): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" }, status: 200 },
  );

/** transportWith builds a client transport over a fetch double, pinned to a known origin. */
const transportWith = (doFetch: typeof fetch): MountayaTransport =>
  new MountayaTransport({
    baseUrls: { rest: "https://api.test" },
    credential: { cookie: true },
    fetch: doFetch,
  });

/** What `postAgentRun` resolves to, which is the contract's 202 body. */
type AgentRunAccepted = Awaited<ReturnType<typeof postAgentRun>>;

/**
 * startBody is the 202 envelope a run start answers with, in the contract's own shape: the run it
 * started at `data`, its id the `run_id` the stream takes.
 *
 * Typed against the generated operation's answer, so a shape the contract does not declare
 * fails to compile here rather than passing as a fixture the real API never sends, which would
 * let a reader of a path the contract does not have pass its own test.
 */
const startBody = (id: string): string => {
  const accepted: AgentRunAccepted = {
    data: {
      created_at: new Date("2026-10-23T08:14:52Z"),
      id,
      organization_id: "org-1",
      profile: "studio",
    },
  };

  return JSON.stringify(accepted);
};

/** Compiles only where `T` is `true`, so a probe that stopped holding fails the type check. */
const confirmed = <T extends true>(_probe: T): void => {};

test("types a start's 202 body from the contract rather than as unknown", () => {
  // The generated operations read a 200 or a 201 and nothing else, so an operation answering
  // 202 would resolve to `unknown`, and any fixture at all would be assignable to it: a test
  // encoding a path the contract does not have would go on compiling and passing.
  confirmed<unknown extends AgentRunAccepted ? false : true>(true);
  confirmed<AgentRunAccepted["data"]["id"] extends string ? true : false>(true);
});

describe("decoding an agent frame", () => {
  test("folds the event line in as the discriminant and narrows on it", () => {
    const decoded = decodeAgentFrame(
      frame("tool-call", '{"tool_call_id":"c1","name":"studio.map.flyTo","input":{"zoom":9}}'),
    );

    if (decoded?.type !== "tool-call") {
      throw new Error("expected a tool-call frame");
    }

    expect(decoded.name).toBe("studio.map.flyTo");
    expect(decoded.tool_call_id).toBe("c1");
  });

  test("lets the event line beat a stray type in the payload", () => {
    expect(decodeAgentFrame(frame("done", '{"type":"error","reason":"completed"}'))?.type).toBe(
      "done",
    );
  });

  test("skips a frame naming a type this build does not know", () => {
    expect(decodeAgentFrame(frame("thinking", "{}"))).toBeNull();
  });

  test("skips a frame named after a member every object inherits", () => {
    // Membership is read off the table's own keys: an inherited one is no event type.
    for (const inherited of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
      expect(decodeAgentFrame(frame(inherited, "{}")), inherited).toBeNull();
    }
  });

  test("skips a frame whose data is not a JSON object", () => {
    expect(decodeAgentFrame(frame("message", "{"))).toBeNull();
    expect(decodeAgentFrame(frame("message", '"text"'))).toBeNull();
  });

  test("names done as the only terminal", () => {
    // A run always finishes with a `done`; an `error` is reported and the run keeps its
    // stream open, which is why the set has exactly one member.
    expect([...agentTerminalEventTypes]).toEqual(["done"]);
  });
});

describe("the live agent transport", () => {
  test("starts a run through the generated operation and reads its id from the run it answers", async () => {
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(startBody("run-7"), { status: 202 }),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    await expect(
      agent.startRun({ client_tools: [], message: "hello", organization_id: "org-1" }),
    ).resolves.toEqual({ runId: "run-7" });

    expect(doFetch.mock.calls[0]?.[0]).toBe("https://api.test/v1/agent/runs");
    expect(doFetch.mock.calls[0]?.[1]?.method).toBe("POST");
    // A start is a write that runs once per key: the client draws one where the caller names none.
    expect(new Headers(doFetch.mock.calls[0]?.[1]?.headers).get("Idempotency-Key")).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });

  test("sends the key a caller passes for a start and for its input, as given", async () => {
    // An engine that asks again after a lost answer passes the key it drew the first time, so
    // the API answers the run it started rather than starting a second.
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(startBody("run-7"), { status: 202 }),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    await agent.startRun(
      { client_tools: [], message: "hello", organization_id: "org-1" },
      { idempotencyKey: "start-1" },
    );
    await agent.sendInput(
      "run-7",
      { content: "go on", type: "user-message" },
      { idempotencyKey: "input-1" },
    );

    expect(
      doFetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")),
    ).toEqual(["start-1", "input-1"]);
  });

  test("refuses a start or a routing update naming a server tool under a publishable key", async () => {
    // A run under a key calls no server tool, and the API answers a non-empty list with a 400:
    // refused before anything is sent, naming the engine option that sends it.
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(startBody("run-7"), { status: 202 }),
    );
    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
        fetch: doFetch,
      }),
    );

    const start = await agent
      .startRun({
        client_tools: [],
        message: "hi",
        organization_id: "org-1",
        server_tools: ["data.directions"],
      })
      .catch((error: unknown) => error);
    const update = await agent
      .sendInput("run-7", {
        client_tools: [],
        server_tools: ["data.search"],
        type: "manifest-update",
      })
      .catch((error: unknown) => error);

    for (const refusal of [start, update]) {
      expect(refusal).toBeInstanceOf(MountayaConfigurationError);
      expect(String(refusal)).toContain("routesServerTools");
    }
    expect(doFetch).not.toHaveBeenCalled();

    // An empty list, and none at all, are what a run under a key sends.
    await agent.startRun({
      client_tools: [],
      message: "hi",
      organization_id: "org-1",
      server_tools: [],
    });
    await agent.sendInput("run-7", { client_tools: [], type: "manifest-update" });
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  test("sends a server tool under a credential the API lets a run reach them with", async () => {
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(startBody("run-7"), { status: 202 }),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    await agent.startRun({
      client_tools: [],
      message: "hi",
      organization_id: "org-1",
      server_tools: ["data.directions"],
    });

    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  test("fails loudly when the start names no run", async () => {
    // The body is asserted to the generated 202 type, never validated against it, so a start
    // that answered without the metadata would otherwise produce an undefined run id that
    // surfaces several frames later as a stream opened on "undefined".
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ data: null }), { status: 202 }),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    await expect(
      agent.startRun({ client_tools: [], message: "hi", organization_id: "org-1" }),
    ).rejects.toBeInstanceOf(MountayaApiError);
  });

  test("reads no run id off a path the contract does not declare", async () => {
    // The contract answers the run at `data`, and a reader of another path would fail every start
    // against the real API while a test encoding the same wrong shape passed. A run named only
    // at `extensions.metadata.workflow.id` is no run.
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            data: null,
            extensions: { metadata: { workflow: { id: "run-7" } } },
          }),
          { status: 202 },
        ),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    await expect(
      agent.startRun({ client_tools: [], message: "hi", organization_id: "org-1" }),
    ).rejects.toBeInstanceOf(MountayaApiError);
  });

  test("surfaces a start refusal as the client's own error class, carrying the code", async () => {
    // The gateway reports a missing provider as a 409 with a machine-readable code, and the
    // host branches the co-pilot's gating surfaces on it. Both halves come off the family.
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [
              { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
            ],
          }),
          { status: 409 },
        ),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    const failure = await agent
      .startRun({ client_tools: [], message: "hi", organization_id: "org-1" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConflictError);
    expect((failure as MountayaConflictError).code).toBe("AI_PROVIDER_NOT_CONFIGURED");
  });

  test("delivers an input signal on the run's own path", async () => {
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ data: null }), { status: 200 }),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    await agent.sendInput("run 7", { content: "go on", type: "user-message" });

    expect(doFetch.mock.calls[0]?.[0]).toBe("https://api.test/v1/agent/runs/run%207/input");
    expect(doFetch.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ content: "go on", type: "user-message" }),
    );
  });

  test("reads the run's events and stops on the terminal", async () => {
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse(
        'id: 1\nevent: message-delta\ndata: {"text":"he"}\n\n' +
          'id: 2\nevent: done\ndata: {"reason":"completed"}\n\n' +
          'id: 3\nevent: message-delta\ndata: {"text":"never"}\n\n',
      ),
    );
    const agent = createAgentTransport(transportWith(doFetch));
    const seen: Array<string | undefined> = [];

    const reason = await new Promise<string>((resolve) => {
      agent.subscribe("run-1", {
        onClose: resolve,
        onError: () => resolve("errored"),
        onFrame: (received) => {
          seen.push(received.id);
        },
      });
    });

    expect(reason).toBe("terminal");
    // The frame after the terminal is never read: the reader stops rather than draining.
    expect(seen).toEqual(["1", "2"]);
    expect(doFetch.mock.calls[0]?.[0]).toBe("https://api.test/v1/agent/runs/run-1/events");
  });

  test("reports a body that closed with no terminal as an ended stream", async () => {
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse('event: message-delta\ndata: {"text":"cut"}\n\n'),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    const reason = await new Promise<string>((resolve) => {
      agent.subscribe("run-1", {
        onClose: resolve,
        onError: () => resolve("errored"),
        onFrame: () => undefined,
      });
    });

    expect(reason).toBe("ended");
  });

  test.each(["credential-expired", "credential-revoked", "interrupted"] as const)(
    "closes a stream that ends on a reconnect (%s) as a reconnect, handing the event to nobody",
    async (why) => {
      // The API ends a stream with its credential, or with a subscription it could not keep, and
      // says so; the reader reopens at once from the last position either way.
      const doFetch = vi.fn<typeof fetch>(async () =>
        sseResponse(
          'id: 7-0\nevent: message\ndata: {"content":"a","message_index":0}\n\n' +
            `event: reconnect\ndata: {"reason":"${why}"}\n\n` +
            'id: 8-0\nevent: message\ndata: {"content":"b","message_index":1}\n\n',
        ),
      );
      const agent = createAgentTransport(transportWith(doFetch));
      const types: string[] = [];

      const reason = await new Promise<string>((resolve) => {
        agent.subscribe("run-1", {
          onClose: resolve,
          onError: () => resolve("errored"),
          onFrame: ({ event }) => {
            types.push(event.type);
          },
        });
      });

      expect(reason).toBe("reconnect");
      // Nothing after the reconnect is read: the stream it ends is over.
      expect(types).toEqual(["message"]);
    },
  );

  test("reads a close at or after the expiry of the token the open carried as a reconnect", async () => {
    // The last record before a close can be lost on its way, so a close once the token expired
    // is read as the reconnect the API would have written; a close before it is any other.
    const closeAt = async (expiresAt: number): Promise<string> => {
      const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
      const agent = createAgentTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: {
            publishableKey: "pk_test_agent",
            sessionToken: {
              getSnapshot: () => ({
                error: undefined,
                expiresAt: new Date(expiresAt),
                isLoading: false,
                token: "sess_1",
                userId: "usr_1",
              }),
              subscribe: () => () => {},
            },
          },
          fetch: doFetch,
        }),
      );

      return new Promise<string>((resolve) => {
        agent.subscribe("run-1", {
          onClose: resolve,
          onError: () => resolve("errored"),
          onFrame: () => undefined,
        });
      });
    };

    expect(await closeAt(Date.now() - 1)).toBe("reconnect");
    expect(await closeAt(Date.now() + 60_000)).toBe("ended");
  });

  test("decodes the reconnect event with the reason it names", () => {
    expect(decodeAgentFrame(frame("reconnect", '{"reason":"credential-revoked"}'))).toEqual({
      reason: "credential-revoked",
      type: "reconnect",
    });
  });

  test("waits for a session token on its way before it opens, and opens with it", async () => {
    let listener: (() => void) | undefined;
    let snapshot: { error: unknown; isLoading: boolean; token: string | undefined } = {
      error: undefined,
      isLoading: true,
      token: undefined,
    };
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: {
          publishableKey: "pk_test_agent",
          sessionToken: {
            getSnapshot: () => snapshot,
            subscribe: (told) => {
              listener = told;

              return () => {
                listener = undefined;
              };
            },
          },
        },
        fetch: doFetch,
      }),
    );

    const closed = new Promise<void>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(),
        onError: () => resolve(),
        onFrame: () => undefined,
      });
    });
    await Promise.resolve();
    expect(doFetch).not.toHaveBeenCalled();

    snapshot = { error: undefined, isLoading: false, token: "sess_1" };
    listener?.();
    await closed;

    expect(new Headers(doFetch.mock.calls[0]?.[1]?.headers).get("X-Session-Token")).toBe("sess_1");
  });

  test("tells the client's onResponse of each open's answer", async () => {
    const reports: unknown[] = [];
    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: async () =>
          new Response("", {
            headers: { "X-Request-Id": "5b8aa5a2d2c872e8321cf37308d69df2" },
            status: 403,
          }),
        onResponse: (report) => {
          reports.push(report);
        },
      }),
    );

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => {},
      });
    });

    expect(reports).toEqual([
      {
        attempt: 0,
        operationId: "getAgentRunEvents",
        rateLimit: undefined,
        replayed: false,
        requestId: "5b8aa5a2d2c872e8321cf37308d69df2",
        status: 403,
        surface: "rest",
      },
    ]);
    // A failed open carries its request id as a failed request does.
    expect(error).toHaveProperty("requestId", "5b8aa5a2d2c872e8321cf37308d69df2");
  });

  test("resumes after a stream position", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const agent = createAgentTransport(transportWith(doFetch));

    await new Promise<void>((resolve) => {
      agent.subscribe(
        "run-1",
        { onClose: () => resolve(), onError: () => resolve(), onFrame: () => undefined },
        { lastEventId: "9" },
      );
    });

    expect(new Headers(doFetch.mock.calls[0]?.[1]?.headers).get("Last-Event-ID")).toBe("9");
  });

  test("surfaces a failed open as the client's own error class", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    const agent = createAgentTransport(transportWith(doFetch));

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => undefined,
      });
    });

    expect(error).toBeInstanceOf(MountayaApiError);
    expect((error as MountayaApiError).status).toBe(404);
  });

  test("raises the class a request with the same refusal raises, naming the operation", async () => {
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                extensions: { code: "PAYMENT_REQUIRED" },
                message: "The organization does not hold Map Studio.",
              },
            ],
          }),
          { headers: { "Content-Type": "application/json" }, status: 402 },
        ),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => undefined,
      });
    });

    expect(error).toBeInstanceOf(MountayaBillingError);
    expect((error as MountayaBillingError).message).toMatch(
      /^getAgentRunEvents: 402 PAYMENT_REQUIRED /,
    );
  });

  test("reports a network failure at open as a connection failure naming the operation", async () => {
    // What a session gives up with at its reconnect ceiling, so it has to be an error of the
    // family: the runtime's raw TypeError is not one.
    const cause = new TypeError("fetch failed");
    const doFetch = vi.fn<typeof fetch>(async () => {
      throw cause;
    });
    const agent = createAgentTransport(transportWith(doFetch));

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => undefined,
      });
    });

    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect((error as MountayaConnectionError).message).toMatch(/^getAgentRunEvents: /);
    expect((error as MountayaConnectionError).cause).toBe(cause);
  });

  test("gives up an open nothing answers at the client's own timeoutMs", async () => {
    vi.useFakeTimers();

    try {
      const doFetch = vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
      );
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: doFetch,
        timeoutMs: 2_000,
      });

      const onError = vi.fn();
      createAgentTransport(transport).subscribe("run-1", {
        onClose: () => undefined,
        onError,
        onFrame: () => undefined,
      });

      await vi.advanceTimersByTimeAsync(1_999);
      expect(onError).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(MountayaConnectionError);
      expect(String(onError.mock.calls[0]?.[0])).toContain(
        "getAgentRunEvents: no response within 2000 ms.",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  test.each(["..", ".", ""])(
    "refuses a run id of %j before anything is sent, naming the operation",
    async (runId) => {
      const doFetch = vi.fn<typeof fetch>(async () => sseResponse("event: done\ndata: {}\n\n"));
      const agent = createAgentTransport(transportWith(doFetch));

      const error = await new Promise<unknown>((resolve) => {
        agent.subscribe(runId, {
          onClose: () => resolve(undefined),
          onError: resolve,
          onFrame: () => undefined,
        });
      });

      expect(error).toBeInstanceOf(MountayaConfigurationError);
      expect(String(error)).toMatch(
        /getAgentRunEvents: the path .+ holds an empty segment or a dot segment/,
      );
      expect(doFetch).not.toHaveBeenCalled();
    },
  );

  test("hands a position no frame carries to onLastEventId", async () => {
    // `id: 2` alone moves the run's position and delivers nothing, so a reopen resumes after it
    // only if the subscriber hears of it.
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse('id: 1\nevent: message-delta\ndata: {"text":"he"}\n\nid: 2\n\n'),
    );
    const agent = createAgentTransport(transportWith(doFetch));
    const positions: Array<string | undefined> = [];

    await new Promise<void>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(),
        onError: () => resolve(),
        onFrame: () => undefined,
        onLastEventId: (lastEventId) => {
          positions.push(lastEventId);
        },
      });
    });

    expect(positions).toEqual(["2"]);
  });

  test("tells onSkippedFrame of each frame it skips, in order with the frames it hands over", async () => {
    // A frame naming an event this build does not know, or carrying data it cannot read, is still
    // one the stream delivered, which a reader counting an open's frames counts. It is handed
    // over as nothing and moves no position; a `reconnect` is the transport's own and none of them.
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse(
        [
          'id: 1\nevent: message-delta\ndata: {"text":"he"}\n\n',
          'id: 2\nevent: an-event-no-reader-knows\ndata: {"detail":"x"}\n\n',
          "event: message-delta\ndata: not json\n\n",
          'event: reconnect\ndata: {"reason":"credential-expired"}\n\n',
        ].join(""),
      ),
    );
    const agent = createAgentTransport(transportWith(doFetch));
    const seen: string[] = [];

    await new Promise<void>((resolve) => {
      agent.subscribe("run-1", {
        onClose: (reason) => {
          seen.push(`close ${reason}`);
          resolve();
        },
        onError: () => resolve(),
        onFrame: ({ event, id }) => {
          seen.push(`${event.type} ${id}`);
        },
        onLastEventId: (lastEventId) => {
          seen.push(`position ${lastEventId}`);
        },
        onSkippedFrame: () => {
          seen.push("skipped");
        },
      });
    });

    expect(seen).toEqual(["message-delta 1", "skipped", "skipped", "close reconnect"]);
  });

  test("hands a fault of the subscriber's own onSkippedFrame to onError as it was thrown", async () => {
    const fault = new TypeError("Cannot read properties of undefined (reading 'frames')");
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse('event: an-event-no-reader-knows\ndata: {"detail":"x"}\n\n'),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => undefined,
        onSkippedFrame: () => {
          throw fault;
        },
      });
    });

    expect(error).toBe(fault);
  });

  test("hands a fault of the subscriber's own onFrame to onError as it was thrown", async () => {
    // The one failure outside the client's family: the subscriber's own, which says nothing of
    // the stream and is never rewrapped as the stream's.
    const fault = new TypeError("Cannot read properties of undefined (reading 'text')");
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse('id: 1\nevent: message-delta\ndata: {"text":"he"}\n\n'),
    );
    const agent = createAgentTransport(transportWith(doFetch));

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => {
          throw fault;
        },
      });
    });

    expect(error).toBe(fault);
  });

  test("refuses to open a run's stream under a session source reporting a token minted without user_id", async () => {
    // A run's stream acts as the member its session token names, so a token a source reports as
    // minted without `user_id` is refused before the open, and the refusal arrives like any
    // failed open.
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: {
          publishableKey: "pk_test_agent",
          sessionToken: {
            getSnapshot: () => ({
              error: undefined,
              isLoading: false,
              token: "sess_1",
              userId: null,
            }),
            subscribe: () => () => {},
          },
        },
        fetch: doFetch,
      }),
    );

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => undefined,
      });
    });

    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(doFetch).not.toHaveBeenCalled();
  });

  test("refuses to open a run's stream for a key that carries no session token", async () => {
    // The stream's only security requirement pairs the key with a session token, so a key
    // carrying no session is refused before the open rather than answered with a 401 that names
    // nothing.
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_test_agent" },
        fetch: doFetch,
      }),
    );

    const error = await new Promise<unknown>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(undefined),
        onError: resolve,
        onFrame: () => undefined,
      });
    });

    // The stream acts as a member, so the refusal says which token it needs: one postSession
    // minted for the user it acts as, not merely any token.
    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(error).toHaveProperty(
      "message",
      expect.stringMatching(
        /^getAgentRunEvents acts as a member, so it requires a session token minted for that member beside the publishable key\..*user_id.*{ publishableKey, sessionToken }/,
      ),
    );
    expect(doFetch).not.toHaveBeenCalled();
  });

  test("opens a run's stream with the session token, which names the user", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const agent = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_test_agent", sessionToken: "sess_1" },
        fetch: doFetch,
      }),
    );

    await new Promise<void>((resolve) => {
      agent.subscribe("run-1", {
        onClose: () => resolve(),
        onError: () => resolve(),
        onFrame: () => undefined,
      });
    });

    const headers = new Headers(doFetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-API-Key")).toBe("pk_test_agent");
    expect(headers.get("X-Session-Token")).toBe("sess_1");
    expect(headers.get("X-User-Id")).toBeNull();
  });
});

/**
 * declared calls a generated stream operation for the request it DESCRIBES: the descriptor it hands
 * `requestBinary` is sent through `requestRaw` with the stream's `accept` left out, since the
 * transport refuses a request for an event stream before its first attempt. What reaches the wire
 * is then the contract's path, method and credential declaration, which the opener restates.
 */
const declared =
  (operation: (transport: MountayaTransport) => Promise<unknown>) =>
  (transport: MountayaTransport): Promise<unknown> =>
    operation(
      new Proxy(transport, {
        get: (target, member, receiver) =>
          member === "requestBinary"
            ? (args: RequestArgs) => target.requestRaw({ ...args, accept: undefined })
            : Reflect.get(target, member, receiver),
      }),
    );

describe("the live agent transport beside the generated operation it restates", () => {
  /** What one call put on the wire, or the refusal it met before anything was sent. */
  type Wire =
    | { readonly refused: string }
    | {
        readonly credentials: RequestCredentials | undefined;
        readonly headers: Readonly<Record<string, string>>;
        readonly method: string;
        readonly url: string;
      };

  /** The headers a credential is spelled with, which is what the two sides are compared on. */
  const CREDENTIAL_HEADER_NAMES = ["x-api-key", "x-session-token", "x-share-token"];

  /**
   * What `call` put on the wire over a client holding `credential`: the one request it made, or
   * the configuration error it was refused with before making one.
   */
  const wireOf = async (
    credential: Credential,
    call: (transport: MountayaTransport) => Promise<unknown>,
  ): Promise<Wire> => {
    const sent = vi.fn<typeof fetch>(async () => sseResponse(""));
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential,
      fetch: sent,
    });

    try {
      await call(transport);
    } catch (error) {
      if (!(error instanceof MountayaConfigurationError)) {
        throw error;
      }

      return { refused: error.message };
    }

    expect(sent).toHaveBeenCalledTimes(1);
    const [url, init] = sent.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);

    return {
      credentials: init?.credentials,
      headers: Object.fromEntries(
        CREDENTIAL_HEADER_NAMES.flatMap((name) => {
          const value = headers.get(name);

          return value === null ? [] : [[name, value]];
        }),
      ),
      // A request that names no method is a GET.
      method: init?.method ?? "GET",
      url: String(url),
    };
  };

  test("opens getAgentRunEvents as its generated operation does, and refuses what it refuses", async () => {
    // The opener writes the stream's path, operation and credential declaration by hand, since
    // a stream is not read through `request`. The generated operation states the contract's, so
    // the two are asked the same question under every credential: a contract that moves the
    // path or a requirement regenerates the operation, and this is what then fails.
    const runId = "run 1/\u00e9";
    const outcomes: Wire[] = [];

    const sourceNaming = (userId: string | null) => ({
      getSnapshot: () => ({ error: undefined, isLoading: false, token: "sess_1", userId }),
      subscribe: () => () => {},
    });

    for (const credential of [
      { publishableKey: "pk_1" },
      { publishableKey: "pk_1", sessionToken: "sess_1" },
      { publishableKey: "pk_1", sessionToken: sourceNaming("usr_1") },
      { publishableKey: "pk_1", sessionToken: sourceNaming(null) },
      { shareToken: "share_1" },
      { cookie: true },
    ] satisfies Credential[]) {
      const expected = await wireOf(
        credential,
        declared((transport) => getAgentRunEvents(transport, { run_id: runId })),
      );
      const written = await wireOf(
        credential,
        (transport) =>
          new Promise<void>((resolve, reject) => {
            createAgentTransport(transport).subscribe(runId, {
              onClose: () => resolve(),
              onError: reject,
              onFrame: () => {},
            });
          }),
      );

      expect(written, JSON.stringify(credential)).toEqual(expected);
      outcomes.push(expected);
    }

    // The control: the credentials above do part the operation's answers.
    expect(outcomes.some((outcome) => "refused" in outcome)).toBe(true);
    expect(outcomes.some((outcome) => "url" in outcome)).toBe(true);
  });
});
