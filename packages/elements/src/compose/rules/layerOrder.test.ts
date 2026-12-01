import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test, vi } from "vite-plus/test";

import { LayerRank } from "../../layers/rules/order.js";
import { beforeIdForRank, placeRanked } from "./layerOrder.js";

/**
 * mapWithDrawOrder fakes the slice of the map the resolver reads: getLayersOrder()
 * answering the layer ids in their current draw order (bottom to top). Ids are all the
 * resolver weighs, which is the reason it reads this and not the full style document.
 */
const mapWithDrawOrder = (ids: string[]): MapLibreMap =>
  ({
    getLayersOrder: () => [...ids],
  }) as unknown as MapLibreMap;

test("beforeIdForRank returns undefined when no tracked layer ranks higher (add on top)", () => {
  const map = mapWithDrawOrder(["base-road", "overlay-weather"]);
  const ranks = new Map<string, number>([["overlay-weather", LayerRank.OVERLAY]]);

  // An itinerary line outranks the only tracked layer, so it adds on top.
  expect(beforeIdForRank(map, ranks, LayerRank.ITINERARY_LINE)).toBeUndefined();
});

test("beforeIdForRank anchors before the first tracked layer of strictly higher rank", () => {
  // Draw order: a base layer, then an overlay, then an itinerary line. A new
  // STREETVIEW_COVERAGE layer outranks the overlay but is below the itinerary line, so it
  // inserts before the line: above the overlay, beneath the line.
  const map = mapWithDrawOrder(["base-road", "overlay-weather", "itinerary-line"]);
  const ranks = new Map<string, number>([
    ["overlay-weather", LayerRank.OVERLAY],
    ["itinerary-line", LayerRank.ITINERARY_LINE],
  ]);

  expect(beforeIdForRank(map, ranks, LayerRank.STREETVIEW_COVERAGE)).toBe("itinerary-line");
});

test("beforeIdForRank lands a POI layer above the itinerary line but below the itinerary point", () => {
  // Draw order: an itinerary line then an itinerary point. A POI layer outranks the line
  // but not the point, so it anchors before the point, drawing above routed segments yet
  // below the itinerary's waypoint symbols.
  const map = mapWithDrawOrder(["itinerary-line", "itinerary-point"]);
  const ranks = new Map<string, number>([
    ["itinerary-line", LayerRank.ITINERARY_LINE],
    ["itinerary-point", LayerRank.ITINERARY_POINT],
  ]);

  expect(beforeIdForRank(map, ranks, LayerRank.POI)).toBe("itinerary-point");
});

test("beforeIdForRank ignores untracked base-style layers as anchors", () => {
  // The base style declares layers this package never added; none carry a rank, so the
  // resolver never anchors against them and this package's layer adds on top of them.
  const map = mapWithDrawOrder(["base-water", "base-road", "base-labels"]);
  const ranks = new Map<string, number>();

  expect(beforeIdForRank(map, ranks, LayerRank.OVERLAY)).toBeUndefined();
});

test("beforeIdForRank treats an equal rank as not-higher and skips it", () => {
  // A same-rank tracked layer does not anchor the insert (strictly-greater only), so a
  // second overlay adds above the first rather than beneath it. Only the higher-ranked
  // itinerary line anchors the insert.
  const map = mapWithDrawOrder(["overlay-a", "itinerary-line"]);
  const ranks = new Map<string, number>([
    ["overlay-a", LayerRank.OVERLAY],
    ["itinerary-line", LayerRank.ITINERARY_LINE],
  ]);

  expect(beforeIdForRank(map, ranks, LayerRank.OVERLAY)).toBe("itinerary-line");
});

test("beforeIdForRank adds a second same-rank layer on top when nothing ranks higher", () => {
  // With only a same-rank layer present and nothing higher, the insert finds no
  // strictly-greater anchor and adds on top, so sibling overlays keep their add order (the
  // second stacks above the first) in the common no-itinerary state.
  const map = mapWithDrawOrder(["overlay-a"]);
  const ranks = new Map<string, number>([["overlay-a", LayerRank.OVERLAY]]);

  expect(beforeIdForRank(map, ranks, LayerRank.OVERLAY)).toBeUndefined();
});

