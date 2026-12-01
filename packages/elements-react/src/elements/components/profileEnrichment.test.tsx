// @vitest-environment happy-dom

import { cleanup, screen } from "@testing-library/react";
import type { Geometry, Position } from "geojson";
import { afterEach, describe, expect, test } from "vite-plus/test";

import {
  buildElevationSeries,
  placeOnCurve,
  profileDomain,
  type Waypoint,
} from "@mountaya/elements/profile";

import { mount, Profile } from "../../../test/itineraryFixture.js";

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** Up and over, so the curve has a sample at every place below. */
const ROUTE_COORDINATES: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
  [6, 45.004, 1300],
  [6, 45.005, 1150],
];
const route = line(ROUTE_COORDINATES);

/** The same itinerary as one authored leg, which is all these parts need. */
const LEGS = [{ geojson: route, id: "leg", name: "Leg" }];

/**
 * A checkpoint that offers services and publishes a cut-off, and a bare marker that does
 * neither. Two places is the smallest fixture that distinguishes "draws for the enriched one"
 * from "draws for every one".
 */
const PLACES: readonly Waypoint[] = [
  {
    details: {
      amenities: ["water", "hot-meal", "toilets"],
      timing: { cutoffAt: "2026-08-28T21:30:00Z" },
    },
    distance: 200,
    id: "checkpoint",
    name: "Refuge",
  },
  { distance: 450, id: "bare", name: "Col" },
];

afterEach(cleanup);

describe("ItineraryProfile.Amenities", () => {
  test("stacks one badge per service, and only over the places that declare any", async () => {
    await mount(<Profile legs={LEGS} places={PLACES} route={route} />);

    const layer = screen.getByLabelText("Services along the itinerary");
    const stacks = layer.querySelectorAll(".mtya-profile-amenity-stack");

    // One stack, not two: the bare marker declares nothing and gets no column of icons.
    expect(stacks).toHaveLength(1);
    expect(stacks[0]?.querySelectorAll(".mtya-profile-amenity")).toHaveLength(3);
  });

  test("names every service once on the stack rather than once per badge", async () => {
    // A screen reader announcing "water, hot meal, toilets" beats three separate images, and
    // the pin beside it already carries the place's name.
    await mount(<Profile legs={LEGS} places={PLACES} route={route} />);

    expect(screen.getByLabelText("Water, Hot meal, Toilets")).toBeTruthy();
  });

  test("counts the overflow rather than growing past the cap", async () => {
    // The stack grows UPWARD out of the frame, where there is nothing to clip it against.
    await mount(<Profile amenities={{ max: 2 }} legs={LEGS} places={PLACES} route={route} />);

    const stack = document.querySelector(".mtya-profile-amenity-stack");

    expect(stack?.querySelectorAll(".mtya-profile-amenity")).toHaveLength(2);
    expect(stack?.querySelector(".mtya-profile-amenity-more")?.textContent).toBe("+1");
  });

  test.each([
    ["a cap below zero", -1, 0, "+3"],
    ["a cap that is no number", Number.NaN, 0, "+3"],
    ["a fractional cap, rounded down", 1.9, 1, "+2"],
    ["a cap of zero", 0, 0, "+3"],
  ] as const)("reads %s as a count of badges", async (_name, max, badges, counted) => {
    // `slice` reads a negative end from the list's tail: three services and a cap of -1 drew
    // two badges and counted one, where no badge fits and all three are to be counted.
    await mount(<Profile amenities={{ max }} legs={LEGS} places={PLACES} route={route} />);

    const stack = document.querySelector(".mtya-profile-amenity-stack");

    expect(stack?.querySelectorAll(".mtya-profile-amenity")).toHaveLength(badges);
    expect(stack?.querySelector(".mtya-profile-amenity-more")?.textContent).toBe(counted);
  });

  test("names a service called after an inherited property by its own name", async () => {
    // The services are an open list of wire strings, and a bare index into the names reads
    // `constructor` off the prototype: a function where the badge expects a word.
    await mount(
      <Profile
        legs={LEGS}
        places={[{ details: { amenities: ["constructor"] }, distance: 200, id: "a", name: "A" }]}
        route={route}
      />,
    );

    expect(screen.getByLabelText("constructor")).toBeTruthy();
  });

  test("draws nothing at all for an itinerary whose places declare no services", async () => {
    // The data is the switch, which is what lets the layer default on: an itinerary with no
    // services draws no layer.
    await mount(<Profile legs={LEGS} places={[PLACES[1] as Waypoint]} route={route} />);

    expect(screen.queryByLabelText("Services along the itinerary")).toBeNull();
  });

  test("is suppressed by an explicit false even when the data is there", async () => {
    await mount(<Profile amenities={false} legs={LEGS} places={PLACES} route={route} />);

    expect(screen.queryByLabelText("Services along the itinerary")).toBeNull();
  });
});

