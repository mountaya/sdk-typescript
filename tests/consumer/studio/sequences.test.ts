/**
 * Undo and redo, dispatched in order.
 *
 * Several families implement the same idea, and handler coverage is almost entirely per-verb,
 * so a rule that is only wrong ACROSS a sequence (a history that records the wrong thing, a
 * restore that puts back less than it took) has nowhere else it could fail. That is the shape
 * of hole this directory is for.
 *
 * What each store pairs with its geometry is the whole difficulty, and it is different in each
 * family. A segment snapshot carries the routed `liveSegment` beside the draft, because the
 * elevation the profile plots lives on the segment rather than on the geometry: a history that
 * stored geometry alone would leave the profile frozen on the pre-undo itinerary until an async
 * re-route happened to land, which is a chart that is confidently wrong rather than a chart
 * that is missing. A zone session seeds a `null` onto its history so an undo can reach the
 * state before the first gesture, and pairs each shape with the computed provenance it had: an
 * INTERACTIVE change detaches the provenance, a programmatic one leaves it alone, and an undo
 * restores it with the shape it belongs to. A waypoint session holds the view snapshots a
 * commit or a cancel restores, and a restore must not disturb them.
 *
 * So every assertion here is on the PAIRING rather than on the geometry. Geometry alone moves
 * correctly in every family even when the pairing does not: the thing that looks like the
 * subject is the thing that is never broken.
 *
 * The sequences run through the bus, because the bus is where a consumer and the agent both
 * reach them, and because the handler is a two-line composition of a store call and a
 * programmatic re-apply, which is the arrangement where an ordering mistake hides.
 */

import type { Geometry, Polygon } from "geojson";
import { expect, test } from "vite-plus/test";

import type { ItinerarySegment } from "@mountaya/client";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type WaypointDraft,
} from "@mountaya/studio";
import { fakeStudioToolContext, fakeViewer, studioToolBus } from "@mountaya/studio/testing";

/** A fresh store and a context over it, per test. Nothing here is shared between sequences. */
const arrange = () => {
  const ui = createUiStore();
  const ctx: StudioToolContext = fakeStudioToolContext({
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    ui,
    viewer: fakeViewer(),
  });

  return { bus: studioToolBus(), ctx, ui };
};

const lineAt = (longitude: number): Geometry => ({
  coordinates: [
    [longitude, 45],
    [longitude + 0.1, 45.1],
  ],
  type: "LineString",
});

const boxAt = (longitude: number): Polygon => ({
  coordinates: [
    [
      [longitude, 45],
      [longitude + 1, 45],
      [longitude + 1, 46],
      [longitude, 46],
      [longitude, 45],
    ],
  ],
  type: "Polygon",
});

/**
 * A routed segment as the elevation panel reads one, identified by its ascent.
 *
 * The ascent is the assertion target rather than the id, and deliberately: what a broken
 * pairing produces is the RIGHT segment object with the WRONG numbers on it, because the id
 * travels with the draft and the figures travel with the route.
 */
const routed = (ascent: number): ItinerarySegment =>
  ({ ascent, id: "seg-a", itinerary_id: "it-1" }) as unknown as ItinerarySegment;

const draftOf = (ui: ReturnType<typeof createUiStore>) => ui.getState().segmentEditSession?.draft;
const liveOf = (ui: ReturnType<typeof createUiStore>) =>
  ui.getState().segmentEditSession?.liveSegment?.ascent;

