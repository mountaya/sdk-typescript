import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";
import type { GeolocateResult, MapClient, MapViewport } from "@mountaya/elements/editor";
import {
  browserGeolocation,
  type GeolocationFix,
  type GeolocationPermission,
  type GeolocationSeam,
  inertGeolocation,
} from "@mountaya/elements/seams";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { ITINERARY_FIT_MAX_ZOOM } from "../rules/itineraryFit.js";
import { ITINERARY_FIT_DEFAULT_PADDING } from "./map.js";

/**
 * stubGeolocationPermission seeds navigator.permissions.query, which is what the browser's own
 * geolocation seam reads. A case that hands that seam to the context pins its answer with it,
 * and a case that hands another seam, or none, uses it to show the browser is not the one asked.
 */
const stubGeolocationPermission = (state: PermissionState) => {
  const permissionsApi = {
    query: vi.fn(() => Promise.resolve({ state } as PermissionStatus)),
  };
  Object.defineProperty(globalThis.navigator, "permissions", {
    configurable: true,
    value: permissionsApi,
  });
};

const clearGeolocationPermission = () => {
  Object.defineProperty(globalThis.navigator, "permissions", {
    configurable: true,
    value: undefined,
  });
};

/**
 * fakeMapClient returns a MapClient whose commands are spies, so the camera tools
 * can assert which bounds a handler computed without a real map. The viewport is
 * seeded in the studio's region so a fit-bounds reads a realistic camera.
 */
const fakeMapClient = (): MapClient =>
  createMapClientSpy(vi.fn, {
    getViewport: (): MapViewport => ({ center: [6.88, 45.85], zoom: 11 }),
  });

const makeSegment = (id: string): ItinerarySegment => ({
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
  geojson: {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  },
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

const makeItinerary = (): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 210,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 6200,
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
  segments: [makeSegment("seg-a")],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

// The camera tools are embed-capable display verbs, so the ctx carries the
// signed-in studio's grant (authenticated + the additive embed display peer),
// matching the real StudioProvider surface that drives the map controls.
const makeCtx = (map: MapClient | null, geolocation?: GeolocationSeam): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  geolocation,
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.map.fitBounds drives the map client to fit a bounding box", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.fitBounds", {
    bounds: [6, 45, 7, 46],
  });

  expect(result.ok).toBe(true);
  // No padding, ceiling or ease given, so the client receives undefined for each (the
  // renderer's default framing, the in-app studio behaviour).
  expect(map.fitBounds).toHaveBeenCalledWith([6, 45, 7, 46], undefined, undefined, undefined);
});

test("studio.map.fitBounds forwards an optional padding to the map client", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  // The embed passes a per-edge padding so the framed route clears the docked profile;
  // the tool forwards it verbatim to the client seam.
  const padding = { bottom: 200, left: 48, right: 48, top: 48 };
  const result = await bus.dispatch(ctx, "studio.map.fitBounds", {
    bounds: [6, 45, 7, 46],
    padding,
  });

  expect(result.ok).toBe(true);
  expect(map.fitBounds).toHaveBeenCalledWith([6, 45, 7, 46], padding, undefined, undefined);
});

test("studio.map.fitBounds forwards a zoom ceiling and animate:false, so the embed's cold-load framing of a collection jumps", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const padding = { bottom: 48, left: 48, right: 48, top: 48 };
  const result = await bus.dispatch(ctx, "studio.map.fitBounds", {
    animate: false,
    bounds: [6, 45, 7, 46],
    maxZoom: ITINERARY_FIT_MAX_ZOOM,
    padding,
  });

  expect(result.ok).toBe(true);
  expect(map.fitBounds).toHaveBeenCalledWith(
    [6, 45, 7, 46],
    padding,
    ITINERARY_FIT_MAX_ZOOM,
    false,
  );
});

test("studio.map.fitBounds fails when no map is mounted, and refuses a ceiling that is not a number", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();

  const unmounted = await bus.dispatch(makeCtx(null), "studio.map.fitBounds", {
    animate: false,
    bounds: [6, 45, 7, 46],
  });
  expect(unmounted).toMatchObject({ code: "no-map", ok: false });

  const refused = await bus.dispatch(makeCtx(map), "studio.map.fitBounds", {
    bounds: [6, 45, 7, 46],
    // The agent's input arrives untyped: the cast stands for a model that sends a string.
    maxZoom: "15" as never,
  });
  expect(refused).toMatchObject({ code: "invalid-input", ok: false });
  expect(map.fitBounds).not.toHaveBeenCalled();
});

