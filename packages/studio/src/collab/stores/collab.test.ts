import type { Polygon } from "geojson";
import { expect, test, vi } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import type { ItinerarySegment } from "@mountaya/elements/data";

import {
  COLLAB_PEER_COLORS,
  type CollabResource,
  type CollabSliceActions,
  type CollabSliceState,
  collabInitialState,
  collabLockKindSchema,
  collabPeerColor,
  collabPeerColorIndex,
  collabResourceKey,
  collabResourceKindSchema,
  createCollabSlice,
  peerSegmentDraftsOf,
  selectCollabLockHolder,
  selectCollabLockHolderIds,
  selectCollabPeerDrafts,
  selectCollabPeers,
} from "./collab.js";

/**
 * The collab slice composed on its own, which is how a consumer wanting live presence and
 * nothing else assembles it. Mountaya's studio composes the same creator into a much larger
 * store; that composition is asserted where the store is built.
 */
const createUiStore = () =>
  createStore<CollabSliceActions & CollabSliceState>()((...args) => ({
    ...collabInitialState,
    ...createCollabSlice(...args),
  }));

/** itinerary is the itinerary editor resource most tests scope their frames to. */
const itinerary: CollabResource = { id: "i1", kind: "itineraries" };

/** zone is a second, concurrent zone editor resource: the one that must never be stomped. */
const zone: CollabResource = { id: "z1", kind: "zones" };

/** peer builds a presence record a join/snapshot test seeds a collaborator from. */
const peer = (userId: string, connectedAt = 1_000) => ({ connectedAt, userId });

/** draftSegment builds the minimal live-segment projection a peer-draft test relays. */
const draftSegment = (id: string): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: { coordinates: [], type: "LineString" },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "directions",
  name: id,
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [],
  speed: null,
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  speed_info: [],
  way_type_info: [],
});

/** zonePolygon builds the minimal drawn Polygon a peer's zone draft relays. */
const zonePolygon = (): Polygon => ({
  coordinates: [
    [
      [6, 45],
      [6, 46],
      [7, 46],
      [6, 45],
    ],
  ],
  type: "Polygon",
});

test("the collab state starts empty and a selector reads the shared stable empty defaults", () => {
  const store = createUiStore();

  expect(store.getState().collabByResource).toEqual({});
  // A read against an unseeded resource returns the shared frozen empties, the SAME
  // reference each call, so a subscriber's equality check never churns on a default.
  const peers = selectCollabPeers(itinerary)(store.getState());
  expect(peers).toEqual({});
  expect(selectCollabPeers(itinerary)(store.getState())).toBe(peers);
  expect(selectCollabPeerDrafts(itinerary)(store.getState())).toEqual({});
  expect(selectCollabLockHolder(itinerary, "segment", "seg-a")(store.getState())).toBeUndefined();
});

test("collabPeerJoin tracks a collaborator with a deterministic color and an empty selection", () => {
  const store = createUiStore();

  store.getState().collabPeerJoin(itinerary, peer("user-a", 1_700_000_000_000));

  // A peer is its presence and its selection, and holds no cursor: no surface draws one.
  expect(selectCollabPeers(itinerary)(store.getState())["user-a"]).toEqual({
    color: collabPeerColor("user-a"),
    connectedAt: 1_700_000_000_000,
    selection: null,
    userId: "user-a",
  });
  expect(Object.keys(store.getState()).filter((name) => /cursor/i.test(name))).toEqual([]);
});

test("collabPeerColor is stable per user id and always lands in the palette", () => {
  // The same collaborator must render the same hue on every screen and across
  // reconnects, so the color depends only on the id, never on join order.
  expect(collabPeerColor("user-a")).toBe(collabPeerColor("user-a"));
  expect(collabPeerColor("a-very-long-user-id-1234567890")).toBe(
    collabPeerColor("a-very-long-user-id-1234567890"),
  );

  for (const userId of ["", "user-a", "user-b", "üser", "🧗", "0000"]) {
    expect(COLLAB_PEER_COLORS).toContain(collabPeerColor(userId));
  }
});

