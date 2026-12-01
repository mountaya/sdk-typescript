import type { AddLayerObject } from "maplibre-gl";
import { describe, expect, test } from "vite-plus/test";

import type { BoundingBox } from "../../geo/rules/types.js";
import { LayerRank } from "../../layers/rules/order.js";
import { poiCategoryStyles } from "../../layers/rules/pois.js";
import type { SearchHighlight } from "../../search/rules/types.js";
import { poiIconImageId } from "./markerSprite.js";
import {
  SEARCH_HIGHLIGHT_ROLES,
  SEARCH_HIGHLIGHT_SOURCE,
  searchHighlightLayers,
  searchHighlightStyle,
} from "./searchHighlight.js";

const ACCENT = "#e8590c";

/** drawn answers what a map draws for a result, in the accent, under a set that holds a point. */
const drawn = (highlight: SearchHighlight, hasPointGlyph = true) =>
  searchHighlightLayers(highlight, { accent: ACCENT, hasPointGlyph });

/** geometriesOf reads the geometries of the collection a drawing holds, in order. */
const geometriesOf = (highlight: SearchHighlight) =>
  drawn(highlight).data.features.map(({ geometry }) => geometry);

/** roleOf reads the role a layer's id names after the source's. */
const roleOf = (layer: AddLayerObject, sourceId: string) => layer.id.slice(sourceId.length + 1);

const line: [number, number][] = [
  [6.8, 45.8],
  [6.85, 45.82],
  [6.9, 45.85],
];

