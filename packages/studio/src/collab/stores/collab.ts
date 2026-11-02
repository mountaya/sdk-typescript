import type { Polygon } from "geojson";
import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import type { CollabEntityKind } from "@mountaya/client";
import type { ItinerarySegment } from "@mountaya/elements/data";

import type { ItinerarySelection } from "../../itinerary/stores/itinerary.js";

/**
 * COLLAB_PEER_COLORS is the fixed palette a collaborator is assigned a color from, in the order
 * {@link collabPeerColorIndex} addresses it.
 *
 * Each entry is a `#rrggbb` value, which every renderer reads as it is: a CSS property, a map
 * paint, a port's own color type. The palette names no design system, so a host with another
 * one, or with none, paints a peer without a stylesheet to expand a token. Distinct hues of
 * high contrast, so a small session rarely collides. The assignment is deterministic per user
 * id (see {@link collabPeerColor}), so the same collaborator keeps the same color across
 * reconnects and on every viewer's screen.
 */
export const COLLAB_PEER_COLORS = [
  "#228be6",
  "#be4bdb",
  "#12b886",
  "#fd7e14",
  "#4c6ef5",
  "#e64980",
  "#15aabf",
  "#82c91e",
] as const;

/**
 * collabPeerColorIndex maps a user id onto its place in {@link COLLAB_PEER_COLORS}, from zero.
 *
 * The rule two screens agree on: a small deterministic string hash of the id and nothing else,
 * never the join order, so a collaborator has one place in the palette on every screen and
 * across a reconnect. A binding that paints peers with tokens of its own design system keeps a
 * list as long as the palette and reads it at this index, and still agrees with every other
 * screen on who is who.
 *
 * The 32-bit accumulator is folded to an unsigned value before the modulo, so a negative hash
 * never answers a negative index.
 *
 * @param userId The collaborator's user id. Any string, the empty one included.
 * @returns An integer from zero up to, and never reaching, the palette's length.
 */
export const collabPeerColorIndex = (userId: string): number => {
  let hash = 0;
  for (let index = 0; index < userId.length; index += 1) {
    hash = (hash * 31 + userId.charCodeAt(index)) | 0;
  }

  return (hash >>> 0) % COLLAB_PEER_COLORS.length;
};

/**
 * collabPeerColor answers the color a collaborator is painted in: the entry of
 * {@link COLLAB_PEER_COLORS} at {@link collabPeerColorIndex}, a `#rrggbb` value a renderer
 * paints with as it is.
 *
 * @example
 * ```ts
 * declare const badge: { style: { backgroundColor: string } };
 * declare const peerUserId: string;
 *
 * badge.style.backgroundColor = collabPeerColor(peerUserId);
 * ```
 */
export const collabPeerColor = (userId: string): string =>
  COLLAB_PEER_COLORS[collabPeerColorIndex(userId)] ?? COLLAB_PEER_COLORS[0];

/**
 * collabLockKinds is every entity family a lock or a live peer draft is keyed on, each keyed by
 * itself.
 *
 * The `satisfies` clause ties it to the generated `CollabEntityKind` in both directions: a kind
 * the contract adds leaves a missing key, and one it does not declare is an excess property, so
 * a lock frame the server relays is never refused by a list that fell behind it.
 */
const collabLockKinds = {
  segment: "segment",
  "segment-group": "segment-group",
  waypoint: "waypoint",
  zone: "zone",
} as const satisfies { [K in CollabEntityKind]: K };

/**
 * collabLockKindSchema is the entity family a live lock or a live peer draft is
 * keyed on. Zod-first because it is shared with the collab lock / draft tool
 * inputs and validated when the collaboration session relays a remote frame.
 *
 * Its members are {@link collabLockKinds}, the contract's `CollabEntityKind`, so each
 * member carries the wire spelling a lock frame carries (`segment-group`, not a
 * shorter local name). The set is WIDER than the family the map can draw a live ghost
 * for: a segment group is lockable while a peer renames it, but it owns no geometry to
 * preview.
 */
export const collabLockKindSchema = z.enum(collabLockKinds);

/**
 * CollabLockKind is the entity family a lock or draft targets, derived from
 * {@link collabLockKindSchema}.
 */
export type CollabLockKind = z.infer<typeof collabLockKindSchema>;

