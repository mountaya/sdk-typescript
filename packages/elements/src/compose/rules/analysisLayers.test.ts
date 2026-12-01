import { expect, test } from "vite-plus/test";

import { analysisProps } from "../../layers/rules/geoJson.js";
import {
  ITINERARY_CASING_LAYER_SUFFIX,
  ITINERARY_LINE_WIDTH_STOPS,
  isItineraryCasingLayer,
} from "../../layers/rules/itineraries.js";
import { defaultMapPaint, resolveMapPaint } from "../../style/rules/paint.js";
import {
  directionsLayers,
  isochroneLayers,
  matrixLayers,
  pointLayers,
  suggestionLayers,
} from "./analysisLayers.js";

/**
 * The layers each analysis result is drawn with.
 *
 * Two properties hold the whole module up, and both fail silently when broken. Paint reads
 * from a feature property the converter stamped rather than a value baked into the
 * specification, which is what lets `edit` swap the data on a live source and have the
 * drawing follow. And every layer id is derived from the source id, which is what lets
 * `remove` find them again; a collision between two analyses would have one silently
 * repaint the other.
 */

/** Every layer built for one source, across every result kind. */
const allLayers = (sourceId: string) => [
  ...isochroneLayers(sourceId),
  ...directionsLayers(sourceId),
  ...suggestionLayers(sourceId),
  ...pointLayers(sourceId),
  ...matrixLayers(sourceId),
];

const paintOf = (layer: unknown): Record<string, unknown> =>
  (layer as { paint?: Record<string, unknown> }).paint ?? {};

test("every layer id is prefixed with the source id it draws from", () => {
  // `remove` finds a drawn analysis by rebuilding these ids from the handle. An id that
  // did not carry the source would either miss on removal (leaving the result painted
  // forever) or collide with another analysis's layer of the same kind.
  const layers = allLayers("analysis:one");

  for (const layer of layers) {
    expect((layer as { id: string }).id.startsWith("analysis:one")).toBe(true);
  }
});

test("every layer binds to the source it was built for", () => {
  const layers = allLayers("analysis:one");

  for (const layer of layers) {
    expect((layer as { source: string }).source).toBe("analysis:one");
  }
});

test("two sources produce disjoint layer ids", () => {
  // Two analyses drawn at once is the normal case: an isochrone under a directions
  // result. Overlapping ids would make MapLibre reject the second add, or worse, have
  // removing the first take the second's layers with it.
  const first = allLayers("analysis:one").map((layer) => (layer as { id: string }).id);
  const second = allLayers("analysis:two").map((layer) => (layer as { id: string }).id);

  expect(first.filter((id) => second.includes(id))).toEqual([]);
});

test("isochrone bands are filled and outlined, so nested bands stay distinguishable", () => {
  // A fill alone leaves adjacent bands nearly identical where they nest: two translucent
  // fills of neighbouring ramp stops composite to almost the same colour.
  const [fill, outline] = isochroneLayers("iso");

  expect((fill as { type: string }).type).toBe("fill");
  expect((outline as { type: string }).type).toBe("line");
  expect(paintOf(fill)["fill-color"]).toEqual(["get", analysisProps.COLOR]);
});

test("a drawn itinerary uses the same zoom-to-width ramp the platform strokes itineraries with", () => {
  // A computed itinerary rendered at a different width from a saved one reads as two kinds of
  // itinerary rather than one itinerary in two states.
  const [, line] = directionsLayers("dir");

  expect(paintOf(line)["line-width"]).toEqual([
    "interpolate",
    ["linear"],
    ["zoom"],
    ...ITINERARY_LINE_WIDTH_STOPS,
  ]);
});

test("a directions result is the itinerary's own cased line: the halo first, the stroke over it", () => {
  // The casing is what keeps an itinerary legible over a hillshade, and a directions result is
  // one of the four places an itinerary is drawn in.
  const [casing, line] = directionsLayers("dir");

  expect((casing as { id: string }).id).toBe(`dir${ITINERARY_CASING_LAYER_SUFFIX}`);
  expect((line as { id: string }).id).toBe("dir-line");
  expect(paintOf(casing)["line-color"]).toBe(defaultMapPaint.itinerary.casingColor);
  expect(isItineraryCasingLayer(casing as { id: string })).toBe(true);
});

test("the directions and suggestion layers are drawn with the paint they are handed", () => {
  // A map resolves its consumer's paint once and hands it to every layer it stands up. A
  // builder that read the shipped paint instead would leave a Data API result at the shipped
  // widths beside a preview drawn at the consumer's.
  const paint = resolveMapPaint({
    itinerary: { casingColor: "#000000", dashArray: [1, 3], lineWidthStops: [0, 6, 22, 12] },
  });
  const stops = ["interpolate", ["linear"], ["zoom"], 0, 6, 22, 12];

  const [casing, line] = directionsLayers("dir", paint);
  const [alternative, chosen] = suggestionLayers("sug", paint);

  expect(paintOf(casing)["line-color"]).toBe("#000000");
  expect(paintOf(line)["line-width"]).toEqual(stops);
  expect(paintOf(chosen)["line-width"]).toEqual(stops);
  expect(paintOf(alternative)["line-width"]).toEqual(stops);
  expect(paintOf(alternative)["line-dasharray"]).toEqual([1, 3]);
});

test("suggestions split into two filtered layers, because a dash cannot be data-driven", () => {
  // `line-dasharray` is one of the few paint properties MapLibre will not accept a data
  // expression for. One layer would have to pick a single dash for every candidate, which
  // is exactly the distinction between the chosen itinerary and its alternatives.
  const [alternative, chosen] = suggestionLayers("sug");

  expect((alternative as { filter: unknown }).filter).toEqual(["!", ["get", "chosen"]]);
  expect((chosen as { filter: unknown }).filter).toEqual(["get", "chosen"]);
  expect(paintOf(alternative)["line-dasharray"]).toBeDefined();
  expect(paintOf(chosen)["line-dasharray"]).toBeUndefined();
});

test("both suggestion layers read their colour from the stamped property", () => {
  for (const layer of suggestionLayers("sug")) {
    expect(paintOf(layer)["line-color"]).toEqual(["get", analysisProps.COLOR]);
  }
});

test("matrix connectors and locations are filtered apart by the stamped kind", () => {
  // Both live in one feature collection. A circle layer over a LineString renders nothing
  // rather than erroring, so without the filter the locations layer would simply be blank
  // and nothing would say why.
  const [connector, location] = matrixLayers("mtx");

  expect((connector as { filter: unknown }).filter).toEqual([
    "==",
    ["get", analysisProps.KIND],
    "matrix-connector",
  ]);
  expect((location as { filter: unknown }).filter).toEqual([
    "==",
    ["get", analysisProps.KIND],
    "matrix-location",
  ]);
  expect((connector as { type: string }).type).toBe("line");
  expect((location as { type: string }).type).toBe("circle");
});

test("point results are circles coloured from the stamped property", () => {
  const [point] = pointLayers("poi");

  expect((point as { type: string }).type).toBe("circle");
  expect(paintOf(point)["circle-color"]).toEqual(["get", analysisProps.COLOR]);
});

test("a layer builder returns a fresh array each call", () => {
  // The specifications are handed to MapLibre, which keeps what it is given. A shared
  // array would let one drawn analysis mutate another's layer objects.
  const first = isochroneLayers("iso");
  const second = isochroneLayers("iso");

  expect(first).not.toBe(second);
  expect(first[0]).not.toBe(second[0]);
});
