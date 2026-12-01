import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import {
  MountayaAuthenticationError,
  MountayaTransport,
  SessionTokenEngine,
} from "@mountaya/client";
import {
  type CollabEvent,
  type CollabSignal,
  type CollabSignalResult,
  type CollabStreamHandlers,
  type CollabTransport,
  createCollabTransport,
} from "@mountaya/client/events";

import {
  MountayaElementsError,
  MountayaElementsForbiddenError,
} from "../../errors/rules/errors.js";
import type { CollabContext, CollabDispatch, CollabTools } from "../rules/dispatch.js";
import { CollabEngine, CollabListEngine } from "./session.js";

/**
 * How a session ends when its stream cannot be revived.
 *
 * A terminal failure (a status repeating cannot change, a credential refused before the open)
 * stops the loop rather than reconnecting into the same answer forever. Stopping is half of it:
 * a loop that stopped SILENTLY would leave a surface that looked live and never updated, with
 * nothing anywhere to say why. The other half is telling the host, once, with the failure.
 */

/** Tool names of no product in particular; nothing here dispatches through them. */
const tools: CollabTools = {
  changeApply: "host/changed",
  listApply: "host/listing-changed",
  lockClear: "host/lock-released",
  lockSet: "host/lock-taken",
  lockSnapshot: "host/locks-arrived",
  peerDraftClear: "host/sketch-ended",
  peerDraftSet: "host/sketch-advanced",
  peerSelectionSet: "host/selection-changed",
  presenceClear: "host/member-left",
  presenceSet: "host/member-joined",
  presenceSnapshot: "host/roster-arrived",
};

const bus: CollabDispatch<CollabContext> = { dispatchUnsafe: () => undefined };

// Every reopen waits a draw from zero to a ceiling that doubles (`reconnectDelayMs`), and a draw
// near zero rounds to no wait at all. Pinned at the middle of its range, the wait a case steps a
// fake clock past is the same on every run: 250 ms after the first open that made no progress,
// 500 ms after the second.
beforeEach(() => {
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

const ctx: CollabContext = { viewer: { getUserId: () => "me" } };

/**
 * surfacedFaults collects what a session hands the runtime as an uncaught error, in place of
 * throwing it: each entry is the microtask the session queued, which throws the fault when run.
 * The stub goes with `vi.unstubAllGlobals()`.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

/**
 * A transport whose every open fails the same way, on a microtask as an awaited fetch would,
 * counting the opens.
 */
const failingTransport = (error: unknown, terminal: boolean) => {
  let opens = 0;
  const fail = (handlers: CollabStreamHandlers): (() => void) => {
    opens += 1;
    void Promise.resolve().then(() => handlers.onError(error, { terminal }));

    return () => {};
  };
  const transport: CollabTransport = {
    sendSignal: async () => ({ ok: true }),
    subscribeEditor: (_resource, handlers) => fail(handlers),
    subscribeList: (_organizationId, handlers) => fail(handlers),
  };

  return { opens: () => opens, transport };
};

describe("a collaboration session whose stream fails terminally", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("stops after one open and surfaces the failure once", async () => {
    vi.useFakeTimers();
    const failure = new Error("collab events: 402");
    const { opens, transport } = failingTransport(failure, true);
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport,
    });

    session.start();
    // Well past the reconnect ceiling: a loop that retried would have opened again.
    await vi.advanceTimersByTimeAsync(60_000);

    expect(opens()).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);

    session.dispose();
  });

  test("an onError that throws surfaces on a microtask and leaves no rejection unhandled", async () => {
    vi.useFakeTimers();
    const surfaced = surfacedFaults();
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);
    try {
      const fault = new Error("the host's own fault");
      const { transport } = failingTransport(new Error("collab events: 403"), true);
      const session = new CollabEngine({
        bus,
        ctx,
        onError: () => {
          throw fault;
        },
        resource: { id: "itin-1", kind: "itineraries" },
        tools: tools,
        transport,
      });

      session.start();
      await vi.advanceTimersByTimeAsync(1_000);
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(unhandled).toEqual([]);
      expect(surfaced).toHaveLength(1);
      expect(() => surfaced[0]?.()).toThrow(fault);
    } finally {
      process.off("unhandledRejection", record);
      vi.unstubAllGlobals();
    }
  });

  test("surfaces the failure from the organization list stream too", async () => {
    vi.useFakeTimers();
    const failure = new Error("collab events: 400");
    const { opens, transport } = failingTransport(failure, true);
    const onError = vi.fn();
    const session = new CollabListEngine({
      bus,
      ctx,
      onError,
      organizationId: "org-1",
      tools: tools,
      transport,
    });

    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(opens()).toBe(1);
    expect(onError).toHaveBeenCalledWith(failure);

    session.dispose();
  });

  test("stops after an open whose subscribe throws, and surfaces what it threw once", async () => {
    // A transport that throws from subscribe itself opened nothing, and would throw the same
    // way on every reopen. Thrown on, it rejects the loop's own promise, which nothing awaits:
    // the session stops with no word to its host.
    vi.useFakeTimers();
    const failure = new Error("collab transport: no stream for this resource");
    let opens = 0;
    const refuse = (): never => {
      opens += 1;

      throw failure;
    };
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: refuse,
      subscribeList: refuse,
    };
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport,
    });

    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(opens).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);

    session.dispose();
  });

  test("keeps reconnecting after a transient failure, and surfaces nothing", async () => {
    // The control. A transient drop is background noise the session recovers from alone, so
    // a host told about every one of them would be told about the weather.
    vi.useFakeTimers();
    const { opens, transport } = failingTransport(new Error("collab events: 503"), false);
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport,
    });

    session.start();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(opens()).toBeGreaterThan(1);
    expect(onError).not.toHaveBeenCalled();

    session.dispose();
  });
});

/**
 * recordingTransport records the resume position of every editor-stream open, and hands each
 * open's handlers to `script` with its zero-based position among the opens.
 */
const recordingTransport = (
  script: (handlers: CollabStreamHandlers, index: number) => void,
): { opens: Array<string | undefined>; transport: CollabTransport } => {
  const opens: Array<string | undefined> = [];
  const transport: CollabTransport = {
    sendSignal: async () => ({ ok: true }),
    subscribeEditor: (_resource, handlers, options) => {
      opens.push(options?.lastEventId);
      script(handlers, opens.length - 1);

      return () => {};
    },
    subscribeList: () => () => {},
  };

  return { opens, transport };
};

describe("the position a collaboration session resumes from", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a position a record names without a frame moves the cursor, and the reconnect resumes from it", async () => {
    vi.useFakeTimers();
    const { opens, transport } = recordingTransport((handlers, index) => {
      if (index === 0) {
        void Promise.resolve().then(() => {
          handlers.onLastEventId?.("1700000000000-0");
          handlers.onClose("ended");
        });
      }
    });
    const session = new CollabEngine({
      bus,
      ctx,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport,
    });

    session.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(opens).toEqual([undefined, "1700000000000-0"]);

    session.dispose();
  });

  test("a position a settled attempt reports late moves nothing", async () => {
    // The attempt that closed hands its handlers back to nobody, so a position it reports once
    // the loop reopened is stale, and taken, it would send the next reopen somewhere the stream
    // never took the session.
    vi.useFakeTimers();
    const attempts: CollabStreamHandlers[] = [];
    const { opens, transport } = recordingTransport((handlers) => {
      attempts.push(handlers);
    });
    const session = new CollabEngine({
      bus,
      ctx,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport,
    });

    session.start();
    attempts[0]?.onClose("ended");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(opens).toHaveLength(2);

    attempts[0]?.onLastEventId?.("99");
    attempts[1]?.onError(new Error("collab events: 503"), { terminal: false });
    await vi.advanceTimersByTimeAsync(30_000);

    expect(opens).toEqual([undefined, undefined, undefined]);

    session.dispose();
  });

  test("the client's own transport reconnects with the position a record named without a frame", async () => {
    // Over the wire: `id:` alone ends the first open, and the reconnect sends it as
    // Last-Event-ID, so the API replays nothing the session has already read.
    vi.useFakeTimers();
    const resumedFrom: Array<string | null> = [];
    const doFetch: typeof fetch = async (_input, init) => {
      resumedFrom.push(new Headers(init?.headers).get("Last-Event-ID"));
      if (resumedFrom.length > 1) {
        // Parked until the session is disposed.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        });
      }

      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("id: 1700000000000-0\n\n"));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    };
    const session = new CollabEngine({
      bus,
      ctx,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(resumedFrom).toEqual([null, "1700000000000-0"]);

    session.dispose();
  });

  test("the client's own transport drops a cursor a resumed stream clears before naming another", async () => {
    // The second attempt resumes from the first one's position, and its first record clears it,
    // so the third sends none rather than asking for a replay from a position the stream dropped.
    vi.useFakeTimers();
    const resumedFrom: Array<string | null> = [];
    const doFetch: typeof fetch = async (_input, init) => {
      resumedFrom.push(new Headers(init?.headers).get("Last-Event-ID"));
      if (resumedFrom.length > 2) {
        // Parked until the session is disposed.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        });
      }

      const text = resumedFrom.length === 1 ? "id: 1700000000000-0\n\n" : "id:\n\n";

      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    };
    const session = new CollabEngine({
      bus,
      ctx,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    // Long enough for both reopens, and short of the bound on the parked open's wait for an
    // answer, past which the client's reader would give it up and the session would open again.
    await vi.advanceTimersByTimeAsync(30_000);

    expect(resumedFrom).toEqual([null, "1700000000000-0", null]);

    session.dispose();
  });

  test("the client's own transport reopens a stream gone silent, from its cursor", async () => {
    // A half-open connection delivers nothing and never closes, so a read waiting on it waits for
    // as long as the surface is open while the feed it shows goes stale. The client's reader gives
    // a stream that carried nothing, not even the heartbeat, past its stall window up as dropped,
    // and the session reopens it from the last position it named.
    vi.useFakeTimers();
    const resumedFrom: Array<string | null> = [];
    const doFetch: typeof fetch = async (_input, init) => {
      resumedFrom.push(new Headers(init?.headers).get("Last-Event-ID"));
      if (resumedFrom.length > 1) {
        // Parked until the session is disposed.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        });
      }

      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("id: 1700000000000-0\n\n"));
          },
        }),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    };
    const session = new CollabEngine({
      bus,
      ctx,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(resumedFrom).toEqual([null, "1700000000000-0"]);

    session.dispose();
  });

  test("the client's own transport reopens an open whose headers never arrive", async () => {
    vi.useFakeTimers();
    let opens = 0;
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: (_input, init) => {
            opens += 1;

            return new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("Aborted", "AbortError")),
              );
            });
          },
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    // The first open was given up and the second is waiting: a dropped connection, which the
    // session recovers from alone and tells the host nothing about.
    expect(opens).toBe(2);
    expect(onError).not.toHaveBeenCalled();

    session.dispose();
  });
});

