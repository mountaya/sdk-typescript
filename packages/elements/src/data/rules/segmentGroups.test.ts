import type { LineString } from "geojson";
import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItinerarySegmentGroup } from "./itinerary.js";
import {
  applySegmentGroups,
  groupIdForSegment,
  SEGMENT_GROUP_ID_PREFIX,
  segmentGroupOptionId,
  segmentIdsForOption,
} from "./segmentGroups.js";

/**
 * segment builds a persisted segment carrying a single 3D LineString, the shape the
 * profile reads: `[lng, lat, elevation]` triples so the elevation walk yields points,
 * with the metrics the summary folds.
 */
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
const group = (id: string, overrides: Partial<ItinerarySegmentGroup> = {}): ItinerarySegmentGroup =>
  ({
    color: "#ff0000",
    created_at: new Date("2026-01-02T00:00:00Z"),
    created_by: { id: "user-1" },
    id,
    itinerary_id: "itinerary-1",
    name: "Day 1",
    revision: 1,
    speed: 3,
    ...overrides,
  }) as ItinerarySegmentGroup;

/** A three-segment chain whose middle two share a group, each carrying three vertices. */
const first = segment("a", [
  [6, 46, 1000],
  [6.001, 46, 1010],
  [6.002, 46, 1020],
]);
const second = segment(
  "b",
  [
    [6.002, 46, 1020],
    [6.003, 46, 1030],
    [6.004, 46, 1040],
  ],
  { group_id: "g1", position: 1 },
);
const third = segment(
  "c",
  [
    [6.004, 46, 1040],
    [6.005, 46, 1050],
    [6.006, 46, 1060],
  ],
  { group_id: "g1", position: 2 },
);
const grouped = [first, second, third];
const groups = [group("g1")];

test("applySegmentGroups returns the input array by reference when there are no groups", () => {
  // The overwhelmingly common case must cost nothing at all: not a copy, not a walk.
  expect(applySegmentGroups(grouped, [])).toBe(grouped);
});

test("applySegmentGroups returns the input array by reference when no segment is a member", () => {
  const ungrouped = [first, segment("b", [[6, 46]]), segment("c", [[6.001, 46]])];

  expect(applySegmentGroups(ungrouped, groups)).toBe(ungrouped);
});

test("applySegmentGroups passes a non-member through by reference", () => {
  const projected = applySegmentGroups(grouped, groups);

  // Downstream rows memoize per segment, so an untouched entry must keep identity.
  expect(projected[0]).toBe(first);
});

test("applySegmentGroups collapses a run into one entry at the head member's place", () => {
  const projected = applySegmentGroups(grouped, groups);

  expect(projected).toHaveLength(2);
  expect(projected[1]?.id).toBe(`${SEGMENT_GROUP_ID_PREFIX}g1`);
  expect(projected[1]?.name).toBe("Day 1");
  expect(projected[1]?.color).toBe("#ff0000");
  expect(projected[1]?.speed).toBe(3);
  expect(projected[1]?.position).toBe(1);
});

test("applySegmentGroups sums the run's metrics and spans its extremes", () => {
  const wide = [
    first,
    segment("b", [[6, 46, 1]], { altitude_max: 900, gradient_max: 4, group_id: "g1" }),
    segment("c", [[6.001, 46, 2]], { altitude_min: 20, gradient_min: -30, group_id: "g1" }),
  ];

  const collapsed = applySegmentGroups(wide, groups)[1];

  expect(collapsed?.distance).toBe(2000);
  expect(collapsed?.duration).toBe(1200);
  expect(collapsed?.ascent).toBe(20);
  expect(collapsed?.descent).toBe(10);
  expect(collapsed?.altitude_max).toBe(900);
  expect(collapsed?.altitude_min).toBe(20);
  expect(collapsed?.gradient_max).toBe(12);
  expect(collapsed?.gradient_min).toBe(-30);
});

test("applySegmentGroups keeps a metric null when no member carries it", () => {
  const blank = [
    segment("b", [[6, 46]], { ascent: null, group_id: "g1" }),
    segment("c", [[6.001, 46]], { ascent: null, group_id: "g1" }),
  ];

  expect(applySegmentGroups(blank, groups)[0]?.ascent).toBeNull();
});