test("undoing a segment edit restores the routed segment that geometry resolved to, not only the geometry", async () => {
  const { bus, ctx, ui } = arrange();
  const state = () => ui.getState();

  state().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  // Each geometry is followed by the route it resolved to, which is the real order: the draft
  // changes on a gesture and the routed answer lands a round trip later.
  state().setSegmentEditLiveSegment(routed(100));
  state().pushSegmentDraft(lineAt(6));
  state().setSegmentEditLiveSegment(routed(200));
  state().pushSegmentDraft(lineAt(7));
  state().setSegmentEditLiveSegment(routed(300));

  await bus.dispatchUnsafe(ctx, "studio.itinerary.segment.editUndo", {});

  // The geometry moved back a step AND so did the elevation. A history that stored geometry
  // alone leaves 300 here (the profile of the itinerary the user just undid), and nothing
  // anywhere reports a problem, because a chart with numbers on it looks like a chart that
  // worked.
  expect(draftOf(ui)).toEqual(lineAt(6));
  expect(liveOf(ui)).toBe(200);

  await bus.dispatchUnsafe(ctx, "studio.itinerary.segment.editUndo", {});

  // All the way back to the state before the first gesture, which is reachable only because
  // the empty seed was pushed onto the history too.
  expect(draftOf(ui)).toBeNull();
  expect(liveOf(ui)).toBe(100);

  await bus.dispatchUnsafe(ctx, "studio.itinerary.segment.editRedo", {});

  expect(draftOf(ui)).toEqual(lineAt(6));
  expect(liveOf(ui)).toBe(200);
});

test("a new segment gesture after an undo discards the redo branch rather than interleaving with it", async () => {
  const { bus, ctx, ui } = arrange();
  const state = () => ui.getState();

  state().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  state().pushSegmentDraft(lineAt(6));
  state().pushSegmentDraft(lineAt(7));

  await bus.dispatchUnsafe(ctx, "studio.itinerary.segment.editUndo", {});
  state().pushSegmentDraft(lineAt(8));

  // The branch the user abandoned is gone, so a redo now is a no-op rather than a jump onto a
  // geometry that no longer follows from anything. An implementation that kept `future` would
  // replace the gesture just made with one from a history that stopped being true.
  await bus.dispatchUnsafe(ctx, "studio.itinerary.segment.editRedo", {});

  expect(draftOf(ui)).toEqual(lineAt(8));
  expect(ui.getState().segmentEditSession?.future).toEqual([]);
});

test("undoing a zone create stops at its first shape and keeps a programmatic restore out of the history", async () => {
  const { bus, ctx, ui } = arrange();
  const state = () => ui.getState();

  state().beginZoneEdit({ intent: "create", level: "warning", mode: "polygon", zoneId: "zone-1" });

  // Two interactive gestures. The session opened with no shape, and the first shape of a create
  // records no step: the state before the first gesture a reader can return to is that shape.
  state().pushZoneDraft(boxAt(6));
  state().pushZoneDraft(boxAt(7));

  await bus.dispatchUnsafe(ctx, "studio.zone.editUndo", {});
  expect(ui.getState().zoneEditSession?.draft).toEqual(boxAt(6));

  // A second and a third undo are no-ops rather than errors, so a keyboard repeat cannot walk
  // off the end of the stack, and neither leaves a create with no shape.
  await bus.dispatchUnsafe(ctx, "studio.zone.editUndo", {});
  expect(ui.getState().zoneEditSession?.draft).toEqual(boxAt(6));
  await bus.dispatchUnsafe(ctx, "studio.zone.editUndo", {});
  expect(ui.getState().zoneEditSession?.draft).toEqual(boxAt(6));

  await bus.dispatchUnsafe(ctx, "studio.zone.editRedo", {});
  expect(ui.getState().zoneEditSession?.draft).toEqual(boxAt(7));
});

