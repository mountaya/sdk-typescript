import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test } from "vite-plus/test";

import { METERS_PER_DEGREE_MEAN_SPHERE } from "../../geo/rules/geodesy.js";
import { queryTerrainElevation, sampleTerrainAt } from "./terrain.js";

// COORD_KEY_PRECISION rounds the lookup key to a precision well below the
// neighbour delta (0.0001°) so floating-point drift from `lat + delta` doesn't
// miss the stub table.
const COORD_KEY_PRECISION = 6;

const coordKey = (lng: number, lat: number): string =>
  `${lng.toFixed(COORD_KEY_PRECISION)},${lat.toFixed(COORD_KEY_PRECISION)}`;

/**
 * fakeTerrainMap returns a MapLibre-shaped stub whose `queryTerrainElevation`
 * dispatches on the [lng, lat] tuple it receives, so a test can seed a
 * deterministic elevation grid for the cursor + four neighbours. Any tuple the
 * dispatch table doesn't know returns null, exercising the null-propagation
 * branch.
 */
const fakeTerrainMap = (
  elevations: Map<string, number | null>,
): Pick<MapLibreMap, "queryTerrainElevation"> => ({
  queryTerrainElevation: (lngLat: [number, number] | { lng: number; lat: number }) => {
    const [lng, lat] = Array.isArray(lngLat) ? lngLat : [lngLat.lng, lngLat.lat];

    return elevations.get(coordKey(lng, lat)) ?? null;
  },
});

test("queryTerrainElevation returns the bare elevation at the point", () => {
  const map = fakeTerrainMap(new Map<string, number | null>([[coordKey(6.88, 45.85), 2143]]));

  expect(queryTerrainElevation(map as MapLibreMap, [6.88, 45.85])).toBe(2143);
});

test("queryTerrainElevation returns null off coverage", () => {
  // The point has no DEM there; MapLibre returns null/undefined, normalized to null
  // so the clearance pass treats it as no-constraint rather than a zero elevation.
  const map = fakeTerrainMap(new Map());

  expect(queryTerrainElevation(map as MapLibreMap, [6.88, 45.85])).toBeNull();
});

test("sampleTerrainAt returns null when terrain reports no elevation at the cursor", () => {
  const map = fakeTerrainMap(new Map());

  expect(sampleTerrainAt(map as MapLibreMap, [6.88, 45.85])).toBeNull();
});

test("sampleTerrainAt returns null when any neighbour is outside the loaded terrain", () => {
  // Cursor has an elevation but the west neighbour is missing: Horn-style
  // gradient is undefined there, so the readout drops the sample rather than
  // emitting a half-derived slope.
  const map = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 2000],
      [coordKey(6.88, 45.85 + 0.0001), 2010],
      [coordKey(6.88, 45.85 - 0.0001), 1990],
      [coordKey(6.88 + 0.0001, 45.85), 2005],
    ]),
  );

  expect(sampleTerrainAt(map as MapLibreMap, [6.88, 45.85])).toBeNull();
});

test("sampleTerrainAt answers flat ground with a slope of 0 and no aspect", () => {
  // Five equal elevations (a lake, a plain): the gradient is zero on both axes, so the slope is
  // 0° and no direction is downhill. The aspect is null, never the 180 that the arithmetic of a
  // zero gradient lands on, which would read as a south-facing slope.
  const map = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 2000],
      [coordKey(6.88, 45.85 + 0.0001), 2000],
      [coordKey(6.88, 45.85 - 0.0001), 2000],
      [coordKey(6.88 + 0.0001, 45.85), 2000],
      [coordKey(6.88 - 0.0001, 45.85), 2000],
    ]),
  );

  expect(sampleTerrainAt(map as MapLibreMap, [6.88, 45.85])).toEqual({
    aspect: null,
    elevation: 2000,
    slope: 0,
  });
});

