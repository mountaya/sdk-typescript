import type { LayerSpecification, SourceSpecification, StyleSpecification } from "maplibre-gl";
import { describe, expect, test } from "vite-plus/test";

import { carryOwnLayers } from "./carriedLayers.js";

/** A GeoJSON source holding nothing, as a style serializes one. */
const geojson: SourceSpecification = {
  data: { features: [], type: "FeatureCollection" },
  type: "geojson",
};

/** A style holding the sources named and the layers given. */
const styleOf = (
  sources: readonly string[],
  layers: LayerSpecification[] = [],
): StyleSpecification => ({
  layers,
  sources: Object.fromEntries(sources.map((id) => [id, geojson])),
  version: 8,
});

/** A line drawn from a source. */
const line = (id: string, source: string): LayerSpecification => ({ id, source, type: "line" });

const nothingHeld = new Map<string, LayerSpecification>();
const noSourceOfTheMap = new Set<string>();

describe("carryOwnLayers", () => {
  test("writes the source a caller's layer draws from into the style that lands, and reads the layer", () => {
    const corridor = line("corridor", "corridor-src");
    const previous = styleOf(["corridor-src", "other"], [line("roads", "other"), corridor]);
    const next = styleOf(["imagery"]);

    const carried = carryOwnLayers(previous, next, {
      held: nothingHeld,
      mapSources: noSourceOfTheMap,
      own: new Set(["corridor"]),
    });

    expect(carried.layers).toEqual([corridor]);
    expect(Object.keys(carried.style.sources)).toEqual(["imagery", "corridor-src"]);
    expect(carried.style.sources["corridor-src"]).toBe(previous.sources["corridor-src"]);
    // The layers are placed again by the map once the style has loaded, never written into it.
    expect(carried.style.layers).toBe(next.layers);
  });

  test("keeps the source the style that lands names under the same id", () => {
    const previous = styleOf(["shared"], [line("corridor", "shared")]);
    const next = styleOf(["shared"]);

    const carried = carryOwnLayers(previous, next, {
      held: nothingHeld,
      mapSources: noSourceOfTheMap,
      own: new Set(["corridor"]),
    });

    expect(carried.style).toBe(next);
    expect(carried.layers).toEqual([line("corridor", "shared")]);
  });

  test("carries no source the map draws itself, which it draws again from what its content asks", () => {
    const previous = styleOf(["itinerary"], [line("companion", "itinerary")]);
    const next = styleOf([]);

    const carried = carryOwnLayers(previous, next, {
      held: nothingHeld,
      mapSources: new Set(["itinerary"]),
      own: new Set(["companion"]),
    });

    expect(carried.style).toBe(next);
    expect(carried.layers).toEqual([line("companion", "itinerary")]);
  });

  test("reads a layer an earlier switch carried and the map has not placed yet", () => {
    // Two switches in a row: the first style landed with the caller's source and is left before
    // its content was drawn again.
    const corridor = line("corridor", "corridor-src");
    const previous = styleOf(["corridor-src"]);
    const next = styleOf([]);

    const carried = carryOwnLayers(previous, next, {
      held: new Map([["corridor", corridor]]),
      mapSources: noSourceOfTheMap,
      own: new Set(["corridor"]),
    });

    expect(carried.layers).toEqual([corridor]);
    expect(Object.keys(carried.style.sources)).toEqual(["corridor-src"]);
  });

  test("carries nothing of a layer that is not the caller's, nor where no style was left", () => {
    const previous = styleOf(["corridor-src"], [line("corridor", "corridor-src")]);
    const next = styleOf([]);

    expect(
      carryOwnLayers(previous, next, {
        held: nothingHeld,
        mapSources: noSourceOfTheMap,
        own: new Set(),
      }),
    ).toEqual({ layers: [], style: next });
    expect(
      carryOwnLayers(undefined, next, {
        held: nothingHeld,
        mapSources: noSourceOfTheMap,
        own: new Set(["corridor"]),
      }),
    ).toEqual({ layers: [], style: next });
  });

  test("carries a layer that draws from no source, and no source for it", () => {
    const background: LayerSpecification = { id: "tint", type: "background" };
    const next = styleOf([]);

    const carried = carryOwnLayers(styleOf([], [background]), next, {
      held: nothingHeld,
      mapSources: noSourceOfTheMap,
      own: new Set(["tint"]),
    });

    expect(carried).toEqual({ layers: [background], style: next });
  });
});
