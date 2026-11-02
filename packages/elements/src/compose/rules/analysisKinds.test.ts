import { describe, expect, test } from "vitest";

import { LayerRank } from "../../layers/rules/order.js";
import {
  type AnalysisKind,
  analysisMethods,
  analysisSlotPrefix,
  analysisSpecs,
  article,
  isAnalysisResult,
  POI_QUERY_SLOT,
} from "./analysisKinds.js";

const kinds: readonly AnalysisKind[] = [
  "directions",
  "isochrones",
  "matrix",
  "places",
  "pois",
  "suggestions",
];

describe("the analysis tables", () => {
  test("give every kind its slots, the verbs a refusal names and the rank it bands at", () => {
    expect(kinds.map(analysisSlotPrefix)).toEqual([
      "analysis:directions:",
      "analysis:isochrones:",
      "analysis:matrix:",
      "analysis:places:",
      "analysis:pois:",
      "analysis:suggestions:",
    ]);
    expect(POI_QUERY_SLOT).toBe("analysis:pois");
    expect(analysisMethods.pois).toEqual({
      add: "setPointsOfInterest",
      edit: "editPointsOfInterest",
    });
    // An isochrone is an area, drawn beneath anything routed.
    expect(analysisSpecs.isochrones.rank).toBe(LayerRank.ZONE);
    expect(analysisSpecs.directions.rank).toBe(LayerRank.ITINERARY_LINE);
    expect(kinds.map(article)).toEqual(["a", "an", "a", "a", "a", "a"]);
  });

  test("tell a result already fetched from an input by the result's own members", () => {
    expect(isAnalysisResult("directions", { routes: [] } as never)).toBe(true);
    expect(isAnalysisResult("directions", { waypoints: [] } as never)).toBe(false);
    // A matrix result may hold either grid alone.
    expect(isAnalysisResult("matrix", { distances: [[0]] } as never)).toBe(true);
    expect(isAnalysisResult("matrix", { locations: [], metrics: [] } as never)).toBe(false);
  });

  test("draw a matrix held with no input with no connector", () => {
    expect(analysisSpecs.matrix.toGeoJson({ durations: [[0]] } as never, undefined, 0)).toEqual({
      features: [],
      type: "FeatureCollection",
    });
  });
});