describe("a place", () => {
  test("is the point-of-interest pin carrying a point, in the accent, at the chrome band", () => {
    const { data, layers, rank, sourceId, sprite } = drawn({ kind: "place", point: [6.86, 45.83] });

    expect(rank).toBe(LayerRank.CHROME);
    expect(sourceId).toBe(SEARCH_HIGHLIGHT_SOURCE);
    expect(data.features.map(({ geometry }) => geometry)).toEqual([
      { coordinates: [6.86, 45.83], type: "Point" },
    ]);
    expect(layers).toEqual([
      {
        id: `${SEARCH_HIGHLIGHT_SOURCE}-place`,
        layout: {
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-image": poiIconImageId("point", ACCENT),
          "icon-size": searchHighlightStyle.pin.iconSize,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "symbol",
      },
    ]);
    expect(sprite).toEqual({ color: ACCENT, glyph: "point" });
  });

  test("carries the map pin under a set that holds no point", () => {
    const { layers, sprite } = drawn({ kind: "place", point: [6.86, 45.83] }, false);

    expect(sprite).toEqual({ color: ACCENT, glyph: "map-pin" });
    expect(layers[0]).toMatchObject({ layout: { "icon-image": "poi-icon-map-pin-e8590c" } });
  });
});

test("a point of interest is its category's own pin, in its category's colour", () => {
  const { color, icon } = poiCategoryStyles.PEAK;
  const { data, layers, sprite } = drawn({
    category: "PEAK",
    kind: "poi",
    point: [6.86, 45.83],
  });

  // Never the accent: the pin is the one the tiles draw the category with.
  expect(sprite).toEqual({ color, glyph: icon });
  expect(layers.map(({ id }) => id)).toEqual([`${SEARCH_HIGHLIGHT_SOURCE}-poi`]);
  expect(layers[0]).toMatchObject({ layout: { "icon-image": poiIconImageId(icon, color) } });
  expect(data.features[0]?.properties).toEqual({ category: "PEAK" });
});

test("a point of interest of no category the table styles is pinned as a place is", () => {
  // No category at all, which the type states; and, as a response decodes them, which the type
  // cannot state, one the Data API names and the table does not, and a name every object inherits.
  const decoded = (value: object): SearchHighlight => value as SearchHighlight;
  const place = drawn({ kind: "place", point: [6.86, 45.83] });

  for (const highlight of [
    { kind: "poi", point: [6.86, 45.83] } satisfies SearchHighlight,
    { category: undefined, kind: "poi", point: [6.86, 45.83] } satisfies SearchHighlight,
    decoded({ category: "GLACIER", kind: "poi", point: [6.86, 45.83] }),
    decoded({ category: "constructor", kind: "poi", point: [6.86, 45.83] }),
  ]) {
    expect(drawn(highlight)).toEqual(place);
  }
});

describe("a way", () => {
  test("with a line is the line, haloed and cased, with a dot at each of its ends", () => {
    const { layers, sprite } = drawn({ anchor: [6.85, 45.82], coordinates: line, kind: "way" });

    expect(layers.map((layer) => roleOf(layer, SEARCH_HIGHLIGHT_SOURCE))).toEqual([
      "halo",
      "casing",
      "line",
      "endpoints",
    ]);
    expect(sprite).toBeNull();
    expect(geometriesOf({ anchor: [6.85, 45.82], coordinates: line, kind: "way" })).toEqual([
      { coordinates: line, type: "LineString" },
      { coordinates: [6.8, 45.8], type: "Point" },
      { coordinates: [6.9, 45.85], type: "Point" },
    ]);
  });

  test("reads its ends' dots off the collection's points alone, never off a bend of the line", () => {
    const { layers } = drawn({ anchor: [6.85, 45.82], coordinates: line, kind: "way" });
    const dots = layers.find(({ type }) => type === "circle");

    expect(dots).toMatchObject({ filter: ["==", ["geometry-type"], "Point"] });
  });

  test("with no line of two positions is its extent, washed and outlined dashed", () => {
    for (const coordinates of [undefined, [[6.5, 45.5]]]) {
      const { layers } = drawn({
        anchor: [6.5, 45.5],
        bounds: [6, 45, 7, 46],
        coordinates,
        kind: "way",
      });

      expect(layers.map((layer) => roleOf(layer, SEARCH_HIGHLIGHT_SOURCE))).toEqual([
        "bounds-fill",
        "bounds",
      ]);
    }

    expect(geometriesOf({ anchor: [6.5, 45.5], bounds: [6, 45, 7, 46], kind: "way" })).toEqual([
      {
        coordinates: [
          [
            [6, 45],
            [7, 45],
            [7, 46],
            [6, 46],
            [6, 45],
          ],
        ],
        type: "Polygon",
      },
    ]);
  });

  test("with an extent across the antimeridian traces it a turn further east", () => {
    // Fiji's side of the line: one degree wide, from 179.5 east to 179.5 west.
    expect(
      geometriesOf({ anchor: [179.9, -16.5], bounds: [179.5, -17, -179.5, -16], kind: "way" }),
    ).toEqual([
      {
        coordinates: [
          [
            [179.5, -17],
            [180.5, -17],
            [180.5, -16],
            [179.5, -16],
            [179.5, -17],
          ],
        ],
        type: "Polygon",
      },
    ]);
  });

  test.each<{ bounds: BoundingBox; name: string }>([
    { bounds: [6, 45, 6, 46], name: "no width" },
    { bounds: [6, 45, 7, 45], name: "no height" },
    { bounds: [6, 46, 7, 45], name: "its south edge north of its north edge" },
    { bounds: [Number.NaN, 45, 7, 46], name: "an edge that is no number" },
    { bounds: [6, 45, Number.POSITIVE_INFINITY, 46], name: "an edge at an infinity" },
    { bounds: [180, 45, -180, 46], name: "its two meridians one, written 180 and -180" },
    { bounds: [200, 45, -170, 46], name: "its east edge more than a turn west of its west edge" },
  ])("with an extent of $name is a pin at its anchor", ({ bounds }) => {
    const { layers, sprite } = drawn({ anchor: [6.5, 45.5], bounds, kind: "way" });

    expect(layers.map(({ id }) => id)).toEqual([`${SEARCH_HIGHLIGHT_SOURCE}-place`]);
    expect(sprite).toEqual({ color: ACCENT, glyph: "point" });
    expect(geometriesOf({ anchor: [6.5, 45.5], bounds, kind: "way" })).toEqual([
      { coordinates: [6.5, 45.5], type: "Point" },
    ]);
  });
});

test("every layer reads the one source, under an id its role names", () => {
  const highlights: SearchHighlight[] = [
    { kind: "place", point: [6.86, 45.83] },
    { category: "HUT", kind: "poi", point: [6.86, 45.83] },
    { anchor: [6.85, 45.82], coordinates: line, kind: "way" },
    { anchor: [6.5, 45.5], bounds: [6, 45, 7, 46], kind: "way" },
  ];

  for (const highlight of highlights) {
    const { layers } = searchHighlightLayers(highlight, {
      accent: ACCENT,
      hasPointGlyph: true,
      sourceId: "search-highlight",
    });

    for (const layer of layers) {
      expect("source" in layer ? layer.source : undefined).toBe("search-highlight");
      expect(SEARCH_HIGHLIGHT_ROLES).toContain(roleOf(layer, "search-highlight"));
    }
  }
});
