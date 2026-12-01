import type { Geometry, Position } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import { placeOnCurve } from "./curvePlacement.js";
import { buildElevationSeries } from "./elevation.js";
import { profileDomain, profileX, profileY } from "./scale.js";
import type { Waypoint } from "./sections.js";

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** Due north, a vertex about every 111 m, up 100 m then 150 m then 150 m. */
const route = line([
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
]);

const series = buildElevationSeries(route);
const domain = profileDomain(series);
const whole = { from: 0, to: series.totalDistance };

const place = (waypoints: readonly Waypoint[], range = whole) =>
  placeOnCurve({ domain, geojson: route, range, series, waypoints });

describe("placeOnCurve", () => {
  it("sets a pin on the curve between two samples, not at the height of the nearer one", () => {
    // 300 m along stands between the samples at 1,250 m and 1,400 m of altitude, nearer the
    // second. The curve is the straight line between them, and a pin at the nearer sample's
    // height floats 45 m above the stroke it is drawn over.
    const [, , before, after] = series.points;
    const ratio =
      (300 - (before?.distance ?? 0)) / ((after?.distance ?? 0) - (before?.distance ?? 0));
    const altitude = 1250 + 150 * ratio;
    const { dividers, pins } = place([{ distance: 300, id: "hut", name: "Hut" }]);

    expect(pins[0]?.altitude).toBeCloseTo(altitude, 6);
    expect(pins[0]?.y).toBeCloseTo(profileY(altitude, domain), 6);
    // The drop line's far end meets the pin.
    expect(dividers[0]?.y).toBeCloseTo(profileY(altitude, domain), 6);
  });

  it("sets a pin that stands on a sample at that sample's own height", () => {
    const sample = series.points[2];
    const { pins } = place([{ distance: sample?.distance ?? 0, id: "col", name: "Col" }]);

    expect(pins[0]?.altitude).toBe(1250);
    expect(pins[0]?.x).toBe(profileX(sample?.distance ?? 0, series.totalDistance, whole));
  });

  it("hands each renderer the waypoints it draws", () => {
    const { cutoffs, dividers, pins, placed } = place([
      { distance: 100, id: "start", name: "Start", pin: false },
      { distance: 200, id: "water" },
      {
        details: { timing: { cutoffAt: "2026-08-29T10:30:00Z" } },
        distance: 300,
        id: "gate",
        name: "Gate",
      },
    ]);

    expect(placed.map((entry) => entry.waypoint.id)).toEqual(["start", "water", "gate"]);
    expect(pins.map((pin) => pin.id)).toEqual(["water", "gate"]);
    expect(dividers.map((divider) => divider.id)).toEqual(["start", "gate"]);
    expect(cutoffs).toEqual([
      {
        cutoffAt: "2026-08-29T10:30:00Z",
        distance: 300,
        id: "gate",
        key: "gate#0",
        name: "Gate",
        x: profileX(300, series.totalDistance, whole),
      },
    ]);
  });

  it("leaves out what stands outside the window, and still lists it as placed", () => {
    const { dividers, pins, placed } = place(
      [
        { distance: 50, id: "before", name: "Before" },
        { distance: 200, id: "inside", name: "Inside" },
        { distance: 320, id: "after", name: "After" },
      ],
      { from: 100, to: 300 },
    );

    expect(placed).toHaveLength(3);
    expect(pins.map((pin) => pin.id)).toEqual(["inside"]);
    expect(dividers.map((divider) => divider.id)).toEqual(["inside"]);
  });

  it("draws a cut-off and a divider on an itinerary with no elevation, and no pin", () => {
    const flat = line([
      [6, 45.0],
      [6, 45.003],
    ]);
    const flatSeries = buildElevationSeries(flat);
    const { cutoffs, dividers, pins } = placeOnCurve({
      domain: profileDomain(flatSeries),
      geojson: flat,
      range: { from: 0, to: flatSeries.totalDistance },
      series: flatSeries,
      waypoints: [
        {
          details: { timing: { cutoffAt: "2026-08-29T10:30:00Z" } },
          distance: 100,
          id: "gate",
          name: "Gate",
        },
      ],
    });

    expect(pins).toEqual([]);
    expect(dividers[0]?.y).toBeNull();
    expect(cutoffs).toHaveLength(1);
  });
});
