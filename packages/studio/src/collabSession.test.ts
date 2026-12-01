import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import type { CollabChangeKind } from "@mountaya/client";
import { MountayaTransport } from "@mountaya/client";
import {
  type CollabEvent,
  type CollabSignalResult,
  type CollabStreamFrame,
  type CollabStreamHandlers,
  type CollabTransport,
  createCollabTransport,
  SseBufferOverflowError,
  SseFrameParser,
} from "@mountaya/client/events";
import { CollabEngine, CollabListEngine } from "@mountaya/elements/collab";

import { studioCollabTools } from "./collab/rules/toolNames.js";
import type { CollabResource, StudioToolContext } from "./index.js";
import { createUiStore, ToolBus } from "./index.js";
import { inertStudioSaveFile } from "./seams/rules/saveFile.js";
import { type FakeViewer, fakeViewer } from "./testing/index.js";

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock.
afterEach(() => {
  vi.useRealTimers();
});

/**
 * COLLAB_TOOL_NAMES is every local tool a collaboration session dispatches. The
 * recording bus registers a stub for each so a test can assert the exact name +
 * translated input a received frame produced, without depending on the real tool
 * implementations.
 */
const COLLAB_TOOL_NAMES = [
  "studio.collab.change.apply",
  "studio.collab.list.apply",
  "studio.collab.presence.snapshot",
  "studio.collab.presence.set",
  "studio.collab.presence.clear",
  "studio.collab.peerSelection.set",
  "studio.collab.lock.set",
  "studio.collab.lock.clear",
  "studio.collab.lock.snapshot",
  "studio.collab.peerDraft.set",
  "studio.collab.peerDraft.clear",
];

/**
 * Dispatched is one recorded tool call: the name the session dispatched and the
 * input it built from a frame.
 */
interface Dispatched {
  input: unknown;
  name: string;
}

/**
 * recordingBus builds a real bus registered with a permissive stub for every collab
 * tool, each recording its (name, input) so a test asserts what a frame dispatched.
 * The stubs carry the `authenticated` capability the real collab tools register
 * with, matching the granted context.
 */
const recordingBus = (): { bus: ToolBus<StudioToolContext>; dispatched: Dispatched[] } => {
  const bus = new ToolBus<StudioToolContext>();
  const dispatched: Dispatched[] = [];
  for (const name of COLLAB_TOOL_NAMES) {
    bus.register({
      capability: "authenticated",
      description: name,
      handler: (_ctx, input) => {
        dispatched.push({ input, name });

        return { ok: true, summary: name };
      },
      input: z.unknown(),
      name,
    });
  }

  return { bus, dispatched };
};

/**
 * overflowError is a GENUINE SseBufferOverflowError, raised by running a parser whose
 * cap is sized down over one unterminated frame. The cap is tightened rather than the
 * input grown: the shipped bound is a denial-of-service guard measured in megabytes, and
 * allocating against it would prove the same thing far more expensively.
 */
const overflowError = (): SseBufferOverflowError => {
  const parser = new SseFrameParser(64);
  try {
    // No blank-line terminator, so the whole chunk stays buffered as one unfinished
    // record and passes the cap.
    parser.push(`data: ${"x".repeat(80)}`);
  } catch (error) {
    if (error instanceof SseBufferOverflowError) {
      return error;
    }
  }

  throw new Error("the parser did not overflow");
};

/**
 * failingBodyResponse builds an ok `text/event-stream` Response whose body read fails
 * with `error`, standing in for the stream a mid-read fault tears down. The body is
 * attached directly rather than handed to the Response constructor so the read rejects
 * with this exact error object, which is what the transport's classification keys on.
 */
const failingBodyResponse = (error: Error): Response => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(error);
    },
  });
  const reader = stream.getReader();
  const response = new Response(null, {
    headers: { "Content-Type": "text/event-stream" },
    status: 200,
  });
  Object.defineProperty(response, "body", { value: { getReader: () => reader } });

  return response;
};

/** seededViewer builds a viewer naming the local user, or one with no user when there is none. */
const seededViewer = (userId: string | null): FakeViewer => {
  const viewer = fakeViewer();
  viewer.setUserId(userId);

  return viewer;
};

/**
 * testContext builds a tool context whose viewer names the local user, so a session
 * self-filters ephemeral frames against it. The granted capabilities match an editing
 * studio member.
 *
 * It takes either a user id, for the common case, or a whole viewer: one test hydrates the
 * user AFTER the session is already running, so that test keeps its own handle on the seam.
 */
const testContext = (viewer: FakeViewer | string | null): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: typeof viewer === "object" && viewer !== null ? viewer : seededViewer(viewer),
});

/**
 * ControllableTransport delivers frames into a session synchronously and records
 * the upstream signals it posts, so a test drives the exact StreamLoop → session →
 * bus path without an async stream. subscribe stores the session's handlers; emit
 * pushes a frame through them; a settable responder scripts the signal outcome.
 */
