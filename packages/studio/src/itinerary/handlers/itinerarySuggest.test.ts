import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaBadRequestError } from "@mountaya/client";
import { extractVias, haversineMeters, segmentLineCoordinates } from "@mountaya/elements/geo";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { makeDirectionsItinerary, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import {
  catalogFixture,
  directionsResult,
  line3d,
  makeApi,
  makeCtx,
  openSession,
  primeStartFrom,
  routeFixture,
  suggestDataSpies,
  suggestionsResult,
} from "../../../test/suggestTestHelpers.js";
import type { ToolBusDispatch, ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { requireData } from "../../data/handlers/graphql.js";
import { type FakeStudioBus, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * touchArmed changes whatever edit is armed, as a reader's gesture would: a leave asks about a
 * change, never about an editor that is merely open.
 */
const touchArmed = (ctx: StudioToolContext): void => {
  const state = ctx.ui.getState();
  if (state.segmentEditSession !== null) {
    state.pushSegmentDraft({
      geometries: [
        {
          coordinates: [
            [6.4, 45.4],
            [6.41, 45.41],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    });
  }
  if (state.waypointEditSession !== null) {
    state.pushWaypointDraft({ ...state.waypointEditSession.draft, lngLat: [6.4, 45.4] });
  }
  if (state.zoneEditSession !== null) {
    state.pushZoneDraft({
      coordinates: [
        [
          [6.4, 45.4],
          [6.6, 45.4],
          [6.6, 45.6],
          [6.4, 45.4],
        ],
      ],
      type: "Polygon",
    });
  }
};

beforeEach(() => {
  suggestDataSpies.suggestions.mockReset();
  suggestDataSpies.directions.mockReset();
});

test("every suggest tool except the ones that change the itinerary is view-level: an authenticated viewer runs the form surface", async () => {
  const bus = studioToolBus();
  // The form surface (inputs, name/visibility/owner/collections, generate, keep,
  // select, discard) persists nothing, so a viewer with no editor grant runs it
  // all. Only startFrom, commit and applyCandidate change the itinerary, so those
  // three are editor-gated (asserted in their own tests) and excluded here.
  const ctx = makeCtx({ capabilities: ["authenticated"] });

  const names = bus
    .manifest(new Set<StudioCapability>(["authenticated", "editor"]))
    .map((entry) => entry.name)
    .filter(
      (name) =>
        name.startsWith("studio.itinerary.suggest") &&
        name !== "studio.itinerary.suggest.startFrom" &&
        name !== "studio.itinerary.suggest.commit" &&
        name !== "studio.itinerary.suggest.applyCandidate",
    );

  for (const name of names) {
    const entry = bus.manifest(ctx.capabilities).find((manifest) => manifest.name === name);
    expect(entry, `${name} should be visible to an authenticated viewer`).toBeDefined();
    expect(entry?.capability).toBe("authenticated");
  }
});

test("studio.itinerary.suggest.generate builds the input, calls the data api, and lands the candidates", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result.ok).toBe(true);
  // The input asks for five candidates under the mapped Data-API activity, the
  // session distance + start, no end (a loop), and, on the first generate, no
  // seed directives. The speed the user never set falls back to the catalog
  // activity's own default (hiking, 4 km/h); sending none would have the server
  // compute a near-zero duration and every candidate row read "0 min".
  expect(suggestDataSpies.suggestions).toHaveBeenCalledWith({
    activity: "HIKING_AND_TRAIL",
    ascent: undefined,
    candidates: 5,
    distance: 20000,
    end: undefined,
    seeds: undefined,
    speed: 4,
    start: [6.86, 45.83],
  });
  // The returned routes land as candidates, the seen-seed pool accumulates, and
  // the status flips to ready.
  expect(ctx.ui.getState().suggestSession?.candidates.map((candidate) => candidate.seed)).toEqual([
    1, 2, 3, 4, 5,
  ]);
  expect(ctx.ui.getState().suggestSession?.seenSeeds).toEqual([1, 2, 3, 4, 5]);
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "ready" });
  // A full batch (the requested count) is not exhausted: the pool may hold more.
  expect(ctx.ui.getState().suggestSession?.exhausted).toBe(false);
});

test("studio.itinerary.suggest.generate marks the session exhausted when the batch comes back short", async () => {
  // The server returns fewer routes than the requested count: there are no more
  // distinct routes for the current constraints, so the session is marked exhausted.
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.candidates.map((candidate) => candidate.seed)).toEqual([
    1, 2,
  ]);
  expect(ctx.ui.getState().suggestSession?.exhausted).toBe(true);
});

test("a constraint change after an exhausted generation clears the exhausted flag", async () => {
  // A short batch marks the session exhausted; editing any constraint clears the
  // candidates, which lifts exhausted so a widened search re-enables the generate.
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  expect(ctx.ui.getState().suggestSession?.exhausted).toBe(true);

  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 30000 });

  expect(ctx.ui.getState().suggestSession?.exhausted).toBe(false);
  expect(ctx.ui.getState().suggestSession?.candidates).toEqual([]);
});

test("studio.itinerary.suggest.generate reproduces kept seeds (include) and avoids seen ones (exclude)", async () => {
  suggestDataSpies.suggestions
    .mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]))
    .mockResolvedValueOnce(suggestionsResult([1, 6, 7, 8, 9]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  // Keep seed 1, then regenerate: include = [1], exclude = the rest already seen.
  await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 1 });

  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(suggestDataSpies.suggestions).toHaveBeenLastCalledWith(
    expect.objectContaining({ seeds: { exclude: [2, 3, 4, 5], include: [1] } }),
  );
  // Seed 1 is reproduced and stays kept; the seen pool now spans both batches.
  const kept = ctx.ui
    .getState()
    .suggestSession?.candidates.filter((candidate) => candidate.kept)
    .map((candidate) => candidate.seed);
  expect(kept).toEqual([1]);
  expect(ctx.ui.getState().suggestSession?.seenSeeds).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("studio.itinerary.suggest.generate gates on a missing start, end, activity, or data seam", async () => {
  const bus = studioToolBus();

  // No data seam: a ctx with no api at all, so there is no client to query through.
  const noData = makeCtx();
  await bus.dispatch(noData, "studio.itinerary.suggestOpen", {});
  expect((await bus.dispatch(noData, "studio.itinerary.suggest.generate", {})).ok).toBe(false);

  // Missing activity: a session with a distance + start but no activity.
  const { api } = makeApi(catalogFixture());
  const noActivity = makeCtx({ api });
  await bus.dispatch(noActivity, "studio.itinerary.suggestOpen", {});
  await bus.dispatch(noActivity, "studio.itinerary.suggest.setDistance", { distanceMeters: 20000 });
  await bus.dispatch(noActivity, "studio.itinerary.suggest.setStart", { lngLat: [6.86, 45.83] });
  expect((await bus.dispatch(noActivity, "studio.itinerary.suggest.generate", {})).ok).toBe(false);

  // Missing start: a session with an activity + distance but no start point.
  const { api: api2 } = makeApi(catalogFixture());
  const noStart = makeCtx({ api: api2 });
  await bus.dispatch(noStart, "studio.itinerary.suggestOpen", {});
  await bus.dispatch(noStart, "studio.itinerary.suggest.setActivity", { activityId: "act-hike" });
  await bus.dispatch(noStart, "studio.itinerary.suggest.setDistance", { distanceMeters: 20000 });
  expect((await bus.dispatch(noStart, "studio.itinerary.suggest.generate", {})).ok).toBe(false);

  // Point-to-point with no end: a full loop session switched to point-to-point.
  const { api: api3 } = makeApi(catalogFixture());
  const noEnd = makeCtx({ api: api3 });
  await openSession(bus, noEnd);
  await bus.dispatch(noEnd, "studio.itinerary.suggest.setRouteType", {
    routeType: "point_to_point",
  });
  expect((await bus.dispatch(noEnd, "studio.itinerary.suggest.generate", {})).ok).toBe(false);

  expect(suggestDataSpies.suggestions).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.generate marks the session error and fails when the request throws", async () => {
  suggestDataSpies.suggestions.mockRejectedValueOnce(new Error("suggestions: 503"));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "suggestions: 503",
  });
});