/**
 * collabLockKey composes the `"{kind}/{id}"` string the lock map and the peer
 * draft map are both keyed on, so a lock on a segment and a draft on the same
 * segment resolve to the same slot vocabulary. The single key builder keeps the
 * two maps' key shape from drifting.
 */
export const collabLockKey = (kind: CollabLockKind, id: string): string => `${kind}/${id}`;

/**
 * collabResourceKindSchema is the collection a collaboration EDITOR session
 * follows (an itinerary or a zone): the outer bucket each session's collaborators,
 * locks, and drafts are scoped under, so two concurrent sessions (an itinerary and
 * a zone open at once) never overwrite each other's live picture. The value is the
 * wire path segment (`itineraries` / `zones`), the kind a collaboration stream is
 * addressed by, and `collabWireTwins.test.ts` holds it equal to the client's.
 * Zod-first because it is shared with the collab tool inputs and validated when the
 * session relays a remote frame.
 */
export const collabResourceKindSchema = z.enum(["itineraries", "zones"]);

/**
 * CollabResourceKind is the collection a collaboration editor session follows,
 * derived from {@link collabResourceKindSchema}.
 */
export type CollabResourceKind = z.infer<typeof collabResourceKindSchema>;

/**
 * collabResourceSchema is the `{ id, kind }` handle naming the editor session a
 * collaboration frame belongs to. It scopes every receive-side collab tool input
 * so a frame lands in exactly its resource's slice: an itinerary snapshot never
 * touches a zone session's roster and vice versa. Zod-first because it is shared
 * with the collab tool inputs and validated when the session relays a remote frame.
 */
export const collabResourceSchema = z.object({ id: z.string(), kind: collabResourceKindSchema });

/**
 * CollabResource is the itinerary or zone a collaboration editor session follows,
 * derived from {@link collabResourceSchema}.
 */
export type CollabResource = z.infer<typeof collabResourceSchema>;

/**
 * collabResourceKey composes the `"{kind}/{id}"` string the per-resource collab
 * map is keyed on, so an itinerary session and a zone session resolve to distinct
 * slots and never share a peer/lock/draft picture. The single key builder keeps
 * the outer map's key shape from drifting, the way {@link collabLockKey} keeps the
 * inner lock/draft maps' key shape from drifting.
 */
export const collabResourceKey = (resource: CollabResource): string =>
  `${resource.kind}/${resource.id}`;

/**
 * collabLockEntrySchema is one held lock in a lock snapshot: the locked entity
 * (kind + id) and the collaborator holding it. Zod-first because it is shared with
 * the lock-snapshot tool input and validated when the collaboration session relays
 * the authoritative held-lock set.
 */
export const collabLockEntrySchema = z.object({
  id: z.string(),
  kind: collabLockKindSchema,
  userId: z.string(),
});

/**
 * CollabLockEntry is one held lock (the locked entity plus its holder), derived
 * from {@link collabLockEntrySchema}.
 */
export type CollabLockEntry = z.infer<typeof collabLockEntrySchema>;

/**
 * collabPresencePeerSchema is the minimal presence record a join carries: the
 * collaborator's user id and the epoch-millisecond timestamp their session
 * connected at. The color and any live selection are derived and
 * accrued client-side, so they are not part of this wire shape. Zod-first
 * because it is shared with the presence snapshot / set tool inputs and
 * validated when the collaboration session relays presence.
 */
export const collabPresencePeerSchema = z.object({
  connectedAt: z.number(),
  userId: z.string(),
});

/**
 * CollabPresencePeer is the join payload for one collaborator, derived from
 * {@link collabPresencePeerSchema}.
 */
export type CollabPresencePeer = z.infer<typeof collabPresencePeerSchema>;

/**
 * CollabPeer is one collaborator's live presence in the studio: their user id,
 * the epoch-millisecond time they connected, the deterministic palette color
 * their badge and selection paint in (a `#rrggbb` value, {@link collabPeerColor}'s
 * answer for their id), and the entity they currently have focused (null when
 * nothing is). Selection reuses {@link ItinerarySelection} so a peer's focus reads
 * the exact segment/waypoint shape the local selection does.
 */
export interface CollabPeer {
  color: string;
  connectedAt: number;
  selection: ItinerarySelection | null;
  userId: string;
}

/**
 * CollabPeerSegmentDraft is a collaborator's in-flight SEGMENT edit relayed for
 * live preview: the peer authoring it and the live segment projection the local
 * elevation panel / map paints before the edit persists. The segment reuses the
 * SAME live-segment shape `setSegmentEditLiveSegment` carries, so the local and
 * remote previews render through one model.
 */