/** The editor stream every test below opens. */
const resource = { id: "itin-1", kind: "itineraries" } as const;

/**
 * openingSnapshots are the two frames the editor stream writes to a connection as it opens: the
 * roster and the held locks.
 */
const openingSnapshots = (): CollabEvent[] => [
  { members: [], type: "presence.snapshot" },
  { locks: [], type: "lock.snapshot" },
];

/**
 * arrivalOf is the `presence.join` the editor stream broadcasts as the first stream of `userId`
 * opens. The local member is `me`, as the viewer of every session here names them.
 */
const arrivalOf = (userId: string): CollabEvent => ({
  connected_at: new Date("2026-01-01T00:00:00Z"),
  type: "presence.join",
  user_id: userId,
});

/**
 * droppingTransport opens an editor stream that delivers `frames` and closes, on a microtask as a
 * read would, for each of its first `drops` opens, and parks every open after them. The cap is what
 * keeps a loop that reopens with no wait at all finite, so a test can count the opens it made.
 */
const droppingTransport = (
  frames: () => CollabEvent[],
  drops: number,
): { opens: () => number; transport: CollabTransport } => {
  let opens = 0;
  const transport: CollabTransport = {
    sendSignal: async () => ({ ok: true }),
    subscribeEditor: (_resource, handlers) => {
      opens += 1;
      if (opens <= drops) {
        void Promise.resolve().then(() => {
          for (const event of frames()) {
            handlers.onFrame({ event });
          }

          handlers.onClose("ended");
        });
      }

      return () => {};
    },
    subscribeList: () => () => {},
  };

  return { opens: () => opens, transport };
};

/** encode writes one Server-Sent Events record as the bytes a stream body carries. */
const encode = (record: string): Uint8Array => new TextEncoder().encode(`${record}\n\n`);

describe("a collaboration stream that keeps ending", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a stream that drops right after its opening snapshots waits out a jittered backoff", async () => {
    // Every open of an editor stream begins with a roster and a lock snapshot, so a stream that
    // sends the two and drops has shown that it opened and nothing more. Read as progress, the
    // pair would have the session reopen with no wait at all, for as long as whatever ends the
    // stream keeps ending it: a replay the API fails, a proxy that cuts every connection.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const { opens, transport } = droppingTransport(openingSnapshots, 10);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(opens()).toBe(1);

    // Each wait is drawn uniformly below a ceiling that starts at half a second and doubles, so a
    // draw at the middle of the range waits a quarter of a second, then half a second. A session
    // that waited the ceiling itself would reopen in step with every other session the same
    // failure dropped.
    await vi.advanceTimersByTimeAsync(249);
    expect(opens()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(opens()).toBe(2);
    await vi.advanceTimersByTimeAsync(499);
    expect(opens()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(opens()).toBe(3);

    session.dispose();
  });

  test("a stream that stayed up through a snapshot re-write reopens at once when it drops", async () => {
    // The contract re-writes both snapshots down a connection every few seconds, so a second one
    // of a kind is the stream having stayed up: a healthy feed a proxy cycles resumes at once.
    vi.useFakeTimers();
    const { opens, transport } = droppingTransport(
      () => [...openingSnapshots(), { members: [], type: "presence.snapshot" }],
      1,
    );
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(opens()).toBe(2);

    session.dispose();
  });

  test("a stream that drops right after the member's own arrival waits out the backoff as well", async () => {
    // The API broadcasts a member's arrival as their first stream opens, and the broadcast reaches
    // that stream as it reaches every other. The frame follows the snapshots on such an open and
    // shows no more than they do: read as progress, it would have a stream that sends the three
    // and drops reopen with no wait at all, on every open.
    vi.useFakeTimers();
    const { opens, transport } = droppingTransport(
      () => [...openingSnapshots(), arrivalOf("me")],
      10,
    );
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(opens()).toBe(1);

    // The draws of the first two ceilings, at the middle of their range.
    await vi.advanceTimersByTimeAsync(249);
    expect(opens()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(opens()).toBe(2);
    await vi.advanceTimersByTimeAsync(499);
    expect(opens()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(opens()).toBe(3);

    session.dispose();
  });

  test.each([
    ["another member's arrival", (): CollabEvent[] => [arrivalOf("peer-1")]],
    [
      "a frame past the member's own arrival",
      (): CollabEvent[] => [arrivalOf("me"), { type: "presence.leave", user_id: "peer-1" }],
    ],
  ])("a stream that delivered %s reopens at once when it drops", async (_case, frames) => {
    // The control: a peer's arrival is a frame the stream stayed up to deliver, as any other is,
    // and the member's own arrival takes nothing from the frames behind it.
    vi.useFakeTimers();
    const { opens, transport } = droppingTransport(() => [...openingSnapshots(), ...frames()], 1);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(opens()).toBe(2);

    session.dispose();
  });

  /**
   * openingTransport opens an editor stream whose first open is answered as the user `member`
   * names, delivers `frames` and the frames the transport skips among them where `skipped` says,
   * then closes, and parks every open after it.
   */
  const openingTransport = (
    member: string | undefined,
    frames: () => CollabEvent[],
    skipped = 0,
  ): { opens: () => number; transport: CollabTransport } => {
    let opens = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => {
        opens += 1;
        if (opens === 1) {
          void Promise.resolve().then(() => {
            handlers.onOpen?.({ userId: member });
            for (const event of frames()) {
              handlers.onFrame({ event });
            }
            for (let frame = 0; frame < skipped; frame += 1) {
              handlers.onSkippedFrame?.();
            }

            handlers.onClose("ended");
          });
        }

        return () => {};
      },
      subscribeList: () => () => {},
    };

    return { opens: () => opens, transport };
  };

  test("a stream that delivered a frame the transport skips past its opening snapshots reopens at once", async () => {
    // A frame naming a kind this build does not know, or carrying data it cannot read, is
    // skipped by the transport and is still one the stream stayed up to deliver.
    vi.useFakeTimers();
    const { opens, transport } = openingTransport(undefined, openingSnapshots, 1);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(opens()).toBe(2);

    session.dispose();
  });

  test("the arrival of the user the session token names shows no progress, whoever the viewer names", async () => {
    // The API sends the arrival of the member the token names, so that is the member the stream
    // is read as: the viewer's user is read only where the client is not told the token's.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(1);
    const { opens, transport } = openingTransport("token-user", () => [
      ...openingSnapshots(),
      arrivalOf("token-user"),
    ]);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(opens()).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(opens()).toBe(2);

    session.dispose();
  });

  test("the arrival of the user the viewer names is a peer's where the session token names another", async () => {
    vi.useFakeTimers();
    const { opens, transport } = openingTransport("token-user", () => [
      ...openingSnapshots(),
      arrivalOf("me"),
    ]);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(opens()).toBe(2);

    session.dispose();
  });

  test("a viewer that cannot name the member ends no read over an arrival, which then shows no progress", async () => {
    // The session asks its viewer whose arrival a frame is. Thrown on, a viewer's fault would
    // reach the transport as the subscriber's own, which ends the stream for good.
    vi.useFakeTimers();
    const hand = handTransport();
    const session = new CollabEngine({
      bus,
      ctx: {
        viewer: {
          getUserId: () => {
            throw new Error("the viewer is not ready");
          },
        },
      },
      resource: resource,
      tools: tools,
      transport: hand.transport,
    });

    session.start();
    const [open] = hand.editor;
    for (const event of openingSnapshots()) {
      open?.onFrame({ event });
    }

    expect(() => open?.onFrame({ event: arrivalOf("peer-1") })).not.toThrow();

    // An arrival nobody can attribute is no evidence that the stream stays up: the drop behind
    // it waits the first ceiling's draw, as one behind the member's own arrival does.
    open?.onClose("ended");
    await vi.advanceTimersByTimeAsync(249);
    expect(hand.editor).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(hand.editor).toHaveLength(2);

    session.dispose();
  });

  test("an open the API answers with a 500 keeps reopening, on the jittered backoff", async () => {
    // A 500 says nothing about the request that a later open could not change, so a collaboration
    // stream, which nobody is waiting on, keeps reopening on one. What bounds it is the backoff.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    let opens = 0;
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: resource,
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: async () => {
            opens += 1;

            return new Response(JSON.stringify({ errors: [] }), {
              headers: { "Content-Type": "application/json" },
              status: 500,
            });
          },
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(opens).toBe(1);

    await vi.advanceTimersByTimeAsync(250);
    expect(opens).toBe(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(opens).toBe(3);
    expect(onError).not.toHaveBeenCalled();

    session.dispose();
  });

  test("a frame the session cannot apply is dropped, and the stream it arrived on reads on", async () => {
    // A roster snapshot with no roster in it cannot be applied. Thrown into the transport, it
    // would end the read, which the transport reports as the read failing, and with the snapshot
    // that opens every read counted as progress the session would reopen at once into the same
    // frame: every frame behind it on the stream lost for as long as the producer sends it.
    vi.useFakeTimers();
    const dispatched: string[] = [];
    const recording: CollabDispatch<CollabContext> = {
      dispatchUnsafe: (_context, name) => {
        dispatched.push(name);

        return undefined;
      },
    };
    const connections: AbortSignal[] = [];
    const doFetch: typeof fetch = async (_input, init) => {
      const signal = init?.signal ?? new AbortController().signal;
      connections.push(signal);
      const aborted = (): DOMException => new DOMException("Aborted", "AbortError");
      if (connections.length > 10) {
        // Parked until the session lets it go, so a session reopening in a loop ends one.
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(aborted()));
        });
      }

      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encode("event: presence.snapshot\ndata: {}"));
            controller.enqueue(
              encode(
                `id: 1700000000000-0\nevent: segment.changed\ndata: ${JSON.stringify({
                  action: "updated",
                  actor_id: "peer-1",
                  id: "seg-1",
                  itinerary_id: "itin-1",
                  kind: "segment",
                  occurred_at: "2026-07-09T10:00:00Z",
                  organization_id: "org-1",
                  revision: 3,
                })}`,
              ),
            );
            // Held open past the two records for as long as the connection lasts, as a live
            // stream is.
            signal.addEventListener("abort", () => controller.error(aborted()));
          },
        }),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    };
    const session = new CollabEngine({
      bus: recording,
      ctx,
      resource: resource,
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    // Past the window a burst of changes is coalesced over.
    await vi.advanceTimersByTimeAsync(1_000);

    expect(connections).toHaveLength(1);
    expect(dispatched).toEqual([tools.changeApply]);

    session.dispose();
    expect(connections[0]?.aborted).toBe(true);
  });

  test("an attempt that failed is released before the stream reopens", async () => {
    // A transport reports a failure through onError, and nothing obliges it to have let its
    // connection go first. Left to it, every failed attempt could keep a socket, and on HTTP/1.1
    // six of them hold the whole per-origin pool, so every request beside them stalls.
    vi.useFakeTimers();
    const released: number[] = [];
    let opens = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => {
        opens += 1;
        const attempt = opens;
        if (attempt === 1) {
          void Promise.resolve().then(() =>
            handlers.onError(new Error("collab events: 503"), { terminal: false }),
          );
        }

        return () => {
          released.push(attempt);
        };
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(opens).toBe(2);
    expect(released).toEqual([1]);

    session.dispose();
    expect(released).toEqual([1, 2]);
  });

  test("an attempt the transport fails from inside subscribe is released too", async () => {
    // A credential the transport refuses before the open settles the attempt before subscribe has
    // even returned its release, so the release has to be reached for once it exists.
    vi.useFakeTimers();
    const released: number[] = [];
    let opens = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => {
        opens += 1;
        const attempt = opens;
        if (attempt === 1) {
          handlers.onError(new Error("collab events: refused"), { terminal: false });
        }

        return () => {
          released.push(attempt);
        };
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(opens).toBe(2);
    expect(released).toEqual([1]);

    session.dispose();
  });

  test("an attempt that ends on its own leaves no abort listener on its signal", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers, options) => {
        signals.push(options?.signal ?? new AbortController().signal);
        if (signals.length === 1) {
          void Promise.resolve().then(() => handlers.onClose("ended"));
        }

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(signals).toHaveLength(2);
    expect(getEventListeners(signals[0] as AbortSignal, "abort")).toHaveLength(0);

    session.dispose();
  });
});