test("studio.map.fitBoundsOrFly fits a bounding box when bounds is given", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsOrFly", {
    bounds: [6, 45, 7, 46],
  });

  expect(result.ok).toBe(true);
  expect(map.fitBounds).toHaveBeenCalledWith([6, 45, 7, 46]);
  expect(map.setViewport).not.toHaveBeenCalled();
});

test("studio.map.fitBoundsToSegment forwards an optional padding to the map client", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The embed's constraints hook frames the route with a profile-aware padding; the
  // tool computes the bbox and forwards the explicit padding (overriding its default),
  // and the itinerary fit's default maxZoom ceiling, to the client.
  const padding = { bottom: 240, left: 48, right: 48, top: 48 };
  const result = await bus.dispatch(ctx, "studio.map.fitBoundsToSegment", {
    padding,
    segmentId: null,
  });

  expect(result.ok).toBe(true);
  // animate is undefined here (no explicit flag), so the renderer keeps its animated ease.
  expect(map.fitBounds).toHaveBeenCalledWith(
    [6, 45, 7, 46],
    padding,
    ITINERARY_FIT_MAX_ZOOM,
    undefined,
  );
});

test("studio.map.fitBoundsToSegment forwards animate:false so the embed's cold-load framing jumps", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The embed's constraints hook frames the route with animate:false so the first painted
  // frame is already the route (no visible pan) under its loading cover; the tool forwards
  // the flag verbatim to the client alongside the padding + ceiling.
  const padding = { bottom: 240, left: 48, right: 48, top: 48 };
  const result = await bus.dispatch(ctx, "studio.map.fitBoundsToSegment", {
    animate: false,
    padding,
    segmentId: null,
  });

  expect(result.ok).toBe(true);
  expect(map.fitBounds).toHaveBeenCalledWith(
    [6, 45, 7, 46],
    padding,
    ITINERARY_FIT_MAX_ZOOM,
    false,
  );
});

test("studio.map.fitBoundsToSegment lets an explicit maxZoom override the default ceiling", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // A caller may tighten or loosen the ceiling; an explicit maxZoom forwards verbatim
  // instead of the default, alongside the default breathing padding.
  const result = await bus.dispatch(ctx, "studio.map.fitBoundsToSegment", {
    maxZoom: 12,
    segmentId: null,
  });

  expect(result.ok).toBe(true);
  expect(map.fitBounds).toHaveBeenCalledWith(
    [6, 45, 7, 46],
    ITINERARY_FIT_DEFAULT_PADDING,
    12,
    undefined,
  );
});

test("studio.map.fitBoundsOrFly flies to a point when only the point is given", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsOrFly", {
    point: [6.88, 45.85],
    zoom: 15,
  });

  expect(result.ok).toBe(true);
  expect(map.setViewport).toHaveBeenCalledWith({ center: [6.88, 45.85], zoom: 15 });
  expect(map.fitBounds).not.toHaveBeenCalled();
});

test("studio.map.fitBoundsOrFly defaults zoom to 13 when not provided", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  await bus.dispatch(ctx, "studio.map.fitBoundsOrFly", { point: [6.88, 45.85] });

  expect(map.setViewport).toHaveBeenCalledWith({ center: [6.88, 45.85], zoom: 13 });
});

test("studio.map.fitBoundsOrFly fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsOrFly", { bounds: [6, 45, 7, 46] });

  expect(result).toMatchObject({ ok: false });
});

test("studio.map.fitBoundsOrFly rejects an empty payload at the boundary", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsOrFly", {});

  expect(result).toMatchObject({ ok: false });
  expect(map.fitBounds).not.toHaveBeenCalled();
  expect(map.setViewport).not.toHaveBeenCalled();
});

