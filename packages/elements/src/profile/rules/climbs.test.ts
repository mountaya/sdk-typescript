import { expect, test } from "vite-plus/test";

import { climbAt, climbCategoryFor, detectClimbs } from "./climbs.js";
import type { RouteProfilePoint } from "./routeProfile.js";

/**
 * pointsFrom builds an elevation-point series from (distanceKm, elevation) pairs;
 * the lat/lng/segmentId fields are constant: the climb math reads only the
 * distance axis and the elevations.
 */
const pointsFrom = (pairs: readonly [number, number][]): RouteProfilePoint[] =>
  pairs.map(([distanceKm, elevation]) => ({
    distanceKm,
    elevation,
    lat: 45,
    lng: 6,
    segmentId: "seg-a",
  }));

/**
 * rampRoute lays a flat approach, a constant-grade climb of `climbKm` at
 * `gradePercent`, and a flat run-out, sampled every 100 m. The single-ramp
 * fixture the detection and categorization assertions read.
 */
const rampRoute = (climbKm: number, gradePercent: number): RouteProfilePoint[] => {
  const pairs: [number, number][] = [];
  const step = 0.1;
  const flatKm = 2;
  let elevation = 1_000;
  for (let km = 0; km <= flatKm + climbKm + flatKm + 1e-9; km += step) {
    const climbing = km > flatKm && km <= flatKm + climbKm;
    if (climbing) {
      elevation += step * 1_000 * (gradePercent / 100);
    }

    pairs.push([km, elevation]);
  }

  return pointsFrom(pairs);
};

test("climbCategoryFor walks the score thresholds", () => {
  // score = lengthMeters × avgGradePercent; the hardest band the score reaches
  // wins, sub-Cat-4 scores and sub-3 % grades are never categorized.
  expect(climbCategoryFor(7_999 / 3, 3)).toBeNull();
  expect(climbCategoryFor(8_000 / 4, 4)).toBe("4");
  expect(climbCategoryFor(4_000, 4)).toBe("3");
  expect(climbCategoryFor(4_000, 8)).toBe("2");
  expect(climbCategoryFor(8_000, 8)).toBe("1");
  expect(climbCategoryFor(8_000, 10)).toBe("hc");
});

test("climbCategoryFor never categorizes a grade under 3 percent", () => {
  // A 2 % false flat scores no category even over 50 km.
  expect(climbCategoryFor(50_000, 2.9)).toBeNull();
  expect(climbCategoryFor(50_000, 0)).toBeNull();
  expect(climbCategoryFor(50_000, -5)).toBeNull();
});

test("detectClimbs finds one categorized climb on a single-ramp itinerary", () => {
  // 5 km at 8 %: score 40 000 → Cat 2. The span opens at the ramp's foot and
  // ends at its summit; the flat run-out after it is not part of the climb.
  const climbs = detectClimbs(rampRoute(5, 8));

  expect(climbs).toHaveLength(1);
  const climb = climbs[0];
  expect(climb?.category).toBe("2");
  expect(climb?.startKm ?? 0).toBeLessThanOrEqual(2.1);
  expect(climb?.endKm ?? 0).toBeCloseTo(7, 0);
  expect(climb?.avgGradePercent ?? 0).toBeGreaterThan(6.5);
  expect(climb?.avgGradePercent ?? 0).toBeLessThan(9.5);
});

test("detectClimbs states a climb's average grade as its rise over its run, in percent", () => {
  // The climb opens at the foot of its 300 m window (1.8 km) and closes at the summit (7 km):
  // 408 m of rise over 5.2 km is a 7.846 % grade. Pinned to the bit, because stating kilometers
  // in meters and a ratio in percent moves no figure.
  const [climb] = detectClimbs(rampRoute(5, 8));

  expect(climb?.startKm).toBe(1.8000000000000005);
  expect(climb?.endKm).toBe(6.999999999999991);
  expect(climb?.peakElevation).toBe(1408);
  expect(climb?.avgGradePercent).toBe(7.846153846153861);
});

test("detectClimbs opens a climb once its rolling grade reaches 3 percent", () => {
  // A 4 km ramp at 4 % clears the opening grade over its 300 m window, where the same slope
  // stated in degrees (2.29°) never would. From the window's foot (1.9 km) to the summit (6 km)
  // the climb rises 164 m at 4 %, a score of 16,400: Cat 3, the category the score table's own
  // example gives a 4 km climb at 4 %.
  const climbs = detectClimbs(rampRoute(4, 4));

  expect(climbs).toHaveLength(1);
  expect(climbs[0]?.category).toBe("3");
});

