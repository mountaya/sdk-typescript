import { expect, test } from "vite-plus/test";

import { projectPointToSegmentPx, sqDist } from "./screenSpace.js";

test("projectPointToSegmentPx drops a perpendicular onto the interior of a segment", () => {
  // The foot of the perpendicular from (5, 5) onto the x-axis segment is (5, 0).
  const foot = projectPointToSegmentPx({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 });

  expect(foot).toEqual({ x: 5, y: 0 });
});

test("projectPointToSegmentPx clamps to the near endpoint when the foot falls before the segment", () => {
  // A point left of the segment projects past `a`; the result clamps back to `a`.
  const foot = projectPointToSegmentPx({ x: -4, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });

  expect(foot).toEqual({ x: 0, y: 0 });
});

test("projectPointToSegmentPx clamps to the far endpoint when the foot falls past the segment", () => {
  const foot = projectPointToSegmentPx({ x: 99, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });

  expect(foot).toEqual({ x: 10, y: 0 });
});

test("projectPointToSegmentPx collapses a zero-length segment to its endpoint without NaN", () => {
  const foot = projectPointToSegmentPx({ x: 5, y: 5 }, { x: 2, y: 2 }, { x: 2, y: 2 });

  expect(foot).toEqual({ x: 2, y: 2 });
  expect(Number.isNaN(foot.x)).toBe(false);
  expect(Number.isNaN(foot.y)).toBe(false);
});

test("projectPointToSegmentPx returns the point itself when it lies on the segment", () => {
  const onLine = projectPointToSegmentPx({ x: 3, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 });

  expect(onLine).toEqual({ x: 3, y: 0 });
});

test("projectPointToSegmentPx handles a diagonal segment", () => {
  // Projecting (0, 2) onto the y=x diagonal lands at the midpoint (1, 1).
  const foot = projectPointToSegmentPx({ x: 0, y: 2 }, { x: 0, y: 0 }, { x: 2, y: 2 });

  expect(foot.x).toBeCloseTo(1);
  expect(foot.y).toBeCloseTo(1);
});

test("sqDist returns the squared euclidean distance", () => {
  // 3-4-5 triangle: squared distance is 25, never square-rooted.
  expect(sqDist({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(25);
});

test("sqDist is zero for identical points and symmetric", () => {
  expect(sqDist({ x: 7, y: 2 }, { x: 7, y: 2 })).toBe(0);
  expect(sqDist({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(sqDist({ x: 4, y: 5 }, { x: 1, y: 1 }));
});

test("sqDist tolerates negative coordinates", () => {
  expect(sqDist({ x: -2, y: -3 }, { x: 1, y: 1 })).toBe(25);
});
