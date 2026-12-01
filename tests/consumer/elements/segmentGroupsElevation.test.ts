/**
 * The published elevation derivations over a GROUPED itinerary.
 *
 * A group is how an itinerary carries its alternatives, and the figures a group reports have to
 * agree with the ones its segments report individually. `applySegmentGroups` ships on
 * `@mountaya/elements/data` and the elevation walk on `@mountaya/elements/profile`, so the
 * pairing belongs to neither entry's own suite, which is why it is stated from outside both.
 *
 * `applySegmentGroups` rebases every analysis entry's `from_index`/`to_index` onto the
 * concatenated coordinate array, and the only reason those indices matter is that the band
 * walk reads them. What this adds is not a second copy of either suite: it feeds them
 * `ItinerarySegment` and `ItinerarySegmentGroup` as `@mountaya/client` publishes them, where
 * each entry's own suite builds fixtures from the types it declares. A field that means one
 * thing in the contract and another in the shape the studio actually holds is invisible to a
 * suite that never sees both.
 *
 * The failure being guarded is silent. A rebase that dropped its offset would paint every
 * member's bands back over the first member's stretch of the axis, and a profile that is
 * merely wrong renders exactly as confidently as one that is right.
 */

import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItinerarySegmentGroup, ItineraryWaypoint } from "@mountaya/client";
import { applySegmentGroups, SEGMENT_GROUP_ID_PREFIX } from "@mountaya/elements/data";
import { buildElevationPoints, buildInfoBands, projectWaypoints } from "@mountaya/elements/profile";

/** segment builds a persisted segment carrying one 3D LineString: the shape the walk reads. */
const segment = (
  id: string,
  coordinates: number[][],
  overrides: Partial<ItinerarySegment> = {},
): ItinerarySegment =>
  ({
    altitude_max: 200,
    altitude_min: 100,
    ascent: 10,
    color: "#111111",
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    descent: 5,
    description: null,
    distance: 1000,
    duration: 600,
    geojson: { geometries: [{ coordinates, type: "LineString" }], type: "GeometryCollection" },
    gradient_max: 12,
    gradient_min: -8,
    group_id: null,
    id,
    itinerary_id: "itinerary-1",
    mode: "directions",
    name: `Segment ${id}`,
    position: 0,
    revision: 1,
    speed: 4,
    start_at: null,
    ...overrides,
  }) as ItinerarySegment;

/** group builds a segment group with the display fields the collapse overrides. */
const group = (id: string): ItinerarySegmentGroup =>
  ({
    color: "#ff0000",
    created_at: new Date("2026-01-02T00:00:00Z"),
    created_by: { id: "user-1" },
    id,
    itinerary_id: "itinerary-1",
    name: "Day 1",
    revision: 1,
    speed: 3,
  }) as ItinerarySegmentGroup;

/** A three-segment chain whose last two share a group, each carrying three vertices. */
const grouped: ItinerarySegment[] = [
  segment("a", [
    [6, 46, 1000],
    [6.001, 46, 1010],
    [6.002, 46, 1020],
  ]),
  segment(
    "b",
    [
      [6.002, 46, 1020],
      [6.003, 46, 1030],
      [6.004, 46, 1040],
    ],
    { group_id: "g1" },
  ),
  segment(
    "c",
    [
      [6.004, 46, 1040],
      [6.005, 46, 1050],
      [6.006, 46, 1060],
    ],
    { group_id: "g1" },
  ),
];

const groups = [group("g1")];

test("the rebased bands land on the same distance axis as the ungrouped chain", () => {
  const analysed = grouped.map((entry) =>
    entry.group_id === null
      ? entry
      : ({
          ...entry,
          surface_info: [{ from_index: 0, to_index: 2, value: entry.id }],
        } as ItinerarySegment),
  );

  const before = buildInfoBands(analysed, (entry) => entry.surface_info);
  const after = buildInfoBands(applySegmentGroups(analysed, groups), (entry) => entry.surface_info);

  expect(after).toEqual(before);
});

test("the collapsed run plots the same elevation samples under one series id", () => {
  const before = buildElevationPoints(grouped);
  const after = buildElevationPoints(applySegmentGroups(grouped, groups));

  expect(after.map((point) => point.distanceKm)).toEqual(before.map((point) => point.distanceKm));
  expect(new Set(after.map((point) => point.segmentId))).toEqual(
    new Set(["a", `${SEGMENT_GROUP_ID_PREFIX}g1`]),
  );
});

test("waypoints project onto the collapsed run at the same distance as before", () => {
  const waypoints = [
    {
      geojson: {
        geometries: [{ coordinates: [6.005, 46], type: "Point" }],
        type: "GeometryCollection",
      },
      id: "waypoint-1",
    } as ItineraryWaypoint,
  ];

  expect(projectWaypoints(applySegmentGroups(grouped, groups), waypoints)).toEqual(
    projectWaypoints(grouped, waypoints),
  );
});
