import type { LineString } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { CategoryActivities, DataSchema, Mountaya } from "@mountaya/client";
import { extractLines } from "@mountaya/elements/geo";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import {
  cornerRoute,
  keepsInOrder,
  zigzagThenLongEdges,
} from "../../../test/freehandTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import {
  densifyLine,
  LINESTRING_PROFILE_INTERVAL_METERS,
  lineLengthMeters,
  MAX_SEGMENT_POSITIONS,
  profileSampleCap,
} from "../../itinerary/rules/densify.js";
import { draftToConfirmParams, type ItineraryDraft } from "../../itinerary/rules/import.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import {
  type FakeStudioCache,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { restStudioPersistence } from "../rules/persistence.js";
import { RevisionConflictError } from "../rules/restErrors.js";
import {
  draftSink,
  guardNoActiveDraft,
  resolveMutationSink,
  restSink,
  sinkCreatedSegment,
  sinkCreatedWaypoint,
} from "./mutationSink.js";

// The editor mutation tools bind the REST adapter at module load; stub just those fns
// while keeping the pure toDataActivity mapper the DraftSink runs the draft
// activity slug through. vi.hoisted lifts the spy holders above the hoisted mock factory.
//
// The two Data-API operations are NOT here: the sink reaches `client.data.directions` and
// `client.data.analyzeGeometry` on the client it is handed, so their seam is `clientStub`
// and their spies are `dataSpies`: the client, not a module.
const apiSpies = vi.hoisted(() => ({
  createSegment: vi.fn(async () => ({ id: "seg-new", name: "New segment" })),
  createWaypoint: vi.fn(async () => ({ id: "wp-new", name: "New waypoint" })),
  deleteSegment: vi.fn(async () => undefined),
  deleteWaypoint: vi.fn(async () => undefined),
  updateItinerary: vi.fn(async () => ({})),
  updateSegment: vi.fn(async () => ({ id: "seg-a", name: "seg-a" })),
  updateWaypoint: vi.fn(async () => ({ id: "wp-a", name: "wp-a" })),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    createSegment: apiSpies.createSegment,
    createWaypoint: apiSpies.createWaypoint,
    deleteSegment: apiSpies.deleteSegment,
    deleteWaypoint: apiSpies.deleteWaypoint,
    updateItinerary: apiSpies.updateItinerary,
    updateSegment: apiSpies.updateSegment,
    updateWaypoint: apiSpies.updateWaypoint,
  };
});

/**
 * routedDirectionsResult is the routed answer the directions op returns for a recompute:
 * one 4321 m route with empty analysis bands, which is what the sink writes onto the draft
 * candidate. Held as a factory so each arrangement gets its own object.
 */
const routedDirectionsResult = (): DataSchema.DirectionsResult => ({
  routes: [
    {
      analysis: {
        advisories: {
          restrictedAccess: false,
          roadAccessInfo: [],
          tollway: false,
          tollwayInfo: [],
        },
        elevation: {
          altitude: { max: 0, min: 0 },
          ascent: 0,
          descent: 0,
          gradient: { max: 0, min: 0 },
        },
        elevations: [],
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      avoidance: "NOT_REQUESTED",
      distance: 4321,
      duration: 900,
      elevation: {
        altitude: { max: 0, min: 0 },
        ascent: 0,
        descent: 0,
        gradient: { max: 0, min: 0 },
      },
      geometry: {
        coordinates: [
          [7, 46],
          [7.2, 46.2],
        ],
        type: "LineString",
      } satisfies LineString,
      steps: [],
      summary: "Routed",
    },
  ],
});

/**
 * makeDraft builds an editable import draft with one directions segment ("seg-0")
 * carrying both candidate geometries, one linestring segment ("seg-1"), and two
 * waypoints ("wp-0", "wp-1"). The ids are explicit so a test can target a draft
 * entity by id the same way the editor keys its rows.
 */
const makeDraft = (): ItineraryDraft => ({
  activityId: "activity-1",
  segments: [
    {
      color: "#1971c2",
      directions: {
        analysis: null,
        ascent: 60,
        descent: 40,
        distance: 1000,
        duration: 300,
        elevation: null,
        geojson: {
          coordinates: [
            [6, 45],
            [6.1, 45.1],
          ],
          type: "LineString",
        },
        mode: "directions",
      },
      id: "seg-0",
      linestring: {
        analysis: null,
        ascent: 85,
        descent: 65,
        distance: 1100,
        duration: 0,
        elevation: null,
        geojson: {
          coordinates: [
            [6, 45],
            [6.05, 45.05],
            [6.1, 45.1],
          ],
          type: "LineString",
        },
        mode: "linestring",
      },
      mode: "directions",
      name: "Climb",
      recommendationReason: null,
      snapLocked: false,
      speed: 5.5,
    },
    {
      color: "#e8590c",
      directions: null,
      id: "seg-1",
      linestring: {
        analysis: null,
        ascent: 30,
        descent: 10,
        distance: 500,
        duration: 0,
        elevation: null,
        geojson: {
          coordinates: [
            [6.1, 45.1],
            [6.2, 45.2],
          ],
          type: "LineString",
        },
        mode: "linestring",
      },
      mode: "linestring",
      name: "Descent",
      recommendationReason: "off-trail",
      snapLocked: false,
      speed: null,
    },
  ],
  waypoints: [
    {
      geojson: { coordinates: [6, 45], type: "Point" },
      icon: "map-pin",
      id: "wp-0",
      mode: "point",
      name: "Start",
    },
    {
      geojson: { coordinates: [6.2, 45.2], type: "Point" },
      icon: "flag",
      id: "wp-1",
      mode: "poi",
      name: "Summit",
    },
  ],
});

/**
 * activityCatalog seeds the activity the DraftSink resolves the draft's activity
 * slug from: activityForId matches the draft's activity_id, and the slug is the
 * real REST slug toDataActivity maps to a Data-API enum, so a geometry recompute
 * reaches the (mocked) directions / analyzeGeometry query.
 */
const activityCatalog = [
  {
    children: [
      {
        capabilities: {
          analysis: true,
          default_speed: 5,
          directions: true,
          linestring: true,
        },
        id: "activity-1",
        slug: "hiking-and-trail",
      },
    ],
    id: "category-1",
  },
] as unknown as CategoryActivities[];

/**
 * fakeCache is a recording cache seeded with the activity catalog, so the DraftSink resolves
 * the draft activity. Every other resource reads undefined, the empty-cache floor.
 */
const fakeCache = (): FakeStudioCache => {
  const cache = fakeStudioCache();
  cache.seed({ kind: "activities" }, activityCatalog);

  return cache;
};

/**
 * analyzedLine is what the analysis of a drawn line answers in these suites: one altitude per
 * coordinate it was asked for, climbing a meter a vertex, a summary, one surface band over the
 * whole line, and the time the travel model integrated over it.
 */
const analyzedLine = (input: { coordinates: number[][] }) => ({
  analysis: {
    advisories: { alerts: [], closures: [], crossings: [], hazards: [] },
    elevation: {
      altitude: { max: 1100, min: 1000 },
      ascent: 120,
      descent: 80,
      gradient: { max: 12, min: -8 },
    },
    elevations: input.coordinates.map((_, index) => 1000 + index),
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [{ end: Math.max(input.coordinates.length - 1, 1), start: 0, value: "GRAVEL" }],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  duration: 1800,
});

/** The two Data-API operations the sink recomputes a candidate through, as spies. */
const dataSpies = {
  analyzeGeometry: vi.fn(async (input: { coordinates: number[][] }) => analyzedLine(input)),
  directions: vi.fn(async (): Promise<DataSchema.DirectionsResult> => routedDirectionsResult()),
};

/**
 * clientStub is the ONE client the sink runs through: the Data-API spies above behind the
 * published operation names. The REST half is never reached (those calls are module-level
 * spies), so the same stub is what the REST fns are handed, and the assertions below name it.
 */
const clientStub: Mountaya = dataClientStub(dataSpies);

/**
 * makeCtx wires a ctx with the persistence + data seam and a spying map client.
 * withDraft opens an import session seeded with makeDraft, so resolveMutationSink
 * routes the editor mutation tools to the DraftSink; without it the resolver
 * returns the RestSink (the persisted path).
 *
 * The cache is returned alongside so a case can assert what a dispatch made stale, which is
 * the whole difference between the two sinks below.
 */
const makeCtx = (
  capabilities: StudioCapability[],
  options: { withDraft?: boolean } = {},
): StudioToolContext & { cache: FakeStudioCache; ui: UiStoreApi } => {
  const ui = createUiStore();
  if (options.withDraft) {
    // A draft answers for the editor while its surface shows, so the surface is on screen.
    ui.getState().openImport("gpx");
    ui.getState().setImportDraft(makeDraft());
    ui.getState().setOpenContent("import");
  }

  const cache = fakeCache();

  return {
    api: { cache, client: clientStub, persistence: restStudioPersistence(clientStub) },
    cache,
    capabilities: new Set(capabilities),
    map: createMapClientSpy(vi.fn),
    saveFile: inertStudioSaveFile,
    ui,
    viewer: fakeViewer(),
  };
};

const noRestCalled = (): void => {
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();
  expect(apiSpies.deleteSegment).not.toHaveBeenCalled();
  expect(apiSpies.deleteWaypoint).not.toHaveBeenCalled();
  expect(apiSpies.updateItinerary).not.toHaveBeenCalled();
};

beforeEach(() => {
  for (const spy of Object.values(apiSpies)) {
    spy.mockClear();
  }

  for (const spy of Object.values(dataSpies)) {
    spy.mockClear();
  }
});

test("with no import draft, an editor mutation routes to the RestSink (persisted path)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);
  ctx.ui.getState().setActiveItinerary({
    activity_id: "activity-1",
    ascent: 0,
    count: { groups: 0, segments: 0, waypoints: 0 },
    created_at: new Date(0),
    created_by: { id: "u" },
    description: null,
    distance: 0,
    groups: [],
    has_unpublished_changes: false,
    id: "itin-1",
    is_private: true,
    is_verified: false,
    name: "Persisted",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments: [],
    status: "draft",
    updated_at: new Date(0),
    waypoints: [],
  });

  await bus.dispatch(ctx, "studio.itinerary.rename", { itineraryId: "itin-1", name: "Renamed" });

  // The resolver returned the RestSink: the persisted write fired.
  expect(apiSpies.updateItinerary).toHaveBeenCalledWith(clientStub, "itin-1", {
    name: "Renamed",
  });
});

test("studio.itinerary.segment.rename mutates the draft segment, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Renamed climb",
    segmentId: "seg-0",
  });

  expect(result.ok).toBe(true);
  const segment = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0");
  expect(segment?.name).toBe("Renamed climb");
  noRestCalled();
});

