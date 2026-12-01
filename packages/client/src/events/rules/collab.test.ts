import { describe, expect, test, vi } from "vite-plus/test";

import packageJson from "../../../package.json" with { type: "json" };
import type { Credential } from "../../core/rules/auth.js";
import {
  MountayaApiError,
  MountayaBillingError,
  MountayaConfigurationError,
  MountayaConnectionError,
  MountayaForbiddenError,
  MountayaRateLimitError,
  MountayaServerError,
} from "../../core/rules/errors.js";
import { defaultRetry } from "../../core/rules/retry.js";
import { MountayaTransport, type RequestArgs } from "../../core/rules/transport.js";
import {
  getItineraryEvents,
  getOrganizationEvents,
  getZoneEvents,
  postItineraryCollab,
  postZoneCollab,
} from "../../rest/operations.gen.js";
import {
  type CollabStreamHandlers,
  type CollabTransport,
  createCollabTransport,
  decodeCollabFrame,
} from "./collab.js";
import type { SseFrame } from "./sse.js";

/**
 * frame builds one parsed SSE record. The parser always yields all three fields, so a test
 * that omits one would be exercising a shape the reader never produces.
 */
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

describe("decoding a collaboration frame", () => {
  test("folds the event line in as the discriminant and narrows on it", () => {
    const decoded = decodeCollabFrame(
      frame("cursor", '{"user_id":"u1","position":{"lat":1,"lng":2}}'),
    );

    expect(decoded).not.toBeNull();
    // The narrowing is the whole point of the contract's discriminator: without a
    // per-variant literal this branch would not compile.
    if (decoded?.type !== "cursor") {
      throw new Error("expected a cursor frame");
    }

    expect(decoded.position).toEqual({ lat: 1, lng: 2 });
    expect(decoded.user_id).toBe("u1");
  });

  test("lets the event line beat a stray type in the payload", () => {
    // The server puts the discriminant on the `event:` line and nowhere else; a `type` in
    // the body is not something it sends, so if one ever appears the line wins.
    const decoded = decodeCollabFrame(frame("presence.leave", '{"type":"cursor","user_id":"u1"}'));

    expect(decoded?.type).toBe("presence.leave");
  });

  test("decodes the timestamps its event declares as dates", () => {
    // The frames come off the same API as every other response, so they carry the same ISO
    // strings, and the contract types `connected_at` as a Date. Without the event's mask the
    // type would be a lie and the first `.getTime()` a runtime failure.
    const decoded = decodeCollabFrame(
      frame("presence.join", '{"user_id":"u1","connected_at":"2026-07-09T10:00:00Z"}'),
    );

    if (decoded?.type !== "presence.join") {
      throw new Error("expected a join frame");
    }

    expect(decoded.connected_at).toBeInstanceOf(Date);
    expect(decoded.connected_at.getTime()).toBe(Date.parse("2026-07-09T10:00:00Z"));
  });

  test("decodes the instants inside a list its event declares, each member's own", () => {
    const decoded = decodeCollabFrame(
      frame(
        "presence.snapshot",
        '{"members":[{"user_id":"u1","connected_at":"2026-07-09T10:00:00Z"},{"user_id":"u2","connected_at":"2026-07-09T10:00:05Z"}]}',
      ),
    );

    if (decoded?.type !== "presence.snapshot") {
      throw new Error("expected a snapshot frame");
    }

    expect(decoded.members.map((member) => member.connected_at)).toEqual([
      new Date("2026-07-09T10:00:00Z"),
      new Date("2026-07-09T10:00:05Z"),
    ]);
  });

  test("leaves a draft's timestamps as the peer wrote them, since no event declares a draft's fields", () => {
    // A draft is whatever the peer is editing, typed as an open object. Its `start_at` is the
    // peer's string, and a `name` the peer typed as a timestamp is a name.
    const decoded = decodeCollabFrame(
      frame(
        "draft.update",
        '{"entity":{"kind":"segment","id":"s1"},"user_id":"u1","draft":{"name":"2026-07-09T10:00:00Z","start_at":"2026-07-09T10:00:00Z"}}',
      ),
    );

    if (decoded?.type !== "draft.update") {
      throw new Error("expected a draft frame");
    }

    expect(decoded.draft).toEqual({
      name: "2026-07-09T10:00:00Z",
      start_at: "2026-07-09T10:00:00Z",
    });
  });

  test("decodes an event's instants by that event's own declaration, not by another event's", () => {
    // `occurred_at` is declared on the change events. A cursor event carrying one declares no
    // such field, so it is left as the wire sent it.
    const decoded = decodeCollabFrame(
      frame("cursor", '{"user_id":"u1","position":null,"occurred_at":"2026-07-09T10:00:00Z"}'),
    );

    expect(decoded === null ? undefined : Reflect.get(decoded, "occurred_at")).toBe(
      "2026-07-09T10:00:00Z",
    );
  });

  test("reads null at a member its event types required and nullable that the frame leaves out", () => {
    // A cursor's `position` and a selection's `selection` are typed required and nullable: a
    // frame that leaves either out reads null, where a cast would leave it undefined behind that
    // type.
    const cursor = decodeCollabFrame(frame("cursor", '{"user_id":"u1"}'));
    const selection = decodeCollabFrame(frame("selection", '{"user_id":"u1"}'));

    if (cursor?.type !== "cursor" || selection?.type !== "selection") {
      throw new Error("expected a cursor frame and a selection frame");
    }

    expect(cursor.position).toBeNull();
    expect(selection.selection).toBeNull();
    // An event that types no such member has none written into it.
    expect(decodeCollabFrame(frame("presence.leave", '{"user_id":"u1"}'))).toEqual({
      type: "presence.leave",
      user_id: "u1",
    });
  });

  test("skips a frame naming a kind this build does not know", () => {
    // Forward compatibility: a newer API release adding a frame must not break a stream.
    expect(decodeCollabFrame(frame("presence.waved", "{}"))).toBeNull();
  });

  test("skips a frame named after a member every object inherits", () => {
    // Membership is read off the table's own keys: an inherited one is no frame kind.
    for (const inherited of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
      expect(decodeCollabFrame(frame(inherited, "{}")), inherited).toBeNull();
    }
  });

  test("skips a frame whose data is not a JSON object", () => {
    expect(decodeCollabFrame(frame("cursor", "not json"))).toBeNull();
    expect(decodeCollabFrame(frame("cursor", "42"))).toBeNull();
  });

  test("accepts a payload-free frame, because the discriminant alone is a frame", () => {
    expect(decodeCollabFrame(frame("lock.snapshot", ""))?.type).toBe("lock.snapshot");
  });
});

