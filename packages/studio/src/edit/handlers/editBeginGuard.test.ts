import { describe, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import { makeCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import type { ActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { WaypointEditBegin } from "../../waypoints/stores/waypointEdit.js";
import {
  editInProgressError,
  guardEditBegin,
  restoreWaypointSessionView,
  returnFromZoneSurface,
  returnToStudioList,
} from "./editLock.js";

/**
 * The one-edit-at-a-time gate, answer by answer, and the ways out of a surface.
 *
 * `editLock.test.ts` holds the gate around a draft, a split pick and a lock that is out. What
 * is held here is its table: what a begin is answered for each engine that may already be armed.
 */

const waypointBegin = (mode: WaypointEditBegin["mode"]): WaypointEditBegin => ({
  initialColor: "#1971c2",
  initialIcon: "map-pin",
  initialLngLat: [6, 45],
  initialName: "Trailhead",
  intent: "update",
  mode,
  waypointId: "wp-a",
});

/** A begin of each family, on an entity no case below arms. */
const everyBegin: readonly ActiveEditEngine[] = [
  { kind: "directions", segmentId: "seg-z" },
  { kind: "linestring", segmentId: "seg-z" },
  { kind: "point", waypointId: "wp-z" },
  { kind: "poi-pick", waypointId: "wp-z" },
  { kind: "zone", zoneId: "zone-z" },
];

describe("guardEditBegin", () => {
  test("with nothing armed, lets a begin of every family through", () => {
    const state = createUiStore().getState();

    for (const requested of everyBegin) {
      expect(guardEditBegin(state, requested), requested.kind).toBeNull();
    }
  });

  test("lets through a begin of the engine already armed on the same entity", () => {
    const segment = createUiStore();
    segment.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    const waypoint = createUiStore();
    waypoint.getState().beginWaypointEdit(waypointBegin("point"));
    const zone = createUiStore();
    zone
      .getState()
      .beginZoneEdit({ intent: "edit", level: "info", mode: "polygon", zoneId: "zone-a" });

    expect(
      guardEditBegin(segment.getState(), { kind: "directions", segmentId: "seg-a" }),
    ).toBeNull();
    expect(guardEditBegin(waypoint.getState(), { kind: "point", waypointId: "wp-a" })).toBeNull();
    expect(guardEditBegin(zone.getState(), { kind: "zone", zoneId: "zone-a" })).toBeNull();
  });

  test("refuses the same entity in the other mode, naming the engine that is armed", () => {
    const segment = createUiStore();
    segment.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    const waypoint = createUiStore();
    waypoint.getState().beginWaypointEdit(waypointBegin("poi-pick"));

    // One entity has one engine: switching its mode is a begin of another, and is refused.
    expect(guardEditBegin(segment.getState(), { kind: "linestring", segmentId: "seg-a" })).toEqual(
      editInProgressError("directions"),
    );
    expect(guardEditBegin(waypoint.getState(), { kind: "point", waypointId: "wp-a" })).toEqual(
      editInProgressError("poi-pick"),
    );
  });

  test("refuses another entity of the same family, and every other family, naming the engine that is armed", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

    for (const requested of everyBegin) {
      expect(guardEditBegin(store.getState(), requested), requested.kind).toEqual(
        editInProgressError("linestring"),
      );
    }
  });

  test("refuses another zone while a zone is armed, and another waypoint while a waypoint is", () => {
    const zone = createUiStore();
    zone
      .getState()
      .beginZoneEdit({ intent: "edit", level: "info", mode: "polygon", zoneId: "zone-a" });
    const waypoint = createUiStore();
    waypoint.getState().beginWaypointEdit(waypointBegin("point"));

    expect(guardEditBegin(zone.getState(), { kind: "zone", zoneId: "zone-z" })).toEqual(
      editInProgressError("zone"),
    );
    expect(guardEditBegin(waypoint.getState(), { kind: "point", waypointId: "wp-z" })).toEqual(
      editInProgressError("point"),
    );
  });

  test("an id shared across families is no shared entity: a zone begin under a segment's id is refused", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "shared-id" });

    expect(guardEditBegin(store.getState(), { kind: "zone", zoneId: "shared-id" })).toEqual(
      editInProgressError("directions"),
    );
    expect(guardEditBegin(store.getState(), { kind: "point", waypointId: "shared-id" })).toEqual(
      editInProgressError("directions"),
    );
  });

  test("answers the code a surface routes to its switch prompt, with the armed engine in the sentence", () => {
    expect(editInProgressError("zone")).toMatchObject({ code: "edit-in-progress", ok: false });
    expect(editInProgressError("zone").error).toContain("zone");
  });
});