test("studio.map.fitBoundsToSegment computes a bbox from the active itinerary and fits it", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsToSegment", { segmentId: null });

  expect(result.ok).toBe(true);
  // No padding or maxZoom given, so the itinerary fit applies its outdoor-friendly
  // defaults: the breathing padding (so the in-app open-itinerary fit is not
  // edge-to-edge) and the zoom ceiling (so a short route never over-zooms).
  expect(map.fitBounds).toHaveBeenCalledWith(
    [6, 45, 7, 46],
    ITINERARY_FIT_DEFAULT_PADDING,
    ITINERARY_FIT_MAX_ZOOM,
    undefined,
  );
});

test("studio.map.fitBoundsToSegment fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(null);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsToSegment", { segmentId: null });

  expect(result).toMatchObject({ ok: false });
});

test("studio.map.fitBoundsToSegment fails when there is no geometry to fit", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);
  // No active itinerary, so the selection resolves to no geometry.

  const result = await bus.dispatch(ctx, "studio.map.fitBoundsToSegment", { segmentId: null });

  expect(result).toMatchObject({ ok: false });
  expect(map.fitBounds).not.toHaveBeenCalled();
});

test("studio.map.zoomIn drives the map client to zoom in", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.zoomIn", {});

  expect(result.ok).toBe(true);
  expect(map.zoomIn).toHaveBeenCalledTimes(1);
});

test("studio.map.zoomOut drives the map client to zoom out", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.zoomOut", {});

  expect(result.ok).toBe(true);
  expect(map.zoomOut).toHaveBeenCalledTimes(1);
});

test("studio.map.resetNorth drives the map client to reset orientation", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.resetNorth", {});

  expect(result.ok).toBe(true);
  expect(map.resetNorth).toHaveBeenCalledTimes(1);
});

beforeEach(() => {
  clearGeolocationPermission();
});

afterEach(() => {
  clearGeolocationPermission();
});

/**
 * geolocationOf builds the seam a host supplies: `permission` is what asking would do, and
 * `fix` is what asking answers. Both are spies, so a case can hold which one was asked.
 */
const geolocationOf = (
  permission: GeolocationPermission,
  fix: GeolocationFix = { ok: false, reason: "unavailable" },
): GeolocationSeam => ({
  locate: vi.fn(async () => fix),
  permission: vi.fn(async () => permission),
});

test("studio.map.locate drives the map client when the seam says asking is granted", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const geolocation = geolocationOf("granted");
  const ctx = makeCtx(map, geolocation);

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  expect(result).toEqual({ ok: true, summary: "Locating the device." });
  expect(map.tryGeolocate).toHaveBeenCalledTimes(1);
  // The fix is the map client's to take: the seam is asked what asking would do, and no more.
  expect(geolocation.locate).not.toHaveBeenCalled();
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(false);
  expect(ctx.ui.getState().locating).toBe(false);
});

test("studio.map.locate answers no-map for a map unmounted while the permission is asked", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  let mounted: MapClient | null = map;
  const geolocation: GeolocationSeam = {
    locate: vi.fn(async (): Promise<GeolocationFix> => ({ ok: false, reason: "unavailable" })),
    // The host unmounts the map while the seam is asked.
    permission: vi.fn(async (): Promise<GeolocationPermission> => {
      mounted = null;

      return "granted";
    }),
  };
  const ctx = makeCtx(map, geolocation);
  Object.defineProperty(ctx, "map", { get: () => mounted });

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  expect(result).toMatchObject({ code: "no-map", ok: false });
  expect(map.tryGeolocate).not.toHaveBeenCalled();
});

test.each(["prompt", "unknown"] as const)(
  "studio.map.locate opens the pre-prompt when the seam answers %s",
  async (permission) => {
    const bus = studioToolBus();
    const map = fakeMapClient();
    const geolocation = geolocationOf(permission);
    const ctx = makeCtx(map, geolocation);

    const result = await bus.dispatch(ctx, "studio.map.locate", {});

    expect(result).toEqual({ ok: true, summary: "Opened the geolocate prompt." });
    expect(map.tryGeolocate).not.toHaveBeenCalled();
    // Asking would prompt, so nothing asks before the reader has agreed to.
    expect(geolocation.locate).not.toHaveBeenCalled();
    expect(ctx.ui.getState().geolocatePromptOpen).toBe(true);
  },
);

