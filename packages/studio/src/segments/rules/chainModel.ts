import type { ItinerarySegment } from "@mountaya/elements/data";
import { SEGMENT_GROUP_MIN_MEMBERS } from "@mountaya/elements/data";

import type { ItinerarySegmentGroup } from "../../rules/types.js";
import { exceedsMergeViaCeiling } from "./merge.js";

/**
 * The chain a segment list renders, folded once into the models its rows and gutters read.
 *
 * Every one of these is derived from the COMMITTED chain rather than from whatever a list happens
 * to be showing, and that is the rule the whole module keeps: a list also renders the segment
 * currently being drawn and the one being inserted into a gap, neither of which the API knows
 * about. Answering "which row is the tail" positionally over the rendered list is what lets a real
 * tail offer a merge it has no successor for and lose its own Delete.
 *
 * They are folds rather than per-row lookups for a second reason, and it is a performance one that
 * shows up as correctness: a list re-renders on every peer-lock frame and on every throttled tick
 * of an open edit, and a per-row derivation would rescan the chain once per row. Each of these
 * walks it once and hands back objects a memoised row can compare by reference.
 */

/**
 * SegmentMergeRefusal names why two adjacent segments cannot be fused: they are drawn by different
 * engines, they sit on either side of a group boundary, the fused itinerary would ask the router
 * for more waypoints than it accepts, or a collaborator holds one of them.
 *
 * Each is a condition the merge tool refuses on, which is the point: surfacing one turns a round
 * trip into an explanation the user reads before reaching for the verb.
 *
 * The order below is the order they are evaluated in: the structural reasons first, because none of
 * them resolves on its own and each names a fix (change the engine, leave the group, simplify one
 * of the two), then the lock, which clears when the peer moves on.
 *
 * One refusal of the API has no reason here: a freehand pair whose joined line holds more drawn
 * vertices than a segment stores (`segments.merge_positions_max`). The API counts them after its
 * own cleaning pass over the joined line, which drops the vertices that sit within a few meters of
 * the line through their neighbours, and the studio holds no copy of that pass. A count taken
 * before it would grey out merges the API makes. So the merge stays offered, and a refused one
 * answers with the API's own sentence, which the verb's failure carries as its `detail`.
 */
export type SegmentMergeRefusal = "engine" | "group" | "waypointsMax" | "locked";

/**
 * SegmentChainMerge is one fusion the chain offers: the segment folded into its successor, the
 * successor it folds into, and why the verb is inert when it is. A null reason is a live merge.
 *
 * `intoSegmentId` rides alongside the id the verb acts on because a surface previews its own
 * operands (reaching for the control lights BOTH segments), so the pair is resolved with the model
 * rather than read back out of the list at pointer time.
 */
export interface SegmentChainMerge {
  readonly disabledReason: SegmentMergeRefusal | null;
  readonly intoSegmentId: string;
  readonly segmentId: string;
}

/**
 * SegmentChainMerges is the same merge objects indexed twice: by the segment that FOLDS DOWN and by
 * the one that ABSORBS it.
 *
 * A row's two menu items ask opposite questions about one pair ("can I fold into the row below" and
 * "can the row above fold into me"), and a gutter asks the first of them about the row above it.
 * Deriving both indexes in the single walk that already builds the merges is what makes those three
 * readings unable to disagree.
 *
 * A MISSING entry is itself an answer, and the two ends are asymmetric: no `byFolded` entry means
 * there is nothing below to fold into (the tail), and no `byAbsorber` entry means there is nothing
 * above to be folded into it (the head).
 */
export interface SegmentChainMerges {
  readonly byAbsorber: ReadonlyMap<string, SegmentChainMerge>;
  readonly byFolded: ReadonlyMap<string, SegmentChainMerge>;
}

/**
 * buildSegmentChainMerges resolves every adjacent pair of the committed chain into the merge it
 * offers, or into the reason it does not.
 *
 * `lockedSegmentIds` is the set a collaborator currently holds. It arrives resolved rather than
 * as a lock map because who holds what is a session concern and the shape of that session is the
 * host's; what this needs to know is only whether either side of a pair is spoken for.
 */
