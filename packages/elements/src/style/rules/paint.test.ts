import { expect, test } from "vite-plus/test";

import {
  ITINERARY_CASING_COLOR,
  ITINERARY_CASING_WIDTH_STOPS,
  ITINERARY_LINE_WIDTH_STOPS,
} from "../../layers/rules/itineraries.js";
import { LayerRank, tileSourceLayerRanks } from "../../layers/rules/order.js";
import { defaultMapPaint, resolveMapPaint } from "./paint.js";

/**
 * The seam's whole promise, which is a negative one: a patch changes what it names and nothing
 * else.
 *
 * A consumer's alternative is replacing the style or re-assembling every layer specification, and
 * both of those are how a brand ends up with a casing colour they chose and width stops they did
 * not. So the assertions below are mostly about what does NOT move.
 */

test("no patch at all returns the shipped palette, by identity", () => {
  // Identity rather than equality, because a resolver that cloned on every call would hand a
  // fresh object to each of the four places an itinerary is drawn, and the layer builders compare
  // nothing, but a React surface holding one in a dependency array would rebuild its map.
  expect(resolveMapPaint()).toBe(defaultMapPaint);
  expect(resolveMapPaint(undefined)).toBe(defaultMapPaint);
});

test("the shipped palette is the published constants, not a second copy of them", () => {
  // The defaults are ASSEMBLED from the constants, so there is one place the white is written.
  // A literal here would be a second, and the two would part company on the first rebrand.
  expect(defaultMapPaint.itinerary.casingColor).toBe(ITINERARY_CASING_COLOR);
  expect(defaultMapPaint.itinerary.lineWidthStops).toBe(ITINERARY_LINE_WIDTH_STOPS);
  expect(defaultMapPaint.layerRanks).toBe(tileSourceLayerRanks);
});

test("a patch naming one colour leaves every other constant at its default", () => {
  const resolved = resolveMapPaint({ itinerary: { casingColor: "#f8f9fa" } });

  expect(resolved.itinerary.casingColor).toBe("#f8f9fa");

  // Every sibling, by name. A `toEqual` against the whole default would pass for a resolver that
  // returned the default untouched, which is the other way this can be wrong.
  expect(resolved.itinerary.casingOpacity).toBe(defaultMapPaint.itinerary.casingOpacity);
  expect(resolved.itinerary.casingWidthStops).toEqual(ITINERARY_CASING_WIDTH_STOPS);
  expect(resolved.itinerary.dashArray).toEqual(defaultMapPaint.itinerary.dashArray);
  expect(resolved.itinerary.dashedOpacity).toBe(defaultMapPaint.itinerary.dashedOpacity);
  expect(resolved.itinerary.lineWidthStops).toEqual(ITINERARY_LINE_WIDTH_STOPS);
  expect(resolved.layerRanks).toEqual(tileSourceLayerRanks);

  // And the default itself is untouched. `mergeSection` copies, but a resolver that mutated would
  // leave the next map in the process wearing the last consumer's brand.
  expect(defaultMapPaint.itinerary.casingColor).toBe(ITINERARY_CASING_COLOR);
});

test("a width table replaces rather than merging position by position", () => {
  // The rule `mergeSection` states for every list, and the one case where getting it wrong is
  // invisible rather than merely wrong: a positional merge of `[7, 3]` over the six-entry default
  // would render a line that grew correctly to zoom 7 and used the shipped widths above it.
  const resolved = resolveMapPaint({ itinerary: { lineWidthStops: [7, 3] } });

  expect(resolved.itinerary.lineWidthStops).toEqual([7, 3]);
});

test("a patch may band a source-layer this package has never heard of", () => {
  // The case the seam exists for. A consumer's own tiles carry source-layer names with no default
  // at all, and with no entry of their own they fall to OVERLAY, under the itinerary line,
  // whatever the product needs.
  const resolved = resolveMapPaint({ layerRanks: { acme_avalanche: LayerRank.ZONE } });

  expect(resolved.layerRanks.acme_avalanche).toBe(LayerRank.ZONE);
  // And the twelve it does know are still there, which is what a merge buys over a replacement.
  expect(Object.keys(resolved.layerRanks).length).toBe(
    Object.keys(tileSourceLayerRanks).length + 1,
  );
});

test("a patch may re-band a source-layer it does know", () => {
  const resolved = resolveMapPaint({ layerRanks: { poi_food: LayerRank.HILLSHADE } });

  expect(resolved.layerRanks.poi_food).toBe(LayerRank.HILLSHADE);
  expect(resolved.layerRanks.poi_tourism).toBe(tileSourceLayerRanks.poi_tourism);
});
