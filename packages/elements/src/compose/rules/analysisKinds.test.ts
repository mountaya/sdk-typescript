import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError, MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import { LayerRank } from "../../layers/rules/order.js";
import {
  type AnalysisKind,
  analysisEditOf,
  analysisMethods,
  analysisSlotPrefix,
  analysisSlotsOfKind,
  analysisSpecs,
  article,
  type HeldAnalysis,
  heldAnalysisOf,
  isAnalysisResult,
  POI_QUERY_SLOT,
} from "./analysisKinds.js";
import type { IsochronesInput, IsochronesResult } from "./types.js";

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

describe("an edit of a held analysis", () => {
  const input = {
    activity: "HIKING_AND_TRAIL",
    locations: [[6.86, 45.83]],
    range: [900],
    rangeType: "TIME",
  } as unknown as IsochronesInput;
  const held: HeldAnalysis<"isochrones"> = {
    input,
    kind: "isochrones",
    options: { fit: true },
    result: { isochrones: [] } as unknown as IsochronesResult,
  };
  const analyses = new Map<string, HeldAnalysis>([["iso", held]]);

  test("reads the analysis of its kind, and refuses an id holding none or another kind", () => {
    expect(heldAnalysisOf(analyses, "isochrones", "iso")).toBe(held);
    expect(() => heldAnalysisOf(analyses, "isochrones", "gone")).toThrow(
      MountayaElementsNotFoundError,
    );
    expect(() => heldAnalysisOf(analyses, "directions", "iso")).toThrow(/an isochrones one/);
  });

  test("merges the members a patch states onto the input and asks again", () => {
    const edit = analysisEditOf(held, "iso", { range: [1800], rangeType: undefined }, {});

    expect(edit.input).toEqual({ ...input, range: [1800] });
    expect(edit.options).toEqual({ fit: true });
  });

  test("restyles under the merged options where the patch states no member", () => {
    const edit = analysisEditOf(held, "iso", { range: undefined }, { fit: false });

    expect(edit).toEqual({ input: undefined, options: { fit: false }, restyle: { fit: false } });
  });

  test("refuses a patch for an analysis drawn from a result, and restyles it all the same", () => {
    const fromResult: HeldAnalysis<"isochrones"> = { ...held, input: undefined };

    expect(() => analysisEditOf(fromResult, "iso", { range: [1800] }, {})).toThrow(
      MountayaElementsError,
    );
    expect(analysisEditOf(fromResult, "iso", {}, {}).input).toBeUndefined();
  });
});

test("a clear of one kind takes every slot of it, held or still asked for, and no other", () => {
  const analyses = new Map<string, HeldAnalysis>([
    ["analysis:isochrones:0", { kind: "isochrones" } as HeldAnalysis],
    ["analysis:directions:1", { kind: "directions" } as HeldAnalysis],
  ]);

  expect(
    analysisSlotsOfKind(
      "isochrones",
      [...analyses.keys(), "analysis:isochrones:2", "analysis:isochrones:0"],
      analyses,
    ),
  ).toEqual(["analysis:isochrones:0", "analysis:isochrones:2"]);
});
