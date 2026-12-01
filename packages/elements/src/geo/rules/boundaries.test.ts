import { expect, test } from "vite-plus/test";

import type { Boundaries } from "@mountaya/client";

import { boundaryToBoundingBox, boundingBoxToBoundary, selectBoundary } from "./boundaries.js";

/**
 * The seam between the safety-rule wire box and the camera box.
 *
 * The camera arithmetic itself is tested beside it in this directory. What is tested here is
 * the part that speaks `Boundaries`, the generated safety-rule shape an embedded studio's
 * rules carry: reading one as a bounding box, writing one back, and choosing which of an
 * organization's boundaries applies to a given centre.
 */

const boundary = (name: string, sw: [number, number], ne: [number, number]): Boundaries => ({
  bbox: [sw[0], sw[1], ne[0], ne[1]],
  name,
});

test("boundaryToBoundingBox reads the wire box as [west, south, east, north]", () => {
  expect(boundaryToBoundingBox([6, 45, 7, 46])).toEqual([6, 45, 7, 46]);
});

test("boundaryToBoundingBox copies rather than aliasing the boundary's array", () => {
  // The editor puts the result in React state and hands it to the draw engine, so an
  // alias into the query cache's own array would let a later mutation leak backwards.
  const wire: Boundaries["bbox"] = [6, 45, 7, 46];

  expect(boundaryToBoundingBox(wire)).not.toBe(wire);
});

test("boundingBoxToBoundary copies rather than aliasing the box it is handed", () => {
  // The other direction of the same seam: a wire box written from a box the draw engine still
  // holds must not move when the engine moves its own.
  const box: [number, number, number, number] = [6, 45, 7, 46];
  const wire = boundingBoxToBoundary(box);

  expect(wire).not.toBe(box);
  expect(wire).toEqual(box);
});

test("selectBoundary picks the boundary containing the center", () => {
  const alps = boundary("alps", [5, 44], [8, 47]);
  const pyrenees = boundary("pyrenees", [-1, 42], [3, 43]);

  expect(selectBoundary([pyrenees, alps], [6.88, 45.85])).toBe(alps);
});

test("selectBoundary falls back to the first boundary when none contains the center", () => {
  const alps = boundary("alps", [5, 44], [8, 47]);
  const pyrenees = boundary("pyrenees", [-1, 42], [3, 43]);

  expect(selectBoundary([pyrenees, alps], [0, 0])).toBe(pyrenees);
});

test("selectBoundary reads a center written a whole turn away as the place it is", () => {
  const alps = boundary("alps", [5, 44], [8, 47]);
  const hawaii = boundary("hawaii", [-161, 18], [-154, 23]);

  // A map panned across the antimeridian reports 202.5 for the meridian the wire writes as
  // -157.5, and 366.88 for 6.88.
  expect(selectBoundary([alps, hawaii], [202.5, 21.3])).toBe(hawaii);
  expect(selectBoundary([hawaii, alps], [366.88, 45.85])).toBe(alps);
  expect(selectBoundary([hawaii, alps], [-353.12, 45.85])).toBe(alps);
});

test("selectBoundary finds a center inside a boundary written across the antimeridian", () => {
  const alps = boundary("alps", [5, 44], [8, 47]);
  const fiji = boundary("fiji", [177, -19], [182, -16]);

  // A box across the line is written with its east edge past 180, and the center on its far
  // side is written within the wire's range.
  expect(selectBoundary([alps, fiji], [-179.5, -17])).toBe(fiji);
  expect(selectBoundary([alps, fiji], [180.5, -17])).toBe(fiji);
  expect(selectBoundary([alps, fiji], [178, -17])).toBe(fiji);
});

test("selectBoundary finds a center inside a boundary however its edges are written", () => {
  const alps = boundary("alps", [5, 44], [8, 47]);
  // The box across the antimeridian that is written 175 to 185 from its western side.
  const fijiFromTheEast = boundary("fiji", [-185, -19], [-175, -16]);
  const alpsATurnOut = boundary("alps", [365, 44], [368, 47]);
  const hawaii = boundary("hawaii", [-161, 18], [-154, 23]);

  expect(selectBoundary([alps, fijiFromTheEast], [178, -17])).toBe(fijiFromTheEast);
  expect(selectBoundary([alps, fijiFromTheEast], [-178, -17])).toBe(fijiFromTheEast);
  expect(selectBoundary([alps, fijiFromTheEast], [182, -17])).toBe(fijiFromTheEast);
  expect(selectBoundary([hawaii, alpsATurnOut], [6.88, 45.85])).toBe(alpsATurnOut);

  // A meridian outside the box stays outside it, whichever way it is written.
  expect(selectBoundary([alps, fijiFromTheEast], [170, -17])).toBe(alps);
  expect(selectBoundary([hawaii, alpsATurnOut], [9, 45.85])).toBe(hawaii);
});

test("selectBoundary keeps a center on a boundary's edge inside it", () => {
  const alps = boundary("alps", [5, 44], [7.1, 47]);
  const pyrenees = boundary("pyrenees", [-1, 42], [3, 43]);

  expect(selectBoundary([pyrenees, alps], [7.1, 47])).toBe(alps);
  expect(selectBoundary([pyrenees, alps], [5, 44])).toBe(alps);
});

test("selectBoundary leaves a center on a boundary's meridians and outside its latitudes out of it", () => {
  // A boundary's edges are read as angles, so the latitude is all that keeps a center on its
  // meridians, at any number of turns, from being found inside it.
  const origin = boundary("origin", [0, 0], [1, 1]);
  const fiji = boundary("fiji", [175, -19], [185, -16]);

  expect(selectBoundary([origin, fiji], [178, 40])).toBe(origin);
  expect(selectBoundary([origin, fiji], [-178, 40])).toBe(origin);
  expect(selectBoundary([origin, fiji], [178, -17])).toBe(fiji);
});

test("selectBoundary falls back to the first boundary for a center that names no point", () => {
  const alps = boundary("alps", [5, 44], [8, 47]);

  expect(selectBoundary([alps], [Number.NaN, 45])).toBe(alps);
  expect(selectBoundary([alps], [Number.POSITIVE_INFINITY, 45])).toBe(alps);
});

test("selectBoundary takes an array its caller holds readonly", () => {
  const boundaries: readonly Boundaries[] = [boundary("alps", [5, 44], [8, 47])];

  expect(selectBoundary(boundaries, [6.88, 45.85])).toBe(boundaries[0]);
});

test("selectBoundary returns null when there are no boundaries", () => {
  expect(selectBoundary([], [6.88, 45.85])).toBeNull();
});

test("boundingBoxToBoundary round-trips the safety-rule wire box", () => {
  const wire: Boundaries["bbox"] = [5, 45, 7, 46];

  expect(boundingBoxToBoundary(boundaryToBoundingBox(wire))).toEqual(wire);
  expect(boundaryToBoundingBox(boundingBoxToBoundary([5, 45, 7, 46]))).toEqual([5, 45, 7, 46]);
});

test("selectBoundary holds nothing in a box that is not four numbers", () => {
  // Five numbers whose first four would hold the center, ahead of a box of four that does.
  const long = {
    ...boundary("long", [5, 44], [8, 47]),
    bbox: [5, 44, 8, 47, 0],
  } as unknown as Boundaries;

  expect(selectBoundary([long, boundary("alps", [5, 44], [10, 47])], [6.88, 45.85])?.name).toBe(
    "alps",
  );
});