interface ControllableTransport {
  editorActive: () => boolean;
  emitEditor: (event: CollabEvent, id?: string) => void;
  emitList: (event: CollabEvent, id?: string) => void;
  setResponder: (
    responder: (signal: unknown) => CollabSignalResult | Promise<CollabSignalResult>,
  ) => void;
  signals: { resource: CollabResource; signal: unknown }[];
  transport: CollabTransport;
}

const controllableTransport = (): ControllableTransport => {
  let editorHandlers: CollabStreamHandlers | null = null;
  let listHandlers: CollabStreamHandlers | null = null;
  const signals: { resource: CollabResource; signal: unknown }[] = [];
  let responder: (signal: unknown) => CollabSignalResult | Promise<CollabSignalResult> = () => ({
    ok: true,
  });

  const transport: CollabTransport = {
    sendSignal: async (resource, signal) => {
      signals.push({ resource, signal });

      return responder(signal);
    },
    subscribeEditor: (_resource, handlers) => {
      editorHandlers = handlers;

      return () => {
        editorHandlers = null;
      };
    },
    subscribeList: (_organizationId, handlers) => {
      listHandlers = handlers;

      return () => {
        listHandlers = null;
      };
    },
  };

  return {
    editorActive: () => editorHandlers !== null,
    emitEditor: (event, id) => editorHandlers?.onFrame({ event, id }),
    emitList: (event, id) => listHandlers?.onFrame({ event, id }),
    setResponder: (next) => {
      responder = next;
    },
    signals,
    transport,
  };
};

/**
 * durable builds a durable change frame for one entity. The action is fixed (`updated`) since
 * these tests reason about coalescing and routing rather than about the action.
 *
 * `type` is derived from the kind and asserted back onto the union, which is the one place a
 * template literal has to be reconciled with the contract's literals: the change members are
 * exactly `${CollabChangeKind}.changed`, and a kind that stopped having a matching member
 * would fail here rather than produce a frame no session routes.
 */
const durable = (
  kind: CollabChangeKind,
  id: string,
  revision: number,
  actor: string,
): CollabEvent => ({
  action: "updated",
  actor_id: actor,
  id,
  itinerary_id: "itin-1",
  kind,
  occurred_at: new Date("2026-07-09T10:00:00Z"),
  organization_id: "org-1",
  revision,
  type: `${kind}.changed` satisfies CollabEvent["type"],
});

/**
 * joinWithoutTimestamp builds the join frame a producer sending no `connected_at` would emit.
 * The contract declares the field required, so this is deliberately outside the union: the
 * session's fallback covers exactly the case the types cannot describe, and reaching it means
 * building the frame the types refuse.
 */
const joinWithoutTimestamp = (userId: string): CollabEvent =>
  ({ type: "presence.join", user_id: userId }) as unknown as CollabEvent;

/**
 * peerFrames is one ephemeral frame of each kind that carries a user id, paired
 * with the tool it must reach. It drives the pair of tests that assert the same
 * two rules across every ephemeral kind: a peer's frame is reflected, and the
 * local user's own echo of it is dropped.
 */
const peerFrames = (userId: string): { event: CollabEvent; tool: string }[] => [
  {
    event: {
      connected_at: new Date("2026-07-09T10:00:00Z"),
      type: "presence.join",
      user_id: userId,
    },
    tool: "studio.collab.presence.set",
  },
  { event: { type: "presence.leave", user_id: userId }, tool: "studio.collab.presence.clear" },
  {
    event: { selection: { id: "seg-1", kind: "segment" }, type: "selection", user_id: userId },
    tool: "studio.collab.peerSelection.set",
  },
  {
    event: { entity: { id: "seg-1", kind: "segment" }, type: "lock.acquired", user_id: userId },
    tool: "studio.collab.lock.set",
  },
  {
    event: { entity: { id: "seg-1", kind: "segment" }, type: "lock.released", user_id: userId },
    tool: "studio.collab.lock.clear",
  },
  {
    event: {
      draft: { pts: 2 },
      entity: { id: "seg-1", kind: "segment" },
      type: "draft.update",
      user_id: userId,
    },
    tool: "studio.collab.peerDraft.set",
  },
  {
    event: { entity: { id: "seg-1", kind: "segment" }, type: "draft.clear", user_id: userId },
    tool: "studio.collab.peerDraft.clear",
  },
];