test("the peer palette is colors any renderer paints with, and names no design system", () => {
  // `#rrggbb`, which a CSS property, a map paint and a port's own color type all read. A token
  // of a design system (a color NAME a stylesheet expands) paints nothing outside that system.
  expect(COLLAB_PEER_COLORS.length).toBeGreaterThan(1);
  for (const color of COLLAB_PEER_COLORS) {
    expect(color).toMatch(/^#[0-9a-f]{6}$/);
  }
  expect(new Set(COLLAB_PEER_COLORS).size).toBe(COLLAB_PEER_COLORS.length);

  // Pinned entry by entry, in order. A user id hashes to a place, and the place is a color
  // only through this list: a palette reordered or rehued recolors every collaborator between
  // two versions of the SDK open on one document, with every hash still where it was.
  expect(COLLAB_PEER_COLORS).toEqual([
    "#228be6",
    "#be4bdb",
    "#12b886",
    "#fd7e14",
    "#4c6ef5",
    "#e64980",
    "#15aabf",
    "#82c91e",
  ]);
});

test("collabPeerColorIndex is the stable place in the palette a user id hashes to", () => {
  for (const userId of ["", "user-a", "user-b", "üser", "🧗", "0000"]) {
    const index = collabPeerColorIndex(userId);

    expect(Number.isInteger(index)).toBe(true);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(index).toBeLessThan(COLLAB_PEER_COLORS.length);
    expect(collabPeerColorIndex(userId)).toBe(index);
    // The color is the palette's entry at that index: a binding that paints peers with tokens
    // of its own keys them by the index and agrees with every other screen on who is who.
    expect(collabPeerColor(userId)).toBe(COLLAB_PEER_COLORS[index]);
  }

  // Pinned, because the index is what two screens agree on: a hash that moved would recolor
  // every collaborator between two versions of the SDK open on one document.
  expect(collabPeerColorIndex("user-a")).toBe(7);
  expect(collabPeerColorIndex("")).toBe(0);
});

test("a tracked peer carries the color itself", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));

  expect(selectCollabPeers(itinerary)(store.getState())["user-a"]?.color).toMatch(/^#[0-9a-f]{6}$/);
});

test("a duplicate collabPeerJoin refreshes the connect time but keeps the live selection", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a", 1));
  store.getState().collabSetPeerSelection(itinerary, "user-a", { id: "seg-a", kind: "segment" });

  store.getState().collabPeerJoin(itinerary, peer("user-a", 2));

  const tracked = selectCollabPeers(itinerary)(store.getState())["user-a"];
  expect(tracked?.connectedAt).toBe(2);
  // A re-join must not wipe a collaborator already on screen.
  expect(tracked?.selection).toEqual({ id: "seg-a", kind: "segment" });
});

test("collabSetPeerSelection mirrors a peer's focus and null clears it", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));

  store.getState().collabSetPeerSelection(itinerary, "user-a", { id: "wp-a", kind: "waypoint" });
  expect(selectCollabPeers(itinerary)(store.getState())["user-a"]?.selection).toEqual({
    id: "wp-a",
    kind: "waypoint",
  });

  store.getState().collabSetPeerSelection(itinerary, "user-a", null);
  expect(selectCollabPeers(itinerary)(store.getState())["user-a"]?.selection).toBeNull();
});

test("collabSetPeerSelection is a no-op for an untracked peer", () => {
  // Presence precedes a selection frame, so an out-of-order frame has no peer to attach to and
  // must not conjure a partial entry.
  const store = createUiStore();

  store.getState().collabSetPeerSelection(itinerary, "ghost", { id: "seg-a", kind: "segment" });

  expect(selectCollabPeers(itinerary)(store.getState())).toEqual({});
});

test("a selection frame that restates what is held writes nothing", () => {
  // The session relays each peer's frames whatever they say, and most restate the last one: a
  // write would tell every subscriber of the store about a picture that did not change.
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store.getState().collabSetPeerSelection(itinerary, "user-a", { id: "seg-a", kind: "segment" });
  const listener = vi.fn();
  store.subscribe(listener);

  store.getState().collabSetPeerSelection(itinerary, "user-a", { id: "seg-a", kind: "segment" });

  expect(listener).not.toHaveBeenCalled();

  store.getState().collabSetPeerSelection(itinerary, "user-a", { id: "seg-b", kind: "segment" });

  expect(listener).toHaveBeenCalledTimes(1);
});