describe("ItineraryProfile.Cutoffs", () => {
  test("marks each published cut-off, one line per place that publishes one", async () => {
    // One of the two places publishes a cut-off; a layer holding two marks would mean the
    // element was drawing a line for a place that never set one.
    await mount(
      <Profile formatCutoffAt={() => "21:30"} legs={LEGS} places={PLACES} route={route} />,
    );

    const layer = screen.getByLabelText("Cut-off times");

    expect(layer.querySelectorAll(".mtya-profile-cutoff")).toHaveLength(1);
    expect(layer.textContent).toContain("21:30");
  });

  test("prints the instant through the formatter the caller supplies", async () => {
    const places: readonly Waypoint[] = [
      {
        details: { timing: { cutoffAt: "2026-08-28T21:30:00Z" } },
        distance: 200,
        id: "checkpoint",
        name: "Refuge",
      },
    ];

    await mount(
      <Profile formatCutoffAt={() => "21:30"} legs={LEGS} places={places} route={route} />,
    );

    expect(screen.getByLabelText("Cut-off times").textContent).toContain("21:30");
  });

  test("draws no mark for an instant it cannot format", async () => {
    // A line with no readable label is a mark a reader cannot read.
    const places: readonly Waypoint[] = [
      {
        details: { timing: { cutoffAt: "2026-08-28T21:30:00Z" } },
        distance: 200,
        id: "checkpoint",
        name: "Refuge",
      },
    ];

    await mount(<Profile legs={LEGS} places={places} route={route} />);

    expect(screen.queryByLabelText("Cut-off times")).toBeNull();
  });

  test("draws the cut-offs exactly when a formatter is given", async () => {
    // The formatter is the switch: an instant needs a time zone, which is the application's, so
    // a profile that cannot print a cut-off mounts no layer for it.
    await mount(<Profile legs={LEGS} places={PLACES} route={route} />);

    expect(screen.queryByLabelText("Cut-off times")).toBeNull();

    cleanup();

    await mount(
      <Profile formatCutoffAt={() => "21:30"} legs={LEGS} places={PLACES} route={route} />,
    );

    expect(screen.getByLabelText("Cut-off times")).toBeTruthy();
  });
});

describe("placeOnCurve cut-offs", () => {
  const series = buildElevationSeries(route);
  const domain = profileDomain(series);
  const range = { from: 0, to: series.totalDistance };

  test("places a cut-off with no elevation sample under it, where its pin would be dropped", () => {
    // The asymmetry is deliberate and is the reason cut-offs are collected separately from
    // pins: a mark on the distance axis needs no height, so a cut-off still draws on a 2D
    // itinerary. A pin pinned to the floor of a chart it is not on would be a lie.
    const flat = line([
      [6, 45.0],
      [6, 45.005],
    ]);
    const flatSeries = buildElevationSeries(flat);

    const placed = placeOnCurve({
      domain: profileDomain(flatSeries),
      geojson: flat,
      range: { from: 0, to: flatSeries.totalDistance },
      series: flatSeries,
      waypoints: [
        {
          details: { timing: { cutoffAt: "2026-08-28T21:30:00Z" } },
          distance: 100,
          id: "checkpoint",
          name: "Refuge",
        },
      ],
    });

    expect(placed.cutoffs).toHaveLength(1);
    expect(placed.cutoffs[0]?.name).toBe("Refuge");
  });

  test("carries the instant through rather than spelling it", () => {
    // How it should read depends on a time zone this module does not know, so it hands the
    // renderer the value and lets the caller's formatter decide.
    const placed = placeOnCurve({
      domain,
      geojson: route,
      range,
      series,
      waypoints: [
        {
          details: { timing: { cutoffAt: "2026-08-28T21:30:00Z" } },
          distance: 200,
          id: "checkpoint",
        },
      ],
    });

    expect(placed.cutoffs[0]).toMatchObject({ cutoffAt: "2026-08-28T21:30:00Z" });
  });

  test("collects no cut-off from a waypoint that publishes none", () => {
    const placed = placeOnCurve({
      domain,
      geojson: route,
      range,
      series,
      waypoints: [
        { details: { amenities: ["water"] }, distance: 200, id: "checkpoint", name: "Refuge" },
      ],
    });

    expect(placed.cutoffs).toHaveLength(0);
    expect(placed.pins[0]?.details?.amenities).toEqual(["water"]);
  });

  test("carries the altitude and distance a badge stack and a table row read", () => {
    const placed = placeOnCurve({ domain, geojson: route, range, series, waypoints: PLACES });
    const pin = placed.pins[0];

    expect(pin?.distance).toBeCloseTo(200, 0);
    expect(pin?.altitude).toBeGreaterThan(1000);
  });
});