/**
 * answerableTransport records the signals a session sends and holds each one of the `held` types
 * unanswered until the test answers it, so a test decides the order the API hears them in.
 * Answers go to the held signals in the order they are sent.
 */
const answerableTransport = (
  held: readonly CollabSignal["type"][] = ["draft.update"],
): {
  answer: (answer?: "ok" | "failed") => void;
  sent: string[];
  transport: CollabTransport;
} => {
  const sent: string[] = [];
  const answers: Array<(answer: "ok" | "failed") => void> = [];
  const transport: CollabTransport = {
    sendSignal: (_resource, signal) => {
      sent.push(signal.type);
      if (!held.includes(signal.type)) {
        return Promise.resolve({ ok: true });
      }

      return new Promise<CollabSignalResult>((resolve, reject) => {
        answers.push((answer) =>
          answer === "ok" ? resolve({ ok: true }) : reject(new Error("collab signal: 503")),
        );
      });
    },
    subscribeEditor: () => () => {},
    subscribeList: () => () => {},
  };

  return {
    answer: (answer = "ok") => answers.shift()?.(answer),
    sent,
    transport,
  };
};

/**
 * streamOf answers each of `reads` as one read of a `text/event-stream` body that stays open, as
 * a live stream does until the API ends it or the reader lets it go. A position a record names
 * with no frame is reported once the read naming it is handled, so a case that ends a stream
 * right after one names it in a read of its own.
 */
const streamOf = (...reads: string[]): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const read of reads) {
          controller.enqueue(encoder.encode(read));
        }
      },
    }),
    { headers: { "Content-Type": "text/event-stream" }, status: 200 },
  );

describe("a collaboration stream that ends with its credential", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a close as reconnect reopens at once, and the count of opens without progress starts again", async () => {
    // The API ends a stream when the session token it was opened with expires, and the reopen
    // carries the token the client holds now. That is no drop: the session neither waits nor
    // counts it, so the drop after it waits the first ceiling's draw again.
    vi.useFakeTimers();
    const opened: number[] = [];
    const { transport } = recordingTransport((handlers, index) => {
      opened.push(Date.now());
      const end = [
        () => handlers.onError(new TypeError("Failed to fetch"), { terminal: false }),
        () => handlers.onError(new TypeError("Failed to fetch"), { terminal: false }),
        () => handlers.onClose("reconnect"),
        () => handlers.onError(new TypeError("Failed to fetch"), { terminal: false }),
      ][index];
      if (end !== undefined) {
        void Promise.resolve().then(end);
      }
    });
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(10_000);

    // Draws at the middle of the range: 250 ms after the first drop, 500 ms after the second,
    // none after the reconnect, and 250 ms after the drop that follows it.
    const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
    expect(waits).toEqual([250, 500, 0, 250]);

    session.dispose();
  });

  test("the client's own transport reopens at once from its cursor, and a 401 on that reopen ends the session", async () => {
    // Over the wire: the stream names a position, then ends with its credential. The reopen
    // leaves at once with the position, and the API answering it 401 says the credential is
    // gone: opening again would repeat the answer, so the session stops and says so once.
    vi.useFakeTimers();
    const resumedFrom: Array<string | null> = [];
    const doFetch: typeof fetch = async (_input, init) => {
      resumedFrom.push(new Headers(init?.headers).get("Last-Event-ID"));
      if (resumedFrom.length > 1) {
        return new Response(JSON.stringify({ errors: [{ code: "UNAUTHORIZED" }] }), {
          headers: { "Content-Type": "application/json" },
          status: 401,
        });
      }

      return new Response(
        new ReadableStream<Uint8Array>({
          // Two reads: a position the reader reports once the read that named it is handled,
          // then the end of the credential, which stops the read where it stands.
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode("id: 1700000000000-0\n\n"));
            controller.enqueue(
              encoder.encode('event: reconnect\ndata: {"reason":"credential-expired"}\n\n'),
            );
          },
        }),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    };
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: resource,
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(resumedFrom).toEqual([null, "1700000000000-0"]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(resumedFrom).toHaveLength(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(MountayaAuthenticationError);

    session.dispose();
  });

  test("an interrupted stream reopens at once with the session token already held and its cursor, minting none", async () => {
    // The API could not keep delivering the stream, its reader having fallen behind or its
    // subscription lost, and the credential is intact: the reopen carries the token the client
    // holds, from the last change read, and the application's endpoint is not asked again.
    vi.useFakeTimers();
    const mint = vi.fn(async () => ({
      expires_at: new Date(Date.now() + 300_000),
      token: "sess_held",
      user_id: "usr_1",
    }));
    const sessionToken = new SessionTokenEngine({ mint });
    const stopWatching = sessionToken.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(mint).toHaveBeenCalledTimes(1);

    const opens: Headers[] = [];
    const doFetch: typeof fetch = async (_input, init) => {
      opens.push(new Headers(init?.headers));

      return opens.length === 1
        ? streamOf(
            "id: 1700000000000-0\n\n",
            'event: reconnect\ndata: {"reason":"interrupted"}\n\n',
          )
        : streamOf(": open\n\n");
    };
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: resource,
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { publishableKey: "pk_test_collab", sessionToken },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(opens.map((headers) => headers.get("Last-Event-ID"))).toEqual([null, "1700000000000-0"]);
    expect(opens.map((headers) => headers.get("X-Session-Token"))).toEqual([
      "sess_held",
      "sess_held",
    ]);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();

    session.dispose();
    stopWatching();
    sessionToken.dispose();
  });

  test.each(["credential-expired", "interrupted"] as const)(
    "a console stream ended %s reopens at once with the cookie and its cursor, asking for no token",
    async (why) => {
      // Mountaya's own application rides the browser's session: the API ends the stream at that
      // session's expiry, or with a subscription it could not keep, and the reopen carries the
      // cookie the browser holds then. No session token is minted or sent for it.
      vi.useFakeTimers();
      const opens: Array<{ credentials: RequestCredentials | undefined; headers: Headers }> = [];
      const doFetch: typeof fetch = async (_input, init) => {
        opens.push({ credentials: init?.credentials, headers: new Headers(init?.headers) });

        return opens.length === 1
          ? streamOf("id: 1700000000000-0\n\n", `event: reconnect\ndata: {"reason":"${why}"}\n\n`)
          : streamOf(": open\n\n");
      };
      const onError = vi.fn();
      const session = new CollabEngine({
        bus,
        ctx,
        onError,
        resource: resource,
        tools: tools,
        transport: createCollabTransport(
          new MountayaTransport({
            baseUrls: { rest: "https://api.test" },
            credential: { cookie: true },
            fetch: doFetch,
          }),
        ),
      });

      session.start();
      await vi.advanceTimersByTimeAsync(0);

      expect(opens).toHaveLength(2);
      expect(opens[1]?.headers.get("Last-Event-ID")).toBe("1700000000000-0");
      for (const { credentials, headers } of opens) {
        expect(credentials).toBe("include");
        expect(headers.has("X-Session-Token")).toBe(false);
        expect(headers.has("X-API-Key")).toBe(false);
      }
      expect(onError).not.toHaveBeenCalled();

      session.dispose();
    },
  );

  test("a console stream ended credential-revoked reopens once, and the 401 it meets reaches onError", async () => {
    // The person signed out, or their session was revoked: the reopen with the cookie is answered
    // 401, which ends the session with the authentication failure a host sends to sign-in.
    vi.useFakeTimers();
    const opens: Headers[] = [];
    const doFetch: typeof fetch = async (_input, init) => {
      opens.push(new Headers(init?.headers));
      if (opens.length > 1) {
        return new Response(JSON.stringify({ errors: [{ code: "UNAUTHORIZED" }] }), {
          headers: { "Content-Type": "application/json" },
          status: 401,
        });
      }

      return streamOf(
        "id: 1700000000000-0\n\n",
        'event: reconnect\ndata: {"reason":"credential-revoked"}\n\n',
      );
    };
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onError,
      resource: resource,
      tools: tools,
      transport: createCollabTransport(
        new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: doFetch,
        }),
      ),
    });

    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(opens.map((headers) => headers.get("Last-Event-ID"))).toEqual([null, "1700000000000-0"]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(MountayaAuthenticationError);

    session.dispose();
  });
});