test("studio.itinerary.segment.recolor mutates the draft segment color, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#2f9e44",
    itineraryId: "itin-1",
    segmentId: "seg-0",
  });

  const segment = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0");
  expect(segment?.color).toBe("#2f9e44");
  noRestCalled();
});

test("studio.itinerary.segment.remove drops the draft segment, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.confirm = async () => true;

  await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-1",
  });

  const ids = ctx.ui.getState().importSession?.draft?.segments.map((s) => s.id) ?? [];
  expect(ids).toEqual(["seg-0"]);
  noRestCalled();
});

test("studio.itinerary.segment.remove drops the HEAD draft segment", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.confirm = async () => true;

  // The DraftSink mirrors the backend's ends-only rule, and the head is an end:
  // dropping it promotes its successor, which has nothing before it to meet, so the
  // draft stays a continuous chain the confirm can snap end-to-end.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-0",
  });

  expect(result.ok).toBe(true);
  const ids = ctx.ui.getState().importSession?.draft?.segments.map((s) => s.id) ?? [];
  expect(ids).toEqual(["seg-1"]);
  noRestCalled();
});

test("studio.itinerary.segment.remove rejects an INTERIOR draft segment (ends-only)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.confirm = async () => true;

  // Grow the two-segment fixture to three so there is a middle at all: removing it
  // would disconnect the two it sits between, which is the one case the rule refuses.
  const draft = ctx.ui.getState().importSession?.draft as ItineraryDraft;
  const middle = { ...draft.segments[0], id: "seg-mid" } as ItineraryDraft["segments"][number];
  ctx.ui.getState().setImportDraft({
    ...draft,
    segments: [draft.segments[0], middle, draft.segments[1]] as ItineraryDraft["segments"],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-mid",
  });

  expect(result.ok).toBe(false);
  const ids = ctx.ui.getState().importSession?.draft?.segments.map((s) => s.id) ?? [];
  expect(ids).toEqual(["seg-0", "seg-mid", "seg-1"]);
  noRestCalled();
});

test("studio.itinerary.segment.setSpeed sets the draft segment speed, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const set = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-0",
    speed: 6.5,
  });
  expect(set.ok).toBe(true);
  expect(
    ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0")?.speed,
  ).toBe(6.5);

  const cleared = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-0",
    speed: null,
  });
  expect(cleared.ok).toBe(true);
  expect(
    ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0")?.speed,
  ).toBeNull();
  noRestCalled();
});

test("studio.itinerary.segment.setSpeed fails for a draft segment not in the draft", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "does-not-exist",
    speed: 5,
  });

  expect(result.ok).toBe(false);
  noRestCalled();
});

test("studio.itinerary.segment.setSpeed writes through to REST and patches the active segment's speed + rescaled duration", async () => {
  const bus = studioToolBus();
  // No draft → the resolver returns the RestSink, so the speed write hits the
  // backend (updateSegment with the new km/h speed).
  const ctx = makeCtx(["authenticated", "editor"]);
  // Seed the open itinerary with a segment carrying a base duration at its current
  // speed so the optimistic patch can rescale it: at 5 km/h the 3500 s base scales
  // to 3500 × 5 / 7 = 2500 s for the new 7 km/h speed (duration ∝ 1/speed). The
  // activity default (5 km/h from the catalog) resolves the base/target speeds.
  ctx.ui.getState().setActiveItinerary({
    activity_id: "activity-1",
    ascent: 0,
    count: { groups: 0, segments: 1, waypoints: 0 },
    created_at: new Date(0),
    created_by: { id: "u" },
    description: null,
    distance: 9000,
    groups: [],
    has_unpublished_changes: false,
    id: "itin-1",
    is_private: true,
    is_verified: false,
    name: "Persisted",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments: [
      {
        altitude_max: null,
        altitude_min: null,
        ascent: null,
        color: null,
        created_at: new Date(0),
        created_by: { id: "u" },
        descent: null,
        description: null,
        distance: 9000,
        duration: 3500,
        geojson: null,
        gradient_max: null,
        gradient_min: null,
        group_id: null,
        id: "seg-a",
        itinerary_id: "itin-1",
        mode: "directions",
        name: "seg-a",
        position: 0,
        revision: 1,
        road_access_info: null,
        slope_info: [],
        speed: 5,
        start_at: null,
        steps: [],
        surface_info: [],
        trail_difficulty_info: [],
        speed_info: [],
        way_type_info: [],
      },
    ],
    status: "draft",
    updated_at: new Date(0),
    waypoints: [],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
    speed: 7,
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(clientStub, "itin-1", "seg-a", {
    speed: 7,
  });

  // The optimistic patch landed the new speed AND a rescaled duration on the active
  // segment, so the elevation profile + duration stat update live before the
  // refetch reconciles them.
  const patched = ctx.ui
    .getState()
    .activeItinerary?.segments.find((segment) => segment.id === "seg-a");
  expect(patched?.speed).toBe(7);
  expect(patched?.duration).toBe(2500);
});

test("studio.itinerary.waypoint.rename mutates the draft waypoint, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: "Trailhead",
    waypointId: "wp-0",
  });

  const waypoint = ctx.ui.getState().importSession?.draft?.waypoints.find((w) => w.id === "wp-0");
  expect(waypoint?.name).toBe("Trailhead");
  noRestCalled();
});

test("studio.itinerary.waypoint.rename to null clears a draft point's name and refuses a draft point of interest's", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const nameOf = (id: string) =>
    ctx.ui.getState().importSession?.draft?.waypoints.find((w) => w.id === id)?.name;

  // The draft's first waypoint is a point, which may be unnamed: the draft holds the blank the
  // confirm sends as no name at all.
  expect(
    await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
      itineraryId: "itin-1",
      name: null,
      waypointId: "wp-0",
    }),
  ).toEqual({ ok: true, summary: "Cleared the name of draft waypoint wp-0." });
  expect(nameOf("wp-0")).toBe("");

  // Its second is a point of interest, which the confirm refuses unnamed.
  expect(
    await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
      itineraryId: "itin-1",
      name: null,
      waypointId: "wp-1",
    }),
  ).toMatchObject({ code: "invalid-input", ok: false });
  expect(nameOf("wp-1")).toBe("Summit");

  // A waypoint the draft does not hold is not found, whatever the name asked for.
  expect(
    await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
      itineraryId: "itin-1",
      name: null,
      waypointId: "wp-nowhere",
    }),
  ).toMatchObject({ code: "not-found", ok: false });
  noRestCalled();
});

test("studio.itinerary.waypoint.setIcon mutates the draft waypoint icon, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.setIcon", {
    icon: "camping",
    itineraryId: "itin-1",
    waypointId: "wp-0",
  });

  const waypoint = ctx.ui.getState().importSession?.draft?.waypoints.find((w) => w.id === "wp-0");
  expect(waypoint?.icon).toBe("camping");
  noRestCalled();
});

