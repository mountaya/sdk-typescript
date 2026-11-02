import type { LineString } from "geojson";

import type { MountayaMap } from "@mountaya/elements";
import { groundMetersPerPixel } from "@mountaya/elements/camera";

/**
 * The itinerary a drop must land near, and how near.
 *
 * Present only for a surface that bounds Street View to something: an embed showing one
 * itinerary bounds it to that itinerary, so a visitor cannot walk the shared Maps key across
 * the globe. Absent, any covered drop is accepted.
 */
export interface StreetViewBounds {
  readonly lines: readonly LineString[];
  readonly radiusMeters: number;
}

/** The layer a corridor band is added as, in the shape `MountayaMap.addLayer` takes. */
type CorridorBandLayer = Parameters<MountayaMap["addLayer"]>[0];

/**
 * sameCorridor reports whether two bounds draw one band: the same lines, each by identity and in
 * the same order, at the same radius.
 *
 * A host writes `bounds` inline, a new object and a new list at each of its renders around the
 * lines it holds, so neither identity says anything and the lines' own identities say what the
 * band draws.
 */
export const sameCorridor = (left: StreetViewBounds, right: StreetViewBounds): boolean =>
  left.radiusMeters === right.radiusMeters &&
  left.lines.length === right.lines.length &&
  left.lines.every((line, index) => line === right.lines[index]);

/**
 * The latitude the band's width is measured at: the mean of every coordinate the lines hold, or
 * the equator for lines that hold none.
 */
const midLatitude = (lines: readonly LineString[]): number => {
  let latitudeSum = 0;
  let coordinateCount = 0;

  for (const line of lines) {
    for (const coordinate of line.coordinates) {
      latitudeSum += coordinate[1] ?? 0;
      coordinateCount += 1;
    }
  }

  return coordinateCount === 0 ? 0 : latitudeSum / coordinateCount;
};

/**
 * The forms of a colour MapLibre's parser reads that a value can be checked against without one:
 * a hex of three, four, six or eight digits, and an `rgb()`, `rgba()`, `hsl()` or `hsla()` of
 * plain numbers, which is also how a browser writes a computed colour.
 */
const mapLibreColorForm =
  /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgba?|hsla?)\([\d\s.,%/+-]+\))$/i;

/**
 * corridorBandColor answers the colour the band is drawn in: `value` where MapLibre can parse it,
 * `fallback` otherwise.
 *
 * MapLibre paints inside its own renderer, where a custom property, `var()` and a colour function
 * of a later CSS level mean nothing, and a layer whose colour it cannot parse fails validation and
 * draws nothing at all. A band in the default accent is still the band.
 *
 * @param value The accent as the page states it, whitespace included.
 * @param fallback The colour drawn where `value` is not one MapLibre parses.
 * @returns `value` trimmed, or `fallback`.
 */
export const corridorBandColor = (value: string, fallback: string): string => {
  const trimmed = value.trim();

  return mapLibreColorForm.test(trimmed) ? trimmed : fallback;
};

/**
 * corridorBandLayer builds the line layer that draws where a drop is accepted: the corridor's
 * true ground width, the gate's radius on each side of the itinerary.
 *
 * `line-width` is in screen pixels, so the width is interpolated exponentially per zoom from its
 * width at zoom 0, where `groundMetersPerPixel` gives the ground a pixel spans at the lines' mid
 * latitude. The highlight is then where the gate accepts a drop rather than a stripe near it.
 *
 * @param bounds The lines and the radius the gate accepts a drop within.
 * @param id The layer's id, which also names the source it embeds.
 * @param color The band's colour, one {@link corridorBandColor} answered.
 * @returns The line layer, with its GeoJSON source embedded.
 */
export const corridorBandLayer = (bounds: StreetViewBounds, id: string, color: string) => {
  const widthAtZ0 = (2 * bounds.radiusMeters) / groundMetersPerPixel(0, midLatitude(bounds.lines));

  return {
    id,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-blur": 2,
      "line-color": color,
      "line-opacity": 0.2,
      "line-width": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        0,
        widthAtZ0,
        24,
        widthAtZ0 * 2 ** 24,
      ],
    },
    source: {
      data: {
        features: bounds.lines.map((geometry) => ({
          geometry,
          properties: {},
          type: "Feature" as const,
        })),
        type: "FeatureCollection" as const,
      },
      type: "geojson" as const,
    },
    type: "line" as const,
  } satisfies CorridorBandLayer;
};
