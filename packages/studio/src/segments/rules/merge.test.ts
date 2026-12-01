import { expect, test } from "vite-plus/test";

import type { ItinerarySegment } from "@mountaya/elements/data";
import { DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";

import { exceedsMergeViaCeiling, mergedViaCount } from "./merge.js";

/**
 * routed builds a directions segment carrying `count` vias along a straight line
 * starting at `startLng`, in the storage shape the studio reads back: the routed
 * LineString beside the MultiPoint of vias, inside one GeometryCollection.
 */
const routed = (count: number, startLng: number): Pick<ItinerarySegment, "geojson" | "mode"> => {
  const vias = Array.from({ length: count }, (_, i) => [startLng + i, 45]);

  return {
    geojson: {
      geometries: [
        { coordinates: vias, type: "LineString" },
        { coordinates: vias, type: "MultiPoint" },
      ],
      type: "GeometryCollection",
    },
    mode: "directions",
  };
};

test("a merged pair counts the shared junction once", () => {
  // The two segments meet: the head's last via and the tail's first name the same place, and the
  // API folds them into one before routing. Counting it twice would refuse a merge the API would
  // happily make.
  const head = routed(3, 0); // vias at lng 0, 1, 2
  const tail = routed(3, 2); // vias at lng 2, 3, 4; 2 is the junction

  expect(mergedViaCount(head, tail)).toBe(5);
});

test("a chain that has drifted apart counts both endpoints", () => {
  // The API concatenates a disconnected pair as it is rather than silently repairing it, so both
  // endpoints survive and both are counted.
  expect(mergedViaCount(routed(3, 0), routed(3, 10))).toBe(6);
});

test("a pair at the router's ceiling still merges", () => {
  // Exactly at the cap is allowed: the API refuses only above it, so the pill must not stand down
  // one merge early.
  const head = routed(DIRECTIONS_VIA_MAX - 10, 0);
  const tail = routed(11, DIRECTIONS_VIA_MAX - 11);

  expect(mergedViaCount(head, tail)).toBe(DIRECTIONS_VIA_MAX);
  expect(exceedsMergeViaCeiling(head, tail)).toBe(false);
});

test("a pair over the router's ceiling is refused before the click", () => {
  // The routed merge refusal with a ceiling behind it rather than a shape. The API joins the via
  // lists as mergedViaCount does, so it is decided here and never reaches the user as a failed
  // round trip.
  const head = routed(DIRECTIONS_VIA_MAX, 0);
  const tail = routed(11, DIRECTIONS_VIA_MAX - 1);

  expect(exceedsMergeViaCeiling(head, tail)).toBe(true);
});

test("a freehand pair has no via ceiling, however many points either line carries", () => {
  // A freehand merge is joined with no router call, so the waypoint cap does not apply. Its
  // position ceiling is the API's to judge (chainModel's SegmentMergeRefusal says why).
  const head: Pick<ItinerarySegment, "geojson" | "mode"> = {
    ...routed(DIRECTIONS_VIA_MAX, 0),
    mode: "linestring",
  };
  const tail = routed(DIRECTIONS_VIA_MAX, DIRECTIONS_VIA_MAX);

  expect(exceedsMergeViaCeiling(head, tail)).toBe(false);
});

test("a segment carrying no vias at all counts the other side alone", () => {
  // A freshly-drawn segment can reach the check with an empty MultiPoint, and `.at()` on an empty
  // list is undefined on both ends of the comparison: the pair is concatenated rather than credited
  // with a shared junction.
  const empty: Pick<ItinerarySegment, "geojson" | "mode"> = {
    geojson: { geometries: [], type: "GeometryCollection" },
    mode: "directions",
  };

  expect(mergedViaCount(empty, routed(3, 0))).toBe(3);
  expect(mergedViaCount(routed(3, 0), empty)).toBe(3);
});
