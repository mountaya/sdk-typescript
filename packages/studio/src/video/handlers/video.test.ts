import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Geometry } from "geojson";
import { beforeEach, expect, test, vi } from "vitest";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";
import type { ProfileSource, RouteGeometry } from "@mountaya/elements/camera";
import {
  bitrateForOutput,
  itineraryToRouteGeometry,
  resolveCameraTrack,
  synchronousCameraPlanner,
} from "@mountaya/elements/camera";
import type { MapClient, RecordingCamera, VideoRecordingResult } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { makeApiCtx } from "../../../test/itineraryTestHelpers.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import {
  inertStudioSaveFile,
  type StudioFile,
  type StudioSaveFile,
} from "../../seams/rules/saveFile.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import { fakeStudioToolContext } from "../../testing/plugins.js";
import {
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { videoToolContracts } from "../contracts/video.js";
import {
  defaultVideoExportProfile,
  type VideoExportStatus,
  videoExportSchema,
} from "../stores/videoExport.js";

/**
 * makeSegment builds an itinerary segment whose geometry is a two-vertex
 * LineString, so itineraryToRouteGeometry resolves a usable route the camera
 * plan can be flown along.
 */
const makeSegment = (id: string, coordinates: Geometry): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: coordinates,
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "linestring",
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

/** makeItinerary builds an itinerary with one routable LineString segment. */
const makeItinerary = (): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 420,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 12500,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [
    makeSegment("seg-a", {
      coordinates: [
        [6, 45],
        [6.02, 45.01],
        [6.04, 45.02],
      ],
      type: "LineString",
    }),
  ],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/**
 * makeCtx assembles a tool context over a (possibly null) wizard video map, a
 * fresh viewer, a fresh UI store and the save seam a download writes through (the
 * inert one unless a case records what arrives). The video tools read the wizard map
 * through ctx.videoMap, not ctx.map, so the editor map stays null here.
 */
const makeCtx = (
  videoMap: MapClient | null,
  saveFile: StudioSaveFile = inertStudioSaveFile,
): { ctx: StudioToolContext; viewer: FakeViewer; ui: UiStoreApi } => {
  const viewer = fakeViewer();
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(["authenticated"]),
      map: null,
      saveFile,
      ui,
      videoMap,
      viewer,
    },
    viewer,
    ui,
  };
};

/**
 * trapDocument stands a document in for the test and records every member read off it, so a
 * reach into the page is an entry in a list rather than whatever the runtime happens to throw.
 */
const trapDocument = (): PropertyKey[] => {
  const touched: PropertyKey[] = [];
  vi.stubGlobal(
    "document",
    new Proxy(
      {},
      {
        get: (_target, key) => {
          touched.push(key);

          return undefined;
        },
      },
    ),
  );

  return touched;
};

/**
 * expectCallOrder asserts the given mocked map commands first fired in the order
 * listed, by comparing each command's first invocation order. It is how the
 * two-pass resolve tests pin "route-overview prewarm, then the per-pose
 * flight-zoom warmPoses, then the sampler-based final resolve" without depending
 * on wall-clock timing: vitest records a monotonically increasing call order
 * across all spies, so the first-call orders must be strictly ascending.
 */
const expectCallOrder = (...commands: Array<(...args: never[]) => unknown>): void => {
  const orders = commands.map((command) => {
    const calls = vi.mocked(command).mock.invocationCallOrder;
    expect(calls.length).toBeGreaterThan(0);

    return calls[0] ?? 0;
  });
  for (let i = 1; i < orders.length; i += 1) {
    expect(orders[i] ?? 0).toBeGreaterThan(orders[i - 1] ?? 0);
  }
};

/**
 * waitUntil waits until an assertion holds, read again at every turn of the event loop. A flight
 * the double holds open reaches its next stop within a turn or two, and `vi.waitFor`'s default
 * interval would spend most of a case between two reads.
 */
const waitUntil = <T>(assertion: () => T): Promise<T> => vi.waitFor(assertion, { interval: 1 });

/** canExport grants the export and nothing else: the wizard, without the organization modes. */
const canExport = (viewer: FakeViewer): void => {
  viewer.setEntitlements("video-export");
};

/** canDirect grants both, what a host grants a viewer who may direct the camera. */
const canDirect = (viewer: FakeViewer): void => {
  viewer.setEntitlements("video-export", "video-organization-modes");
};

/**
 * makeBus wires a fresh bus with the full studio tool set registered, the shared
 * construction every test below dispatches through.
 */
const makeBus = () => {
  const bus = studioToolBus();

  return bus;
};

/**
 * buildRoute flattens the itinerary fixture into the route the slice carries once the wizard's
 * itinerary detail loads, exactly the way the binding's useVideoRouteSync flattens a fetched
 * detail; `fixtureRoute` holds it. The video tools resolve the camera plan against the wizard's
 * `videoExport.route` (set by studio.video.route.set), decoupled from the studio's active
 * itinerary, so the tests seed it explicitly.
 */
const buildRoute = (): RouteGeometry => {
  const route = itineraryToRouteGeometry(makeItinerary(), null);
  if (!route) {
    throw new Error("fixture itinerary must flatten to a route");
  }

  return route;
};

const fixtureRoute: RouteGeometry = buildRoute();

/**
 * profileSource is the plan-independent profile analysis the route-sync hook
 * derives from the itinerary detail and dispatches alongside the route. The tests
 * only assert it round-trips into the slice through studio.video.route.set, so a
 * single span over the route with one surface/slope band and two elevation points
 * is enough.
 */
const profileSource: ProfileSource = {
  elevationPoints: [
    { distanceKm: 0, elevation: 1000, lat: 45, lng: 6, segmentId: "seg-a" },
    { distanceKm: 12.5, elevation: 1420, lat: 45.01, lng: 6.02, segmentId: "seg-a" },
  ],
  segmentSpans: [{ endKm: 12.5, name: "seg-a", speed: null, startKm: 0 }],
  slopeBands: [{ endKm: 12.5, startKm: 0, value: 3.4 }],
  surfaceBands: [{ endKm: 12.5, startKm: 0, value: "asphalt" }],
  waytypeBands: [{ endKm: 12.5, startKm: 0, value: "road" }],
};

/**
 * openWithRoute opens the wizard and feeds it the route the way the binding does (a
 * studio.video.open followed by studio.video.route.set), so the preview/record
 * tools have a flyable route and a preset plan regenerated from it. The route is
 * what the wizard's useVideoRouteSync dispatches once the itinerary detail loads.
 */
const openWithRoute = async (
  bus: ReturnType<typeof makeBus>,
  ctx: StudioToolContext,
  itineraryId = "itin-1",
): Promise<void> => {
  await bus.dispatch(ctx, "studio.video.open", { itineraryId });
  await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });
};

/** shotIdOf reads the id a shot verb answered with, or the empty string for a refusal. */
const shotIdOf = (result: ToolResult<StudioToolOutputs["studio.video.shot.add"]>): string =>
  result.ok ? result.data.id : "";

beforeEach(() => {
  vi.restoreAllMocks();
});

test("studio.video.open seeds the wizard with a Smart plan and a null route for a viewer holding video-export", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);

  const result = await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
  const video = ui.getState().videoExport;
  expect(video?.itineraryId).toBe("itin-1");
  expect(video?.step).toBe("format");
  expect(video?.plan.mode).toBe("smart");
  // The route is sourced separately (route.set, once the itinerary detail loads),
  // so the wizard opens with a null route and an empty Smart plan.
  expect(video?.route).toBeNull();
  expect(video?.plan.shots).toEqual([]);
});

test("studio.video.route.set stores the route and regenerates the preset plan", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });

  expect(result.ok).toBe(true);
  const video = ui.getState().videoExport;
  expect(video?.route).toEqual(fixtureRoute);
  // The Smart preset regenerates from the loaded route, so the plan now has shots.
  expect(video?.plan.mode).toBe("smart");
  expect(video?.plan.shots.length).toBeGreaterThan(0);
});

test("studio.video.route.set is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.route.set with a null route clears the route without regenerating", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.route.set", { route: null });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.route).toBeNull();
});

test("studio.video.open is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx(createMapClientSpy(vi.fn));
  ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
  expect(ui.getState().videoExport).toBeNull();
});

test("studio.video.open rejects a missing itinerary id at the bus boundary", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);

  const result = await bus.dispatch(ctx, "studio.video.open", {});

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.close clears the wizard and aborts a run", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.close", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport).toBeNull();
});

test("studio.video.step.set switches the wizard step", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.step.set", { step: "review" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.step).toBe("review");
});

test("studio.video.step.set rejects an unknown step", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.step.set", { step: "nope" });

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.mode.set regenerates the plan for a preset and preserves output", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "drone" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.mode).toBe("drone");
  // With the slice route loaded, the preset regenerates real shots.
  expect(ui.getState().videoExport?.plan.shots.length).toBeGreaterThan(0);
  // A preset switch keeps the default mp4 output untouched.
  expect(ui.getState().videoExport?.plan.output.format).toBe("mp4");
});

test("studio.video.mode.set selects a preset with empty shots when the route has not loaded", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  // Open but do not feed the route: the radio selection must still land so the
  // user can pick a mode; the preview just resolves nothing until route.set.
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "cinematic" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.mode).toBe("cinematic");
  expect(ui.getState().videoExport?.plan.shots).toEqual([]);
});

test("studio.video.mode.set to a preset is allowed for a viewer holding video-export alone", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "cinematic" });

  expect(result.ok).toBe(true);
});

test("studio.video.mode.set accepts every new preset on the export alone", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // Helicopter, chase, and overview are presets like smart, drone and cinematic, held by the
  // export and regenerated from the loaded route with real shots. Only director stays behind
  // the organization modes.
  for (const mode of ["helicopter", "chase", "overview"] as const) {
    const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode });

    expect(result.ok, mode).toBe(true);
    expect(ui.getState().videoExport?.plan.mode, mode).toBe(mode);
    expect(ui.getState().videoExport?.plan.shots.length, mode).toBeGreaterThan(0);
  }
});

test("studio.video.mode.set to director is refused for a viewer without video-organization-modes", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-organization-modes entitlement in the scope in view",
    ok: false,
  });
  // The plan stays on the preset it was opened with.
  expect(ui.getState().videoExport?.plan.mode).toBe("smart");
});

test("director mode reaches a viewer who holds the organization modes as well as the export", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));

  // The two entitlements are independent, so holding both is a state a host can express and the
  // director has to honour: a gate that read one word standing for both would refuse a viewer
  // the verb their agreement covers.
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.mode).toBe("director");
});

test("director mode is refused for a viewer who holds video-export alone", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
});

test("the organization modes refuse a wizard whose itinerary turns out personal", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  // Opened while the session knows nothing of the itinerary's owner, which opens.
  await openWithRoute(bus, ctx);
  // The record lands, and it names no organization.
  ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

  const director = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const shot = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 40,
    zoom: 12,
  });

  // The refusal names the act the wizard performs: it records the itinerary.
  expect(director).toMatchObject({
    code: "forbidden",
    error: "this itinerary is personal: only an organization's itineraries can be recorded",
    ok: false,
  });
  expect(shot).toMatchObject({ code: "forbidden", ok: false });
  // A preset needs no organization mode, and is refused all the same: no video is made of a
  // personal itinerary, whatever its camera.
  const preset = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "cinematic" });
  expect(preset).toMatchObject({ code: "forbidden", ok: false });
  expect(ui.getState().videoExport?.plan.mode).toBe("smart");
});

/**
 * Each verb that configures, runs or hands over a video, with an input its contract takes. A
 * personal itinerary is refused by every one of them.
 */
const exportingCalls = [
  ["studio.video.mode.set", { mode: "cinematic" }],
  ["studio.video.mode.set", { mode: "director" }],
  ["studio.video.duration.set", { targetDurationMs: 30_000 }],
  ["studio.video.output.set", { aspect: "9:16" }],
  ["studio.video.preset.set", { preset: "vertical" }],
  ["studio.video.profile.toggle", { enabled: true }],
  ["studio.video.profile.design.set", { design: "strip" }],
  [
    "studio.video.profile.units.set",
    { length: "imperial", pace: "per-distance", slope: "percentage" },
  ],
  ["studio.video.profile.language.set", { language: "fr" }],
  ["studio.video.shot.add", { at: 0.5, pitchDeg: 40, zoom: 12 }],
  ["studio.video.shot.addHold", { at: 0.25, holdMs: 2_000, pitchDeg: 50, zoom: 13 }],
  ["studio.video.shot.set", { id: "shot-1", pitchDeg: 30 }],
  ["studio.video.shot.remove", { id: "shot-1" }],
  ["studio.video.orbit", { at: 0.5, pitchDeg: 60, zoom: 14 }],
  ["studio.video.preview.start", {}],
  ["studio.video.preview.play", {}],
  ["studio.video.preview.seek", { fraction: 0.5 }],
  ["studio.video.record", {}],
  ["studio.video.download", {}],
] as const;

/** The refusal every verb that makes a video answers over a personal itinerary. */
const personalRefusal = {
  code: "forbidden",
  error: "this itinerary is personal: only an organization's itineraries can be recorded",
  ok: false,
};

/**
 * openOverPersonal opens the wizard while the session knows nothing of the itinerary's owner, then
 * lands its record naming no organization: the one way a wizard stands over a personal itinerary.
 */
const openOverPersonal = async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await openWithRoute(bus, ctx);
  ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

  return { bus, ctx, ui };
};

test("every verb that configures, runs or hands over a video refuses a personal itinerary", async () => {
  const { bus, ctx, ui } = await openOverPersonal();
  const before = ui.getState().videoExport;

  for (const [name, input] of exportingCalls) {
    const result = await bus.dispatchUnsafe(ctx, name, input);

    expect(result, name).toEqual(personalRefusal);
  }

  // Nothing any of them would have written was written.
  expect(ui.getState().videoExport).toBe(before);
});

test("the refusal of a personal itinerary is each verb's precondition, and its handler keeps it", async () => {
  const { ctx } = await openOverPersonal();
  const tools = new Map(
    studioToolBus()
      .registered()
      .map((tool) => [tool.name, tool]),
  );

  for (const [name, input] of exportingCalls) {
    const tool = tools.get(name);

    expect(tool?.precondition?.(ctx, input), name).toEqual(personalRefusal);
    expect(await tool?.handler(ctx, input), name).toEqual(personalRefusal);
  }
});

test("studio.video.open refuses a personal itinerary before it runs", async () => {
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
  const open = studioToolBus()
    .registered()
    .find((tool) => tool.name === "studio.video.open");

  expect(open?.precondition?.(ctx, { itineraryId: "itin-1" })).toEqual(personalRefusal);
  expect(await makeBus().dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" })).toEqual(
    personalRefusal,
  );
  expect(ui.getState().videoExport).toBeNull();
});

test("a viewer without the export hears the entitlement first, over a personal itinerary too", async () => {
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
  viewer.setEntitlements();

  const opened = await makeBus().dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  expect(opened).toMatchObject({ code: "upgrade-required", ok: false });
});

test("a wizard over a personal itinerary still closes, stops, steps and reads its plan", async () => {
  const { bus, ctx } = await openOverPersonal();

  for (const name of [
    "studio.video.plan.get",
    "studio.video.preview.pause",
    "studio.video.preview.stop",
    "studio.video.cancel",
  ] as const) {
    const result = await bus.dispatch(ctx, name, {});

    expect(result, name).not.toMatchObject({ code: "forbidden" });
  }

  expect(await bus.dispatch(ctx, "studio.video.step.set", { step: "review" })).toMatchObject({
    ok: true,
  });
  expect(await bus.dispatch(ctx, "studio.video.close", {})).toMatchObject({ ok: true });
});

test("studio.video.mode.set to director seeds an empty plan for an org user", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.mode).toBe("director");
  expect(ui.getState().videoExport?.plan.shots).toEqual([]);
});

