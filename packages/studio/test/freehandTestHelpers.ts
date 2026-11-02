import type { Position } from "geojson";

import { haversineMeters } from "@mountaya/elements/profile";

/**
 * zigzagThenLongEdges returns a drawn line of `zigzag` zigzag vertices followed by `longEdges`
 * edges of `longEdgeMeters` each: the fixture the segment-save path's own tests draw, built the
 * same way, so a count of vertices and a length here describe the line those tests store.
 *
 * The zigzag runs east from (6.0, 45.0), a vertex every 20 m, each 20 m north or south of its
 * neighbours, so the server's simplification keeps every one and no edge of it is long enough to
 * be densified. The long edges run north, alternately 500 m east and west, so they survive
 * simplification too, and they are where densification inserts its positions.
 *
 * @param zigzag - The number of zigzag vertices, at least one.
 * @param longEdges - The number of long edges after them.
 * @param longEdgeMeters - How far north each long edge runs, in meters.
 * @returns The drawn line, as [lng, lat] pairs, the shape a segment edit commits.
 */
export const zigzagThenLongEdges = (
  zigzag: number,
  longEdges: number,
  longEdgeMeters: number,
): [number, number][] => {
  const degreesPerMeterOfLat = 1 / haversineMeters([0, 0], [0, 1]);
  const degreesPerMeterOfLng = 1 / haversineMeters([6, 45], [7, 45]);

  const line: [number, number][] = [];
  for (let index = 0; index < zigzag; index += 1) {
    line.push([
      6 + index * 20 * degreesPerMeterOfLng,
      45 + (index % 2) * 20 * degreesPerMeterOfLat,
    ]);
  }

  let last: [number, number] = line.at(-1) ?? [6, 45];
  for (let index = 0; index < longEdges; index += 1) {
    const east = index % 2 === 0 ? 500 : -500;
    const next: [number, number] = [
      last[0] + east * degreesPerMeterOfLng,
      last[1] + longEdgeMeters * degreesPerMeterOfLat,
    ];
    line.push(next);
    last = next;
  }

  return line;
};

/**
 * keepsInOrder reports whether every vertex of `drawn` appears in `line`, in order, compared on
 * [lng, lat] alone: what densification promises of the vertices it is given.
 *
 * @param line - The densified line.
 * @param drawn - The vertices drawn.
 * @returns Whether each drawn vertex is found in `line` after the one before it.
 */
export const keepsInOrder = (line: readonly Position[], drawn: readonly Position[]): boolean => {
  let next = 0;
  for (const position of line) {
    const vertex = drawn[next];
    if (vertex && position[0] === vertex[0] && position[1] === vertex[1]) {
      next += 1;
    }
  }

  return next === drawn.length;
};

/**
 * cornerRoute returns a routed line of `perLeg * 2` positions about a meter apart: `perLeg` east
 * along the 45th parallel from (6.0, 45.0), then `perLeg` north from the corner, each with an
 * altitude of 1000 m plus its index, as a route answered in 3-D carries.
 *
 * Both legs are straight, so reducing it at any tolerance of a few meters keeps the two ends and
 * the corner, at index `perLeg - 1`, and nothing else.
 *
 * @param perLeg - The number of positions along each leg, at least one.
 * @returns The routed line, as [lng, lat, altitude] positions.
 */
export const cornerRoute = (perLeg: number): Position[] => {
  const step = 0.00001;
  const cornerLng = 6 + (perLeg - 1) * step;

  const line: Position[] = [];
  for (let index = 0; index < perLeg; index += 1) {
    line.push([6 + index * step, 45, 1000 + index]);
  }

  for (let index = 1; index <= perLeg; index += 1) {
    line.push([cornerLng, 45 + index * step, 1000 + perLeg - 1 + index]);
  }

  return line;
};