test("studio.map.locate shows a reader who blocked the page the pre-prompt, to recover from", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map, geolocationOf("denied", { ok: false, reason: "denied" }));

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  expect(result).toEqual({ ok: true, summary: "Opened the geolocate prompt." });
  expect(map.tryGeolocate).not.toHaveBeenCalled();
  // The pre-prompt's denied note points at the site's settings, and no alert stands over it.
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(true);
  expect(ctx.ui.getState().mapAlert).toBeNull();
});

test("studio.map.locate answers that the device cannot be located on a context with no geolocation seam", async () => {
  // The browser would grant a fix. A context that names no seam is not located through it.
  stubGeolocationPermission("granted");
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  // A refusal, so a host or a model that reads `ok` alone does not take it for a located device.
  expect(result).toMatchObject({ code: "unavailable", ok: false });
  expect(result.ok ? null : result.error).toMatch(/\(no_api\)/);
  expect(ctx.ui.getState().mapAlert).toEqual({ code: "geolocate_unsupported", level: "error" });
  // Nothing to agree to and nothing to recover: no prompt opens and the map is not asked.
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(false);
  expect(map.tryGeolocate).not.toHaveBeenCalled();
  expect(ctx.ui.getState().locating).toBe(false);
});

test("a host that hands the inert seam is answered as one that names none", async () => {
  const bus = studioToolBus();
  const named = makeCtx(fakeMapClient(), inertGeolocation);
  const absent = makeCtx(fakeMapClient());

  const answers = await Promise.all([
    bus.dispatch(named, "studio.map.locate", {}),
    bus.dispatch(absent, "studio.map.locate", {}),
  ]);

  expect(answers[0]).toEqual(answers[1]);
  expect(named.ui.getState().mapAlert).toEqual(absent.ui.getState().mapAlert);
  expect(named.ui.getState().geolocatePromptOpen).toBe(false);
});

test("studio.map.locate asks the seam its host supplies, whatever the browser would say", async () => {
  stubGeolocationPermission("denied");
  const bus = studioToolBus();
  const map = fakeMapClient();
  const geolocation = geolocationOf("granted");
  const ctx = makeCtx(map, geolocation);

  await bus.dispatch(ctx, "studio.map.locate", {});

  expect(geolocation.permission).toHaveBeenCalledTimes(1);
  expect(map.tryGeolocate).toHaveBeenCalledTimes(1);
});

test("a host that hands the browser's seam is asked through the Permissions API", async () => {
  stubGeolocationPermission("granted");
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map, browserGeolocation());

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  expect(result).toEqual({ ok: true, summary: "Locating the device." });
  expect(map.tryGeolocate).toHaveBeenCalledTimes(1);
});

test("the browser's seam with no Permissions API opens the pre-prompt, so nothing asks unannounced", async () => {
  clearGeolocationPermission();
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map, browserGeolocation());

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  expect(result.ok).toBe(true);
  expect(map.tryGeolocate).not.toHaveBeenCalled();
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(true);
});

test("studio.map.locate refuses as forbidden, with the alert raised, when the granted fix is then refused", async () => {
  // A granted permission can race a flip to refused (a viewer toggling the
  // browser setting between the permission check and the fix), so a tryGeolocate
  // that returns { ok: false, reason: "denied" } still must surface the
  // settings-recovery alert.
  const bus = studioToolBus();
  const map = fakeMapClient();
  map.tryGeolocate = vi.fn(() => Promise.resolve({ ok: false, reason: "denied" } as const));
  const ctx = makeCtx(map, geolocationOf("granted"));

  const result = await bus.dispatch(ctx, "studio.map.locate", {});

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(result.ok ? null : result.error).toMatch(/\(denied\)/);
  expect(ctx.ui.getState().mapAlert).toEqual({ code: "geolocate_denied", level: "warning" });
  expect(ctx.ui.getState().locating).toBe(false);
});

test("the locating flag stays up until the last of two overlapping fixes settles", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const settles: (() => void)[] = [];
  map.tryGeolocate = vi.fn(
    () =>
      new Promise<GeolocateResult>((resolve) => {
        settles.push(() => resolve({ ok: true }));
      }),
  );
  const ctx = makeCtx(map, geolocationOf("granted"));

  const first = bus.dispatch(ctx, "studio.map.locate", {});
  const second = bus.dispatch(ctx, "studio.map.locate", {});
  await vi.waitFor(() => expect(settles).toHaveLength(2));
  expect(ctx.ui.getState().locating).toBe(true);

  settles[0]?.();
  await first;
  // The second fix is still in flight, so the control still reads as busy.
  expect(ctx.ui.getState().locating).toBe(true);

  settles[1]?.();
  await second;
  expect(ctx.ui.getState().locating).toBe(false);
});