test("studio.itinerary.suggest.generate shows the API's own sentence for a refused request and keeps the technical line on the result", async () => {
  suggestDataSpies.suggestions.mockRejectedValueOnce(
    new MountayaBadRequestError("suggestions: 400", 400, [
      { message: "The target distance is at most 200 km." },
    ]),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result).toMatchObject({
    code: "invalid-input",
    detail: "The target distance is at most 200 km.",
    error: "suggestions: 400",
    ok: false,
  });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "The target distance is at most 200 km.",
  });
});

test("studio.itinerary.suggest.generate narrates a thrown value that is no Error", async () => {
  // A value with no prototype: `String` of it throws, and so does a template literal.
  suggestDataSpies.suggestions.mockRejectedValueOnce(Object.create(null));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result).toMatchObject({
    code: "internal",
    error: "a value that cannot be printed",
    ok: false,
  });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "a value that cannot be printed",
  });
});

test("a point-to-point generate carries the end through to the input", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.setRouteType", { routeType: "point_to_point" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setEnd", { lngLat: [6.91, 45.92] });

  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(suggestDataSpies.suggestions).toHaveBeenCalledWith(
    expect.objectContaining({ end: [6.91, 45.92], start: [6.86, 45.83] }),
  );
});

test("studio.itinerary.suggest.generate refuses a point-to-point target shorter than the straight line, with no request", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.setRouteType", { routeType: "point_to_point" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setEnd", { lngLat: [6.91, 45.92] });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 5000 });
  const straight = Math.ceil(haversineMeters([6.86, 45.83], [6.91, 45.92]));

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result).toEqual({
    code: "invalid-input",
    error: `generate suggestions: the target distance is shorter than the straight line from the start to the end (${straight} m)`,
    ok: false,
  });
  expect(suggestDataSpies.suggestions).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.toggleKeep enforces the three-candidate cap", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  // Keep three candidates, then a fourth keep is refused at the cap (still ok).
  await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 1 });
  await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 2 });
  await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 3 });

  const capped = await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 4 });

  expect(capped.ok).toBe(true);
  expect(capped.ok ? capped.summary : "").toMatch(/cap/);
  const kept = ctx.ui
    .getState()
    .suggestSession?.candidates.filter((candidate) => candidate.kept)
    .map((candidate) => candidate.seed);
  expect(kept).toEqual([1, 2, 3]);
});

test("studio.itinerary.suggest.startFrom is editor-gated: an authenticated-only viewer cannot run it", async () => {
  const bus = studioToolBus();
  // It is the gate into the commit path, so like commit it is editor-gated and
  // absent from an authenticated-only viewer's manifest.
  const ctx = makeCtx({ capabilities: ["authenticated"] });
  const entry = bus
    .manifest(ctx.capabilities)
    .find((manifest) => manifest.name === "studio.itinerary.suggest.startFrom");

  expect(entry).toBeUndefined();
});

test("studio.itinerary.suggest.startFrom is refused with no selected candidate, and seeds no draft", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  // A fresh batch auto-previews its first candidate; clear that selection so this
  // covers the no-selection case.
  ctx.ui.getState().selectSuggestionCandidate(null);

  // No selection: start-from is refused, no routing call fires, and no draft is
  // seeded onto the session.
  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(false);
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
});

test("studio.itinerary.suggest.generate previews the first candidate without keeping it", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  // A fresh batch auto-previews its first candidate so a route is drawn on the map
  // immediately: a display selection (selectedSeed), NOT a keep (the pin stays off).
  const session = ctx.ui.getState().suggestSession;
  expect(session?.selectedSeed).toBe(session?.candidates[0]?.seed);
  expect(session?.candidates[0]?.kept).toBe(false);
});

test("studio.itinerary.suggest.startFrom fails when the activity is not in the catalog", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  // The session points at an activity, but the catalog the cache serves is empty,
  // so the activity cannot resolve and no draft is seeded.
  const { api } = makeApi(undefined);
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 3 });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(false);
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
});

test("studio.itinerary.suggest.startFrom routes a 2D candidate once and seeds the draft + name without persisting or navigating", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  // The candidate geometry is 2D (the routeFixture line), so startFrom routes the
  // simplified vias once through the non-persisting directions seam to obtain a 3D
  // base + metrics.
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, url });
  await primeStartFrom(bus, ctx);
  // suggestOpen (inside primeStartFrom) navigates to clear the detail keys; reset the
  // spy so the assertion below proves start-from itself does not write.
  url.written.length = 0;

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(true);
  // The 2D candidate routed once through the directions seam (mapped to the Data-API
  // activity enum), NEVER createSegment.
  expect(suggestDataSpies.directions).toHaveBeenCalledTimes(1);
  expect(suggestDataSpies.directions).toHaveBeenCalledWith(
    expect.objectContaining({ activity: "HIKING_AND_TRAIL" }),
  );

  // The draft is seeded onto the session: one directions segment carrying the
  // candidate's vias + the routed metrics, under the session's activity, with the
  // supplied segment name. The editable itinerary name is the supplied one.
  const session = ctx.ui.getState().suggestSession;
  expect(session?.draft?.activityId).toBe("act-hike");
  expect(session?.draft?.segments).toHaveLength(1);
  expect(session?.draft?.segments[0]?.mode).toBe("directions");
  expect(session?.draft?.segments[0]?.name).toBe("First Leg");
  expect(session?.draft?.segments[0]?.directions?.distance).toBe(15000);
  expect(session?.draft?.segments[0]?.directions?.duration).toBe(9000);
  expect(session?.name).toBe("Wild Trail");
  // The status returns to ready once the draft is shaped, and the candidates survive.
  expect(session?.status).toEqual({ kind: "ready" });
  expect(session?.candidates).toHaveLength(5);

  // It does not write or tear the surface down: writing the draft drives the
  // unified panel's staging step (openContent stays "suggest"). No bus is wired on this
  // ctx, so the segment auto-arm is skipped (it needs the chaining seam) and no segment
  // edit session is armed here; the arm itself is proven in the dedicated test below.
  expect(url.written).toEqual([]);
  expect(ctx.ui.getState().openContent).toBe("suggest");
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.suggest.startFrom carries the selected candidate's color into the draft so the previewed hue is the created hue", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  // The selected candidate (seed 3) is 2D, so startFrom routes it once and seeds a draft.
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  // The color the results row swatch and the map preview line paint the selected
  // candidate is the hue the user has been auditing before committing to it.
  const previewedColor = ctx.ui
    .getState()
    .suggestSession?.candidates.find((candidate) => candidate.seed === 3)?.color;
  expect(previewedColor).toBeTruthy();

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(true);
  // The seeded draft segment carries that exact hue rather than a fresh random color,
  // so the editor opens on the route the user picked in the color they picked it in.
  expect(ctx.ui.getState().suggestSession?.draft?.segments[0]?.color).toBe(previewedColor);
});