test("collabPeerLeave drops the peer and their drafts but not another peer's artifacts", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store.getState().collabPeerJoin(itinerary, peer("user-b"));
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-a", "user-a", draftSegment("seg-a"));
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-b", "user-b", draftSegment("seg-b"));
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");

  store.getState().collabPeerLeave(itinerary, "user-a");

  const peers = selectCollabPeers(itinerary)(store.getState());
  const drafts = selectCollabPeerDrafts(itinerary)(store.getState());
  // The departing peer and their selection (carried on the entry) are gone.
  expect(peers["user-a"]).toBeUndefined();
  expect(peers["user-b"]).toBeDefined();
  // Their draft is dropped; the surviving peer's draft stays.
  expect(drafts["segment/seg-a"]).toBeUndefined();
  expect(drafts["segment/seg-b"]?.userId).toBe("user-b");
  // Locks are left to the session's explicit lock.clear frame, not the leave.
  expect(selectCollabLockHolder(itinerary, "segment", "seg-a")(store.getState())).toBe("user-a");
});

test("collabPeerLeave preserves the draft-map reference when the peer holds no drafts", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-b", "user-b", draftSegment("seg-b"));
  const draftsBefore = selectCollabPeerDrafts(itinerary)(store.getState());

  store.getState().collabPeerLeave(itinerary, "user-a");

  // No draft belonged to user-a, so the draft map is untouched by reference: a
  // draft subscriber's equality check does not re-fire.
  expect(selectCollabPeerDrafts(itinerary)(store.getState())).toBe(draftsBefore);
});

test("collabApplyPresenceSnapshot replaces the peer set, dropping the absent and adding the new", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store.getState().collabPeerJoin(itinerary, peer("user-b"));

  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-b", 5), peer("user-c", 6)]);

  const peers = selectCollabPeers(itinerary)(store.getState());
  expect(Object.keys(peers).sort()).toEqual(["user-b", "user-c"]);
  expect(peers["user-a"]).toBeUndefined();
  expect(peers["user-c"]?.connectedAt).toBe(6);
});

test("collabApplyPresenceSnapshot keeps a surviving peer's live selection", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-b"));
  store.getState().collabSetPeerSelection(itinerary, "user-b", { id: "seg-x", kind: "segment" });

  // A reconnect snapshot that still lists user-b must not flicker their focus.
  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-b", 9)]);

  const survivor = selectCollabPeers(itinerary)(store.getState())["user-b"];
  expect(survivor?.connectedAt).toBe(9);
  expect(survivor?.selection).toEqual({ id: "seg-x", kind: "segment" });
});

test("collabApplyPresenceSnapshot sweeps a departed peer's live draft (a ghost cannot outlive them)", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store.getState().collabPeerJoin(itinerary, peer("user-b"));
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-a", "user-a", draftSegment("seg-a"));
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-b", "user-b", draftSegment("seg-b"));

  // A snapshot that drops user-a (an unclean departure the periodic roster prunes)
  // must take their live draft with them; user-b survives, so their draft stays.
  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-b", 5)]);

  const drafts = selectCollabPeerDrafts(itinerary)(store.getState());
  expect(drafts["segment/seg-a"]).toBeUndefined();
  expect(drafts["segment/seg-b"]?.userId).toBe("user-b");
});

test("collabApplyPresenceSnapshot preserves the draft-map reference when no surviving peer's draft is dropped", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-b"));
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-b", "user-b", draftSegment("seg-b"));
  const draftsBefore = selectCollabPeerDrafts(itinerary)(store.getState());

  // The snapshot still lists user-b, so no draft is swept and the map reference holds
  // steady: a periodic snapshot that prunes nobody does not churn draft subscribers.
  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-b", 9)]);

  expect(selectCollabPeerDrafts(itinerary)(store.getState())).toBe(draftsBefore);
});

