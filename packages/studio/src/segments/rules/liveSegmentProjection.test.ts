import { expect, test } from "vite-plus/test";

import type { SegmentRoute } from "@mountaya/elements/seams";

import { makeSegment } from "../../../test/itineraryTestHelpers.js";
import { synthesizeDraftSegment } from "../stores/segmentEdit.js";
import { buildLiveSegmentForDraft } from "./liveSegmentProjection.js";

/**
 * The segment a row and a profile read while an edit is in flight: the route the engine
 * resolved, projected onto the saved segment where there is one and onto a stub of the draft
 * where there is none.
 */

/** A route the engine resolved: a three-point line of 1.2 km in a quarter of an hour. */
const routed: SegmentRoute = {
  distance: 1200,
  duration: 900,
  elevation: {
    altitudeMax: 1900,
    altitudeMin: 1200,
    ascent: 350,
    descent: 120,
    gradientMax: 18,
    gradientMin: -9,
  },
  geometry: {
    coordinates: [
      [6, 45, 1200],
      [6.01, 45.005, 1500],
      [6.02, 45.01, 1900],
    ],
    type: "LineString",
  },
};

test("with no saved segment, projects the route onto a stub carrying the draft's name, colour, mode, itinerary and id", () => {
  const live = buildLiveSegmentForDraft(
    undefined,
    "seg-new",
    "itin-1",
    "directions",
    routed,
    "Ridge",
    "#1971c2",
  );

  expect(live).toMatchObject({
    color: "#1971c2",
    distance: 1200,
    duration: 900,
    id: "seg-new",
    itinerary_id: "itin-1",
    mode: "directions",
    name: "Ridge",
  });
  expect(live.geojson).toEqual({ geometries: [routed.geometry], type: "GeometryCollection" });
});

test("with no saved segment, differs from the stub in what the route states and in nothing else", () => {
  const stub = synthesizeDraftSegment({
    draftColor: "#1971c2",
    draftName: "Ridge",
    itineraryId: "itin-1",
    mode: "linestring",
    segmentId: "seg-new",
  });

  const live = buildLiveSegmentForDraft(
    undefined,
    "seg-new",
    "itin-1",
    "linestring",
    routed,
    "Ridge",
    "#1971c2",
  );

  expect(live).toEqual({
    ...stub,
    altitude_max: 1900,
    altitude_min: 1200,
    ascent: 350,
    descent: 120,
    distance: 1200,
    duration: 900,
    geojson: { geometries: [routed.geometry], type: "GeometryCollection" },
    gradient_max: 18,
    gradient_min: -9,
  });
});

test("a draft with no name and no colour reaches the stub as an empty name and a null colour", () => {
  const live = buildLiveSegmentForDraft(
    undefined,
    "seg-new",
    "itin-1",
    "linestring",
    routed,
    null,
    null,
  );

  expect(live.name).toBe("");
  expect(live.color).toBeNull();
});

test("with a saved segment, keeps the segment's own fields and replaces the route's alone", () => {
  const saved = {
    ...makeSegment("seg-a"),
    color: "#e03131",
    description: "The long way round",
    name: "Valley floor",
    position: 3,
    revision: 7,
  };

  const live = buildLiveSegmentForDraft(
    saved,
    "seg-other",
    "itin-other",
    "directions",
    routed,
    "Ridge",
    "#1971c2",
  );

  // The draft's name, colour, mode and ids describe a stub nobody builds here: the saved
  // segment is the base, and its own answer for each of them stands.
  expect(live).toMatchObject({
    color: "#e03131",
    description: "The long way round",
    id: "seg-a",
    itinerary_id: "itin-1",
    mode: "linestring",
    name: "Valley floor",
    position: 3,
    revision: 7,
  });
  expect(live.distance).toBe(1200);
  expect(live.duration).toBe(900);
  expect(live.geojson).toEqual({ geometries: [routed.geometry], type: "GeometryCollection" });
  expect(saved.distance).toBeNull();
});