test("applySegmentGroups rebases the analysis indices onto the concatenated coordinates", () => {
  const analysed = [
    segment(
      "b",
      [
        [6, 46, 1000],
        [6.001, 46, 1010],
        [6.002, 46, 1020],
      ],
      {
        group_id: "g1",
        surface_info: [{ from_index: 0, to_index: 2, value: "paved" }],
        trail_difficulty_info: [{ from_index: 0, to_index: 2, value: "hiking" }],
      },
    ),
    segment(
      "c",
      [
        [6.002, 46, 1020],
        [6.003, 46, 1030],
        [6.004, 46, 1040],
      ],
      {
        group_id: "g1",
        surface_info: [{ from_index: 0, to_index: 2, value: "gravel" }],
        trail_difficulty_info: [{ from_index: 0, to_index: 2, value: "mountain-hiking" }],
      },
    ),
  ] as ItinerarySegment[];

  const collapsed = applySegmentGroups(analysed, groups)[0];

  // The second member's entry must be offset by the three coordinates the first
  // contributed; without the rebase it would paint back over the first's stretch.
  expect(collapsed?.surface_info).toEqual([
    { from_index: 0, to_index: 2, value: "paved" },
    { from_index: 3, to_index: 5, value: "gravel" },
  ]);

  // Every analysis array rebases the same way: a new one that misses the offset
  // would be invisible here unless it is asserted alongside the others.
  expect(collapsed?.trail_difficulty_info).toEqual([
    { from_index: 0, to_index: 2, value: "hiking" },
    { from_index: 3, to_index: 5, value: "mountain-hiking" },
  ]);
});

test("applySegmentGroups rebases road access and leaves out a member that states none", () => {
  const coordinates = [
    [6, 46, 1000],
    [6.001, 46, 1010],
    [6.002, 46, 1020],
  ];
  const restricted = [
    segment("b", coordinates, {
      group_id: "g1",
      road_access_info: [{ from_index: 0, to_index: 1, values: ["private"] }],
    }),
    segment("c", coordinates, { group_id: "g1", road_access_info: null }),
    segment("d", coordinates, {
      group_id: "g1",
      road_access_info: [{ from_index: 1, to_index: 2, values: ["destination", "permissive"] }],
    }),
  ];

  // The third member is offset by the six coordinates the first two contributed, the second
  // included although it states no road access.
  expect(applySegmentGroups(restricted, groups)[0]?.road_access_info).toEqual([
    { from_index: 0, to_index: 1, values: ["private"] },
    { from_index: 7, to_index: 8, values: ["destination", "permissive"] },
  ]);
});

test("applySegmentGroups keeps road access null only where no member states it", () => {
  const coordinates = [
    [6, 46, 1000],
    [6.001, 46, 1010],
  ];
  const unanalysed = [
    segment("b", coordinates, { group_id: "g1", road_access_info: null }),
    segment("c", coordinates, { group_id: "g1", road_access_info: null }),
  ];
  const analysed = [
    segment("b", coordinates, { group_id: "g1", road_access_info: null }),
    segment("c", coordinates, { group_id: "g1", road_access_info: [] }),
  ];

  expect(applySegmentGroups(unanalysed, groups)[0]?.road_access_info).toBeNull();
  expect(applySegmentGroups(analysed, groups)[0]?.road_access_info).toEqual([]);
});

// The assertions that run a collapsed chain back through the kilometer-based band walk live
// in the platform's own suite, because they hold both halves against the platform's own
// generated wire types rather than the ones declared here. The walk itself ships in
// `profile/rules/elevation.ts`, and the `haversineKm` docblock in
// `profile/rules/routeProfile.ts` says why kilometers are its unit. Here the projection is
// tested on its own terms, by the indices it actually rebases.

test("applySegmentGroups skips a group the chain has no member for", () => {
  const projected = applySegmentGroups([first], [group("g1"), group("g2")]);

  expect(projected).toBe(projected);
  expect(projected.map((entry) => entry.id)).toEqual(["a"]);
});

