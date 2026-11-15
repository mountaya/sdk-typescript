/**
 * Restricted stretches of a route: the kind a map and a prompt show for each, and the line it
 * covers.
 *
 * The contract stores and sends the raw access values of a stretch (`road_access_info` on a
 * segment, `roadAccessInfo` on a Data API route), and the grouping into kinds happens where a
 * stretch is shown. One table decides it everywhere: the itinerary tiles cut the same kinds on
 * the server, the studio's routing prompt names them, and `geo.data.road-access-kinds` in
 * `mountayaapp/schemas` pins the table, so a port copies the data rather than the reasoning.
 *
 * Two choices fail safe. A value the table does not name reads as `restricted`, so an access
 * value the vocabulary gains later is shown as a restriction rather than as none. And a value is
 * read in either surface's spelling, the REST member or the Data API one (which lowercases to it),
 * because reading `PRIVATE` as an unknown value would show a private way as merely restricted.
 *
 * The line half walks the geometry the way every other analysis range is read: the lines a
 * segment holds laid end to end, a stretch's indexes counting their positions, and a stretch
 * never drawn across the gap between two lines. That is the cut the tiles' `itinerary_restrictions`
 * source layer makes, so a live line and a saved one stripe the same positions.
 */

import type { Feature, Geometry, LineString, Position } from "geojson";

import type { RestSchema } from "@mountaya/client";

import { extractLines } from "../../geo/rules/geometry.js";

/**
 * ROAD_ACCESS_KINDS are the kinds a restricted stretch is shown as, most severe first:
 * `forbidden` (no access), `private`, `permit`, `service`, `local-access` (destination,
 * customers or delivery traffic only) and `restricted` (restricted without saying to whom, or
 * a restriction of unrecorded nature).
 */
export const ROAD_ACCESS_KINDS = [
  "forbidden",
  "private",
  "permit",
  "service",
  "local-access",
  "restricted",
] as const;

/** RoadAccessKind is the kind one restricted stretch is shown as. */
export type RoadAccessKind = (typeof ROAD_ACCESS_KINDS)[number];

// The table, keyed by the contract's own enum: a member the contract adds leaves a missing key
// and one it drops is an excess property, so `tsc` fails here either way. `null` is a value that
// grants passage or is ordinary terrain on foot (permissive, agricultural, forestry), which is
// information and never a hazard.
const kindByValue = {
  agricultural: null,
  customers: "local-access",
  delivery: "local-access",
  destination: "local-access",
  forestry: null,
  no: "forbidden",
  permissive: null,
  permit: "permit",
  private: "private",
  restricted: "restricted",
  service: "service",
  unknown: "restricted",
} as const satisfies { [K in RestSchema.RoadAccessRestrictionType]: RoadAccessKind | null };

// Read through a map rather than by indexing the record, so a value named like a member every
// object inherits (`constructor`) is a value the table does not name.
const kindTable: ReadonlyMap<string, RoadAccessKind | null> = new Map(Object.entries(kindByValue));

// The kind of a value the table does not name.
const UNNAMED_VALUE_KIND: RoadAccessKind = "restricted";

/**
 * roadAccessKindOf answers the kind a stretch is shown as: the most severe kind among its access
 * values, whatever their order.
 *
 * `permissive`, `agricultural` and `forestry` name no kind, so a stretch carrying only those
 * answers `null`, as an empty list does. A value the table does not name reads as `restricted`.
 * A value is read in either surface's spelling: `private` from the Map Studio API and `PRIVATE`
 * from the Data API are the same value.
 *
 * @param values The access values of one stretch, as either API sends them.
 * @returns The stretch's kind, or `null` when no value names one.
 * @example
 * ```ts
 * import { roadAccessKindOf } from "@mountaya/elements/data";
 *
 * roadAccessKindOf(["destination", "private"]); // "private"
 * roadAccessKindOf(["permissive"]); // null
 * ```
 */
export const roadAccessKindOf = (values: readonly string[]): RoadAccessKind | null => {
  let mostSevere: number = ROAD_ACCESS_KINDS.length;
  for (const value of values) {
    const kind = kindTable.get(value.toLowerCase());
    if (kind === null) {
      continue;
    }

    mostSevere = Math.min(mostSevere, ROAD_ACCESS_KINDS.indexOf(kind ?? UNNAMED_VALUE_KIND));
  }

  return ROAD_ACCESS_KINDS[mostSevere] ?? null;
};

/**
 * roadAccessFeatures cuts a segment's restricted stretches out of its geometry: one LineString
 * feature per stretch whose values name a kind, carrying that kind.
 *
 * A stretch's indexes count the positions of every line the geometry holds, laid end to end in
 * order, as `road_access_info` states them. A stretch reaching over the gap between two lines is
 * cut into one feature per line, never drawn across the gap. Indexes past either end of the
 * geometry are clamped to it, and a stretch, or the part of it on one line, that keeps fewer than
 * two positions is left out, since it covers no length. A stretch whose values name no kind is
 * left out too.
 *
 * @param geometry The segment's geometry: a LineString, a MultiLineString, or a
 *   GeometryCollection holding them (a routed segment's points are skipped).
 * @param info The segment's `road_access_info`; `null` or `undefined` answers no feature.
 * @returns The restricted stretches, in the order `info` lists them.
 * @example
 * ```ts
 * import { roadAccessFeatures } from "@mountaya/elements/data";
 *
 * const features = roadAccessFeatures(
 *   { coordinates: [[6.8, 45.9], [6.81, 45.9], [6.82, 45.9]], type: "LineString" },
 *   [{ from_index: 1, to_index: 2, values: ["private"] }],
 * );
 * // [{ geometry: { coordinates: [[6.81, 45.9], [6.82, 45.9]], type: "LineString" },
 * //    properties: { kind: "private" }, type: "Feature" }]
 * ```
 */
export const roadAccessFeatures = (
  geometry: Geometry | null | undefined,
  info: readonly RestSchema.RoadAccessInfo[] | null | undefined,
): Feature<LineString, { readonly kind: RoadAccessKind }>[] => {
  const features: Feature<LineString, { readonly kind: RoadAccessKind }>[] = [];
  if (!info || info.length === 0) {
    return features;
  }

  const lines = extractLines(geometry);
  for (const stretch of info) {
    const kind = roadAccessKindOf(stretch.values);
    if (kind === null) {
      continue;
    }

    // The running index of each line's first position, so a stretch is read against the lines
    // laid end to end and cut where one line ends.
    let offset = 0;
    for (const line of lines) {
      const last = offset + line.coordinates.length - 1;
      const from = Math.max(stretch.from_index, offset);
      const to = Math.min(stretch.to_index, last);
      if (to > from) {
        const coordinates: Position[] = line.coordinates.slice(from - offset, to - offset + 1);
        features.push({
          geometry: { coordinates, type: "LineString" },
          properties: { kind },
          type: "Feature",
        });
      }

      offset = last + 1;
    }
  }

  return features;
};
