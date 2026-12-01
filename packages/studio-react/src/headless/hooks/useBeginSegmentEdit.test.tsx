import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ToolBusContext, ToolBusDispatch, ToolCapability, UiStore } from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useBeginSegmentEdit } from "./useBeginSegmentEdit.js";

afterEach(cleanup);

/**
 * What a begin-edit dispatch has to get right, and what it has to refuse.
 *
 * Every assertion below is about the PAYLOAD rather than about the edit that follows it. The
 * engine, the seed and the pin are each resolved from the stored chain, and each of them is
 * wrong in a way that produces a working edit with the handles in the wrong places, which is
 * why they are worth pinning here rather than left to whatever surface opens an edit.
 */

type OpenItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type StoredSegment = OpenItinerary["segments"][number];

const now = new Date("2026-01-01T00:00:00.000Z");
const createdBy = { id: "00000000-0000-0000-0000-000000000001" };

/** segment is a stored chain entry carrying both geometry leaves, the way the wire sends them. */
const segment = (
  id: string,
  mode: StoredSegment["mode"],
  vias: number[][],
  line: number[][] = vias,
  color: string | null = "#e8590c",
): StoredSegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color,
  created_at: now,
  created_by: createdBy,
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: {
    geometries: [
      { coordinates: line, type: "LineString" },
      { coordinates: vias, type: "MultiPoint" },
    ],
    type: "GeometryCollection",
  },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode,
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

const itinerary = (segments: StoredSegment[]): OpenItinerary => ({
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: now,
  created_by: createdBy,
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
  segments,
  status: "draft",
  updated_at: now,
  waypoints: [],
});

const ctx: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/**
 * armed mounts the hook over a store and a recording bus, and hands back both the callback and
 * the dispatch spy: the payload is what every test reads.
 */
const armed = (store: UiStoreApi, activitySlug?: string) => {
  // Typed loosely on purpose: the bus is called with (context, name, input), and the assertions
  // below read the third argument. A tighter spy type would have to restate the tool registry.
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: ctx, store: store }}>{children}</StudioProvider>
  );

  const { result } = renderHook(() => useBeginSegmentEdit(activitySlug), { wrapper });

  return { begin: () => result.current, dispatchUnsafe };
};

const payload = (spy: ReturnType<typeof vi.fn>) =>
  spy.mock.calls[0]?.[2] as Record<string, unknown>;

test("assembles the begin payload from the stored chain for a routed segment", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(
    itinerary([
      segment("seg-a", "directions", [
        [6, 45],
        [6.5, 45.5],
      ]),
      segment("seg-b", "directions", [
        [6.5, 45.5],
        [7, 46],
      ]),
    ]),
  );

  const { begin, dispatchUnsafe } = armed(store, "hiking");
  await act(async () => {
    await begin()("seg-b");
  });

  expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.itinerary.segment.editBegin");
  // Mode follows the segment's own stored engine, the vias come from its saved MultiPoint, the
  // slug from the caller, and the start is pinned because the segment sits behind a predecessor.
  expect(payload(dispatchUnsafe)).toMatchObject({
    activitySlug: "hiking",
    mode: "directions",
    pinnedStart: [6.5, 45.5],
    segmentId: "seg-b",
  });
});

test("leaves the start unpinned for the head of the chain", async () => {
  // The head has no predecessor to anchor to, so vertex 0 stays freely draggable.
  const store = createUiStore();
  store.getState().setActiveItinerary(
    itinerary([
      segment("seg-a", "directions", [
        [6, 45],
        [6.5, 45.5],
      ]),
    ]),
  );

  const { begin, dispatchUnsafe } = armed(store);
  await act(async () => {
    await begin()("seg-a");
  });

  expect(payload(dispatchUnsafe).pinnedStart).toBeUndefined();
});

test("opens a freehand segment in its own engine, seeded from the drawn vias", async () => {
  // A freehand segment inside a routable activity reshapes as freehand, and the handles sit at
  // the few points the user drew rather than at the hundreds of densified profile samples the
  // LineString carries.
  const store = createUiStore();
  store.getState().setActiveItinerary(
    itinerary([
      segment(
        "seg-a",
        "linestring",
        [
          [6, 45],
          [7, 46],
        ],
        Array.from({ length: 40 }, (_, i) => [6 + i / 40, 45 + i / 40]),
      ),
    ]),
  );

  const { begin, dispatchUnsafe } = armed(store, "hiking");
  await act(async () => {
    await begin()("seg-a");
  });

  expect(payload(dispatchUnsafe).mode).toBe("linestring");
  expect(payload(dispatchUnsafe).seedVias).toHaveLength(2);
});

test("falls back to the neutral colour when the segment carries none", async () => {
  // A null colour means the activity default, which a list row does not resolve; the edit
  // renders in the same neutral the colour circle shows.
  const store = createUiStore();
  store
    .getState()
    .setActiveItinerary(itinerary([segment("seg-a", "directions", [[6, 45]], [[6, 45]], null)]));

  const { begin, dispatchUnsafe } = armed(store);
  await act(async () => {
    await begin()("seg-a");
  });

  expect(payload(dispatchUnsafe).color).toBe("#868e96");
});

test("arms without a routing profile rather than refusing", async () => {
  // The edit still opens with no slug: the engine has no profile to route under yet, which
  // is the degraded state a surface opens in before its catalog lands. Refusing instead
  // would make a slow catalog look like a broken row.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary([segment("seg-a", "directions", [[6, 45]])]));

  const { begin, dispatchUnsafe } = armed(store);
  await act(async () => {
    await begin()("seg-a");
  });

  expect(dispatchUnsafe).toHaveBeenCalledTimes(1);
  expect(payload(dispatchUnsafe).activitySlug).toBeUndefined();
});

test("dispatches nothing for an id the stored chain does not carry", async () => {
  // A stale id (a row for a segment that has since left the chain) must not arm an edit
  // against geometry that is not there; the null answer tells the caller no dispatch ran.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary([segment("seg-a", "directions", [[6, 45]])]));

  const { begin, dispatchUnsafe } = armed(store);
  let answer: unknown;
  await act(async () => {
    answer = await begin()("seg-gone");
  });

  expect(answer).toBeNull();
  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("dispatches nothing when no itinerary is open", async () => {
  const store = createUiStore();
  const { begin, dispatchUnsafe } = armed(store);
  let answer: unknown;
  await act(async () => {
    answer = await begin()("seg-a");
  });

  expect(answer).toBeNull();
  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("hands the bus's verdict straight back", async () => {
  // The bus stays the authority on whether the edit may open (a collaboration lock, another
  // edit already in flight). The assembler reports that verdict rather than swallowing it.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary([segment("seg-a", "directions", [[6, 45]])]));

  const refusal = { code: "conflict" as const, error: "already editing", ok: false as const };
  const dispatchUnsafe = vi.fn(async () => refusal);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: ctx, store: store }}>{children}</StudioProvider>
  );
  const { result } = renderHook(() => useBeginSegmentEdit(), { wrapper });

  let answer: unknown;
  await act(async () => {
    answer = await result.current("seg-a");
  });

  expect(answer).toEqual(refusal);
});