test("collabSetLock and collabClearLock key the lock by kind and id", () => {
  const store = createUiStore();

  store.getState().collabSetLock(itinerary, "zone", "zone-1", "user-a");
  store.getState().collabSetLock(itinerary, "waypoint", "wp-1", "user-b");
  expect(selectCollabLockHolder(itinerary, "zone", "zone-1")(store.getState())).toBe("user-a");
  expect(selectCollabLockHolder(itinerary, "waypoint", "wp-1")(store.getState())).toBe("user-b");

  store.getState().collabClearLock(itinerary, "zone", "zone-1");
  expect(selectCollabLockHolder(itinerary, "zone", "zone-1")(store.getState())).toBeUndefined();
  expect(selectCollabLockHolder(itinerary, "waypoint", "wp-1")(store.getState())).toBe("user-b");
});

test("collabClearLock preserves the lock-map reference when nothing is held on that key", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");
  const key = collabResourceKey(itinerary);
  const locksBefore = store.getState().collabByResource[key]?.locks;

  store.getState().collabClearLock(itinerary, "segment", "seg-z");

  expect(store.getState().collabByResource[key]?.locks).toBe(locksBefore);
});

test("collabApplyLockSnapshot replaces the lock map wholesale, clearing a lock absent from it", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "seg-stale", "user-a");
  store.getState().collabSetLock(itinerary, "zone", "zone-1", "user-b");

  store.getState().collabApplyLockSnapshot(itinerary, [
    { id: "zone-1", kind: "zone", userId: "user-b" },
    { id: "wp-2", kind: "waypoint", userId: "user-c" },
  ]);

  // The map is the snapshot verbatim: the stale lock is gone (the badge self-heals),
  // the re-affirmed one kept, the new one added.
  expect(
    selectCollabLockHolder(itinerary, "segment", "seg-stale")(store.getState()),
  ).toBeUndefined();
  expect(selectCollabLockHolder(itinerary, "zone", "zone-1")(store.getState())).toBe("user-b");
  expect(selectCollabLockHolder(itinerary, "waypoint", "wp-2")(store.getState())).toBe("user-c");
});

test("an empty collabApplyLockSnapshot clears every lock", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "seg-1", "user-a");

  store.getState().collabApplyLockSnapshot(itinerary, []);

  expect(store.getState().collabByResource[collabResourceKey(itinerary)]?.locks).toEqual({});
});

test("collabSetPeerDraft stores a SEGMENT-kind draft keyed by kind and id", () => {
  const store = createUiStore();

  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-a", "user-a", draftSegment("seg-a"));
  const stored = selectCollabPeerDrafts(itinerary)(store.getState())["segment/seg-a"];
  expect(stored).toEqual({ kind: "segment", segment: draftSegment("seg-a"), userId: "user-a" });

  store.getState().collabClearPeerDraft(itinerary, "segment", "seg-a");
  expect(selectCollabPeerDrafts(itinerary)(store.getState())["segment/seg-a"]).toBeUndefined();
});

test("collabSetPeerZoneDraft stores a ZONE-kind draft keyed by zone id", () => {
  const store = createUiStore();

  store.getState().collabSetPeerZoneDraft(zone, "zone-a", "user-a", zonePolygon());
  const stored = selectCollabPeerDrafts(zone)(store.getState())["zone/zone-a"];
  expect(stored).toEqual({ kind: "zone", userId: "user-a", zone: zonePolygon() });

  store.getState().collabClearPeerDraft(zone, "zone", "zone-a");
  expect(selectCollabPeerDrafts(zone)(store.getState())["zone/zone-a"]).toBeUndefined();
});

test("a peer leave sweeps that peer's segment AND zone drafts together", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(zone, peer("user-a"));
  store.getState().collabPeerJoin(zone, peer("user-b"));
  store.getState().collabSetPeerDraft(zone, "segment", "seg-a", "user-a", draftSegment("seg-a"));
  store.getState().collabSetPeerZoneDraft(zone, "zone-a", "user-a", zonePolygon());
  store.getState().collabSetPeerZoneDraft(zone, "zone-b", "user-b", zonePolygon());

  store.getState().collabPeerLeave(zone, "user-a");

  // Both of the departing peer's drafts go, regardless of family; the surviving
  // peer's zone draft stays.
  const drafts = selectCollabPeerDrafts(zone)(store.getState());
  expect(drafts["segment/seg-a"]).toBeUndefined();
  expect(drafts["zone/zone-a"]).toBeUndefined();
  expect(drafts["zone/zone-b"]?.userId).toBe("user-b");
});

