import type { ItinerarySegment } from "@mountaya/elements/data";
import { DIRECTIONS_VIA_MAX, extractVias } from "@mountaya/elements/geo";

/**
 * MergeCandidate is the slice of a segment a merge pre-check reads: the engine that
 * decides whether a router is involved at all, and the geometry the vias come out
 * of. Narrowed to those two so the check is callable with anything that carries
 * them, rather than demanding a whole persisted segment.
 */
export type MergeCandidate = Pick<ItinerarySegment, "geojson" | "mode">;

/**
 * mergedViaCount is how many waypoints the router would be asked to route through if these two
 * directions segments were fused: both via lists end to end, minus the junction they share, which
 * is counted once. It mirrors the API's own join exactly, including the horizontal-only comparison:
 * a chain that has drifted apart is concatenated rather than silently repaired, so both halves'
 * endpoints count.
 *
 * It exists so the ceiling can be enforced BEFORE the write. A merge refused by the API is a round
 * trip the user waits through to be told no; a merge refused here is a pill that never offers
 * itself, and a sentence beside it.
 */
export const mergedViaCount = (head: MergeCandidate, tail: MergeCandidate): number => {
  const headVias = extractVias(head.geojson);
  const tailVias = extractVias(tail.geojson);
  const junction = headVias.at(-1);
  const opening = tailVias.at(0);
  if (junction === undefined || opening === undefined) {
    return headVias.length + tailVias.length;
  }

  // Positional destructuring rather than index access, so the horizontal-only
  // comparison stays exact under noUncheckedIndexedAccess without an assertion: a
  // coordinate shorter than two entries simply reads undefined on both sides and
  // compares unequal, which is the concatenating answer.
  const [junctionLng, junctionLat] = junction;
  const [openingLng, openingLat] = opening;
  const shared = junctionLng === openingLng && junctionLat === openingLat;

  return headVias.length + tailVias.length - (shared ? 1 : 0);
};

/**
 * exceedsMergeViaCeiling reports whether fusing these two segments would carry more
 * vias than the router accepts. Only a routed pair can: a freehand pair is joined
 * with no router call, so no via ceiling applies to it. The ceiling a freehand pair
 * meets is the API's position ceiling on the joined line, counted after a cleaning
 * pass the studio holds no copy of, which is why no pre-check reads it.
 */
export const exceedsMergeViaCeiling = (head: MergeCandidate, tail: MergeCandidate): boolean =>
  head.mode === "directions" && mergedViaCount(head, tail) > DIRECTIONS_VIA_MAX;
