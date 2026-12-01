import type { Position } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import { haversineMeters } from "../../geo/rules/geodesy.js";
import { readItineraryRoute, WAYPOINT_REACH_METERS } from "./itineraryRoute.js";

/** A REST step, as a directions segment writes one. */
const step = (
  type: string,
  from: number,
  to: number,
  name: string | null,
  distance = 900,
  duration: number | null = 600,
): RestSchema.ItineraryDirectionsStep =>
  ({
    distance,
    duration,
    exit_number: null,
    from_index: from,
    name,
    to_index: to,
    type,
  }) as RestSchema.ItineraryDirectionsStep;

/**
 * A REST segment holding `line`, wrapped as the wire wraps a segment's geometry. The members the
 * rule reads are the ones written; the rest of the wire's shape is no part of the case.
 */
const segment = (
  position: number,
  line: readonly Position[] | null,
  steps: readonly RestSchema.ItineraryDirectionsStep[] | null,
  duration: number | null,
): RestSchema.ItinerarySegment =>
  ({
    duration,
    geojson:
      line === null
        ? null
        : {
            geometries: [
              { coordinates: line, type: "LineString" },
              { coordinates: [line[0], line.at(-1)], type: "MultiPoint" },
            ],
            type: "GeometryCollection",
          },
    id: `segment-${position}`,
    mode: "directions",
    position,
    steps,
  }) as unknown as RestSchema.ItinerarySegment;

/** A REST waypoint at `at`, named `name`. */
const waypoint = (
  position: number,
  name: string | null,
  at: Position | null,
): RestSchema.ItineraryWaypoint =>
  ({
    geojson: at === null ? null : { coordinates: at, type: "Point" },
    id: `waypoint-${position}`,
    mode: "poi",
    name,
    position,
  }) as unknown as RestSchema.ItineraryWaypoint;

const first: Position[] = [
  [6.8652, 45.9237],
  [6.8752, 45.9287],
  [6.8852, 45.9337],
];
const second: Position[] = [
  [6.8852, 45.9337],
  [6.8952, 45.9387],
  [6.9052, 45.9437],
];

describe("readItineraryRoute", () => {
  it("joins two segments on the vertex they share, the arrival between them said as a waypoint", () => {
    const route = readItineraryRoute(
      [
        segment(
          0,
          first,
          [step("depart", 0, 1, "Route des Chavants"), step("goal", 1, 2, "-", 0, 0)],
          1290,
        ),
        segment(
          1,
          second,
          [step("depart", 0, 1, "Chemin du Lac"), step("goal", 1, 2, "", 0, 0)],
          1310,
        ),
      ],
      [waypoint(0, "Refuge de Bellachat", [6.8852, 45.9337])],
    );

    expect(route?.duration).toBe(2600);
    expect(route?.line).toEqual([...first, ...second.slice(1)]);
    expect(
      route?.steps.map(({ fromIndex, maneuver, name, toIndex }) => [
        maneuver,
        name,
        fromIndex,
        toIndex,
      ]),
    ).toEqual([
      ["depart", "Route des Chavants", 0, 1],
      ["waypoint", "Refuge de Bellachat", 1, 2],
      ["depart", "Chemin du Lac", 2, 3],
      ["goal", null, 3, 4],
    ]);
  });

  it("folds a departure naming no way into the waypoint before it, figures summed", () => {
    const route = readItineraryRoute(
      [
        segment(
          0,
          first,
          [step("depart", 0, 2, "Route des Chavants"), step("goal", 2, 2, null, 0, 0)],
          null,
        ),
        segment(
          1,
          second,
          [step("depart", 0, 2, "-", 910, 655), step("goal", 2, 2, null, 0, 0)],
          null,
        ),
      ],
      [],
    );

    expect(route?.steps[1]).toEqual({
      distance: 910,
      duration: 655,
      exitNumber: null,
      fromIndex: 2,
      maneuver: "waypoint",
      name: null,
      toIndex: 4,
    });
    // A segment holding a line that states no duration leaves the route none.
    expect(route?.duration).toBeNull();
  });

  it("joins the segments in a stable chain order, and reaches back across a gap", () => {
    const away: Position[] = [
      [6.8862, 45.9337],
      [6.9052, 45.9437],
    ];
    const route = readItineraryRoute(
      [segment(1, away, null, 700), segment(0, first, null, 1290), segment(0, null, null, 999)],
      [],
    );

    // A segment holding no line is passed over with its duration, and a line that starts away from
    // the one before it keeps its first vertex: its departure reaches back to the joint, and,
    // naming no way, is folded into the waypoint there.
    expect(route?.duration).toBe(1990);
    expect(route?.line).toEqual([...first, ...away]);
    expect(
      route?.steps.map(({ fromIndex, maneuver, toIndex }) => [maneuver, fromIndex, toIndex]),
    ).toEqual([
      ["depart", 0, 2],
      ["waypoint", 2, 4],
      ["goal", 4, 4],
    ]);
  });

  it("names a waypoint by the nearest named one within reach of where its segment ends", () => {
    const joint = first[2] ?? [];
    const near: Position = [6.8852, 45.9339];
    const nearer: Position = [6.8852, 45.9338];
    const beyond: Position = [6.8852, 45.9343];

    expect(haversineMeters(beyond, joint)).toBeGreaterThan(WAYPOINT_REACH_METERS);

    const named = (waypoints: readonly RestSchema.ItineraryWaypoint[]): string | null =>
      readItineraryRoute(
        [segment(0, first, null, 1), segment(1, second, null, 1)],
        waypoints,
      )?.steps.find(({ maneuver }) => maneuver === "waypoint")?.name ?? null;

    expect(named([waypoint(0, "Croix", near), waypoint(1, "Refuge", nearer)])).toBe("Refuge");
    expect(named([waypoint(1, "Source", joint), waypoint(0, "Refuge", joint)])).toBe("Refuge");
    expect(named([waypoint(0, "Refuge", beyond)])).toBeNull();
    expect(
      named([waypoint(0, null, joint), waypoint(1, "-", joint), waypoint(2, "Lac", null)]),
    ).toBeNull();
  });

  it("is no route where no segment holds a line", () => {
    expect(readItineraryRoute([], [])).toBeNull();
    expect(
      readItineraryRoute([segment(0, null, null, 600), segment(1, [], null, 600)], []),
    ).toBeNull();
  });
});