describe("the order a draft's signals reach the platform in", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const entity = { id: "seg-1", kind: "segment" } as const;

  test("a clear waits for a draft update still on the wire, so it cannot arrive first", async () => {
    // Two requests in flight at once are answered in whatever order the network delivers them.
    // A clear that overtook the update it clears would reach peers first, and the update after
    // it would paint a draft nobody is editing, one no later signal removes while its author
    // stays connected.
    vi.useFakeTimers();
    const { answer, sent, transport } = answerableTransport();
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(60);
    expect(sent).toEqual(["draft.update"]);

    session.clearDraft(entity);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["draft.update"]);

    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["draft.update", "draft.clear"]);

    session.dispose();
  });

  test("a draft update that failed still lets the clear through", async () => {
    vi.useFakeTimers();
    const { answer, sent, transport } = answerableTransport();
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(60);
    session.clearDraft(entity);
    answer("failed");
    await vi.advanceTimersByTimeAsync(0);

    expect(sent).toEqual(["draft.update", "draft.clear"]);

    session.dispose();
  });

  test("a draft update sent after a clear waits for the clear", async () => {
    // The next edit's first update, overtaking the clear still waiting on the last edit's, would
    // be wiped by it on arrival.
    vi.useFakeTimers();
    const { answer, sent, transport } = answerableTransport();
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(60);
    session.clearDraft(entity);
    session.sendDraft(entity, { pts: 2 });
    await vi.advanceTimersByTimeAsync(60);
    expect(sent).toEqual(["draft.update"]);

    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["draft.update", "draft.clear", "draft.update"]);

    session.dispose();
  });

  test("a clear with nothing on the wire before it leaves at once", () => {
    const { sent, transport } = answerableTransport();
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.clearDraft(entity);

    expect(sent).toEqual(["draft.clear"]);

    session.dispose();
  });

  test("a draft update sent after a clear that left at once waits for the clear's answer", async () => {
    // Leaving at once puts the clear on the wire, not at the API: an update sent while it is
    // unanswered, overtaking it, would be wiped by it on arrival.
    vi.useFakeTimers();
    const { answer, sent, transport } = answerableTransport(["draft.update", "draft.clear"]);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.clearDraft(entity);
    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(60);
    expect(sent).toEqual(["draft.clear"]);

    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["draft.clear", "draft.update"]);

    session.dispose();
  });

  test("after dispose no draft update leaves, while a clear asked for before it still does", async () => {
    // The update would paint a draft for a session that has ended. The clear only removes one,
    // and dropping it would leave peers the draft it was asked to remove.
    vi.useFakeTimers();
    const { answer, sent, transport } = answerableTransport();
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(60);
    session.clearDraft(entity);
    session.sendDraft(entity, { pts: 2 });
    await vi.advanceTimersByTimeAsync(60);
    session.dispose();

    answer();
    await vi.advanceTimersByTimeAsync(60);

    expect(sent).toEqual(["draft.update", "draft.clear"]);
  });
});

/**
 * scriptedSignals answers each signal a session sends by its type: a 403 for a type listed in
 * `refused`, a contention for one in `contended`, a 500 for one in `failing`, and an acceptance
 * otherwise. Each refusal is an error carrying its status, as the client raises it.
 */
const scriptedSignals = (
  script: {
    readonly contended?: readonly CollabSignal["type"][];
    readonly failing?: readonly CollabSignal["type"][];
    readonly refused?: readonly CollabSignal["type"][];
  } = {},
): { readonly forbidden: Error; readonly transport: CollabTransport } => {
  const forbidden = Object.assign(new Error("collab signal: 403"), { status: 403 });
  const transport: CollabTransport = {
    sendSignal: async (_resource, signal) => {
      if (script.refused?.includes(signal.type)) {
        throw forbidden;
      }

      if (script.failing?.includes(signal.type)) {
        throw Object.assign(new Error("collab signal: 500"), { status: 500 });
      }

      return script.contended?.includes(signal.type)
        ? { holderId: "peer-1", ok: false }
        : { ok: true };
    },
    subscribeEditor: () => () => {},
    subscribeList: () => () => {},
  };

  return { forbidden, transport };
};

describe("an edit signal the API refuses for want of the write role", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const entity = { id: "seg-1", kind: "segment" } as const;

  test("a refused draft update reports the loss once, with the entity it named", async () => {
    // A member who loses the write role keeps watching, so the stream reads on: the refusal of
    // their draft is how the host learns that the edit in progress cannot be saved.
    vi.useFakeTimers();
    const { forbidden, transport } = scriptedSignals({ refused: ["draft.update"] });
    const onEditRefused = vi.fn();
    const onError = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      onError,
      resource: resource,
      tools: tools,
      transport,
    });

    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(60);
    session.sendDraft(entity, { pts: 2 });
    await vi.advanceTimersByTimeAsync(60);
    session.sendDraft(entity, { pts: 3 });
    await vi.advanceTimersByTimeAsync(60);

    expect(onEditRefused).toHaveBeenCalledExactlyOnceWith(forbidden, entity);
    expect(onError).not.toHaveBeenCalled();

    session.dispose();
  });

  test("a refused draft clear reports the loss too", async () => {
    const { forbidden, transport } = scriptedSignals({ refused: ["draft.clear"] });
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      resource: resource,
      tools: tools,
      transport,
    });

    session.clearDraft(entity);
    await vi.waitFor(() =>
      expect(onEditRefused).toHaveBeenCalledExactlyOnceWith(forbidden, entity),
    );

    session.dispose();
  });

  test("a refused lock rejects to its caller and reports the loss beside it", async () => {
    const { forbidden, transport } = scriptedSignals({ refused: ["lock.acquire", "lock.release"] });
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      resource: resource,
      tools: tools,
      transport,
    });

    await expect(session.acquireLock(entity)).rejects.toBe(forbidden);
    expect(onEditRefused).toHaveBeenCalledExactlyOnceWith(forbidden, entity);

    // The release in the same run of refusals reports nothing more, and still rejects.
    await expect(session.releaseLock(entity)).rejects.toBe(forbidden);
    expect(onEditRefused).toHaveBeenCalledOnce();

    session.dispose();
  });

  test("an accepted edit signal clears the latch, so a later loss reports again", async () => {
    // A member re-invited with a write role takes a lock again, and loses it again later.
    const signals = scriptedSignals({ refused: ["lock.acquire"] });
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      resource: resource,
      tools: tools,
      transport: signals.transport,
    });

    await expect(session.acquireLock(entity)).rejects.toBe(signals.forbidden);
    expect(onEditRefused).toHaveBeenCalledOnce();

    await session.releaseLock(entity);
    await expect(session.acquireLock(entity)).rejects.toBe(signals.forbidden);
    expect(onEditRefused).toHaveBeenCalledTimes(2);

    session.dispose();
  });

  test("a contention clears the latch as an acceptance does, since only a writer is judged one", async () => {
    const refused = scriptedSignals({ contended: ["lock.acquire"], refused: ["lock.release"] });
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      resource: resource,
      tools: tools,
      transport: refused.transport,
    });

    await expect(session.releaseLock(entity)).rejects.toBe(refused.forbidden);
    await expect(session.acquireLock(entity)).resolves.toEqual({
      acquired: false,
      holderId: "peer-1",
    });
    await expect(session.releaseLock(entity)).rejects.toBe(refused.forbidden);

    expect(onEditRefused).toHaveBeenCalledTimes(2);

    session.dispose();
  });

  test("a failure that is no 403, and a refused selection, report nothing", async () => {
    vi.useFakeTimers();
    const { transport } = scriptedSignals({
      failing: ["lock.acquire", "draft.update"],
      refused: ["selection"],
    });
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      resource: resource,
      tools: tools,
      transport,
    });

    await expect(session.acquireLock(entity)).rejects.toThrow("collab signal: 500");
    session.sendDraft(entity, { pts: 1 });
    session.sendSelection({ id: "seg-1", kind: "segment" });
    await vi.advanceTimersByTimeAsync(200);

    expect(onEditRefused).not.toHaveBeenCalled();

    session.dispose();
  });

  test("a session disposed before the refusal lands reports nothing", async () => {
    let refuse: (() => void) | undefined;
    const forbidden = Object.assign(new Error("collab signal: 403"), { status: 403 });
    const transport: CollabTransport = {
      sendSignal: () =>
        new Promise<CollabSignalResult>((_resolve, reject) => {
          refuse = () => reject(forbidden);
        }),
      subscribeEditor: () => () => {},
      subscribeList: () => () => {},
    };
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused,
      resource: resource,
      tools: tools,
      transport,
    });

    const releasing = session.releaseLock(entity);
    session.dispose();
    refuse?.();

    await expect(releasing).rejects.toBe(forbidden);
    expect(onEditRefused).not.toHaveBeenCalled();
  });

  test("a host whose callback throws has its fault surfaced, and the caller still hears the refusal", async () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the host's own fault");
    const { forbidden, transport } = scriptedSignals({ refused: ["lock.acquire"] });
    const session = new CollabEngine({
      bus,
      ctx,
      onEditRefused: () => {
        throw fault;
      },
      resource: resource,
      tools: tools,
      transport,
    });

    await expect(session.acquireLock(entity)).rejects.toBe(forbidden);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);

    session.dispose();
  });
});

