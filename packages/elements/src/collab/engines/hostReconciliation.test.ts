import { afterEach, expect, test, vi } from "vite-plus/test";

import type {
  CollabEvent,
  CollabSignal,
  CollabSignalResult,
  CollabStreamHandlers,
  CollabTransport,
} from "@mountaya/client/events";

import { eventually } from "../../../test/eventually.js";
import type { CollabContext, CollabDispatch, CollabTools } from "../rules/dispatch.js";
import { createCollabScriptedTransport } from "../rules/scriptedTransport.js";
import { CollabEngine, CollabListEngine } from "./session.js";

afterEach(() => {
  vi.useRealTimers();
});

/**
 * A consumer reconciling a collaboration stream into a store of their OWN, with no studio anywhere.
 *
 * This is the claim a `studio.collab.*` literal anywhere in the session would make false. The
 * session's job is reading a websocket (subscribe, coalesce bursts, relay each frame to whoever
 * owns the local state), and none of that is about a product. A session that dispatched one
 * product's tool names would leave a host who satisfied every declared seam watching it call
 * verbs they had never registered, with nothing failing anywhere: the edit
 * arrived for every screen except theirs.
 *
 * The vocabulary is {@link CollabTools}. What is asserted below is the whole consumer story in
 * one file (a dispatch table of the host's own names, a context answering who the local user is,
 * an offline transport, and frames arriving), with `@mountaya/studio` imported nowhere. The
 * studio's own wiring is `packages/studio/src/collabSession.test.ts`, which drives the same
 * session through `studioCollabTools`; the two together are what make the seam real rather than
 * decorative.
 *
 * `@mountaya/elements/collab` is renderer-free and the transport takes no network, so this whole
 * story runs with no canvas, no server and no framework.
 */

/** A host's own vocabulary. Nothing here resembles a Mountaya tool name, which is the point. */
const acmeTools: CollabTools = {
  changeApply: "acme/record-changed",
  listApply: "acme/listing-changed",
  lockClear: "acme/lock-released",
  lockSet: "acme/lock-taken",
  lockSnapshot: "acme/locks-arrived",
  peerDraftClear: "acme/sketch-ended",
  peerDraftSet: "acme/sketch-advanced",
  peerSelectionSet: "acme/selection-changed",
  presenceClear: "acme/member-left",
  presenceSet: "acme/member-joined",
  presenceSnapshot: "acme/roster-arrived",
};

/** The host's store, standing in for whatever a consumer actually keeps state in. */
const acmeStore = () => {
  const applied: { input: unknown; name: string }[] = [];

  const bus: CollabDispatch<CollabContext> = {
    dispatchUnsafe: (_context, name, input) => {
      applied.push({ input, name });

      return undefined;
    },
  };

  return { applied, bus };
};

const contextFor = (userId: string): CollabContext => ({
  viewer: { getUserId: () => userId },
});

test("a host reconciles a peer's presence through names of their own choosing", async () => {
  const { applied, bus } = acmeStore();
  const transport = createCollabScriptedTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: { id: "doc-1", kind: "itineraries" },
    tools: acmeTools,
    transport,
  });
  session.start();
  // The session subscribes on a turn of its own, and the transport records it.
  await eventually(() => expect(transport.editorSubscribes).toHaveLength(1));

  transport.pushEditor({ id: "doc-1", kind: "itineraries" }, [
    {
      event: {
        members: [
          { connected_at: new Date("2026-01-01T00:00:00Z"), user_id: "peer-1" },
          { connected_at: new Date("2026-01-01T00:00:05Z"), user_id: "me" },
        ],
        type: "presence.snapshot",
      },
    },
  ]);
  await eventually(() =>
    expect(applied.some(({ name }) => name === acmeTools.presenceSnapshot)).toBe(true),
  );

  const roster = applied.find(({ name }) => name === acmeTools.presenceSnapshot);

  // The host's own verb, carrying the host's own payload shape. No `studio.` anything.
  expect(roster).toBeDefined();
  expect(applied.every(({ name }) => name.startsWith("acme/"))).toBe(true);

  // And the session still does the one thing only it can: filter the local user out of the roster,
  // so a member does not see themselves arrive.
  const peers = (roster?.input as { peers: { userId: string }[] } | undefined)?.peers ?? [];

  expect(peers.map(({ userId }) => userId)).toEqual(["peer-1"]);

  session.dispose();
});