test("studio.map.fitBoundsToSegment tells apart no open itinerary, an unknown segment and one with no geometry", async () => {
  const bus = studioToolBus();
  const closed = makeCtx(fakeMapClient());
  const open = makeCtx(fakeMapClient());
  open.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [{ ...makeSegment("seg-a"), geojson: null }],
  });

  await expect(
    bus.dispatch(closed, "studio.map.fitBoundsToSegment", { segmentId: null }),
  ).resolves.toMatchObject({ code: "no-session", ok: false });
  await expect(
    bus.dispatch(open, "studio.map.fitBoundsToSegment", { segmentId: "seg-z" }),
  ).resolves.toMatchObject({ code: "not-found", ok: false });
  await expect(
    bus.dispatch(open, "studio.map.fitBoundsToSegment", { segmentId: "seg-a" }),
  ).resolves.toMatchObject({ code: "invalid-input", ok: false });
  await expect(
    bus.dispatch(open, "studio.map.fitBoundsToSegment", { segmentId: null }),
  ).resolves.toMatchObject({ code: "invalid-input", ok: false });
});

test("the camera tools fail when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(null);

  for (const name of [
    "studio.map.applyCamera",
    "studio.map.zoomIn",
    "studio.map.zoomOut",
    "studio.map.resetNorth",
    "studio.map.locate",
  ]) {
    const result = await bus.dispatch(ctx, name, {});
    expect(result).toMatchObject({ ok: false });
  }
});

test("studio.map.applyCamera forwards the full zoom/bearing/pitch view to the client", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  // The embed's default-view applies a captured angle after the fit; the tool forwards
  // it verbatim to the client seam, which overlays it on the current (fitted) center.
  const result = await bus.dispatch(ctx, "studio.map.applyCamera", {
    bearing: 120,
    pitch: 60,
    zoom: 14.5,
  });

  expect(result.ok).toBe(true);
  expect(map.applyCamera).toHaveBeenCalledWith({ bearing: 120, pitch: 60, zoom: 14.5 });
});

test("studio.map.applyCamera forwards only the channels the view names", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  // A view that sets only the pitch leaves zoom/bearing absent, so the client keeps
  // those channels at their current value (the tilt-without-rezoom case).
  const result = await bus.dispatch(ctx, "studio.map.applyCamera", { pitch: 45 });

  expect(result.ok).toBe(true);
  expect(map.applyCamera).toHaveBeenCalledWith({ pitch: 45 });
});

test("studio.map.applyCamera forwards the full anchor including center to the client", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  // The embed's default view is the full anchor (center + zoom + bearing + pitch); the
  // tool forwards it verbatim, and the client jumps to the whole pose at once when a
  // center is present (the jump-vs-ease branch is the client's, asserted there).
  const result = await bus.dispatch(ctx, "studio.map.applyCamera", {
    bearing: 120,
    center: [6.88, 45.85],
    pitch: 60,
    zoom: 14.5,
  });

  expect(result.ok).toBe(true);
  expect(map.applyCamera).toHaveBeenCalledWith({
    bearing: 120,
    center: [6.88, 45.85],
    pitch: 60,
    zoom: 14.5,
  });
});

test("studio.map.applyCamera rejects an out-of-range center at the boundary", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  // A longitude beyond ±180 is out of WGS84 range, so the Zod boundary rejects it and
  // the client is never driven with an unusable center.
  const result = await bus.dispatch(ctx, "studio.map.applyCamera", { center: [200, 45.85] });

  expect(result).toMatchObject({ ok: false });
  expect(map.applyCamera).not.toHaveBeenCalled();
});

test("studio.map.applyCamera rejects an out-of-range pitch at the boundary", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  // 95 exceeds MapLibre's 85-degree tilt ceiling, so the Zod boundary rejects it and
  // the client is never driven with an unusable angle.
  const result = await bus.dispatch(ctx, "studio.map.applyCamera", { pitch: 95 });

  expect(result).toMatchObject({ ok: false });
  expect(map.applyCamera).not.toHaveBeenCalled();
});