test("studio.video.mode.set mints a fresh plan reference with the new mode's shots", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // The preview restart is driven by the wizard's plan-ref watcher
  // (usePreviewPlanRefresh): it fires preview.start when the plan object changes
  // identity. So a mode switch must mint a NEW plan object, not mutate in place,
  // and that object must carry the new mode's regenerated shots; otherwise the
  // preview would never see the change and "switching the camera does nothing".
  const before = ui.getState().videoExport?.plan;
  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "drone" });

  expect(result.ok).toBe(true);
  const after = ui.getState().videoExport?.plan;
  expect(after).not.toBe(before);
  expect(after?.mode).toBe("drone");
  expect(after?.shots.length).toBeGreaterThan(0);
  // The regenerated shots are the drone preset's, not the smart plan's.
  expect(after?.shots.every((shot) => shot.id.startsWith("drone-"))).toBe(true);
});

test("a mode switch then a preview restart flies the new plan from the beginning", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // Switch the camera mode, then run the preview restart the wizard's plan-ref
  // watcher fires (a debounced studio.video.preview.start). This is the end-to-end
  // "changing the camera restarts the preview from frame 0" contract: the regen
  // mints a new plan, and the restart flies it from the start.
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "cinematic" });
  const result = await bus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result.ok).toBe(true);
  // The restart hands the freshly-resolved poses to the wizard map and the run
  // lands the status back on idle once the (stubbed, instantly-resolving) fly
  // completes, having anchored at fraction 0 on the way in.
  expect(videoMap.previewPoses).toHaveBeenCalledTimes(1);
  const [poses] = vi.mocked(videoMap.previewPoses).mock.calls[0] ?? [];
  expect((poses ?? []).length).toBeGreaterThan(0);
  expect(ui.getState().videoExport?.status.kind).toBe("idle");
});

test("studio.video.duration.set retimes the plan", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.duration.set", { targetDurationMs: 30_000 });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.targetDurationMs).toBe(30_000);
});

test("studio.video.duration.set rejects an out-of-range duration", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.duration.set", { targetDurationMs: 1 });

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.output.set merges the partial output for an org user", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.output.set", { aspect: "9:16" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.output.aspect).toBe("9:16");
  // The untouched fields keep their defaults.
  expect(ui.getState().videoExport?.plan.output.fps).toBe(30);
});

test("studio.video.output.set changing one field preserves the non-default siblings", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  // Drive every encoder field off its default in one reconfiguration, so a later
  // single-field change has real non-default siblings to preserve. A default-valued
  // baseline cannot distinguish "preserved" from "reset to default".
  await bus.dispatch(ctx, "studio.video.output.set", {
    format: "webm-vp9",
    fps: 60,
    preset: "custom",
    quality: "low",
    resolution: "2160p",
  });

  const result = await bus.dispatch(ctx, "studio.video.output.set", { aspect: "9:16" });

  expect(result.ok).toBe(true);
  const output = ui.getState().videoExport?.plan.output;
  // The one changed field lands.
  expect(output?.aspect).toBe("9:16");
  // Every non-default sibling survives: the partial input carried only `aspect`,
  // so the merge left the rest of the output untouched rather than resetting them
  // to the schema defaults (mp4 / 30 / vertical / high / 1080p).
  expect(output?.format).toBe("webm-vp9");
  expect(output?.fps).toBe(60);
  expect(output?.preset).toBe("custom");
  expect(output?.quality).toBe("low");
  expect(output?.resolution).toBe("2160p");
});

test("studio.video.output.set is refused for a viewer without video-organization-modes", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.output.set", { aspect: "9:16" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-organization-modes entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.preset.set stamps the preset template onto the output without touching the flight", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  // Capture the flight the preset must leave untouched.
  const before = ui.getState().videoExport?.plan;
  const shotsBefore = before?.shots.length ?? 0;

  const result = await bus.dispatch(ctx, "studio.video.preset.set", { preset: "vertical" });

  expect(result.ok).toBe(true);
  const output = ui.getState().videoExport?.plan.output;
  // The Vertical template stamps a portrait 9:16 mp4 at 30 fps / 12 Mbps and records
  // which preset seeded the output.
  expect(output?.preset).toBe("vertical");
  expect(output?.aspect).toBe("9:16");
  expect(output?.format).toBe("mp4");
  expect(output?.fps).toBe(30);
  expect(output?.bitrateMbps).toBe(12);
  // Mode, shots, and duration survive the preset stamp.
  expect(ui.getState().videoExport?.plan.mode).toBe(before?.mode);
  expect(ui.getState().videoExport?.plan.shots.length).toBe(shotsBefore);
  expect(ui.getState().videoExport?.plan.targetDurationMs).toBe(before?.targetDurationMs);
});

test("studio.video.preset.set reframes to a widescreen aspect while keeping the fidelity", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preset.set", { preset: "widescreen" });

  expect(result.ok).toBe(true);
  const output = ui.getState().videoExport?.plan.output;
  // Widescreen differs from Vertical only in frame shape: the same 1080p / 30 fps /
  // 12 Mbps recipe, a 16:9 aspect.
  expect(output?.preset).toBe("widescreen");
  expect(output?.aspect).toBe("16:9");
  expect(output?.bitrateMbps).toBe(12);
  expect(output?.resolution).toBe("1080p");
  expect(output?.fps).toBe(30);
});

test("studio.video.preset.set mints a fresh plan reference so the preview restarts", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const planBefore = ui.getState().videoExport?.plan;

  await bus.dispatch(ctx, "studio.video.preset.set", { preset: "vertical" });

  // The plan-ref watcher restarts the preview only on a new reference.
  expect(ui.getState().videoExport?.plan).not.toBe(planBefore);
});

test("studio.video.preset.set is allowed for a viewer holding video-export alone", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.preset.set", { preset: "vertical" });

  expect(result.ok).toBe(true);
});

test("studio.video.preset.set is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.video.preset.set", { preset: "vertical" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.preset.set rejects an unknown preset at the bus boundary", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.preset.set", { preset: "custom" });

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.profile.toggle flips the overlay enable flag", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.profile.toggle", { enabled: true });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.profile?.enabled).toBe(true);
});

test("studio.video.profile.toggle is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.video.profile.toggle", { enabled: true });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.profile.design.set switches the overlay design and keeps the other fields", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.profile.toggle", { enabled: true });

  const result = await bus.dispatch(ctx, "studio.video.profile.design.set", { design: "strip" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.profile?.design).toBe("strip");
  // The toggle set just before survives the design merge.
  expect(ui.getState().videoExport?.profile?.enabled).toBe(true);
});

test("studio.video.profile.design.set rejects an unknown design", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.profile.design.set", { design: "spiral" });

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.profile.units.set sets all three units as the domain types", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.profile.units.set", {
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.profile?.length).toBe("imperial");
  expect(ui.getState().videoExport?.profile?.pace).toBe("per-distance");
  expect(ui.getState().videoExport?.profile?.slope).toBe("percentage");
});

test("studio.video.profile.units.set is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.video.profile.units.set", {
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
  });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.profile.language.set sets the video-scoped language", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.profile.language.set", { language: "fr" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.profile?.language).toBe("fr");
});

test("studio.video.profile.language.set is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.video.profile.language.set", { language: "fr" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.route.set stores the profile source alongside the route", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.route.set", {
    profileSource: profileSource,
    route: fixtureRoute,
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.profileSource).toEqual(profileSource);
});

test("studio.video.route.set without a profile source clears the slot", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  // Seed a source, then dispatch a route-only set: the omitted source must clear it.
  await bus.dispatch(ctx, "studio.video.route.set", {
    profileSource: profileSource,
    route: fixtureRoute,
  });

  const result = await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.profileSource).toBeNull();
});

test("studio.video.shot.add inserts a keyframe and returns its id for an org user", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  const result = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });

  expect(result.ok).toBe(true);
  expect(result).toMatchObject({ data: { id: expect.any(String) } });
  expect(ui.getState().videoExport?.plan.shots).toHaveLength(1);
});

test("studio.video.shot.add is refused for a viewer without video-organization-modes", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-organization-modes entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.shot.add rejects an out-of-range progress", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 2,
    pitchDeg: 60,
    zoom: 14,
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.shot.set edits an existing keyframe", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const added = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });
  const id = shotIdOf(added);

  const result = await bus.dispatch(ctx, "studio.video.shot.set", { id, pitchDeg: 30 });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.shots[0]?.pitchDeg).toBe(30);
});

test("studio.video.shot.set changing one field preserves the non-default siblings", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const added = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });
  const id = shotIdOf(added);
  // Drive the shot's defaulted fields off their defaults in one edit, so a later
  // single-field change has real non-default siblings to preserve. The add seeds
  // them at the defaults (follow / 0 / 1), which cannot tell "preserved" from "reset".
  await bus.dispatch(ctx, "studio.video.shot.set", {
    bearingDeg: 90,
    bearingMode: "value",
    holdMs: 3_000,
    id,
    speedScale: 2,
  });

  const result = await bus.dispatch(ctx, "studio.video.shot.set", { id, pitchDeg: 30 });

  expect(result.ok).toBe(true);
  const shot = ui.getState().videoExport?.plan.shots[0];
  // The one changed field lands.
  expect(shot?.pitchDeg).toBe(30);
  // Every non-default sibling survives: the partial input carried only id + pitch,
  // so the merge left bearingMode/bearingDeg/holdMs/speedScale untouched rather than
  // resetting them to the schema defaults (follow / 0 / 1).
  expect(shot?.bearingMode).toBe("value");
  expect(shot?.bearingDeg).toBe(90);
  expect(shot?.holdMs).toBe(3_000);
  expect(shot?.speedScale).toBe(2);
});

test("studio.video.shot.set fails for an unknown id", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  const result = await bus.dispatch(ctx, "studio.video.shot.set", { id: "missing", pitchDeg: 30 });

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.shot.remove drops a keyframe", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const added = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });
  const id = shotIdOf(added);

  const result = await bus.dispatch(ctx, "studio.video.shot.remove", { id });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.shots).toHaveLength(0);
});

test("studio.video.shot.addHold inserts a held keyframe for an org user", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  const result = await bus.dispatch(ctx, "studio.video.shot.addHold", {
    at: 0.25,
    holdMs: 2_000,
    pitchDeg: 50,
    zoom: 13,
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.shots[0]?.holdMs).toBe(2_000);
});

test("studio.video.orbit sweeps bearing across the added keyframes for an org user", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  const result = await bus.dispatch(ctx, "studio.video.orbit", { at: 0.5, pitchDeg: 60, zoom: 14 });

  expect(result.ok).toBe(true);
  const shots = ui.getState().videoExport?.plan.shots ?? [];
  // An orbit lays a run of fixed-bearing keyframes that sweep the heading.
  expect(shots.length).toBeGreaterThan(1);
  expect(shots.every((shot) => shot.bearingMode === "value")).toBe(true);
  const bearings = new Set(shots.map((shot) => shot.bearingDeg));
  expect(bearings.size).toBeGreaterThan(1);
});

test("studio.video.orbit is refused for a viewer without video-organization-modes", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.orbit", { at: 0.5, pitchDeg: 60, zoom: 14 });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-organization-modes entitlement in the scope in view",
    ok: false,
  });
});

test("studio.video.plan.get returns the current plan", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.plan.get", {});

  expect(result.ok).toBe(true);
  expect(result).toMatchObject({ data: { plan: { mode: "smart" } } });
});

test("studio.video.preview.start flies the resolved poses on the wizard map", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result.ok).toBe(true);
  expect(videoMap.previewPoses).toHaveBeenCalledTimes(1);
  const poses = vi.mocked(videoMap.previewPoses).mock.calls[0]?.[0];
  expect(Array.isArray(poses)).toBe(true);
  expect((poses ?? []).length).toBeGreaterThan(0);
  // The run settles back to idle once the fly resolves.
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.preview.start warms the route overview and the flight terrain once per route", async () => {
  const toolBus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(toolBus, ctx);

  const result = await toolBus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result.ok).toBe(true);
  // The DEM is warmed over the route bounds before the flight resolves, and the injected
  // sampler is consulted while the clearance pass runs.
  expect(videoMap.prewarmTerrain).toHaveBeenCalledTimes(1);
  expect(sampleTerrainElevation).toHaveBeenCalled();
  // Exact-match fidelity: the preview also warms the flight-zoom terrain once per route, so its
  // clearance reads the close-in DEM the export flies at rather than only the coarse overview
  // DEM.
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  // The overview prewarm and the flight warm both precede the sampler-based resolve.
  expectCallOrder(videoMap.prewarmTerrain, videoMap.warmPoses, videoMap.sampleTerrainElevation);
});

test("studio.video.record warms the terrain and resolves with a working sampler", async () => {
  const toolBus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
    sampleTerrainElevation,
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(toolBus, ctx);

  const result = await toolBus.dispatch(ctx, "studio.video.record", {});

  expect(result.ok).toBe(true);
  expect(videoMap.prewarmTerrain).toHaveBeenCalledTimes(1);
  expect(sampleTerrainElevation).toHaveBeenCalled();
  // Same two-pass ordering as preview: route-overview prewarm, then the per-pose
  // flight-zoom warm against a non-empty track, then the sampler-based final resolve.
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  const warmedPoses = vi.mocked(videoMap.warmPoses).mock.calls[0]?.[0];
  expect((warmedPoses ?? []).length).toBeGreaterThan(0);
  expectCallOrder(videoMap.prewarmTerrain, videoMap.warmPoses, videoMap.sampleTerrainElevation);
});

test("studio.video.record tells the recorder its sweep warmed every frame when no frame moved", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  // The default sampler reads no terrain, so the clearance pass moves no frame and the poses
  // captured are the ones the sweep jumped through.
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.record", {});

  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  expect(vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2]?.warmed).toBe(true);
});

test("studio.video.record leaves the recorder's warm on when the clearance pass moved a frame", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  // The clearance pass over a mountain: the sampled track widens one frame, which then shows
  // ground the sampler-free sweep never framed.
  const planner = studioSeamAbsences.cameraPlanner;
  const resolveTrack = planner.resolveTrack.bind(planner);
  vi.spyOn(planner, "resolveTrack").mockImplementation((plan, route, sampler, stride) => {
    const track = resolveTrack(plan, route, sampler, stride);

    return sampler === undefined
      ? track
      : track.map((pose, index) => (index === 3 ? { ...pose, zoom: pose.zoom - 1 } : pose));
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.record", {});

  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  expect(vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2]?.warmed).toBeUndefined();
});

test("studio.video.record leaves the recorder's warm on for a flight taken from the memo", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.record", {});
  await bus.dispatch(ctx, "studio.video.record", {});

  // The second recording swept nothing this call, so nothing it captures is known warm.
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  expect(vi.mocked(videoMap.recordPoses).mock.calls).toHaveLength(2);
  expect(vi.mocked(videoMap.recordPoses).mock.calls[1]?.[2]?.warmed).toBeUndefined();
});

test("studio.video.route.set stores the activity glyph url alongside the route", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "/activity.svg",
    route: fixtureRoute,
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.activityGlyphUrl).toBe("/activity.svg");
});

test("studio.video.route.set without an activity glyph clears the slot", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "/activity.svg",
    route: fixtureRoute,
  });

  const result = await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.activityGlyphUrl).toBeNull();
});

test("studio.video.preview.start forwards the stored activity glyph to the wizard map", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "/activity.svg",
    route: fixtureRoute,
  });

  await bus.dispatch(ctx, "studio.video.preview.start", {});

  // The glyph stored on the slice rides the previewPoses options so the moving dot masks
  // the activity in the live preview.
  const options = vi.mocked(videoMap.previewPoses).mock.calls[0]?.[1];
  expect(options?.focusGlyphUrl).toBe("/activity.svg");
});

test("studio.video.record forwards the stored activity glyph to the recorder", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "/activity.svg",
    route: fixtureRoute,
  });

  await bus.dispatch(ctx, "studio.video.record", {});

  // The same glyph rides the recordPoses options so the recorded marker matches the
  // preview's.
  const options = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2];
  expect(options?.focusGlyphUrl).toBe("/activity.svg");
});