test("a presence snapshot sweeps a departed peer's zone draft (a ghost cannot outlive them)", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(zone, peer("user-a"));
  store.getState().collabPeerJoin(zone, peer("user-b"));
  store.getState().collabSetPeerZoneDraft(zone, "zone-a", "user-a", zonePolygon());
  store.getState().collabSetPeerZoneDraft(zone, "zone-b", "user-b", zonePolygon());

  // A snapshot that drops user-a must take their live zone draft with them; user-b
  // survives, so their draft stays.
  store.getState().collabApplyPresenceSnapshot(zone, [peer("user-b", 5)]);

  const drafts = selectCollabPeerDrafts(zone)(store.getState());
  expect(drafts["zone/zone-a"]).toBeUndefined();
  expect(drafts["zone/zone-b"]?.userId).toBe("user-b");
});

test("peerSegmentDraftsOf projects only the segment drafts, skipping zone drafts", () => {
  const store = createUiStore();
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-a", "user-a", draftSegment("seg-a"));
  store.getState().collabSetPeerZoneDraft(itinerary, "zone-a", "user-b", zonePolygon());

  const segments = peerSegmentDraftsOf(selectCollabPeerDrafts(itinerary)(store.getState()));
  expect(segments.map((segment) => segment.id)).toEqual(["seg-a"]);
});

test("collabReset drops the named resource's whole picture: peer, lock, and draft", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-a", "user-a", draftSegment("seg-a"));

  store.getState().collabReset(itinerary);

  expect(store.getState().collabByResource[collabResourceKey(itinerary)]).toBeUndefined();
  expect(selectCollabPeers(itinerary)(store.getState())).toEqual({});
  expect(selectCollabPeerDrafts(itinerary)(store.getState())).toEqual({});
  expect(selectCollabLockHolder(itinerary, "segment", "seg-a")(store.getState())).toBeUndefined();
});

test("a presence snapshot on one resource never touches a concurrent resource's roster", () => {
  const store = createUiStore();
  // Seed the itinerary session with its own peer.
  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("itin-peer", 1)]);

  // The zone session's snapshot must land in the zone slice only: one session's periodic
  // snapshot must never wholesale-replace the other's roster.
  store.getState().collabApplyPresenceSnapshot(zone, [peer("zone-peer", 2)]);

  expect(Object.keys(selectCollabPeers(itinerary)(store.getState()))).toEqual(["itin-peer"]);
  expect(Object.keys(selectCollabPeers(zone)(store.getState()))).toEqual(["zone-peer"]);
});

test("locks and drafts are scoped per resource: the same entity key never collides across resources", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "itin-user");
  store.getState().collabSetLock(zone, "segment", "seg-a", "zone-user");
  store
    .getState()
    .collabSetPeerDraft(itinerary, "segment", "seg-a", "itin-user", draftSegment("seg-a"));
  store.getState().collabSetPeerZoneDraft(zone, "z-ent", "zone-user", zonePolygon());

  // The same `segment/seg-a` key holds independent holders in the two resources.
  expect(selectCollabLockHolder(itinerary, "segment", "seg-a")(store.getState())).toBe("itin-user");
  expect(selectCollabLockHolder(zone, "segment", "seg-a")(store.getState())).toBe("zone-user");
  // The itinerary's draft map carries only its own draft; the zone's carries only its.
  expect(selectCollabPeerDrafts(itinerary)(store.getState())["segment/seg-a"]?.userId).toBe(
    "itin-user",
  );
  expect(selectCollabPeerDrafts(zone)(store.getState())["zone/z-ent"]?.userId).toBe("zone-user");
  expect(selectCollabPeerDrafts(zone)(store.getState())["segment/seg-a"]).toBeUndefined();
});

