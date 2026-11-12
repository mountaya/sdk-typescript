import type { Polygon, Position } from "geojson";
import { ValidateNotSelfIntersecting } from "terra-draw";

import { DEGREES_TO_RADIANS, RADIANS_TO_DEGREES } from "@mountaya/elements/units";

/**
 * What a zone's outline is held to, for a suite that builds one: the rule the API stores a zone
 * by, which reads the outline twice, as it is stored, on the plane of longitude and latitude, and
 * as the map draws it, projected to Web Mercator, and refuses it where either is no valid ring.
 *
 * TerraDraw's own judge is asked of each, since it is what the zone editor refuses a shape by. It
 * reads two edges that share an end as not crossing and does not see two edges that lie along
 * each other, so the checks it does not make are made here: a ring that retraces or touches
 * itself, a position that repeats the one before it, and a ring too short to enclose anything.
 *
 * The projection is written out here rather than imported, so the helper holds a builder to the
 * rule and not to the code that applies it in the editor.
 */

/**
 * POSITIONS_APART_DEGREES is the least two positions differ by to be two positions: a billionth
 * of a degree, the nine decimals a zone's outline is drawn and saved at. Two positions nearer
 * than that are one position by the time the outline is stored.
 */
const POSITIONS_APART_DEGREES = 1e-9;

/** ordinatesOf reads a position's longitude and latitude, each no number where it holds none. */
const ordinatesOf = ([longitude = Number.NaN, latitude = Number.NaN]: Position): [
  number,
  number,
] => [longitude, latitude];

/** span is how far two positions stand from each other on the plane, in degrees. */
const span = (first: Position, second: Position): number => {
  const [ax, ay] = ordinatesOf(first);
  const [bx, by] = ordinatesOf(second);

  return Math.hypot(bx - ax, by - ay);
};

/** side is which side of the line from `start` to `end` a position lies on, by its sign. */
const side = (start: Position, end: Position, position: Position): number => {
  const [ax, ay] = ordinatesOf(start);
  const [bx, by] = ordinatesOf(end);
  const [px, py] = ordinatesOf(position);

  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
};

/** offEdge is how far a position stands from the edge between `start` and `end`, in degrees. */
const offEdge = (position: Position, start: Position, end: Position): number => {
  const [ax, ay] = ordinatesOf(start);
  const [bx, by] = ordinatesOf(end);
  const [px, py] = ordinatesOf(position);
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  if (length === 0) {
    return span(position, start);
  }

  const along = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length));

  return Math.hypot(px - (ax + along * (bx - ax)), py - (ay + along * (by - ay)));
};

/** An edge of a ring: the two positions it runs between. */
export type Edge = readonly [Position, Position];

/**
 * edgeGap is how far two edges stand from each other on the plane, in degrees, and zero where
 * they cross.
 */
export const edgeGap = ([a, b]: Edge, [c, d]: Edge): number => {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) {
    return 0;
  }

  return Math.min(offEdge(a, c, d), offEdge(b, c, d), offEdge(c, a, b), offEdge(d, a, b));
};

/**
 * encloses reports whether a polygon's outline holds a position inside it, on the plane: a ray
 * cast east from the position crosses the ring an odd number of times.
 */
export const encloses = (polygon: Polygon, position: Position): boolean => {
  const [ring = []] = polygon.coordinates;
  const [px, py] = ordinatesOf(position);
  let inside = false;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const [ax, ay] = ordinatesOf(ring[index] ?? []);
    const [bx, by] = ordinatesOf(ring[index + 1] ?? []);
    if (ay > py !== by > py && px < ax + ((py - ay) / (by - ay)) * (bx - ax)) {
      inside = !inside;
    }
  }

  return inside;
};

/**
 * onTheMap writes a ring as the map draws it: each latitude as its Web Mercator ordinate, in
 * degrees, and each longitude as it is. A ring that holds a pole, which the projection sends to
 * infinity, is drawn by no map, and answers null.
 */