test("studio.video.record keeps the brand mark for an ordinary viewer", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.record", {});

  // The control for the suppression below, and the direction it is safe to be wrong in: a
  // file once exported cannot be un-exported, so a viewer who holds nothing gets the mark.
  const options = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2];
  expect(options?.watermark).toBe(true);
});

test("studio.video.record suppresses the brand mark for a white-label viewer", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  viewer.setEntitlements("video-export", "white-label");
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.record", {});

  // Read off the SAME seam the wizard's preview reads, so the preview and the file cannot
  // disagree about one recording. It is the MARK that goes: tile attribution is a licence
  // obligation the renderer composites, and nothing here touches it.
  const options = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2];
  expect(options?.watermark).toBe(false);
});

test("studio.video.preview.start fails when the wizard map is not mounted", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(null);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.preview.start fails gracefully when the route has not loaded", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  // Open without feeding the route: the preview cannot resolve a flight yet.
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result).toEqual({
    code: "not-found",
    error: "no usable route geometry for the itinerary",
    ok: false,
  });
  expect(videoMap.previewPoses).not.toHaveBeenCalled();
});

test("studio.video.preview.start is refused for a viewer without video-export", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx } = makeCtx(videoMap);
  // No wizard can be opened without the entitlement, but the gate is enforced regardless.
  const result = await bus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the video-export entitlement in the scope in view",
    ok: false,
  });
  expect(videoMap.previewPoses).not.toHaveBeenCalled();
});

test("studio.video.preview.seek snaps the wizard camera to the full resolved pose", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  expect(result.ok).toBe(true);
  // The seek snaps to the full resolved pose through jumpToPose, not the
  // center+zoom-only setViewport, so the scrubbed frame keeps the pitch and
  // bearing it would play/record at that fraction.
  expect(videoMap.setViewport).not.toHaveBeenCalled();
  expect(videoMap.jumpToPose).toHaveBeenCalledTimes(1);
  const pose = vi.mocked(videoMap.jumpToPose).mock.calls[0]?.[0];
  expect(pose).toMatchObject({
    bearing: expect.any(Number),
    center: expect.arrayContaining([expect.any(Number), expect.any(Number)]),
    pitch: expect.any(Number),
    zoom: expect.any(Number),
  });
});

test("studio.video.preview.seek warms the route overview and flight terrain before snapping to the pose", async () => {
  const bus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  expect(result.ok).toBe(true);
  // A seek runs the preview warmup: the route-overview prewarm and the once-per-route
  // flight-zoom warm, so the scrubbed pose is the same warm, terrain-cleared pose the
  // flight flies at that fraction.
  expect(videoMap.prewarmTerrain).toHaveBeenCalledTimes(1);
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  // The warms precede the sampler-based resolve, whose pose the seek snaps to.
  expectCallOrder(videoMap.prewarmTerrain, videoMap.warmPoses, videoMap.jumpToPose);
});

test("the resolve still produces poses when the DEM sampler reads null", async () => {
  const bus = makeBus();
  // The default spy's sampleTerrainElevation returns null (off-coverage / no DEM),
  // which is also the render-free no-map analogue: the resolve falls back to the
  // conservative null-DEM clearance, never throwing.
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preview.start", {});

  expect(result.ok).toBe(true);
  // A flyable pose track still resolves and reaches the map despite the null DEM.
  const poses = vi.mocked(videoMap.previewPoses).mock.calls[0]?.[0];
  expect((poses ?? []).length).toBeGreaterThan(0);
});

test("two consecutive preview.seek for the same plan resolve the flight only once", async () => {
  const bus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });
  const afterFirst = sampleTerrainElevation.mock.calls.length;
  expect(afterFirst).toBeGreaterThan(0);

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.6 });

  // The second seek hits the pose cache (same plan, route, and DEM epoch), so the
  // clearance pass never runs again: no additional DEM readbacks.
  expect(sampleTerrainElevation.mock.calls.length).toBe(afterFirst);
  // And the flight terrain warmed exactly once across both seeks (guarded per route).
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
});

test("a format-only preset.set reuses the cached preview poses", async () => {
  const bus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });
  const afterFirst = sampleTerrainElevation.mock.calls.length;

  // A preset change only reshapes the encoder output (aspect/format/bitrate), never the
  // poses, so posePlanSignature is unchanged and the next resolve reuses the cache.
  await bus.dispatch(ctx, "studio.video.preset.set", { preset: "widescreen" });
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  expect(sampleTerrainElevation.mock.calls.length).toBe(afterFirst);
});

test("a mode.set invalidates the memo and re-resolves the flight once", async () => {
  const bus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });
  const afterFirst = sampleTerrainElevation.mock.calls.length;

  // A mode switch regenerates the shots (a new posePlanSignature), so the next resolve
  // misses the cache and runs the clearance pass again.
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "drone" });
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  expect(sampleTerrainElevation.mock.calls.length).toBeGreaterThan(afterFirst);
});

test("record resolves at full density even after a decimated preview is cached", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
    sampleTerrainElevation,
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // Cache the decimated (strided) preview flight first, under the preview cache key.
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result.ok).toBe(true);
  // The record hands recordPoses the full-density (stride 1) track, byte-for-byte the
  // unstrided resolve and never the decimated preview poses cached under the preview key,
  // so the downloaded artifact is unchanged by the preview decimation.
  const plan = ui.getState().videoExport?.plan;
  const route = ui.getState().videoExport?.route;
  expect(plan && route).toBeTruthy();
  if (plan && route) {
    const expected = resolveCameraTrack(plan, route, () => 2_000, 1);
    const recorded = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[0];
    expect(recorded).toEqual(expected);
  }
});

test("a content-identical route.set updates only the glyph without invalidating the memo", async () => {
  const bus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // Warm and cache a preview flight.
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });
  const afterFirst = sampleTerrainElevation.mock.calls.length;
  const warmsAfterFirst = vi.mocked(videoMap.warmPoses).mock.calls.length;
  const planBefore = ui.getState().videoExport?.plan;

  // The activity glyph resolves from a separate catalog query, so the route-sync hook
  // re-dispatches a fresh but content-identical route object carrying the glyph. That must
  // update ONLY the glyph, not redo the DEM-heavy flight warm + re-resolve + plan regen.
  const sameContentRoute: RouteGeometry = {
    line: fixtureRoute.line.map(([lng, lat]): [number, number] => [lng, lat]),
    ...(fixtureRoute.elevations ? { elevations: [...fixtureRoute.elevations] } : {}),
  };
  const result = await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "https://cdn.test/hiking.png",
    route: sameContentRoute,
  });

  expect(result.ok).toBe(true);
  // The glyph landed, but the plan is the SAME reference (not regenerated).
  expect(ui.getState().videoExport?.activityGlyphUrl).toBe("https://cdn.test/hiking.png");
  expect(ui.getState().videoExport?.plan).toBe(planBefore);
  // The memo survived: a re-seek is a cache hit (no extra sampler calls) and no flight
  // re-warm fired.
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.6 });
  expect(sampleTerrainElevation.mock.calls.length).toBe(afterFirst);
  expect(vi.mocked(videoMap.warmPoses).mock.calls.length).toBe(warmsAfterFirst);
});

test("a route.set with different content invalidates the memo and regenerates the plan", async () => {
  const bus = makeBus();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  const videoMap = createMapClientSpy(vi.fn, { sampleTerrainElevation });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });
  const afterFirst = sampleTerrainElevation.mock.calls.length;
  const warmsAfterFirst = vi.mocked(videoMap.warmPoses).mock.calls.length;
  const planBefore = ui.getState().videoExport?.plan;

  // A genuinely different route (the segment selection changed) has a different content
  // fingerprint, so the full invalidation path runs.
  const otherRoute: RouteGeometry = {
    line: [
      [6, 45],
      [6.1, 45.05],
      [6.2, 45.1],
      [6.3, 45.15],
    ],
  };
  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });

  // The plan is regenerated from the new route (a fresh reference).
  expect(ui.getState().videoExport?.plan).not.toBe(planBefore);
  // The memo was invalidated: the next preview re-resolves (more sampler calls) and
  // re-warms the new route's flight terrain.
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.6 });
  expect(sampleTerrainElevation.mock.calls.length).toBeGreaterThan(afterFirst);
  expect(vi.mocked(videoMap.warmPoses).mock.calls.length).toBeGreaterThan(warmsAfterFirst);
});

test("studio.video.preview.stop returns the status to idle", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.preview.stop", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.record encodes the resolved poses and keeps the blob for download", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result.ok).toBe(true);
  expect(videoMap.recordPoses).toHaveBeenCalledTimes(1);
  const output = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[1];
  expect(output).toMatchObject({ format: "mp4" });
  // The overlay is off by default, so no profile is composited: the recorder takes
  // its no-overlay path.
  const options = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2];
  expect(options?.profile).toBeUndefined();
});

test("studio.video.record composites the profile overlay when it is enabled and the source loaded", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  // Feed the route + the plan-independent profile source the way the route-sync hook
  // does, then enable the overlay and set its units + language.
  await bus.dispatch(ctx, "studio.video.route.set", {
    profileSource: profileSource,
    route: fixtureRoute,
  });
  await bus.dispatch(ctx, "studio.video.profile.toggle", { enabled: true });
  await bus.dispatch(ctx, "studio.video.profile.design.set", { design: "strip" });
  await bus.dispatch(ctx, "studio.video.profile.units.set", {
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
  });
  await bus.dispatch(ctx, "studio.video.profile.language.set", { language: "fr" });

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result.ok).toBe(true);
  const options = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[2];
  // The overlay rides across the seam: the chosen design, the video-scoped format
  // (units + the language used directly as the BCP 47 tag), and one resolved sample
  // per captured pose.
  expect(options?.profile?.design).toBe("strip");
  expect(options?.profile?.format).toEqual({
    language: "fr",
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
    // The overlay burns no temperature, so the scale is pinned rather than carried.
    temperature: "celsius",
  });
  const poses = vi.mocked(videoMap.recordPoses).mock.calls[0]?.[0];
  expect(options?.profile?.samples.length).toBe(poses?.length);
});

test("studio.video.record reports a cancelled run as a structured failure", async () => {
  const bus = makeBus();
  // A recorder that reports a cancel of its own: no blob, no reason, and no run of ours stopped.
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob: null, cancelled: true, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  // A code of its own: nothing failed, so a surface says the recording was cancelled.
  expect(result).toEqual({ code: "canceled", error: "recording cancelled", ok: false });
});

test("studio.video.record says what a run that produced no file answers", () => {
  expect(videoToolContracts["studio.video.record"].description).toContain(
    "Returns `canceled` when a cancel, a close or a newer recording ended the run before it produced a file, and `conflict` when the plan, the route or the overlay changed while it ran",
  );
});

test("studio.video.record answers internal with the recorder's error and returns the wizard to idle", async () => {
  const bus = makeBus();
  // What the recorder resolves when its optional encoder peer is not installed: no blob, not a
  // cancel, and the error naming the install. Reporting it as a cancel would tell the user they
  // stopped something they never touched.
  const error = new Error(
    "Recording needs the optional peer mediabunny. Install it, or pass your own encoderFactory to the recorder.",
  );
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob: null, cancelled: false, error, extension: "mp4" }),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result).toEqual({ code: "internal", error: error.message, ok: false });
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.record returns the wizard to idle when the recorder rejects", async () => {
  // The wizard locks its rail and transport while the status reads "recording", so a run that
  // ended by a throw and left the status behind would lock them with nothing left to release.
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.reject(new Error("the encoder closed")),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result).toMatchObject({ ok: false });
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.record returns the wizard to idle when the terrain warm throws", async () => {
  // The status lands on "recording" before the warms, for the instant feedback a click needs,
  // so a warm that throws is a path the status has to be parked on too.
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => Promise.reject(new Error("the style failed to load")),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result).toMatchObject({ ok: false });
  expect(videoMap.recordPoses).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.cancel during the terrain warm keeps the record from capturing", async () => {
  // The warm frames the route and waits for its terrain, which takes seconds on a cold cache and
  // is exactly when a user reaches for cancel.
  const bus = makeBus();
  let reached = (): void => {};
  const warmReached = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let release = (): void => {};
  const warm = new Promise<void>((resolve) => {
    release = resolve;
  });
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => {
      reached();

      return warm;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const recording = bus.dispatch(ctx, "studio.video.record", {});
  await warmReached;
  await bus.dispatch(ctx, "studio.video.cancel", {});
  release();

  expect(await recording).toMatchObject({ ok: false });
  expect(videoMap.recordPoses).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.record fails when the wizard map is not mounted", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(null);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result).toMatchObject({ ok: false });
});

test("studio.video.cancel returns the status to idle", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.cancel", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.download saves the recorded blob through the context's save seam", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const saved: { file: StudioFile; filename: string }[] = [];
  const { ctx, viewer } = makeCtx(videoMap, (file, filename) => {
    saved.push({ file, filename });
  });
  canExport(viewer);
  await openWithRoute(bus, ctx);
  await bus.dispatch(ctx, "studio.video.record", {});

  const result = await bus.dispatch(ctx, "studio.video.download", {});

  expect(result.ok).toBe(true);
  // One file, named from the wizard's itinerary and the recording's container, carrying the
  // bytes and the type the encoder produced: what crosses the seam is bytes, not the Blob.
  expect(saved.map(({ filename }) => filename)).toEqual(["itin-1.mp4"]);
  expect(saved[0]?.file.contentType).toBe("video/mp4");
  expect(new TextDecoder().decode(saved[0]?.file.bytes)).toBe("x");
});

test("studio.video.download names the file after the published itinerary and its segment", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const saved: string[] = [];
  const { ctx: base, viewer } = makeCtx(videoMap, (_file, filename) => {
    saved.push(filename);
  });
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = { ...base, api: makeApiCtx(["authenticated"], cache).api };
  cache.seed(
    { id: "itin-1", kind: "itinerary", surface: "published" },
    { ...makeItinerary(), name: "Tour du Mont Blanc" },
  );
  canExport(viewer);
  await openWithRoute(bus, ctx);
  await bus.dispatch(ctx, "studio.video.record", {});
  await bus.dispatch(ctx, "studio.video.download", {});

  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1", segmentId: "seg-a" });
  await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });
  await bus.dispatch(ctx, "studio.video.record", {});
  await bus.dispatch(ctx, "studio.video.download", {});

  expect(saved).toEqual(["Tour du Mont Blanc.mp4", "Tour du Mont Blanc - seg-a.mp4"]);
});

test("studio.video.download, on fakeStudioToolContext's default save, writes through the inert seam and reaches no document", async () => {
  // `fakeStudioToolContext` names the inert seam as its save, so a suite built on it writes
  // nothing and reaches no document, and a reach into the page would be recorded here. The fake
  // always names a save, so the handler's own side (no fallback of its own for a context that
  // names none) is held by `scripts/seam-defaults.test.mjs`, not by this test.
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const viewer = fakeViewer();
  canExport(viewer);
  const ctx = fakeStudioToolContext({
    capabilities: new Set<StudioCapability>(["authenticated"]),
    videoMap,
    viewer,
  });
  await openWithRoute(bus, ctx);
  await bus.dispatch(ctx, "studio.video.record", {});
  const touched = trapDocument();

  const result = await bus.dispatch(ctx, "studio.video.download", {});

  expect(touched).toEqual([]);
  expect(result.ok).toBe(true);
});

test("studio.video.download fails when no recording is available", async () => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.video.download", {});

  expect(result).toMatchObject({ ok: false });
});