/** A context over the fixture itinerary with a spy map and a recording URL. */
const leaveContext = () => {
  const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated", "editor"]),
    map: createMapClientSpy(vi.fn),
    url,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return { ctx, url };
};

describe("returnToStudioList", () => {
  test("removes the detail keys from the URL and clears the surface, the itinerary, the zone, its preview and the selection", () => {
    const { ctx, url } = leaveContext();
    const ui = ctx.ui.getState();
    ui.setOpenContent("zone");
    ui.select({ id: "seg-a", kind: "segment" });
    ui.setZonePreview({
      activity: "hiking-and-trail",
      bands: [],
      level: "info",
      origin: [6, 45],
      queryKey: "key",
    });

    returnToStudioList(ctx);

    expect(url.written).toEqual([{ creating: undefined, itinerary_id: undefined }]);
    expect(url.read()).toEqual({});
    expect(ctx.ui.getState()).toMatchObject({
      activeItinerary: null,
      activeZone: null,
      openContent: null,
      selection: null,
      zonePreview: null,
    });
  });

  test("ends the edit that is armed on its way out", () => {
    const { ctx } = leaveContext();
    ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

    returnToStudioList(ctx);

    expect(ctx.ui.getState().segmentEditSession).toBeNull();
    expect(ctx.map?.endSegmentEdit).toHaveBeenCalledTimes(1);
  });

  test("runs with no URL seam: the store is cleared and nothing is mirrored", () => {
    const { ctx } = leaveContext();
    const unmirrored: StudioToolContext = { ...ctx, url: undefined };

    returnToStudioList(unmirrored);

    expect(unmirrored.ui.getState().activeItinerary).toBeNull();
  });
});

describe("returnFromZoneSurface", () => {
  test("closes the zone surface over an itinerary and leaves the itinerary and the URL as they are", () => {
    const { ctx, url } = leaveContext();
    const itinerary = ctx.ui.getState().activeItinerary;
    ctx.ui.getState().setOpenContent("zone");
    ctx.ui
      .getState()
      .beginZoneEdit({ intent: "create", level: "info", mode: "polygon", zoneId: "draft-1" });

    returnFromZoneSurface(ctx);

    expect(url.written).toEqual([]);
    expect(url.read()).toEqual({ itinerary_id: "itin-1" });
    expect(ctx.ui.getState().activeItinerary).toBe(itinerary);
    expect(ctx.ui.getState()).toMatchObject({
      activeZone: null,
      openContent: null,
      zoneEditSession: null,
      zonePreview: null,
    });
  });
});

describe("restoreWaypointSessionView", () => {
  test("switches back on an enrichment the session dropped, and off one it added", () => {
    const { ctx } = leaveContext();
    ctx.ui.getState().setAllPoiGroups(false);
    ctx.ui.getState().setEnrichment("avalanche", true);
    const snapshot = [...ctx.ui.getState().activeEnrichments];
    // The session drops the one it started with and adds another.
    ctx.ui.getState().setEnrichment("avalanche", false);
    ctx.ui.getState().setEnrichment("weather", true);

    restoreWaypointSessionView(ctx, { enrichmentSnapshot: snapshot, poiGroupSnapshot: [] });

    expect(snapshot).toEqual(["avalanche"]);
    expect([...ctx.ui.getState().activeEnrichments]).toEqual(["avalanche"]);
  });

  test("leaves the enrichments alone when the session changed none", () => {
    const { ctx } = leaveContext();
    ctx.ui.getState().setAllPoiGroups(false);
    ctx.ui.getState().setEnrichment("avalanche", true);
    const before = ctx.ui.getState().activeEnrichments;

    restoreWaypointSessionView(ctx, { enrichmentSnapshot: [...before], poiGroupSnapshot: [] });

    expect(ctx.ui.getState().activeEnrichments).toBe(before);
  });

  test("puts back the groups the session started with, and the POI source with them", () => {
    const { ctx } = leaveContext();
    ctx.ui.getState().setAllPoiGroups(true);
    const [kept] = ctx.ui.getState().activePoiGroups;
    ctx.ui.getState().setPoiGroups(kept === undefined ? [] : [kept]);
    const session = {
      enrichmentSnapshot: [...ctx.ui.getState().activeEnrichments],
      poiGroupSnapshot: [...ctx.ui.getState().activePoiGroups],
    };
    // A pick reveals every group, then the session ends.
    ctx.ui.getState().setAllPoiGroups(true);

    restoreWaypointSessionView(ctx, session);

    expect(kept).toBeDefined();
    expect(ctx.ui.getState().activePoiGroups).toEqual([kept]);
    expect(ctx.ui.getState().activeEnrichments).toContain("pois");
  });
});