test("beforeIdForRank reads the draw order without serializing the style", () => {
  // getLayersOrder answers the ids straight off the renderer's own order, where getStyle
  // builds the whole style document per call, and this resolver runs once per insertion,
  // with a terrain switch replaying every slot through it. The spy holds the cheap path: an
  // edit that reaches for the document again fails here rather than in a profiler.
  const getStyle = vi.fn();
  const map = {
    getLayersOrder: () => ["overlay-weather", "itinerary-line"],
    getStyle,
  } as unknown as MapLibreMap;
  const ranks = new Map<string, number>([
    ["overlay-weather", LayerRank.OVERLAY],
    ["itinerary-line", LayerRank.ITINERARY_LINE],
  ]);

  expect(beforeIdForRank(map, ranks, LayerRank.ZONE)).toBe("itinerary-line");
  expect(getStyle).not.toHaveBeenCalled();
});

test("a zone layer bands between the Street View coverage and itinerary line ranks", () => {
  // Draw order: a Street View coverage layer, then an itinerary line. A zone layer outranks
  // the coverage but is below the line, so it inserts before the line: above coverage,
  // beneath routed segments.
  const map = mapWithDrawOrder(["streetview-coverage", "itinerary-line"]);
  const ranks = new Map<string, number>([
    ["streetview-coverage", LayerRank.STREETVIEW_COVERAGE],
    ["itinerary-line", LayerRank.ITINERARY_LINE],
  ]);

  expect(beforeIdForRank(map, ranks, LayerRank.ZONE)).toBe("itinerary-line");
});

/**
 * placeIn plays one placement onto a draw order as a renderer takes it: the layer leaves its
 * place, if it has one, and goes beneath the anchor answered, or on top.
 */
const placeIn = (
  order: string[],
  ranks: Map<string, number>,
  id: string,
  rank: number,
): string[] => {
  const placement = placeRanked(order, ranks, id, rank);
  if (placement === null) {
    return order;
  }

  const rest = order.filter((other) => other !== id);
  const at = placement.beforeId === undefined ? -1 : rest.indexOf(placement.beforeId);
  ranks.set(id, rank);

  return at === -1 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)];
};

test("placeRanked stacks bands by rank whatever order the layers are placed in", () => {
  const ranks = new Map<string, number>();
  let order = ["base-road"];
  order = placeIn(order, ranks, "overlay-weather", LayerRank.OVERLAY);
  order = placeIn(order, ranks, "itinerary-line", LayerRank.ITINERARY_LINE);
  order = placeIn(order, ranks, "coverage", LayerRank.STREETVIEW_COVERAGE);

  // The base map's own layer, which carries no rank, stays beneath every band.
  expect(order).toEqual(["base-road", "overlay-weather", "coverage", "itinerary-line"]);
});

test("placeRanked keeps the place of a layer placed again at the rank it holds", () => {
  const ranks = new Map<string, number>();
  let order: string[] = [];
  order = placeIn(order, ranks, "a", LayerRank.POI);
  order = placeIn(order, ranks, "b", LayerRank.POI);

  expect(placeRanked(order, ranks, "a", LayerRank.POI)).toBeNull();
  expect(placeIn(order, ranks, "a", LayerRank.POI)).toEqual(["a", "b"]);
});

test("placeRanked moves a layer placed again at another rank to the top of its new band", () => {
  const ranks = new Map<string, number>();
  let order: string[] = [];
  order = placeIn(order, ranks, "a", LayerRank.POI);
  order = placeIn(order, ranks, "b", LayerRank.POI);
  order = placeIn(order, ranks, "c", LayerRank.ITINERARY_POINT);

  // Its own entry is left out of the walk: still holding POI, it would anchor beneath itself.
  order = placeIn(order, ranks, "a", LayerRank.ITINERARY_POINT);
  expect(order).toEqual(["b", "c", "a"]);

  order = placeIn(order, ranks, "a", LayerRank.POI);
  expect(order).toEqual(["b", "a", "c"]);
});

test("placeRanked places a layer the style does not hold whatever rank the registry kept", () => {
  // A rank left in the registry for a layer the style no longer draws is no place to keep.
  const ranks = new Map<string, number>([["a", LayerRank.POI]]);

  expect(placeRanked(["b"], ranks, "a", LayerRank.POI)).toEqual({ beforeId: undefined });
});