test("a plan or overlay change clears the recorded blob so a stale download can never save", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canDirect(viewer);
  await openWithRoute(bus, ctx);

  // Every plan- and overlay-mutating verb must invalidate the last encoding: after
  // each one, a download returns the structured no-recording failure rather than
  // saving a file that no longer matches what the wizard shows. Re-record between
  // mutations so each case is exercised against a fresh blob.
  const mutations: (() => Promise<ToolResult>)[] = [
    () => bus.dispatch(ctx, "studio.video.duration.set", { targetDurationMs: 30_000 }),
    () => bus.dispatch(ctx, "studio.video.preset.set", { preset: "square" }),
    () => bus.dispatch(ctx, "studio.video.output.set", { resolution: "720p" }),
    () => bus.dispatch(ctx, "studio.video.mode.set", { mode: "drone" }),
    () => bus.dispatch(ctx, "studio.video.profile.toggle", { enabled: true }),
    () => bus.dispatch(ctx, "studio.video.profile.design.set", { design: "strip" }),
  ];

  for (const mutate of mutations) {
    const recorded = await bus.dispatch(ctx, "studio.video.record", {});
    expect(recorded.ok).toBe(true);

    await mutate();

    const download = await bus.dispatch(ctx, "studio.video.download", {});
    expect(download).toMatchObject({ ok: false });
  }
});

test("shot edits clear the recorded blob in director mode", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canDirect(viewer);
  await openWithRoute(bus, ctx);
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const added = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });
  const shotId = shotIdOf(added);

  const shotMutations: (() => Promise<ToolResult>)[] = [
    () => bus.dispatch(ctx, "studio.video.shot.set", { id: shotId, pitchDeg: 55 }),
    () =>
      bus.dispatch(ctx, "studio.video.shot.addHold", {
        at: 0.7,
        holdMs: 2_000,
        pitchDeg: 60,
        zoom: 14,
      }),
    () => bus.dispatch(ctx, "studio.video.orbit", { at: 0.2, pitchDeg: 60, zoom: 14 }),
    () => bus.dispatch(ctx, "studio.video.shot.remove", { id: shotId }),
  ];

  for (const mutate of shotMutations) {
    const recorded = await bus.dispatch(ctx, "studio.video.record", {});
    expect(recorded.ok).toBe(true);

    await mutate();

    const download = await bus.dispatch(ctx, "studio.video.download", {});
    expect(download).toMatchObject({ ok: false });
  }
});

test("every video tool succeeds for a viewer holding both video entitlements", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canDirect(viewer);

  await openWithRoute(bus, ctx);
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const added = await bus.dispatch(ctx, "studio.video.shot.add", {
    at: 0.5,
    pitchDeg: 60,
    zoom: 14,
  });
  const orbited = await bus.dispatch(ctx, "studio.video.orbit", {
    at: 0.2,
    pitchDeg: 60,
    zoom: 14,
  });
  const output = await bus.dispatch(ctx, "studio.video.output.set", { resolution: "720p" });
  const preview = await bus.dispatch(ctx, "studio.video.preview.start", {});
  const recorded = await bus.dispatch(ctx, "studio.video.record", {});

  expect(added.ok).toBe(true);
  expect(orbited.ok).toBe(true);
  expect(output.ok).toBe(true);
  expect(preview.ok).toBe(true);
  expect(recorded.ok).toBe(true);
});

/**
 * Held is a promise a test settles by hand, beside one that settles when the map double is first
 * asked for it.
 */
interface Held<T> {
  readonly promise: Promise<T>;
  /** Settles `reached`: the double calls it as it is asked. */
  readonly reach: () => void;
  readonly reached: Promise<void>;
  readonly release: (value: T) => void;
}

/** hold builds a {@link Held}. */
const hold = <T = void>(): Held<T> => {
  let release: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  let reach: () => void = () => {};
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });

  return { promise, reach: () => reach(), reached, release: (value) => release(value) };
};

/**
 * flyUntilStopped stands in for a flight in progress: it reports one frame at `fraction` and
 * settles when its signal aborts, as the map's `previewPoses` settles a paused flight.
 */
const flyUntilStopped =
  (fraction: number): MapClient["previewPoses"] =>
  (_poses, options) =>
    new Promise<void>((resolve) => {
      options.onProgress?.({ fraction, phase: "recording" });
      options.signal.addEventListener("abort", () => resolve(), { once: true });
    });

/** The recording a finished run resolves with. */
const finished = (): VideoRecordingResult => ({
  blob: new Blob(["x"], { type: "video/mp4" }),
  cancelled: false,
  extension: "mp4",
});

test.each([
  ["studio.video.preview.start", "studio.video.preview.pause", "prewarmTerrain"],
  ["studio.video.preview.start", "studio.video.cancel", "warmPoses"],
  ["studio.video.preview.play", "studio.video.preview.pause", "warmPoses"],
  ["studio.video.preview.play", "studio.video.preview.stop", "prewarmTerrain"],
] as const)(
  "%s stopped by %s during its %s warm flies nothing afterwards",
  async (fly, stop, warming) => {
    const bus = makeBus();
    const warm = hold();
    const held = (): Promise<void> => {
      warm.reach();

      return warm.promise;
    };
    const videoMap = createMapClientSpy(
      vi.fn,
      warming === "prewarmTerrain" ? { prewarmTerrain: held } : { warmPoses: held },
    );
    const { ctx, viewer, ui } = makeCtx(videoMap);
    canExport(viewer);
    await openWithRoute(bus, ctx);

    const flying = bus.dispatch(ctx, fly, {});
    await warm.reached;
    await bus.dispatch(ctx, stop, {});
    warm.release();

    expect((await flying).ok).toBe(true);
    expect(videoMap.previewPoses).not.toHaveBeenCalled();
    expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
    // A preview stopped while the overview warms starts no further warm.
    if (warming === "prewarmTerrain") {
      expect(videoMap.warmPoses).not.toHaveBeenCalled();
    }
  },
);

test("studio.video.open builds the wizard through its schema, so every member it defaults is there from the open", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);

  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1", segmentId: "seg-a" });

  const opened = ui.getState().videoExport;
  // The profile block is the seed, and no later verb has to supply it.
  expect(opened?.profile).toEqual(defaultVideoExportProfile);
  expect(opened).toMatchObject({
    activityGlyphUrl: null,
    itineraryId: "itin-1",
    profileSource: null,
    route: null,
    segmentId: "seg-a",
    status: { kind: "idle" },
    step: "format",
  });
  // What the store holds is a value the schema takes as it stands.
  expect(videoExportSchema.parse(opened)).toEqual(opened);
});

test("a preview's progress report the status schema refuses is dropped, and the status held stands", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn, {
    previewPoses: (_poses, options) =>
      new Promise<void>((resolve) => {
        options.onProgress?.({ fraction: 0.25, phase: "recording" });
        // A host's own map may report what the wizard's status cannot hold.
        options.onProgress?.({ fraction: Number.NaN, phase: "recording" });
        options.onProgress?.({ fraction: 1.5, phase: "recording" });
        options.signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(videoMap.previewPoses).toHaveBeenCalled());

  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.25, kind: "previewing" });
  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  await flying;
});

test("a recording's progress report with a phase the wizard does not know is dropped", async () => {
  const bus = makeBus();
  const recording = hold<VideoRecordingResult>();
  // Read from text, as a report that crossed a boundary untyped arrives.
  const unknownPhase: { fraction: number; phase: "encoding" } = JSON.parse(
    '{"fraction":0.9,"phase":"muxing"}',
  );
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (_poses, _output, options): Promise<VideoRecordingResult> => {
      options.onProgress?.({ fraction: 0.5, phase: "recording" });
      options.onProgress?.(unknownPhase);
      recording.reach();

      return recording.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const recorded = bus.dispatch(ctx, "studio.video.record", {});
  await recording.reached;

  expect(ui.getState().videoExport?.status).toEqual({
    fraction: 0.5,
    kind: "recording",
    phase: "recording",
  });
  recording.release(finished());
  expect((await recorded).ok).toBe(true);
});

/**
 * sweepingMap is a wizard map whose flight sweep is held open: it records the signal each sweep
 * was handed and settles a sweep when a case releases it, as a map that honours its signal
 * settles one that was ended.
 */
const sweepingMap = (): {
  readonly signals: (AbortSignal | undefined)[];
  readonly sweeps: Held<void>[];
  readonly videoMap: MapClient;
} => {
  const signals: (AbortSignal | undefined)[] = [];
  const sweeps: Held<void>[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (_poses, signal): Promise<void> => {
      const sweep = hold();
      signals.push(signal);
      sweeps.push(sweep);
      sweep.reach();

      return sweep.promise;
    },
  });

  return { signals, sweeps, videoMap };
};

/** sweepBegun resolves once the map has been asked for its `count`th flight sweep. */
const sweepBegun = (sweeps: readonly Held<void>[], count: number): Promise<void> =>
  waitUntil(() => expect(sweeps).toHaveLength(count));

test.each([
  "studio.video.preview.pause",
  "studio.video.preview.stop",
  "studio.video.cancel",
  "studio.video.close",
] as const)("%s during a preview's flight warm ends the sweep", async (stop) => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await sweepBegun(sweeps, 1);
  expect(signals[0]?.aborted).toBe(false);

  await bus.dispatch(ctx, stop, {});

  // The sweep moves the camera for seconds on a cold cache: the reader asked for it to stop.
  expect(signals[0]?.aborted).toBe(true);
  sweeps[0]?.release();
  expect((await flying).ok).toBe(true);
  expect(videoMap.previewPoses).not.toHaveBeenCalled();
});

test("a flight warm cut short is not held as done: the next preview sweeps again", async () => {
  const bus = makeBus();
  const { sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const first = bus.dispatch(ctx, "studio.video.preview.start", {});
  await sweepBegun(sweeps, 1);
  await bus.dispatch(ctx, "studio.video.preview.pause", {});
  sweeps[0]?.release();
  await first;

  // The sweep covered part of the flight, so the route is not warm.
  const second = bus.dispatch(ctx, "studio.video.preview.start", {});
  await sweepBegun(sweeps, 2);
  sweeps[1]?.release();

  expect((await second).ok).toBe(true);
  expect(videoMap.previewPoses).toHaveBeenCalledTimes(1);
  // A sweep that ran to its end is the route's: a third preview starts none.
  await bus.dispatch(ctx, "studio.video.preview.start", {});
  expect(sweeps).toHaveLength(2);
});

test("the pause a surface chains after a seek leaves the seek's flight warm to finish, and the seek parks", async () => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await sweepBegun(sweeps, 1);
  await bus.dispatch(ctx, "studio.video.preview.pause", {});

  // A pause takes no camera: the seek still waits on the sweep, so the sweep goes on.
  expect(signals[0]?.aborted).toBe(false);
  sweeps[0]?.release();
  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  expect(sweeps).toHaveLength(1);
});

test("a pause leaves the sweep a seek still waits on, though the preview that shared it stopped", async () => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await sweepBegun(sweeps, 1);
  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.25 });
  // The seek shares the sweep in progress once it has read the overview warm.
  await new Promise<void>((resolve) => setImmediate(resolve));
  await bus.dispatch(ctx, "studio.video.preview.pause", {});

  expect(signals[0]?.aborted).toBe(false);
  sweeps[0]?.release();
  expect((await flying).ok).toBe(true);
  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  expect(videoMap.previewPoses).not.toHaveBeenCalled();
});

test("a sweep every dispatch has left ends: a seek a preview overtook, and that preview paused", async () => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await sweepBegun(sweeps, 1);
  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await new Promise<void>((resolve) => setImmediate(resolve));
  await bus.dispatch(ctx, "studio.video.preview.pause", {});

  expect(signals[0]?.aborted).toBe(true);
  sweeps[0]?.release();
  expect(await seeking).toMatchObject({ data: { parked: false }, ok: true });
  expect((await flying).ok).toBe(true);
  expect(videoMap.jumpToPose).not.toHaveBeenCalled();
});

test("a recording ends a flight warm still sweeping, and sweeps for itself under its own signal", async () => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await sweepBegun(sweeps, 1);
  const recording = bus.dispatch(ctx, "studio.video.record", {});
  await sweepBegun(sweeps, 2);

  // Two sweeps would fight for the camera, so the seek's ends as the recording takes it.
  expect(signals[0]?.aborted).toBe(true);
  expect(signals[1]?.aborted).toBe(false);
  expect(signals[1]).not.toBe(signals[0]);
  sweeps[0]?.release();
  sweeps[1]?.release();
  expect(await seeking).toMatchObject({ data: { parked: false }, ok: true });
  await recording;
});

test("a wizard closed and opened again during a preview's warm-up is not flown by that preview", async () => {
  const bus = makeBus();
  const warm = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await warm.reached;
  await bus.dispatch(ctx, "studio.video.close", {});
  await openWithRoute(bus, ctx);
  warm.release();
  await flying;

  expect(videoMap.previewPoses).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test.each(["studio.video.preview.start", "studio.video.preview.play"] as const)(
  "%s whose fly rejects answers internal and leaves no run installed",
  async (fly) => {
    const bus = makeBus();
    const signals: AbortSignal[] = [];
    const videoMap = createMapClientSpy(vi.fn, {
      previewPoses: (_poses, options): Promise<void> => {
        signals.push(options.signal);

        return Promise.reject(new Error("the marker threw"));
      },
    });
    const { ctx, viewer, ui } = makeCtx(videoMap);
    canExport(viewer);
    await openWithRoute(bus, ctx);

    const result = await bus.dispatch(ctx, fly, {});

    expect(result).toMatchObject({ code: "internal", ok: false });
    // The transport reads the status, so a fly that threw may not leave it on `previewing`.
    expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
    // No run is left for a later pause to stop.
    await bus.dispatch(ctx, "studio.video.preview.pause", {});
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);
  },
);

test("studio.video.record tells a map that cannot record from a cancel", async () => {
  const bus = makeBus();
  // The spy's own recorder answers as a map with no recorder does: no blob, `cancelled` and
  // `reason: "unavailable"`.
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result).toEqual({
    code: "no-map",
    error: "recording unavailable: the wizard map could not start a capture",
    ok: false,
  });
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("studio.video.record answers internal for a recorder that resolves nothing at all", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob: null, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result).toEqual({ code: "internal", error: "recording produced no video", ok: false });
});

test("a context that names no camera planner resolves through the absence the seams state", async () => {
  const bus = makeBus();
  const resolveTrack = vi.spyOn(studioSeamAbsences.cameraPlanner, "resolveTrack");
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  expect(result.ok).toBe(true);
  expect(resolveTrack).toHaveBeenCalled();
});

/** A loop from a trailhead and back, and the same vertices walked the other way round. */
const loop: RouteGeometry = {
  line: [
    [6, 45],
    [6.02, 45.01],
    [6.04, 45.02],
    [6, 45],
  ],
};
const loopReversed: RouteGeometry = { line: [...loop.line].reverse() };

/** {@link fixtureRoute} with its one interior vertex moved: the same count and the same ends. */
const fixtureRouteRerouted: RouteGeometry = {
  line: [
    [6, 45],
    [6.03, 45.02],
    [6.04, 45.02],
  ],
};

test.each([
  ["one interior vertex moved", fixtureRoute, fixtureRouteRerouted],
  ["a loop walked the other way round", loop, loopReversed],
])(
  "a route.set that differs only between its ends replaces the route: %s",
  async (_name, stored, next) => {
    const bus = makeBus();
    const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
    canExport(viewer);
    await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
    await bus.dispatch(ctx, "studio.video.route.set", { route: stored });
    const planBefore = ui.getState().videoExport?.plan;

    const result = await bus.dispatch(ctx, "studio.video.route.set", { route: next });

    expect(result).toMatchObject({ ok: true, summary: "Set the video route geometry." });
    expect(ui.getState().videoExport?.route).toEqual(next);
    expect(ui.getState().videoExport?.plan).not.toBe(planBefore);
  },
);

test("a route.set that moves only the jumps replaces the route", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.video.route.set", {
    route: { ...fixtureRoute, jumps: [2] },
  });

  expect(result).toMatchObject({ ok: true, summary: "Set the video route geometry." });
  expect(ui.getState().videoExport?.route?.jumps).toEqual([2]);
});