test("studio.itinerary.suggest.startFrom arms the seeded segment's geometry edit so the route opens draggable", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  // The selected candidate (seed 3) carries a 2D line ([[3,3],[4,4]]), so startFrom
  // routes it once and seeds the draft. With the bus wired, it chains an editBegin so
  // "Start from this itinerary" opens the route draggable in edit mode (the same
  // pre-persist edit the import draft exercises).
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  // Wire the same bus the shell wires at provider construction so start-from can chain
  // the segment editBegin through it.
  ctx.bus = bus;
  await primeStartFrom(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(true);

  // The draft is seeded, the status settles on ready, AND the seeded segment's edit is
  // armed: the route opens draggable on the staging step, keyed on the draft's single
  // directions segment.
  const session = ctx.ui.getState().suggestSession;
  expect(session?.draft?.segments).toHaveLength(1);
  expect(session?.status).toEqual({ kind: "ready" });
  const armedSegmentId = session?.draft?.segments[0]?.id;
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe(armedSegmentId);
  expect(ctx.ui.getState().segmentEditSession?.mode).toBe("directions");
});

test("a draft segment edit Save commits to the draft segment (not a rejected create)", async () => {
  // Reproduces the on-map Save of a seeded suggest draft: startFrom seeds the draft,
  // then the draft row's "Edit on map" arms the edit for segment "0", then the
  // editCommit fires the way the Save cluster builds it for an existing-segment
  // UPDATE (a segmentId, no name). It must reach the draft sink and update the
  // candidate, not fall into the from-scratch create branch the draft sink rejects.
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  // The draft row's "Edit on map" arms the existing-segment edit (segment "0" already
  // exists in the seeded draft, so it is an UPDATE with no draft name).
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1c7ed6",
    mode: "directions",
    seedVias: [
      [1, 1],
      [2, 2],
    ],
    segmentId: "0",
  });

  // The Save cluster re-routes the (possibly edited) vias on commit; echo a distinct
  // distance so the assertion proves the commit landed on the candidate.
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(18000, 10000));
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: null,
    mode: "directions",
    segmentId: "0",
    vias: [
      [1, 1],
      [2, 2],
    ],
  });

  expect(result.ok).toBe(true);
  // The draft segment was updated in place: its candidate carries the recomputed
  // distance, and the draft still has exactly the one segment (no rejected create,
  // no second segment appended).
  const segments = ctx.ui.getState().suggestSession?.draft?.segments;
  expect(segments).toHaveLength(1);
  expect(segments?.[0]?.id).toBe("0");
  expect(segments?.[0]?.directions?.distance).toBe(18000);
});

test("studio.itinerary.suggest.startFrom uses an already-3D candidate directly with no routing call", async () => {
  // A candidate whose geometry already carries elevation needs no routing: startFrom
  // uses the candidate geometry as the base and the candidate's own metrics.
  const elevated = routeFixture(3);
  elevated.geometry = line3d(3);
  suggestDataSpies.suggestions.mockResolvedValueOnce({
    routes: [routeFixture(1), routeFixture(2), elevated, routeFixture(4), routeFixture(5)],
  });
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(true);
  // No routing round-trip: the 3D candidate is the base directly.
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();
  // The draft carries the candidate's own summary metrics (distance/duration from
  // the seed-3 routeFixture: 10003 / 7203).
  const segment = ctx.ui.getState().suggestSession?.draft?.segments[0];
  expect(segment?.directions?.distance).toBe(10003);
  expect(segment?.directions?.duration).toBe(7203);
});

test("studio.itinerary.suggest.startFrom walks every line of a candidate drawn as a MultiLineString", async () => {
  // Two tracks carrying elevation: the candidate is its own routed base, laid end to end.
  const tracks = {
    coordinates: [
      [
        [6, 45, 1000],
        [6.01, 45, 1010],
      ],
      [
        [6.02, 45, 1020],
        [6.03, 45, 1030],
      ],
    ],
    type: "MultiLineString",
  };
  suggestDataSpies.suggestions.mockResolvedValueOnce({
    routes: [1, 2, 3].map((seed) =>
      seed === 3 ? { ...routeFixture(seed), geometry: tracks } : routeFixture(seed),
    ),
  });
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(true);
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();
  const segment = ctx.ui.getState().suggestSession?.draft?.segments[0];
  expect(segmentLineCoordinates(segment?.directions?.geojson)).toEqual([
    [6, 45, 1000],
    [6.01, 45, 1010],
    [6.02, 45, 1020],
    [6.03, 45, 1030],
  ]);
  // The vias the edit re-seeds from run from the first track's head to the last track's tail.
  const vias = extractVias(segment?.directions?.geojson);
  expect(vias[0]?.slice(0, 2)).toEqual([6, 45]);
  expect(vias.at(-1)?.slice(0, 2)).toEqual([6.03, 45]);
});

test("studio.itinerary.suggest.startFrom surfaces a routing failure on the session and keeps the candidates", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockRejectedValueOnce(new Error("directions: 503"));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  // The routing throw is folded into a structured failure with the error on the
  // session status (the form's banner surfaces it), no draft is seeded, and the
  // candidates stay intact so the user can pick another route.
  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "directions: 503",
  });
  expect(ctx.ui.getState().suggestSession?.candidates).toHaveLength(5);
});

test("studio.itinerary.suggest.startFrom shows the API's own sentence for a refused routing read and narrates a value that is no Error", async () => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockRejectedValueOnce(
    new MountayaBadRequestError("directions: 400", 400, [
      { message: "No route joins these points for this activity." },
    ]),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(refused).toMatchObject({
    detail: "No route joins these points for this activity.",
    error: "directions: 400",
    ok: false,
  });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "No route joins these points for this activity.",
  });

  // A value with no prototype: `String` of it throws, and so does a template literal.
  suggestDataSpies.directions.mockRejectedValueOnce(Object.create(null));

  const unprintable = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(unprintable).toMatchObject({
    code: "internal",
    error: "a value that cannot be printed",
    ok: false,
  });
});

test("studio.itinerary.suggest.startFrom surfaces a no-route response on the session and keeps the candidates", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  // The router returns no route (an empty routes list): start-from fails without a
  // draft, the candidates survive.
  suggestDataSpies.directions.mockResolvedValueOnce({ routes: [] });
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
  expect(ctx.ui.getState().suggestSession?.status.kind).toBe("error");
  expect(ctx.ui.getState().suggestSession?.candidates).toHaveLength(5);
});