test("studio.itinerary.waypoint.remove drops the draft waypoint, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.confirm = async () => true;

  await bus.dispatch(ctx, "studio.itinerary.waypoint.remove", {
    itineraryId: "itin-1",
    waypointId: "wp-0",
  });

  const ids = ctx.ui.getState().importSession?.draft?.waypoints.map((w) => w.id) ?? [];
  expect(ids).toEqual(["wp-1"]);
  noRestCalled();
});

test("studio.itinerary.rename renames the draft itinerary on the session, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: "My import",
  });

  expect(ctx.ui.getState().importSession?.name).toBe("My import");
  noRestCalled();
});

test("studio.itinerary.segment.editCommit (directions) recomputes via the directions op and updates the draft candidate", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-0",
    vias: [
      [7, 46],
      [7.2, 46.2],
    ],
  });

  expect(result.ok).toBe(true);
  // The directions op routed the vias; analyzeGeometry was not touched.
  expect(dataSpies.directions).toHaveBeenCalledTimes(1);
  expect(dataSpies.analyzeGeometry).not.toHaveBeenCalled();
  // The routed geometry + metrics landed on the segment's directions candidate,
  // and the chosen mode followed the commit.
  const segment = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0");
  expect(segment?.mode).toBe("directions");
  // The candidate is the canonical single-level GeometryCollection: the routed
  // LineString PLUS a MultiPoint of the committed vias. Without that MultiPoint the
  // import confirm refuses the directions segment for too few waypoints, so this pins
  // both leaves.
  expect(segment?.directions?.geojson).toEqual({
    geometries: [
      {
        coordinates: [
          [7, 46],
          [7.2, 46.2],
        ],
        type: "LineString",
      },
      {
        coordinates: [
          [7, 46],
          [7.2, 46.2],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });
  expect(segment?.directions?.distance).toBe(4321);
  noRestCalled();
});

test("studio.itinerary.segment.editCommit (directions) stores the route's recomputed elevation + analysis on the candidate", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  // A 3D route carrying the elevation summary + surface/way-type/slope analysis the
  // Data API returns. The draft commit projects these through graphqlRouteToLiveRoute
  // onto the candidate so the saved draft segment keeps its ascent + the elevation
  // panel's profile at rest (matching a persisted edit), rather than dropping them.
  dataSpies.directions.mockResolvedValueOnce({
    routes: [
      {
        analysis: {
          advisories: {
            restrictedAccess: false,
            roadAccessInfo: [],
            tollway: false,
            tollwayInfo: [],
          },
          elevation: {
            altitude: { max: 1200, min: 1000 },
            ascent: 200,
            descent: 50,
            gradient: { max: 10, min: -5 },
          },
          elevations: [],
          slopeInfo: [{ fromIndex: 0, toIndex: 1, value: 8 }],
          speedInfo: [{ fromIndex: 0, toIndex: 1, value: 4.1 }],
          surfaceInfo: [{ fromIndex: 0, toIndex: 1, value: "ASPHALT" }],
          trailDifficultyInfo: [],
          wayTypeInfo: [{ fromIndex: 0, toIndex: 1, value: "PATH" }],
        },
        avoidance: "NOT_REQUESTED",
        distance: 4321,
        duration: 900,
        elevation: {
          altitude: { max: 1200, min: 1000 },
          ascent: 200,
          descent: 50,
          gradient: { max: 10, min: -5 },
        },
        geometry: {
          coordinates: [
            [7, 46, 1000],
            [7.2, 46.2, 1200],
          ],
          type: "LineString",
        },
        steps: [],
        summary: "Routed",
      },
    ],
  } satisfies DataSchema.DirectionsResult);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: null,
    mode: "directions",
    segmentId: "seg-0",
    vias: [
      [7, 46],
      [7.2, 46.2],
    ],
  });

  expect(result.ok).toBe(true);
  const segment = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0");
  // The elevation summary landed flattened onto the candidate (ascent is what the
  // row's at-rest metadata reads).
  expect(segment?.directions?.elevation?.ascent).toBe(200);
  expect(segment?.directions?.elevation?.altitudeMax).toBe(1200);
  // The analysis bands landed normalized to the snake_case indices + REST enum
  // strings the persisted segment carries.
  expect(segment?.directions?.analysis?.surfaceInfo).toEqual([
    { from_index: 0, to_index: 1, value: "asphalt" },
  ]);
  expect(segment?.directions?.analysis?.wayTypeInfo).toEqual([
    { from_index: 0, to_index: 1, value: "path" },
  ]);
  noRestCalled();
});

test("studio.itinerary.segment.editCommit with a null itineraryId parses and routes to the DraftSink", async () => {
  // Importing into an empty studio leaves activeItinerary null, so the live edit
  // builds the commit input with itineraryId: null (activeItinerary?.id ?? null).
  // The schema must accept null (not merely absence) or the bus safeParse fails
  // and the draft edit is silently dropped. With a draft open the commit still
  // routes to the DraftSink, which keys on the segment's client id and ignores the
  // null scope.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: null,
    mode: "directions",
    segmentId: "seg-0",
    vias: [
      [7, 46],
      [7.2, 46.2],
    ],
  });

  expect(result.ok).toBe(true);
  // The DraftSink ran: the directions op recomputed the candidate onto the draft
  // segment and no REST write fired despite the null scope.
  expect(dataSpies.directions).toHaveBeenCalledTimes(1);
  const segment = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-0");
  expect(segment?.mode).toBe("directions");
  // Same canonical collection on the null-scope draft path: routed LineString plus
  // the vias MultiPoint, so confirm finds the two waypoints it requires.
  expect(segment?.directions?.geojson).toEqual({
    geometries: [
      {
        coordinates: [
          [7, 46],
          [7.2, 46.2],
        ],
        type: "LineString",
      },
      {
        coordinates: [
          [7, 46],
          [7.2, 46.2],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });
  noRestCalled();
});

test("studio.itinerary.segment.editCommit (linestring) recomputes via analyzeGeometry and updates the draft candidate", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const line: [number, number][] = [
    [6.1, 45.1],
    [6.15, 45.15],
    [6.2, 45.2],
  ];
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    line,
    mode: "linestring",
    segmentId: "seg-1",
  });

  expect(result.ok).toBe(true);
  // The freehand line was analyzed; the directions op was not touched.
  expect(dataSpies.analyzeGeometry).toHaveBeenCalledTimes(1);
  expect(dataSpies.directions).not.toHaveBeenCalled();
  const segment = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-1");
  expect(segment?.mode).toBe("linestring");
  // The linestring candidate is wrapped in the canonical single-level
  // GeometryCollection too (an unedited linestring is already one), so an edited
  // segment is indistinguishable from an unedited one on the wire.
  expect(segment?.linestring.geojson).toMatchObject({ type: "GeometryCollection" });
  noRestCalled();
});

test("a freehand commit over a staged draft stores the analysed line, its distance, its duration, its elevation and its bands", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  // A drawn line along a meridian, a hundredth of a degree long: about 1112 m.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    line: [
      [6, 45],
      [6, 45.01],
    ],
    mode: "linestring",
    segmentId: "seg-1",
  });

  expect(result.ok).toBe(true);
  const candidate = ctx.ui
    .getState()
    .importSession?.draft?.segments.find((s) => s.id === "seg-1")?.linestring;
  expect(candidate?.duration).toBe(1800);
  expect(candidate?.distance).toBeGreaterThan(1100);
  expect(candidate?.distance).toBeLessThan(1125);
  expect(candidate?.ascent).toBe(120);
  expect(candidate?.descent).toBe(80);
  expect(candidate?.elevation).not.toBeNull();
  expect(candidate?.analysis?.surfaceInfo).toHaveLength(1);
  // The stored line is the analysed one: densified along the drawn arc, each vertex with its
  // altitude.
  const lines = extractLines(candidate?.geojson);
  expect(lines).toHaveLength(1);
  const coordinates = lines[0]?.coordinates ?? [];
  expect(coordinates.length).toBeGreaterThan(2);
  expect(coordinates.every((position) => position.length === 3)).toBe(true);
  expect(coordinates[0]).toEqual([6, 45, 1000]);
});