test("collabReset drops only the named resource's picture, leaving a concurrent resource intact", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("itin-peer"));
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "itin-peer");
  store.getState().collabPeerJoin(zone, peer("zone-peer"));
  store.getState().collabSetLock(zone, "zone", "z-ent", "zone-peer");

  store.getState().collabReset(itinerary);

  // The itinerary picture is gone entirely and the zone picture is untouched: the
  // teardown reset is scoped, never a blanket wipe that stomps a concurrent session.
  expect(store.getState().collabByResource[collabResourceKey(itinerary)]).toBeUndefined();
  expect(Object.keys(selectCollabPeers(zone)(store.getState()))).toEqual(["zone-peer"]);
  expect(selectCollabLockHolder(zone, "zone", "z-ent")(store.getState())).toBe("zone-peer");
});

test("collabReset on a resource with no picture is a no-op that preserves the map reference", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(zone, peer("zone-peer"));
  const before = store.getState().collabByResource;

  store.getState().collabReset(itinerary); // itinerary was never seeded

  expect(store.getState().collabByResource).toBe(before);
});

test("the resource-kind enum is exactly the two collections a collab stream addresses", () => {
  // The value IS the wire path segment the transport splices into `/v1/{kind}/{id}/events`,
  // so this enum and the stream's resource kind have to agree. `collabWireTwins.test.ts`
  // holds the type to the client's; this pins the option set against the literal.
  expect([...collabResourceKindSchema.options].sort()).toEqual(["itineraries", "zones"]);
});

test("the lock kinds are the contract's entity kinds, in the contract's spelling", () => {
  // The record behind the schema is tied to `CollabEntityKind` at its declaration, so a kind the
  // contract adds or drops fails `tsc` there. This pins what a relayed frame is parsed against.
  expect([...collabLockKindSchema.options].sort()).toEqual([
    "segment",
    "segment-group",
    "waypoint",
    "zone",
  ]);
});

test("selectCollabLockHolderIds answers every holder of one kind in one read", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");
  store.getState().collabSetLock(itinerary, "segment", "seg-b", "user-b");
  store.getState().collabSetLock(itinerary, "segment-group", "seg-a", "user-c");
  store.getState().collabSetLock(itinerary, "waypoint", "wp-a", "user-a");
  store.getState().collabSetLock(zone, "zone", "z1", "user-d");

  // One map per kind, keyed by the entity's id: a segment and a segment group that share an id
  // are two entities, and a lock in another resource is no lock here.
  expect([...selectCollabLockHolderIds(itinerary, "segment")(store.getState())]).toEqual([
    ["seg-a", "user-a"],
    ["seg-b", "user-b"],
  ]);
  expect([...selectCollabLockHolderIds(itinerary, "segment-group")(store.getState())]).toEqual([
    ["seg-a", "user-c"],
  ]);
  expect([...selectCollabLockHolderIds(itinerary, "waypoint")(store.getState())]).toEqual([
    ["wp-a", "user-a"],
  ]);
  expect(selectCollabLockHolderIds(itinerary, "zone")(store.getState()).size).toBe(0);
  expect([...selectCollabLockHolderIds(zone, "zone")(store.getState())]).toEqual([
    ["z1", "user-d"],
  ]);
});

test("selectCollabLockHolderIds agrees with selectCollabLockHolder for an id that holds a slash", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "a/b", "user-a");

  expect(selectCollabLockHolderIds(itinerary, "segment")(store.getState()).get("a/b")).toBe(
    selectCollabLockHolder(itinerary, "segment", "a/b")(store.getState()),
  );
});

test("selectCollabLockHolderIds answers one reference while the resource's locks stand", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");
  const held = selectCollabLockHolderIds(itinerary, "segment")(store.getState());

  // Two selectors built apart read one state as one reference, so a subscription that builds
  // its selector on each render settles.
  expect(selectCollabLockHolderIds(itinerary, "segment")(store.getState())).toBe(held);

  // A write that is no lock of this resource leaves the answer as it is.
  store.getState().collabPeerJoin(itinerary, peer("user-a"));
  store.getState().collabSetLock(zone, "zone", "z1", "user-d");
  expect(selectCollabLockHolderIds(itinerary, "segment")(store.getState())).toBe(held);

  // A lock of this resource is a new answer.
  store.getState().collabSetLock(itinerary, "segment", "seg-b", "user-b");
  const next = selectCollabLockHolderIds(itinerary, "segment")(store.getState());
  expect(next).not.toBe(held);
  expect(next.get("seg-b")).toBe("user-b");
});