export interface CollabPeerSegmentDraft {
  kind: "segment";
  segment: ItinerarySegment;
  userId: string;
}

/**
 * CollabPeerZoneDraft is a collaborator's in-flight ZONE edit relayed for live
 * preview: the peer authoring it and the live drawn shape the local map paints
 * before the reshape persists. The shape reuses the SAME `Polygon` the zone edit
 * session's `draft` carries (every zone mode draws a Polygon area), so the local
 * and remote previews render through one model.
 */
export interface CollabPeerZoneDraft {
  kind: "zone";
  userId: string;
  zone: Polygon;
}

/**
 * CollabPeerDraft is a collaborator's in-flight edit relayed for live preview,
 * discriminated on the entity family it targets: a segment draft carries the live
 * segment projection, a zone draft carries the drawn Polygon. Both name
 * the authoring peer. It is trusted in-process (the collaboration session produced
 * it from a peer's live edit) rather than re-validated here, mirroring how itinerary
 * and zone geometry are cast at the API boundary; a reader narrows on `kind` to
 * reach the family-specific shape.
 */
export type CollabPeerDraft = CollabPeerSegmentDraft | CollabPeerZoneDraft;

/**
 * CollabResourceState is one editor session's live collaboration picture: the
 * connected peers keyed by user id, the live locks keyed by `"{kind}/{id}"` →
 * holder user id (so the local UI can show an entity is being edited elsewhere),
 * and the live peer drafts keyed the same way → the authoring peer + their live
 * draft (a segment projection or a zone shape). It is the inner value the
 * per-resource slice holds, so an itinerary session and a zone session each own an
 * independent copy and one session's frames never disturb the other's.
 */
export interface CollabResourceState {
  locks: Record<string, string>;
  peerDrafts: Record<string, CollabPeerDraft>;
  peers: Record<string, CollabPeer>;
}

/**
 * CollabSliceState is the receive-side collaboration picture scoped PER editor
 * resource: `collabByResource` maps a {@link collabResourceKey} (an itinerary's or
 * a zone's `"{kind}/{id}"`) onto that session's {@link CollabResourceState}, so two
 * concurrent sessions keep independent peers, locks, and drafts and neither's
 * periodic snapshot flip-flops the other's roster. It is pure presentation mirrored
 * from the collaboration session; the session is the sole writer (through the
 * collab tools), never the local editing flows.
 */
export interface CollabSliceState {
  collabByResource: Record<string, CollabResourceState>;
}

/**
 * CollabSliceActions mirror the collaboration session's frames into the store,
 * reached only through the collab tools (never a component). Every action is scoped
 * to a {@link CollabResource}, its first argument, so a frame lands in exactly its
 * editor session's slice. Presence and locks each arrive as a full authoritative
 * snapshot on (re)connect and periodically, or incrementally: presence on a single
 * join/leave (a leave drops the peer AND their live drafts), locks on a single
 * acquire/release; per-peer selection and per-entity draft each have a set
 * + clear; reset drops one resource's whole picture on that session's teardown.
 *
 * Where an action below says it writes nothing, the store keeps the state object it had and
 * calls no listener: a frame that restates what is held costs no subscriber a read.
 */