/** The resource every session below follows. */
const doc = { id: "doc-1", kind: "itineraries" } as const;

/**
 * handTransport hands a test the handlers of the streams a session opens, so a frame arrives at
 * the line that says so, and answers each signal the way `respond` says.
 */
const handTransport = (
  respond: (signal: CollabSignal) => CollabSignalResult | Promise<CollabSignalResult> = () => ({
    ok: true,
  }),
) => {
  let editor: CollabStreamHandlers | null = null;
  let list: CollabStreamHandlers | null = null;
  const signals: CollabSignal[] = [];
  const transport: CollabTransport = {
    sendSignal: async (_resource, signal) => {
      signals.push(signal);

      return respond(signal);
    },
    subscribeEditor: (_resource, handlers) => {
      editor = handlers;

      return () => {};
    },
    subscribeList: (_organizationId, handlers) => {
      list = handlers;

      return () => {};
    },
  };

  return {
    emitEditor: (event: CollabEvent, id?: string) => editor?.onFrame({ event, id }),
    emitList: (event: CollabEvent, id?: string) => list?.onFrame({ event, id }),
    signals,
    transport,
  };
};

/** A durable change of one kind, by `peer-1`, in the document the sessions follow. */
const changed = (kind: "itinerary" | "segment", id: string): CollabEvent =>
  kind === "itinerary"
    ? {
        action: "updated",
        actor_id: "peer-1",
        id,
        itinerary_id: id,
        kind,
        occurred_at: new Date("2026-01-01T00:00:10Z"),
        organization_id: "org-1",
        revision: 3,
        type: "itinerary.changed",
      }
    : {
        action: "updated",
        actor_id: "peer-1",
        id,
        itinerary_id: "doc-1",
        kind,
        occurred_at: new Date("2026-01-01T00:00:10Z"),
        organization_id: "org-1",
        revision: 3,
        type: "segment.changed",
      };

/**
 * One frame of every kind that carries a member's transient state, as `userId` sent it, each with
 * the entry of {@link CollabTools} it is applied through.
 */
const transientFrames = (userId: string): { event: CollabEvent; tool: keyof CollabTools }[] => [
  {
    event: {
      connected_at: new Date("2026-01-01T00:00:00Z"),
      type: "presence.join",
      user_id: userId,
    },
    tool: "presenceSet",
  },
  { event: { type: "presence.leave", user_id: userId }, tool: "presenceClear" },
  {
    event: { selection: { id: "seg-1", kind: "segment" }, type: "selection", user_id: userId },
    tool: "peerSelectionSet",
  },
  {
    event: { entity: { id: "seg-1", kind: "segment" }, type: "lock.acquired", user_id: userId },
    tool: "lockSet",
  },
  {
    event: { entity: { id: "seg-1", kind: "segment" }, type: "lock.released", user_id: userId },
    tool: "lockClear",
  },
  {
    event: {
      draft: { pts: 2 },
      entity: { id: "seg-1", kind: "segment" },
      type: "draft.update",
      user_id: userId,
    },
    tool: "peerDraftSet",
  },
  {
    event: { entity: { id: "seg-1", kind: "segment" }, type: "draft.clear", user_id: userId },
    tool: "peerDraftClear",
  },
];

test("a peer's cursor frame reaches the host under no name", () => {
  // The wire carries a peer's cursor, and the table names no tool for it: no surface draws a
  // peer's cursor until a cursor feature is designed.
  const { applied, bus } = acmeStore();
  const hand = handTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });
  session.start();

  hand.emitEditor({ position: { lat: 45.9, lng: 6.9 }, type: "cursor", user_id: "peer-1" });

  expect(applied).toEqual([]);

  session.dispose();
});

