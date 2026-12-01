import { expect, test } from "vite-plus/test";

import { formatLngLat } from "./formatLngLat.js";

/**
 * The formatter has one job and two ways to get it wrong: reading the tuple in the order it is
 * stored rather than the order it is spoken, and rendering a minus sign where a reader expects a
 * hemisphere. Both are silent: the string looks like a coordinate either way.
 */
test("reads the [lng, lat] tuple back latitude first", () => {
  // Stored in GeoJSON order, which is the order the routing upstreams take. Spoken the other
  // way round, which is the order a person reads one in: Chamonix at 6°E 45°N would
  // otherwise be printed as a place in Somalia.
  expect(formatLngLat([6.12, 45.9])).toBe("45.9000°N 6.1200°E");
});

test("states the hemisphere rather than a sign", () => {
  expect(formatLngLat([-70.6693, -33.4489])).toBe("33.4489°S 70.6693°W");
  expect(formatLngLat([0, 0])).toBe("0.0000°N 0.0000°E");
});

test("chooses the hemisphere of the figure as printed, so a point that prints as zero is not south", () => {
  // A meter south of the equator and a meter west of Greenwich both print as 0.0000, and zero
  // is on neither side: the hemisphere of the value before rounding would read 0.0000°S.
  expect(formatLngLat([6, -0.00001])).toBe("0.0000°N 6.0000°E");
  expect(formatLngLat([-0.00004, 45])).toBe("45.0000°N 0.0000°E");
  // The first figure that prints as more than zero keeps its side.
  expect(formatLngLat([-0.00006, -0.00006])).toBe("0.0001°S 0.0001°W");
});

test("fixes four decimals, which is about eleven meters", () => {
  // Fine enough to recognise a place, coarse enough to stay readable in a narrow panel. A
  // value that would print shorter is padded rather than trimmed, so a column of them aligns.
  expect(formatLngLat([6.1, 45.5])).toBe("45.5000°N 6.1000°E");
  expect(formatLngLat([6.123456789, 45.987654321])).toBe("45.9877°N 6.1235°E");
});

test("reads a longitude a map counted past the antimeridian as the meridian it names", () => {
  // A map panned across the line keeps counting, so its centre reads 197.5 where the place is
  // 162.5 degrees west. Printed as written, it reads `197.5000°E`, which names no meridian.
  expect(formatLngLat([197.5, 45])).toBe("45.0000°N 162.5000°W");
  expect(formatLngLat([-190, 0])).toBe("0.0000°N 170.0000°E");
  // Any number of turns away.
  expect(formatLngLat([546.12, 45.9])).toBe("45.9000°N 173.8800°W");
  expect(formatLngLat([-366.12, 45.9])).toBe("45.9000°N 6.1200°W");
});

test("prints a longitude within the range as it is written, the antimeridian on either side", () => {
  expect(formatLngLat([180, 0])).toBe("0.0000°N 180.0000°E");
  expect(formatLngLat([-180, 0])).toBe("0.0000°N 180.0000°W");
  expect(formatLngLat([179.99996, 0])).toBe("0.0000°N 180.0000°E");
});

test("prints nothing for a position that names no place", () => {
  expect(formatLngLat([6.8652] as unknown as [number, number])).toBeNull();
  expect(formatLngLat([Number.POSITIVE_INFINITY, 45.9237])).toBeNull();
  expect(formatLngLat([6.8652, Number.NaN])).toBeNull();
});