describe("the editor collaboration session", () => {
  test("reflects a peer's ephemeral frame but drops the local user's own echo", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    // A peer's selection is reflected into the store...
    control.emitEditor({
      selection: { id: "seg-1", kind: "segment" },
      type: "selection",
      user_id: "peer-1",
    });
    // ...the local user's own selection echo is dropped (the local UI already has it).
    control.emitEditor({
      selection: { id: "seg-2", kind: "segment" },
      type: "selection",
      user_id: "me",
    });
    await Promise.resolve();

    expect(dispatched).toEqual([
      {
        input: {
          resource: { id: "itin-1", kind: "itineraries" },
          selection: { id: "seg-1", kind: "segment" },
          userId: "peer-1",
        },
        name: "studio.collab.peerSelection.set",
      },
    ]);

    session.dispose();
  });

  test("reflects every kind of peer ephemeral frame through its matching peer tool", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    const frames = peerFrames("peer-1");
    for (const { event } of frames) {
      control.emitEditor(event);
    }

    await Promise.resolve();

    // Every ephemeral kind lands on exactly one tool, in the order received: the
    // session is a router, so a kind wired to the wrong tool (or to none) would
    // strand that piece of a peer's state in the UI.
    expect(dispatched.map((entry) => entry.name)).toEqual(frames.map((frame) => frame.tool));

    session.dispose();
  });

  test("drops the local user's own echo of every kind of ephemeral frame", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    for (const { event } of peerFrames("me")) {
      control.emitEditor(event);
    }

    await Promise.resolve();

    // The local UI already holds the local user's own transient state, so an echo
    // of it applied back would fight the live editor: a peer highlight on the
    // user's own selection, a "locked by …" badge on the entity they are editing.
    expect(dispatched).toHaveLength(0);

    session.dispose();
  });

  test("self-filters against the viewer as it hydrates, not as it was at construction", async () => {
    // A session opens before the host's session resolves the signed-in user. The
    // local user id is read at each frame, so the same echo that could not be
    // recognized before hydration is dropped after it.
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const viewer = seededViewer(null);
    const ctx = testContext(viewer);
    const session = new CollabEngine({
      bus,
      ctx,
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      selection: { id: "seg-1", kind: "segment" },
      type: "selection",
      user_id: "me",
    });
    await Promise.resolve();
    expect(dispatched).toHaveLength(1);

    viewer.setUserId("me");
    control.emitEditor({
      selection: { id: "seg-2", kind: "segment" },
      type: "selection",
      user_id: "me",
    });
    await Promise.resolve();

    expect(dispatched).toHaveLength(1);

    session.dispose();
  });

  test("clears a peer's lock without naming a holder (a released lock has none)", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      entity: { id: "seg-1", kind: "segment" },
      type: "lock.released",
      user_id: "peer-1",
    });
    control.emitEditor({
      entity: { id: "zone-9", kind: "zone" },
      type: "draft.clear",
      user_id: "peer-1",
    });
    await Promise.resolve();

    // A release and a draft clear address the ENTITY, not the peer: the entry is
    // removed outright, so neither input carries the user id its `set` twin does.
    expect(dispatched).toEqual([
      {
        input: {
          id: "seg-1",
          kind: "segment",
          resource: { id: "itin-1", kind: "itineraries" },
        },
        name: "studio.collab.lock.clear",
      },
      {
        input: {
          id: "zone-9",
          kind: "zone",
          resource: { id: "itin-1", kind: "itineraries" },
        },
        name: "studio.collab.peerDraft.clear",
      },
    ]);

    session.dispose();
  });

  test("filters the local user out of a presence snapshot roster rather than dropping it", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      members: [
        { connected_at: new Date("2026-07-09T10:00:00Z"), user_id: "me" },
        { connected_at: new Date("2026-07-09T10:00:05Z"), user_id: "peer-1" },
      ],
      type: "presence.snapshot",
    });
    await Promise.resolve();

    // The peer survives; the local user is filtered out; the RFC3339 timestamp is
    // converted to epoch milliseconds for the presence tool.
    expect(dispatched).toEqual([
      {
        input: {
          peers: [{ connectedAt: Date.parse("2026-07-09T10:00:05Z"), userId: "peer-1" }],
          resource: { id: "itin-1", kind: "itineraries" },
        },
        name: "studio.collab.presence.snapshot",
      },
    ]);

    session.dispose();
  });

  test("filters the local user out of a lock snapshot rather than dropping the frame", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      locks: [
        { entity: { id: "seg-1", kind: "segment" }, user_id: "me" },
        { entity: { id: "zone-9", kind: "zone" }, user_id: "peer-1" },
      ],
      type: "lock.snapshot",
    });
    await Promise.resolve();

    // The local user's own lock is filtered OUT (a snapshot is a roster, not a peer
    // echo), but the frame is still APPLIED: the peer lock survives, translated to
    // the camelCase the lock-snapshot tool holds. Dropping the whole frame on a
    // self-entry would strand a stale peer lock forever.
    expect(dispatched).toEqual([
      {
        input: {
          locks: [{ id: "zone-9", kind: "zone", userId: "peer-1" }],
          resource: { id: "itin-1", kind: "itineraries" },
        },
        name: "studio.collab.lock.snapshot",
      },
    ]);

    session.dispose();
  });

  test("converts a peer join's connected_at to epoch ms, falling back to now when absent", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      connected_at: new Date("2026-07-09T10:00:05Z"),
      type: "presence.join",
      user_id: "peer-1",
    });
    // The contract requires connected_at on a join, so a frame without one is a producer
    // fault rather than a shape the types admit, which is exactly why the fallback exists,
    // and the only way to reach it is to build the frame the contract refuses.
    control.emitEditor(joinWithoutTimestamp("peer-2"));
    // A timestamp the wire carried but no parser can read becomes "now" too: a
    // peer is recorded as connected rather than dropped over a timestamp quirk.
    control.emitEditor({
      connected_at: new Date("not-a-timestamp"),
      type: "presence.join",
      user_id: "peer-3",
    });
    await Promise.resolve();

    expect(dispatched).toEqual([
      {
        input: {
          connectedAt: Date.parse("2026-07-09T10:00:05Z"),
          resource: { id: "itin-1", kind: "itineraries" },
          userId: "peer-1",
        },
        name: "studio.collab.presence.set",
      },
      {
        input: {
          connectedAt: expect.any(Number),
          resource: { id: "itin-1", kind: "itineraries" },
          userId: "peer-2",
        },
        name: "studio.collab.presence.set",
      },
      {
        input: {
          connectedAt: expect.any(Number),
          resource: { id: "itin-1", kind: "itineraries" },
          userId: "peer-3",
        },
        name: "studio.collab.presence.set",
      },
    ]);
    // "now" is a real epoch, not the NaN Date.parse hands back for the unreadable
    // string: a NaN would reach the presence store as an unsortable timestamp.
    const unreadable = dispatched[2]?.input as { connectedAt: number };
    expect(Number.isNaN(unreadable.connectedAt)).toBe(false);

    session.dispose();
  });

  test("a presence snapshot member with an unreadable timestamp is still rostered", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      members: [{ connected_at: new Date("not-a-timestamp"), user_id: "peer-1" }],
      type: "presence.snapshot",
    });
    await Promise.resolve();

    const input = dispatched[0]?.input as { peers: { connectedAt: number }[] };
    expect(input.peers).toHaveLength(1);
    expect(Number.isNaN(input.peers[0]?.connectedAt)).toBe(false);

    session.dispose();
  });

  test("reflects a peer's lock and draft through the matching peer tools, and its cursor through none", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor({
      entity: { id: "seg-1", kind: "segment" },
      type: "lock.acquired",
      user_id: "peer-1",
    });
    control.emitEditor({ position: { lat: 45.9, lng: 6.9 }, type: "cursor", user_id: "peer-1" });
    control.emitEditor({
      draft: { pts: 2 },
      entity: { id: "seg-1", kind: "segment" },
      type: "draft.update",
      user_id: "peer-1",
    });
    await Promise.resolve();

    expect(dispatched).toEqual([
      {
        input: {
          id: "seg-1",
          kind: "segment",
          resource: { id: "itin-1", kind: "itineraries" },
          userId: "peer-1",
        },
        name: "studio.collab.lock.set",
      },
      {
        input: {
          id: "seg-1",
          kind: "segment",
          resource: { id: "itin-1", kind: "itineraries" },
          segment: { pts: 2 },
          userId: "peer-1",
        },
        name: "studio.collab.peerDraft.set",
      },
    ]);

    session.dispose();
  });

  test("routes a peer's ZONE draft to peerDraft.set carrying the drawn shape under `zone`", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "zone-1", kind: "zones" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    const zone = {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };
    control.emitEditor({
      draft: zone,
      entity: { id: "zone-1", kind: "zone" },
      type: "draft.update",
      user_id: "peer-1",
    });
    await Promise.resolve();

    // A zone draft carries its geometry under `zone` (not `segment`), so the receive
    // tool routes it into the zone peer-draft slice; the segment dispatch is untouched.
    expect(dispatched).toEqual([
      {
        input: {
          id: "zone-1",
          kind: "zone",
          resource: { id: "zone-1", kind: "zones" },
          userId: "peer-1",
          zone,
        },
        name: "studio.collab.peerDraft.set",
      },
    ]);

    session.dispose();
  });

  test("reconciles the local user's OWN durable change (a second tab must catch up too)", async () => {
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    // actor_id is the local user, yet the durable change is still reconciled: a
    // durable change is never actor-filtered the way an ephemeral echo is.
    control.emitEditor(durable("segment", "seg-1", 5, "me"));
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([
      {
        input: {
          action: "updated",
          id: "seg-1",
          itineraryId: "itin-1",
          kind: "segment",
        },
        name: "studio.collab.change.apply",
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("coalesces a burst of changes to one entity into a single apply carrying the last frame's bust token", async () => {
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor(durable("segment", "seg-1", 1, "peer-1"), "100-0");
    control.emitEditor(durable("segment", "seg-1", 2, "peer-1"), "101-0");
    control.emitEditor(durable("segment", "seg-1", 3, "peer-1"), "102-0");
    // Still inside the coalesce window: nothing has been applied yet.
    expect(dispatched).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(200);

    // One apply, carrying the LAST frame's stream id as the bust token. The
    // stream id (not the entity's revision number) keys the tile bust, because
    // two entities can land the same bare revision and a repeated number would
    // reuse a tile URL and skip the refetch.
    expect(dispatched).toEqual([
      {
        input: {
          action: "updated",
          bustToken: "102-0",
          id: "seg-1",
          itineraryId: "itin-1",
          kind: "segment",
        },
        name: "studio.collab.change.apply",
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("reconciles an itinerary change on the editor stream through change.apply", async () => {
    // The editor stream carries the open itinerary's own changes (a title edit
    // from another tab). Unlike the org-list stream, which collapses these into a
    // listing invalidation, the editor reconciles the entity itself.
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor(durable("itinerary", "itin-1", 7, "peer-1"), "300-0");
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([
      {
        input: {
          action: "updated",
          bustToken: "300-0",
          id: "itin-1",
          itineraryId: "itin-1",
          kind: "itinerary",
        },
        name: "studio.collab.change.apply",
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("coalesces per entity, so a burst touching two entities yields two applies", async () => {
    // The window collapses a burst for ONE entity. Two entities changing inside
    // the same window are two reconciles: collapsing them would leave one of the
    // two stale until something else invalidated it.
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor(durable("segment", "seg-1", 1, "peer-1"));
    control.emitEditor(durable("waypoint", "wp-1", 1, "peer-1"));
    control.emitEditor(durable("segment", "seg-1", 2, "peer-1"));
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched.map((entry) => (entry.input as { id: string }).id)).toEqual([
      "seg-1",
      "wp-1",
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("a second burst after the window flushes on its own, not on the first window's timer", async () => {
    // The window is per burst, not per session: a change arriving after one has
    // flushed must arm a fresh window rather than wait on a timer already spent.
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor(durable("segment", "seg-1", 1, "peer-1"), "100-0");
    await vi.advanceTimersByTimeAsync(200);
    expect(dispatched).toHaveLength(1);

    control.emitEditor(durable("segment", "seg-1", 2, "peer-1"), "101-0");
    expect(dispatched).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]?.input).toMatchObject({ bustToken: "101-0" });

    session.dispose();
    vi.useRealTimers();
  });

  test("an unnumbered durable frame reconciles with no bust token and no resume position", async () => {
    // A durable frame the backend sent without a stream id still has to
    // reconcile. It carries no bust token (the apply falls back to a wall-clock
    // bust) and must not move the resume cursor to the empty string, which would
    // ask the backend to replay from position "".
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const opens: (string | undefined)[] = [];
    let openCount = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers, options) => {
        opens.push(options?.lastEventId);
        openCount += 1;
        if (openCount === 1) {
          handlers.onFrame({ event: durable("segment", "seg-1", 3, "peer-1"), id: "" });
          handlers.onClose("ended");
        }

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();

    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([
      {
        input: { action: "updated", id: "seg-1", itineraryId: "itin-1", kind: "segment" },
        name: "studio.collab.change.apply",
      },
    ]);
    expect(opens).toEqual([undefined, undefined]);

    session.dispose();
    vi.useRealTimers();
  });

  test("a frame from a stream the loop has already settled is dropped", async () => {
    // A body close can race a frame already in flight. The attempt settles on the
    // first outcome, so a late frame from the abandoned stream never reaches the
    // bus: applying it would let a stream the loop moved on from keep writing.
    const { bus, dispatched } = recordingBus();
    const attempts: CollabStreamHandlers[] = [];
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => {
        attempts.push(handlers);

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();

    const first = attempts[0];
    const selection = (id: string): CollabStreamFrame => ({
      event: { selection: { id, kind: "segment" }, type: "selection", user_id: "peer-1" },
    });

    first?.onFrame(selection("seg-1"));
    first?.onClose("ended");
    first?.onFrame(selection("seg-2"));
    await Promise.resolve();

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.input).toMatchObject({ selection: { id: "seg-1", kind: "segment" } });

    session.dispose();
  });

  test("drops the itinerary id for a zone change (a zone is org-scoped)", async () => {
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitEditor(durable("zone", "zone-1", 2, "peer-1"));
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([
      {
        input: { action: "updated", id: "zone-1", itineraryId: null, kind: "zone" },
        name: "studio.collab.change.apply",
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("reconnects from the last durable frame's id after the stream drops", async () => {
    const { bus } = recordingBus();
    const opens: (string | undefined)[] = [];
    let openCount = 0;
    const durableFrame: CollabStreamFrame = {
      event: durable("segment", "seg-1", 3, "peer-1"),
      id: "42",
    };
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers, options) => {
        opens.push(options?.lastEventId);
        openCount += 1;
        const attempt = openCount;
        // First open delivers a numbered durable frame then drops; the reconnect
        // parks so the recorded resume id settles.
        void Promise.resolve().then(() => {
          if (attempt === 1) {
            handlers.onFrame(durableFrame);
            handlers.onClose("ended");
          }
        });

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();

    // First open is fresh (no resume id); the reconnect resumes after the durable
    // frame's id the first open delivered, so no committed change is missed.
    await vi.waitFor(() => expect(opens).toEqual([undefined, "42"]));

    session.dispose();
  });

  test("only a durable frame's id advances the resume cursor, ignoring a spurious ephemeral id", async () => {
    const { bus } = recordingBus();
    const opens: (string | undefined)[] = [];
    let openCount = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers, options) => {
        opens.push(options?.lastEventId);
        openCount += 1;
        const attempt = openCount;
        void Promise.resolve().then(() => {
          if (attempt === 1) {
            // An ephemeral selection frame the backend wrongly stamped an id on: it must
            // NOT advance the resume cursor, or the reconnect would skip past unread
            // durable history.
            handlers.onFrame({
              event: { selection: null, type: "selection", user_id: "peer-1" },
              id: "99",
            });
            handlers.onClose("ended");
          } else if (attempt === 2) {
            // A durable change frame DOES advance the resume cursor.
            handlers.onFrame({ event: durable("segment", "seg-1", 3, "peer-1"), id: "42" });
            handlers.onClose("ended");
          }
        });

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();

    // Open 1 is fresh; open 2 still resumes from undefined because the ephemeral
    // frame's spurious id was ignored; open 3 resumes from the durable frame's id.
    await vi.waitFor(() => expect(opens).toEqual([undefined, undefined, "42"]));

    session.dispose();
  });

  test("a terminal stream status (a 403) stops the loop after one attempt", async () => {
    vi.useFakeTimers();
    const { bus } = recordingBus();
    let openCount = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => {
        openCount += 1;
        // A forbidden stream will never become ok on a reconnect, so the transport
        // flags it terminal and the loop must not retry.
        setTimeout(() => handlers.onError(new Error("collab events: 403"), { terminal: true }), 0);

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();
    expect(openCount).toBe(1);

    // The terminal failure settles and disposes the loop; advancing well past the
    // backoff ceiling produces no second open.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(openCount).toBe(1);

    session.dispose();
    vi.useRealTimers();
  });

  test("a transient stream status (a 500) reconnects with a geometric backoff capped at the ceiling", async () => {
    vi.useFakeTimers();
    // Each wait is a uniform draw below the ceiling this test is about, so the draw is pinned at
    // the top of its range, where the wait is the ceiling itself. The draw is pinned in
    // `@mountaya/elements`' own suite.
    vi.spyOn(Math, "random").mockReturnValue(0.99999999);
    const { bus } = recordingBus();
    let openCount = 0;
    const transport: CollabTransport = {
      sendSignal: async () => ({ ok: true }),
      subscribeEditor: (_resource, handlers) => {
        openCount += 1;
        // A 500 is a transient fault (no terminal flag), so the loop backs off and
        // retries rather than giving up. The failure lands on a microtask (as an
        // awaited fetch would), so a fake-timer advance settles it and arms the next
        // backoff within the same step.
        void Promise.resolve().then(() => handlers.onError(new Error("collab events: 500")));

        return () => {};
      },
      subscribeList: () => () => {},
    };
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();

    // Every open fails transiently (no progress), so the ceiling of the wait doubles from
    // the base and then holds at the cap: 500 → 1000 → 2000 → 4000 → 8000 → 15000. A
    // progressed stream would reset it, but this transport never delivers a frame, so the
    // growth is monotonic to the cap. Advancing exactly one delay produces exactly one more
    // open, and its microtask failure arms the next backoff within the same step.
    await vi.advanceTimersByTimeAsync(0);
    expect(openCount).toBe(1);

    // The base delay is exactly 500ms: 499ms does not reconnect, the final ms does.
    await vi.advanceTimersByTimeAsync(499);
    expect(openCount).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(openCount).toBe(2);

    // Each further empty/errored attempt doubles the wait: 1000, 2000, 4000, 8000.
    await vi.advanceTimersByTimeAsync(1000);
    expect(openCount).toBe(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(openCount).toBe(4);
    await vi.advanceTimersByTimeAsync(4000);
    expect(openCount).toBe(5);
    await vi.advanceTimersByTimeAsync(8000);
    expect(openCount).toBe(6);

    // 8000 doubled is 16000, but the delay caps at 15000: 14999ms does not reconnect,
    // the final ms does.
    await vi.advanceTimersByTimeAsync(14_999);
    expect(openCount).toBe(6);
    await vi.advanceTimersByTimeAsync(1);
    expect(openCount).toBe(7);

    // The cap holds: the next wait is 15000 again, not larger.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(openCount).toBe(8);

    session.dispose();
    vi.useRealTimers();
  });

  test("a producer that never terminates a frame stops the loop after one attempt", async () => {
    vi.useFakeTimers();
    const { bus } = recordingBus();
    let openCount = 0;

    // The REAL SSE transport, so this covers the classification as well as the loop: an
    // overflow is the one mid-stream fault a reconnect cannot fix, and it reaches the
    // loop only if the transport flags it.
    const transport = createCollabTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: () => {
          openCount += 1;

          return Promise.resolve(failingBodyResponse(overflowError()));
        },
      }),
    );
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport,
    });
    session.start();
    expect(openCount).toBe(1);

    // Left transient this would back off and reopen against the same broken producer,
    // re-buffering to the cap on every attempt for as long as the tab is open. Advancing
    // well past the backoff ceiling produces no second open.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(openCount).toBe(1);

    session.dispose();
    vi.useRealTimers();
  });

  test("dispose tears the stream down so no further frame is applied", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();
    expect(control.editorActive()).toBe(true);

    session.dispose();
    // The subscription is gone: the loop unsubscribed and will not reconnect.
    expect(control.editorActive()).toBe(false);

    control.emitEditor({ selection: null, type: "selection", user_id: "peer-1" });
    await Promise.resolve();
    expect(dispatched).toHaveLength(0);
  });
});

describe("the editor session upstream senders", () => {
  test("sendDraft trailing-throttles a burst into one draft update with the last draft", async () => {
    vi.useFakeTimers();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    const entity = { id: "seg-1", kind: "segment" } as const;
    session.sendDraft(entity, { pts: 1 });
    session.sendDraft(entity, { pts: 2 });
    session.sendDraft(entity, { pts: 3 });
    expect(control.signals).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(60);

    expect(control.signals).toEqual([
      {
        resource: { id: "itin-1", kind: "itineraries" },
        signal: { draft: { pts: 3 }, entity, type: "draft.update" },
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("clearDraft drops a pending draft update so it can't land after the clear", async () => {
    vi.useFakeTimers();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    const entity = { id: "seg-1", kind: "segment" } as const;
    session.sendDraft(entity, { pts: 1 });
    session.clearDraft(entity);
    await vi.advanceTimersByTimeAsync(200);

    // Only the clear was sent; the parked draft update was cancelled by the clear.
    expect(control.signals).toEqual([
      { resource: { id: "itin-1", kind: "itineraries" }, signal: { entity, type: "draft.clear" } },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("acquireLock resolves acquired on success and records the signal", async () => {
    const control = controllableTransport();
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    const result = await session.acquireLock({ id: "seg-1", kind: "segment" });

    expect(result).toEqual({ acquired: true });
    expect(control.signals).toEqual([
      {
        resource: { id: "itin-1", kind: "itineraries" },
        signal: { entity: { id: "seg-1", kind: "segment" }, type: "lock.acquire" },
      },
    ]);
  });

  test("acquireLock reports the holder on a 409 contention", async () => {
    const control = controllableTransport();
    control.setResponder(() => ({ holderId: "peer-9", ok: false }));
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    const result = await session.acquireLock({ id: "seg-1", kind: "segment" });

    expect(result).toEqual({ acquired: false, holderId: "peer-9" });
  });

  test("acquireLock reports not-acquired with no holder when the contention names none", async () => {
    // A 409 whose body names no user holder (an entity that is simply unlocked,
    // or a malformed envelope) still means "not yours". The absent holder is
    // reported as absent rather than invented, so the UI says the lock is taken
    // without naming someone who does not hold it.
    const control = controllableTransport();
    control.setResponder(() => ({ ok: false }));
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    const result = await session.acquireLock({ id: "seg-1", kind: "segment" });

    expect(result).toEqual({ acquired: false });
    expect("holderId" in result).toBe(false);
  });

  test("releaseLock surfaces a transport failure rather than swallowing it", async () => {
    // Unlike the best-effort transient senders, a release the backend never saw
    // matters: the caller can retry, and the lock would otherwise sit held until
    // the backend's own expiry.
    const control = controllableTransport();
    control.setResponder(() => {
      throw new Error("network down");
    });
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    await expect(session.releaseLock({ id: "seg-1", kind: "segment" })).rejects.toThrow(
      "network down",
    );
    expect(control.signals).toEqual([
      {
        resource: { id: "itin-1", kind: "itineraries" },
        signal: { entity: { id: "seg-1", kind: "segment" }, type: "lock.release" },
      },
    ]);
  });

  test("sendSelection trailing-throttles a burst into one signal with the settled target", async () => {
    vi.useFakeTimers();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    session.sendSelection({ id: "seg-1", kind: "segment" });
    session.sendSelection({ id: "seg-2", kind: "segment" });
    session.sendSelection(null);
    expect(control.signals).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(150);

    // A clearing (null) is a selection like any other, so it settles the burst
    // rather than being dropped as "nothing to send".
    expect(control.signals).toEqual([
      {
        resource: { id: "itin-1", kind: "itineraries" },
        signal: { selection: null, type: "selection" },
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("dispose drops every parked signal, so teardown announces nothing", async () => {
    // Leaving a resource must leak neither a connection nor a queued signal: a
    // selection or draft landing after the user left would leave a ghost behind.
    vi.useFakeTimers();
    const control = controllableTransport();
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    session.sendSelection({ id: "seg-1", kind: "segment" });
    session.sendDraft({ id: "seg-1", kind: "segment" }, { pts: 1 });
    session.dispose();

    await vi.advanceTimersByTimeAsync(1000);

    expect(control.signals).toHaveLength(0);

    vi.useRealTimers();
  });

  test("acquireLock propagates a transport failure rather than calling it contention", async () => {
    // The whole reason this rejects. Resolving not-acquired here would make a dropped socket
    // indistinguishable from a peer holding the lock, and the only thing the caller could say
    // would be "someone else is editing this", for an itinerary nobody else has open.
    const control = controllableTransport();
    control.setResponder(() => {
      throw new Error("network down");
    });
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    await expect(session.acquireLock({ id: "seg-1", kind: "segment" })).rejects.toThrow(
      "network down",
    );
  });

  test("acquireLock propagates a refused write, which is not a lock answer at all", async () => {
    // A 400 is the gateway refusing the request before any lock was consulted. It reaches the
    // caller as a 400, so the alert names the refusal instead of inventing a collaborator.
    const control = controllableTransport();
    control.setResponder(() => {
      throw Object.assign(new Error("collab signal: 400 value is required but missing"), {
        status: 400,
      });
    });
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    await expect(session.acquireLock({ id: "seg-1", kind: "segment" })).rejects.toMatchObject({
      status: 400,
    });
  });

  test("a best-effort selection send swallows a transport failure", async () => {
    vi.useFakeTimers();
    const control = controllableTransport();
    control.setResponder(() => {
      throw new Error("network down");
    });
    const session = new CollabEngine({
      bus: recordingBus().bus,
      ctx: testContext("me"),
      resource: { id: "itin-1", kind: "itineraries" },
      tools: studioCollabTools,
      transport: control.transport,
    });

    session.sendSelection({ id: "seg-1", kind: "segment" });
    await vi.advanceTimersByTimeAsync(150);

    // The send was attempted (the signal reached the transport) and its rejection
    // was swallowed by the fire-and-forget sender, so no unhandled rejection
    // surfaced to fail this test.
    expect(control.signals).toHaveLength(1);

    session.dispose();
    vi.useRealTimers();
  });
});

describe("the org list collaboration session", () => {
  test("invalidates every itinerary listing on an itinerary change", async () => {
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabListEngine({
      bus,
      ctx: testContext("me"),
      organizationId: "org-1",
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitList(durable("itinerary", "itin-9", 4, "peer-1"));
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([{ input: {}, name: "studio.collab.list.apply" }]);

    session.dispose();
    vi.useRealTimers();
  });

  test("reconciles a zone change through change.apply", async () => {
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabListEngine({
      bus,
      ctx: testContext("me"),
      organizationId: "org-1",
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitList(durable("zone", "zone-1", 2, "peer-1"));
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([
      {
        input: { action: "updated", id: "zone-1", itineraryId: null, kind: "zone" },
        name: "studio.collab.change.apply",
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("reconciles a collection change through change.apply with no owning itinerary", async () => {
    // A collection reaches members only on this stream: it has no editor session, no
    // presence and no lock, and what changes about it (its name, its privacy, which
    // routes and zones it holds, whether it still exists) is a LIST concern. The
    // backend sends the nil uuid in itinerary_id because a collection has no parent
    // itinerary, so the translation drops it rather than scoping a refetch to a zero id.
    vi.useFakeTimers();
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabListEngine({
      bus,
      ctx: testContext("me"),
      organizationId: "org-1",
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitList(
      {
        action: "created",
        actor_id: "peer-1",
        id: "col-1",
        itinerary_id: "00000000-0000-0000-0000-000000000000",
        kind: "collection",
        occurred_at: new Date("2026-07-09T10:00:00Z"),
        organization_id: "org-1",
        revision: 0,
        type: "collection.changed",
      },
      "1700000000009-0",
    );
    await vi.advanceTimersByTimeAsync(200);

    expect(dispatched).toEqual([
      {
        input: {
          action: "created",
          bustToken: "1700000000009-0",
          id: "col-1",
          itineraryId: null,
          kind: "collection",
        },
        name: "studio.collab.change.apply",
      },
    ]);

    session.dispose();
    vi.useRealTimers();
  });

  test("ignores an ephemeral frame that should never ride the list stream", async () => {
    const { bus, dispatched } = recordingBus();
    const control = controllableTransport();
    const session = new CollabListEngine({
      bus,
      ctx: testContext("me"),
      organizationId: "org-1",
      tools: studioCollabTools,
      transport: control.transport,
    });
    session.start();

    control.emitList({ selection: null, type: "selection", user_id: "peer-1" });
    await Promise.resolve();

    expect(dispatched).toHaveLength(0);

    session.dispose();
  });
});