describe("the live collaboration transport", () => {
  test("opens the editor stream on the resource's own path", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse("event: cursor\ndata: {}\n\n"));
    const collab = createCollabTransport(transportWith(doFetch));

    await new Promise<void>((resolve) => {
      collab.subscribeEditor(
        { id: "itin 1", kind: "itineraries" },
        { onClose: () => resolve(), onError: () => resolve(), onFrame: () => undefined },
      );
    });

    expect(doFetch.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/itin%201/events");
    expect(new Headers(doFetch.mock.calls[0]?.[1]?.headers).get("Accept")).toBe(
      "text/event-stream",
    );
    // The credential ladder is the transport's, not the caller's: a cookie credential asks
    // for the cookie rather than sending a header.
    expect(doFetch.mock.calls[0]?.[1]?.credentials).toBe("include");
  });

  test("opens the organization list stream on the organization's path", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const collab = createCollabTransport(transportWith(doFetch));

    await new Promise<void>((resolve) => {
      collab.subscribeList("org-1", {
        onClose: () => resolve(),
        onError: () => resolve(),
        onFrame: () => undefined,
      });
    });

    expect(doFetch.mock.calls[0]?.[0]).toBe("https://api.test/v1/organizations/org-1/events");
  });

  test.each(["credential-expired", "credential-revoked", "interrupted"] as const)(
    "closes a feed that ends on a reconnect (%s) as a reconnect, handing the event to nobody",
    async (why) => {
      // Whatever the reason, the API ended the stream and the run behind it is intact: an
      // interrupted subscription is reopened at once from the last position, as an ended
      // credential is.
      const doFetch = vi.fn<typeof fetch>(async () =>
        sseResponse(
          'event: presence.snapshot\ndata: {"members":[]}\n\n' +
            `event: reconnect\ndata: {"reason":"${why}"}\n\n` +
            'event: lock.snapshot\ndata: {"locks":[]}\n\n',
        ),
      );
      const collab = createCollabTransport(transportWith(doFetch));
      const types: string[] = [];

      const reason = await new Promise<string>((resolve) => {
        collab.subscribeEditor(
          { id: "i1", kind: "itineraries" },
          {
            onClose: resolve,
            onError: () => resolve("errored"),
            onFrame: ({ event }) => {
              types.push(event.type);
            },
          },
        );
      });

      expect(reason).toBe("reconnect");
      expect(types).toEqual(["presence.snapshot"]);
    },
  );

  test("a console session's stream that ends on credential-expired reopens with the cookie, asking for no token", async () => {
    // Mountaya's own application rides the browser's session: the API ends its stream when that
    // session expires, and the reopen carries the cookie the browser holds then. No session
    // token is minted or sent for it, and the reopen resumes from the last position.
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse(
        'event: presence.snapshot\ndata: {"members":[]}\n\n' +
          'event: reconnect\ndata: {"reason":"credential-expired"}\n\n',
      ),
    );
    const collab = createCollabTransport(transportWith(doFetch));
    const open = (lastEventId?: string) =>
      new Promise<string>((resolve) => {
        collab.subscribeEditor(
          { id: "i1", kind: "itineraries" },
          { onClose: resolve, onError: () => resolve("errored"), onFrame: () => undefined },
          lastEventId === undefined ? undefined : { lastEventId },
        );
      });

    expect(await open()).toBe("reconnect");
    expect(await open("12-0")).toBe("reconnect");

    expect(doFetch).toHaveBeenCalledTimes(2);
    for (const [, init] of doFetch.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(init?.credentials).toBe("include");
      expect(headers.has("X-Session-Token")).toBe(false);
      expect(headers.has("X-API-Key")).toBe(false);
    }
    expect(new Headers(doFetch.mock.calls[1]?.[1]?.headers).get("Last-Event-ID")).toBe("12-0");
  });

  test("reads a close at or after the expiry of the token the open carried as a reconnect", async () => {
    const closeAt = async (expiresAt: number): Promise<string> => {
      const collab = createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: {
            publishableKey: "pk_test_collab",
            sessionToken: {
              getSnapshot: () => ({
                error: undefined,
                expiresAt: new Date(expiresAt),
                isLoading: false,
                token: "sess_1",
              }),
              subscribe: () => () => {},
            },
          },
          fetch: async () => sseResponse(""),
        }),
      );

      return new Promise<string>((resolve) => {
        collab.subscribeList("org-1", {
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
    expect(decodeCollabFrame(frame("reconnect", '{"reason":"credential-expired"}'))).toEqual({
      reason: "credential-expired",
      type: "reconnect",
    });
  });

  test("resumes after a stream position", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const collab = createCollabTransport(transportWith(doFetch));

    await new Promise<void>((resolve) => {
      collab.subscribeEditor(
        { id: "z1", kind: "zones" },
        { onClose: () => resolve(), onError: () => resolve(), onFrame: () => undefined },
        { lastEventId: "42" },
      );
    });

    expect(new Headers(doFetch.mock.calls[0]?.[1]?.headers).get("Last-Event-ID")).toBe("42");
  });

  test("classifies an unauthorized open as terminal and a server fault as transient", async () => {
    const statuses = [403, 503];
    const seen: Array<{ status: number; terminal: boolean | undefined }> = [];

    for (const status of statuses) {
      const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status }));
      const collab = createCollabTransport(transportWith(doFetch));

      await new Promise<void>((resolve) => {
        collab.subscribeEditor(
          { id: "i1", kind: "itineraries" },
          {
            onClose: () => resolve(),
            onError: (error, options) => {
              seen.push({
                status: error instanceof MountayaForbiddenError ? 403 : 503,
                terminal: options?.terminal,
              });
              resolve();
            },
            onFrame: () => undefined,
          },
        );
      });
    }

    expect(seen).toEqual([
      { status: 403, terminal: true },
      { status: 503, terminal: false },
    ]);
  });

  test.each([
    [400, true],
    [401, true],
    [402, true],
    [403, true],
    [404, true],
    [429, false],
    [500, false],
    [502, false],
    [503, false],
  ])("classifies an open answered %i as terminal: %s", async (status, terminal) => {
    // A status repeating cannot change is terminal, so a session stops and surfaces it rather
    // than reconnecting into the same answer forever. Every 4xx is a statement about the
    // request itself, 402 and 400 included: a product the organization does not hold is still
    // not held on the next open. A 429 says "later", and a 5xx is the API's own, transient,
    // fault.
    const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status }));
    const collab = createCollabTransport(transportWith(doFetch));

    const seen = await new Promise<{ status: number; terminal: boolean | undefined }>((resolve) => {
      collab.subscribeList("org-1", {
        onClose: () => resolve({ status: 200, terminal: undefined }),
        onError: (error, options) =>
          resolve({
            status: error instanceof MountayaApiError ? error.status : 0,
            terminal: options?.terminal,
          }),
        onFrame: () => undefined,
      });
    });

    expect(seen).toEqual({ status, terminal });
  });

  test("raises the class a request with the same refusal raises, naming the operation, terminally", async () => {
    // The stream's open is classified by the ladder a request's answer is, so a caller branches
    // on one set of classes whichever transport refused it.
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                extensions: { code: "PAYMENT_REQUIRED" },
                message: "Map Studio is not part of the organization's agreement.",
              },
            ],
          }),
          { headers: { "Content-Type": "application/json" }, status: 402 },
        ),
    );
    const collab = createCollabTransport(transportWith(doFetch));

    const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>((resolve) => {
      collab.subscribeEditor(
        { id: "i1", kind: "itineraries" },
        {
          onClose: () => resolve({ error: undefined, terminal: undefined }),
          onError: (error, options) => resolve({ error, terminal: options?.terminal }),
          onFrame: () => undefined,
        },
      );
    });

    expect(seen.error).toBeInstanceOf(MountayaBillingError);
    expect(String(seen.error)).toMatch(/getItineraryEvents: 402 PAYMENT_REQUIRED /);
    expect(seen.terminal).toBe(true);
  });

  test("reports a network failure at open as a transient connection failure naming the operation", async () => {
    const cause = new TypeError("fetch failed");
    const doFetch = vi.fn<typeof fetch>(async () => {
      throw cause;
    });
    const collab = createCollabTransport(transportWith(doFetch));

    const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>((resolve) => {
      collab.subscribeList("org-1", {
        onClose: () => resolve({ error: undefined, terminal: undefined }),
        onError: (error, options) => resolve({ error, terminal: options?.terminal }),
        onFrame: () => undefined,
      });
    });

    expect(seen.error).toBeInstanceOf(MountayaConnectionError);
    expect(String(seen.error)).toMatch(/getOrganizationEvents: /);
    expect((seen.error as MountayaConnectionError).cause).toBe(cause);
    expect(seen.terminal).toBe(false);
  });

  test.each<[string, number | undefined, number]>([
    ["the client's own timeoutMs", 1_000, 1_000],
    ["the client's default budget", undefined, 30_000],
  ])(
    "gives up an open nothing answers at %s, as a transient connection failure",
    async (_bound, timeoutMs, budgetMs) => {
      // The wait for a stream's response is one attempt's budget, the one a request of the same
      // client waits. An opener that passed none waited the stall window, whatever the client set.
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
          timeoutMs,
        });
        expect(transport.streamSeam.timeoutMs).toBe(budgetMs);

        const onError = vi.fn<CollabStreamHandlers["onError"]>();
        createCollabTransport(transport).subscribeEditor(
          { id: "it-1", kind: "itineraries" },
          { onClose: () => undefined, onError, onFrame: () => undefined },
        );

        await vi.advanceTimersByTimeAsync(budgetMs - 1);
        expect(onError).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(onError).toHaveBeenCalledTimes(1);
        const [error, options] = onError.mock.calls[0] ?? [];
        expect(error).toBeInstanceOf(MountayaConnectionError);
        expect(String(error)).toContain(`getItineraryEvents: no response within ${budgetMs} ms.`);
        expect(options?.terminal).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test("classifies a runtime whose fetch streams no body as terminal", async () => {
    // Every reopen meets the same runtime, so a session that retried it would reconnect for as
    // long as the page stayed open, backing off to the ceiling and never reading a frame.
    const response = new Response(null, { status: 200 });
    Object.defineProperty(response, "body", { value: undefined });
    const doFetch = vi.fn<typeof fetch>(async () => response);
    const collab = createCollabTransport(transportWith(doFetch));

    const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>((resolve) => {
      collab.subscribeEditor(
        { id: "i1", kind: "itineraries" },
        {
          onClose: () => resolve({ error: undefined, terminal: undefined }),
          onError: (error, options) => resolve({ error, terminal: options?.terminal }),
          onFrame: () => undefined,
        },
      );
    });

    expect(seen.error).toBeInstanceOf(MountayaConfigurationError);
    expect(seen.terminal).toBe(true);
  });

  test("hands a position no frame carries to onLastEventId", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse("id: 1700000000000-0\n\n"));
    const collab = createCollabTransport(transportWith(doFetch));
    const positions: Array<string | undefined> = [];

    await new Promise<void>((resolve) => {
      collab.subscribeEditor(
        { id: "z1", kind: "zones" },
        {
          onClose: () => resolve(),
          onError: () => resolve(),
          onFrame: () => undefined,
          onLastEventId: (lastEventId) => {
            positions.push(lastEventId);
          },
        },
      );
    });

    expect(positions).toEqual(["1700000000000-0"]);
  });

  test("tells onSkippedFrame of each frame it skips, in order with the frames it hands over", async () => {
    // A frame naming a kind this build does not know, or carrying data it cannot read, is still
    // one the stream delivered, which a reader telling an open that made progress counts. It is
    // handed over as nothing and moves no position; a `reconnect` is the transport's own.
    const doFetch = vi.fn<typeof fetch>(async () =>
      sseResponse(
        [
          'event: presence.snapshot\ndata: {"members":[]}\n\n',
          'id: 7\nevent: an-event-no-reader-knows\ndata: {"detail":"x"}\n\n',
          "event: cursor\ndata: not json\n\n",
          "id: 8\nevent: segment.changed\ndata: {}\n\n",
          'event: reconnect\ndata: {"reason":"credential-expired"}\n\n',
        ].join(""),
      ),
    );
    const collab = createCollabTransport(transportWith(doFetch));
    const seen: string[] = [];

    await new Promise<void>((resolve) => {
      collab.subscribeEditor(
        { id: "z1", kind: "zones" },
        {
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
        },
      );
    });

    expect(seen).toEqual([
      "presence.snapshot undefined",
      "skipped",
      "skipped",
      "segment.changed 8",
      "close reconnect",
    ]);
  });

  test.each<[string, Credential, string | undefined]>([
    [
      "a source that reports it",
      { publishableKey: "pk_1", sessionToken: sourceNaming("usr_1") },
      "usr_1",
    ],
    [
      "a token held as a string, whose user the client is not told",
      { publishableKey: "pk_1", sessionToken: "sess_1" },
      undefined,
    ],
  ])(
    "tells onOpen, before any frame, the user the session token names under %s",
    async (_case, credential, userId) => {
      // The member the stream is read as: the API sends that member's own `presence.join` to the
      // stream, which a reader tells from another member's by it.
      const doFetch = vi.fn<typeof fetch>(async () =>
        sseResponse('event: presence.snapshot\ndata: {"members":[]}\n\n'),
      );
      const collab = createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential,
          fetch: doFetch,
        }),
      );
      const seen: unknown[] = [];

      await new Promise<void>((resolve) => {
        collab.subscribeEditor(
          { id: "i1", kind: "itineraries" },
          {
            onClose: () => resolve(),
            onError: () => resolve(),
            onFrame: ({ event }) => {
              seen.push(event.type);
            },
            onOpen: (open) => {
              seen.push(open);
            },
          },
        );
      });

      expect(seen).toEqual([{ userId }, "presence.snapshot"]);
    },
  );

  test("tells onOpen nothing of an open the API refuses", async () => {
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({ errors: [{ extensions: { code: "FORBIDDEN" }, message: "m" }] }),
          {
            headers: { "Content-Type": "application/json" },
            status: 403,
          },
        ),
    );
    const collab = createCollabTransport(transportWith(doFetch));
    const onOpen = vi.fn();

    await new Promise<void>((resolve) => {
      collab.subscribeEditor(
        { id: "i1", kind: "itineraries" },
        { onClose: () => resolve(), onError: () => resolve(), onFrame: () => undefined, onOpen },
      );
    });

    expect(onOpen).not.toHaveBeenCalled();
  });

  test.each<[string, Pick<CollabStreamHandlers, "onOpen" | "onSkippedFrame">]>([
    [
      "onOpen",
      {
        onOpen: () => {
          throw new TypeError("Cannot read properties of undefined (reading 'member')");
        },
      },
    ],
    [
      "onSkippedFrame",
      {
        onSkippedFrame: () => {
          throw new TypeError("Cannot read properties of undefined (reading 'frames')");
        },
      },
    ],
  ])(
    "hands a fault of the subscriber's own %s to onError as it was thrown, as terminal",
    async (_handler, handlers) => {
      // A reopen meets the same subscriber again, so its fault ends the stream as any of its others.
      const doFetch = vi.fn<typeof fetch>(async () =>
        sseResponse('event: an-event-no-reader-knows\ndata: {"detail":"x"}\n\n'),
      );
      const collab = createCollabTransport(transportWith(doFetch));

      const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>(
        (resolve) => {
          collab.subscribeEditor(
            { id: "i1", kind: "itineraries" },
            {
              ...handlers,
              onClose: () => resolve({ error: undefined, terminal: undefined }),
              onError: (error, options) => resolve({ error, terminal: options?.terminal }),
              onFrame: () => undefined,
            },
          );
        },
      );

      expect(seen.error).toBeInstanceOf(TypeError);
      expect(seen.terminal).toBe(true);
    },
  );

  test("hands a fault of the subscriber's own onFrame to onError as it was thrown", async () => {
    // The one failure outside the client's family: the subscriber's own, which says nothing of
    // the stream and is never rewrapped as the stream's.
    const fault = new TypeError("Cannot read properties of undefined (reading 'position')");
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse("event: cursor\ndata: {}\n\n"));
    const collab = createCollabTransport(transportWith(doFetch));

    const error = await new Promise<unknown>((resolve) => {
      collab.subscribeEditor(
        { id: "i1", kind: "itineraries" },
        {
          onClose: () => resolve(undefined),
          onError: resolve,
          onFrame: () => {
            throw fault;
          },
        },
      );
    });

    expect(error).toBe(fault);
  });

  test.each<[string, Pick<CollabStreamHandlers, "onFrame" | "onLastEventId">, string]>([
    [
      "onFrame",
      {
        onFrame: () => {
          throw new TypeError("Cannot read properties of undefined (reading 'position')");
        },
      },
      "id: 7\nevent: segment.changed\ndata: {}\n\n",
    ],
    [
      "onLastEventId",
      {
        onFrame: () => undefined,
        onLastEventId: () => {
          throw new TypeError("Cannot read properties of undefined (reading 'cursor')");
        },
      },
      "id: 7\n\n",
    ],
    [
      "onFrame, with an error of the client's own family",
      {
        onFrame: () => {
          throw new MountayaServerError("getItinerary: 503", 503, []);
        },
      },
      "id: 7\nevent: segment.changed\ndata: {}\n\n",
    ],
  ])(
    "classifies a fault of the subscriber's own %s as terminal, since a reopen replays what threw",
    async (_callback, callbacks, body) => {
      // A session that reopens on every failure not marked terminal resumes from its cursor, is
      // handed the same durable frame, and throws on it again, without end. The fault is the
      // subscriber's whatever it threw: a 503 its own handler raised says nothing of the stream.
      const doFetch = vi.fn<typeof fetch>(async () => sseResponse(body));
      const collab = createCollabTransport(transportWith(doFetch));

      const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>(
        (resolve) => {
          collab.subscribeEditor(
            { id: "i1", kind: "itineraries" },
            {
              onClose: () => resolve({ error: undefined, terminal: undefined }),
              onError: (error, options) => resolve({ error, terminal: options?.terminal }),
              ...callbacks,
            },
          );
        },
      );

      expect(seen.error).toBeInstanceOf(Error);
      expect(seen.terminal).toBe(true);
    },
  );

  test("keeps a platform fault the stream itself met transient, a subscriber's earlier call having returned", async () => {
    // The control: only what a callback threw is the subscriber's. A feed that answers 503
    // after frames were handed on is the API's fault, and reopens.
    let opens = 0;
    const doFetch = vi.fn<typeof fetch>(async () => {
      opens += 1;

      return opens === 1
        ? sseResponse("id: 7\nevent: segment.changed\ndata: {}\n\n")
        : new Response(null, { status: 503 });
    });
    const collab = createCollabTransport(transportWith(doFetch));
    const subscribe = () =>
      new Promise<boolean | undefined>((resolve) => {
        collab.subscribeEditor(
          { id: "i1", kind: "itineraries" },
          {
            onClose: () => resolve(undefined),
            onError: (_error, options) => resolve(options?.terminal),
            onFrame: () => undefined,
          },
        );
      });

    await subscribe();

    expect(await subscribe()).toBe(false);
  });

  test("classifies a second copy's failure by the name it declares, not by its constructor", async () => {
    // A fetch wrapped by a layer built on another copy of this package throws that copy's
    // errors, and `instanceof` against this copy's classes refuses every one of them. Read by
    // the name each class declares, a refusal, a terminal status and an overflowing producer
    // stay terminal, and a fault of the API stays transient.
    //
    // The second copy is the same modules loaded again: every class is another constructor.
    vi.resetModules();
    const [second, secondStream] = await Promise.all([
      import("../../core/rules/errors.js"),
      import("./sse.js"),
    ]);
    const failures: ReadonlyArray<readonly [unknown, boolean]> = [
      [new second.MountayaConfigurationError("refused"), true],
      [new second.MountayaForbiddenError("forbidden", 403, []), true],
      [new secondStream.SseBufferOverflowError(1), true],
      [new second.MountayaServerError("down", 503, []), false],
    ];
    for (const [failure] of failures) {
      expect(failure).not.toBeInstanceOf(MountayaApiError);
      expect(failure).not.toBeInstanceOf(MountayaConfigurationError);
    }
    const seen: Array<boolean | undefined> = [];

    for (const [failure] of failures) {
      const doFetch = vi.fn<typeof fetch>(async () => {
        throw failure;
      });
      const collab = createCollabTransport(transportWith(doFetch));

      await new Promise<void>((resolve) => {
        collab.subscribeList("org-1", {
          onClose: () => resolve(),
          onError: (_error, options) => {
            seen.push(options?.terminal);
            resolve();
          },
          onFrame: () => undefined,
        });
      });
    }

    expect(seen).toEqual(failures.map(([, terminal]) => terminal));
  });

  test("refuses to open for a share token, which no stream accepts, terminally", async () => {
    // A share link reaches the resource it was minted for through the reads that declare one,
    // and no stream does. Refused before the open, and terminal for the same reason as the
    // acting-user refusal below: every reopen is refused the same way.
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const collab = createCollabTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { shareToken: "share_0123456789abcdef" },
        fetch: doFetch,
      }),
    );

    const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>((resolve) => {
      collab.subscribeEditor(
        { id: "i1", kind: "itineraries" },
        {
          onClose: () => resolve({ error: undefined, terminal: undefined }),
          onError: (error, options) => resolve({ error, terminal: options?.terminal }),
          onFrame: () => undefined,
        },
      );
    });

    expect(seen.error).toBeInstanceOf(MountayaConfigurationError);
    expect(String(seen.error)).toMatch(/getItineraryEvents does not accept a share token/);
    expect(seen.terminal).toBe(true);
    expect(doFetch).not.toHaveBeenCalled();
  });

  test("refuses to open under a session source reporting a token minted without user_id, terminally", async () => {
    // Both streams act as the member their session token names, so a token a source reports as
    // minted without `user_id` is refused before the open. Terminal, because every reopen is
    // refused the same way: a session that retried it would reconnect against its own client
    // forever.
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const collab = createCollabTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: {
          publishableKey: "pk_test_collab",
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
    const opens: ReadonlyArray<(handlers: CollabStreamHandlers) => void> = [
      (handlers) => collab.subscribeEditor({ id: "i1", kind: "itineraries" }, handlers),
      (handlers) => collab.subscribeList("org-1", handlers),
    ];
    const seen: Array<{ refused: boolean; terminal: boolean | undefined }> = [];

    for (const open of opens) {
      await new Promise<void>((resolve) => {
        open({
          onClose: () => resolve(),
          onError: (error, options) => {
            seen.push({
              refused: error instanceof MountayaConfigurationError,
              terminal: options?.terminal,
            });
            resolve();
          },
          onFrame: () => undefined,
        });
      });
    }

    expect(seen).toEqual([
      { refused: true, terminal: true },
      { refused: true, terminal: true },
    ]);
    expect(doFetch).not.toHaveBeenCalled();
  });

  test("opens with the session token, which names the member", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const collab = createCollabTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_test_collab", sessionToken: "sess_usr_1" },
        fetch: doFetch,
      }),
    );

    await new Promise<void>((resolve) => {
      collab.subscribeEditor(
        { id: "z1", kind: "zones" },
        { onClose: () => resolve(), onError: () => resolve(), onFrame: () => undefined },
      );
    });

    const headers = new Headers(doFetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-API-Key")).toBe("pk_test_collab");
    expect(headers.get("X-Session-Token")).toBe("sess_usr_1");
    expect(headers.get("X-User-Id")).toBeNull();
  });

  test("names the SDK on every open, a reopen from its last position included", async () => {
    // A stream's open is a request the transport makes, and carries what every request does.
    const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
    const collab = createCollabTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_test_collab", sessionToken: "sess_usr_1" },
        fetch: doFetch,
      }),
    );
    const open = (lastEventId?: string) =>
      new Promise<void>((resolve) => {
        collab.subscribeEditor(
          { id: "z1", kind: "zones" },
          { onClose: () => resolve(), onError: () => resolve(), onFrame: () => undefined },
          lastEventId === undefined ? undefined : { lastEventId },
        );
      });

    await open();
    await open("12-0");

    expect(
      doFetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("X-Mountaya-Client")),
    ).toEqual([
      `mountaya-typescript/${packageJson.version}`,
      `mountaya-typescript/${packageJson.version}`,
    ]);
    expect(new Headers(doFetch.mock.calls[1]?.[1]?.headers).get("Last-Event-ID")).toBe("12-0");
  });

  test.each<[string, (collab: CollabTransport) => Promise<unknown>]>([
    [
      "an open",
      (collab) =>
        new Promise((resolve, reject) => {
          collab.subscribeEditor(
            { id: "z1", kind: "zones" },
            { onClose: () => resolve(undefined), onError: reject, onFrame: () => undefined },
          );
        }),
    ],
    [
      "a signal",
      (collab) =>
        collab.sendSignal({ id: "z1", kind: "zones" }, { selection: null, type: "selection" }),
    ],
  ])(
    "refuses %s under a key carrying no session token, before anything is sent",
    async (_what, attempt) => {
      // Every collaboration operation pairs the key with a session token naming the member, so
      // a key alone is refused before it is sent rather than answered with a 401, and the
      // refusal says which token to mint.
      const doFetch = vi.fn<typeof fetch>(async () => sseResponse(""));
      const collab = createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { publishableKey: "pk_test_collab" },
          fetch: doFetch,
        }),
      );

      const refusal = await attempt(collab).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(refusal).toBeInstanceOf(MountayaConfigurationError);
      expect(refusal).toHaveProperty(
        "message",
        expect.stringMatching(/requires a session token minted for that member.*user_id/),
      );
      expect(doFetch).not.toHaveBeenCalled();
    },
  );

  test.each(["..", ".", ""])(
    "refuses a resource id of %j before anything is sent, naming the operation",
    async (id) => {
      // The id is percent-encoded into the path and a dot segment survives the encoding, so the
      // join would address another route: the signal of `..` posts to /v1/collab.
      const doFetch = vi.fn<typeof fetch>(async () => new Response('{"data":null}'));
      const collab = createCollabTransport(transportWith(doFetch));

      await expect(
        collab.sendSignal({ id, kind: "itineraries" }, {
          type: "selection",
          selection: null,
        } as never),
      ).rejects.toThrow(
        /^postItineraryCollab: the path .+ holds an empty segment or a dot segment/,
      );

      const seen = await new Promise<{ error: unknown; terminal: boolean | undefined }>(
        (resolve) => {
          collab.subscribeEditor(
            { id, kind: "zones" },
            {
              onClose: () => resolve({ error: undefined, terminal: undefined }),
              onError: (error, options) => resolve({ error, terminal: options?.terminal }),
              onFrame: () => undefined,
            },
          );
        },
      );

      expect(seen.error).toBeInstanceOf(MountayaConfigurationError);
      expect(String(seen.error)).toMatch(/getZoneEvents: the path /);
      // Every reopen builds the same path.
      expect(seen.terminal).toBe(true);
      expect(doFetch).not.toHaveBeenCalled();
    },
  );

  test("posts a signal and reports success", async () => {
    const doFetch = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ data: null }), { status: 200 }),
    );
    const collab = createCollabTransport(transportWith(doFetch));

    const result = await collab.sendSignal(
      { id: "i1", kind: "itineraries" },
      { entity: { id: "s1", kind: "segment" }, type: "lock.acquire" },
    );

    expect(result).toEqual({ ok: true });
    expect(doFetch.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/i1/collab");
    expect(doFetch.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(doFetch.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ entity: { id: "s1", kind: "segment" }, type: "lock.acquire" }),
    );
  });

  test("reports a signal whose answer is not JSON as the base API error, and sends it once", async () => {
    // The signal answers JSON (`{ data: null }`), so a 200 whose body is not JSON is likely
    // something on the network path, such as a captive portal or a proxy, answering in the API's
    // place. Read as accepted, it would be a lock or a draft no collaborator sees. It is reported
    // as every call that answers JSON reports it, the base API error carrying the status, since an
    // answer came, and not repeated, since it is a POST whose effect is unknown.
    let served: Response | undefined;
    const doFetch = vi.fn<typeof fetch>(async () => {
      served = new Response("<html><body>Sign in to the network</body></html>", {
        headers: { "Content-Type": "text/html" },
        status: 200,
      });

      return served;
    });
    const collab = createCollabTransport(transportWith(doFetch));

    const failure = await collab
      .sendSignal(
        { id: "i1", kind: "itineraries" },
        { entity: { id: "s1", kind: "segment" }, type: "lock.acquire" },
      )
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaApiError);
    expect(failure).not.toBeInstanceOf(MountayaConnectionError);
    expect((failure as MountayaApiError).status).toBe(200);
    expect((failure as MountayaApiError).cause).toBeInstanceOf(SyntaxError);
    expect((failure as Error).message).toMatch(/^postItineraryCollab: the 200 answer is not JSON/);
    expect(served?.bodyUsed).toBe(true);
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  test("reports a signal whose answer broke off as a connection error, and sends it once", async () => {
    // The API answered, so the signal took effect, and only its answer was lost on the way. The
    // runtime's own failure is outside the family a caller catches, so it is reported as the
    // connection failure it is; a signal is idempotent, so asking again is the remedy it names.
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"data":'));
              controller.error(new Error("the socket closed"));
            },
          }),
          { headers: { "Content-Type": "application/json" }, status: 200 },
        ),
    );
    const collab = createCollabTransport(transportWith(doFetch));

    const failure = await collab
      .sendSignal(
        { id: "i1", kind: "itineraries" },
        { entity: { id: "s1", kind: "segment" }, type: "lock.acquire" },
      )
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect((failure as MountayaConnectionError).cause).toBeDefined();
    expect((failure as Error).message).toMatch(
      /^postItineraryCollab: the response arrived and its body broke off before it was complete\. Retry the call/,
    );
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  test("reads the holder out of a lock contention rather than throwing", async () => {
    // The holder rides the envelope's top-level extensions.metadata, which the typed error
    // carries as `metadata`, so the answer is read off the one classification of the body.
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [{ message: "locked" }],
            extensions: { metadata: { holder: { id: "u9" } } },
          }),
          { status: 409 },
        ),
    );
    const collab = createCollabTransport(transportWith(doFetch));

    await expect(
      collab.sendSignal(
        { id: "z1", kind: "zones" },
        { entity: { id: "z1", kind: "zone" }, type: "lock.acquire" },
      ),
    ).resolves.toEqual({ holderId: "u9", ok: false });
  });

  test("names no holder when the entity is merely unlocked", async () => {
    // The nil uuid is what a 409 carries when the rejected operation named an entity nobody
    // holds (a draft sent without its lock), so there is no member to report.
    const doFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            extensions: {
              metadata: { holder: { id: "00000000-0000-0000-0000-000000000000" } },
            },
          }),
          { status: 409 },
        ),
    );
    const collab = createCollabTransport(transportWith(doFetch));

    await expect(
      collab.sendSignal(
        { id: "i1", kind: "itineraries" },
        { entity: { id: "s1", kind: "segment" }, draft: {}, type: "draft.update" },
      ),
    ).resolves.toEqual({ holderId: undefined, ok: false });
  });

  test("names no holder when the body is not the envelope", async () => {
    const doFetch = vi.fn<typeof fetch>(async () => new Response("nope", { status: 409 }));
    const collab = createCollabTransport(transportWith(doFetch));

    await expect(
      collab.sendSignal(
        { id: "i1", kind: "itineraries" },
        { entity: { id: "s1", kind: "segment" }, type: "lock.release" },
      ),
    ).resolves.toEqual({ holderId: undefined, ok: false });
  });

  test("throws the client's own error family on any other failure", async () => {
    // A 409 is the contention branch above and returns; every other non-ok status is a real
    // failure, and it gets the class anything else from this client would get.
    const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    const collab = createCollabTransport(transportWith(doFetch));

    await expect(
      collab.sendSignal({ id: "i1", kind: "itineraries" }, { position: null, type: "cursor" }),
    ).rejects.toBeInstanceOf(MountayaForbiddenError);
  });

  test("names the signal operation in the failure it throws", async () => {
    // The message a log line carries names the call, as every other failure of this client
    // does, so a refused zone signal reads as that operation rather than as a generic label.
    const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    const collab = createCollabTransport(transportWith(doFetch));

    const failure = await collab
      .sendSignal({ id: "z1", kind: "zones" }, { position: null, type: "cursor" })
      .catch((error: unknown) => error);

    expect((failure as Error).message).toMatch(/^postZoneCollab: 403/);
  });

  test.each([
    ["itineraries", "i1"],
    ["zones", "z1"],
  ] as const)(
    "repeats a signal to %s answered 503 with no key, since a signal is idempotent",
    async (kind, id) => {
      // A signal restates where its sender is, so the operation declares itself idempotent and
      // takes no `Idempotency-Key`: the repeat is safe on its own, and no attempt carries one.
      vi.useFakeTimers();

      try {
        const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
        const collab = createCollabTransport(transportWith(doFetch));

        const failure = collab
          .sendSignal({ id, kind }, { selection: null, type: "selection" })
          .catch((error: unknown) => error);
        await vi.runAllTimersAsync();

        expect(await failure).toBeInstanceOf(MountayaServerError);
        expect(doFetch).toHaveBeenCalledTimes(defaultRetry.maxRetries + 1);
        expect(
          doFetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")),
        ).toEqual(Array.from({ length: defaultRetry.maxRetries + 1 }, () => null));
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test.each([
    ["itineraries", "i1"],
    ["zones", "z1"],
  ] as const)(
    "sends a signal to %s that succeeds at once without an Idempotency-Key",
    async (kind, id) => {
      // The happy path carries no key either: the key is not something a retry adds.
      const doFetch = vi.fn<typeof fetch>(
        async () => new Response(JSON.stringify({ data: null }), { status: 200 }),
      );
      const collab = createCollabTransport(transportWith(doFetch));

      const result = await collab.sendSignal({ id, kind }, { position: null, type: "cursor" });

      expect(result).toEqual({ ok: true });
      expect(doFetch).toHaveBeenCalledTimes(1);
      expect(new Headers(doFetch.mock.calls[0]?.[1]?.headers).get("Idempotency-Key")).toBeNull();
    },
  );

  test("repeats a signal answered 429, as every call is, and then reports the rate limit", async () => {
    // A 429 says the request was not taken, so repeating it is safe whatever the method: the
    // signal is sent again as often as the default policy repeats a call.
    vi.useFakeTimers();

    try {
      const doFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }));
      const collab = createCollabTransport(transportWith(doFetch));

      const failure = collab
        .sendSignal({ id: "i1", kind: "itineraries" }, { selection: null, type: "selection" })
        .catch((error: unknown) => error);
      await vi.runAllTimersAsync();

      expect(await failure).toBeInstanceOf(MountayaRateLimitError);
      expect(doFetch).toHaveBeenCalledTimes(defaultRetry.maxRetries + 1);
      expect(defaultRetry.maxRetries).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

/** What one call put on the wire, or the refusal it met before anything was sent. */
type Wire =
  | { readonly refused: string }
  | {
      readonly body: unknown;
      readonly credentials: RequestCredentials | undefined;
      readonly headers: Readonly<Record<string, string>>;
      readonly method: string;
      readonly url: string;
    };

/** The headers a credential is spelled with, which is what the two sides are compared on. */
const CREDENTIAL_HEADER_NAMES = ["x-api-key", "x-session-token", "x-share-token"];

/** A session source holding a token minted for `userId`, `null` for none. */
const sourceNaming = (userId: string | null) => ({
  getSnapshot: () => ({ error: undefined, isLoading: false, token: "sess_1", userId }),
  subscribe: () => () => {},
});

/** Every shape a credential takes, so each refusal and each header is asked of both sides. */
const WIRE_CREDENTIALS: readonly Credential[] = [
  { publishableKey: "pk_1" },
  { publishableKey: "pk_1", sessionToken: "sess_1" },
  { publishableKey: "pk_1", sessionToken: sourceNaming("usr_1") },
  { publishableKey: "pk_1", sessionToken: sourceNaming(null) },
  { shareToken: "share_1" },
  { cookie: true, shareToken: "share_1" },
  { cookie: true },
];

/**
 * wireOf answers what `call` put on the wire over a client holding `credential`: the one request
 * it made, or the configuration error it was refused with before making one.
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
    body: init?.body ?? undefined,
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

/** opened settles once the stream `open` opens has closed, and rejects with what it failed with. */
const opened = (
  transport: MountayaTransport,
  open: (collab: CollabTransport, handlers: CollabStreamHandlers) => () => void,
): Promise<void> =>
  new Promise((resolve, reject) => {
    open(createCollabTransport(transport), {
      onClose: () => resolve(),
      onError: reject,
      onFrame: () => {},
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

describe("the collaboration transport beside the generated operations it restates", () => {
  // An id that needs encoding, so a path joined another way shows.
  const id = "8f14 e45f/\u00e9";
  const signal = { selection: null, type: "selection" } as const;

  // The transport writes each stream's path, operation and credential declaration by hand, since
  // a stream is not read through `request`. The generated operation of the same id states the
  // contract's, so the two are asked the same question under every credential: a contract that
  // moves a path or a requirement regenerates the operation, and this is what then fails.
  test.each<
    [
      string,
      (transport: MountayaTransport) => Promise<unknown>,
      (transport: MountayaTransport) => Promise<unknown>,
    ]
  >([
    [
      "getItineraryEvents",
      declared((transport) => getItineraryEvents(transport, { itinerary_id: id })),
      (transport) =>
        opened(transport, (collab, handlers) =>
          collab.subscribeEditor({ id, kind: "itineraries" }, handlers),
        ),
    ],
    [
      "getZoneEvents",
      declared((transport) => getZoneEvents(transport, { zone_id: id })),
      (transport) =>
        opened(transport, (collab, handlers) =>
          collab.subscribeEditor({ id, kind: "zones" }, handlers),
        ),
    ],
    [
      "getOrganizationEvents",
      declared((transport) => getOrganizationEvents(transport, { organization_id: id })),
      (transport) => opened(transport, (collab, handlers) => collab.subscribeList(id, handlers)),
    ],
    [
      "postItineraryCollab",
      (transport) => postItineraryCollab(transport, { body: signal, itinerary_id: id }),
      (transport) =>
        createCollabTransport(transport).sendSignal({ id, kind: "itineraries" }, signal),
    ],
    [
      "postZoneCollab",
      (transport) => postZoneCollab(transport, { body: signal, zone_id: id }),
      (transport) => createCollabTransport(transport).sendSignal({ id, kind: "zones" }, signal),
    ],
  ])(
    "sends %s as its generated operation does, and refuses what it refuses",
    async (_operationId, generated, written) => {
      const outcomes: Wire[] = [];
      for (const credential of WIRE_CREDENTIALS) {
        const expected = await wireOf(credential, generated);

        expect(await wireOf(credential, written), JSON.stringify(credential)).toEqual(expected);
        outcomes.push(expected);
      }

      // The control: the credentials above do part the operation's answers, so a pair of sides
      // that both sent everything, or both refused everything, is not what passed.
      expect(outcomes.some((outcome) => "refused" in outcome)).toBe(true);
      expect(outcomes.some((outcome) => "url" in outcome)).toBe(true);
    },
  );
});