test("a plan change while the recorder runs stops the recording and leaves nothing to download", async () => {
  const bus = makeBus();
  const recording = hold<VideoRecordingResult>();
  const signals: AbortSignal[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (_poses, _output, options): Promise<VideoRecordingResult> => {
      signals.push(options.signal);
      recording.reach();

      return recording.promise;
    },
  });
  const saved: string[] = [];
  const { ctx, viewer, ui } = makeCtx(videoMap, (_file, filename) => {
    saved.push(filename);
  });
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const recorded = bus.dispatch(ctx, "studio.video.record", {});
  await recording.reached;
  await bus.dispatch(ctx, "studio.video.duration.set", { targetDurationMs: 30_000 });

  // The run is told to stop, and the wizard is released at once.
  expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });

  // A recorder a host supplies may finish the file all the same: it is not the plan's any more.
  recording.release(finished());

  expect(await recorded).toEqual({
    code: "conflict",
    error: "recording stopped: the plan, the route or the overlay changed while it ran",
    ok: false,
  });
  expect(await bus.dispatch(ctx, "studio.video.download", {})).toMatchObject({ ok: false });
  expect(saved).toEqual([]);
});

test("a plan change while a recording warms keeps it from capturing a frame", async () => {
  const bus = makeBus();
  const warm = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canDirect(viewer);
  await openWithRoute(bus, ctx);

  const recorded = bus.dispatch(ctx, "studio.video.record", {});
  await warm.reached;
  await bus.dispatch(ctx, "studio.video.output.set", { fps: 60 });
  warm.release();

  expect(await recorded).toMatchObject({ code: "conflict", ok: false });
  expect(videoMap.recordPoses).not.toHaveBeenCalled();
});

test("a recording cancelled during its flight warm caches nothing, so the next one warms again", async () => {
  const bus = makeBus();
  const warm = hold();
  const sampleTerrainElevation = vi.fn(() => 2_000);
  let warms = 0;
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
    sampleTerrainElevation,
    // The first sweep is held open, and every later one settles at once.
    warmPoses: (): Promise<void> => {
      warms += 1;
      if (warms > 1) {
        return Promise.resolve();
      }

      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const cancelled = bus.dispatch(ctx, "studio.video.record", {});
  await warm.reached;
  await bus.dispatch(ctx, "studio.video.cancel", {});
  warm.release();

  expect(await cancelled).toEqual({ code: "canceled", error: "recording cancelled", ok: false });
  // The cancelled run resolved no clearance against the half-warmed terrain.
  expect(sampleTerrainElevation).not.toHaveBeenCalled();

  const result = await bus.dispatch(ctx, "studio.video.record", {});

  expect(result.ok).toBe(true);
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(2);
  expect(sampleTerrainElevation).toHaveBeenCalled();
});

test("seeks that overlap a route's first warm share it, and the camera follows the last one", async () => {
  const bus = makeBus();
  const warm = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const first = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });
  await warm.reached;
  const second = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.8 });
  warm.release();

  expect(await first).toMatchObject({ data: { parked: false }, ok: true });
  expect(await second).toMatchObject({ data: { parked: true }, ok: true });
  expect(videoMap.prewarmTerrain).toHaveBeenCalledTimes(1);
  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  expect(videoMap.jumpToPose).toHaveBeenCalledTimes(1);
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.8, kind: "parked" });
});

test("seeks that overlap a route's flight warm share it too", async () => {
  const bus = makeBus();
  const warm = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const first = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });
  await warm.reached;
  const second = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.8 });
  warm.release();
  await Promise.all([first, second]);

  expect(videoMap.warmPoses).toHaveBeenCalledTimes(1);
  expect(videoMap.jumpToPose).toHaveBeenCalledTimes(1);
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.8, kind: "parked" });
});

test.each([
  "studio.video.preview.pause",
  "studio.video.preview.stop",
  "studio.video.cancel",
] as const)("%s dispatched while a seek warms leaves that seek to park", async (stop) => {
  // A surface that pauses after a seek whatever the seek answered dispatches that pause while
  // a newer seek still warms. The pause has no flight to stop: the newer seek is the camera's,
  // and it parks.
  const bus = makeBus();
  const warm = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.8 });
  await warm.reached;
  await bus.dispatch(ctx, stop, {});
  warm.release();

  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  expect(videoMap.jumpToPose).toHaveBeenCalledTimes(1);
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.8, kind: "parked" });
});

test("a close during a seek's warm leaves the camera where it is", async () => {
  const bus = makeBus();
  const warm = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.8 });
  await warm.reached;
  await bus.dispatch(ctx, "studio.video.close", {});
  await openWithRoute(bus, ctx);
  warm.release();

  expect(await seeking).toMatchObject({ data: { parked: false }, ok: true });
  expect(videoMap.jumpToPose).not.toHaveBeenCalled();
});

test("a park whose seek a preview overtook pauses nothing, and the preview flies on", async () => {
  const bus = makeBus();
  const warm = hold();
  const signals: AbortSignal[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    previewPoses: (poses, options): Promise<void> => {
      signals.push(options.signal);

      return flyUntilStopped(0.5)(poses, options);
    },
    warmPoses: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // The park the example of `previewRefreshDisposition` gives a surface, statement for
  // statement: the pause follows a seek that parked, and no other.
  const park = async (fraction: number): Promise<void> => {
    const seek = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction });
    if (seek.ok && seek.data.parked) {
      await bus.dispatch(ctx, "studio.video.preview.pause", {});
    }
  };

  const parking = park(0.3);
  await warm.reached;
  // Play pressed while the park still warms: the preview takes the camera from the seek.
  const playing = bus.dispatch(ctx, "studio.video.preview.play", {});
  warm.release();
  await parking;

  await waitUntil(() => {
    expect(signals).toHaveLength(1);
  });
  expect(signals.map((signal) => signal.aborted)).toEqual([false]);
  expect(videoMap.jumpToPose).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "previewing" });

  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  expect(await playing).toMatchObject({ ok: true, summary: "Played the video preview." });
});

test("a warm that rejects is not recorded as done, and the next dispatch warms again", async () => {
  const bus = makeBus();
  let warms = 0;
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => {
      warms += 1;

      return warms === 1
        ? Promise.reject(new Error("the style failed to load"))
        : Promise.resolve();
    },
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const failed = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });
  const parked = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.2 });

  expect(failed).toMatchObject({ code: "internal", ok: false });
  expect(parked).toMatchObject({ data: { parked: true }, ok: true });
  expect(videoMap.prewarmTerrain).toHaveBeenCalledTimes(2);
});

test("studio.video.output.set derives the bitrate from the tiers it changes", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canDirect(viewer);
  await openWithRoute(bus, ctx);

  // A fresh plan states no bitrate, and the recorder's own fallback is the high tier.
  await bus.dispatch(ctx, "studio.video.output.set", { quality: "low" });

  const low = bitrateForOutput("1080p", 30, "low");
  expect(ui.getState().videoExport?.plan.output.bitrateMbps).toBe(low);
  await bus.dispatch(ctx, "studio.video.record", {});
  expect(vi.mocked(videoMap.recordPoses).mock.calls[0]?.[1]).toMatchObject({ bitrateMbps: low });

  // A preset stamps its own bitrate, which a later resolution may not keep.
  await bus.dispatch(ctx, "studio.video.preset.set", { preset: "widescreen" });
  await bus.dispatch(ctx, "studio.video.output.set", { resolution: "2160p" });

  expect(ui.getState().videoExport?.plan.output.bitrateMbps).toBe(
    bitrateForOutput("2160p", 30, "low"),
  );
});

test("a member a partial edit states as undefined leaves the plan's own", async () => {
  // A host forwards a value it may not have (`fps: settings.fps`), and the schema takes a
  // member stated as `undefined` as one left out. So does the merge: the plan keeps its own.
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const id = shotIdOf(
    await bus.dispatch(ctx, "studio.video.shot.add", { at: 0.5, pitchDeg: 60, zoom: 14 }),
  );

  const output = await bus.dispatch(ctx, "studio.video.output.set", {
    aspect: "1:1",
    fps: undefined,
    resolution: undefined,
  });
  const shot = await bus.dispatch(ctx, "studio.video.shot.set", {
    id,
    pitchDeg: undefined,
    zoom: 12,
  });

  expect(output.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.output).toMatchObject({
    aspect: "1:1",
    fps: 30,
    resolution: "1080p",
  });
  expect(shot.ok).toBe(true);
  expect(ui.getState().videoExport?.plan.shots[0]).toMatchObject({ pitchDeg: 60, zoom: 12 });
});

test("studio.video.output.set keeps a bitrate its caller names, and one no tier moved", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  await bus.dispatch(ctx, "studio.video.output.set", { bitrateMbps: 20, quality: "low" });
  expect(ui.getState().videoExport?.plan.output.bitrateMbps).toBe(20);

  // The frame's shape is no tier: the bitrate named before stands.
  await bus.dispatch(ctx, "studio.video.output.set", { aspect: "1:1" });
  expect(ui.getState().videoExport?.plan.output.bitrateMbps).toBe(20);
});

test.each([
  ["studio.video.step.set", { step: "review" }],
  ["studio.video.profile.toggle", { enabled: true }],
  ["studio.video.profile.design.set", { design: "strip" }],
  ["studio.video.profile.units.set", { length: "imperial", pace: "per-time", slope: "degrees" }],
  ["studio.video.profile.language.set", { language: "fr" }],
] as const)("%s answers no-session when no wizard is open", async (verb, input) => {
  const bus = makeBus();
  const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);

  const result = await bus.dispatch(ctx, verb, input);

  expect(result).toEqual({ code: "no-session", error: "video wizard is not open", ok: false });
});

test("studio.video.preview.play resumes the flight where a pause left it", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn, { previewPoses: flyUntilStopped(0.5) });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const first = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => {
    expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "previewing" });
  });
  await bus.dispatch(ctx, "studio.video.preview.pause", {});
  await first;
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });

  const resumed = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => {
    expect(videoMap.previewPoses).toHaveBeenCalledTimes(2);
  });

  const [whole = [], wholeOptions] = vi.mocked(videoMap.previewPoses).mock.calls[0] ?? [];
  const [rest, restOptions] = vi.mocked(videoMap.previewPoses).mock.calls[1] ?? [];
  const from = Math.round(0.5 * (whole.length - 1));
  const startFraction = from / (whole.length - 1);
  expect(from).toBeGreaterThan(0);
  expect(rest).toEqual(whole.slice(from));
  expect(restOptions?.markers).toEqual(wholeOptions?.markers?.slice(from));
  // The rest of the flight plays for the rest of the plan's wall clock.
  expect(restOptions?.planDurationMs).toBeCloseTo(
    (wholeOptions?.planDurationMs ?? 0) * (1 - startFraction),
  );
  // The double reports the half of what it was handed, which is further along the whole flight.
  const status = ui.getState().videoExport?.status;
  expect(status?.kind).toBe("previewing");
  expect(status?.kind === "previewing" ? status.fraction : null).toBeCloseTo(
    startFraction + 0.5 * (1 - startFraction),
  );

  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  expect(await resumed).toMatchObject({ ok: true, summary: "Resumed the video preview." });
});

test("studio.video.preview.play tells a model each thing it does", () => {
  // The description is what a model picks the verb by, so it states the resume, the flight on
  // from a parked frame, the case with neither, which the handler answers by flying from the
  // first frame, and the itinerary it refuses.
  expect(videoToolContracts["studio.video.preview.play"].description).toBe(
    "Resume the paused video preview flight, fly on from the frame a seek parked the camera on, or fly from the first frame when there is neither. Refused while the wizard's itinerary is personal.",
  );
});

test("studio.video.preview.seek tells a model where it leaves the wizard", () => {
  const { description } = videoToolContracts["studio.video.preview.seek"];

  // The status is what a surface and a model read the camera's rest from.
  expect(description).toContain(
    "the camera is parked on that frame and the wizard's status reads `parked` at the fraction",
  );
  expect(description).toContain("Answers `parked`: false when");
});

test("studio.video.cancel tells a model both runs it stops", () => {
  // The verb stops the recording or the preview, whichever is in flight, and a model that
  // read of the recording alone would not pick it to stop a preview.
  expect(videoToolContracts["studio.video.cancel"].description).toBe(
    "Cancel the video recording in progress, or stop the live video preview flight in progress.",
  );
});

test.each([
  ["nothing was paused", []],
  ["a stop reset the flight", ["studio.video.preview.stop"]],
  // The park a plan's refresh makes: the pause lands the status on idle, which no reader's
  // seek does, so the next play is of the whole plan.
  [
    "a refresh parked the camera elsewhere",
    ["studio.video.preview.seek", "studio.video.preview.pause"],
  ],
] as const)(
  "studio.video.preview.play flies from the first frame when %s",
  async (_name, after) => {
    const bus = makeBus();
    const videoMap = createMapClientSpy(vi.fn, { previewPoses: flyUntilStopped(0.5) });
    const { ctx, viewer } = makeCtx(videoMap);
    canExport(viewer);
    await openWithRoute(bus, ctx);

    if (after.length > 0) {
      // A flight paused half way, which the verb after it forgets.
      const first = bus.dispatch(ctx, "studio.video.preview.start", {});
      await waitUntil(() => {
        expect(videoMap.previewPoses).toHaveBeenCalledTimes(1);
      });
      await bus.dispatch(ctx, "studio.video.preview.pause", {});
      await first;
    }

    for (const verb of after) {
      await bus.dispatch(ctx, verb, verb === "studio.video.preview.seek" ? { fraction: 0.1 } : {});
    }

    const played = bus.dispatch(ctx, "studio.video.preview.play", {});
    const flights = after.length > 0 ? 2 : 1;
    await waitUntil(() => {
      expect(videoMap.previewPoses).toHaveBeenCalledTimes(flights);
    });
    await bus.dispatch(ctx, "studio.video.preview.stop", {});

    expect(await played).toMatchObject({ ok: true, summary: "Played the video preview." });
    const calls = vi.mocked(videoMap.previewPoses).mock.calls;
    expect(calls.at(-1)?.[0]).toEqual(calls[0]?.[0]);
  },
);

test("studio.video.preview.pause stops the flight and parks the status on idle", async () => {
  const bus = makeBus();
  const signals: AbortSignal[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    previewPoses: (poses, options): Promise<void> => {
      signals.push(options.signal);

      return flyUntilStopped(0.25)(poses, options);
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => {
    expect(signals).toHaveLength(1);
  });
  const result = await bus.dispatch(ctx, "studio.video.preview.pause", {});

  expect(result).toMatchObject({ ok: true, summary: "Paused the video preview." });
  expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
  expect((await flying).ok).toBe(true);
});

test.each([
  ["studio.video.preview.start", {}],
  ["studio.video.preview.play", {}],
  ["studio.video.preview.pause", {}],
  ["studio.video.preview.stop", {}],
  ["studio.video.preview.seek", { fraction: 0.5 }],
] as const)(
  "%s is refused while a recording runs, and the recording carries on",
  async (verb, input) => {
    const bus = makeBus();
    const recording = hold<VideoRecordingResult>();
    const signals: AbortSignal[] = [];
    const videoMap = createMapClientSpy(vi.fn, {
      recordPoses: (_poses, _output, options): Promise<VideoRecordingResult> => {
        signals.push(options.signal);
        options.onProgress?.({ fraction: 0.1, phase: "recording" });
        recording.reach();

        return recording.promise;
      },
    });
    const { ctx, viewer, ui } = makeCtx(videoMap);
    canExport(viewer);
    await openWithRoute(bus, ctx);

    const recorded = bus.dispatch(ctx, "studio.video.record", {});
    await recording.reached;
    const result = await bus.dispatch(ctx, verb, input);

    expect(result).toEqual({
      code: "edit-in-progress",
      error: "a video recording is in progress: cancel it with studio.video.cancel first",
      ok: false,
    });
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);
    expect(videoMap.jumpToPose).not.toHaveBeenCalled();
    expect(videoMap.previewPoses).not.toHaveBeenCalled();
    expect(ui.getState().videoExport?.status).toEqual({
      fraction: 0.1,
      kind: "recording",
      phase: "recording",
    });

    recording.release(finished());
    expect((await recorded).ok).toBe(true);
  },
);