test("sampleTerrainAt answers a north-facing slope with an aspect of 0, which is no absence", () => {
  // Terrain rising to the south falls to the north: a bearing of 0, a number a reader must not
  // take for the flat ground's null.
  const map = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 2000],
      [coordKey(6.88, 45.85 + 0.0001), 1990],
      [coordKey(6.88, 45.85 - 0.0001), 2010],
      [coordKey(6.88 + 0.0001, 45.85), 2000],
      [coordKey(6.88 - 0.0001, 45.85), 2000],
    ]),
  );

  const sample = sampleTerrainAt(map as MapLibreMap, [6.88, 45.85]);

  expect(sample?.aspect).toBe(0);
  expect(sample?.slope).toBeGreaterThan(0);
});

test("sampleTerrainAt reports an east-facing aspect when terrain rises to the west", () => {
  // Terrain rises 20 m moving west, so the downhill direction is east: aspect
  // should land near 90°. Elevation comes back as the cursor's literal value.
  const map = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 2000],
      [coordKey(6.88, 45.85 + 0.0001), 2000],
      [coordKey(6.88, 45.85 - 0.0001), 2000],
      [coordKey(6.88 + 0.0001, 45.85), 1990],
      [coordKey(6.88 - 0.0001, 45.85), 2010],
    ]),
  );

  const sample = sampleTerrainAt(map as MapLibreMap, [6.88, 45.85]);
  if (!sample) {
    throw new Error("expected a sample from east-tilting terrain");
  }

  expect(sample.elevation).toBe(2000);
  expect(sample.slope).toBeGreaterThan(0);
  // The cursor faces directly east; the gradient is purely along the x axis,
  // so the compass bearing matches the east cardinal within rounding noise.
  expect(sample.aspect).toBeCloseTo(90, 3);
});

test("sampleTerrainAt reads a rise of one meter per meter as 45°, on the ground's degree", () => {
  // The north and south neighbours sit the neighbour delta either side of the cursor, and the
  // sampler states that span on the ground, in the degree of the mean sphere every distance of
  // the package is measured on. Terrain rising one meter for every meter north across exactly
  // that span is a 45° slope facing south.
  const span = 2 * 0.0001 * METERS_PER_DEGREE_MEAN_SPHERE;
  const map = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 0],
      [coordKey(6.88, 45.85 + 0.0001), span / 2],
      [coordKey(6.88, 45.85 - 0.0001), -span / 2],
      [coordKey(6.88 + 0.0001, 45.85), 0],
      [coordKey(6.88 - 0.0001, 45.85), 0],
    ]),
  );

  const sample = sampleTerrainAt(map as MapLibreMap, [6.88, 45.85]);

  expect(sample?.slope).toBeCloseTo(45, 9);
  expect(sample?.aspect).toBeCloseTo(180, 9);
});

test("sampleTerrainAt holds its slope readings to the thousandth of a degree", () => {
  // 20 m of rise across the neighbour span at 45.85° N, first east to west and then south to
  // north. The figures hold to 0.001° whichever last digit the degree is rounded to, and move by
  // 0.03° if the sampler measured in the Web Mercator degree instead.
  const eastward = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 2000],
      [coordKey(6.88, 45.85 + 0.0001), 2000],
      [coordKey(6.88, 45.85 - 0.0001), 2000],
      [coordKey(6.88 + 0.0001, 45.85), 1990],
      [coordKey(6.88 - 0.0001, 45.85), 2010],
    ]),
  );
  const northward = fakeTerrainMap(
    new Map<string, number | null>([
      [coordKey(6.88, 45.85), 2000],
      [coordKey(6.88, 45.85 + 0.0001), 2010],
      [coordKey(6.88, 45.85 - 0.0001), 1990],
      [coordKey(6.88 + 0.0001, 45.85), 2000],
      [coordKey(6.88 - 0.0001, 45.85), 2000],
    ]),
  );

  expect(sampleTerrainAt(eastward as MapLibreMap, [6.88, 45.85])?.slope).toBeCloseTo(52.2416, 3);
  expect(sampleTerrainAt(northward as MapLibreMap, [6.88, 45.85])?.slope).toBeCloseTo(41.9657, 3);
});