test("studio.itinerary.suggest.startFrom rejects a name shorter than the boundary", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });

  // A one-character name is rejected at the Zod boundary before the handler runs.
  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "x",
    segmentName: "First Leg",
  });

  expect(result.ok).toBe(false);
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.generate keeps the candidate metrics out of the summary", async () => {
  // A summary that recites every candidate's metrics is one a weaker model pastes under
  // the interactive card that already shows them. The facts belong in `data`, reachable
  // for a delegated pick, while the summary carries only the count and the stop directive.
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([11, 22, 33, 44, 55]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  expect(result.ok).toBe(true);
  // The summary is ALSO the activity row's label in the user's transcript, so it
  // carries neither the candidate metrics (the card shows them) nor the
  // instructions addressed to the model.
  const summary = result.ok ? (result.summary ?? "") : "";
  expect(summary).toBe("Generated 5 route suggestions.");

  // The facts and the directive ride `data`, the model's channel, which the
  // transcript never renders.
  const data = result.ok ? result.data : null;
  expect(data?.count).toBe(5);
  expect(data?.candidates.map((candidate) => candidate.seed)).toEqual([11, 22, 33, 44, 55]);
  expect(data?.next).toContain("END your turn");
  expect(data?.next).toContain("ALREADY displayed");
});

test("an agent startFrom straight off a generate is refused while the card awaits the user's pick", async () => {
  // The batch auto-previews its first candidate, so a run staging right after
  // its generate would always find one, and the staged draft would flip the
  // sidenav's staging panel over whatever the user was editing. The gate turns
  // the uninvited staging into a structured refusal the model can read; the
  // delegated flow (the user asked the run to choose) selects first and stages
  // through the same tool untouched.
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  ctx.origin = "agent";
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(refused.ok).toBe(false);
  expect(refused.ok ? "" : (refused.code ?? "")).toBe("conflict");
  // The refusal instructs: it names the deliberate select the delegated flow
  // performs, so the model learns the contract at the point it broke it.
  expect(refused.ok ? "" : refused.error).toContain("studio.itinerary.suggest.select");
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();

  // The delegated flow: an agent-origin select records the deliberate pick, and
  // the same startFrom then stages.
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 3 });
  const staged = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(staged.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.draft?.segments).toHaveLength(1);
});

test("an agent re-stage over an existing draft changes nothing", async () => {
  // The user picked from the conversation's card (the app stages that pick) and
  // may already be dragging its vias. A model that reads the pick message and
  // stages again would re-route the same route, re-arm the edit under their
  // hands, and overwrite the draft's name with whatever it passed, titling a
  // staged suggestion with the open itinerary's name.
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  // The human pick chain stages the draft under the generated friendly name.
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 3 });
  await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });
  const stagedName = ctx.ui.getState().suggestSession?.name;
  const stagedSegments = ctx.ui.getState().suggestSession?.draft?.segments.length;
  suggestDataSpies.directions.mockClear();

  // The run then stages the same pick a second time.
  const agentCtx = { ...ctx, origin: "agent" as const };
  const again = await bus.dispatch(agentCtx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Givré Sommet",
    segmentName: "Segment #1",
  });

  // Reported honestly, and nothing moved: no re-route, the draft's name and its
  // segment survive.
  expect(again.ok).toBe(true);
  expect(again.ok ? (again.summary ?? "") : "").toContain("already staged");
  expect(suggestDataSpies.directions).not.toHaveBeenCalled();
  expect(ctx.ui.getState().suggestSession?.name).toBe(stagedName);
  expect(ctx.ui.getState().suggestSession?.draft?.segments).toHaveLength(stagedSegments ?? 0);
});

test("a fresh generation stales a delegated pick until the run re-selects", async () => {
  // A select delegated against one batch must not authorize staging out of the
  // NEXT batch: the user never saw those candidates picked.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  ctx.origin = "agent";
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 2 });
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(refused.ok).toBe(false);
  expect(refused.ok ? "" : (refused.code ?? "")).toBe("conflict");
});

/**
 * isHandedApi is what a studio checks of the `api` a host hands it: an object that holds a
 * cache. Whether a client stands behind it is what `requireData` asks, case by case.
 */
const isHandedApi = (handed: unknown): handed is NonNullable<StudioToolContext["api"]> =>
  typeof handed === "object" && handed !== null && "cache" in handed;

/**
 * apiWithNoClient reads an `api` as a host with no client behind it hands it over. The compiler
 * refuses the literal, which is the context the case below is about, so it is built as a value
 * held to what {@link isHandedApi} checks and no more.
 */
const apiWithNoClient = (
  api: NonNullable<StudioToolContext["api"]>,
): NonNullable<StudioToolContext["api"]> => {
  const handed: unknown = { ...api, client: undefined };
  if (!isHandedApi(handed)) {
    throw new Error("The fixture is no api: it holds no cache.");
  }

  return handed;
};

/**
 * recordingBus wraps the real bus so a test can read which tool applyCandidate
 * chained to, without asserting on the persistence seam underneath it. The branch
 * IS the behaviour: the same candidate must reshape a segment or append one
 * depending only on what the batch was generated for.
 */
const recordingBus = (): {
  calls: { input: unknown; name: string }[];
  seam: ToolBusDispatch<StudioToolContext>;
} => {
  const calls: { input: unknown; name: string }[] = [];

  // Both entry points record identically: which one a handler reaches through is not
  // what these tests are about, and a stub that behaved differently per entry would
  // make the branch under test depend on a detail of the harness.
  const record = async (
    _ctx: StudioToolContext,
    name: string,
    input: unknown,
  ): Promise<ToolResult> => {
    calls.push({ input, name });

    return { ok: true, summary: "stubbed" };
  };

  return { calls, seam: { dispatch: record, dispatchUnsafe: record } };
};

/** primeApply generates a batch and puts an open directions itinerary behind it. */
const primeApply = async (
  bus: FakeStudioBus,
  ctx: StudioToolContext,
  targetSegmentId?: string,
): Promise<void> => {
  ctx.ui.getState().setActiveItinerary(makeDirectionsItinerary());
  await openSession(bus, ctx);
  await bus.dispatch(
    ctx,
    "studio.itinerary.suggest.generate",
    targetSegmentId ? { targetSegmentId } : {},
  );
};

test("an untargeted batch appends the picked route as a new segment", async () => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx);

  const recorder = recordingBus();
  ctx.bus = recorder.seam;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.create"]);
  expect(recorder.calls[0]?.input).toMatchObject({
    itineraryId: "itin-armed",
    mode: "directions",
    name: "Second Leg",
  });
  // The batch is spent: leaving the candidates live would keep painting
  // alternatives over the route the user just committed to.
  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test("studio.itinerary.suggest.applyCandidate seeds its vias from every line of a candidate drawn as a MultiLineString", async () => {
  const tracks = {
    coordinates: [
      [
        [6, 45, 1000],
        [6.01, 45, 1010],
      ],
      [
        [6.02, 45, 1020],
        [6.03, 45, 1030],
      ],
    ],
    type: "MultiLineString",
  };
  suggestDataSpies.suggestions.mockResolvedValue({
    routes: [1, 2, 3].map((seed) =>
      seed === 3 ? { ...routeFixture(seed), geometry: tracks } : routeFixture(seed),
    ),
  });
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx);

  const recorder = recordingBus();
  ctx.bus = recorder.seam;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.create"]);
  // The vias run from the first track's head to the last track's tail.
  expect(recorder.calls[0]?.input).toMatchObject({
    vias: expect.arrayContaining([
      [6, 45],
      [6.03, 45],
    ]),
  });
});