test("an interactive zone reshape detaches a computed zone's provenance, an undo restores it with the geometry, and a redo detaches it again", async () => {
  const { bus, ctx, ui } = arrange();
  const state = () => ui.getState();

  const source: NonNullable<
    NonNullable<ReturnType<typeof ui.getState>["zoneEditSession"]>["source"]
  > = {
    activity: "hiking-and-trail",
    kind: "isochrones",
    location: [6.86, 45.83],
    range: 600,
    range_type: "time",
  };

  state().beginZoneEdit({
    intent: "create",
    level: "warning",
    mode: "polygon",
    seedGeometry: boxAt(6),
    source,
    zoneId: "zone-1",
  });

  // The computed zone opens carrying the query it was derived from, so a save persists the
  // source and the backend recomputes the polygon.
  expect(ui.getState().zoneEditSession?.source).toEqual(source);

  // A hand reshape detaches it: once reshaped by hand, the drawn shape is not that query's output.
  state().pushZoneDraft(boxAt(7));
  expect(ui.getState().zoneEditSession?.source).toBeNull();

  await bus.dispatchUnsafe(ctx, "studio.zone.editUndo", {});

  // The geometry is back, and it IS the query's output again, so the query is back with it. An
  // undo restoring the polygon alone would save the zone as hand-drawn, and the backend would
  // stop recomputing a zone whose shape is still the query's.
  expect(ui.getState().zoneEditSession?.draft).toEqual(boxAt(6));
  expect(ui.getState().zoneEditSession?.source).toEqual(source);

  await bus.dispatchUnsafe(ctx, "studio.zone.editRedo", {});

  // And the reshape is back as it was made: a hand-drawn shape with no query behind it.
  expect(ui.getState().zoneEditSession?.draft).toEqual(boxAt(7));
  expect(ui.getState().zoneEditSession?.source).toBeNull();
});

test("undoing a waypoint edit restores every authored attribute together and leaves the session's view snapshots alone", async () => {
  const { bus, ctx, ui } = arrange();
  const state = () => ui.getState();

  const draft = (name: string, icon: WaypointDraft["icon"]): WaypointDraft => ({
    color: "#1c7ed6",
    icon,
    lngLat: [6, 45],
    name,
    poiSeed: null,
  });

  state().beginWaypointEdit({
    initialColor: "#1c7ed6",
    initialIcon: "flag",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wpt-1",
  });

  const snapshotsAtBegin = {
    enrichment: ui.getState().waypointEditSession?.enrichmentSnapshot,
    poiGroups: ui.getState().waypointEditSession?.poiGroupSnapshot,
  };

  state().pushWaypointDraft(draft("Refuge", "hut"));
  state().pushWaypointDraft(draft("Refuge du Couvercle", "bed"));

  await bus.dispatchUnsafe(ctx, "studio.itinerary.waypoint.editUndo", {});

  // The whole draft moves as one. Name, glyph and position are authored through three
  // different surfaces and funnel into one history entry, so a restore that rebuilt the draft
  // field by field would put a renamed waypoint back under the previous icon.
  expect(ui.getState().waypointEditSession?.draft).toEqual(draft("Refuge", "hut"));

  await bus.dispatchUnsafe(ctx, "studio.itinerary.waypoint.editRedo", {});
  expect(ui.getState().waypointEditSession?.draft).toEqual(draft("Refuge du Couvercle", "bed"));

  // And the view the session captured at begin is untouched by either. Those snapshots are
  // what a commit or a cancel restores the reader's map from, so an undo that rewrote them
  // would hand back a map the user never asked for, after an edit they explicitly reverted.
  expect({
    enrichment: ui.getState().waypointEditSession?.enrichmentSnapshot,
    poiGroups: ui.getState().waypointEditSession?.poiGroupSnapshot,
  }).toEqual(snapshotsAtBegin);
});

test("an undo dispatched with no edit session open changes nothing and still answers", async () => {
  const { bus, ctx, ui } = arrange();

  const outcomes: Record<string, boolean> = {};
  for (const verb of [
    "studio.itinerary.segment.editUndo",
    "studio.itinerary.segment.editRedo",
    "studio.zone.editUndo",
    "studio.zone.editRedo",
    "studio.itinerary.waypoint.editUndo",
    "studio.itinerary.waypoint.editRedo",
  ]) {
    outcomes[verb] = (await bus.dispatchUnsafe(ctx, verb, {})).ok;
  }

  // Every one answers rather than refusing, because a keyboard shortcut is bound whether or
  // not an edit is open, and a surface that had to guard each one would miss one. What they
  // must not do is invent a session.
  expect(Object.values(outcomes).every(Boolean)).toBe(true);
  expect({
    segment: ui.getState().segmentEditSession,
    waypoint: ui.getState().waypointEditSession,
    zone: ui.getState().zoneEditSession,
  }).toEqual({ segment: null, waypoint: null, zone: null });
});