export interface CollabSliceActions {
  /**
   * collabApplyLockSnapshot replaces the resource's whole lock map with the
   * session's authoritative held-lock set: an entity absent from the snapshot has
   * its lock cleared, so a stale "locked by …" badge self-heals once its holder
   * departs uncleanly and drops off the periodic snapshot. Every entry is a PEER
   * lock: the session filters the local user's own locks out before dispatching.
   * A snapshot that restates the locks held writes nothing, so the lock map keeps its
   * reference and no subscriber is told.
   */
  collabApplyLockSnapshot: (resource: CollabResource, locks: readonly CollabLockEntry[]) => void;
  /**
   * collabApplyPresenceSnapshot replaces the resource's whole peer set with the
   * session's authoritative connected list: peers absent from the snapshot are
   * dropped (along with any live draft they were authoring, so a departed peer's
   * ghost cannot outlive them; their selection rides on the peer entry and
   * goes with it), peers present keep their live selection (so a reconnect
   * snapshot does not flicker an active collaborator's focus), and a fresh peer
   * starts with none. The deterministic color is (re)derived from each user id.
   * A peer whose connected time the snapshot restates keeps its object, and a snapshot
   * that restates the whole roster writes nothing.
   */
  collabApplyPresenceSnapshot: (
    resource: CollabResource,
    peers: readonly CollabPresencePeer[],
  ) => void;
  /**
   * collabClearLock releases the live lock on one entity in the resource (the
   * holder committed or cancelled their edit). Preserves the map references when no
   * lock was held so a subscriber's equality check does not re-fire on a stray clear.
   */
  collabClearLock: (resource: CollabResource, kind: CollabLockKind, id: string) => void;
  /**
   * collabClearPeerDraft drops the live draft on one entity in the resource (the
   * peer's edit ended). Preserves the map references when no draft was present.
   */
  collabClearPeerDraft: (resource: CollabResource, kind: CollabLockKind, id: string) => void;
  /**
   * collabPeerJoin adds or refreshes one collaborator in the resource from a
   * presence frame. A re-join keeps the existing live selection (a
   * duplicate join must not wipe a peer already on screen) while refreshing their
   * connected time. A join that restates the connected time held writes nothing.
   */
  collabPeerJoin: (resource: CollabResource, peer: CollabPresencePeer) => void;
  /**
   * collabPeerLeave drops a collaborator from the resource and, with them, their
   * selection (carried on the peer entry) and every live draft they were
   * authoring. Locks are left to the session's explicit lock.clear frame.
   */
  collabPeerLeave: (resource: CollabResource, userId: string) => void;
  /**
   * collabReset drops one resource's whole collaboration picture (peers, locks,
   * and drafts) on that editor session's teardown, so a stale peer never lingers
   * into the next document. It deletes only the named resource's slot, so a
   * concurrent session's live picture is untouched. A reset of a resource with no
   * picture writes nothing.
   */
  collabReset: (resource: CollabResource) => void;
  /**
   * collabSetLock records that one entity in the resource is being edited by a
   * collaborator, so the local UI can surface a "locked by …" affordance. An
   * upsert: a lock that restates the holder already recorded writes nothing.
   */
  collabSetLock: (
    resource: CollabResource,
    kind: CollabLockKind,
    id: string,
    userId: string,
  ) => void;
  /**
   * collabSetPeerDraft records a collaborator's in-flight SEGMENT projection in the
   * resource for live preview, keyed by the edited entity. Overwrites any prior
   * draft on the same entity. The zone-family analogue is
   * {@link CollabSliceActions.collabSetPeerZoneDraft}.
   */
  collabSetPeerDraft: (
    resource: CollabResource,
    kind: CollabLockKind,
    id: string,
    userId: string,
    segment: ItinerarySegment,
  ) => void;
  /**
   * collabSetPeerSelection updates a collaborator's focused entity in the resource
   * (null clears it). A no-op when the peer is not tracked yet: presence precedes a
   * selection, so an out-of-order selection has no peer to attach to.
   */
  collabSetPeerSelection: (
    resource: CollabResource,
    userId: string,
    selection: ItinerarySelection | null,
  ) => void;
  /**
   * collabSetPeerZoneDraft records a collaborator's in-flight ZONE shape in the
   * resource for live preview, keyed `zone/{id}`. It is the zone-family analogue of
   * {@link CollabSliceActions.collabSetPeerDraft}: the payload is the drawn Polygon
   * the peer is reshaping, stored in the same peer-draft map the segment drafts land
   * in so one sweep drops a departing peer's drafts of either family. Overwrites any
   * prior draft on the same zone.
   */
  collabSetPeerZoneDraft: (
    resource: CollabResource,
    id: string,
    userId: string,
    zone: Polygon,
  ) => void;
}

/**
 * makePeer builds a CollabPeer from a presence frame, carrying forward an
 * existing peer's live selection when one is supplied (a re-join or a
 * snapshot of a still-connected peer) and defaulting it to null otherwise.
 * The color is always (re)derived from the user id, so it is stable regardless.
 */
const makePeer = (peer: CollabPresencePeer, existing: CollabPeer | undefined): CollabPeer => ({
  color: collabPeerColor(peer.userId),
  connectedAt: peer.connectedAt,
  selection: existing?.selection ?? null,
  userId: peer.userId,
});

