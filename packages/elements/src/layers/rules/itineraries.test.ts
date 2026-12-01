import { expect, test } from "vite-plus/test";

import {
  ITINERARY_CASING_COLOR,
  ITINERARY_CASING_LAYER_SUFFIX,
  ITINERARY_CASING_OPACITY,
  ITINERARY_CASING_WIDTH_STOPS,
  ITINERARY_ENDPOINT_ICONS,
  ITINERARY_LINE_DASHARRAY,
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_LINE_WIDTH_STOPS,
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
  isItineraryCasingLayer,
  itineraryLineLayout,
  roadAccessIconLayerId,
  roadAccessIconLayerIdOf,
  roadAccessLineLayerOf,
  roadAccessStripeLayerId,
} from "./itineraries.js";

/**
 * The itinerary tile contract.
 *
 * These constants are what makes an itinerary a caller draws look like the itineraries the platform
 * serves. Every failure they gate is visual rather than thrown: a renamed source-layer
 * reads as a generic overlay, a casing narrower than its line stops haloing anything, and a
 * casing that gets tinted disappears into the itinerary it is meant to separate from the map.
 */

test("the itinerary source-layer names are the exact names the tiles emit", () => {
  // A manifest layer's `id` is per-source-prefixed and unstable; `source_layer` is the
  // stable contract, and it is what a click handler or queryRenderedFeatures scopes on.
  expect(ITINERARY_LINE_SOURCE_LAYER).toBe("itinerary_lines");
  expect(ITINERARY_POINT_SOURCE_LAYER).toBe("itinerary_points");
});

test("the endpoint icon names are the two derived rows, and nothing else", () => {
  // One `icon-image` expression covers both the derived start/end rows and an author's own
  // waypoint pins. These names are the only thing separating them, so a recolour that
  // matched more broadly would repaint pins their segment's colour.
  expect(ITINERARY_ENDPOINT_ICONS).toEqual(["flag-start", "flag-end"]);
});

test("every casing width is exactly two pixels above the line width at the same zoom", () => {
  // Two pixels is what reads as a one-pixel border on either side. A ramp that scaled the
  // casing proportionally instead would hairline at low zoom and slab at high zoom, and
  // the stops are flat `zoom, width` pairs, so a mis-paired edit is invisible by eye.
  expect(ITINERARY_CASING_WIDTH_STOPS.length).toBe(ITINERARY_LINE_WIDTH_STOPS.length);

  for (let i = 0; i < ITINERARY_LINE_WIDTH_STOPS.length; i += 2) {
    const zoom = ITINERARY_LINE_WIDTH_STOPS[i];
    const lineWidth = ITINERARY_LINE_WIDTH_STOPS[i + 1] as number;
    const casingZoom = ITINERARY_CASING_WIDTH_STOPS[i];
    const casingWidth = ITINERARY_CASING_WIDTH_STOPS[i + 1] as number;

    expect(casingZoom).toBe(zoom);
    expect(casingWidth).toBe(lineWidth + 2);
  }
});

test("the width stops are ordered pairs a MapLibre interpolate expression can take", () => {
  // The stops are the tail of `["interpolate", ["linear"], ["zoom"], …]`, which requires
  // strictly ascending zoom inputs. MapLibre rejects an unsorted ramp by dropping the
  // layer, so an out-of-order edit costs the whole itinerary rather than one stop.
  for (const stops of [ITINERARY_LINE_WIDTH_STOPS, ITINERARY_CASING_WIDTH_STOPS]) {
    expect(stops.length % 2).toBe(0);

    const zooms = stops.filter((_value, index) => index % 2 === 0);

    expect([...zooms].sort((a, b) => a - b)).toEqual([...zooms]);
    expect(new Set(zooms).size).toBe(zooms.length);
  }
});

test("the casing is white and not quite opaque", () => {
  // Fully opaque turns a dense stack of switchbacks into a white mass, which is the one
  // place the halo stops helping and starts hiding the itinerary.
  expect(ITINERARY_CASING_COLOR).toBe("#ffffff");
  expect(ITINERARY_CASING_OPACITY).toBeGreaterThan(0);
  expect(ITINERARY_CASING_OPACITY).toBeLessThan(1);
});

test("the shared layout rounds both the caps and the joins", () => {
  // MapLibre's default butt cap notches every segment boundary and its mitre join throws a
  // spike off every switchback, which on mountain terrain is most of an itinerary.
  expect(itineraryLineLayout).toEqual({ "line-cap": "round", "line-join": "round" });
});

test("the provisional dash is a one-to-one pattern at any stroke width", () => {
  // `line-dasharray` is measured in line widths, so equal entries stay one-to-one at every
  // zoom rather than drifting as the ramp widens the stroke.
  const [on, off] = ITINERARY_LINE_DASHARRAY;

  expect(on).toBe(off);
});

test("isItineraryCasingLayer separates the casing from the line above it by id", () => {
  // The casing shares `itinerary_lines` with the line it sits under, so source_layer
  // cannot tell them apart and the id is the only thing that can.
  expect(isItineraryCasingLayer({ id: `itinerary${ITINERARY_CASING_LAYER_SUFFIX}` })).toBe(true);
  expect(isItineraryCasingLayer({ id: "itinerary" })).toBe(false);
});

test("isItineraryCasingLayer matches the suffix at the end only", () => {
  // A prefix or mid-id match would classify an itinerary line as its own casing, which holds it
  // out of the colour and dash folds: an itinerary that silently renders white and solid.
  expect(isItineraryCasingLayer({ id: `${ITINERARY_CASING_LAYER_SUFFIX}-itinerary` })).toBe(false);
  expect(isItineraryCasingLayer({ id: `a${ITINERARY_CASING_LAYER_SUFFIX}b` })).toBe(false);
});

test("the restricted stretches are drawn beside a source's first line layer that is no casing", () => {
  const casing = {
    id: `a${ITINERARY_CASING_LAYER_SUFFIX}`,
    source_layer: ITINERARY_LINE_SOURCE_LAYER,
    type: "line",
  };
  const solid = { id: "a", source_layer: ITINERARY_LINE_SOURCE_LAYER, type: "line" };
  const dashed = { id: "b", source_layer: ITINERARY_LINE_SOURCE_LAYER, type: "line" };
  const points = { id: "p", source_layer: ITINERARY_POINT_SOURCE_LAYER, type: "symbol" };

  expect(roadAccessLineLayerOf({ layers: [points, casing, solid, dashed] })).toBe(solid);
  expect(roadAccessStripeLayerId("a")).not.toBe(roadAccessIconLayerId("a"));
});

test("roadAccessIconLayerIdOf names the icon layer a map draws beside the source's line, or none", () => {
  const solid = { id: "a", source_layer: ITINERARY_LINE_SOURCE_LAYER, type: "line" };
  const points = { id: "p", source_layer: ITINERARY_POINT_SOURCE_LAYER, type: "symbol" };

  expect(roadAccessIconLayerIdOf({ layers: [points, solid] })).toBe(roadAccessIconLayerId("a"));
  // A source that draws no itinerary line draws no restricted stretch, and has no icon layer.
  expect(roadAccessIconLayerIdOf({ layers: [points] })).toBeNull();
  expect(roadAccessIconLayerIdOf({ layers: [] })).toBeNull();
  // The stretches are their own source-layer, which no layer of the specification draws.
  expect(
    roadAccessIconLayerIdOf({
      layers: [{ id: "r", source_layer: ITINERARY_RESTRICTION_SOURCE_LAYER, type: "line" }],
    }),
  ).toBeNull();
});