test("a frame of every kind reaches the host under the name its table gives that kind", () => {
  // The table is exhaustive and required because a missing name is a silent drop: the session
  // relays whatever string the table holds. Each entry is reached here by the frame it stands
  // for, so an arm of the router that dispatched nothing, or under a neighbour's name, shows.
  vi.useFakeTimers();
  const { applied, bus } = acmeStore();
  const hand = handTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });
  const listing = new CollabListEngine({
    bus,
    ctx: contextFor("me"),
    organizationId: "org-1",
    tools: acmeTools,
    transport: hand.transport,
  });
  session.start();
  listing.start();

  hand.emitEditor({ members: [], type: "presence.snapshot" });
  hand.emitEditor({ locks: [], type: "lock.snapshot" });
  const frames = transientFrames("peer-1");
  for (const { event } of frames) {
    hand.emitEditor(event);
  }

  expect(applied.map(({ name }) => name)).toEqual([
    acmeTools.presenceSnapshot,
    acmeTools.lockSnapshot,
    ...frames.map(({ tool }) => acmeTools[tool]),
  ]);

  // The durable kinds leave once their coalescing window ends: a change from the editor stream,
  // and an itinerary change on the list stream, which invalidates the whole listing.
  applied.length = 0;
  hand.emitEditor(changed("segment", "seg-1"));
  hand.emitList(changed("itinerary", "doc-2"));
  vi.advanceTimersByTime(200);

  expect(applied.map(({ name }) => name).sort()).toEqual(
    [acmeTools.changeApply, acmeTools.listApply].sort(),
  );

  session.dispose();
  listing.dispose();
});

test("the local user's own echo of every transient frame is dropped", () => {
  // The local surface already holds the local user's own state, so an echo applied back would
  // fight it: a highlight on the local selection, a lock badge on the entity being edited.
  const { applied, bus } = acmeStore();
  const hand = handTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });
  session.start();

  for (const { event } of transientFrames("me")) {
    hand.emitEditor(event);
  }

  expect(applied).toEqual([]);

  session.dispose();
});

test("a lock snapshot replaces the host's locks with every peer's, the local user's left out", () => {
  const { applied, bus } = acmeStore();
  const hand = handTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });
  session.start();

  hand.emitEditor({
    locks: [
      { entity: { id: "seg-1", kind: "segment" }, user_id: "peer-1" },
      { entity: { id: "seg-2", kind: "segment" }, user_id: "me" },
    ],
    type: "lock.snapshot",
  });

  expect(applied).toEqual([
    {
      input: { locks: [{ id: "seg-1", kind: "segment", userId: "peer-1" }], resource: doc },
      name: acmeTools.lockSnapshot,
    },
  ]);

  session.dispose();
});

test("a durable change is applied whoever made it, the local user included", () => {
  // A second tab of the same member has to reconcile too, so a change is never filtered by actor.
  vi.useFakeTimers();
  const { applied, bus } = acmeStore();
  const hand = handTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("peer-1"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });
  session.start();

  hand.emitEditor(changed("segment", "seg-1"), "7-0");
  vi.advanceTimersByTime(200);

  expect(applied).toEqual([
    {
      input: {
        action: "updated",
        bustToken: "7-0",
        id: "seg-1",
        itineraryId: "doc-1",
        kind: "segment",
      },
      name: acmeTools.changeApply,
    },
  ]);

  session.dispose();
});

test("a list session invalidates the listing once per burst and applies every other change", () => {
  vi.useFakeTimers();
  const { applied, bus } = acmeStore();
  const hand = handTransport();
  const listing = new CollabListEngine({
    bus,
    ctx: contextFor("me"),
    organizationId: "org-1",
    tools: acmeTools,
    transport: hand.transport,
  });
  listing.start();

  hand.emitList(changed("itinerary", "doc-2"));
  hand.emitList(changed("itinerary", "doc-3"));
  hand.emitList(changed("segment", "seg-9"), "9-0");
  // A list stream carries no member's transient state, so a frame of one is ignored.
  hand.emitList({ position: { lat: 1, lng: 1 }, type: "cursor", user_id: "peer-1" });
  vi.advanceTimersByTime(200);

  expect(applied).toEqual([
    { input: {}, name: acmeTools.listApply },
    {
      input: {
        action: "updated",
        bustToken: "9-0",
        id: "seg-9",
        itineraryId: "doc-1",
        kind: "segment",
      },
      name: acmeTools.changeApply,
    },
  ]);

  listing.dispose();
});