test("studio.itinerary.suggest.applyCandidate routes through no via at 0, 0 for a position of the candidate that states no pair", async () => {
  const line = {
    coordinates: [[6, 45], [6.005], [6.01, 45.01], [6.02, 45]],
    type: "LineString",
  };
  suggestDataSpies.suggestions.mockResolvedValue({
    routes: [1, 2, 3].map((seed) =>
      seed === 3 ? { ...routeFixture(seed), geometry: line } : routeFixture(seed),
    ),
  });
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx);

  const recorder = recordingBus();
  ctx.bus = recorder.seam;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.create"]);
  // A via at 0, 0 would send the router to the Gulf of Guinea and back: the position is dropped.
  expect(recorder.calls[0]?.input).toMatchObject({
    vias: [
      [6, 45],
      [6.01, 45.01],
      [6.02, 45],
    ],
  });
});

test("a targeted batch reshapes that segment instead of appending", async () => {
  // The whole point of recording the target at generate time: the same candidate
  // means "change this" rather than "add one more".
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx, "seg-a");

  const recorder = recordingBus();
  ctx.bus = recorder.seam;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.editPropose"]);
  expect(recorder.calls[0]?.input).toMatchObject({ segmentId: "seg-a" });
});

test("a target whose segment is gone falls back to appending", async () => {
  // A stale target (its segment deleted since the generate) must not fail the
  // user's pick. Appending is the recoverable direction; a refusal is not.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx, "seg-deleted");

  const recorder = recordingBus();
  ctx.bus = recorder.seam;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.create"]);
});

test("the live selection stands in when the batch recorded no target", async () => {
  // A human who selected a segment and then asked for options still means "change
  // that one", even though no run declared it.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx);
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const recorder = recordingBus();
  ctx.bus = recorder.seam;
  await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.editPropose"]);
});

test("applying with no itinerary open is refused, never turned into a create", async () => {
  // The line this tool exists to hold: a chat pick changes the open route. With
  // nothing open there is nothing to change, and inventing an itinerary would
  // empty the reader's editor.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(refused.ok).toBe(false);
  expect(refused.ok ? "" : (refused.code ?? "")).toBe("conflict");
  expect(ctx.ui.getState().suggestSession).not.toBeNull();
});

test("a failed apply lowers the in-flight marker so the batch stays pickable", async () => {
  // The card that offered the pick keys its loader and its inert rows on this marker.
  // Left raised by a failure, the batch the user is still looking at would never come
  // back: no retry, no second candidate.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx, "seg-a");
  expect(ctx.ui.getState().suggestSession?.status.kind).toBe("ready");
  expect(ctx.ui.getState().openContent).toBe("suggest");

  const shownDuring: (string | null)[] = [];
  const refusing: ToolBusDispatch<StudioToolContext> = {
    dispatch: async () => {
      shownDuring.push(ctx.ui.getState().openContent);

      return { error: "a peer holds the segment", ok: false };
    },
    dispatchUnsafe: async () => ({ error: "a peer holds the segment", ok: false }),
  };
  ctx.bus = refusing;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(false);
  expect(ctx.ui.getState().suggestSession?.status.kind).toBe("ready");
  expect(ctx.ui.getState().suggestSession?.candidates).not.toHaveLength(0);
  // The pick's surface stepped aside for the write to the open itinerary, and shows again over
  // the batch the reader is still choosing from.
  expect(shownDuring).toEqual([null]);
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

test("a successful apply carries the in-flight marker for the length of the chain", async () => {
  // Read from INSIDE the chain: the marker exists so the surface that offered the pick
  // can show that row landing instead of looking unresponsive while a routed create
  // posts, and success closes the whole session, so nothing observable survives it.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx);

  const observed: (string | undefined)[] = [];
  const shownDuring: (string | null)[] = [];
  // Typed over no outputs map, where one `ok` answers every name: the slot reads it under the
  // studio's map, and the handler reads `ok` alone of what it chained.
  const observing: ToolBusDispatch<StudioToolContext> = {
    dispatch: async (): Promise<ToolResult> => {
      observed.push(ctx.ui.getState().suggestSession?.status.kind);
      shownDuring.push(ctx.ui.getState().openContent);

      return { ok: true, summary: "stubbed" };
    },
    dispatchUnsafe: async () => ({ ok: true, summary: "stubbed" }),
  };
  ctx.bus = observing;
  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(observed).toEqual(["generating"]);
  // An append arms no edit, so the panel the reader opened stays until the segment has landed.
  expect(shownDuring).toEqual(["suggest"]);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

/** A promise settled from outside, for a Data API answer a test holds back. */
const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
};

test("a generation the reader changed an input under writes nothing when it answers", async () => {
  const answer = deferred<ReturnType<typeof suggestionsResult>>();
  suggestDataSpies.suggestions.mockReturnValueOnce(answer.promise);
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const generating = bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await vi.waitFor(() => expect(suggestDataSpies.suggestions).toHaveBeenCalledTimes(1));

  // The start moves while the request is out: the batch on its way is for another place.
  await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", { lngLat: [7, 46] });
  answer.resolve(suggestionsResult([1, 2, 3, 4, 5]));
  const result = await generating;

  expect(result).toMatchObject({ code: "no-session", ok: false });
  expect(ctx.ui.getState().suggestSession?.candidates).toEqual([]);
  expect(ctx.ui.getState().suggestSession?.selectedSeed).toBeNull();
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("only the generation asked last lands, and a superseded failure writes no error", async () => {
  const first = deferred<ReturnType<typeof suggestionsResult>>();
  suggestDataSpies.suggestions.mockReturnValueOnce(first.promise);
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([6, 7]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);

  const slow = bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await vi.waitFor(() => expect(suggestDataSpies.suggestions).toHaveBeenCalledTimes(1));
  expect((await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {})).ok).toBe(true);

  first.resolve(suggestionsResult([1, 2, 3, 4, 5]));
  expect(await slow).toMatchObject({ code: "no-session", ok: false });

  expect(ctx.ui.getState().suggestSession?.candidates.map((candidate) => candidate.seed)).toEqual([
    6, 7,
  ]);
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "ready" });

  // The same for a request that fails after another replaced it.
  const failing = deferred<ReturnType<typeof suggestionsResult>>();
  suggestDataSpies.suggestions.mockReturnValueOnce(
    failing.promise.then(() => {
      throw new Error("suggestions: 503");
    }),
  );
  const late = bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await vi.waitFor(() => expect(suggestDataSpies.suggestions).toHaveBeenCalledTimes(3));
  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 5000 });
  failing.resolve(suggestionsResult([]));

  expect(await late).toMatchObject({ code: "no-session", ok: false });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("studio.itinerary.suggest.startFrom arms nothing when the surface is discarded during its routing read", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const routed = deferred<ReturnType<typeof directionsResult>>();
  suggestDataSpies.directions.mockReturnValueOnce(routed.promise);
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const starting = bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });
  await vi.waitFor(() => expect(suggestDataSpies.directions).toHaveBeenCalledTimes(1));

  await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});
  routed.resolve(directionsResult(15000, 9000));
  const result = await starting;

  expect(result).toMatchObject({ code: "no-session", ok: false });
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.suggest.startFrom answers no-session for a routing read that fails after a discard", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const routed = deferred<ReturnType<typeof directionsResult>>();
  suggestDataSpies.directions.mockReturnValueOnce(
    routed.promise.then(() => {
      throw new Error("directions: 503");
    }),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const starting = bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });
  await vi.waitFor(() => expect(suggestDataSpies.directions).toHaveBeenCalledTimes(1));

  await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});
  routed.resolve(directionsResult(15000, 9000));
  const result = await starting;

  // The request was replaced before it failed: its failure is nobody's to read.
  expect(result).toMatchObject({ code: "no-session", ok: false });
  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test("studio.itinerary.suggest.startFrom writes no error over a session whose inputs changed before its routing read failed", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const routed = deferred<ReturnType<typeof directionsResult>>();
  suggestDataSpies.directions.mockReturnValueOnce(
    routed.promise.then(() => {
      throw new Error("directions: 503");
    }),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const starting = bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });
  await vi.waitFor(() => expect(suggestDataSpies.directions).toHaveBeenCalledTimes(1));

  // The distance moves while the route is out: the session stands, on other inputs.
  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 5000 });
  routed.resolve(directionsResult(15000, 9000));
  const result = await starting;

  expect(result).toMatchObject({ code: "no-session", ok: false });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
});