describe("a session for a member who only watches", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const entity = { id: "seg-1", kind: "segment" } as const;

  /** A transport that records the type of every signal it is handed, and accepts each. */
  const recording = (): { readonly sent: string[]; readonly transport: CollabTransport } => {
    const sent: string[] = [];

    return {
      sent,
      transport: {
        sendSignal: async (_resource, signal) => {
          sent.push(signal.type);

          return { ok: true };
        },
        subscribeEditor: () => () => {},
        subscribeList: () => () => {},
      },
    };
  };

  test("sends no signal while canEdit answers false, and asks for no lock", async () => {
    // The API refuses every signal of a member who only watches, a selection as much as a lock,
    // so none is sent to be refused. A lock asked for answers its caller, so it is refused here,
    // in words of its own, rather than read as a contention.
    vi.useFakeTimers();
    const { sent, transport } = recording();
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      canEdit: () => false,
      ctx,
      onEditRefused,
      resource,
      tools,
      transport,
    });

    session.sendSelection({ id: "seg-1", kind: "segment" });
    session.sendDraft(entity, { pts: 1 });
    session.clearDraft(entity);
    await vi.advanceTimersByTimeAsync(200);
    await expect(session.releaseLock(entity)).resolves.toBeUndefined();
    await expect(session.acquireLock(entity)).rejects.toThrow(
      /^CollabEngine\.acquireLock: the local user holds no write role on itineraries itin-1, as canEdit answers, so no lock on segment seg-1 is asked for/,
    );

    expect(sent).toEqual([]);
    expect(onEditRefused).not.toHaveBeenCalled();

    session.dispose();
  });

  test("refuses the lock with the family's forbidden error, the refusal the API's 403 is", async () => {
    // A host reports this refusal as it reports the API's 403 for the same lock, so the class is
    // the one that says the user may not, and still the package's own, since nothing answered.
    const { sent, transport } = recording();
    const session = new CollabEngine({
      bus,
      canEdit: () => false,
      ctx,
      resource,
      tools,
      transport,
    });

    const refused = await session.acquireLock(entity).then(
      () => null,
      (error: unknown) => error,
    );

    expect(refused).toBeInstanceOf(MountayaElementsForbiddenError);
    expect(refused).toBeInstanceOf(MountayaElementsError);
    expect(refused).toHaveProperty("name", "MountayaElementsForbiddenError");
    expect(refused).not.toHaveProperty("status");
    expect(sent).toEqual([]);

    session.dispose();
  });

  test("reads canEdit when a signal is due, so a role that changes takes effect at the next one", async () => {
    vi.useFakeTimers();
    const { sent, transport } = recording();
    let editor = true;
    const session = new CollabEngine({
      bus,
      canEdit: () => editor,
      ctx,
      resource,
      tools,
      transport,
    });

    // Pushed while the member may edit, and due once they may not: nothing leaves.
    session.sendSelection({ id: "seg-1", kind: "segment" });
    editor = false;
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toEqual([]);

    // Granted the role again, the next selection is sent, and so is a lock.
    editor = true;
    session.sendSelection({ id: "seg-2", kind: "segment" });
    await vi.advanceTimersByTimeAsync(200);
    await expect(session.acquireLock(entity)).resolves.toEqual({ acquired: true });
    expect(sent).toEqual(["selection", "lock.acquire"]);

    session.dispose();
  });

  test("still drops a signal the API refuses after canEdit answered true", async () => {
    // The role can go between the host's answer and the API's: the refusal of a signal already on
    // its way is the fallback, dropped as before, and a refused draft still reports the loss.
    vi.useFakeTimers();
    const { forbidden, transport } = scriptedSignals({ refused: ["selection", "draft.update"] });
    const onEditRefused = vi.fn();
    const session = new CollabEngine({
      bus,
      canEdit: () => true,
      ctx,
      onEditRefused,
      resource,
      tools,
      transport,
    });

    session.sendSelection({ id: "seg-1", kind: "segment" });
    session.sendDraft(entity, { pts: 1 });
    await vi.advanceTimersByTimeAsync(200);

    expect(onEditRefused).toHaveBeenCalledExactlyOnceWith(forbidden, entity);

    session.dispose();
  });

  test("reads a canEdit that throws as false, and surfaces its fault", async () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the host's own fault");
    const { sent, transport } = recording();
    const session = new CollabEngine({
      bus,
      canEdit: () => {
        throw fault;
      },
      ctx,
      resource,
      tools,
      transport,
    });

    await expect(session.releaseLock(entity)).resolves.toBeUndefined();

    expect(sent).toEqual([]);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);

    session.dispose();
  });
});

describe("a collaboration session after dispose", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const entity = { id: "seg-1", kind: "segment" } as const;

  test("a sender called after dispose posts nothing and arms no timer", async () => {
    // A surface that outlives its session by a frame (a pointer move delivered during unmount, an
    // edit cancelled as the route changes) calls a sender on an engine that has let its stream go.
    // A signal sent then announces a selection or a cleared draft for a member who left.
    vi.useFakeTimers();
    const { sent, transport } = answerableTransport([]);
    const session = new CollabEngine({ bus, ctx, resource: resource, tools: tools, transport });

    session.dispose();
    session.sendSelection(null);
    session.sendDraft(entity, { pts: 1 });
    session.clearDraft(entity);

    const timers = vi.getTimerCount();
    await vi.advanceTimersByTimeAsync(1_000);

    expect({ sent, timers }).toEqual({ sent: [], timers: 0 });
  });
});

/**
 * handTransport hands a test the handlers of every stream a session opens, so a frame is delivered
 * at the line that says so, and counts the streams the session released.
 */
const handTransport = (): {
  editor: CollabStreamHandlers[];
  list: CollabStreamHandlers[];
  released: () => number;
  transport: CollabTransport;
} => {
  const editor: CollabStreamHandlers[] = [];
  const list: CollabStreamHandlers[] = [];
  let released = 0;
  const open = (into: CollabStreamHandlers[], handlers: CollabStreamHandlers): (() => void) => {
    into.push(handlers);

    return () => {
      released += 1;
    };
  };

  return {
    editor,
    list,
    released: () => released,
    transport: {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => open(editor, handlers),
      subscribeList: (_organizationId, handlers) => open(list, handlers),
    },
  };
};

/** A segment's durable change, as the editor stream and the list stream both carry one. */
const segmentChanged = (action: "created" | "deleted" | "updated", id = "seg-1"): CollabEvent => ({
  action,
  actor_id: "peer-1",
  id,
  itinerary_id: "itin-1",
  kind: "segment",
  occurred_at: new Date("2026-01-01T00:00:10Z"),
  organization_id: "org-1",
  revision: 3,
  type: "segment.changed",
});

describe("a session started twice", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("opens one stream, and dispose leaves none open and none dispatching", async () => {
    // A second loop would overwrite the first one's handles, so dispose would reach the second
    // stream alone: the first would keep its connection and go on applying frames for a surface
    // that has gone, and every frame would be applied twice while both ran.
    vi.useFakeTimers();
    const hand = handTransport();
    const dispatched: string[] = [];
    const session = new CollabEngine({
      bus: {
        dispatchUnsafe: (_context, name) => {
          dispatched.push(name);
        },
      },
      ctx,
      resource: resource,
      tools: tools,
      transport: hand.transport,
    });

    session.start();
    session.start();
    await vi.advanceTimersByTimeAsync(0);
    const opened = hand.editor.length;

    session.dispose();
    for (const handlers of hand.editor) {
      handlers.onFrame({ event: { type: "presence.leave", user_id: "peer-1" } });
    }

    expect({ dispatched, opened, released: hand.released() }).toEqual({
      dispatched: [],
      opened: 1,
      released: 1,
    });
  });

  test("a start after dispose opens nothing", async () => {
    vi.useFakeTimers();
    const hand = handTransport();
    const session = new CollabListEngine({
      bus,
      ctx,
      organizationId: "org-1",
      tools: tools,
      transport: hand.transport,
    });

    session.dispose();
    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(hand.list).toHaveLength(0);
  });
});

describe("a host's dispatcher that fails", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a dispatch that rejects surfaces its fault, and raises no unhandled rejection", async () => {
    // The seam answers `unknown`, so a host reconciling into a store of its own may answer a
    // promise, and a store that is offline rejects it. Nothing awaits what a dispatch answers,
    // and the fault is the host's own defect, so it reaches the program as one.
    const surfaced = surfacedFaults();
    const fault = new Error("store offline");
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);
    const hand = handTransport();
    const session = new CollabEngine({
      bus: {
        dispatchUnsafe: async () => {
          throw fault;
        },
      },
      ctx,
      resource: resource,
      tools: tools,
      transport: hand.transport,
    });

    session.start();
    hand.editor[0]?.onFrame({
      event: {
        connected_at: new Date("2026-01-01T00:00:00Z"),
        type: "presence.join",
        user_id: "peer-1",
      },
    });
    // A rejection nothing handled is reported once the microtasks have drained, a turn later.
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", record);
    vi.unstubAllGlobals();

    expect(unhandled).toEqual([]);
    expect(surfaced).toHaveLength(1);
    expect(() => surfaced[0]?.()).toThrow(fault);

    session.dispose();
  });

  test("a dispatch that throws from the coalescing window surfaces its fault, and the next one lands", () => {
    // A durable change leaves from the coalescer's timer, outside the read that drops a frame it
    // cannot apply. Thrown on from there, a host's fault would unwind the timer and drop the
    // dispatches behind it, so it reaches the program on a microtask of its own.
    vi.useFakeTimers();
    const surfaced = surfacedFaults();
    const hand = handTransport();
    const asked: string[] = [];
    const failing: CollabDispatch<CollabContext> = {
      dispatchUnsafe: (_context, name) => {
        asked.push(name);

        throw new Error("store offline");
      },
    };
    const session = new CollabEngine({
      bus: failing,
      ctx,
      resource: resource,
      tools: tools,
      transport: hand.transport,
    });
    const listing = new CollabListEngine({
      bus: failing,
      ctx,
      organizationId: "org-1",
      tools: tools,
      transport: hand.transport,
    });

    session.start();
    listing.start();
    hand.editor[0]?.onFrame({ event: segmentChanged("updated") });
    hand.list[0]?.onFrame({ event: segmentChanged("updated") });

    expect(() => vi.advanceTimersByTime(200)).not.toThrow();

    hand.editor[0]?.onFrame({ event: segmentChanged("updated", "seg-2") });
    expect(() => vi.advanceTimersByTime(200)).not.toThrow();
    expect(asked).toEqual(["host/changed", "host/changed", "host/changed"]);
    expect(surfaced).toHaveLength(3);
    vi.unstubAllGlobals();

    session.dispose();
    listing.dispose();
  });
});