test("a freehand commit over a staged draft of a dense track stores a line within the positions a confirm takes", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  // 9,003 vertices over some 450 km: densified within its whole sample budget, the line would
  // hold more positions than a confirm takes for a segment, and the confirm would refuse it.
  const line = zigzagThenLongEdges(9000, 3, 65_000);
  expect(
    densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, profileSampleCap(lineLengthMeters(line)))
      .length,
  ).toBeGreaterThan(MAX_SEGMENT_POSITIONS);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    line,
    mode: "linestring",
    segmentId: "seg-1",
  });

  expect(result.ok).toBe(true);
  const candidate = ctx.ui
    .getState()
    .importSession?.draft?.segments.find((s) => s.id === "seg-1")?.linestring;
  const coordinates = extractLines(candidate?.geojson)[0]?.coordinates ?? [];
  // Still densified, every drawn vertex kept in order, and within the ceiling.
  expect(coordinates.length).toBeGreaterThan(line.length);
  expect(coordinates.length).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
  expect(
    keepsInOrder(
      coordinates.map((position) => position.slice(0, 2)),
      line,
    ),
  ).toBe(true);
});

test("a freehand commit over a staged draft whose analysis is refused answers the refusal's own code and keeps the segment", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const before = ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-1");
  // A refusal the agreement answers reaches the bus as thrown, so the status table and a
  // host's recognizers classify it rather than reading it as a fault of the studio.
  dataSpies.analyzeGeometry.mockRejectedValueOnce(
    Object.assign(new Error("the analysis is not part of the agreement"), { status: 402 }),
  );

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    line: [
      [6, 45],
      [6, 45.01],
    ],
    mode: "linestring",
    segmentId: "seg-1",
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(ctx.ui.getState().importSession?.draft?.segments.find((s) => s.id === "seg-1")).toBe(
    before,
  );
});

test("a from-scratch editCommit (no segmentId, with name + color) POSTs createSegment carrying the color", async () => {
  const bus = studioToolBus();
  // No import draft → resolveMutationSink returns the RestSink, so the create
  // writes through to the backend.
  const ctx = makeCtx(["authenticated", "editor"]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    color: "#fa5252",
    itineraryId: "itin-1",
    mode: "directions",
    name: "Segment #1",
    vias: [
      [7, 46],
      [7.2, 46.2],
    ],
  });

  expect(result.ok).toBe(true);
  // The absent segmentId routes to the create branch; the lively color the segment
  // was drawn in rides the POST so the new segment persists it.
  expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
  expect(apiSpies.createSegment).toHaveBeenCalledWith(
    clientStub,
    "itin-1",
    expect.objectContaining({
      color: "#fa5252",
      mode: "directions",
      name: "Segment #1",
    }),
  );
});

test("an existing editCommit (with segmentId) PUTs updateSegment with the geometry and no color", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [7, 46],
      [7.2, 46.2],
    ],
  });

  expect(result.ok).toBe(true);
  // The present segmentId routes to the update branch; the geometry update carries
  // the routed geojson but never a color (recolor is its own tool).
  expect(apiSpies.updateSegment).toHaveBeenCalledTimes(1);
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(
    clientStub,
    "itin-1",
    "seg-a",
    expect.objectContaining({ geojson: expect.anything() }),
  );
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(
    clientStub,
    "itin-1",
    "seg-a",
    expect.not.objectContaining({ color: expect.anything() }),
  );
});

test("studio.itinerary.waypoint.editCommit writes the draft attributes onto the draft waypoint, not REST", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  // Arm an update-intent waypoint session keyed on the draft waypoint, seeded at
  // a new position with a new icon/name: the same flow the editor's "Move on
  // map" drives, only the commit lands on the draft.
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#fa5252",
    initialIcon: "camping",
    initialLngLat: [6.5, 45.5],
    initialName: "Bivouac",
    intent: "update",
    mode: "point",
    waypointId: "wp-0",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-0",
  });

  expect(result.ok).toBe(true);
  const waypoint = ctx.ui.getState().importSession?.draft?.waypoints.find((w) => w.id === "wp-0");
  expect(waypoint?.name).toBe("Bivouac");
  expect(waypoint?.icon).toBe("camping");
  expect(waypoint?.geojson).toEqual({ coordinates: [6.5, 45.5], type: "Point" });
  noRestCalled();
});

test("a blank name on a draft editCommit keeps a poi's name and leaves a point unnamed", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const commitBlank = async (waypointId: string, lngLat: [number, number]) => {
    ctx.ui.getState().beginWaypointEdit({
      initialColor: "#fa5252",
      initialIcon: "flag",
      initialLngLat: lngLat,
      initialName: "  ",
      intent: "update",
      mode: "point",
      waypointId,
    });

    return bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
      itineraryId: "itin-1",
      waypointId,
    });
  };

  // wp-1 is a point of interest, which is never unnamed: the edit keeps "Summit".
  expect((await commitBlank("wp-1", [6.2, 45.2])).ok).toBe(true);
  // wp-0 is a plain point, which may be unnamed: the blank is taken.
  expect((await commitBlank("wp-0", [6, 45])).ok).toBe(true);

  const waypoints = ctx.ui.getState().importSession?.draft?.waypoints ?? [];
  expect(waypoints.find((w) => w.id === "wp-1")?.name).toBe("Summit");
  expect(waypoints.find((w) => w.id === "wp-0")?.name.trim()).toBe("");
  noRestCalled();
});

test("resolveMutationSink returns the RestSink with no draft and the DraftSink for an import draft", () => {
  // No draft open → the persisted path; an open import draft → the in-memory path.
  // This is the branch every editor mutation tool routes its persistence through.
  expect(resolveMutationSink(makeCtx(["authenticated", "editor"]))).toBe(restSink);
  expect(resolveMutationSink(makeCtx(["authenticated", "editor"], { withDraft: true }))).toBe(
    draftSink,
  );
});

test("resolveMutationSink returns the DraftSink when a SUGGEST draft is active", () => {
  // A suggest draft whose surface shows answers for the editor as an import's does, so the
  // same editor mutation tools redirect to the DraftSink.
  const ctx = makeCtx(["authenticated", "editor"]);
  ctx.ui.getState().openSuggest();
  ctx.ui.getState().setSuggestDraft(makeDraft());
  ctx.ui.getState().setOpenContent("suggest");

  expect(resolveMutationSink(ctx)).toBe(draftSink);
});

test("a draft edit on a SUGGEST draft mutates the suggest session's draft, not REST", async () => {
  // With a suggest draft on screen the SAME rename tool routes to the DraftSink and
  // writes the suggest session's draft, never the backend.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);
  ctx.ui.getState().openSuggest();
  ctx.ui.getState().setSuggestDraft(makeDraft());
  ctx.ui.getState().setOpenContent("suggest");

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Renamed climb",
    segmentId: "seg-0",
  });

  expect(result.ok).toBe(true);
  const segment = ctx.ui.getState().suggestSession?.draft?.segments.find((s) => s.id === "seg-0");
  expect(segment?.name).toBe("Renamed climb");
  noRestCalled();
});

test("a draft mutation evicts nothing: the draft is store state, not server state", async () => {
  // The property the two sinks divide on. The DraftSink edits an import session that lives
  // entirely in the UI store: no request goes out, so there is no server read to make stale.
  // An eviction here would refetch the PERSISTED itinerary and reconcile the editor onto it,
  // discarding the draft the user is composing.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Renamed climb",
    segmentId: "seg-0",
  });
  await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#ff0000",
    itineraryId: "itin-1",
    segmentId: "seg-0",
  });

  expect(ctx.cache.invalidated).toEqual([]);
  expect(ctx.cache.written).toEqual([]);
  noRestCalled();
});

test("the persisted path DOES evict, which is what makes the case above a property", async () => {
  // The control. Without it, an assertion that a draft mutation evicts nothing would also pass
  // on a cache seam that had stopped being wired at all.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);

  await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Renamed climb",
    segmentId: "seg-0",
  });

  expect(ctx.cache.invalidated).not.toEqual([]);
});

/** The code a result refuses under, for a table of refusals read side by side. */
const codeOf = (result: { code?: string | undefined; ok: boolean }): string =>
  result.ok ? "(ok)" : (result.code ?? "(no code)");

