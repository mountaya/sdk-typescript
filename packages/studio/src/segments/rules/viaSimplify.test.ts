import type { Position } from "geojson";
import { expect, test } from "vite-plus/test";

import { simplifyToVias } from "./viaSimplify.js";

test("simplifyToVias collapses a straight line to its two endpoints", () => {
  // Eleven collinear points have no salient corner, so RDP keeps only the ends.
  const line: Position[] = Array.from({ length: 11 }, (_, index) => [index, index]);

  const vias = simplifyToVias(line, 45);

  expect(vias).toEqual([
    [0, 0],
    [10, 10],
  ]);
});

test("simplifyToVias always keeps the first and last coordinate", () => {
  const line: Position[] = Array.from({ length: 200 }, (_, index) => [
    index,
    Math.sin(index / 3) * 5,
  ]);

  const vias = simplifyToVias(line, 10);

  expect(vias[0]).toEqual(line[0]);
  expect(vias.at(-1)).toEqual(line.at(-1));
});

test("simplifyToVias never exceeds the via cap and never drops below two", () => {
  // A dense zigzag is the hardest case for the cap: every vertex is a corner, so
  // the simplifier must fall back to decimation to land at the cap.
  const line: Position[] = Array.from({ length: 500 }, (_, index) => [
    index,
    index % 2 === 0 ? 0 : 1,
  ]);

  for (const maxVias of [2, 3, 5, 10, 45]) {
    const vias = simplifyToVias(line, maxVias);
    expect(vias.length).toBeLessThanOrEqual(maxVias);
    expect(vias.length).toBeGreaterThanOrEqual(2);
  }
});

test("simplifyToVias keeps a salient corner of an otherwise straight path", () => {
  // A path that runs east, turns sharply north, then runs east again: the corner
  // at the turn is the one interior vertex worth keeping.
  const line: Position[] = [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 5],
    [4, 5],
    [5, 5],
  ];

  const vias = simplifyToVias(line, 45);

  // The sharp corner [3, 5] survives: it deviates far from the [0,0]→[5,5] chord.
  expect(vias).toContainEqual([3, 5]);
  expect(vias[0]).toEqual([0, 0]);
  expect(vias.at(-1)).toEqual([5, 5]);
});

test("simplifyToVias returns a short input unchanged", () => {
  const single: Position[] = [[1, 2]];
  expect(simplifyToVias(single, 45)).toEqual(single);

  const pair: Position[] = [
    [0, 0],
    [1, 1],
  ];
  expect(simplifyToVias(pair, 45)).toEqual(pair);
});

test("simplifyToVias treats a sub-two cap as two so the endpoints survive", () => {
  const line: Position[] = Array.from({ length: 20 }, (_, index) => [index, index % 3]);

  const vias = simplifyToVias(line, 1);

  expect(vias).toHaveLength(2);
  expect(vias[0]).toEqual(line[0]);
  expect(vias.at(-1)).toEqual(line.at(-1));
});

/**
 * SAMPLED_POINTS_MAX is the most points of a line the tolerance search reads, the module's input
 * bound restated so a change to it is a change this suite is told of.
 */
const SAMPLED_POINTS_MAX = 2_000;

/**
 * A line the length of a device's raw log, and how much of it is looked at.
 *
 * Every other bound in this module is on the output. The input is what a consumer's file decides,
 * and the tolerance search runs Ramer–Douglas–Peucker many times over what it reads, synchronously
 * on the main thread. So what is held is how many of the line's points are read at all: the
 * stride the search sees, and nothing else. The line is computed point by point as it is read, so
 * no fixture of that length is built.
 */
test("a line the length of an imported GPX track is read at the input bound and no further", () => {
  // A quarter of a million points, which a watch produces from a long day out. Deliberately not
  // a straight line: a zigzag is the shape the search cannot collapse at a zero tolerance, so
  // this exercises the escalation loop rather than falling out of it on the first pass.
  const length = 250_000;
  const pointAt = (index: number): Position => [
    6.8 + index * 1e-6,
    45.8 + (index % 2 === 0 ? 1e-5 : -1e-5),
  ];
  let reads = 0;
  const line = new Proxy<Position[]>(new Array<Position>(length), {
    get: (target, key, receiver) => {
      if (typeof key === "string" && /^\d+$/.test(key)) {
        reads += 1;

        return pointAt(Number(key));
      }

      return Reflect.get(target, key, receiver);
    },
  });

  const vias = simplifyToVias(line, 45);

  expect(reads).toBeLessThanOrEqual(SAMPLED_POINTS_MAX);
  // The contract still holds over the strided input: within the cap, spanning the whole line.
  expect(vias.length).toBeGreaterThanOrEqual(2);
  expect(vias.length).toBeLessThanOrEqual(45);
  expect(vias[0]).toEqual(pointAt(0));
  expect(vias.at(-1)).toEqual(pointAt(length - 1));
});