test("acquireLock answers the holder a contention names, and rejects on any other failure", async () => {
  const entity = { id: "seg-1", kind: "segment" } as const;
  const { bus } = acmeStore();
  const answers: Array<CollabSignalResult | Error> = [
    { ok: true },
    { holderId: "peer-1", ok: false },
    { ok: false },
    new Error("collab signal: 503"),
  ];
  const hand = handTransport(() => {
    const answer = answers.shift();
    if (answer === undefined || answer instanceof Error) {
      throw answer ?? new Error("no answer scripted");
    }

    return answer;
  });
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });

  await expect(session.acquireLock(entity)).resolves.toEqual({ acquired: true });
  await expect(session.acquireLock(entity)).resolves.toEqual({
    acquired: false,
    holderId: "peer-1",
  });
  await expect(session.acquireLock(entity)).resolves.toEqual({ acquired: false });
  // A failure that is no contention names itself: reported as "not acquired", a lone editor
  // would be told somebody else is editing.
  await expect(session.acquireLock(entity)).rejects.toThrow("collab signal: 503");
  expect(hand.signals).toEqual(Array.from({ length: 4 }, () => ({ entity, type: "lock.acquire" })));

  session.dispose();
});

test("releaseLock sends the release and surfaces a transport failure", async () => {
  const entity = { id: "seg-1", kind: "segment" } as const;
  const { bus } = acmeStore();
  let fail = false;
  const hand = handTransport(() => {
    if (fail) {
      throw new Error("collab signal: 503");
    }

    return { ok: true };
  });
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });

  await expect(session.releaseLock(entity)).resolves.toBeUndefined();
  expect(hand.signals).toEqual([{ entity, type: "lock.release" }]);

  fail = true;
  await expect(session.releaseLock(entity)).rejects.toThrow("collab signal: 503");

  session.dispose();
});

test("a burst of selections sends its last value, once its window ends", async () => {
  vi.useFakeTimers();
  const { bus } = acmeStore();
  const hand = handTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: doc,
    tools: acmeTools,
    transport: hand.transport,
  });

  session.sendSelection({ id: "seg-1", kind: "segment" });
  session.sendSelection(null);
  expect(hand.signals).toEqual([]);

  await vi.advanceTimersByTimeAsync(149);
  expect(hand.signals).toEqual([]);

  await vi.advanceTimersByTimeAsync(1);
  expect(hand.signals).toEqual([{ selection: null, type: "selection" }]);

  session.dispose();
});

test("a durable change reaches the host coalesced, under the host's own verb", async () => {
  const { applied, bus } = acmeStore();
  const transport = createCollabScriptedTransport();
  const session = new CollabEngine({
    bus,
    ctx: contextFor("me"),
    resource: { id: "doc-1", kind: "itineraries" },
    tools: acmeTools,
    transport,
  });
  session.start();
  // The session subscribes on a turn of its own, and the transport records it.
  await eventually(() => expect(transport.editorSubscribes).toHaveLength(1));

  // A burst on one entity, which is what a dragging peer produces. The session coalesces it so the
  // host's store is written once rather than per frame: the part a consumer would otherwise have to
  // reinvent, and the reason the session is worth reaching for at all.
  const changed = {
    action: "updated" as const,
    actor_id: "peer-1",
    id: "seg-1",
    itinerary_id: "doc-1",
    kind: "segment" as const,
    occurred_at: new Date("2026-01-01T00:00:10Z"),
    organization_id: "org-1",
    revision: 3,
    type: "segment.changed" as const,
  };
  transport.pushEditor({ id: "doc-1", kind: "itineraries" }, [
    { event: changed },
    { event: changed },
    { event: changed },
  ]);

  await eventually(() => {
    expect(applied.filter(({ name }) => name === acmeTools.changeApply).length).toBe(1);
  });

  session.dispose();
});
