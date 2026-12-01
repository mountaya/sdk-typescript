import { describe, expect, test } from "vite-plus/test";

import { cameraForBounds } from "./fit.js";

/** A valley, 0.15 degrees wide and 0.1 high. */
const valley: [number, number, number, number] = [6.8, 45.8, 6.95, 45.9];

/** The zoom window a map is built with when it is given none. */
const unbounded = { max: 22, min: -2 };

describe("cameraForBounds", () => {
  test("frames a box at the highest zoom its projection fits the canvas less its padding", () => {
    const camera = cameraForBounds(valley, {
      canvas: [800, 600],
      maxZoom: 15,
      padding: 48,
      window: unbounded,
    });

    // The height binds: 504 pixels over the projected 0.1 degrees of latitude at 45.85.
    expect(camera?.zoom).toBeCloseTo(11.269_337_026_503, 9);
    expect(camera?.center[0]).toBeCloseTo(6.875, 9);
    // The projected middle lies north of the arithmetic one, where a degree is drawn taller.
    expect(camera?.center[1]).toBeCloseTo(45.850_022_473_736, 9);
    expect(camera?.bearing).toBe(0);
  });

  test("frames closer with no padding", () => {
    const camera = cameraForBounds(valley, { canvas: [800, 600], window: unbounded });

    expect(camera?.zoom).toBeCloseTo(11.520_875_793_499, 9);
  });

  test("holds the zoom under the fit's ceiling, and under the window's where it is lower", () => {
    const hut: [number, number, number, number] = [6.864, 45.828, 6.866, 45.8295];

    expect(
      cameraForBounds(hut, { canvas: [800, 600], maxZoom: 15, padding: 20, window: unbounded })
        ?.zoom,
    ).toBe(15);
    expect(
      cameraForBounds(hut, {
        canvas: [800, 600],
        maxZoom: 20,
        padding: 10,
        window: { max: 16, min: -2 },
      })?.zoom,
    ).toBe(16);
  });

  test("frames a box of one point at the ceiling, on the point", () => {
    const camera = cameraForBounds([6.86, 45.83, 6.86, 45.83], {
      canvas: [800, 600],
      window: { max: 18, min: -2 },
    });

    expect(camera?.zoom).toBe(18);
    expect(camera?.center[0]).toBeCloseTo(6.86, 9);
    expect(camera?.center[1]).toBeCloseTo(45.83, 9);
  });

  test("holds a box too wide for the window at its floor, centred on its projected middle", () => {
    const camera = cameraForBounds([-10, 35, 30, 60], {
      canvas: [400, 300],
      window: { max: 22, min: 6 },
    });

    expect(camera?.zoom).toBe(6);
    expect(camera?.center[0]).toBeCloseTo(10, 9);
    expect(camera?.center[1]).toBeCloseTo(49.040_931_781_425, 9);
  });

  test("moves the centre by half the difference of opposite paddings, at the zoom it lands at", () => {
    const camera = cameraForBounds(valley, {
      canvas: [1000, 600],
      maxZoom: 16,
      padding: { bottom: 200, left: 300, right: 20, top: 20 },
      window: unbounded,
    });

    expect(camera?.zoom).toBeCloseTo(10.861_912_711_334, 9);
    // West of the middle, for the wider inset on the left, and north of it for the bottom's.
    expect(camera?.center[0]).toBeCloseTo(6.822_106_897_827, 9);
    expect(camera?.center[1]).toBeCloseTo(45.826_333_220_768, 9);
  });

  test("frames a box across the antimeridian across it, with its centre past the line", () => {
    const camera = cameraForBounds([179.8, -17, 180.1, -16], {
      canvas: [800, 600],
      window: unbounded,
    });

    expect(camera?.center[0]).toBeCloseTo(179.95, 9);
    expect(camera?.zoom).toBeCloseTo(8.659_981_770_471, 9);
  });

  test("frames nothing where the padding leaves the canvas no room", () => {
    expect(
      cameraForBounds(valley, { canvas: [80, 60], padding: 40, window: unbounded }),
    ).toBeNull();
  });
});