describe("a burst of durable changes to one entity", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The inputs a host is asked to apply after a burst of `[action, stream id]` frames. */
  const appliedAfter = (frames: Array<["created" | "deleted" | "updated", string]>): unknown[] => {
    vi.useFakeTimers();
    const hand = handTransport();
    const applied: unknown[] = [];
    const session = new CollabEngine({
      bus: {
        dispatchUnsafe: (_context, _name, input) => {
          applied.push(input);
        },
      },
      ctx,
      resource: resource,
      tools: tools,
      transport: hand.transport,
    });

    session.start();
    for (const [action, id] of frames) {
      hand.editor[0]?.onFrame({ event: segmentChanged(action), id });
    }

    vi.advanceTimersByTime(200);
    session.dispose();

    return applied;
  };

  test("a creation and the updates behind it reach the host as one creation", () => {
    // One apply stands for every change in the window. Under the last frame's action, an entity
    // created and renamed in one burst reaches a host as an update to an id it has never held.
    expect(
      appliedAfter([
        ["created", "1-0"],
        ["updated", "2-0"],
        ["updated", "3-0"],
      ]),
    ).toMatchObject([{ action: "created", bustToken: "3-0" }]);
  });

  test("any other burst reaches the host under its last action", () => {
    expect(
      appliedAfter([
        ["updated", "1-0"],
        ["updated", "2-0"],
      ]),
    ).toMatchObject([{ action: "updated", bustToken: "2-0" }]);
    // An entity that came and went inside the window is gone, and one deleted is not updated.
    expect(
      appliedAfter([
        ["created", "1-0"],
        ["updated", "2-0"],
        ["deleted", "3-0"],
      ]),
    ).toMatchObject([{ action: "deleted", bustToken: "3-0" }]);
    expect(
      appliedAfter([
        ["deleted", "1-0"],
        ["created", "2-0"],
      ]),
    ).toMatchObject([{ action: "created", bustToken: "2-0" }]);
  });

  test("the list stream folds a burst the same way", () => {
    // A collection created and renamed in one window reaches a listing that has never held it.
    vi.useFakeTimers();
    const hand = handTransport();
    const applied: unknown[] = [];
    const listing = new CollabListEngine({
      bus: {
        dispatchUnsafe: (_context, _name, input) => {
          applied.push(input);
        },
      },
      ctx,
      organizationId: "org-1",
      tools: tools,
      transport: hand.transport,
    });
    const collectionChanged = (action: "created" | "updated"): CollabEvent => ({
      action,
      actor_id: "peer-1",
      id: "col-1",
      itinerary_id: "00000000-0000-0000-0000-000000000000",
      kind: "collection",
      occurred_at: new Date("2026-01-01T00:00:10Z"),
      organization_id: "org-1",
      revision: 3,
      type: "collection.changed",
    });

    listing.start();
    hand.list[0]?.onFrame({ event: collectionChanged("created"), id: "1-0" });
    hand.list[0]?.onFrame({ event: collectionChanged("updated"), id: "2-0" });
    vi.advanceTimersByTime(200);
    listing.dispose();

    expect(applied).toEqual([
      { action: "created", bustToken: "2-0", id: "col-1", itineraryId: null, kind: "collection" },
    ]);
  });
});