/**
 * ownEntry reads the value a record holds under a key of its own, or undefined.
 *
 * A user id is any string the wire relays, and a plain object answers `constructor` and
 * `toString` with members it inherits. Every read of a map keyed by a user id goes through
 * here, so an id that names an inherited member is the untracked peer it is.
 */
const ownEntry = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * withoutKey returns the record without the given key, preserving the original
 * reference when the key is absent so a no-op clear does not churn a
 * subscriber's equality check.
 */
const withoutKey = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  if (!Object.hasOwn(record, key)) {
    return record;
  }

  const { [key]: _removed, ...rest } = record;

  return rest;
};

/**
 * refreshedPeer answers the peer a presence frame leaves tracked: the object already held when
 * the frame moves nothing on it, so a subscriber's reference check holds, and a fresh one from
 * {@link makePeer} otherwise.
 */
const refreshedPeer = (peer: CollabPresencePeer, existing: CollabPeer | undefined): CollabPeer =>
  existing !== undefined && existing.connectedAt === peer.connectedAt
    ? existing
    : makePeer(peer, existing);

/**
 * sameEntries reports whether two records hold the same keys with identical values, whatever
 * the order they were written in.
 */
const sameEntries = <T>(left: Record<string, T>, right: Record<string, T>): boolean => {
  const keys = Object.keys(left);

  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  );
};

/**
 * dropDraftsByUser returns the draft map without any draft authored by the given
 * user, preserving the original reference when the user holds none so a leave
 * with no live drafts does not churn draft subscribers.
 */
const dropDraftsByUser = (
  drafts: Record<string, CollabPeerDraft>,
  userId: string,
): Record<string, CollabPeerDraft> => {
  const ownedKeys = Object.keys(drafts).filter((key) => drafts[key]?.userId === userId);
  if (ownedKeys.length === 0) {
    return drafts;
  }

  const next = { ...drafts };
  for (const key of ownedKeys) {
    delete next[key];
  }

  return next;
};

/**
 * retainDraftsByUsers returns the draft map keeping only drafts authored by a user
 * in the surviving set, preserving the original reference when every draft belongs
 * to a survivor so a snapshot that prunes nobody does not churn draft subscribers.
 * It backs the presence snapshot's ghost sweep: a peer absent from the authoritative
 * roster has departed, so their live draft must not outlive them.
 */
const retainDraftsByUsers = (
  drafts: Record<string, CollabPeerDraft>,
  userIds: ReadonlySet<string>,
): Record<string, CollabPeerDraft> => {
  const staleKeys = Object.keys(drafts).filter((key) => {
    const draft = drafts[key];

    return draft !== undefined && !userIds.has(draft.userId);
  });
  if (staleKeys.length === 0) {
    return drafts;
  }

  const next = { ...drafts };
  for (const key of staleKeys) {
    delete next[key];
  }

  return next;
};

/** emptyPeers is the shared frozen empty peer set a resource with no live picture reads as. */
const emptyPeers: Record<string, CollabPeer> = Object.freeze({});

/** emptyLocks is the shared frozen empty lock map a resource with no live picture reads as. */
const emptyLocks: Record<string, string> = Object.freeze({});

/**
 * emptyPeerDrafts is the shared frozen empty draft map a resource with no live picture reads as.
 */
const emptyPeerDrafts: Record<string, CollabPeerDraft> = Object.freeze({});

/**
 * emptyResourceState is the stable empty picture a resource with no mirrored
 * frames yet resolves to: its three maps are the shared frozen empties, so a
 * selector read against an absent resource returns reference-stable defaults a
 * subscriber's equality check never churns on. The setters never mutate it: every
 * write spreads the current maps into fresh objects, so the frozen empties stay
 * pristine.
 */
const emptyResourceState: CollabResourceState = {
  locks: emptyLocks,
  peerDrafts: emptyPeerDrafts,
  peers: emptyPeers,
};

/**
 * resourceStateOf reads one resource's live collaboration picture, returning the
 * shared stable empty default when the resource has no mirrored frames yet, so a
 * setter can spread the current maps whether or not the resource already exists.
 */
const resourceStateOf = (
  byResource: Record<string, CollabResourceState>,
  key: string,
): CollabResourceState => byResource[key] ?? emptyResourceState;

/**
 * withResource returns collabByResource with one resource's picture replaced,
 * scoping a write to that session without disturbing any other resource's slot.
 */
const withResource = (
  byResource: Record<string, CollabResourceState>,
  key: string,
  next: CollabResourceState,
): Record<string, CollabResourceState> => ({ ...byResource, [key]: next });

