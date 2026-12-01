// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";
import type { ProfileSource } from "@mountaya/elements/camera";
import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { haversineMeters } from "@mountaya/elements/geo";
import { METERS_PER_KILOMETER } from "@mountaya/elements/units";
import {
  type CategoryActivities,
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
  type VideoExport,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// Hoisted holders back the itinerary read and the catalog seam, so each test sets the fetched
// detail (or undefined) the hook flattens to a route and the catalog the hook resolves the
// itinerary's activity_id against for the marker glyph.
const detail = vi.hoisted(() => ({ value: undefined as ItineraryWithDetails | undefined }));
const activities = vi.hoisted(() => ({ value: [] as CategoryActivities[] }));

// Both reads are published, so the overrides name the package that owns them.
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useItinerary: () => ({ data: detail.value }),
  };
});

// RouteSetPayload is the studio.video.route.set input the hook dispatches (the
// flattened route, the derived profile source, and the resolved activity glyph), typed so
// the captured spy call reads back as a structured value rather than a loose tuple.
interface RouteSetPayload {
  activityGlyphUrl: string | null;
  profileSource: ProfileSource | null;
  route: { line: [number, number][] } | null;
}

// The hook reaches the bus through the studio's own dispatcher; a spy captures the route verb,
// and the context carries the REST client so the fetch is considered live. The spy is typed
// with the tool name + input so the captured calls are structured.
const dispatch = vi.fn<
  (tool: string, input: RouteSetPayload) => Promise<{ ok: true; summary: string }>
>(async () => ({ ok: true, summary: "" }));
const _bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const _ctx = {
  api: {
    client: new Mountaya({ baseUrls: { rest: "https://api.test" }, credential: { cookie: true } }),
  },
} as StudioToolContext;

const { useVideoRouteSync } = await import("./useVideoRouteSync.js");

/**
 * makeSegment builds a two-vertex LineString segment so the detail flattens to a real
 * route. surface_info spans the whole segment (both vertex indices), and speed is the
 * stored km/h the hook converts to m/s on the span.
 */
const makeSegment = (
  id: string,
  coordinates: [number, number][],
  speedKmh: number | null,
  surface: string,
): ItinerarySegment =>
  ({
    geojson: { coordinates, type: "LineString" },
    id,
    itinerary_id: "itin-1",
    mode: "linestring",
    name: id,
    revision: 1,
    speed: speedKmh,
    surface_info: [{ from_index: 0, to_index: coordinates.length - 1, value: surface }],
  }) as unknown as ItinerarySegment;

const SEG_A_START: [number, number] = [6, 45];
const SEG_A_END: [number, number] = [6.02, 45.01];
const SEG_B_START: [number, number] = [6.02, 45.01];
const SEG_B_END: [number, number] = [6.05, 45.02];
const SEG_A_COORDS: [number, number][] = [SEG_A_START, SEG_A_END];
const SEG_B_COORDS: [number, number][] = [SEG_B_START, SEG_B_END];

/** segAkm / segBkm are each segment's great-circle length, in the kilometers the bands accumulate. */
const segAkm = haversineMeters(SEG_A_START, SEG_A_END) / METERS_PER_KILOMETER;
const segBkm = haversineMeters(SEG_B_START, SEG_B_END) / METERS_PER_KILOMETER;

/**
 * makeItinerary builds a two-segment itinerary detail the way the REST query returns it.
 * An optional activityId sets the itinerary's activity so the hook resolves a marker glyph
 * (omitted → no activity, a null glyph).
 */
const makeItinerary = (activityId?: string): ItineraryWithDetails =>
  ({
    activity_id: activityId,
    id: "itin-1",
    name: "Test itinerary",
    segments: [
      makeSegment("seg-a", SEG_A_COORDS, 18, "paved"),
      makeSegment("seg-b", SEG_B_COORDS, 9, "gravel"),
    ],
    waypoints: [],
  }) as unknown as ItineraryWithDetails;

/**
 * hikingCatalog is a minimal activity catalog whose single activity resolves the "act-hike"
 * id to the hiking-and-trail slug, so the hook can mask that activity's silhouette on the
 * marker. Cast through unknown because the test only needs the id + slug activityForId
 * reads, not the full Activity shape.
 */
const hikingCatalog = [
  { children: [{ id: "act-hike", slug: "hiking-and-trail" }] },
] as unknown as CategoryActivities[];

/** seededVideo opens the wizard for the itinerary so the hook reads an itineraryId. */
const seededVideo = (segmentId: string | null = null): VideoExport => ({
  itineraryId: "itin-1",
  plan: {
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [],
    targetDurationMs: 20_000,
    version: 1,
  },
  route: null,
  segmentId,
  status: { kind: "idle" },
  step: "format",
});

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context; on the data package it would name nothing.
  useStudioActivities: () => activities.value,
}));

