import type { ExpressionSpecification } from "maplibre-gl";
import { describe, expect, it } from "vite-plus/test";

import {
  ITINERARY_CASING_COLOR,
  ITINERARY_CASING_OPACITY,
  ITINERARY_CASING_WIDTH_STOPS,
  ITINERARY_DASHED_OPACITY,
  ITINERARY_LINE_DASHARRAY,
  ITINERARY_LINE_WIDTH_STOPS,
} from "../../layers/rules/itineraries.js";
import {
  itineraryCasingSpec,
  itineraryDashedLineSpec,
  itineraryLineSpec,
  zoomInterpolatedWidth,
} from "./itineraryLine.js";

/**
 * One stroke, four surfaces. What is asserted here is mostly that the builders read their
 * numbers from the published constants rather than restating them, because the failure this
 * module exists to prevent is not a crash, it is a preview that no longer looks like the
 * itinerary it is about to become.
 */

/** The paint object, typed for reading. Layer specs are unions MapLibre narrows by `type`. */
const paintOf = (layer: unknown): Record<string, unknown> =>
  (layer as { paint: Record<string, unknown> }).paint;

const layoutOf = (layer: unknown): Record<string, unknown> =>
  (layer as { layout: Record<string, unknown> }).layout;

/** Same reason: `filter` is absent from the background arm of the layer union. */
const filterOf = (layer: unknown): unknown => (layer as { filter?: unknown }).filter;

describe("zoomInterpolatedWidth", () => {
  it("expands a stop table into a linear zoom interpolation", () => {
    expect(zoomInterpolatedWidth([7, 2, 16, 5])).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      7,
      2,
      16,
      5,
    ]);
  });

  it("returns a fresh array each call", () => {
    // MapLibre's expression types are mutable and the stop tables are `as const`. A shared
    // array would let one layer's expression be edited through another's.
    const first = zoomInterpolatedWidth(ITINERARY_LINE_WIDTH_STOPS);
    const second = zoomInterpolatedWidth(ITINERARY_LINE_WIDTH_STOPS);

    expect(first).not.toBe(second);
    expect(first).toEqual(second);
  });
});

describe("itineraryLineSpec", () => {
  it("draws at the published width with round caps and joins", () => {
    const layer = itineraryLineSpec({ color: "#123456", id: "route", source: "src" });

    expect(layer.id).toBe("route");
    expect(layer.type).toBe("line");
    expect(paintOf(layer)["line-color"]).toBe("#123456");
    expect(paintOf(layer)["line-width"]).toEqual(zoomInterpolatedWidth(ITINERARY_LINE_WIDTH_STOPS));
    expect(layoutOf(layer)).toEqual({ "line-cap": "round", "line-join": "round" });
  });

  it("takes an expression for the colour, for a source carrying several itineraries", () => {
    const color = ["get", "color"] as ExpressionSpecification;
    const layer = itineraryLineSpec({ color, id: "route", source: "src" });

    expect(paintOf(layer)["line-color"]).toBe(color);
  });

  it("names filter and source-layer only when given them", () => {
    // A key present and holding `undefined` is not the same as an absent key: MapLibre
    // rejects a raster layer that carries either, and a spread copies the key regardless.
    const bare = itineraryLineSpec({ color: "#000", id: "route", source: "src" });

    expect("filter" in bare).toBe(false);
    expect("source-layer" in bare).toBe(false);

    const narrowed = itineraryLineSpec({
      color: "#000",
      filter: ["get", "chosen"] as ExpressionSpecification,
      id: "route",
      source: "src",
      sourceLayer: "lines",
    });

    expect(filterOf(narrowed)).toEqual(["get", "chosen"]);
    expect((narrowed as { "source-layer": string })["source-layer"]).toBe("lines");
  });

  it("gives each layer its own layout object", () => {
    const first = itineraryLineSpec({ color: "#000", id: "a", source: "src" });
    const second = itineraryLineSpec({ color: "#000", id: "b", source: "src" });

    expect(layoutOf(first)).not.toBe(layoutOf(second));
  });
});

describe("itineraryDashedLineSpec", () => {
  it("is the solid stroke, dashed and dimmed, at the same width and caps", () => {
    const solid = itineraryLineSpec({ color: "#123456", id: "route", source: "src" });
    const dashed = itineraryDashedLineSpec({ color: "#123456", id: "route", source: "src" });

    expect(paintOf(dashed)["line-width"]).toEqual(paintOf(solid)["line-width"]);
    expect(layoutOf(dashed)).toEqual(layoutOf(solid));
    expect(paintOf(dashed)["line-dasharray"]).toEqual([...ITINERARY_LINE_DASHARRAY]);
    expect(paintOf(dashed)["line-opacity"]).toBe(ITINERARY_DASHED_OPACITY);
  });

  it("copies the dasharray rather than sharing the constant", () => {
    const layer = itineraryDashedLineSpec({ color: "#000", id: "route", source: "src" });

    expect(paintOf(layer)["line-dasharray"]).not.toBe(ITINERARY_LINE_DASHARRAY);
  });
});

describe("itineraryCasingSpec", () => {
  it("is the white halo, wider than the stroke it sits under", () => {
    const casing = itineraryCasingSpec({ id: "itinerary-casing", source: "src" });

    expect(paintOf(casing)["line-color"]).toBe(ITINERARY_CASING_COLOR);
    expect(paintOf(casing)["line-opacity"]).toBe(ITINERARY_CASING_OPACITY);
    expect(paintOf(casing)["line-width"]).toEqual(
      zoomInterpolatedWidth(ITINERARY_CASING_WIDTH_STOPS),
    );
  });

  it("is wider than the line at every published stop", () => {
    // The halo only works if it exceeds the stroke. Asserted against the tables rather than
    // against literals, so narrowing one of them fails here instead of rendering an itinerary
    // with no visible casing at some zooms and a casing at others.
    for (let index = 1; index < ITINERARY_LINE_WIDTH_STOPS.length; index += 2) {
      expect(ITINERARY_CASING_WIDTH_STOPS[index]).toBeGreaterThan(
        ITINERARY_LINE_WIDTH_STOPS[index] as number,
      );
    }
  });

  it("takes a filter, for a preview that halos only the chosen geometry", () => {
    const casing = itineraryCasingSpec({
      filter: ["!", ["get", "dashed"]] as ExpressionSpecification,
      id: "itinerary-casing",
      source: "src",
    });

    expect(filterOf(casing)).toEqual(["!", ["get", "dashed"]]);
  });
});