/**
 * collabInitialState seeds an empty per-resource map: the studio opens with no
 * collaboration picture for any resource until a session relays its first frame.
 */
export const collabInitialState: CollabSliceState = {
  collabByResource: {},
};

/**
 * inResource applies one update to one resource's picture and answers what the store sets: the
 * slice's patch, or the state it was given.
 *
 * `update` reads the resource's current picture, the shared empty one for a resource with no
 * frames yet, and answers the next. The same reference back means nothing moved, and the
 * answer is then `state` itself. A store replaces its state and calls its listeners for any
 * other answer, an empty patch included, and for its own state back it does neither. So a
 * frame that restates what is held writes nothing, tells no subscriber, and gives a resource
 * with no picture none.
 */
const inResource = <S extends CollabSliceState>(
  state: S,
  resource: CollabResource,
  update: (current: CollabResourceState) => CollabResourceState,
): S | Partial<CollabSliceState> => {
  const key = collabResourceKey(resource);
  const current = resourceStateOf(state.collabByResource, key);
  const next = update(current);

  return next === current
    ? state
    : { collabByResource: withResource(state.collabByResource, key, next) };
};

/**
 * withLockSnapshot answers a resource's picture under the session's authoritative lock set.
 *
 * The session re-sends the snapshot periodically, and most of them restate the locks already
 * held: that one answers the picture it was given, so no subscriber of the lock map is told.
 */
const withLockSnapshot = (
  current: CollabResourceState,
  held: readonly CollabLockEntry[],
): CollabResourceState => {
  const locks: Record<string, string> = {};
  for (const lock of held) {
    locks[collabLockKey(lock.kind, lock.id)] = lock.userId;
  }

  return sameEntries(locks, current.locks) ? current : { ...current, locks };
};

/**
 * withPresenceSnapshot answers a resource's picture under the session's authoritative roster.
 *
 * A peer the roster restates keeps its object, a peer it drops leaves with every draft they
 * were authoring, and a roster that restates the whole picture answers the picture it was
 * given.
 */
const withPresenceSnapshot = (
  current: CollabResourceState,
  roster: readonly CollabPresencePeer[],
): CollabResourceState => {
  const survivors = new Set<string>();
  const entries: [string, CollabPeer][] = [];
  for (const peer of roster) {
    entries.push([peer.userId, refreshedPeer(peer, ownEntry(current.peers, peer.userId))]);
    survivors.add(peer.userId);
  }

  // `Object.fromEntries` defines every key as the record's own, where an assignment to
  // `__proto__` replaces the prototype and adds no peer.
  const listed: Record<string, CollabPeer> = Object.fromEntries(entries);
  const peers = sameEntries(listed, current.peers) ? current.peers : listed;

  // A peer dropped from the authoritative roster has departed: sweep any live
  // draft they were authoring so a ghost preview cannot outlive them (their
  // selection rides on the peer entry and is already gone with it).
  const peerDrafts = retainDraftsByUsers(current.peerDrafts, survivors);

  return peers === current.peers && peerDrafts === current.peerDrafts
    ? current
    : { ...current, peerDrafts, peers };
};

/** sameSelection reports whether two selections focus one entity, absence included. */
const sameSelection = (a: ItinerarySelection | null, b: ItinerarySelection | null): boolean =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);

/**
 * withPeerSelection answers a resource's picture with one tracked peer's selection replaced, or
 * the picture it was given when the peer is not tracked: presence precedes a selection, so a
 * frame for a peer nobody announced has no entry to attach to.
 *
 * A frame that restates the peer's held selection answers the picture it was given too, as a
 * restated snapshot does, so no subscriber is told of a picture that did not change.
 */
const withPeerSelection = (
  current: CollabResourceState,
  userId: string,
  selection: ItinerarySelection | null,
): CollabResourceState => {
  const peer = ownEntry(current.peers, userId);
  if (peer === undefined || sameSelection(peer.selection, selection)) {
    return current;
  }

  return { ...current, peers: { ...current.peers, [userId]: { ...peer, selection } } };
};

/**
 * createCollabSlice builds the receive-side collaboration setters. Every action
 * mirrors a collaboration-session frame into the store, scoped to the resource it
 * names, so an itinerary session and a zone session keep independent pictures; the
 * presence, lock, and draft maps within one resource stay independent so a lock
 * frame never disturbs a selection and a draft frame never disturbs presence.
 */