test("every refusal of the draft sink names its cause by a code", async () => {
  // A refusal's `error` is narration for a model and a log. Its code is the one thing a surface
  // can word for a reader, so a refusal without one reaches them as "something went wrong".
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const scope = { itineraryId: "itin-1" };
  const coordinates = [
    [7, 46],
    [7.2, 46.2],
  ];
  const waypoint = {
    ...scope,
    color: "#fa5252",
    geojson: { coordinates: [6.5, 45.5], type: "Point" as const },
    icon: "camping" as const,
    mode: "point" as const,
    name: "Bivouac",
  };

  const longer = makeCtx(["authenticated", "editor"], { withDraft: true });
  const draft = makeDraft();
  const [head, tail] = draft.segments;
  if (!head || !tail) throw new Error("the draft fixture holds two segments");
  longer.ui.getState().setImportDraft({
    ...draft,
    segments: [head, { ...head, id: "seg-mid" }, tail],
  });

  expect({
    "commit a from-scratch segment into a gap": codeOf(
      await draftSink.commitSegment(ctx, {
        ...scope,
        coordinates,
        insertBefore: { segmentId: "seg-1" },
        mode: "directions",
        name: "New",
      }),
    ),
    "commit a segment the draft lacks": codeOf(
      await draftSink.commitSegment(ctx, {
        ...scope,
        coordinates,
        mode: "linestring",
        segmentId: "seg-nowhere",
      }),
    ),
    "commit a waypoint the draft lacks": codeOf(
      await draftSink.commitWaypoint(ctx, {
        ...waypoint,
        intent: "update",
        waypointId: "wp-nowhere",
      }),
    ),
    "recolor a segment the draft lacks": codeOf(
      await draftSink.recolorSegment(ctx, { ...scope, color: "#fa5252", segmentId: "seg-nowhere" }),
    ),
    "recolor a waypoint": codeOf(
      await draftSink.recolorWaypoint(ctx, { ...scope, color: "#fa5252", waypointId: "wp-0" }),
    ),
    "remove a segment the draft lacks": codeOf(
      await draftSink.removeSegment(ctx, { ...scope, segmentId: "seg-nowhere" }),
    ),
    "remove a waypoint the draft lacks": codeOf(
      await draftSink.removeWaypoint(ctx, { ...scope, waypointId: "wp-nowhere" }),
    ),
    "remove an interior segment": codeOf(
      await draftSink.removeSegment(longer, { ...scope, segmentId: "seg-mid" }),
    ),
    "rename a segment the draft lacks": codeOf(
      await draftSink.renameSegment(ctx, { ...scope, name: "Renamed", segmentId: "seg-nowhere" }),
    ),
    "rename a waypoint the draft lacks": codeOf(
      await draftSink.renameWaypoint(ctx, { ...scope, name: "Renamed", waypointId: "wp-nowhere" }),
    ),
    "set a waypoint's details": codeOf(
      await draftSink.setWaypointDetails(ctx, {
        ...scope,
        details: { description: "A spring" },
        waypointId: "wp-0",
      }),
    ),
    "set the icon of a waypoint the draft lacks": codeOf(
      await draftSink.setWaypointIcon(ctx, { ...scope, icon: "camping", waypointId: "wp-nowhere" }),
    ),
    "set the speed of a segment the draft lacks": codeOf(
      await draftSink.setSegmentSpeed(ctx, { ...scope, segmentId: "seg-nowhere", speed: 5 }),
    ),
  }).toEqual({
    // A verb that has a persisted target alone, asked for while a draft owns the editor.
    // A draft's chain takes a new segment at its tail alone.
    "commit a from-scratch segment into a gap": "draft-open",
    "commit a segment the draft lacks": "not-found",
    "commit a waypoint the draft lacks": "not-found",
    "recolor a segment the draft lacks": "not-found",
    "recolor a waypoint": "draft-open",
    "remove a segment the draft lacks": "not-found",
    "remove a waypoint the draft lacks": "not-found",
    // The chain-shape refusal, under the code the persisted delete answers it with.
    "remove an interior segment": "conflict",
    "rename a segment the draft lacks": "not-found",
    "rename a waypoint the draft lacks": "not-found",
    "set a waypoint's details": "draft-open",
    "set the icon of a waypoint the draft lacks": "not-found",
    "set the speed of a segment the draft lacks": "not-found",
  });
  noRestCalled();
});

test("a waypoint created over a staged draft joins the draft under the id its payload carries, and nothing is persisted", async () => {
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const before = ctx.ui.getState().importSession?.draft?.waypoints.length ?? 0;

  const result = await draftSink.commitWaypoint(ctx, {
    color: "#fa5252",
    geojson: { coordinates: [6.5, 45.5], type: "Point" },
    icon: "camping",
    intent: "create",
    itineraryId: "",
    mode: "poi",
    name: "Bivouac",
    waypointId: "wp-drawn",
  });

  const waypoints = ctx.ui.getState().importSession?.draft?.waypoints ?? [];
  const added = waypoints.at(-1);
  expect(result).toMatchObject({ ok: true });
  expect(waypoints).toHaveLength(before + 1);
  expect(added).toMatchObject({
    geojson: { coordinates: [6.5, 45.5], type: "Point" },
    icon: "camping",
    mode: "poi",
    name: "Bivouac",
  });
  // The verb minted the id once through the ids seam; the draft keeps it rather than minting again.
  expect(added?.id).toBe("wp-drawn");
  expect(sinkCreatedWaypoint(result)).toMatchObject({ id: added?.id, name: "Bivouac" });
  noRestCalled();
});

test("a routed segment drawn from scratch over a draft is appended to the draft's chain, and nothing is persisted", async () => {
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const result = await draftSink.commitSegment(ctx, {
    color: "#2f9e44",
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "",
    mode: "directions",
    name: "Segment #3",
  });

  expect(result).toEqual({ ok: true, summary: "Added draft segment “Segment #3”." });
  const segments = ctx.ui.getState().importSession?.draft?.segments ?? [];
  expect(segments.map((segment) => segment.name)).toEqual(["Climb", "Descent", "Segment #3"]);
  const appended = segments.at(-1);
  expect(appended).toMatchObject({
    color: "#2f9e44",
    // The routed line, with the vias it was routed through beside it.
    directions: { distance: 4321, duration: 900, mode: "directions" },
    // The same routed line as a freehand one, so a switch of engine still draws a geometry.
    linestring: { distance: 4321, mode: "linestring" },
    mode: "directions",
    recommendationReason: null,
    snapLocked: false,
    speed: null,
  });
  expect(appended?.linestring.geojson).toEqual({
    geometries: [
      {
        coordinates: [
          [7, 46],
          [7.2, 46.2],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });
  // An id of its own, which no row of the draft holds.
  expect(new Set(segments.map((segment) => segment.id)).size).toBe(3);
  // The handler reads what the commit appended beside its answer, as it reads a created segment.
  expect(sinkCreatedSegment(result)).toMatchObject({ id: appended?.id, name: "Segment #3" });
  expect(dataSpies.directions).toHaveBeenCalledOnce();
  noRestCalled();
});

test("a routed segment drawn from scratch over a draft along a route past the ceiling holds it fitted as its freehand candidate", async () => {
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  // 12,000 positions, two straight legs meeting at a corner: more than a freehand confirm takes.
  const route = cornerRoute(6000);
  expect(route.length).toBeGreaterThan(MAX_SEGMENT_POSITIONS);
  const answer = routedDirectionsResult();
  const [routed] = answer.routes;
  if (!routed) {
    throw new Error("the directions fixture answers no route");
  }
  dataSpies.directions.mockResolvedValueOnce({
    routes: [{ ...routed, geometry: { coordinates: route, type: "LineString" } }],
  });

  const result = await draftSink.commitSegment(ctx, {
    coordinates: [
      [6, 45],
      [6.05999, 45.06],
    ],
    itineraryId: "",
    mode: "directions",
    name: "Segment #3",
  });

  expect(result.ok).toBe(true);
  const draft = ctx.ui.getState().importSession?.draft;
  const appended = draft?.segments.at(-1);
  // The routed candidate holds the whole route, which a routed confirm accepts at any length.
  expect(extractLines(appended?.directions?.geojson)[0]?.coordinates).toHaveLength(12_000);
  // The freehand one holds its ends and its corner, the route's own positions.
  expect(extractLines(appended?.linestring.geojson)[0]?.coordinates).toEqual([
    route[0],
    route[5999],
    route[11_999],
  ]);

  // Switched to freehand, the draft confirms within the positions a confirm takes.
  if (!draft) {
    throw new Error("the draft closed");
  }
  const switched: ItineraryDraft = {
    ...draft,
    segments: draft.segments.map((segment) =>
      segment.id === appended?.id ? { ...segment, mode: "linestring" } : segment,
    ),
  };
  const sent = draftToConfirmParams(switched, {
    activityId: "activity-1",
    isPrivate: false,
    name: "Imported",
  }).segments.at(-1);
  const positions = extractLines(sent?.geojson).flatMap((line) => line.coordinates);
  expect(sent?.mode).toBe("linestring");
  expect(positions.length).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
  expect(positions[0]).toEqual(route[0]);
  expect(positions.at(-1)).toEqual(route.at(-1));
  noRestCalled();
});

test("a freehand segment drawn from scratch over a draft is appended with its line and no routed candidate", async () => {
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  const result = await draftSink.commitSegment(ctx, {
    coordinates: [
      [6.2, 45.2],
      [6.3, 45.3],
    ],
    itineraryId: "",
    mode: "linestring",
    name: "Segment #3",
  });

  expect(result.ok).toBe(true);
  const appended = ctx.ui.getState().importSession?.draft?.segments.at(-1);
  expect(appended).toMatchObject({
    // No colour named: the confirm then leaves it out, and the server takes the activity's.
    color: "",
    directions: null,
    linestring: { mode: "linestring" },
    mode: "linestring",
    name: "Segment #3",
  });
  // The line it holds is the analysed one: the drawn ends, with their altitudes.
  const coordinates = extractLines(appended?.linestring.geojson)[0]?.coordinates ?? [];
  expect(coordinates[0]).toEqual([6.2, 45.2, 1000]);
  expect(coordinates.at(-1)?.slice(0, 2)).toEqual([6.3, 45.3]);
  expect(appended?.linestring.duration).toBe(1800);
  expect(dataSpies.analyzeGeometry).toHaveBeenCalledOnce();
  noRestCalled();
});

test("a segment drawn from scratch over a draft with no name is refused before a request is built", async () => {
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });

  expect(
    await draftSink.commitSegment(ctx, {
      coordinates: [
        [7, 46],
        [7.2, 46.2],
      ],
      itineraryId: "",
      mode: "directions",
    }),
  ).toEqual({
    code: "invalid-input",
    error: "commit segment edit: a new segment needs a name",
    ok: false,
  });
  expect(dataSpies.directions).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession?.draft?.segments).toHaveLength(2);
});