test("studio.video.cancel says which run it stopped", async () => {
  const bus = makeBus();
  const recording = hold<VideoRecordingResult>();
  const videoMap = createMapClientSpy(vi.fn, {
    previewPoses: flyUntilStopped(0.5),
    recordPoses: (): Promise<VideoRecordingResult> => {
      recording.reach();

      return recording.promise;
    },
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  expect(await bus.dispatch(ctx, "studio.video.cancel", {})).toMatchObject({
    ok: true,
    summary: "No video recording or preview is in progress.",
  });

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => {
    expect(videoMap.previewPoses).toHaveBeenCalledTimes(1);
  });
  expect(await bus.dispatch(ctx, "studio.video.cancel", {})).toMatchObject({
    ok: true,
    summary: "Stopped the video preview.",
  });
  await flying;

  const recorded = bus.dispatch(ctx, "studio.video.record", {});
  await recording.reached;
  expect(await bus.dispatch(ctx, "studio.video.cancel", {})).toMatchObject({
    ok: true,
    summary: "Cancelled the video recording.",
  });
  recording.release({ blob: null, cancelled: true, extension: "mp4" });
  expect(await recorded).toEqual({ code: "canceled", error: "recording cancelled", ok: false });
});

test("a frame the recorder reports after a cancel leaves the wizard idle", async () => {
  const bus = makeBus();
  const recording = hold<VideoRecordingResult>();
  const recorder: { report: (fraction: number) => void } = { report: () => {} };
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (_poses, _output, options): Promise<VideoRecordingResult> => {
      recorder.report = (fraction) => options.onProgress?.({ fraction, phase: "recording" });
      recording.reach();

      return recording.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const recorded = bus.dispatch(ctx, "studio.video.record", {});
  await recording.reached;
  await bus.dispatch(ctx, "studio.video.cancel", {});
  // The recorder reads its signal at the top of a frame, so the one in flight still reports.
  recorder.report(0.4);
  recording.release({ blob: null, cancelled: true, extension: "mp4" });
  await recorded;

  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("an orbit at the end of the route keeps its keyframes ascending and on the route", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  const result = await bus.dispatch(ctx, "studio.video.orbit", { at: 1, pitchDeg: 60, zoom: 14 });

  expect(result.ok).toBe(true);
  const progress = (ui.getState().videoExport?.plan.shots ?? []).map((shot) => shot.at);
  expect(progress.length).toBeGreaterThan(1);
  expect(progress.every((at) => at <= 1)).toBe(true);
  expect(progress.every((at, index) => index === 0 || at > (progress[index - 1] ?? at))).toBe(true);
});

test("an orbit of one counter-clockwise turn steps the heading back by thirds over its dwell", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  await bus.dispatch(ctx, "studio.video.orbit", {
    at: 0.4,
    clockwise: false,
    dwellMs: 6_000,
    pitchDeg: 60,
    zoom: 14,
  });

  const shots = ui.getState().videoExport?.plan.shots ?? [];
  expect(shots.map((shot) => shot.bearingDeg)).toEqual([0, 240, 120, 0]);
  expect(shots.reduce((total, shot) => total + shot.holdMs, 0)).toBeCloseTo(6_000);
  expect(shots.map((shot) => shot.holdMs)).toEqual([1_500, 1_500, 1_500, 1_500]);
  // The window an orbit is laid across is small beside the route, and starts where it was asked.
  expect(shots[0]?.at).toBe(0.4);
  expect((shots.at(-1)?.at ?? 1) - 0.4).toBeLessThan(0.001);
});

test("studio.video.shot.set that moves a keyframe past its neighbour reorders the list", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  const early = shotIdOf(
    await bus.dispatch(ctx, "studio.video.shot.add", { at: 0.2, pitchDeg: 60, zoom: 14 }),
  );
  const middle = shotIdOf(
    await bus.dispatch(ctx, "studio.video.shot.add", { at: 0.6, pitchDeg: 60, zoom: 14 }),
  );
  const late = shotIdOf(
    await bus.dispatch(ctx, "studio.video.shot.add", { at: 0.9, pitchDeg: 60, zoom: 14 }),
  );

  await bus.dispatch(ctx, "studio.video.shot.set", { at: 0.7, id: early });

  // Between its two neighbours: a shot left in place and a shot put at the end both read wrong.
  expect(ui.getState().videoExport?.plan.shots.map((shot) => shot.id)).toEqual([
    middle,
    early,
    late,
  ]);
});

test("studio.video.shot.addHold parks the camera on the route's own heading for its dwell", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  const id = shotIdOf(
    await bus.dispatch(ctx, "studio.video.shot.addHold", {
      at: 0.25,
      holdMs: 2_000,
      pitchDeg: 50,
      zoom: 13,
    }),
  );

  expect(ui.getState().videoExport?.plan.shots).toEqual([
    { at: 0.25, bearingMode: "follow", holdMs: 2_000, id, pitchDeg: 50, speedScale: 1, zoom: 13 },
  ]);
});

test("studio.video.mode.set to the mode a plan already has keeps the plan and its shots", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canDirect(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });
  await bus.dispatch(ctx, "studio.video.shot.add", { at: 0.2, pitchDeg: 60, zoom: 14 });
  await bus.dispatch(ctx, "studio.video.shot.add", { at: 0.6, pitchDeg: 60, zoom: 14 });
  const before = ui.getState().videoExport?.plan;

  const result = await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.plan).toBe(before);
  expect(ui.getState().videoExport?.plan.shots).toHaveLength(2);
});

test("two studios in one realm each keep their own recording", async () => {
  const bus = makeBus();
  const recording = hold<VideoRecordingResult>();
  const signals: AbortSignal[] = [];
  const first = makeCtx(
    createMapClientSpy(vi.fn, {
      recordPoses: (_poses, _output, options): Promise<VideoRecordingResult> => {
        signals.push(options.signal);
        recording.reach();

        return recording.promise;
      },
    }),
  );
  const saved: string[] = [];
  const second = makeCtx(createMapClientSpy(vi.fn), (_file, filename) => {
    saved.push(filename);
  });
  canExport(first.viewer);
  canExport(second.viewer);
  await openWithRoute(bus, first.ctx);

  const recorded = bus.dispatch(first.ctx, "studio.video.record", {});
  await recording.reached;
  await openWithRoute(bus, second.ctx, "itin-2");

  // Opening a wizard in the second studio stops nothing in the first.
  expect(signals.map((signal) => signal.aborted)).toEqual([false]);

  recording.release(finished());
  expect((await recorded).ok).toBe(true);

  // And the first studio's file is not the second's to save.
  expect(await bus.dispatch(second.ctx, "studio.video.download", {})).toMatchObject({ ok: false });
  expect(saved).toEqual([]);
  expect((await bus.dispatch(first.ctx, "studio.video.download", {})).ok).toBe(true);
});

test.each([
  ["studio.video.shot.set", { id: "missing", pitchDeg: 30 }, "no camera shot with id missing"],
  ["studio.video.shot.remove", { id: "missing" }, "no camera shot with id missing"],
  ["studio.video.download", {}, "no recorded video to download"],
] as const)(
  "%s answers not-found for what the wizard does not hold",
  async (verb, input, error) => {
    const bus = makeBus();
    const { ctx, viewer } = makeCtx(createMapClientSpy(vi.fn));
    canDirect(viewer);
    await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
    await bus.dispatch(ctx, "studio.video.mode.set", { mode: "director" });

    const result = await bus.dispatch(ctx, verb, input);

    expect(result).toEqual({ code: "not-found", error, ok: false });
  },
);

test.each([
  ["studio.video.preview.start", {}],
  ["studio.video.preview.play", {}],
  ["studio.video.preview.seek", { fraction: 0.5 }],
  ["studio.video.record", {}],
] as const)("%s answers not-found while the wizard holds no route", async (verb, input) => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, verb, input);

  expect(result).toEqual({
    code: "not-found",
    error: "no usable route geometry for the itinerary",
    ok: false,
  });
  expect(videoMap.prewarmTerrain).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("the overview warm frames a route across the antimeridian the short way round", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", {
    route: {
      line: [
        [179.9, -16.5],
        [-179.9, -16.6],
      ],
    },
  });

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  const [west = 0, , east = 0] = vi.mocked(videoMap.prewarmTerrain).mock.calls[0]?.[0] ?? [];
  expect(east - west).toBeGreaterThan(0);
  expect(east - west).toBeLessThan(1);
});

/** otherRoute is a second route, a degree east and north of {@link fixtureRoute}. */
const otherRoute: RouteGeometry = {
  line: [
    [7, 46],
    [7.02, 46.01],
    [7.04, 46.02],
  ],
};

/** longitudeOf reads the whole degree of longitude a pose is centred on. */
const longitudeOf = (pose: RecordingCamera | undefined): number =>
  Math.floor(pose?.center[0] ?? Number.NaN);

/**
 * heldOverviewMap builds a wizard map whose first overview warm is held, and which records the
 * longitude each flight warm sweeps and each preview flies.
 */
const heldOverviewMap = (): {
  flown: number[];
  map: MapClient;
  swept: number[];
  warm: Held<void>;
} => {
  const warm = hold();
  let overviewWarms = 0;
  const swept: number[] = [];
  const flown: number[] = [];
  const map = createMapClientSpy(vi.fn, {
    previewPoses: (poses): Promise<void> => {
      flown.push(longitudeOf(poses[0]));

      return Promise.resolve();
    },
    prewarmTerrain: (): Promise<void> => {
      overviewWarms += 1;
      if (overviewWarms > 1) {
        return Promise.resolve();
      }

      warm.reach();

      return warm.promise;
    },
    warmPoses: (poses): Promise<void> => {
      swept.push(longitudeOf(poses[0]));

      return Promise.resolve();
    },
  });

  return { flown, map, swept, warm };
};

test("a seek states where it parked as a status no flight states, so a surface reads the camera at rest", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seek = await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  // `previewing` is a flight in the air: a transport that read it would offer Pause over a
  // camera that is not moving.
  expect(seek).toMatchObject({ data: { parked: true }, ok: true });
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "parked" });
});

test.each(["studio.video.preview.pause", "studio.video.preview.stop"] as const)(
  "a seek parked on the last frame, then %s, never reads as a flight that reached its end",
  async (after) => {
    const bus = makeBus();
    const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
    canExport(viewer);
    await openWithRoute(bus, ctx);
    const stated: (VideoExportStatus | undefined)[] = [];
    const unwatch = ui.subscribe((state, previous) => {
      if (state.videoExport?.status !== previous.videoExport?.status) {
        stated.push(state.videoExport?.status);
      }
    });

    await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 1 });
    await bus.dispatch(ctx, after, {});
    unwatch();

    // A flight that ran to its end states `previewing` at 1 and then idle, which is what a loop
    // replays on. A park and the stop after it state neither.
    expect(stated).toEqual([{ fraction: 1, kind: "parked" }, { kind: "idle" }]);
  },
);

test("a seek asked for while a preview flies parks once the stopped flight has given the camera back", async () => {
  const bus = makeBus();
  const events: string[] = [];
  const landing = hold();
  const signals: AbortSignal[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    jumpToPose: (): void => {
      events.push("jump");
    },
    // The shipped map restores the camera it found as its fly settles on the aborted signal,
    // which is a turn or more after the abort.
    previewPoses: (_poses, options): Promise<void> =>
      new Promise<void>((resolve) => {
        signals.push(options.signal);
        options.signal.addEventListener(
          "abort",
          () => {
            void landing.promise.then(() => {
              events.push("restore");
              resolve();
            });
          },
          { once: true },
        );
      }),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(signals).toHaveLength(1));
  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await waitUntil(() => expect(signals[0]?.aborted).toBe(true));

  // The stopped flight still holds the camera: a jump made at this point is overwritten by its
  // restore.
  expect(events).toEqual([]);
  landing.release();

  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  await flying;
  expect(events).toEqual(["restore", "jump"]);
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "parked" });
});

test.each([
  [
    "another camera planner",
    (ctx: StudioToolContext): StudioToolContext => ({
      ...ctx,
      cameraPlanner: synchronousCameraPlanner(),
    }),
  ],
  [
    "a viewer since entitled to white-label",
    (ctx: StudioToolContext, viewer: FakeViewer): StudioToolContext => {
      viewer.setEntitlements("video-export", "white-label");

      return ctx;
    },
  ],
])(
  "a seek dispatched under %s parks once the flight it stopped has given the camera back",
  async (_name, change) => {
    const bus = makeBus();
    const events: string[] = [];
    const landing = hold();
    const signals: AbortSignal[] = [];
    const videoMap = createMapClientSpy(vi.fn, {
      jumpToPose: (): void => {
        events.push("jump");
      },
      previewPoses: (_poses, options): Promise<void> =>
        new Promise<void>((resolve) => {
          signals.push(options.signal);
          options.signal.addEventListener(
            "abort",
            () => {
              void landing.promise.then(() => {
                events.push("restore");
                resolve();
              });
            },
            { once: true },
          );
        }),
    });
    const { ctx, viewer, ui } = makeCtx(videoMap);
    canExport(viewer);
    await openWithRoute(bus, ctx);

    const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
    await waitUntil(() => expect(signals).toHaveLength(1));
    const seeking = bus.dispatch(change(ctx, viewer), "studio.video.preview.seek", {
      fraction: 0.5,
    });
    await waitUntil(() => expect(signals[0]?.aborted).toBe(true));
    // Turns enough for the seek's own warm and resolve to settle: a seek that waited on nothing
    // has parked by then.
    for (let turn = 0; turn < 10; turn += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    // The seams a dispatch reads are read as it flies, so the flight the first one began is the
    // one the second waits on.
    expect(events).toEqual([]);
    landing.release();

    expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
    await flying;
    expect(events).toEqual(["restore", "jump"]);
    expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "parked" });
  },
);

test("a dispatch under another camera planner resolves through it and warms the route no further", async () => {
  const bus = makeBus();
  const videoMap = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);
  expect(await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 })).toMatchObject({
    ok: true,
  });
  const terrainWarms = vi.mocked(videoMap.prewarmTerrain).mock.calls.length;

  // A record resolves its own full-density flight, which no seek memoized.
  const planner = synchronousCameraPlanner();
  const resolveTrack = vi.spyOn(planner, "resolveTrack");
  await bus.dispatch({ ...ctx, cameraPlanner: planner }, "studio.video.record", {});

  expect(resolveTrack).toHaveBeenCalled();
  expect(vi.mocked(videoMap.prewarmTerrain).mock.calls).toHaveLength(terrainWarms);
});

test("studio.video.record reads the brand mark off the viewer as it captures", async () => {
  const bus = makeBus();
  const blob = new Blob(["x"], { type: "video/mp4" });
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> =>
      Promise.resolve({ blob, cancelled: false, extension: "mp4" }),
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.record", {});
  viewer.setEntitlements("video-export", "white-label");
  await bus.dispatch(ctx, "studio.video.record", {});

  const marks = vi.mocked(videoMap.recordPoses).mock.calls.map((call) => call[2]?.watermark);
  expect(marks).toEqual([true, false]);
});

