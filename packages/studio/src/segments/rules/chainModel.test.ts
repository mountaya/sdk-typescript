import { expect, test } from "vite-plus/test";

import type { ItinerarySegment } from "@mountaya/elements/data";

import { MAX_SEGMENT_POSITIONS } from "../../itinerary/rules/densify.js";
import type { ItinerarySegmentGroup } from "../../rules/types.js";
import {
  buildSegmentChainMerges,
  buildSegmentGroupRuns,
  segmentChainEnds,
  segmentGroupDissolvesOnLeave,
} from "./chainModel.js";

/**
 * The chain folds, held to the two things a per-row derivation gets wrong: the ends of the chain
 * are asymmetric, and a merge refused for two reasons at once must name the one that helps.
 */

/** line builds a segment whose geometry is a routed LineString with `vias` waypoints. */
const line = (id: string, over: Partial<ItinerarySegment> = {}, vias = 2): ItinerarySegment =>
  ({
    geojson: {
      geometries: [
        {
          coordinates: Array.from({ length: vias }, (_, index) => [6 + index / 10, 45]),
          type: "MultiPoint",
        },
        {
          coordinates: [
            [6, 45],
            [7, 46],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    group_id: null,
    id,
    mode: "directions",
    ...over,
  }) as unknown as ItinerarySegment;

const group = (id: string, over: Partial<ItinerarySegmentGroup> = {}): ItinerarySegmentGroup =>
  ({ color: "#e8590c", id, name: `Group ${id}`, ...over }) as unknown as ItinerarySegmentGroup;

test("adjacent segments sharing an engine and a group merge freely", () => {
  const { byAbsorber, byFolded } = buildSegmentChainMerges([line("a"), line("b")]);

  expect(byFolded.get("a")).toEqual({
    disabledReason: null,
    intoSegmentId: "b",
    segmentId: "a",
  });
  // The SAME object read from the other end, which is what makes the gutter's pill and the two
  // rows' menu items three readings of one derivation.
  expect(byAbsorber.get("b")).toBe(byFolded.get("a"));
});

test("the two ends of the chain carry no merge at all, and that absence is the answer", () => {
  // Asymmetric on purpose: nothing below the tail to fold into, nothing above the head to be
  // folded into it. A caller coalescing a missing entry with a null reason would refuse every
  // mergeable row instead.
  const { byAbsorber, byFolded } = buildSegmentChainMerges([line("a"), line("b")]);

  expect(byFolded.has("b")).toBe(false);
  expect(byAbsorber.has("a")).toBe(false);
});

test("two engines refuse the merge, and say which of the four reasons it is", () => {
  const merges = buildSegmentChainMerges([line("a"), line("b", { mode: "linestring" })]);

  expect(merges.byFolded.get("a")?.disabledReason).toBe("engine");
});

test("a group boundary refuses it, including the one-grouped-one-not case", () => {
  const merges = buildSegmentChainMerges([line("a", { group_id: "g1" }), line("b")]);

  expect(merges.byFolded.get("a")?.disabledReason).toBe("group");
});

test("the router's waypoint ceiling refuses it before the round trip does", () => {
  // A ceiling rather than a shape, decided here because the API joins the two via lists exactly
  // as the model counts them: the user reads an explanation rather than meeting a failure.
  const merges = buildSegmentChainMerges([line("a", {}, 60), line("b", {}, 60)]);

  expect(merges.byFolded.get("a")?.disabledReason).toBe("waypointsMax");
});

/** freehand builds a freehand segment stored as a bare LineString of `vertices` drawn vertices. */
const freehand = (id: string, vertices: number, startLng: number): ItinerarySegment => ({
  ...line(id),
  geojson: {
    coordinates: Array.from({ length: vertices }, (_, index) => [
      startLng + index / 10_000,
      45 + (index % 2) / 1_000,
    ]),
    type: "LineString",
  },
  mode: "linestring",
});

test("a freehand pair past the position ceiling stays offered, for the API to judge", () => {
  // The API counts the joined line's vertices after a cleaning pass the studio holds no copy of,
  // so a count taken here would grey out merges it makes. The refusal is the API's, and its
  // sentence reaches the user through the verb's failure.
  const half = MAX_SEGMENT_POSITIONS / 2 + 1;
  const merges = buildSegmentChainMerges([freehand("a", half, 6), freehand("b", half, 7)]);

  expect(half * 2 - 1).toBeGreaterThan(MAX_SEGMENT_POSITIONS);
  expect(merges.byFolded.get("a")?.disabledReason).toBeNull();

  // The reasons the model does read still refuse such a pair, so it is no carve-out.
  const locked = buildSegmentChainMerges(
    [freehand("a", half, 6), freehand("b", half, 7)],
    new Set(["a"]),
  );
  expect(locked.byFolded.get("a")?.disabledReason).toBe("locked");
});

test("a peer's lock refuses it LAST, because it is the one reason that clears on its own", () => {
  // Both conditions hold here. The structural one wins, because it names a fix the user can act
  // on while a lock only asks them to wait.
  const both = buildSegmentChainMerges(
    [line("a"), line("b", { mode: "linestring" })],
    new Set(["a"]),
  );
  expect(both.byFolded.get("a")?.disabledReason).toBe("engine");

  const locked = buildSegmentChainMerges([line("a"), line("b")], new Set(["b"]));
  expect(locked.byFolded.get("a")?.disabledReason).toBe("locked");
});

test("an empty or single-segment chain offers no merges", () => {
  expect(buildSegmentChainMerges([]).byFolded.size).toBe(0);
  expect(buildSegmentChainMerges([line("a")]).byFolded.size).toBe(0);
});

test("the chain's ends name the first and last COMMITTED rows, and null when there are none", () => {
  const ends = segmentChainEnds([line("a"), line("b"), line("c")]);

  expect(ends.firstCommittedId).toBe("a");
  expect(ends.lastCommittedId).toBe("c");
  expect([...ends.committedIds]).toEqual(["a", "b", "c"]);

  expect(segmentChainEnds([])).toEqual({
    committedIds: new Set(),
    firstCommittedId: null,
    lastCommittedId: null,
  });
});

test("a run knows its two ends, its size, and that it is a run at all", () => {
  const runs = buildSegmentGroupRuns(
    [line("a", { group_id: "g1" }), line("b", { group_id: "g1" }), line("c")],
    [group("g1")],
  );

  expect(runs.get("a")).toMatchObject({ isFirst: true, isLast: false, memberCount: 2 });
  expect(runs.get("b")).toMatchObject({ isFirst: false, isLast: true, memberCount: 2 });
  expect(runs.get("c")?.group).toBeNull();
});

test("grouping needs a free neighbour, and the answer reads from either side", () => {
  // With none, a surface shows the verb refused rather than hiding it, so the absence explains
  // itself instead of looking like a missing feature.
  const runs = buildSegmentGroupRuns(
    [line("a", { group_id: "g1" }), line("b", { group_id: "g1" }), line("c")],
    [group("g1")],
  );

  expect(runs.get("a")?.hasFreeNeighbour).toBe(false);
  expect(runs.get("b")?.hasFreeNeighbour).toBe(true);
  expect(runs.get("c")?.hasFreeNeighbour).toBe(false);
});

test("a segment naming a group that is not in the list reads as ungrouped", () => {
  // The honest answer while a group delete and the chain that referenced it land a frame apart.
  const runs = buildSegmentGroupRuns([line("a", { group_id: "gone" })], []);

  expect(runs.get("a")).toMatchObject({ group: null, isFirst: false, isLast: false });
});

test("a neighbour naming a group that is not in the list is a free neighbour", () => {
  // One reading of a group id that names no group: ungrouped, for the segment itself and for the
  // rows either side of it.
  const runs = buildSegmentGroupRuns(
    [line("a"), line("b", { group_id: "gone" }), line("c", { group_id: "g1" })],
    [group("g1")],
  );

  expect(runs.get("b")?.group).toBeNull();
  expect(runs.get("a")?.hasFreeNeighbour).toBe(true);
  expect(runs.get("c")?.hasFreeNeighbour).toBe(true);
  // And the run beside it ends where it ends: the orphan is no member of it.
  expect(runs.get("c")).toMatchObject({ isFirst: true, isLast: true });
});

test("leaving a two-member group dissolves it; leaving a three-member one does not", () => {
  // One segment is not a run, so the same intent has to be worded differently at the floor.
  expect(segmentGroupDissolvesOnLeave(2)).toBe(true);
  expect(segmentGroupDissolvesOnLeave(3)).toBe(false);
});