test("selectCollabLockHolderIds answers one empty map for every resource and kind that holds no lock", () => {
  const store = createUiStore();
  const empty = selectCollabLockHolderIds(itinerary, "segment")(store.getState());
  store.getState().collabSetLock(itinerary, "waypoint", "wp-a", "user-a");

  expect(empty.size).toBe(0);
  expect(selectCollabLockHolderIds(itinerary, "segment")(store.getState())).toBe(empty);
  expect(selectCollabLockHolderIds(zone, "zone")(store.getState())).toBe(empty);
});

test("a lock snapshot equal to the locks held leaves every reference as it is", () => {
  const store = createUiStore();
  const locks = [
    { id: "seg-a", kind: "segment", userId: "user-a" },
    { id: "wp-a", kind: "waypoint", userId: "user-b" },
  ] as const;
  store.getState().collabApplyLockSnapshot(itinerary, locks);
  const before = store.getState().collabByResource;
  const held = selectCollabLockHolderIds(itinerary, "segment")(store.getState());

  // The session re-sends the snapshot periodically, in whatever order it holds the locks.
  store.getState().collabApplyLockSnapshot(itinerary, [...locks].reverse());

  expect(store.getState().collabByResource).toBe(before);
  expect(selectCollabLockHolderIds(itinerary, "segment")(store.getState())).toBe(held);
});

test("an empty lock snapshot for a resource with no picture creates none", () => {
  const store = createUiStore();
  const before = store.getState().collabByResource;

  store.getState().collabApplyLockSnapshot(itinerary, []);

  expect(store.getState().collabByResource).toBe(before);
});

test("a presence snapshot equal to the roster held leaves every reference as it is", () => {
  const store = createUiStore();
  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-a", 1), peer("user-b", 2)]);
  store.getState().collabSetPeerSelection(itinerary, "user-a", { id: "seg-a", kind: "segment" });
  const before = store.getState().collabByResource;
  const peers = selectCollabPeers(itinerary)(store.getState());

  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-b", 2), peer("user-a", 1)]);

  expect(store.getState().collabByResource).toBe(before);
  expect(selectCollabPeers(itinerary)(store.getState())).toBe(peers);
});

test("a presence snapshot that moves one peer keeps every other peer's object", () => {
  const store = createUiStore();
  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-a", 1), peer("user-b", 2)]);
  const before = selectCollabPeers(itinerary)(store.getState());

  store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-a", 1), peer("user-b", 9)]);

  const after = selectCollabPeers(itinerary)(store.getState());
  expect(after).not.toBe(before);
  expect(after["user-a"]).toBe(before["user-a"]);
  expect(after["user-b"]?.connectedAt).toBe(9);
});

test("a join that repeats the peer held, and a lock that repeats its holder, change nothing", () => {
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a", 1));
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");
  const before = store.getState().collabByResource;

  store.getState().collabPeerJoin(itinerary, peer("user-a", 1));
  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");

  expect(store.getState().collabByResource).toBe(before);
});

/**
 * restatedFrames lists each frame that restates what the store holds, after the same seed: two
 * peers, one lock and one live draft in the itinerary's picture, and no picture for the zone.
 */