const onTheMap = (ring: readonly Position[]): Position[] | null => {
  const drawn: Position[] = [];
  for (const position of ring) {
    const [longitude, latitude] = ordinatesOf(position);
    if (Math.abs(latitude) >= 90) {
      return null;
    }

    // The Mercator northing in degrees, in the form that reads the latitude's sine, as the
    // editor's own judge writes it.
    const sine = Math.sin(latitude * DEGREES_TO_RADIANS);
    drawn.push([longitude, (Math.log((1 + sine) / (1 - sine)) / 2) * RADIANS_TO_DEGREES]);
  }

  return drawn;
};

/**
 * ringFaults lists the faults of one reading of a closed ring: positions that repeat, edges that
 * fold back, cross, touch or lie along each other, and TerraDraw's own refusal.
 */
const ringFaults = (ring: readonly Position[]): string[] => {
  const faults: string[] = [];

  const edges: Edge[] = [];
  for (let index = 0; index < ring.length - 1; index += 1) {
    const [start = [], end = []] = [ring[index], ring[index + 1]];
    if (span(start, end) < POSITIONS_APART_DEGREES) {
      faults.push(`position ${index + 1} repeats the one before it`);
    }

    edges.push([start, end]);
  }

  for (let index = 0; index < edges.length; index += 1) {
    for (let other = index + 1; other < edges.length; other += 1) {
      const [edge, later] = [edges[index], edges[other]];
      if (edge === undefined || later === undefined) {
        continue;
      }

      // Two neighbours share an end, the ring's last edge and its first among them. They are
      // judged by their far ends: one that lies on the other edge folds the ring back on itself.
      const follows = other === index + 1;
      const closes = index === 0 && other === edges.length - 1;
      if (follows || closes) {
        const [before, after] = follows ? [edge, later] : [later, edge];
        if (
          offEdge(after[1], before[0], before[1]) < POSITIONS_APART_DEGREES ||
          offEdge(before[0], after[0], after[1]) < POSITIONS_APART_DEGREES
        ) {
          faults.push(`edge ${other} folds back onto edge ${index}`);
        }

        continue;
      }

      if (edgeGap(edge, later) < POSITIONS_APART_DEGREES) {
        faults.push(`edges ${index} and ${other} cross, touch or lie along each other`);
      }
    }
  }

  const judged = ValidateNotSelfIntersecting({
    geometry: { coordinates: [[...ring]], type: "Polygon" },
    properties: {},
    type: "Feature",
  });
  if (!judged.valid) {
    faults.push(`TerraDraw refuses it: ${judged.reason ?? "no reason given"}`);
  }

  return faults;
};

/**
 * outlineFaults lists what keeps a polygon from being an outline a zone is stored as, one
 * sentence a fault, and nothing for an outline that is one.
 *
 * A zone's outline is one closed ring of four positions or more, no position repeating the one
 * before it, whose edges meet only where two neighbours share their end: none crosses another,
 * touches another, lies along another or folds back onto the one before it. It is held to that
 * as it is stored and as the map draws it, and a fault found on the map alone says so.
 */
export const outlineFaults = (polygon: Polygon): string[] => {
  const faults: string[] = [];
  const [ring = [], ...holes] = polygon.coordinates;
  if (holes.length > 0) {
    faults.push(`holds ${holes.length + 1} rings, where a zone's outline is one`);
  }

  if (ring.length < 4) {
    return [...faults, `holds ${ring.length} positions, where a ring takes four or more`];
  }

  const [first = [], last = []] = [ring[0], ring.at(-1)];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    faults.push("does not end on its first position");
  }

  const stored = ringFaults(ring);
  const drawn = onTheMap(ring);
  const onMap = drawn === null ? [] : ringFaults(drawn).filter((fault) => !stored.includes(fault));

  return [...faults, ...stored, ...onMap.map((fault) => `on the map, ${fault}`)];
};
