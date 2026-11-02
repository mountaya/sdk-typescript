import { pickLivelyColor } from "@mountaya/elements/style";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { Activity } from "../../rules/types.js";
import { defaultEngineForActivity } from "../../segments/rules/engine.js";
import { defaultSegmentName } from "../../segments/rules/naming.js";

/**
 * firstSegmentEditInput builds the `studio.itinerary.segment.editBegin` input that opens the
 * first segment of an itinerary that was just created, so a create lands ready to draw.
 *
 * - `activity` is the itinerary's activity as the catalog states it, or null when the catalog
 *   does not hold it. Its slug becomes the routing profile, and its capabilities pick the
 *   engine through {@link defaultEngineForActivity}: directions when the activity can be
 *   routed, the freehand line otherwise, and the freehand line too while the activity is
 *   unknown. An activity that supports both opens in directions. The question has an obvious
 *   answer, and a reader who wants the hand-drawn line switches the segment's engine afterwards.
 * - `segmentId` is the id the new segment is born under. It is the caller's to mint, from
 *   whatever source of ids its host uses.
 * - `random` draws the segment's colour through `pickLivelyColor`. It returns a number in
 *   `[0, 1)`, as `Math.random` does, and it is a parameter because a rule that reads a global
 *   has no answer a test, or a second implementation, can check.
 *
 * The segment takes the first positional name ({@link defaultSegmentName} of 0), the one an
 * import draft and the add control give a chain's first entry. No seed and no pin are set: an
 * empty chain has no predecessor to anchor to.
 *
 * The input is all this decides. When to dispatch it is the surface's: a form that navigates
 * to the new itinerary dispatches it after the navigation has landed.
 *
 * @example
 * ```ts
 * declare const categories: Parameters<typeof activityForId>[0];
 * declare const activityId: string;
 *
 * const input = firstSegmentEditInput(
 *   activityForId(categories, activityId),
 *   crypto.randomUUID(),
 *   Math.random,
 * );
 * await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", input);
 * ```
 */
export const firstSegmentEditInput = (
  activity: Pick<Activity, "capabilities" | "slug"> | null | undefined,
  segmentId: string,
  random: () => number,
): StudioToolInputs["studio.itinerary.segment.editBegin"] => ({
  activitySlug: activity?.slug ?? undefined,
  color: pickLivelyColor(null, undefined, random),
  mode: defaultEngineForActivity(activity?.capabilities),
  name: defaultSegmentName(0),
  segmentId,
});