test("studio.itinerary.segment.insertBegin anchored on a draft's last segment opens an append over the draft, and its commit lands on the draft", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeCtx(["authenticated", "editor"], { withDraft: true }), bus };

  // No itinerary stands behind the draft, so none is named.
  const begun = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-1",
    itineraryId: null,
    mode: "linestring",
  });

  expect(begun.ok).toBe(true);
  const session = ctx.ui.getState().segmentEditSession;
  expect(session).toMatchObject({
    // The next default name after the segments the draft's chain holds.
    draftName: "Segment #3",
    insertAnchor: { afterSegmentId: "seg-1" },
    mode: "linestring",
    // The end of the draft's last segment, as the pin and as the one seed.
    pinnedEnd: null,
    pinnedStart: [6.2, 45.2],
    seedVias: [[6.2, 45.2]],
  });
  // A colour distinct from the one it continues, and an id no row of the draft holds.
  expect(session?.draftColor).toMatch(/^#[0-9a-f]{6}$/);
  expect(session?.draftColor).not.toBe("#e8590c");
  expect(["seg-0", "seg-1"]).not.toContain(session?.segmentId);

  const saved = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    color: session?.draftColor ?? undefined,
    itineraryId: null,
    line: [
      [6.2, 45.2],
      [6.3, 45.3],
    ],
    mode: "linestring",
    name: "Segment #3",
  });

  expect(saved).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().importSession?.draft?.segments.map((segment) => segment.name)).toEqual([
    "Climb",
    "Descent",
    "Segment #3",
  ]);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  noRestCalled();
});

test.each([
  ["a segment that is not the draft's last", "seg-0"],
  ["the head, while the draft holds a segment", null],
  ["a segment the draft does not hold", "seg-nowhere"],
])(
  "studio.itinerary.segment.insertBegin over a draft, anchored on %s, answers draft-open and arms nothing",
  async (_title, afterSegmentId) => {
    const bus = studioToolBus();
    const ctx = { ...makeCtx(["authenticated", "editor"], { withDraft: true }), bus };

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
      afterSegmentId,
      itineraryId: null,
      mode: "linestring",
    });

    // A draft's chain is reshaped by its own controls: the one draw it takes is an append.
    expect(result).toMatchObject({ code: "draft-open", ok: false });
    expect(ctx.ui.getState().segmentEditSession).toBeNull();
  },
);

test("studio.itinerary.segment.insertBegin that names no itinerary, with no draft showing, answers not-found", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeCtx(["authenticated", "editor"]), bus };

  expect(
    await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
      afterSegmentId: null,
      itineraryId: null,
      mode: "linestring",
    }),
  ).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.insertBegin on a null anchor over a draft that holds no segment opens its first, with nothing pinned", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeCtx(["authenticated", "editor"], { withDraft: true }), bus };
  ctx.ui.getState().setImportDraft({ ...makeDraft(), segments: [] });

  const begun = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: null,
    itineraryId: null,
    mode: "linestring",
  });

  expect(begun.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toMatchObject({
    draftName: "Segment #1",
    insertAnchor: { afterSegmentId: null },
    pinnedEnd: null,
    pinnedStart: null,
    seedVias: [],
  });

  const saved = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: null,
    line: [
      [6.2, 45.2],
      [6.3, 45.3],
    ],
    mode: "linestring",
    name: "Segment #1",
  });

  expect(saved).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().importSession?.draft?.segments.map((segment) => segment.name)).toEqual([
    "Segment #1",
  ]);
  noRestCalled();
});

test("an append whose draft lost its last segment while the recompute was out lands nowhere", async () => {
  const bus = studioToolBus();
  const ctx = {
    ...makeCtx(["authenticated", "editor"], { withDraft: true }),
    bus,
    confirm: async (): Promise<boolean> => true,
  };
  const begun = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-1",
    itineraryId: null,
    mode: "linestring",
  });
  expect(begun.ok).toBe(true);

  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  dataSpies.analyzeGeometry.mockImplementationOnce(async (input) => {
    await held;

    return analyzedLine(input);
  });

  const saving = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: null,
    line: [
      [6.2, 45.2],
      [6.3, 45.3],
    ],
    mode: "linestring",
    name: "Segment #3",
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  // The reader removes the draft's last segment while the recompute is out.
  const removed = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "",
    segmentId: "seg-1",
  });
  release();
  const saved = await saving;

  expect(removed.ok).toBe(true);
  // The draw was pinned to the end of the segment that is gone, so it lands nowhere: the draft
  // keeps the chain its reader left, and the commit says so.
  expect(saved).toMatchObject({ code: "not-found", ok: false });
  expect({
    names: ctx.ui.getState().importSession?.draft?.segments.map((segment) => segment.name),
    session: ctx.ui.getState().segmentEditSession !== null,
  }).toEqual({ names: ["Climb"], session: true });
});

test("a draft append whose tail stood through the recompute lands, a rename of that tail made meanwhile kept", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeCtx(["authenticated", "editor"], { withDraft: true }), bus };
  await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-1",
    itineraryId: null,
    mode: "linestring",
  });

  const saving = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: null,
    line: [
      [6.2, 45.2],
      [6.3, 45.3],
    ],
    mode: "linestring",
    name: "Segment #3",
  });
  const renamed = await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "",
    name: "Way down",
    segmentId: "seg-1",
  });
  const saved = await saving;

  expect({
    names: ctx.ui.getState().importSession?.draft?.segments.map((segment) => segment.name),
    renamed: renamed.ok,
    saved: saved.ok,
  }).toEqual({ names: ["Climb", "Way down", "Segment #3"], renamed: true, saved: true });
});

test("a from-scratch commit with no name is refused before a request is built", async () => {
  const ctx = makeCtx(["authenticated", "editor"]);
  const commit = {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions" as const,
  };

  // The refusal says what is missing and states no bound: a display name's bounds have one
  // statement, displayNameSchema, and a figure written here would be a second.
  const refusal = {
    code: "invalid-input",
    error: "commit segment edit: a new segment needs a name",
    ok: false,
  };

  expect(await restSink.commitSegment(ctx, commit)).toEqual(refusal);
  expect(
    await restSink.commitSegment(ctx, { ...commit, insertBefore: { segmentId: "seg-a" } }),
  ).toEqual(refusal);
  noRestCalled();
});

/** Holds the directions op open, so a test can dispatch while a draft commit waits on it. */
const heldDirections = () => {
  let answer: (result: DataSchema.DirectionsResult) => void = () => undefined;
  dataSpies.directions.mockImplementationOnce(
    () =>
      new Promise<DataSchema.DirectionsResult>((resolve) => {
        answer = resolve;
      }),
  );

  return { answer: () => answer(routedDirectionsResult()) };
};

const directionsCommit = {
  itineraryId: "itin-1",
  mode: "directions" as const,
  segmentId: "seg-0",
  vias: [
    [7, 46],
    [7.2, 46.2],
  ] as [number, number][],
};

