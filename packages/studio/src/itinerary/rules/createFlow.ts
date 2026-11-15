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

/**
 * CreateFormState is what the itinerary create form holds, beside what it opened with: the name
 * it generated, and the activity and organization it chose for the reader.
 */
export interface CreateFormState {
  readonly activityId: string | null;
  readonly collectionIds: readonly string[];
  /**
   * The activity the form chose by itself as it opened, the catalog's first, or null before the
   * catalog landed. What the form chose, not what the catalog says now: a catalog that moves
   * later is no change the reader made.
   */
  readonly defaultActivityId: string | null;
  /**
   * The organization the form chose by itself as it opened, or null before one resolved and for
   * a viewer with none. What the form chose, not the default now: a default that follows the
   * scope the reader browses is no change the reader made to this form.
   */
  readonly defaultOrganizationId: string | null;
  readonly name: string;
  readonly organizationId: string | null;
  /** The name the form generated as it opened. */
  readonly seededName: string;
}

/**
 * createFormChanged is whether the reader changed the itinerary create form since it opened: typed
 * another name, picked another activity or organization than the ones the form chose, or chose a
 * collection. A form nobody touched loses nothing when it is left, so leaving it asks nothing.
 *
 * A field the form fills by itself once its data lands (the activity, the organization) is no
 * change while it holds the form's own choice.
 *
 * @example
 * ```ts
 * const changed = createFormChanged({
 *   activityId: "hiking",
 *   collectionIds: [],
 *   defaultActivityId: "hiking",
 *   defaultOrganizationId: null,
 *   name: "Quiet Ridge",
 *   organizationId: null,
 *   seededName: "Quiet Ridge",
 * });
 * console.log(changed); // false
 * ```
 */
export const createFormChanged = (state: CreateFormState): boolean =>
  state.name.trim() !== state.seededName.trim() ||
  (state.activityId !== null && state.activityId !== state.defaultActivityId) ||
  (state.organizationId !== null && state.organizationId !== state.defaultOrganizationId) ||
  state.collectionIds.length > 0;