test("applySegmentGroups ignores a membership pointing at a group that is not present", () => {
  const orphaned = [segment("b", [[6, 46]], { group_id: "gone" })];

  expect(applySegmentGroups(orphaned, groups)).toBe(orphaned);
});

test("applySegmentGroups concatenates only the leaf lines, dropping a routed via cloud", () => {
  const routed = [
    segment(
      "b",
      [
        [6, 46, 1],
        [6.001, 46, 2],
      ],
      {
        geojson: {
          geometries: [
            {
              coordinates: [
                [6, 46, 1],
                [6.001, 46, 2],
              ],
              type: "LineString",
            },
            { coordinates: [[6, 46]], type: "MultiPoint" },
          ],
          type: "GeometryCollection",
        },
        group_id: "g1",
      },
    ),
    segment(
      "c",
      [
        [6.001, 46, 2],
        [6.002, 46, 3],
      ],
      { group_id: "g1" },
    ),
  ];

  const geometry = applySegmentGroups(routed, groups)[0]?.geojson;

  expect(geometry?.type).toBe("GeometryCollection");
  expect(
    geometry?.type === "GeometryCollection" ? geometry.geometries.map((leaf) => leaf.type) : [],
  ).toEqual(["LineString", "LineString"]);
  expect(
    geometry?.type === "GeometryCollection"
      ? (geometry.geometries[0] as LineString).coordinates
      : [],
  ).toHaveLength(2);
});

test("applySegmentGroups keeps every line a member holds, a MultiLineString's included, and rebases on them", () => {
  const tracked = [
    segment("b", [], {
      geojson: {
        geometries: [
          {
            coordinates: [
              [
                [6, 46, 1000],
                [6.001, 46, 1010],
              ],
              [
                [6.002, 46, 1020],
                [6.003, 46, 1030],
                [6.004, 46, 1040],
              ],
            ],
            type: "MultiLineString",
          },
        ],
        type: "GeometryCollection",
      },
      group_id: "g1",
      surface_info: [{ from_index: 2, to_index: 4, value: "paved" }],
    }),
    segment(
      "c",
      [
        [6.004, 46, 1040],
        [6.005, 46, 1050],
      ],
      { group_id: "g1", surface_info: [{ from_index: 0, to_index: 1, value: "gravel" }] },
    ),
  ] as ItinerarySegment[];

  const collapsed = applySegmentGroups(tracked, groups)[0];
  const geometry = collapsed?.geojson;
  const lines =
    geometry?.type === "GeometryCollection"
      ? geometry.geometries.map((leaf) => (leaf.type === "LineString" ? leaf.coordinates : null))
      : [];

  // Read as its LineString leaves alone, the group is the second member by itself: the first
  // member's two tracks leave the chart, and its band is painted over the second's stretch.
  expect(lines).toEqual([
    [
      [6, 46, 1000],
      [6.001, 46, 1010],
    ],
    [
      [6.002, 46, 1020],
      [6.003, 46, 1030],
      [6.004, 46, 1040],
    ],
    [
      [6.004, 46, 1040],
      [6.005, 46, 1050],
    ],
  ]);
  // The second member's entry is offset by the five coordinates the first one's two tracks hold.
  expect(collapsed?.surface_info).toEqual([
    { from_index: 2, to_index: 4, value: "paved" },
    { from_index: 5, to_index: 6, value: "gravel" },
  ]);
});

test("groupIdForSegment reads membership off the chain and null off a loner", () => {
  expect(groupIdForSegment(grouped, "b")).toBe("g1");
  expect(groupIdForSegment(grouped, "a")).toBeNull();
  expect(groupIdForSegment(grouped, "missing")).toBeNull();
});

test("segmentIdsForOption resolves a group option to every member in chain order", () => {
  expect(segmentIdsForOption(grouped, segmentGroupOptionId("g1"))).toEqual(["b", "c"]);
});

test("segmentIdsForOption resolves a plain option to itself and an unknown one to nothing", () => {
  expect(segmentIdsForOption(grouped, "a")).toEqual(["a"]);
  expect(segmentIdsForOption(grouped, "missing")).toEqual([]);
  expect(segmentIdsForOption(grouped, segmentGroupOptionId("gone"))).toEqual([]);
});