test("studio.itinerary.suggest.startFrom stages another working copy for another candidate, and an edit keeps the one it edits", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValue(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  // A person's context with no bus: nothing is armed, so the second start is not an edit's to
  // refuse.
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  const names = { itineraryName: "Wild Trail", segmentName: "First Leg" };
  expect((await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", names)).ok).toBe(true);
  const first = ctx.ui.getState().suggestSession?.draftId;
  expect(typeof first).toBe("number");

  // The reader goes back to the batch and starts from another candidate, over the standing
  // draft.
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 4 });
  expect((await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", names)).ok).toBe(true);
  const second = ctx.ui.getState().suggestSession?.draftId;
  expect(typeof second).toBe("number");
  expect(second).not.toBe(first);

  // An edit of the staged draft is the same working copy.
  const staged = ctx.ui.getState().suggestSession?.draft ?? null;
  expect(staged).not.toBeNull();
  ctx.ui.getState().setActiveDraft(staged === null ? null : { ...staged });
  expect(ctx.ui.getState().suggestSession?.draft).not.toBe(staged);
  expect(ctx.ui.getState().suggestSession?.draftId).toBe(second);
});

test("studio.itinerary.suggest.startFrom answers the missing data seam by its own failure", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);

  // The same studio with its cache and no client behind it: the catalog resolves, the routing
  // read has no seam to ask.
  const seamless: StudioToolContext = {
    ...ctx,
    api: ctx.api ? apiWithNoClient(ctx.api) : undefined,
  };
  const expected = requireData(seamless);
  expect("ok" in expected && !expected.ok).toBe(true);

  const result = await bus.dispatch(seamless, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(result).toEqual(expected);
  expect(result.ok ? "" : result.error).not.toContain("could not be routed");
  // The request is over: a session left waiting would refuse the commit as a request in
  // flight.
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("the suggest verbs name the category of each refusal", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });

  // No session open.
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 1 })).toMatchObject(
    { code: "no-session", ok: false },
  );
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 1 })).toMatchObject({
    code: "no-session",
    ok: false,
  });

  // A session with nothing set: each missing parameter is an invalid request.
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {})).toMatchObject({
    code: "invalid-input",
    ok: false,
  });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setActivity", { activityId: "act-hike" });
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {})).toMatchObject({
    code: "invalid-input",
    ok: false,
  });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", { lngLat: [6.86, 45.83] });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setRouteType", {
    routeType: "point_to_point",
  });
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {})).toMatchObject({
    code: "invalid-input",
    ok: false,
  });
  expect(suggestDataSpies.suggestions).not.toHaveBeenCalled();

  // No candidate selected yet, then a batch that does not hold the seed named.
  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
      itineraryName: "Wild Trail",
      segmentName: "First Leg",
    }),
  ).toMatchObject({ code: "not-found", ok: false });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setRouteType", { routeType: "loop" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  const before = ctx.ui.getState().suggestSession;

  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 999 }),
  ).toMatchObject({ code: "not-found", ok: false });
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 999 })).toMatchObject({
    code: "not-found",
    ok: false,
  });
  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
      seed: 999,
      segmentName: "First Leg",
    }),
  ).toMatchObject({ code: "not-found", ok: false });
  // Nothing was written for a candidate that does not exist.
  expect(ctx.ui.getState().suggestSession).toBe(before);
});

/**
 * delegatedPick seeds the co-pilot's session over `itin-1`, generates a batch and records the
 * run's deliberate pick, which is what lets an agent's start-from stage. The session takes no
 * surface, and the reader's confirm seam answers `approve`.
 */
const delegatedPick = async (approve: boolean) => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValue(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const confirm = vi.fn(async () => approve);
  const reader: StudioToolContext = { ...makeCtx({ api }), bus, confirm };
  const run: StudioToolContext = { ...reader, origin: "agent" };
  reader.ui.getState().setActiveItinerary(makeItinerary());
  await openSession(bus, run);
  await bus.dispatch(run, "studio.itinerary.suggest.generate", {});
  await bus.dispatch(run, "studio.itinerary.suggest.select", { seed: 3 });

  return { bus, confirm, reader, run };
};