test("simplifyToVias keeps a turnaround that lies on the line through the two ends", () => {
  // Out ten units and half-way back: the turnaround is on the line through the ends and far
  // outside the chord between them.
  expect(
    simplifyToVias(
      [
        [0, 0],
        [10, 0],
        [5, 0],
      ],
      45,
    ),
  ).toEqual([
    [0, 0],
    [10, 0],
    [5, 0],
  ]);
});

test("simplifyToVias keeps the turnaround of a near-straight out-and-back that ends half-way back", () => {
  // Sixty points out along a road with slight bends, thirty back along it: more than the cap, so
  // the tolerance escalates, and the far end of the walk has to survive it.
  const out = Array.from({ length: 61 }, (_, index) => [
    6 + index * 0.005,
    45 + (index % 2) * 0.00002,
  ]);
  const back = Array.from({ length: 30 }, (_, index) => [
    6.3 - (index + 1) * 0.005,
    45 + (index % 2) * 0.00002,
  ]);

  const vias = simplifyToVias([...out, ...back], 45);

  expect(vias.length).toBeLessThanOrEqual(45);
  expect(Math.max(...vias.map((via) => via[0] ?? 0))).toBeCloseTo(6.3, 6);
});

test("simplifyToVias keeps every corner of a closed loop, whose first and last coordinates coincide", () => {
  const loop: Position[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0],
  ];

  // Both ends are one place, so no chord joins them: each corner is measured from that place.
  expect(simplifyToVias(loop, 45)).toEqual(loop);
});

test("simplifyToVias reduces a closed loop to the corner farthest from its start when the cap leaves room for one", () => {
  const loop: Position[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0],
  ];

  expect(simplifyToVias(loop, 3)).toEqual([
    [0, 0],
    [1, 1],
    [0, 0],
  ]);
  // At the floor of two the loop is its two ends, which are the same place written twice.
  expect(simplifyToVias(loop, 2)).toEqual([
    [0, 0],
    [0, 0],
  ]);
});

test("simplifyToVias never answers more vias than a cap that is no whole number", () => {
  const wave: Position[] = Array.from({ length: 400 }, (_, index) => [
    index,
    Math.sin(index / 7) * 20 + Math.sin(index / 3) * 4,
  ]);

  for (const cap of [2.5, 3.5, 9.9, 44.01]) {
    const vias = simplifyToVias(wave, cap);

    expect(vias.length, `a cap of ${cap}`).toBeLessThanOrEqual(cap);
    expect(vias.length).toBeGreaterThanOrEqual(2);
    expect(vias[0]).toEqual(wave[0]);
    expect(vias.at(-1)).toEqual(wave.at(-1));
  }
});

test("simplifyToVias reads a cap that is no number as two, so the endpoints alone survive", () => {
  const zigzag: Position[] = Array.from({ length: 200 }, (_, index) => [
    index,
    index % 2 === 0 ? 0 : 5,
  ]);

  expect(simplifyToVias(zigzag, Number.NaN)).toEqual([zigzag[0], zigzag.at(-1)]);
});

test("simplifyToVias answers fewer vias than a line has corners when the cap falls between two whole numbers", () => {
  // Four corners, and a cap of three and a half: four vias are over it, so one corner goes.
  const stairs: Position[] = [
    [0, 0],
    [1, 0],
    [2, 0],
    [2, 1],
    [2, 2],
    [3, 2],
  ];

  expect(simplifyToVias(stairs, 4)).toHaveLength(4);
  expect(simplifyToVias(stairs, 3.5).length).toBeLessThanOrEqual(3);
  expect(simplifyToVias(stairs, 3.5).length).toBeGreaterThanOrEqual(2);
});

test("simplifyToVias with no cap to speak of keeps every corner and drops every point between two", () => {
  const stairs: Position[] = [
    [0, 0],
    [1, 0],
    [2, 0],
    [2, 1],
    [2, 2],
    [3, 2],
  ];

  expect(simplifyToVias(stairs, Number.POSITIVE_INFINITY)).toEqual([
    [0, 0],
    [2, 0],
    [2, 2],
    [3, 2],
  ]);
});

test("simplifyToVias answers a line of two points as it is, whatever the cap", () => {
  const pair: Position[] = [
    [6, 45],
    [6.1, 45.1],
  ];

  expect(simplifyToVias(pair, 45)).toEqual(pair);
  expect(simplifyToVias(pair, 0)).toEqual(pair);
  expect(simplifyToVias(pair, -3)).toEqual(pair);
});