test("a seek after a pause parks once the paused flight has given the camera back", async () => {
  const bus = makeBus();
  const events: string[] = [];
  const landing = hold();
  const videoMap = createMapClientSpy(vi.fn, {
    jumpToPose: (): void => {
      events.push("jump");
    },
    previewPoses: (_poses, options): Promise<void> =>
      new Promise<void>((resolve) => {
        options.onProgress?.({ fraction: 0.25, phase: "recording" });
        options.signal.addEventListener(
          "abort",
          () => {
            void landing.promise.then(() => {
              events.push("restore");
              resolve();
            });
          },
          { once: true },
        );
      }),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => {
    expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.25, kind: "previewing" });
  });
  await bus.dispatch(ctx, "studio.video.preview.pause", {});
  // The pause stopped the run, whose map call has yet to settle and restore the camera.
  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  // Both warms are done and the flight is memoized, so the seek has nothing left to wait on
  // but the camera: a turn of the loop is every step it takes on its own.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(events).toEqual([]);
  landing.release();

  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  await flying;
  expect(events).toEqual(["restore", "jump"]);
});

/**
 * stoppedFlightMap builds a wizard map whose preview keeps the camera after its signal aborts,
 * until `landing` is released, as the shipped map does while it restores the pose it found.
 */
const stoppedFlightMap = (): {
  landing: Held<void>;
  map: MapClient;
  signals: AbortSignal[];
} => {
  const landing = hold();
  const signals: AbortSignal[] = [];
  const map = createMapClientSpy(vi.fn, {
    previewPoses: (_poses, options): Promise<void> =>
      new Promise<void>((resolve) => {
        signals.push(options.signal);
        options.signal.addEventListener(
          "abort",
          () => {
            void landing.promise.then(() => resolve());
          },
          { once: true },
        );
      }),
  });

  return { landing, map, signals };
};

/**
 * seekOverStoppedFlight starts a preview, dispatches a seek to the middle of the flight over it,
 * and answers once the seek has stopped the flight and waits for it to give the camera back.
 */
const seekOverStoppedFlight = async (
  bus: ReturnType<typeof makeBus>,
  ctx: StudioToolContext,
  double: ReturnType<typeof stoppedFlightMap>,
): Promise<{
  flying: Promise<ToolResult<undefined>>;
  seeking: Promise<ToolResult<StudioToolOutputs["studio.video.preview.seek"]>>;
}> => {
  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(double.signals).toHaveLength(1));
  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await waitUntil(() => expect(double.signals[0]?.aborted).toBe(true));

  return { flying, seeking };
};

test("a route replaced while a seek waits on a stopped flight is the route the seek parks on", async () => {
  const bus = makeBus();
  const double = stoppedFlightMap();
  const { ctx, viewer, ui } = makeCtx(double.map);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const { flying, seeking } = await seekOverStoppedFlight(bus, ctx, double);
  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });
  double.landing.release();

  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  await flying;
  // The poses the seek resolved before its wait are those of the route at longitude 6, which
  // the wizard let go of: the camera is parked on the route it holds, and on no other.
  const parkedOn = vi.mocked(double.map.jumpToPose).mock.calls.map(([pose]) => longitudeOf(pose));
  expect(parkedOn).toEqual([7]);
  expect(ui.getState().videoExport?.route).toEqual(otherRoute);
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("a plan edited while a seek waits on a stopped flight is the plan the seek parks on", async () => {
  const bus = makeBus();
  const resolveTrack = vi.spyOn(studioSeamAbsences.cameraPlanner, "resolveTrack");
  const double = stoppedFlightMap();
  const { ctx, viewer, ui } = makeCtx(double.map);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const { flying, seeking } = await seekOverStoppedFlight(bus, ctx, double);
  await bus.dispatch(ctx, "studio.video.mode.set", { mode: "drone" });
  double.landing.release();

  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  await flying;
  // The last track resolved is the held plan's, and the pose parked on is one of its frames.
  const last = resolveTrack.mock.results.at(-1);
  const track = last?.type === "return" ? last.value : [];
  expect(resolveTrack.mock.calls.at(-1)?.[0]).toBe(ui.getState().videoExport?.plan);
  expect(vi.mocked(double.map.jumpToPose).mock.calls).toHaveLength(1);
  expect(track).toContain(vi.mocked(double.map.jumpToPose).mock.calls[0]?.[0]);
});

test("a route cleared while a seek waits on a stopped flight is answered not-found, with nothing parked and no flight stated", async () => {
  const bus = makeBus();
  const double = stoppedFlightMap();
  const { ctx, viewer, ui } = makeCtx(double.map);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const { flying, seeking } = await seekOverStoppedFlight(bus, ctx, double);
  await bus.dispatch(ctx, "studio.video.route.set", { route: null });
  double.landing.release();

  expect(await seeking).toMatchObject({ code: "not-found", ok: false });
  await flying;
  expect(vi.mocked(double.map.jumpToPose)).not.toHaveBeenCalled();
  // The seek stopped the flight, so nothing is in the air, and a `previewing` left behind would
  // read as a flight that still is.
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("a seek over a stopped flight whose map call rejects parks all the same", async () => {
  const bus = makeBus();
  const signals: AbortSignal[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    previewPoses: (_poses, options): Promise<void> =>
      new Promise<void>((_resolve, reject) => {
        signals.push(options.signal);
        options.signal.addEventListener("abort", () => reject(new Error("a frame threw")), {
          once: true,
        });
      }),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(signals).toHaveLength(1));
  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });

  // The seek waits for the camera and for nothing else. A map call that rejects as its run is
  // stopped answers the stop, which the engine reads as the run ending where it was asked to:
  // the preview flew, and was stopped by the seek.
  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  expect(await flying).toEqual({ ok: true, summary: "Previewed the video flight." });
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("studio.video.route.set with another route ends the flight warm sweeping the route it replaced", async () => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await sweepBegun(sweeps, 1);
  expect(signals[0]?.aborted).toBe(false);

  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });

  // The sweep walks the camera over a route the wizard let go of, for seconds on a cold cache.
  expect(signals[0]?.aborted).toBe(true);
  // The seek goes on to sweep the route the wizard holds, under a signal nobody ended.
  sweeps[0]?.release();
  await sweepBegun(sweeps, 2);
  expect(signals[1]?.aborted).toBe(false);
  sweeps[1]?.release();
  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
});

test("a route replaced while a seek waits on the flight warm is swept before the seek parks on it", async () => {
  const bus = makeBus();
  const swept: number[] = [];
  const sweeps: Held<void>[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (poses): Promise<void> => {
      const sweep = hold();
      swept.push(longitudeOf(poses[0]));
      sweeps.push(sweep);

      return sweep.promise;
    },
  });
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await sweepBegun(sweeps, 1);
  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });
  // The map settles the sweep that was ended, and the seek sweeps the route the wizard holds.
  sweeps[0]?.release();
  await sweepBegun(sweeps, 2);
  sweeps[1]?.release();

  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  expect(swept).toEqual([6, 7]);
  // The pose parked on is the held route's, resolved over the terrain its own sweep warmed.
  expect(longitudeOf(vi.mocked(videoMap.jumpToPose).mock.calls.at(-1)?.[0])).toBe(7);
});

test("studio.video.route.set with the route the wizard holds leaves its flight warm sweeping", async () => {
  const bus = makeBus();
  const { signals, sweeps, videoMap } = sweepingMap();
  const { ctx, viewer } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await sweepBegun(sweeps, 1);
  // The route-sync hook dispatches the same route again once the activity's glyph resolves.
  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "https://tiles.example/glyph.svg",
    route: { line: fixtureRoute.line.map((vertex) => [...vertex]) },
  });

  expect(signals[0]?.aborted).toBe(false);
  sweeps[0]?.release();
  await seeking;
});

test("a route replaced while a seek waits on the overview warm is the route whose flight tiles are swept", async () => {
  const bus = makeBus();
  const double = heldOverviewMap();
  const { ctx, viewer } = makeCtx(double.map);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await double.warm.reached;
  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });
  double.warm.release();
  await seeking;

  // The wizard holds the route at longitude 7: no sweep walks the camera over the one it let go.
  expect(double.swept).toEqual([7]);
  expect(vi.mocked(double.map.prewarmTerrain)).toHaveBeenCalledTimes(2);
});

test("a route replaced while a preview waits on the overview warm is the route swept and flown", async () => {
  const bus = makeBus();
  const double = heldOverviewMap();
  const { ctx, viewer } = makeCtx(double.map);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await double.warm.reached;
  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });
  double.warm.release();
  await flying;

  expect(double.flown).toEqual([7]);
  expect(double.swept).toEqual([7]);
});

test("a route cleared while a seek waits on the overview warm is answered not-found, with nothing swept", async () => {
  const bus = makeBus();
  const double = heldOverviewMap();
  const { ctx, viewer } = makeCtx(double.map);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await double.warm.reached;
  await bus.dispatch(ctx, "studio.video.route.set", { route: null });
  double.warm.release();

  expect(await seeking).toMatchObject({ code: "not-found", ok: false });
  expect(double.swept).toEqual([]);
});

test.each([
  [
    "a glyph",
    { activityGlyphUrl: "https://cdn.test/hiking.png", profileSource },
    { activityGlyphUrl: "https://cdn.test/running.png", profileSource },
  ],
  [
    "a profile source",
    { profileSource },
    {
      profileSource: {
        ...profileSource,
        segmentSpans: [{ endKm: 12.5, name: "renamed", speed: null, startKm: 0 }],
      },
    },
  ],
] as const)(
  "%s that changes with an equal route while a recording warms stops the recording",
  async (_what, before, after) => {
    const bus = makeBus();
    const warm = hold();
    const videoMap = createMapClientSpy(vi.fn, {
      recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
      warmPoses: (): Promise<void> => {
        warm.reach();

        return warm.promise;
      },
    });
    const { ctx, viewer, ui } = makeCtx(videoMap);
    canExport(viewer);
    await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
    await bus.dispatch(ctx, "studio.video.route.set", { ...before, route: fixtureRoute });

    const recording = bus.dispatch(ctx, "studio.video.record", {});
    await warm.reached;
    // The route-sync hook's later dispatch: the same route in a fresh object.
    await bus.dispatch(ctx, "studio.video.route.set", {
      ...after,
      route: { ...fixtureRoute, line: fixtureRoute.line.map(([lng, lat]) => [lng, lat]) },
    });
    warm.release();

    // The file would show a marker or an overlay the wizard no longer shows.
    expect(await recording).toMatchObject({ code: "conflict", ok: false });
    expect(videoMap.recordPoses).not.toHaveBeenCalled();
    expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
  },
);

test("a glyph or a profile source that changes with an equal route drops the last recording", async () => {
  const bus = makeBus();
  const saved: Array<{ file: StudioFile; name: string }> = [];
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
  });
  const { ctx, viewer } = makeCtx(videoMap, (file, name) => {
    saved.push({ file, name });
  });
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", { profileSource, route: fixtureRoute });
  expect(await bus.dispatch(ctx, "studio.video.record", {})).toMatchObject({ ok: true });

  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: "https://cdn.test/hiking.png",
    profileSource,
    route: fixtureRoute,
  });

  expect(await bus.dispatch(ctx, "studio.video.download", {})).toMatchObject({
    code: "not-found",
    ok: false,
  });
  expect(saved).toEqual([]);
});

test("an equal route that restates the glyph and the profile source keeps the recording in progress and the last one", async () => {
  const bus = makeBus();
  const warm = hold();
  const saved: Array<{ file: StudioFile; name: string }> = [];
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
    warmPoses: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer } = makeCtx(videoMap, (file, name) => {
    saved.push({ file, name });
  });
  canExport(viewer);
  const stated = { activityGlyphUrl: "https://cdn.test/hiking.png", profileSource };
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", { ...stated, route: fixtureRoute });

  const recording = bus.dispatch(ctx, "studio.video.record", {});
  await warm.reached;
  // A fresh source object with the same content, as the route-sync hook builds one per dispatch.
  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: stated.activityGlyphUrl,
    profileSource: structuredClone(profileSource),
    route: fixtureRoute,
  });
  warm.release();

  expect(await recording).toMatchObject({ ok: true });
  await bus.dispatch(ctx, "studio.video.route.set", {
    activityGlyphUrl: stated.activityGlyphUrl,
    profileSource: structuredClone(profileSource),
    route: fixtureRoute,
  });
  expect(await bus.dispatch(ctx, "studio.video.download", {})).toMatchObject({ ok: true });
  expect(saved).toHaveLength(1);
});

/** flightMap builds a wizard map that records each flight's poses and flies until it is stopped. */
const flightMap = (flights: RecordingCamera[][]): MapClient =>
  createMapClientSpy(vi.fn, {
    previewPoses: (poses, options): Promise<void> => {
      flights.push(poses);

      return flyUntilStopped(0.5)(poses, options);
    },
  });

/**
 * pauseHalfway flies a preview to its middle and pauses it there, and answers how many poses a
 * whole flight holds.
 */
const pauseHalfway = async (
  bus: ReturnType<typeof makeBus>,
  ctx: StudioToolContext,
  flights: RecordingCamera[][],
): Promise<number> => {
  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(flights.length).toBeGreaterThan(0));
  await bus.dispatch(ctx, "studio.video.preview.pause", {});
  await flying;

  return flights[0]?.length ?? 0;
};

test("studio.video.preview.start after a pause flies from the first frame", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const whole = await pauseHalfway(bus, ctx, flights);

  const again = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  expect(flights[1]?.length).toBe(whole);
  expect(await again).toMatchObject({ ok: true, summary: "Previewed the video flight." });
});

test("studio.video.cancel forgets a paused flight", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const whole = await pauseHalfway(bus, ctx, flights);

  await bus.dispatch(ctx, "studio.video.cancel", {});
  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  expect(flights[1]?.length).toBe(whole);
  expect(await played).toMatchObject({ ok: true, summary: "Played the video preview." });
});

test("another route forgets a flight paused over the one before it", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  await pauseHalfway(bus, ctx, flights);

  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });
  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  expect(await played).toMatchObject({ ok: true, summary: "Played the video preview." });
});

test("another route forgets the frame a seek parked on over the one before it", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer, ui } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.3, kind: "parked" });

  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });

  // The frame was one of the route that left, so the status states it no more.
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });

  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(1));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  const rehearsed = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  await rehearsed;

  // The play flies the route that arrived from its first frame, as a rehearsal of it does.
  expect(flights[0]).toEqual(flights[1]);
  expect(await played).toMatchObject({ ok: true, summary: "Played the video preview." });
});

test("a seek still warming as another route arrives parks and states its own frame", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer, ui } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.6 });
  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });

  // The route landed the first seek's status on idle, and the seek that parks afterwards
  // states the frame it parked on.
  expect(await seeking).toMatchObject({ data: { parked: true }, ok: true });
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.6, kind: "parked" });
});

test("another route stops a preview flying the one before it, and the status says nothing flies", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer, ui } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(flights).toHaveLength(1));
  expect(ui.getState().videoExport?.status.kind).toBe("previewing");

  await bus.dispatch(ctx, "studio.video.route.set", { route: otherRoute });

  // The camera was flying a route the wizard has let go of: the flight is stopped, as a
  // recording of it is, and no status states a flight that the wizard no longer describes.
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
  // The double settles when its signal aborts, so the dispatch answers once it was stopped.
  expect(await flying).toMatchObject({ ok: true });
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("a route equal to the stored one leaves a preview in the air", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer, ui } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(flights).toHaveLength(1));
  // The route-sync's second dispatch, once the glyph resolves: the same route by content.
  await bus.dispatch(ctx, "studio.video.route.set", {
    route: structuredClone(ui.getState().videoExport?.route ?? null),
  });

  expect(ui.getState().videoExport?.status.kind).toBe("previewing");
  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  await flying;
});

test("a park (a seek, then a pause) leaves no flight to resume", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer, ui } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);

  // A seek parks the camera: the status reads parked at 0.3, with no flight in the air.
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.3, kind: "parked" });
  await bus.dispatch(ctx, "studio.video.preview.pause", {});

  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(1));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  expect(await played).toMatchObject({ ok: true, summary: "Played the video preview." });
});