test("detectClimbs keeps one climb through a brief false flat (hysteresis)", () => {
  // A 4 km 8 % climb interrupted by a 300 m flat: shorter than the 500 m close
  // window, so the easing never closes the climb and one span covers both ramps.
  const pairs: [number, number][] = [];
  const step = 0.1;
  let elevation = 1_000;
  for (let km = 0; km <= 7 + 1e-9; km += step) {
    const inFirstRamp = km > 1 && km <= 3;
    const inFalseFlat = km > 3 && km <= 3.3;
    const inSecondRamp = km > 3.3 && km <= 5.3;
    if (inFirstRamp || inSecondRamp) {
      elevation += step * 1_000 * 0.08;
    } else if (inFalseFlat) {
      // flat: no rise.
    }

    pairs.push([km, elevation]);
  }

  const climbs = detectClimbs(pointsFrom(pairs));

  expect(climbs).toHaveLength(1);
  expect(climbs[0]?.endKm ?? 0).toBeCloseTo(5.3, 0);
});

test("detectClimbs splits two climbs separated by a long descent", () => {
  // Two 3 km 8 % ramps with 2 km of descent between them: the descent sustains
  // the sub-1 % close window, so each ramp is its own categorized climb.
  const pairs: [number, number][] = [];
  const step = 0.1;
  let elevation = 1_000;
  for (let km = 0; km <= 11 + 1e-9; km += step) {
    if ((km > 1 && km <= 4) || (km > 6 && km <= 9)) {
      elevation += step * 1_000 * 0.08;
    } else if (km > 4 && km <= 6) {
      elevation -= step * 1_000 * 0.04;
    }

    pairs.push([km, elevation]);
  }

  const climbs = detectClimbs(pointsFrom(pairs));

  expect(climbs).toHaveLength(2);
  expect(climbs[0]?.endKm ?? 0).toBeLessThan(climbs[1]?.startKm ?? 0);
});

test("detectClimbs drops a bump shorter than the length floor", () => {
  // 400 m at 8 % (score 3 200) is both under the 500 m floor and under Cat 4.
  expect(detectClimbs(rampRoute(0.4, 8))).toEqual([]);
});

test("detectClimbs drops a long drag under the category floor", () => {
  // 2 km at 3 % scores 6 000: a real rise, but below the Cat 4 score floor, so
  // it earns no badge.
  expect(detectClimbs(rampRoute(2, 3))).toEqual([]);
});

test("detectClimbs returns nothing on a flat itinerary", () => {
  const flat = pointsFrom(
    Array.from({ length: 80 }, (_unused, index) => [index * 0.1, 1_000] as [number, number]),
  );

  expect(detectClimbs(flat)).toEqual([]);
});

test("detectClimbs closes an open climb at the series end", () => {
  // The itinerary ends mid-climb (no run-out): the climb still closes at the summit,
  // which is the final point.
  const pairs: [number, number][] = [];
  const step = 0.1;
  let elevation = 1_000;
  for (let km = 0; km <= 5 + 1e-9; km += step) {
    if (km > 1) {
      elevation += step * 1_000 * 0.08;
    }

    pairs.push([km, elevation]);
  }

  const climbs = detectClimbs(pointsFrom(pairs));

  expect(climbs).toHaveLength(1);
  expect(climbs[0]?.endKm ?? 0).toBeCloseTo(5, 1);
});

test("detectClimbs is deterministic", () => {
  const points = rampRoute(5, 8);

  expect(detectClimbs(points)).toEqual(detectClimbs(points));
});

test("climbAt resolves the containing span inclusively and null off-climb", () => {
  const climbs = detectClimbs(rampRoute(5, 8));
  const climb = climbs[0];
  expect(climb).toBeDefined();
  if (!climb) {
    return;
  }

  expect(climbAt(climbs, (climb.startKm + climb.endKm) / 2)).toBe(climb);
  expect(climbAt(climbs, climb.startKm)).toBe(climb);
  expect(climbAt(climbs, climb.endKm)).toBe(climb);
  expect(climbAt(climbs, climb.endKm + 1)).toBeNull();
  expect(climbAt(climbs, 0)).toBeNull();
});
