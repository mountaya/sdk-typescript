import type { SegmentMergeRefusal } from "../../segments/rules/chainModel.js";
import type { StudioStrings } from "./en.js";

/**
 * The words a chain verb's refusal is quoted with, filed beside the words rather than beside
 * the chain.
 *
 * Every name here resolves a STATE into a copy key, which is what `@mountaya/studio/strings`
 * is for, and it is also what keeps it off the root barrel. `keyof StudioStrings["segmentMenu"]`
 * makes the whole bundle part of this module's declarations, so filing it on the root would
 * have every consumer who imports a tool contract type-check all of it to reach a merge hint.
 * `barrelParity.test.ts`'s declaration ceiling holds the root to that; the entry doc one
 * directory up states the rule.
 */

/**
 * SegmentMergeDisabledReason is what a ROW's menu explains: the refusals the chain model
 * derives ({@link SegmentMergeRefusal}), plus the two ends of the chain, which no gutter can
 * carry.
 *
 * The tail row has no successor to fold into and the head row has no predecessor, and neither
 * has a gutter on that side to say so, so the row is the only surface that has to word them,
 * which is why they widen the union here rather than in the rule that produces the others.
 */
export type SegmentMergeDisabledReason = SegmentMergeRefusal | "head" | "tail";

/**
 * mergeDisabledHintKey pairs each refusal with the KEY of the line that explains it, so the
 * gutter's disabled pill and the row menu's disabled item quote the same sentence
 * for the same condition rather than drifting into two vocabularies for one rule.
 */
export const mergeDisabledHintKey: Record<
  SegmentMergeDisabledReason,
  keyof StudioStrings["segmentMenu"]
> = {
  engine: "mergeDisabledEngineHint",
  group: "mergeDisabledGroupHint",
  head: "mergeDisabledHeadHint",
  locked: "mergeDisabledLockedHint",
  tail: "mergeDisabledTailHint",
  waypointsMax: "mergeDisabledWaypointsHint",
};

/**
 * SegmentSplitDisabledReason names why a row's Split verb is inert for a reason of its
 * OWN: an authoring edit already owns the map, so the split's point-pick gesture cannot
 * arm over it.
 */
export type SegmentSplitDisabledReason = "editing";

/**
 * splitDisabledHintKey pairs each split refusal with the line that explains it, the
 * twin of mergeDisabledHintKey. The "editing" line is the one the blocked add
 * control and the blocked row click already raise, so all three name the open edit
 * with one sentence.
 */
export const splitDisabledHintKey: Record<
  SegmentSplitDisabledReason,
  keyof StudioStrings["segmentMenu"]
> = {
  editing: "editInProgress",
};
