/**
 * What a map draws for the result a reader picked from a search: one source and its layers, at the
 * chrome band above every content band, in the accent the map is drawn under.
 *
 * Stated as data rather than drawn here, so a map and the editor's client draw the same layers, and
 * a second language reads the same rules: a place is the point-of-interest pin carrying a point, a
 * point of interest its category's own pin, or a place's pin where it names no category the table
 * styles, and a way its line with its two ends, else its extent dashed, else a pin at its anchor.
 */

import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import type { AddLayerObject } from "maplibre-gl";

import type { BoundingBox } from "../../geo/rules/types.js";
import { LayerRank } from "../../layers/rules/order.js";
import { type PoiCategoryStyle, poiCategoryStyles } from "../../layers/rules/pois.js";
import type { SearchHighlight } from "../../search/rules/types.js";
import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { poiIconImageId } from "./markerSprite.js";

/** The source a map draws the picked result from, and the stem of its layers' ids. */
export const SEARCH_HIGHLIGHT_SOURCE = "mountaya-search-highlight";

/**
 * Every role a layer of the highlight is drawn in, each layer's id its source's followed by its
 * role, so a surface that takes the highlight down takes down whichever layers the one before drew.
 */
export const SEARCH_HIGHLIGHT_ROLES = [
  "halo",
  "casing",
  "line",
  "endpoints",
  "bounds-fill",
  "bounds",
  "poi",
  "place",
] as const;

/**
 * The paint the highlight is drawn with, every width in pixels.
 *
 * A way's line is a stack read from the bottom up: a soft halo in the accent that lifts it off
 * whatever it runs over, a white casing that parts it from the tiles' own lines, and the line in the
 * accent, with a dot at each end so a reader sees where the answer starts and stops along a road
 * that carries on past it. An extent is a faint wash of the accent outlined dashed and thinner than
 * the line, so it reads as an approximate extent rather than the way itself. A pin is the marker
 * sprite at the size the tiles draw a point of interest at, so the two overlap where both are
 * drawn; a place's pin carries a point, the generic answer to "where", and the map pin under a set
 * that holds no point.
 */
export const searchHighlightStyle = {
  casing: { color: "#ffffff", width: 8 },
  ends: { radius: 5, strokeWidth: 2 },
  extent: { dash: [2, 2], fillOpacity: 0.08, width: 2 },
  halo: { blur: 6, opacity: 0.25, width: 16 },
  line: { width: 5 },
  pin: { iconSize: 0.7 },
  placeFallbackGlyph: "map-pin",
  placeGlyph: "point",
} as const;

/** SearchHighlightPaint is what the highlight is drawn under. */
export interface SearchHighlightPaint {
  /** The accent the map is drawn under, `#rrggbb`. */
  readonly accent: string;
  /** Whether the map's glyph set draws the point a place's pin carries. */
  readonly hasPointGlyph: boolean;
  /**
   * The source the highlight is drawn from, and the stem of its layers' ids.
   *
   * @default {@link SEARCH_HIGHLIGHT_SOURCE}
   */
  readonly sourceId?: string | undefined;
}

/**
 * SearchHighlightLayers is what the highlight draws: one source's collection, its layers in the
 * order they stack, the band they draw at, and the marker sprite a pin names, a glyph in a colour,
 * or null where nothing is pinned.
 */
export interface SearchHighlightLayers {
  readonly data: FeatureCollection;
  readonly layers: AddLayerObject[];
  readonly rank: LayerRank;
  readonly sourceId: string;
  readonly sprite: { readonly color: string; readonly glyph: string } | null;
}

/**
 * categoryStyleOf reads the style table's entry for a point of interest's category, or answers
 * undefined where the result names none the table holds: no category at all, or one the Data API
 * names and the table does not, which a response decodes all the same.
 */
const categoryStyleOf = (category: string | undefined): PoiCategoryStyle | undefined => {
  // The table seen as one a key it lacks may be asked of, and read by its own keys alone: a name
  // every object inherits (`constructor`, `toString`) is no category either.
  const styles: Readonly<Partial<Record<string, PoiCategoryStyle>>> = poiCategoryStyles;

  return category !== undefined && Object.hasOwn(styles, category) ? styles[category] : undefined;
};

/** featureOf wraps a geometry as a feature, with the properties it carries. */
const featureOf = (geometry: Geometry, properties: Record<string, string> = {}): Feature => ({
  geometry,
  properties,
  type: "Feature",
});

/**
 * tracedExtent reads a way's extent as the rectangle the highlight traces, or null where it traces
 * none and the way is pinned at its anchor.
 *
 * A box whose west edge lies east of its east edge crosses the antimeridian, as GeoJSON writes one,
 * and is traced with its east edge a turn further east, past 180, so the ring runs the short way
 * over the line. A box with an edge at no finite coordinate, a south edge not south of its north
 * edge, or an east edge as traced not east of its west edge is none: the last holds two meridians
 * that are one however they are written (6 and 6, 180 and -180), an outline nobody sees, and an
 * east edge a turn does not carry past the west edge, which describes no box.
 */