test("studio.video.preview.play after a seek flies on from the frame the seek parked on", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer, ui } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const whole = await pauseHalfway(bus, ctx, flights);

  // The reader scrubs to a frame, which parks the camera there and says so.
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });
  expect(ui.getState().videoExport?.status).toEqual({ fraction: 0.3, kind: "parked" });

  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(2));

  // The flight is the rest of the plan from the parked frame, as a player plays on from where
  // its reader put the head, and never the flight paused before the scrub.
  const from = Math.round(0.3 * (whole - 1));
  expect(from).toBeGreaterThan(0);
  expect(flights[1]).toEqual(flights[0]?.slice(from));
  const status = ui.getState().videoExport?.status;
  expect(status?.kind).toBe("previewing");
  // The double reports the half of what it was handed, which is further along the whole flight.
  const startFraction = from / (whole - 1);
  expect(status?.kind === "previewing" ? status.fraction : null).toBeCloseTo(
    startFraction + 0.5 * (1 - startFraction),
  );

  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  expect(await played).toMatchObject({ ok: true, summary: "Resumed the video preview." });
});

test("studio.video.preview.start after a seek flies from the first frame all the same", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const whole = await pauseHalfway(bus, ctx, flights);
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });

  const again = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  // A start is a rehearsal of the whole plan, whatever frame the camera rests on.
  expect(flights[1]?.length).toBe(whole);
  expect(await again).toMatchObject({ ok: true, summary: "Previewed the video flight." });
});

test("studio.video.preview.play after a seek to the last frame flies the plan from its first", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const whole = await pauseHalfway(bus, ctx, flights);
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 1 });

  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  // Nothing is left to fly past the last frame, so a Play there plays the flight again.
  expect(flights[1]?.length).toBe(whole);
  expect(await played).toMatchObject({ ok: true, summary: "Played the video preview." });
});

test("a play stopped while it warms keeps the frame its seek parked on for the next play", async () => {
  const bus = makeBus();
  const flights: RecordingCamera[][] = [];
  const { ctx, viewer } = makeCtx(flightMap(flights));
  canExport(viewer);
  await openWithRoute(bus, ctx);
  const whole = await pauseHalfway(bus, ctx, flights);
  await bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.3 });

  // A play paused in the turn it is dispatched has flown nothing.
  const first = bus.dispatch(ctx, "studio.video.preview.play", {});
  await bus.dispatch(ctx, "studio.video.preview.pause", {});
  await first;
  expect(flights).toHaveLength(1);

  const played = bus.dispatch(ctx, "studio.video.preview.play", {});
  await waitUntil(() => expect(flights).toHaveLength(2));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});

  expect(flights[1]?.length).toBe(whole - Math.round(0.3 * (whole - 1)));
  expect(await played).toMatchObject({ ok: true, summary: "Resumed the video preview." });
});

test("a recording begun while a seek warms overtakes that seek, which stops nothing", async () => {
  const bus = makeBus();
  const warm = hold();
  const recording = hold<VideoRecordingResult>();
  const signals: AbortSignal[] = [];
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => {
      warm.reach();

      return warm.promise;
    },
    recordPoses: (_poses, _output, options): Promise<VideoRecordingResult> => {
      if (options?.signal) {
        signals.push(options.signal);
      }
      recording.reach();

      return recording.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.4 });
  await warm.reached;
  const recorded = bus.dispatch(ctx, "studio.video.record", {});
  warm.release();

  expect(await seeking).toMatchObject({ data: { parked: false }, ok: true });
  await recording.reached;
  expect(signals.map((signal) => signal.aborted)).toEqual([false]);
  expect(videoMap.jumpToPose).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toMatchObject({ kind: "recording" });
  recording.release(finished());
  expect(await recorded).toMatchObject({ ok: true });
});

test("a wizard opened over another while a seek warms is not parked by that seek", async () => {
  const bus = makeBus();
  const warm = hold();
  let warms = 0;
  const videoMap = createMapClientSpy(vi.fn, {
    prewarmTerrain: (): Promise<void> => {
      warms += 1;
      if (warms > 1) {
        return Promise.resolve();
      }

      warm.reach();

      return warm.promise;
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.4 });
  await warm.reached;
  await openWithRoute(bus, ctx, "itin-2");
  warm.release();

  expect(await seeking).toMatchObject({ data: { parked: false }, ok: true });
  expect(videoMap.jumpToPose).not.toHaveBeenCalled();
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("a flight warm that rejects is not recorded as done, and the next preview warms again", async () => {
  const bus = makeBus();
  let warms = 0;
  const videoMap = createMapClientSpy(vi.fn, {
    warmPoses: (): Promise<void> => {
      warms += 1;

      return warms === 1 ? Promise.reject(new Error("tiles failed")) : Promise.resolve();
    },
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  expect(await bus.dispatch(ctx, "studio.video.preview.start", {})).toMatchObject({
    code: "internal",
    ok: false,
  });
  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
  expect(await bus.dispatch(ctx, "studio.video.preview.start", {})).toMatchObject({ ok: true });
  expect(warms).toBe(2);
});

test("a frame a stopped preview reports late does not reach the wizard", async () => {
  const bus = makeBus();
  const reports: Array<(fraction: number) => void> = [];
  const videoMap = createMapClientSpy(vi.fn, {
    previewPoses: (_poses, options): Promise<void> =>
      new Promise<void>((resolve) => {
        reports.push((fraction) => options.onProgress?.({ fraction, phase: "recording" }));
        options.signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap);
  canExport(viewer);
  await openWithRoute(bus, ctx);

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(reports).toHaveLength(1));
  await bus.dispatch(ctx, "studio.video.preview.stop", {});
  reports[0]?.(0.9);
  await flying;

  expect(ui.getState().videoExport?.status).toEqual({ kind: "idle" });
});

test("a wizard that is closed leaves no recording to download, and neither does one opened over it", async () => {
  const bus = makeBus();
  const saved: Array<{ file: StudioFile; name: string }> = [];
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
  });
  const { ctx, viewer } = makeCtx(videoMap, (file, name) => {
    saved.push({ file, name });
  });
  canExport(viewer);
  await openWithRoute(bus, ctx);
  expect(await bus.dispatch(ctx, "studio.video.record", {})).toMatchObject({ ok: true });

  // Opened over the first, before its own route has landed: the first wizard's file is not its.
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-2" });
  expect(await bus.dispatch(ctx, "studio.video.download", {})).toMatchObject({
    code: "not-found",
    ok: false,
  });

  await bus.dispatch(ctx, "studio.video.route.set", { route: fixtureRoute });
  expect(await bus.dispatch(ctx, "studio.video.record", {})).toMatchObject({ ok: true });
  await bus.dispatch(ctx, "studio.video.close", {});
  expect(await bus.dispatch(ctx, "studio.video.download", {})).toMatchObject({
    code: "not-found",
    ok: false,
  });
  expect(saved).toEqual([]);
});

test("a seek in a wizard opened again over a flying preview parks after the stopped flight's restore", async () => {
  const bus = studioToolBus();
  const events: string[] = [];
  const signals: AbortSignal[] = [];
  let release: () => void = () => {};
  const landing = new Promise<void>((resolve) => {
    release = resolve;
  });
  const videoMap: MapClient = createMapClientSpy(vi.fn, {
    jumpToPose: (): void => {
      events.push("jump");
    },
    // The shipped map restores the camera it found as its fly settles on the aborted signal.
    previewPoses: (_poses, options): Promise<void> =>
      new Promise<void>((resolve) => {
        signals.push(options.signal);
        options.signal.addEventListener(
          "abort",
          () => {
            void landing.then(() => {
              events.push("restore");
              resolve();
            });
          },
          { once: true },
        );
      }),
  });
  const viewer = fakeViewer();
  viewer.setEntitlements("video-export");
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    videoMap,
    viewer,
  };
  const route: RouteGeometry = {
    line: [
      [6, 45],
      [6.02, 45.01],
      [6.04, 45.02],
    ],
  };
  const open = async (): Promise<void> => {
    await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
    await bus.dispatch(ctx, "studio.video.route.set", { route });
  };
  const turn = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));
  await open();

  const flying = bus.dispatch(ctx, "studio.video.preview.start", {});
  await waitUntil(() => expect(signals).toHaveLength(1));
  // The open stops the flight and starts a fresh run state, while the flight still holds the
  // camera.
  await open();
  expect(signals[0]?.aborted).toBe(true);

  const seeking = bus.dispatch(ctx, "studio.video.preview.seek", { fraction: 0.5 });
  await turn();
  await turn();
  const before = [...events];
  release();
  await seeking;
  await flying;

  expect({ after: events, before }).toEqual({ after: ["restore", "jump"], before: [] });
});

test("a route.set that differs only in its elevations replaces the route", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx(createMapClientSpy(vi.fn));
  canExport(viewer);
  await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.video.route.set", {
    route: { elevations: [1000, 1100, 1200], line: otherRoute.line },
  });
  const lifted: RouteGeometry = { elevations: [1000, 1500, 1200], line: otherRoute.line };

  expect(await bus.dispatch(ctx, "studio.video.route.set", { route: lifted })).toMatchObject({
    ok: true,
    summary: "Set the video route geometry.",
  });
  expect(ui.getState().videoExport?.route).toEqual(lifted);
});

test("studio.video.mode.set to the mode a plan already has keeps the last recording", async () => {
  const bus = makeBus();
  const saved: Array<{ file: StudioFile; name: string }> = [];
  const videoMap = createMapClientSpy(vi.fn, {
    recordPoses: (): Promise<VideoRecordingResult> => Promise.resolve(finished()),
  });
  const { ctx, viewer, ui } = makeCtx(videoMap, (file, name) => {
    saved.push({ file, name });
  });
  canExport(viewer);
  await openWithRoute(bus, ctx);
  expect(await bus.dispatch(ctx, "studio.video.record", {})).toMatchObject({ ok: true });

  const mode = ui.getState().videoExport?.plan.mode ?? "smart";
  await bus.dispatch(ctx, "studio.video.mode.set", { mode });
  expect(await bus.dispatch(ctx, "studio.video.download", {})).toMatchObject({ ok: true });
  expect(saved).toHaveLength(1);
});

/**
 * The flight orchestration lives once, in `VideoFlightEngine` of `@mountaya/elements/camera`, and
 * this is the record that keeps it there.
 *
 * The engine resolves a plan to poses against whatever terrain is loaded, memoizes the result,
 * warms the route's DEM and then the flight's own viewports once each, previews, pauses, plays on,
 * parks, records and reports progress. It names no studio (no itinerary id, no entitlement, no
 * bus), so a consumer who wants a fly-through over their own GeoJSON reaches it without
 * installing a studio, and these handlers drive one per studio (`flightOf`). The wizard's slot
 * stays the authority for what is flown and the engine for how the flight is going: `bindFlight`
 * hands the slot's plan, route and overlay to the engine and the engine's status to the slot.
 *
 * So the handlers hold the gates, the refusals, the shot vocabulary and the recording a download
 * saves, and nothing the engine does. Every module-private helper here is classified as it is
 * written, and a helper with a counterpart inside the engine is a copy the cap below refuses: a
 * new piece of flight orchestration belongs in the engine, where both callers reach it.
 */

/**
 * The module-private helpers in this file that have a counterpart inside `VideoFlightEngine`,
 * each with what it does. None: the engine is the one copy.
 *
 * Read off the source and not imported, because every helper is private, which is what keeps a
 * copy from growing a third caller.
 */
const duplicatedInTheController: Readonly<Record<string, string>> = {};

/**
 * The module-private helpers in this file that are the handlers' own, each with what it does:
 * the bus's refusals, the entitlement gates, the state kept per studio, the shot vocabulary and
 * the binding to the engine. `VideoFlightEngine` knows no studio, so none of them has a
 * counterpart there.
 */
const ownToTheHandlers: Readonly<Record<string, string>> = {
  bindFlight: "keeps an engine and a studio's wizard slot in step",
  currentPlan: "reads the plan off the open wizard",
  endWizardRun: "resets the engine and lets go of the wizard an open or a close ends",
  flightOf: "answers the engine of a studio, built over the seams a dispatch reads",
  flights: "the engine of each studio in the realm",
  landIdle: "lands the wizard's status on idle where the engine did not",
  mapNotMounted: "the refusal for a wizard map that is not mounted",
  mintShotId: "mints a shot's id",
  ORBIT_PROGRESS_SPAN: "the progress window an orbit's keyframes are laid across",
  ORBIT_STEP_DEG: "the heading step between an orbit's keyframes",
  orbitShots: "expands an orbit into its keyframes",
  presetPlan: "regenerates a preset's plan over a route",
  previewStopped: "the answer for a preview stopped before it flew",
  recordingInFlight: "the refusal a preview verb answers while a recording runs",
  recordingStopped: "the refusal for a recording that was stopped",
  recordingUnavailable: "the refusal for a map that could not start a capture",
  modeRefusal: "the gate on a camera mode, the organization modes' or the export's",
  openRefusal: "the gate on an open: the export, then a personal itinerary",
  personalWizard: "the refusal of a wizard whose itinerary is personal",
  requireExportable: "the gate on a verb that makes a video: the export, then a personal itinerary",
  requireOrganizationModes: "the gate on the organization modes",
  requireVideoExport: "the gate on the export itself",
  routeMissing: "the refusal for a wizard that holds no route",
  sameProfileSource: "whether two overlay sources the wizard is handed hold the same content",
  SHOT_ID_PREFIX: "the stem a minted shot id starts with",
  startPreview: "answers a preview or a play through the engine, as the verb states it",
  storeProgress: "stores a status the engine states once the status schema takes it",
  voidRecording: "drops the last recording and stops one in progress",
  wizardClosed: "the refusal for a wizard that is not open",
  wizardRunOf: "reads the wizard's run of the studio a dispatch is for",
  wizardRuns: "the wizard's run of each studio in the realm",
};

/**
 * How many helpers {@link duplicatedInTheController} may name. It stands at 0: the handlers hold
 * no copy of the engine.
 */
const DUPLICATED_HELPERS_MAX = 0;

/** privateHelpers names every module-private `const` a module's source declares at its top level. */
const privateHelpers = (source: string): string[] =>
  [...source.matchAll(/^const (\w+)\b/gm)].flatMap((match) => match[1] ?? []);

/** unclassified names the module-private helpers of a source that neither list holds. */
const unclassified = (source: string): string[] =>
  privateHelpers(source).filter(
    (name) => !(name in duplicatedInTheController) && !(name in ownToTheHandlers),
  );

test("the handlers hold no copy of the flight orchestration of @mountaya/elements/camera", async () => {
  const source = await readFile(join(import.meta.dirname, "video.ts"), "utf8");
  const declared = privateHelpers(source);
  const duplicated = Object.keys(duplicatedInTheController);
  const recorded = [...duplicated, ...Object.keys(ownToTheHandlers)];

  // The reader's control: a pattern that stopped matching would report no duplication at all.
  expect(declared.length).toBeGreaterThan(10);

  // Every helper the file declares is on one list, so a new one is classified as it is written
  // and a copy of the engine's cannot arrive unrecorded.
  expect(unclassified(source), "a module-private helper is on neither list").toEqual([]);
  expect(duplicated.filter((name) => name in ownToTheHandlers)).toEqual([]);

  // Every recorded name is still here. One that has gone is one fewer copy, and the entry goes
  // with it: otherwise the lists stop describing the file and start excusing whatever lands next.
  expect(
    recorded.filter((name) => !declared.includes(name)),
    "a helper is recorded and no longer declared",
  ).toEqual([]);

  // And the cap. A new piece of flight orchestration belongs in `VideoFlightEngine`, where this
  // package and a consumer with no studio both reach it.
  expect(duplicated.length).toBeLessThanOrEqual(DUPLICATED_HELPERS_MAX);
});

test("a helper planted in the handlers is on neither list until it is classified", async () => {
  // The cap's own control: the lists are compared with what the file declares, so a helper that
  // repeats one of the engine's is seen the day it is written.
  const source = await readFile(join(import.meta.dirname, "video.ts"), "utf8");

  expect(unclassified(`${source}\nconst seekGuard = (): boolean => true;\n`)).toEqual([
    "seekGuard",
  ]);
});