export const buildSegmentChainMerges = (
  segments: readonly ItinerarySegment[],
  lockedSegmentIds: ReadonlySet<string> = new Set(),
): SegmentChainMerges => {
  const byAbsorber = new Map<string, SegmentChainMerge>();
  const byFolded = new Map<string, SegmentChainMerge>();

  for (let index = 1; index < segments.length; index += 1) {
    const previous = segments[index - 1];
    const segment = segments[index];
    if (!previous || !segment) {
      continue;
    }

    let disabledReason: SegmentMergeRefusal | null = null;
    if (previous.mode !== segment.mode) {
      disabledReason = "engine";
    } else if (previous.group_id !== segment.group_id) {
      // Comparing the ids covers the one-grouped-one-not case too, since an ungrouped segment
      // carries a null group.
      disabledReason = "group";
    } else if (exceedsMergeViaCeiling(previous, segment)) {
      // The router's waypoint ceiling, checked here rather than left to the round trip: the API
      // joins the two via lists exactly as mergedViaCount does, so the count is the API's own. The
      // freehand position ceiling is the one refusal left to the API (see SegmentMergeRefusal).
      disabledReason = "waypointsMax";
    } else if (lockedSegmentIds.has(previous.id) || lockedSegmentIds.has(segment.id)) {
      disabledReason = "locked";
    }

    const merge: SegmentChainMerge = {
      disabledReason,
      intoSegmentId: segment.id,
      segmentId: previous.id,
    };
    byFolded.set(previous.id, merge);
    byAbsorber.set(segment.id, merge);
  }

  return { byAbsorber, byFolded };
};

/**
 * SegmentChainEnds is which rows the API knows about, and which two of them are the real ends of
 * the chain: the facts every chain verb is gated on.
 */
export interface SegmentChainEnds {
  readonly committedIds: ReadonlySet<string>;
  readonly firstCommittedId: string | null;
  readonly lastCommittedId: string | null;
}

/** segmentChainEnds folds the committed chain into {@link SegmentChainEnds}. */
export const segmentChainEnds = (segments: readonly ItinerarySegment[]): SegmentChainEnds => ({
  committedIds: new Set(segments.map((segment) => segment.id)),
  firstCommittedId: segments[0]?.id ?? null,
  lastCommittedId: segments.at(-1)?.id ?? null,
});

/**
 * SegmentGroupRun is one row's place in the chain's grouping.
 *
 * `group` is the group it belongs to, or null. `isFirst` / `isLast` are the ends of the RUN,
 * which is what lets only those two leave without splitting it. `memberCount` is the run's size,
 * so a surface can say that leaving a two-member group dissolves it rather than offering the
 * same wording for an act that also destroys the group's name and colour. `hasFreeNeighbour`
 * answers the other direction: grouping needs an ungrouped segment beside this one, and with
 * none the verb is shown refused rather than hidden, so the absence explains itself.
 */
export interface SegmentGroupRun {
  readonly group: ItinerarySegmentGroup | null;
  readonly hasFreeNeighbour: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly memberCount: number;
}

/**
 * buildSegmentGroupRuns folds the chain's grouping into a per-segment model, keyed by segment id.
 *
 * The membership counts come from ONE pass over the chain rather than from asking it per row: doing
 * that inside the per-row walk rescans it once per member, which is quadratic on exactly the
 * itineraries grouping exists for: a long chain where most rows belong to a run.
 *
 * A segment whose `group_id` names no group in `groups` reads as ungrouped, which is the honest
 * answer while a group delete and the chain that referenced it are landing a frame apart. It reads
 * so to its neighbours too: it is a free neighbour to the rows either side of it.
 */
export const buildSegmentGroupRuns = (
  segments: readonly ItinerarySegment[],
  groups: readonly ItinerarySegmentGroup[],
): ReadonlyMap<string, SegmentGroupRun> => {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const memberCounts = new Map<string, number>();
  for (const segment of segments) {
    if (segment.group_id !== null) {
      memberCounts.set(segment.group_id, (memberCounts.get(segment.group_id) ?? 0) + 1);
    }
  }

  // One reading of a group id for the segment that carries it and for the rows beside it: an id
  // that names no group in `groups` is no group.
  const groupOf = (segment: ItinerarySegment): ItinerarySegmentGroup | null =>
    segment.group_id === null ? null : (byId.get(segment.group_id) ?? null);

  const runs = new Map<string, SegmentGroupRun>();
  segments.forEach((segment, index) => {
    const group = groupOf(segment);
    const previous = segments[index - 1];
    const next = segments[index + 1];

    runs.set(segment.id, {
      group,
      hasFreeNeighbour:
        (previous !== undefined && groupOf(previous) === null) ||
        (next !== undefined && groupOf(next) === null),
      isFirst: group === null ? false : previous?.group_id !== group.id,
      isLast: group === null ? false : next?.group_id !== group.id,
      memberCount: group === null ? 0 : (memberCounts.get(group.id) ?? 0),
    });
  });

  return runs;
};

/**
 * segmentGroupDissolvesOnLeave says whether one member leaving takes the whole group with it.
 *
 * Leaving is a range change, not a delete, unless it would leave a single member behind, which is
 * not a group at all. Both are the same user intent expressed against the floor the rule imposes,
 * and stating the test once here is what keeps the menu's wording and the verb's behaviour from
 * answering it differently.
 */
export const segmentGroupDissolvesOnLeave = (memberCount: number): boolean =>
  memberCount - 1 < SEGMENT_GROUP_MIN_MEMBERS;