const wrap = (store: UiStoreApi, activityIconUrl?: (slug: string) => string | undefined) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider assets={{ activityIconUrl: activityIconUrl }} data={{ store: store }}>
      {children}
    </StudioProvider>
  );
};

/**
 * A host's silhouette resolver, as the seam is shaped.
 *
 * A fixture rather than a real binding, because what this suite owns is the SEAM: the URL a
 * host answers with reaches the recorder's payload, and an absent host answers nothing. Whether
 * that URL is the same one the elevation follow-marker masks is a claim about ONE host's own
 * two readings, and the host holds it where both readings live.
 */
const activityIcons: Record<string, string> = {
  "hiking-and-trail": "/activities/hiking-and-trail.svg",
};

const hostIcons = (slug: string) => activityIcons[slug];

/** routeSetCall returns the payload of the single studio.video.route.set dispatch. */
const routeSetCall = (): RouteSetPayload => {
  const call = dispatch.mock.calls.find((args) => args[0] === "studio.video.route.set");
  if (!call) {
    throw new Error("studio.video.route.set was not dispatched");
  }

  return call[1];
};

test("a fetched detail dispatches the flattened route and the derived profile source", () => {
  detail.value = makeItinerary();
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store) });

  const { route, profileSource } = routeSetCall();

  // The whole-itinerary route concatenates both segments head-to-tail (the shared
  // boundary vertex appears once per segment).
  expect(route?.line).toEqual([...SEG_A_COORDS, ...SEG_B_COORDS]);

  // The surface bands span each segment on the cumulative-km axis: seg-a from 0 to its
  // length, seg-b butting onto it. The boundaries use the same great-circle distance the
  // bands accumulate, so the spans and bands share the exact km origin.
  expect(profileSource?.surfaceBands).toEqual([
    { endKm: segAkm, startKm: 0, value: "paved" },
    { endKm: segAkm + segBkm, startKm: segAkm, value: "gravel" },
  ]);

  // The per-segment spans land on the SAME km axis as the bands, with the stored km/h
  // converted to m/s (18 km/h → 5 m/s, 9 km/h → 2.5 m/s).
  expect(profileSource?.segmentSpans).toEqual([
    { endKm: segAkm, name: "seg-a", speed: 5, startKm: 0 },
    { endKm: segAkm + segBkm, name: "seg-b", speed: 2.5, startKm: segAkm },
  ]);
});

test("a segment selection narrows the route AND the profile source to that segment from km 0", () => {
  detail.value = makeItinerary();
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo("seg-b"));
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store) });

  const { route, profileSource } = routeSetCall();

  // The route is just seg-b's line, and every profile channel is scoped to seg-b
  // starting at km 0, the same origin the narrowed route flattens on.
  expect(route?.line).toEqual(SEG_B_COORDS);
  expect(profileSource?.surfaceBands).toEqual([{ endKm: segBkm, startKm: 0, value: "gravel" }]);
  expect(profileSource?.segmentSpans).toEqual([
    { endKm: segBkm, name: "seg-b", speed: 2.5, startKm: 0 },
  ]);
});

test("no fetched detail dispatches nothing", () => {
  detail.value = undefined;
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store) });

  expect(dispatch).not.toHaveBeenCalled();
});

test("a closed wizard dispatches nothing even with a fetched detail", () => {
  detail.value = makeItinerary();
  const store = createUiStore();
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store) });

  expect(dispatch).not.toHaveBeenCalled();
});

test("the route.set carries the itinerary activity's resolved glyph url", () => {
  detail.value = makeItinerary("act-hike");
  activities.value = hikingCatalog;
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store, hostIcons) });

  // The itinerary's activity_id resolves through the catalog to its slug, then through the
  // host's resolver to the same silhouette URL the elevation follow-marker masks, so the
  // moving focus dot carries the activity glyph.
  expect(routeSetCall().activityGlyphUrl).toBe(hostIcons("hiking-and-trail"));
});

test("the route.set carries a null glyph when the host supplies no silhouettes", () => {
  // The seam's defined absence: a studio whose host has no activity artwork records a plain
  // focus dot rather than asking the compositor to load nothing.
  detail.value = makeItinerary("act-hike");
  activities.value = hikingCatalog;
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store) });

  expect(routeSetCall().activityGlyphUrl).toBeNull();
});

test("the route.set carries a null glyph when the itinerary has no activity", () => {
  detail.value = makeItinerary();
  activities.value = hikingCatalog;
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());
  dispatch.mockClear();

  renderHook(() => useVideoRouteSync(), { wrapper: wrap(store) });

  // No activity on the itinerary means nothing resolves in the catalog, so the marker
  // stays a plain disc.
  expect(routeSetCall().activityGlyphUrl).toBeNull();
});