test("a draft the run stages in its own session takes the suggest surface, so the draft answers for the editor", async () => {
  const { bus, confirm, reader, run } = await delegatedPick(true);
  expect(reader.ui.getState().openContent).toBeNull();

  const staged = await bus.dispatch(run, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(staged.ok).toBe(true);
  // A draft answers for the editor only while its surface shows, so the staging mounts it:
  // the edit armed on the draft's segment is the draft's, and so is the write that follows.
  expect(reader.ui.getState().openContent).toBe("suggest");
  expect(reader.ui.getState().segmentEditSession?.segmentId).toBe("0");
  expect(confirm).not.toHaveBeenCalled();
  const renamed = await bus.dispatch(reader, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Ridge",
    segmentId: "0",
  });
  expect(renamed).toEqual({ ok: true, summary: "Renamed draft segment to “Ridge”." });
  expect(reader.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("a staging that takes the suggest surface asks about an edit the reader armed on their itinerary, and a no stages nothing", async () => {
  const { bus, confirm, reader, run } = await delegatedPick(false);
  await bus.dispatch(reader, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });
  touchArmed(reader);

  const refused = await bus.dispatch(run, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(refused).toEqual({
    code: "confirmation-denied",
    error: "open suggest surface declined: kept the open edit and the surface it belongs to",
    ok: false,
  });
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "studio.itinerary.suggest.startFrom",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(reader.ui.getState().suggestSession?.draft).toBeNull();
  expect(reader.ui.getState().suggestSession?.status).toEqual({ kind: "ready" });
  expect(reader.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(reader.ui.getState().openContent).toBeNull();
});

test("a staging that takes the suggest surface ends the reader's edit once they agree, and arms the draft's own", async () => {
  const { bus, confirm, reader, run } = await delegatedPick(true);
  await bus.dispatch(reader, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });
  touchArmed(reader);

  const staged = await bus.dispatch(run, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(staged.ok).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(reader.ui.getState().openContent).toBe("suggest");
  expect(reader.ui.getState().segmentEditSession?.segmentId).toBe("0");
});

test("a pick applied while the suggest surface shows frees the slot with the session it closes", async () => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  // The reader opened the panel themselves, and picks from the conversation's card.
  await primeApply(bus, ctx);
  expect(ctx.ui.getState().openContent).toBe("suggest");
  ctx.bus = recordingBus().seam;

  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  // A slot that named a surface with no session behind it would show nothing over the
  // itinerary the route was just added to.
  expect(applied.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-armed");
});

/**
 * applyOverSurface generates a batch with the suggest surface on screen and no draft staged, over
 * an open itinerary a proposal resolves on (its activity routes and its segment is a directions
 * one), and applies a candidate through the real bus, so a reshape runs
 * `studio.itinerary.segment.editPropose` and its guards.
 *
 * @param target - Where the reshape's segment comes from: the batch's recorded target, or the
 *   reader's selection standing in for one.
 */
const applyOverSurface = async (target: "batch" | "selection") => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx, target === "batch" ? "seg-a" : undefined);
  const open = makeDirectionsItinerary();
  ctx.ui.getState().setActiveItinerary({
    ...open,
    activity_id: "act-hike",
    segments: open.segments.map((segment) => ({ ...segment, mode: "directions" as const })),
  });
  if (target === "selection") {
    ctx.ui.getState().select({ id: "seg-a", kind: "segment" });
  }

  expect(ctx.ui.getState().openContent).toBe("suggest");
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();

  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  return { applied, ctx };
};

test.each(["batch", "selection"] as const)(
  "a pick that reshapes the segment the %s names lands while the suggest surface shows",
  async (target) => {
    const { applied, ctx } = await applyOverSurface(target);

    // The reshape is an edit of the open itinerary, which takes none behind a showing surface.
    // The pick's own surface steps aside for it, which is where a pick that lands leaves the slot.
    expect(applied).toEqual({
      ok: true,
      summary: "Reshaped the segment from the chosen route: adjust the points and save.",
    });
    expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
    expect(ctx.ui.getState().openContent).toBeNull();
    expect(ctx.ui.getState().suggestSession).toBeNull();
  },
);

/**
 * applyRefusedAfter applies a candidate over a showing suggest surface, as a reshape that is
 * refused once `during` has run: the reshape is a round trip, and `during` is what happens while
 * it is out.
 */
const applyRefusedAfter = async (
  during: (ctx: StudioToolContext, bus: FakeStudioBus) => Promise<void>,
) => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx, "seg-a");
  expect(ctx.ui.getState().openContent).toBe("suggest");

  const refusal: ToolFailure = {
    code: "collab-locked",
    error: "a peer holds the segment",
    ok: false,
  };
  const refusing: ToolBusDispatch<StudioToolContext> = {
    dispatch: async () => {
      await during(ctx, bus);

      return refusal;
    },
    dispatchUnsafe: async () => refusal,
  };
  ctx.bus = refusing;

  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  return { applied, ctx };
};

test("a refused reshape whose session the reader discarded meanwhile puts no suggest surface back over nothing", async () => {
  const { applied, ctx } = await applyRefusedAfter(async (ctx, bus) => {
    await bus.dispatch({ ...ctx, bus }, "studio.itinerary.suggest.discard", {});
  });

  // The session the pick stepped aside for is gone, so the slot names no surface.
  expect(applied).toMatchObject({ code: "collab-locked", ok: false });
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("a refused reshape leaves the slot to a surface that took it meanwhile", async () => {
  const { applied, ctx } = await applyRefusedAfter(async (ctx) => {
    ctx.ui.getState().setOpenContent("zone");
  });

  expect(applied).toMatchObject({ code: "collab-locked", ok: false });
  expect(ctx.ui.getState().openContent).toBe("zone");
  // The batch is still the session's, and pickable again.
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "ready" });
});

test("a refused reshape puts the surface back over a session whose parameter changed meanwhile", async () => {
  const { applied, ctx } = await applyRefusedAfter(async (ctx, bus) => {
    // Something else asks the session for another shape while the reshape is out, which drops
    // the batch and leaves the pick no longer the request the session waits on.
    await bus.dispatch({ ...ctx, bus }, "studio.itinerary.suggest.setRouteType", {
      routeType: "point_to_point",
    });
  });

  expect(applied).toMatchObject({ code: "collab-locked", ok: false });
  // The session stands, and the pick is what stepped its surface aside: with nothing else in
  // the slot the surface is back, where the reader left it.
  expect(ctx.ui.getState().suggestSession).not.toBeNull();
  expect(ctx.ui.getState().openContent).toBe("suggest");
  // The status is the setter's and not the pick's to write.
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("a reshape that lands once a parameter of its session changed meanwhile ends the session its surface stepped aside from", async () => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api });
  ctx.bus = bus;
  await primeApply(bus, ctx, "seg-a");
  expect(ctx.ui.getState().openContent).toBe("suggest");
  // Typed over no outputs map, where one `ok` answers every name: the handler reads `ok` alone of
  // what it chained.
  const landing: ToolBusDispatch<StudioToolContext> = {
    dispatch: async (): Promise<ToolResult> => {
      // Something else asks the session for another shape while the reshape is out.
      await bus.dispatch({ ...ctx, bus }, "studio.itinerary.suggest.setRouteType", {
        routeType: "point_to_point",
      });

      return { ok: true, summary: "stubbed" };
    },
    dispatchUnsafe: async () => ({ ok: true, summary: "stubbed" }),
  };
  ctx.bus = landing;

  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  // The reshape arms an edit of the open itinerary, so the surface stays aside, and a session
  // ends as its surface leaves the screen: none stands with no surface to show it.
  expect(applied).toMatchObject({ ok: true });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test("a session discarded while the staging's prompt is open stages nothing and shows no surface", async () => {
  const { bus, confirm, reader, run } = await delegatedPick(true);
  await bus.dispatch(reader, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });
  touchArmed(reader);
  confirm.mockImplementationOnce(async () => {
    // Asked about their edit, the reader first dismisses the co-pilot's suggestion.
    await bus.dispatch(run, "studio.itinerary.suggest.discard", {});

    return true;
  });

  const answered = await bus.dispatch(run, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });

  expect(answered).toMatchObject({ code: "no-session", ok: false });
  expect(reader.ui.getState().suggestSession).toBeNull();
  expect(reader.ui.getState().openContent).toBeNull();
});

test("studio.itinerary.suggest.toggleKeep answers whether the candidate is kept, and whether the cap refused the keep", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});

  const outcomes = [];
  for (const seed of [1, 2, 3, 4, 1]) {
    const result = await bus.dispatch(ctx, "studio.itinerary.suggest.toggleKeep", { seed });
    outcomes.push(result.ok ? result.data : result.code);
  }

  // Three keeps land, the fourth meets the cap, and a toggle of a kept candidate stops keeping
  // it: three outcomes one `ok` covers, told apart with no sentence read.
  expect(outcomes).toEqual([
    { capped: false, kept: true },
    { capped: false, kept: true },
    { capped: false, kept: true },
    { capped: true, kept: false },
    { capped: false, kept: false },
  ]);
});