const restatedFrames: readonly (readonly [
  frame: string,
  apply: (actions: CollabSliceActions) => void,
])[] = [
  [
    "a lock snapshot equal to the locks held",
    (actions) =>
      actions.collabApplyLockSnapshot(itinerary, [
        { id: "seg-a", kind: "segment", userId: "user-a" },
      ]),
  ],
  [
    "an empty lock snapshot for a resource with no picture",
    (actions) => actions.collabApplyLockSnapshot(zone, []),
  ],
  [
    "a presence snapshot equal to the roster held",
    (actions) =>
      actions.collabApplyPresenceSnapshot(itinerary, [peer("user-b", 2), peer("user-a", 1)]),
  ],
  [
    "a join that repeats the peer held",
    (actions) => actions.collabPeerJoin(itinerary, peer("user-a", 1)),
  ],
  [
    "a lock that repeats its holder",
    (actions) => actions.collabSetLock(itinerary, "segment", "seg-a", "user-a"),
  ],
  [
    "a release of a lock nobody holds",
    (actions) => actions.collabClearLock(itinerary, "waypoint", "wp-none"),
  ],
  [
    "the end of a draft nobody is drawing",
    (actions) => actions.collabClearPeerDraft(itinerary, "segment", "seg-none"),
  ],
  [
    "a leave of a peer nobody announced",
    (actions) => actions.collabPeerLeave(itinerary, "user-none"),
  ],
  [
    "a selection of a peer nobody announced",
    (actions) =>
      actions.collabSetPeerSelection(itinerary, "user-none", { id: "seg-a", kind: "segment" }),
  ],
  ["a reset of a resource with no picture", (actions) => actions.collabReset(zone)],
];

test.each(restatedFrames)(
  "%s replaces no state and tells no subscriber of the store",
  (_frame, apply) => {
    const store = createUiStore();
    store.getState().collabApplyPresenceSnapshot(itinerary, [peer("user-a", 1), peer("user-b", 2)]);
    store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");
    store
      .getState()
      .collabSetPeerDraft(itinerary, "segment", "seg-a", "user-a", draftSegment("seg-a"));
    const before = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);

    apply(store.getState());

    // The session re-sends both snapshots on a timer. A store that replaced its state for
    // each one would run every subscribed selector of the studio at that rate, for nothing.
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState()).toBe(before);
  },
);

test("a frame that moves the picture tells the store's subscribers once", () => {
  // The control for the cases above: the listener they hold silent is one the store calls.
  const store = createUiStore();
  store.getState().collabPeerJoin(itinerary, peer("user-a", 1));
  const listener = vi.fn();
  store.subscribe(listener);

  store.getState().collabSetLock(itinerary, "segment", "seg-a", "user-a");

  expect(listener).toHaveBeenCalledTimes(1);
});

test.each(["constructor", "toString", "hasOwnProperty", "__proto__"])(
  "a selection for the untracked user id %s adds no peer",
  (userId) => {
    const store = createUiStore();
    const before = store.getState().collabByResource;

    store.getState().collabSetPeerSelection(itinerary, userId, { id: "seg-a", kind: "segment" });
    store.getState().collabPeerLeave(itinerary, userId);

    expect(store.getState().collabByResource).toBe(before);
  },
);

test.each(["constructor", "__proto__"])(
  "a peer whose user id is %s is tracked like any other, by a join and by a snapshot",
  (userId) => {
    const store = createUiStore();

    store.getState().collabPeerJoin(itinerary, peer(userId, 5));
    const joined = selectCollabPeers(itinerary)(store.getState());
    expect(Object.keys(joined)).toEqual([userId]);
    expect(Object.getPrototypeOf(joined)).toBe(Object.prototype);

    store.getState().collabApplyPresenceSnapshot(zone, [peer(userId, 7), peer("user-b", 8)]);
    const listed = selectCollabPeers(zone)(store.getState());
    expect(Object.keys(listed).sort()).toEqual([userId, "user-b"].sort());
    expect(Object.getPrototypeOf(listed)).toBe(Object.prototype);
    expect(Object.entries(listed).find(([key]) => key === userId)?.[1]).toEqual({
      color: collabPeerColor(userId),
      connectedAt: 7,
      selection: null,
      userId,
    });

    store.getState().collabSetPeerSelection(zone, userId, { id: "seg-a", kind: "segment" });
    const moved = selectCollabPeers(zone)(store.getState());
    expect(Object.entries(moved).find(([key]) => key === userId)?.[1]?.selection).toEqual({
      id: "seg-a",
      kind: "segment",
    });

    store.getState().collabPeerLeave(zone, userId);
    expect(Object.keys(selectCollabPeers(zone)(store.getState()))).toEqual(["user-b"]);
  },
);