const tracedExtent = (bounds: BoundingBox | undefined): BoundingBox | null => {
  if (bounds === undefined || !bounds.every(Number.isFinite)) {
    return null;
  }

  const [west, south, east, north] = bounds;
  const tracedEast = west > east ? east + DEGREES_PER_TURN : east;

  return south >= north || tracedEast <= west ? null : [west, south, tracedEast, north];
};

/**
 * searchHighlightLayers answers what a map draws for a picked result, at the chrome band.
 *
 * A place is the point-of-interest pin carrying a point, or the map pin where the set holds no
 * point, in the accent; a point of interest is its category's own pin in its category's colour,
 * its feature carrying its category, and is pinned as a place is where it names no category the
 * table styles. A way with a line of two positions or more is that line, haloed and cased, with
 * a dot at each end; else its extent as {@link tracedExtent} reads it, washed and outlined
 * dashed; else the place's pin at its anchor. Every layer reads the one source, the ends' dots
 * its points alone.
 *
 * @param highlight The picked result.
 * @param paint The accent, whether the set draws a point, and the source's id.
 * @returns The source's collection, its layers, their band and the sprite a pin names.
 */
export const searchHighlightLayers = (
  highlight: SearchHighlight,
  paint: SearchHighlightPaint,
): SearchHighlightLayers => {
  const sourceId = paint.sourceId ?? SEARCH_HIGHLIGHT_SOURCE;
  const style = searchHighlightStyle;
  const drawn = (
    features: Feature[],
    layers: AddLayerObject[],
    sprite: SearchHighlightLayers["sprite"] = null,
  ): SearchHighlightLayers => ({
    data: { features, type: "FeatureCollection" },
    layers,
    rank: LayerRank.CHROME,
    sourceId,
    sprite,
  });

  const pin = (
    role: "place" | "poi",
    point: [number, number],
    sprite: { readonly color: string; readonly glyph: string },
    properties: Record<string, string>,
  ): SearchHighlightLayers =>
    drawn(
      [featureOf({ coordinates: [...point], type: "Point" }, properties)],
      [
        {
          id: `${sourceId}-${role}`,
          layout: {
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "icon-image": poiIconImageId(sprite.glyph, sprite.color),
            "icon-size": style.pin.iconSize,
          },
          source: sourceId,
          type: "symbol",
        },
      ],
      sprite,
    );

  const placePin = (point: [number, number]): SearchHighlightLayers =>
    pin(
      "place",
      point,
      {
        color: paint.accent,
        glyph: paint.hasPointGlyph ? style.placeGlyph : style.placeFallbackGlyph,
      },
      {},
    );

  if (highlight.kind === "place") {
    return placePin(highlight.point);
  }

  if (highlight.kind === "poi") {
    const { category } = highlight;
    const style = categoryStyleOf(category);

    return category === undefined || style === undefined
      ? placePin(highlight.point)
      : pin("poi", highlight.point, { color: style.color, glyph: style.icon }, { category });
  }

  const { coordinates } = highlight;
  if (coordinates !== undefined && coordinates.length >= 2) {
    const ends = [coordinates[0], coordinates[coordinates.length - 1]].filter(
      (position): position is Position => position !== undefined,
    );
    const rounded = { "line-cap": "round", "line-join": "round" } as const;

    return drawn(
      [
        featureOf({
          coordinates: coordinates.map((position) => [...position]),
          type: "LineString",
        }),
        ...ends.map((position) => featureOf({ coordinates: [...position], type: "Point" })),
      ],
      [
        {
          id: `${sourceId}-halo`,
          layout: rounded,
          paint: {
            "line-blur": style.halo.blur,
            "line-color": paint.accent,
            "line-opacity": style.halo.opacity,
            "line-width": style.halo.width,
          },
          source: sourceId,
          type: "line",
        },
        {
          id: `${sourceId}-casing`,
          layout: rounded,
          paint: { "line-color": style.casing.color, "line-width": style.casing.width },
          source: sourceId,
          type: "line",
        },
        {
          id: `${sourceId}-line`,
          layout: rounded,
          paint: { "line-color": paint.accent, "line-width": style.line.width },
          source: sourceId,
          type: "line",
        },
        {
          // A circle is drawn at every position of whatever it reads, so the ends' dots read the
          // collection's points alone and no dot lands on each bend of the line.
          filter: ["==", ["geometry-type"], "Point"],
          id: `${sourceId}-endpoints`,
          paint: {
            "circle-color": paint.accent,
            "circle-radius": style.ends.radius,
            "circle-stroke-color": style.casing.color,
            "circle-stroke-width": style.ends.strokeWidth,
          },
          source: sourceId,
          type: "circle",
        },
      ],
    );
  }

  const extent = tracedExtent(highlight.bounds);
  if (extent === null) {
    return placePin(highlight.anchor);
  }

  const [west, south, east, north] = extent;

  return drawn(
    [
      featureOf({
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
        type: "Polygon",
      }),
    ],
    [
      {
        id: `${sourceId}-bounds-fill`,
        paint: { "fill-color": paint.accent, "fill-opacity": style.extent.fillOpacity },
        source: sourceId,
        type: "fill",
      },
      {
        id: `${sourceId}-bounds`,
        paint: {
          "line-color": paint.accent,
          "line-dasharray": [...style.extent.dash],
          "line-width": style.extent.width,
        },
        source: sourceId,
        type: "line",
      },
    ],
  );
};