test("studio.itinerary.suggest.startFrom answers whether it staged the draft", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await primeStartFrom(bus, ctx);
  const names = { itineraryName: "Wild Trail", segmentName: "First Leg" };

  const staged = await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", names);
  // A run that asks again over the staged draft changes nothing, and is told so by the member.
  const again = await bus.dispatch(
    { ...ctx, origin: "agent" },
    "studio.itinerary.suggest.startFrom",
    names,
  );

  expect(staged).toMatchObject({ data: { staged: true }, ok: true });
  expect(again).toMatchObject({ data: { staged: false }, ok: true });
});

/**
 * pickOverStagedDraft generates a batch over an open itinerary, stages a draft in the session,
 * and hands the pick a recording bus and the reader's answer to a prompt.
 */
const pickOverStagedDraft = async (answer: boolean) => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const confirm = vi.fn(async () => answer);
  const ctx: StudioToolContext = { ...makeCtx({ api: makeApi(catalogFixture()).api }), confirm };
  ctx.bus = bus;
  await primeApply(bus, ctx);
  ctx.ui.getState().stageSuggestDraft({ activityId: "act-hike", segments: [], waypoints: [] });
  ctx.ui.getState().setSuggestName("Wild Trail");
  const recorder = recordingBus();
  ctx.bus = recorder.seam;

  return { bus, confirm, ctx, recorder };
};

test("studio.itinerary.suggest.applyCandidate over a staged draft asks before anything is dropped, and a decline keeps the draft", async () => {
  const { bus, confirm, ctx, recorder } = await pickOverStagedDraft(false);

  const declined = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  // The shared unsaved-changes prompt, in the words every verb that drops a draft asks with.
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith({
    cancelLabel: "editor.unsavedEdits.continue",
    confirmLabel: "editor.unsavedEdits.discard",
    description: "",
    descriptionLabel: "editor.unsavedEdits.body",
    input: { seed: 3, segmentName: "Second Leg" },
    name: "studio.itinerary.suggest.applyCandidate",
    titleLabel: "editor.unsavedEdits.title",
  });
  expect(declined).toEqual({
    code: "confirmation-denied",
    error: "apply candidate declined: kept the staged draft and the batch",
    ok: false,
  });
  // Nothing was sent, and the session stands with its draft, its name, its batch and its surface.
  expect(recorder.calls).toEqual([]);
  expect(ctx.ui.getState().suggestSession?.draft).not.toBeNull();
  expect(ctx.ui.getState().suggestSession?.name).toBe("Wild Trail");
  expect(ctx.ui.getState().suggestSession?.status.kind).toBe("ready");
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

test("studio.itinerary.suggest.applyCandidate over a staged draft lands its pick once the reader agrees", async () => {
  const { bus, confirm, ctx, recorder } = await pickOverStagedDraft(true);

  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(confirm).toHaveBeenCalledTimes(1);
  expect(applied.ok).toBe(true);
  expect(recorder.calls.map((call) => call.name)).toEqual(["studio.itinerary.segment.create"]);
  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test("studio.itinerary.suggest.applyCandidate asks nothing of a session that staged no draft, or of a studio with no prompt", async () => {
  // No draft staged: there is nothing a pick drops.
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const confirm = vi.fn(async () => false);
  const ctx: StudioToolContext = { ...makeCtx({ api: makeApi(catalogFixture()).api }), confirm };
  ctx.bus = bus;
  await primeApply(bus, ctx);
  ctx.bus = recordingBus().seam;

  const applied = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(applied.ok).toBe(true);
  expect(confirm).not.toHaveBeenCalled();

  // No prompt wired: the pick lands, as every leave path does where nobody can answer.
  const unattended = await pickOverStagedDraft(true);
  const seamless: StudioToolContext = { ...unattended.ctx, confirm: undefined };

  const landed = await unattended.bus.dispatch(
    seamless,
    "studio.itinerary.suggest.applyCandidate",
    { seed: 3, segmentName: "Second Leg" },
  );

  expect(landed.ok).toBe(true);
  expect(unattended.confirm).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.applyCandidate refuses a pick whose session closed while the question was open", async () => {
  const { bus, confirm, ctx, recorder } = await pickOverStagedDraft(true);
  confirm.mockImplementationOnce(async () => {
    // The session is discarded behind the prompt, and another is opened.
    ctx.ui.getState().closeSuggest();
    ctx.ui.getState().openSuggest();

    return true;
  });

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(refused).toMatchObject({ code: "no-session", ok: false });
  expect(recorder.calls).toEqual([]);
  expect(ctx.ui.getState().suggestSession).not.toBeNull();
});

test("studio.itinerary.suggest.applyCandidate refuses a pick whose session staged another draft while the question was open", async () => {
  const { bus, confirm, ctx, recorder } = await pickOverStagedDraft(true);
  const asked = ctx.ui.getState().suggestSession?.draftId;
  confirm.mockImplementationOnce(async () => {
    // Behind the prompt the session stages another working copy: the answer is about the first.
    ctx.ui.getState().stageSuggestDraft({ activityId: "act-bike", segments: [], waypoints: [] });

    return true;
  });

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  // The second copy was never asked about, so it stands and nothing is sent.
  expect(refused).toMatchObject({ code: "conflict", ok: false });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(recorder.calls).toEqual([]);
  expect(ctx.ui.getState().suggestSession?.draftId).not.toBe(asked);
  expect(ctx.ui.getState().suggestSession?.draft?.activityId).toBe("act-bike");
});

test("studio.itinerary.suggest.applyCandidate reads its candidate again once the question is answered", async () => {
  const { bus, confirm, ctx, recorder } = await pickOverStagedDraft(true);
  confirm.mockImplementationOnce(async () => {
    // Behind the prompt the batch is replaced by one that holds no such seed.
    ctx.ui.getState().setSuggestionCandidates([], []);

    return true;
  });

  const refused = await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });

  expect(refused).toMatchObject({ code: "not-found", ok: false });
  expect(recorder.calls).toEqual([]);
  expect(ctx.ui.getState().suggestSession?.draft).not.toBeNull();
});

test("a pick that lands once its session was discarded and another opened leaves the session that stands", async () => {
  suggestDataSpies.suggestions.mockResolvedValue(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ api: makeApi(catalogFixture()).api, map });
  ctx.bus = bus;
  await primeApply(bus, ctx);
  const chain = deferred<ToolResult>();
  const held: ToolBusDispatch<StudioToolContext> = {
    dispatch: () => chain.promise,
    dispatchUnsafe: () => chain.promise,
  };
  ctx.bus = held;

  const applying = bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
    seed: 3,
    segmentName: "Second Leg",
  });
  await vi.waitFor(() => expect(ctx.ui.getState().suggestSession?.status.kind).toBe("generating"));
  // The chain is out. The reader discards the session and opens another.
  ctx.bus = bus;
  await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});
  await openSession(bus, ctx);
  const reopened = ctx.ui.getState().suggestSession;
  expect(reopened).not.toBeNull();
  vi.mocked(map.setItineraryPreview).mockClear();

  chain.resolve({ ok: true, summary: "stubbed" });
  const applied = await applying;

  // The pick landed. The session, the surface and the preview that stand are the second open's.
  expect(applied.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).toBe(reopened);
  expect(ctx.ui.getState().openContent).toBe("suggest");
  expect(map.setItineraryPreview).not.toHaveBeenCalled();
});