describe("a lock this session gave back", () => {
  const entity = { id: "seg-1", kind: "segment" } as const;

  /**
   * How a scripted lock signal answers: success, the contention the client's transport answers a
   * 409 as, a status, a dropped socket, or an error of the case's own, which is thrown as it is.
   */
  type SignalAnswer = Error | "contention" | "network" | "ok" | number;

  /** A lock snapshot naming the local member as the holder of `entities`. */
  const ownLocks = (...entities: { id: string; kind: "segment" }[]): CollabEvent => ({
    locks: entities.map((held) => ({ entity: held, user_id: "me" })),
    type: "lock.snapshot",
  });

  /** The stream's `lock.acquired` for `held`, stamped with `userId` (the local member's own). */
  const lockTaken = (held: { id: string; kind: "segment" }, userId = "me"): CollabEvent => ({
    entity: held,
    type: "lock.acquired",
    user_id: userId,
  });

  /** answerWith settles one scripted signal as the client's transport would. */
  const answerWith = async (
    scripted: Promise<SignalAnswer> | SignalAnswer | undefined,
  ): Promise<CollabSignalResult> => {
    const answer = await (scripted ?? "ok");
    if (answer === "ok") {
      return { ok: true };
    }

    if (answer === "contention") {
      return { holderId: "peer", ok: false };
    }

    if (answer === "network") {
      throw new TypeError("Failed to fetch");
    }

    if (answer instanceof Error) {
      throw answer;
    }

    throw Object.assign(new Error(`collab signal: ${answer}`), { status: answer });
  };

  /**
   * releaseHarness builds a started engine over a transport whose lock releases answer as a case
   * scripts them in `releases`, and whose lock acquires answer as it scripts them in `acquires`,
   * each in order and every later one with success. A scripted answer is a {@link SignalAnswer}
   * or a promise of one, which holds that signal on the wire until it settles.
   *
   * Each open of its editor stream begins as the API's does, with a lock snapshot: listing no
   * lock, or what the case hands {@link reopen} for the next one. The stream then hands the engine
   * a frame on demand, and the tools the engine dispatches are recorded.
   */
  const releaseHarness = (
    releases: (Promise<SignalAnswer> | SignalAnswer)[],
    acquires: (Promise<SignalAnswer> | SignalAnswer)[] = [],
  ) => {
    const sent: string[] = [];
    const dispatched: string[] = [];
    let handlers: CollabStreamHandlers | undefined;
    let opening = ownLocks();
    let opens = 0;
    const recordingBus: CollabDispatch<CollabContext> = {
      dispatchUnsafe: (_context, name) => {
        dispatched.push(name);

        return undefined;
      },
    };
    const transport: CollabTransport = {
      sendSignal: async (_resource, signal) => {
        sent.push(signal.type);
        if (signal.type === "lock.release") {
          return answerWith(releases.shift());
        }

        if (signal.type === "lock.acquire") {
          return answerWith(acquires.shift());
        }

        return { ok: true };
      },
      subscribeEditor: (_resource, next) => {
        handlers = next;
        opens += 1;
        next.onFrame({ event: opening });

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({ bus: recordingBus, ctx, resource, tools, transport });
    session.start();

    return {
      dispatched: () => [...dispatched],
      opens: () => opens,
      push: (event: CollabEvent) => handlers?.onFrame({ event }),
      releases: () => sent.filter((type) => type === "lock.release").length,
      /**
       * reopen breaks the open stream and waits for the next open, which begins with a lock
       * snapshot listing `held` under the local member: the stream ends with its credential, or
       * drops, which a stream that delivered something reopens at once from.
       */
      reopen: async (how: "credential" | "drop", ...held: { id: string; kind: "segment" }[]) => {
        const before = opens;
        opening = ownLocks(...held);
        // A frame beyond the opening snapshot, so a drop reopens with no wait, and no lock
        // snapshot, which would settle what a case gave back before the break.
        handlers?.onFrame({ event: { type: "presence.leave", user_id: "peer" } });
        if (how === "credential") {
          handlers?.onClose("reconnect");
        } else {
          handlers?.onError(new TypeError("network error"), { terminal: false });
        }

        await vi.advanceTimersByTimeAsync(0);
        expect(opens).toBe(before + 1);
        opening = ownLocks();
      },
      session,
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ["a 500", 500],
    ["a 503", 503],
    ["a 429 naming no wait", 429],
    ["a dropped socket", "network"],
  ] as const)(
    "is asked for again after %s, with a wait that doubles, until it is answered",
    async (_case, failure) => {
      // The editor stream keeps a lock its member holds alive while it stays open, so a release
      // that failed and was dropped would hold the lock until the page closes.
      const harness = releaseHarness([failure, failure, "ok"]);

      await expect(harness.session.releaseLock(entity)).rejects.toBeDefined();
      expect(harness.releases()).toBe(1);

      // The first wait is a draw below one second, the next below two (the draw pinned at half).
      await vi.advanceTimersByTimeAsync(499);
      expect(harness.releases()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(harness.releases()).toBe(2);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(harness.releases()).toBe(3);

      // Answered: nothing more is asked.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(harness.releases()).toBe(3);
      harness.session.dispose();
    },
  );

  test("is the README's reason not to repeat a rejected release, which lets the lock go unrepeated", async () => {
    // The README tells an application not to repeat a rejected `releaseLock`, because the session
    // asks again for itself. A README that dropped the sentence would invite a second release
    // beside the session's own; a session that stopped asking would leave the lock held while the
    // README told the caller to do nothing about it.
    const readme = readFileSync(join(import.meta.dirname, "..", "..", "..", "README.md"), "utf8");

    // `[^.]` rather than `.`, so the clauses are held to one sentence however it wraps.
    expect(readme).toMatch(
      /A\s+release\s+that\s+rejects\s+for\s+want\s+of\s+an\s+answer,\s+or\s+on\s+a\s+fault\s+of\s+the\s+server's,\s+is\s+asked\s+again\s+in\s+the\s+background[^.]*?so\s+do\s+not\s+repeat\s+a\s+rejected\s+`releaseLock`/,
    );

    // The two failures the sentence names, each rejected once to the caller and let go of with no
    // call of the caller's: for want of an answer, then on a fault of the server's.
    for (const failure of ["network", 503] as const) {
      const harness = releaseHarness([failure, "ok"]);

      await expect(harness.session.releaseLock(entity)).rejects.toBeDefined();
      expect(harness.releases()).toBe(1);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    }

    // The control: a 403, which the sentence does not name and no repeat changes, is not asked
    // again, so the release the session asks for again is the README's case and no other.
    const refused = releaseHarness([403]);

    await expect(refused.session.releaseLock(entity)).rejects.toMatchObject({ status: 403 });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(refused.releases()).toBe(1);
    refused.session.dispose();
  });

  test("a release refused with a 429 naming its wait is asked again once that wait is over", async () => {
    // SPEC §2: Retry-After replaces the schedule wherever it comes from. The schedule's half-second
    // would be refused again, and counted against the same bound; the draw above the named ten
    // seconds is pinned at half.
    const limited = (): Error =>
      Object.assign(new Error("collab signal: 429"), { retryAfter: 10, status: 429 });
    const harness = releaseHarness([limited(), limited(), "ok"]);

    await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(10_499);
    expect(harness.releases()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.releases()).toBe(2);

    // The repeat was refused the same way, and waits the same again.
    await vi.advanceTimersByTimeAsync(10_499);
    expect(harness.releases()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.releases()).toBe(3);
    harness.session.dispose();
  });

  test("a release answered 503 naming its wait is asked again once that wait is over", async () => {
    // SPEC §2 again: the two seconds the 503 names replace the schedule's half-second, with the
    // draw above them pinned at half.
    const unavailable = Object.assign(new Error("collab signal: 503"), {
      retryAfter: 2,
      status: 503,
    });
    const harness = releaseHarness([unavailable, "ok"]);

    await expect(harness.session.releaseLock(entity)).rejects.toBe(unavailable);
    await vi.advanceTimersByTimeAsync(2_499);
    expect(harness.releases()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.releases()).toBe(2);
    harness.session.dispose();
  });

  test.each([403, 404])(
    "is not asked for again after a %i, which no repeat changes",
    async (status) => {
      const harness = releaseHarness([status]);

      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status });
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    },
  );

  test("a release the transport answers as a contention (the API's 409) resolves, and waits for a snapshot", async () => {
    // The client's transport reads every 409 on a signal as a result, so the release never
    // rejects on one and is not forgotten as a refusal is: the next snapshot settles it.
    const harness = releaseHarness(["contention", "ok"]);

    await expect(harness.session.releaseLock(entity)).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(harness.releases()).toBe(1);

    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.releases()).toBe(2);

    harness.push(ownLocks());
    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(harness.releases()).toBe(2);
    harness.session.dispose();
  });

  test("stops being asked for once the entity is armed again", async () => {
    const harness = releaseHarness([500, 500, 500]);

    await expect(harness.session.releaseLock(entity)).rejects.toBeDefined();
    await expect(harness.session.acquireLock(entity)).resolves.toEqual({ acquired: true });
    await vi.advanceTimersByTimeAsync(60_000);

    // The lock is wanted again: giving it back now would end the new edit.
    expect(harness.releases()).toBe(1);
    harness.session.dispose();
  });

  test("stops being asked for once the session is disposed", async () => {
    const harness = releaseHarness([500, 500, 500]);

    await expect(harness.session.releaseLock(entity)).rejects.toBeDefined();
    harness.session.dispose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(harness.releases()).toBe(1);
  });

  test("stops being asked for when a snapshot no longer lists it", async () => {
    const harness = releaseHarness([500, 500, "ok"]);

    await expect(harness.session.releaseLock(entity)).rejects.toBeDefined();
    // The API let it go (its TTL, or a release answered elsewhere): the waiting retry stops.
    harness.push(ownLocks());
    await vi.advanceTimersByTimeAsync(60_000);

    expect(harness.releases()).toBe(1);
    harness.session.dispose();
  });

  test("an answered release whose lock a snapshot still lists is asked for again at once, then forgotten", async () => {
    // The stream re-stamps a lock its member holds on every tick, a released one included where
    // the two cross: the snapshot is what shows it, and the release is asked for again.
    const harness = releaseHarness(["ok", "ok"]);

    await harness.session.releaseLock(entity);
    expect(harness.releases()).toBe(1);

    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.releases()).toBe(2);

    // Let go: forgotten, so a later snapshot listing the entity (another tab's lock) asks nothing.
    harness.push(ownLocks());
    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(harness.releases()).toBe(2);
    harness.session.dispose();
  });

  test("while a retry waits, a snapshot listing the lock wakes it no sooner", async () => {
    const harness = releaseHarness([500, 500, 500]);

    await expect(harness.session.releaseLock(entity)).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(500);
    expect(harness.releases()).toBe(2);

    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.releases()).toBe(2);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(harness.releases()).toBe(3);
    harness.session.dispose();
  });

  test("a refusal no repeat changes forgets the lock, so a snapshot listing it asks nothing", async () => {
    const harness = releaseHarness([404]);

    await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 404 });
    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(harness.releases()).toBe(1);
    harness.session.dispose();
  });

  test("leaves a lock the member holds from another tab, which this session never took", async () => {
    // A snapshot names the member and not the connection: releasing it would end that tab's edit.
    const harness = releaseHarness([]);

    harness.push(ownLocks({ id: "seg-9", kind: "segment" }));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(harness.releases()).toBe(0);
    harness.session.dispose();
  });

  test("leaves a lock this session holds, under edit, whatever a snapshot says", async () => {
    const harness = releaseHarness([]);

    await harness.session.acquireLock(entity);
    harness.push(ownLocks(entity));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(harness.releases()).toBe(0);
    harness.session.dispose();
  });

  describe("and another tab of the same member takes", () => {
    test("an answered release another tab then takes is not asked for again when a snapshot lists it", async () => {
      // The API releases by member: a second release would end the other tab's edit, and that tab
      // drops the member's own lock.released, so it would go on editing under no lock at all.
      const harness = releaseHarness(["ok", "ok"]);

      await harness.session.acquireLock(entity);
      harness.push(lockTaken(entity));
      await harness.session.releaseLock(entity);
      harness.push(lockTaken(entity));
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      // The member's own lock is never drawn as a peer's.
      expect(harness.dispatched()).not.toContain(tools.lockSet);
      harness.session.dispose();
    });

    test("a failed release another tab then takes stops being asked for", async () => {
      // This session's own acquire was stamped and read before the release, so the frame after it
      // is the other tab's.
      const harness = releaseHarness([500, 500, "ok"]);

      await harness.session.acquireLock(entity);
      harness.push(lockTaken(entity));
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(60_000);
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test("a release on the wire when another tab takes the lock settles, and nothing follows it", async () => {
      let answer: ((settled: SignalAnswer) => void) | undefined;
      const harness = releaseHarness([
        new Promise<SignalAnswer>((resolve) => {
          answer = resolve;
        }),
      ]);

      const released = harness.session.releaseLock(entity);
      harness.push(lockTaken(entity));
      answer?.(503);
      await expect(released).rejects.toMatchObject({ status: 503 });

      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test("another tab taking a different entity leaves this release to the snapshot", async () => {
      const harness = releaseHarness(["ok", "ok"]);

      await harness.session.releaseLock(entity);
      harness.push(lockTaken({ id: "seg-2", kind: "segment" }));
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(0);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("a peer's lock.acquired is drawn, and leaves this release to the snapshot", async () => {
      // Only the member's own frame says another of its connections took the lock.
      const harness = releaseHarness(["ok", "ok"]);

      await harness.session.releaseLock(entity);
      harness.push(lockTaken(entity, "peer"));
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(0);

      expect(harness.dispatched()).toContain(tools.lockSet);
      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("a lock given back again after another tab took it is reconciled as any other", async () => {
      // Forgetting the lock another tab took ends that give-back alone, not the next one.
      const harness = releaseHarness(["ok", "ok", "ok"]);

      await harness.session.releaseLock(entity);
      harness.push(lockTaken(entity));
      await expect(harness.session.acquireLock(entity)).resolves.toEqual({ acquired: true });
      await harness.session.releaseLock(entity);
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(0);

      expect(harness.releases()).toBe(3);
      harness.session.dispose();
    });
  });

  describe("and its own acquire's lock.acquired arrives late", () => {
    test("the frame after a failed release is the acquire's own, and the release is still asked for", async () => {
      // The API publishes the frame before it answers, but the frame rides the stream and the
      // answer the request, and nothing orders the two: read as another tab's, it would stop the
      // retry, and the stream would re-stamp the lock for as long as it stays open.
      const harness = releaseHarness([500, "ok"]);

      await expect(harness.session.acquireLock(entity)).resolves.toEqual({ acquired: true });
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(500);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("the frame after an answered release is the acquire's own, and a snapshot listing the lock asks again", async () => {
      const harness = releaseHarness(["ok", "ok"]);

      await harness.session.acquireLock(entity);
      await harness.session.releaseLock(entity);
      harness.push(lockTaken(entity));
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(0);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("one frame pays one acquire: the next is another tab's, and stops the retry", async () => {
      const harness = releaseHarness([500, "ok"]);

      await harness.session.acquireLock(entity);
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test("a frame that came before the acquire's answer paid it, so the next one is another tab's", async () => {
      let answer: ((settled: SignalAnswer) => void) | undefined;
      const harness = releaseHarness(
        [500, "ok"],
        [
          new Promise<SignalAnswer>((resolve) => {
            answer = resolve;
          }),
        ],
      );

      const acquired = harness.session.acquireLock(entity);
      harness.push(lockTaken(entity));
      answer?.("ok");
      await expect(acquired).resolves.toEqual({ acquired: true });
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test.each([
      ["a contention", "contention"],
      ["a 404", 404],
    ] as const)(
      "an acquire refused with %s is owed no frame, so the next one is another tab's",
      async (_case, refusal) => {
        // A refused acquire took nothing and is stamped onto nothing: a debt left for it would read
        // the other tab's frame below as this session's own, and its release would end that edit.
        const harness = releaseHarness([500, "ok"], [refusal, "ok"]);

        await harness.session.acquireLock(entity).catch(() => undefined);
        await harness.session.acquireLock(entity);
        harness.push(lockTaken(entity));
        await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
        harness.push(lockTaken(entity));
        await vi.advanceTimersByTimeAsync(60_000);

        expect(harness.releases()).toBe(1);
        harness.session.dispose();
      },
    );

    test.each([
      [1, 2],
      [2, 1],
    ])(
      "a frame that never comes is still owed after %i lock snapshot(s) with the lock given back, so a frame then makes %i release(s)",
      async (snapshots, releases) => {
        // The stream writes its snapshots on its own clock, so the first can overtake the frame;
        // the second is a whole interval later, and a frame still owed then was lost.
        const harness = releaseHarness([500, "ok"]);

        await harness.session.acquireLock(entity);
        await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
        for (let index = 0; index < snapshots; index += 1) {
          harness.push(ownLocks(entity));
        }

        harness.push(lockTaken(entity));
        await vi.advanceTimersByTimeAsync(60_000);

        expect(harness.releases()).toBe(releases);
        harness.session.dispose();
      },
    );

    test("snapshots read while the lock is held count nothing against the frame it is owed", async () => {
      const harness = releaseHarness([500, "ok"]);

      await harness.session.acquireLock(entity);
      harness.push(ownLocks(entity));
      harness.push(ownLocks(entity));
      harness.push(ownLocks(entity));
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(500);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("a reopen forgets what the acquires it found answered were owed, since no frame sent before it is delivered", async () => {
      const harness = releaseHarness([500, "ok"]);

      await harness.session.acquireLock(entity);
      await harness.reopen("credential");
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test("a reopen keeps the frame an acquire still on the wire is owed, which the new read may carry", async () => {
      let answer: ((settled: SignalAnswer) => void) | undefined;
      const harness = releaseHarness(
        [500, "ok"],
        [
          new Promise<SignalAnswer>((resolve) => {
            answer = resolve;
          }),
        ],
      );

      const acquired = harness.session.acquireLock(entity);
      await harness.reopen("credential");
      answer?.("ok");
      await expect(acquired).resolves.toEqual({ acquired: true });
      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(500);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });
  });

  describe("across a break in the stream", () => {
    test.each([
      ["ends with its credential", "credential"],
      ["drops", "drop"],
    ] as const)(
      "an answered release is forgotten at the opening snapshot after the stream %s, whatever it lists",
      async (_case, how) => {
        // Another tab may have taken the lock while no read was open, and its lock.acquired is never
        // replayed: asking again would end that tab's edit.
        const harness = releaseHarness(["ok", "ok"]);

        await harness.session.releaseLock(entity);
        await harness.reopen(how, entity);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(harness.releases()).toBe(1);

        harness.push(ownLocks(entity));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(harness.releases()).toBe(1);
        harness.session.dispose();
      },
    );

    test("a release that failed is still asked for after a break, whatever the opening snapshot lists", async () => {
      // The lock may never have been let go of; keeping it is the failure the retry exists for.
      const harness = releaseHarness([500, "ok"]);

      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      await harness.reopen("credential", entity);
      await vi.advanceTimersByTimeAsync(500);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("a release on the wire across a break, once answered, is forgotten at the next snapshot", async () => {
      let answer: ((settled: SignalAnswer) => void) | undefined;
      const harness = releaseHarness([
        new Promise<SignalAnswer>((resolve) => {
          answer = resolve;
        }),
      ]);

      const released = harness.session.releaseLock(entity);
      await harness.reopen("credential", entity);
      answer?.("ok");
      await released;
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test("a release given back after the opening snapshot is reconciled as any other", async () => {
      const harness = releaseHarness(["ok", "ok"]);

      await harness.reopen("credential");
      await harness.session.releaseLock(entity);
      harness.push(ownLocks(entity));
      await vi.advanceTimersByTimeAsync(0);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });

    test("a release answered before the stream's first snapshot is forgotten at it", async () => {
      // The first open is a break like any other: the read was not there for a frame sent before it.
      const sent: string[] = [];
      let handlers: CollabStreamHandlers | undefined;
      const transport: CollabTransport = {
        sendSignal: async (_resource, signal) => {
          sent.push(signal.type);

          return { ok: true };
        },
        subscribeEditor: (_resource, next) => {
          handlers = next;

          return () => {};
        },
        subscribeList: () => () => {},
      };
      const session = new CollabEngine({ bus, ctx, resource, tools, transport });
      session.start();

      await session.releaseLock(entity);
      handlers?.onFrame({ event: ownLocks(entity) });
      await vi.advanceTimersByTimeAsync(60_000);

      expect(sent.filter((type) => type === "lock.release")).toHaveLength(1);
      session.dispose();
    });
  });

  describe("after an acquire whose answer never came", () => {
    test.each([
      ["a dropped socket", "network"],
      ["a 500", 500],
      ["a 503", 503],
    ] as const)(
      "after %s the lock is given back, since the API may have taken it",
      async (_case, failure) => {
        // Nobody edits under it, and the stream would re-stamp a lock the API took for as long as
        // it stays open: the session gives it back as it gives back a lock whose release failed.
        const harness = releaseHarness(["ok"], [failure]);

        await expect(harness.session.acquireLock(entity)).rejects.toBeDefined();
        harness.push(ownLocks(entity));
        await vi.advanceTimersByTimeAsync(0);
        expect(harness.releases()).toBe(0);

        await vi.advanceTimersByTimeAsync(500);
        expect(harness.releases()).toBe(1);

        // Let go: a later snapshot listing the entity asks nothing more.
        harness.push(ownLocks());
        harness.push(ownLocks(entity));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(harness.releases()).toBe(1);
        harness.session.dispose();
      },
    );

    test("the frame the API stamped for it is its own, and the lock is given back all the same", async () => {
      const harness = releaseHarness(["ok"], ["network"]);

      await expect(harness.session.acquireLock(entity)).rejects.toBeInstanceOf(TypeError);
      harness.push(lockTaken(entity));
      await vi.advanceTimersByTimeAsync(500);

      expect(harness.releases()).toBe(1);
      harness.session.dispose();
    });

    test("a snapshot that no longer lists it gives nothing back", async () => {
      const harness = releaseHarness([], [503]);

      await expect(harness.session.acquireLock(entity)).rejects.toMatchObject({ status: 503 });
      harness.push(ownLocks());
      await vi.advanceTimersByTimeAsync(60_000);

      expect(harness.releases()).toBe(0);
      harness.session.dispose();
    });

    test.each([
      ["a 403", 403],
      ["a 404", 404],
      ["a contention", "contention"],
    ] as const)(
      "an acquire answered %s took nothing, and gives nothing back",
      async (_case, refusal) => {
        const harness = releaseHarness([], [refusal]);

        await harness.session.acquireLock(entity).catch(() => undefined);
        harness.push(ownLocks(entity));
        await vi.advanceTimersByTimeAsync(60_000);

        expect(harness.releases()).toBe(0);
        harness.session.dispose();
      },
    );

    test("a lock being given back stays given back when the acquire that armed it again is refused", async () => {
      const harness = releaseHarness([500, "ok"], [404]);

      await expect(harness.session.releaseLock(entity)).rejects.toMatchObject({ status: 500 });
      await expect(harness.session.acquireLock(entity)).rejects.toMatchObject({ status: 404 });
      await vi.advanceTimersByTimeAsync(500);

      expect(harness.releases()).toBe(2);
      harness.session.dispose();
    });
  });
});

describe("a collaboration stream whose open is refused for a limit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * scriptedRefusals builds a transport whose opens fail in turn with `errors`, transiently, and
   * whose later opens fail with the last of them, counting the opens and the time of each.
   */
  const scriptedRefusals = (...errors: unknown[]) => {
    const opened: number[] = [];
    const fail = (handlers: CollabStreamHandlers): (() => void) => {
      const error = errors[Math.min(opened.length, errors.length - 1)];
      opened.push(Date.now());
      void Promise.resolve().then(() => handlers.onError(error, { terminal: false }));

      return () => {};
    };
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => fail(handlers),
      subscribeList: (_organizationId, handlers) => fail(handlers),
    };

    return { opened, transport };
  };

  /** A 429 naming `seconds` in `Retry-After`, as the client raises it. */
  const limited = (seconds?: number): Error =>
    Object.assign(new Error("collab events: 429"), {
      ...(seconds === undefined ? {} : { retryAfter: seconds }),
      status: 429,
    });

  test.each([
    ["the editor session", "editor"],
    ["the organization list session", "list"],
  ] as const)(
    "%s waits out the Retry-After a 429 names, plus a draw below a second, before it opens again",
    async (_case, session) => {
      // The bound on the streams one member holds open answers the same until one of them ends: a
      // reopen at the schedule's 250 ms would be refused again, and counted. The draw above the
      // named thirty seconds, pinned at half, keeps every tab that window refused from coming
      // back in the same millisecond.
      vi.useFakeTimers();
      const { opened, transport } = scriptedRefusals(limited(30));
      const engine =
        session === "editor"
          ? new CollabEngine({ bus, ctx, resource, tools, transport })
          : new CollabListEngine({ bus, ctx, organizationId: "org-1", tools, transport });

      engine.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(opened).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(30_499);
      expect(opened).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(opened).toHaveLength(2);

      engine.dispose();
    },
  );

  test("the Retry-After replaces the schedule, even where the schedule would wait longer", async () => {
    // SPEC §2. Three failed opens raise the ceiling to four seconds, whose draw at half is two;
    // the 429 then names one, and one and a half is waited, not the larger of the two.
    vi.useFakeTimers();
    const failed = Object.assign(new Error("collab events: 500"), { status: 500 });
    const { opened, transport } = scriptedRefusals(failed, failed, failed, limited(1), failed);
    const session = new CollabEngine({ bus, ctx, resource, tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(3_250);
    expect(opened).toHaveLength(5);

    const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
    expect(waits).toEqual([250, 500, 1_000, 1_500]);
    session.dispose();
  });

  test("a Retry-After of no seconds replaces the schedule too, leaving the draw above it alone", async () => {
    // SPEC §2: the wait is the seconds named plus a draw below a second, so `Retry-After: 0` is a
    // draw alone, pinned at half, and never the schedule's: three failed opens raised its ceiling
    // to four seconds, whose draw at half would be two.
    vi.useFakeTimers();
    const failed = Object.assign(new Error("collab events: 500"), { status: 500 });
    const { opened, transport } = scriptedRefusals(failed, failed, failed, limited(0), failed);
    const session = new CollabEngine({ bus, ctx, resource, tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(2_250);
    expect(opened).toHaveLength(5);

    const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
    expect(waits).toEqual([250, 500, 1_000, 500]);
    session.dispose();
  });

  test("a Retry-After past the longest timer delay waits that delay, rather than reopening at once", async () => {
    // A runtime fires a longer timer at once, so an absurd Retry-After from a proxy would
    // otherwise reopen into the same refusal, as fast as the loop can turn.
    vi.useFakeTimers();
    const { opened, transport } = scriptedRefusals(limited(2 ** 31));
    const session = new CollabEngine({ bus, ctx, resource, tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(opened).toHaveLength(1);
    session.dispose();
  });

  test("a 429 naming no wait reopens on the schedule, as any other refusal a reopen may clear", async () => {
    vi.useFakeTimers();
    const { opened, transport } = scriptedRefusals(limited());
    const session = new CollabEngine({ bus, ctx, resource, tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(0);
    // The first wait is a draw below 500 ms, pinned at half.
    await vi.advanceTimersByTimeAsync(250);
    expect(opened).toHaveLength(2);

    session.dispose();
  });

  test("a dispose during the wait a 429 named opens nothing more", async () => {
    vi.useFakeTimers();
    const { opened, transport } = scriptedRefusals(limited(30));
    const session = new CollabEngine({ bus, ctx, resource, tools, transport });

    session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    session.dispose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(opened).toHaveLength(1);
  });
});

describe("a collaboration stream whose events cannot be reached for a moment", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ["the editor session", "editor"],
    ["the organization list session", "list"],
  ] as const)(
    "%s waits out the Retry-After a 503 names, plus a draw below a second, on every reopen",
    async (_case, session) => {
      // The API answers a stream it cannot open for a moment, as while the store behind it fails
      // over, with a 503 naming one second. The schedule's 250 ms would meet the same answer, and
      // its ceiling would then double away from the second the API asks for: the named wait
      // replaces the draw on every reopen, for as long as the answer lasts.
      vi.useFakeTimers();
      const unavailable = Object.assign(new Error("collab events: 503"), {
        retryAfter: 1,
        status: 503,
      });
      const { opens, transport } = failingTransport(unavailable, false);
      const onError = vi.fn();
      const engine =
        session === "editor"
          ? new CollabEngine({ bus, ctx, onError, resource, tools, transport })
          : new CollabListEngine({ bus, ctx, onError, organizationId: "org-1", tools, transport });

      engine.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(opens()).toBe(1);

      await vi.advanceTimersByTimeAsync(1_499);
      expect(opens()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens()).toBe(2);

      // Two minutes on, one reopen every second and a half: the feed never stops on its own.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(opens()).toBe(82);
      expect(onError).not.toHaveBeenCalled();

      engine.dispose();
    },
  );
});