test("a draft commit lands on the draft the store holds when its route answers", async () => {
  // The route is a request, and the draft goes on being edited while it is out. The commit
  // replaces its one segment in the draft as it stands when the answer lands: an edit made
  // meanwhile, to another entity or to the segment itself, is kept.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.confirm = async () => true;
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));

  const meanwhile = [
    await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
      itineraryId: "itin-1",
      name: "Renamed meanwhile",
      segmentId: "seg-1",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
      color: "#2f9e44",
      itineraryId: "itin-1",
      segmentId: "seg-0",
    }),
    await bus.dispatch(ctx, "studio.itinerary.waypoint.remove", {
      itineraryId: "itin-1",
      waypointId: "wp-0",
    }),
  ];
  directions.answer();

  expect(meanwhile.map((result) => result.ok)).toEqual([true, true, true]);
  expect((await commit).ok).toBe(true);

  const draft = ctx.ui.getState().importSession?.draft;
  expect(draft?.segments.map((segment) => segment.name)).toEqual(["Climb", "Renamed meanwhile"]);
  expect(draft?.segments[0]).toMatchObject({ color: "#2f9e44", mode: "directions" });
  expect(draft?.segments[0]?.directions?.distance).toBe(4321);
  expect(draft?.waypoints.map((waypoint) => waypoint.id)).toEqual(["wp-1"]);
  noRestCalled();
});

test("a draft commit keeps an edit of its own segment in a draft of that one segment", async () => {
  // A single track imports as one segment and no waypoint, so one edit of that segment leaves
  // the draft holding no entity it held before the request. It is the same working copy still.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const whole = makeDraft();
  ctx.ui
    .getState()
    .setImportDraft({ ...whole, segments: whole.segments.slice(0, 1), waypoints: [] });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));

  const meanwhile = [
    await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
      color: "#2f9e44",
      itineraryId: "itin-1",
      segmentId: "seg-0",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
      itineraryId: "itin-1",
      name: "Renamed meanwhile",
      segmentId: "seg-0",
    }),
  ];
  directions.answer();

  expect(meanwhile.map((result) => result.ok)).toEqual([true, true]);
  expect(await commit).toMatchObject({ ok: true });

  const draft = ctx.ui.getState().importSession?.draft;
  expect(draft?.segments).toHaveLength(1);
  expect(draft?.segments[0]).toMatchObject({
    color: "#2f9e44",
    mode: "directions",
    name: "Renamed meanwhile",
  });
  expect(draft?.segments[0]?.directions?.distance).toBe(4321);
  noRestCalled();
});

test("a draft commit lands on a draft a writer other than the sink edited meanwhile", async () => {
  // The store's own mutator replaces the draft and the one segment it changes, and the sink is
  // told nothing. The entities the two drafts share say they are one working copy.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));
  ctx.ui.getState().setActiveDraftSegmentSpeed("seg-0", 7);
  directions.answer();

  expect(await commit).toMatchObject({ ok: true });

  const draft = ctx.ui.getState().importSession?.draft;
  expect(draft?.segments[0]).toMatchObject({ mode: "directions", speed: 7 });
  expect(draft?.segments[0]?.directions?.distance).toBe(4321);
  noRestCalled();
});

test("a draft commit lands on a draft whose every entity a writer other than the sink replaced meanwhile", async () => {
  // A write over every segment and waypoint leaves no object the two drafts share. The session
  // still names the one working copy, and that is what the commit is held to.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));
  const held = ctx.ui.getState().importSession?.draft;
  ctx.ui.getState().setImportDraft(
    held
      ? {
          ...held,
          segments: held.segments.map((segment) => ({ ...segment, speed: 7 })),
          waypoints: held.waypoints.map((waypoint) => ({ ...waypoint })),
        }
      : null,
  );
  directions.answer();

  expect(await commit).toMatchObject({ ok: true });

  const draft = ctx.ui.getState().importSession?.draft;
  expect(draft?.segments.map((segment) => segment.speed)).toEqual(draft?.segments.map(() => 7));
  expect(draft?.segments[0]?.directions?.distance).toBe(4321);
  noRestCalled();
});

test("a draft commit writes nothing into a draft staged again from the same preview", async () => {
  // A preview read again stages a new working copy in the session that stays open: the same
  // session, another draft, and positional ids that match the first one's.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));
  // The first draft's own objects, staged as a new working copy: nothing but the session's
  // identity tells the two apart.
  const restaged = ctx.ui.getState().importSession?.draft ?? makeDraft();
  ctx.ui.getState().stageImportDraft(restaged);
  directions.answer();

  expect(await commit).toMatchObject({ code: "conflict", ok: false });
  expect(ctx.ui.getState().importSession?.draft).toBe(restaged);
});

test("a draft commit writes nothing once its draft is closed", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));
  ctx.ui.getState().closeImport();
  directions.answer();

  expect(await commit).toMatchObject({ code: "no-session", ok: false });
  expect(ctx.ui.getState().importSession).toBeNull();
});

test("a draft commit whose route answers while the draft's own commit is out writes nothing", async () => {
  // The draft's commit sent the draft as it stood, and closes the session as it lands.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));
  const sent = ctx.ui.getState().importSession?.draft;
  ctx.ui.getState().reserveEditor({ kind: "create", session: "import" });
  directions.answer();

  expect(await commit).toMatchObject({ code: "conflict", ok: false });
  expect(ctx.ui.getState().importSession?.draft).toBe(sent);
  noRestCalled();
});

test("a draft commit writes nothing into a draft that took the place of its own", async () => {
  // A draft's ids are positions, so the draft of a second import holds a segment of the same id.
  // The candidate was routed for the first draft's segment and is no answer about this one.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  const directions = heldDirections();

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", directionsCommit);
  await vi.waitFor(() => expect(dataSpies.directions).toHaveBeenCalledTimes(1));
  ctx.ui.getState().closeImport();
  ctx.ui.getState().openImport("gpx");
  const replacement = makeDraft();
  ctx.ui.getState().setImportDraft(replacement);
  directions.answer();

  expect(await commit).toMatchObject({ code: "conflict", ok: false });
  expect(ctx.ui.getState().importSession?.draft).toBe(replacement);
});

test("a draft waypoint commit writes the members a draft waypoint has, and no color", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#fa5252",
    initialIcon: "camping",
    initialLngLat: [6.5, 45.5],
    initialName: "Bivouac",
    intent: "update",
    mode: "point",
    waypointId: "wp-0",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-0",
  });

  expect(result.ok).toBe(true);
  // The draft waypoint has no color: its marker takes the activity's tint until the confirm
  // persists it, and the recolor verb of this sink refuses for that reason.
  expect(ctx.ui.getState().importSession?.draft?.waypoints[0]).toEqual({
    geojson: { coordinates: [6.5, 45.5], type: "Point" },
    icon: "camping",
    id: "wp-0",
    mode: "point",
    name: "Bivouac",
  });
});

test("a blank name committed for a saved waypoint clears a point's name and keeps a point of interest's", async () => {
  // One rule for both sinks: a point may be unnamed, so a name left blank clears it (the wire's
  // null), and a point of interest is never unnamed, so the write leaves its name out.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary({
    ...itinerary,
    waypoints: itinerary.waypoints.map((waypoint) =>
      waypoint.id === "wp-a" ? { ...waypoint, mode: "point" as const } : waypoint,
    ),
  });
  const commitBlank = async (waypointId: string) => {
    ctx.ui.getState().beginWaypointEdit({
      initialColor: "#fa5252",
      initialIcon: "flag",
      initialLngLat: [6, 45],
      initialName: "  ",
      intent: "update",
      mode: "point",
      waypointId,
    });

    return bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
      itineraryId: "itin-1",
      waypointId,
    });
  };

  expect((await commitBlank("wp-a")).ok).toBe(true);
  expect((await commitBlank("wp-b")).ok).toBe(true);

  // The spy is declared with no parameter, so its calls are read as the lists they are: the
  // client, the itinerary id, the waypoint id, then the params.
  const calls: unknown[][] = apiSpies.updateWaypoint.mock.calls;
  const sent = (waypointId: string) => calls.find((call) => call[2] === waypointId)?.[3];
  expect(sent("wp-a")).toMatchObject({ name: null });
  expect(sent("wp-b")).toEqual(expect.not.objectContaining({ name: expect.anything() }));
  expect(sent("wp-b")).toMatchObject({ icon: "flag" });
});

test("a segment delete that loses a revision race says so in the words of the delete", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);
  ctx.confirm = async () => true;
  apiSpies.deleteSegment.mockRejectedValueOnce(new RevisionConflictError("stale revision"));

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({
    code: "conflict",
    error:
      "The itinerary changed since this delete started. Reloaded the latest version; try again.",
    ok: false,
  });
});

test("every sink method answers no data, and the draft guard answers a refusal alone", () => {
  /** holds asserts a type-level fact: it compiles only when the probe resolves to `expected`. */
  const holds = <T extends boolean>(expected: T): T => expected;

  type Sink = ReturnType<typeof resolveMutationSink>;
  type Written = Awaited<ReturnType<Sink[keyof Sink]>>;
  type Guarded = NonNullable<ReturnType<typeof guardNoActiveDraft>>;

  // One probe over every method: a handler whose verb states `toolNoDataSchema` returns the
  // sink's answer as it comes. Typed as a bare result its `data` would be `unknown`, which no
  // stated output takes.
  expect(holds<Written extends ToolResult<undefined> ? true : false>(true)).toBe(true);
  expect(holds<ToolResult<undefined> extends Written ? true : false>(true)).toBe(true);
  // The guard only refuses, so its answer fits a verb whatever data that verb states.
  expect(holds<Guarded extends ToolFailure ? true : false>(true)).toBe(true);
  expect(holds<Guarded extends ToolResult<{ opened: boolean }> ? true : false>(true)).toBe(true);

  // The control: both sinks are the one interface the probes read.
  expect(Object.keys(draftSink).sort()).toEqual(Object.keys(restSink).sort());
});