export const createCollabSlice: StateCreator<
  CollabSliceState & CollabSliceActions,
  [],
  [],
  CollabSliceActions
> = (set) => ({
  collabApplyLockSnapshot: (resource, locks) =>
    set((state) => inResource(state, resource, (current) => withLockSnapshot(current, locks))),

  collabApplyPresenceSnapshot: (resource, peers) =>
    set((state) => inResource(state, resource, (current) => withPresenceSnapshot(current, peers))),

  collabClearLock: (resource, kind, id) =>
    set((state) =>
      inResource(state, resource, (current) => {
        const locks = withoutKey(current.locks, collabLockKey(kind, id));

        return locks === current.locks ? current : { ...current, locks };
      }),
    ),

  collabClearPeerDraft: (resource, kind, id) =>
    set((state) =>
      inResource(state, resource, (current) => {
        const peerDrafts = withoutKey(current.peerDrafts, collabLockKey(kind, id));

        return peerDrafts === current.peerDrafts ? current : { ...current, peerDrafts };
      }),
    ),

  collabPeerJoin: (resource, peer) =>
    set((state) =>
      inResource(state, resource, (current) => {
        const existing = ownEntry(current.peers, peer.userId);
        const joined = refreshedPeer(peer, existing);

        return joined === existing
          ? current
          : { ...current, peers: { ...current.peers, [peer.userId]: joined } };
      }),
    ),

  collabPeerLeave: (resource, userId) =>
    set((state) =>
      inResource(state, resource, (current) => {
        const peers = withoutKey(current.peers, userId);
        const peerDrafts = dropDraftsByUser(current.peerDrafts, userId);

        return peers === current.peers && peerDrafts === current.peerDrafts
          ? current
          : { ...current, peerDrafts, peers };
      }),
    ),

  collabReset: (resource) =>
    set((state) => {
      const collabByResource = withoutKey(state.collabByResource, collabResourceKey(resource));

      // The state itself for a resource with no picture, as `inResource` answers it.
      return collabByResource === state.collabByResource ? state : { collabByResource };
    }),

  collabSetLock: (resource, kind, id, userId) =>
    set((state) =>
      inResource(state, resource, (current) => {
        const lockKey = collabLockKey(kind, id);

        return ownEntry(current.locks, lockKey) === userId
          ? current
          : { ...current, locks: { ...current.locks, [lockKey]: userId } };
      }),
    ),

  collabSetPeerDraft: (resource, kind, id, userId, segment) =>
    set((state) =>
      inResource(state, resource, (current) => ({
        ...current,
        peerDrafts: {
          ...current.peerDrafts,
          // The payload is always a segment projection, so the stored draft is
          // the segment variant; `kind`/`id` only compose the map key.
          [collabLockKey(kind, id)]: { kind: "segment", segment, userId },
        },
      })),
    ),

  collabSetPeerSelection: (resource, userId, selection) =>
    set((state) =>
      inResource(state, resource, (current) => withPeerSelection(current, userId, selection)),
    ),

  collabSetPeerZoneDraft: (resource, id, userId, zone) =>
    set((state) =>
      inResource(state, resource, (current) => ({
        ...current,
        peerDrafts: {
          ...current.peerDrafts,
          [collabLockKey("zone", id)]: { kind: "zone", userId, zone },
        },
      })),
    ),
});

/**
 * selectCollabPeers reads one resource's connected peers, returning the shared
 * frozen empty set when that session has no live picture, so a component
 * subscribing through useShallow (or a plain reference check) settles on a stable
 * default rather than churning on a fresh `{}` each store change. The factory takes
 * the resource so a surface reads exactly its own session's roster.
 */
export const selectCollabPeers =
  (resource: CollabResource) =>
  (state: CollabSliceState): Record<string, CollabPeer> =>
    state.collabByResource[collabResourceKey(resource)]?.peers ?? emptyPeers;

/**
 * selectCollabPeerDrafts reads one resource's live peer drafts, returning the
 * shared frozen empty map when that session has no live picture, so a draft
 * subscriber's reference check does not churn. It is the per-resource source the
 * elevation panel and the map peer-ghost fold, paired with {@link peerSegmentDraftsOf}.
 */
export const selectCollabPeerDrafts =
  (resource: CollabResource) =>
  (state: CollabSliceState): Record<string, CollabPeerDraft> =>
    state.collabByResource[collabResourceKey(resource)]?.peerDrafts ?? emptyPeerDrafts;

