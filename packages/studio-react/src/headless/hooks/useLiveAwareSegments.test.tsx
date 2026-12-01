import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { CollabResource, ItineraryViewSource, UiStore } from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useLiveAwareSegments } from "./useLiveAwareSegments.js";

afterEach(cleanup);

/**
 * openItinerary is the minimal record the active-itinerary slot holds. Only its id is read
 * here (it is what scopes the peer-draft fold to this document), so the rest are neutral.
 *
 * Its type comes from the SETTER rather than from `@mountaya/client`: the wire contract is the
 * client's and this package does not republish it, so a fixture names the shape the store
 * itself asks for.
 */
const openItinerary = (): NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]> => ({
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Traverse",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/**
 * segment builds a minimal persisted segment the substitution keys on by id. Only
 * id, name, distance, and ascent participate in what a consumer reads, so the rest
 * are neutral nulls.
 */
const segment = (id: string, distance: number): ItineraryViewSource["segments"][number] => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance,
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

// The peer drafts fold onto the OPEN itinerary; the fixture is id "itin-1", matching the
// segments' itinerary_id, so the drafts are seeded into that itinerary resource's slot.
const itineraryResource: CollabResource = { id: "itin-1", kind: "itineraries" };

const wrap = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ store: store }}>{children}</StudioProvider>
  );
};

test("outside an edit the source chain flows back by reference so a memoized consumer sees no change", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100), segment("seg-b", 200)];

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  // No edit session is open, so the hook returns the exact array it was passed.
  expect(result.current).toBe(segments);
});

test("an in-flight edit swaps the live segment in for the persisted entry with the same id", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100), segment("seg-b", 200)];
  // Open an edit on seg-a and write a live segment carrying the latest routed
  // distance, the way the directions preview does.
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  act(() => {
    store.getState().setSegmentEditLiveSegment(segment("seg-a", 950));
  });

  const distances = result.current.map((s) => s.distance);
  // seg-a reads the live routed distance; seg-b is untouched; order is preserved.
  expect(result.current.map((s) => s.id)).toEqual(["seg-a", "seg-b"]);
  expect(distances).toEqual([950, 200]);
});

test("a from-scratch create with no persisted entry appends the live segment at the tail", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100)];
  // A create-mode edit on a not-yet-persisted id; the live segment has no match in
  // the chain, so it is appended rather than replacing one.
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-new" });

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  act(() => {
    store.getState().setSegmentEditLiveSegment(segment("seg-new", 300));
  });

  expect(result.current.map((s) => s.id)).toEqual(["seg-a", "seg-new"]);
});

test("a routed-geometry change under the same live id re-runs the swap via the editDirtyTick bump", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100)];
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  act(() => {
    store.getState().setSegmentEditLiveSegment(segment("seg-a", 400));
  });
  expect(result.current.find((s) => s.id === "seg-a")?.distance).toBe(400);

  // A second routed response writes a new live segment under the same id; the
  // dirty-tick bump is what signals the memo to re-run even when nothing else
  // changes identity.
  act(() => {
    store.getState().setSegmentEditLiveSegment(segment("seg-a", 750));
  });
  expect(result.current.find((s) => s.id === "seg-a")?.distance).toBe(750);
});

test("closing the edit returns the source chain unchanged by reference", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100), segment("seg-b", 200)];
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  act(() => {
    store.getState().setSegmentEditLiveSegment(segment("seg-a", 950));
  });
  expect(result.current).not.toBe(segments);

  act(() => {
    store.getState().cancelSegmentEdit();
  });
  // With the session gone (liveSegment null) the hook flows the passed array back.
  expect(result.current).toBe(segments);
});

test("with no local edit, a peer's segment draft is folded onto the matching persisted entry", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100), segment("seg-b", 200)];
  store.getState().setActiveItinerary(openItinerary());
  store.getState().collabPeerJoin(itineraryResource, { connectedAt: 1, userId: "peer-1" });

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  act(() => {
    store
      .getState()
      .collabSetPeerDraft(itineraryResource, "segment", "seg-a", "peer-1", segment("seg-a", 640));
  });

  // seg-a reads the peer's live routed distance; seg-b is untouched.
  expect(result.current.map((s) => s.id)).toEqual(["seg-a", "seg-b"]);
  expect(result.current.map((s) => s.distance)).toEqual([640, 200]);
});

test("the local live segment wins over a peer draft for the same segment", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100)];
  // A peer draft AND a local edit both target seg-a; the local preview owns the
  // elevation sink, so the peer substitution is suppressed entirely.
  store.getState().setActiveItinerary(openItinerary());
  store.getState().collabPeerJoin(itineraryResource, { connectedAt: 1, userId: "peer-1" });
  store
    .getState()
    .collabSetPeerDraft(itineraryResource, "segment", "seg-a", "peer-1", segment("seg-a", 640));
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  act(() => {
    store.getState().setSegmentEditLiveSegment(segment("seg-a", 999));
  });

  expect(result.current.find((s) => s.id === "seg-a")?.distance).toBe(999);
});

test("a peer draft targeting a segment outside the open itinerary is ignored", () => {
  const store = createUiStore();
  const segments = [segment("seg-a", 100)];
  store.getState().setActiveItinerary(openItinerary());
  store.getState().collabPeerJoin(itineraryResource, { connectedAt: 1, userId: "peer-1" });
  store
    .getState()
    .collabSetPeerDraft(itineraryResource, "segment", "seg-x", "peer-1", segment("seg-x", 640));

  const { result } = renderHook(() => useLiveAwareSegments(segments), { wrapper: wrap(store) });

  // seg-x is not part of the chain, so nothing is substituted or appended.
  expect(result.current).toBe(segments);
});