test("a draft whose surface is not showing takes no write and refuses no verb of a saved itinerary", () => {
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  expect(resolveMutationSink(ctx)).toBe(draftSink);
  expect(guardNoActiveDraft(ctx, "publish itinerary")).toMatchObject({ code: "draft-open" });

  // The slot stops showing the import while its session still holds the draft.
  ctx.ui.getState().setOpenContent(null);

  expect(resolveMutationSink(ctx)).toBe(restSink);
  expect(guardNoActiveDraft(ctx, "publish itinerary")).toBeNull();
});

test("a write reaches the draft of the surface that shows when an import and a suggestion both hold one", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], { withDraft: true });
  ctx.ui.getState().setImportName("Imported loop");
  // A suggestion is staged and shown while the import's session still holds its draft.
  ctx.ui.getState().openSuggest();
  ctx.ui.getState().stageSuggestDraft(makeDraft());
  ctx.ui.getState().setOpenContent("suggest");

  const renamed = await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Ridge",
    segmentId: "seg-0",
  });
  const named = await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: "Suggested loop",
  });

  expect(renamed.ok).toBe(true);
  expect(named.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.draft?.segments[0]?.name).toBe("Ridge");
  expect(ctx.ui.getState().suggestSession?.name).toBe("Suggested loop");
  expect(ctx.ui.getState().importSession?.draft?.segments[0]?.name).toBe("Climb");
  expect(ctx.ui.getState().importSession?.name).toBe("Imported loop");
  noRestCalled();
});

test("a draft commit names why no route was stored: no activity, no route, or an answer that is no line", async () => {
  const commit = {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions" as const,
    segmentId: "seg-0",
  };

  // The draft names an activity the catalog does not hold, so nothing says how to route it.
  const unknown = makeCtx(["authenticated", "editor"], { withDraft: true });
  unknown.ui.getState().setImportDraft({ ...makeDraft(), activityId: "activity-gone" });
  expect(await draftSink.commitSegment(unknown, commit)).toEqual({
    code: "not-found",
    error: "commit segment edit: cannot resolve the draft activity",
    ok: false,
  });

  // The router answers with no route between the vias.
  const unrouted = makeCtx(["authenticated", "editor"], { withDraft: true });
  dataSpies.directions.mockResolvedValueOnce({ routes: [] });
  expect(await draftSink.commitSegment(unrouted, commit)).toEqual({
    code: "not-found",
    error: "commit segment edit: the router found no route between these points",
    ok: false,
  });

  // The router answers a route whose geometry is no line, which is a fault of the answer.
  const [route] = routedDirectionsResult().routes;
  if (!route) throw new Error("the fixture holds one route");
  const misshapen = makeCtx(["authenticated", "editor"], { withDraft: true });
  dataSpies.directions.mockResolvedValueOnce({
    routes: [{ ...route, geometry: { coordinates: [7, 46], type: "Point" } }],
  });
  expect(await draftSink.commitSegment(misshapen, commit)).toEqual({
    code: "internal",
    error: "commit segment edit: the route answered is a Point, where a LineString is stored",
    ok: false,
  });

  for (const ctx of [unknown, unrouted, misshapen]) {
    expect(ctx.ui.getState().importSession?.draft?.segments[0]?.directions?.distance).toBe(1000);
  }
});

test("a commit that creates its entity hands over the entity the API saved, read beside its answer", async () => {
  const ctx = makeCtx(["authenticated", "editor"]);
  const drawn = {
    color: "#1c7ed6",
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions" as const,
    name: "New segment",
  };

  // The session that drew the segment holds an id the client minted, which the API never saw.
  const created = await restSink.commitSegment(ctx, drawn);
  expect(created).toEqual({ ok: true, summary: "Saved segment “New segment”." });
  expect(sinkCreatedSegment(created)?.id).toBe("seg-new");
  // A segment is no waypoint: the reader of the other kind holds nothing for this answer.
  expect(sinkCreatedWaypoint(created)).toBeNull();

  const dropped = await restSink.commitWaypoint(ctx, {
    color: "#1c7ed6",
    geojson: { coordinates: [7, 46], type: "Point" },
    icon: "flag",
    intent: "create",
    itineraryId: "itin-1",
    mode: "point",
    name: "New waypoint",
    waypointId: "wp-minted",
  });
  expect(dropped.ok).toBe(true);
  expect(sinkCreatedWaypoint(dropped)?.id).toBe("wp-new");
  expect(sinkCreatedSegment(dropped)).toBeNull();
});

test("a commit that inserts a segment creates it ahead of its anchor, and names what the create answers", async () => {
  const ctx = makeCtx(["authenticated", "editor"]);
  const chain = makeItinerary();
  const drawn = {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions" as const,
    name: "Inserted",
  };
  apiSpies.createSegment.mockResolvedValueOnce({ id: "seg-inserted", name: "Inserted" });

  const between = await restSink.commitSegment(ctx, {
    ...drawn,
    insertBefore: { segmentId: chain.segments[1]?.id ?? "seg-b" },
  });

  expect(between.ok).toBe(true);
  expect(sinkCreatedSegment(between)).toMatchObject({ id: "seg-inserted", name: "Inserted" });
  // The create names the segment it lands ahead of: an insert is a create with a place.
  expect(apiSpies.createSegment).toHaveBeenLastCalledWith(
    expect.anything(),
    "itin-1",
    expect.objectContaining({ before_segment_id: "seg-b", name: "Inserted" }),
  );
});

test("a commit with no anchor appends, naming no segment to land ahead of", async () => {
  const ctx = makeCtx(["authenticated", "editor"]);

  await restSink.commitSegment(ctx, {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions",
    name: "Appended",
  });

  expect(apiSpies.createSegment).toHaveBeenLastCalledWith(
    expect.anything(),
    "itin-1",
    expect.not.objectContaining({ before_segment_id: expect.anything() }),
  );
});

test("a commit of a saved entity, a refusal and a draft's commit create nothing to name", async () => {
  const ctx = makeCtx(["authenticated", "editor"]);
  const saved = await restSink.commitSegment(ctx, {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
  });
  expect(saved.ok).toBe(true);
  expect(sinkCreatedSegment(saved)).toBeNull();

  const moved = await restSink.commitWaypoint(ctx, {
    color: "#1c7ed6",
    geojson: { coordinates: [7, 46], type: "Point" },
    icon: "flag",
    intent: "update",
    itineraryId: "itin-1",
    mode: "point",
    name: "Moved",
    waypointId: "wp-a",
  });
  expect(sinkCreatedWaypoint(moved)).toBeNull();

  const refused = await restSink.commitSegment(ctx, {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions",
  });
  expect(refused.ok).toBe(false);
  expect(sinkCreatedSegment(refused)).toBeNull();

  const drafting = makeCtx(["authenticated", "editor"], { withDraft: true });
  const redrawn = await draftSink.commitSegment(drafting, {
    coordinates: [
      [7, 46],
      [7.2, 46.2],
    ],
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-0",
  });
  expect(redrawn.ok).toBe(true);
  expect(sinkCreatedSegment(redrawn)).toBeNull();
});

test("a rename that landed answers ok when the cache fails to mark its entry stale", async () => {
  const ctx = makeCtx(["authenticated", "editor"]);
  ctx.cache.invalidate = async () => {
    throw new Error("the entry could not be read again");
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The server has confirmed each rename by the time the cache is told, and the open
  // itinerary already shows the name.
  expect(
    await restSink.renameItinerary(ctx, { itineraryId: "itin-1", name: "Tour of the lakes" }),
  ).toEqual({ ok: true, summary: "Renamed itinerary to “Tour of the lakes”." });
  expect(
    await restSink.renameSegment(ctx, {
      itineraryId: "itin-1",
      name: "Ascent",
      segmentId: "seg-a",
    }),
  ).toEqual({ ok: true, summary: "Renamed segment to “Ascent”." });
  expect(
    await restSink.renameWaypoint(ctx, { itineraryId: "itin-1", name: "Hut", waypointId: "wp-a" }),
  ).toEqual({ ok: true, summary: "Renamed waypoint to “Hut”." });
  expect(ctx.ui.getState().activeItinerary?.name).toBe("Tour of the lakes");
});