/**
 * selectCollabLockHolder reads the collaborator holding one entity's soft-lock in
 * a resource's session, or undefined when the entity is free. Narrow by design so a
 * locked-affordance consumer re-renders only when THAT entity's holder changes, not
 * on every unrelated frame; the factory takes the resource + entity so the read is
 * a single scoped map lookup.
 */
export const selectCollabLockHolder =
  (resource: CollabResource, kind: CollabLockKind, id: string) =>
  (state: CollabSliceState): string | undefined =>
    state.collabByResource[collabResourceKey(resource)]?.locks[collabLockKey(kind, id)];

/** emptyLockHolderIds is the one map every resource and kind that holds no lock reads as. */
const emptyLockHolderIds: ReadonlyMap<string, string> = new Map();

/**
 * lockHolderIdsByLocks keeps, for each lock map the store has held, the holders it answers per
 * kind.
 *
 * Keyed weakly by the lock map itself, which the slice replaces on a change and never mutates:
 * one map has one answer for as long as anything holds it, and the entry leaves with the map.
 */
const lockHolderIdsByLocks = new WeakMap<
  Record<string, string>,
  Map<CollabLockKind, ReadonlyMap<string, string>>
>();

/**
 * selectCollabLockHolderIds reads who holds the soft-lock of every entity of one kind in a
 * resource's session, as a map from the entity's id to the holder's user id. An entity absent
 * from the map is free.
 *
 * It is the list form of {@link selectCollabLockHolder}, for a surface that renders every row of
 * a chain: one read answers the whole list, where the single lookup is one read per row on every
 * store notification.
 *
 * The answer is the same reference for as long as the resource's lock map is the same one, from
 * every selector this factory builds, so a subscription that compares by identity settles and a
 * selector built on each render is safe. A lock taken or released anywhere in the resource is a
 * new lock map and so a new answer: a subscriber that follows one kind alone compares the
 * entries. A kind that holds no lock always reads as one shared empty map.
 *
 * @example
 * ```ts
 * declare const state: CollabSliceState;
 * declare const itineraryId: string;
 *
 * const holders = selectCollabLockHolderIds({ id: itineraryId, kind: "itineraries" }, "segment")(state);
 * const lockedSegmentIds = [...holders.keys()];
 * ```
 */
export const selectCollabLockHolderIds =
  (resource: CollabResource, kind: CollabLockKind) =>
  (state: CollabSliceState): ReadonlyMap<string, string> => {
    const locks = state.collabByResource[collabResourceKey(resource)]?.locks;
    if (locks === undefined) {
      return emptyLockHolderIds;
    }

    let byKind = lockHolderIdsByLocks.get(locks);
    if (byKind === undefined) {
      byKind = new Map();
      lockHolderIdsByLocks.set(locks, byKind);
    }

    const known = byKind.get(kind);
    if (known !== undefined) {
      return known;
    }

    // A lock key is `"{kind}/{id}"`, and no kind holds a slash, so the prefix names the kind
    // exactly: `segment/` never opens a `segment-group/` key.
    const prefix = collabLockKey(kind, "");
    const holders = new Map<string, string>();
    for (const [key, userId] of Object.entries(locks)) {
      if (key.startsWith(prefix)) {
        holders.set(key.slice(prefix.length), userId);
      }
    }

    const answer = holders.size === 0 ? emptyLockHolderIds : holders;
    byKind.set(kind, answer);

    return answer;
  };

/**
 * peerSegmentDraftsOf extracts the live SEGMENT drafts from a peer-draft map: the
 * in-flight ItinerarySegment projections. It is the pure projection the
 * elevation panel folds onto the open itinerary so a peer's in-progress reshape
 * morphs the profile the same way a local edit does; a zone draft carries a
 * different geometry shape (a drawn Polygon) and is skipped by the `kind`
 * narrow. Pure and allocation-light so a render memo can call it once per peer frame
 * off the stable draft-map reference.
 */
export const peerSegmentDraftsOf = (
  drafts: Record<string, CollabPeerDraft>,
): ItinerarySegment[] => {
  const segments: ItinerarySegment[] = [];
  for (const draft of Object.values(drafts)) {
    if (draft.kind === "segment") {
      segments.push(draft.segment);
    }
  }

  return segments;
};
