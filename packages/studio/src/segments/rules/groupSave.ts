/**
 * What a save of one segment group sends, in which order, and when its form counts as changed.
 *
 * A group is created through one verb, and an existing one is saved through two: its membership
 * through `studio.itinerary.group.setRange` and its display fields (name, colour, speed) through
 * `studio.itinerary.group.update`. A group form holds all of it until Save, so the rules that turn
 * one form into an ordered run of dispatches are the studio's: which field withholds the save,
 * which verbs go out with which members, in which order, and whether anything moved at all. A
 * surface opens an existing group's form through {@link segmentGroupForm}, binds its inputs to a
 * {@link SegmentGroupForm}, asks {@link segmentGroupSavePlan} at every change, and dispatches the
 * plan's steps when the reader saves.
 */

import {
  type ItinerarySegment,
  type ItinerarySegmentGroup,
  SEGMENT_GROUP_MIN_MEMBERS,
} from "@mountaya/elements/data";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import type { StudioStrings } from "../../strings/rules/en.js";

/**
 * SegmentGroupOpened is what the display fields of an existing group held as its form opened, and
 * the group's id.
 */
export interface SegmentGroupOpened {
  /** The colour the group was painted in, as `#rrggbb`. */
  readonly color: string;
  /** The id of the group the form edits. */
  readonly groupId: string;
  /** The group's name. */
  readonly name: string;
  /** The group's speed override in km/h, or null for none. */
  readonly speed: number | null;
}

/**
 * SegmentGroupForm is everything a group form holds while it is open: the group's display fields
 * as typed, the run it covers, and what an existing group opened on.
 *
 * It is a form's state and not the wire's: the name is the text typed, white space and all.
 */
export interface SegmentGroupForm {
  /** The colour the group paints, as `#rrggbb`. */
  readonly color: string;
  /** The typed name. */
  readonly name: string;
  /**
   * The display fields of the group the form edits as it opened, or null for a form that creates
   * a group. A save compares the form with them, so a field the reader left as it opened is sent
   * by no verb and a collaborator's change made since stands.
   */
  readonly opened: SegmentGroupOpened | null;
  /** The ids of the segments the run holds, in chain order. */
  readonly segmentIds: readonly string[];
  /** The speed override in km/h, or null for none, so each member keeps its own pace. */
  readonly speed: number | null;
}

/**
 * SegmentGroupRefusal names the field that withholds a save, by the key of the sentence the
 * studio's copy holds for it under `segmentGroup`.
 *
 * A key and no sentence, so a surface words it in the reader's language:
 * `strings.segmentGroup[refusal]`. The compiler holds each member to a key of the bundle.
 */
export type SegmentGroupRefusal = Extract<
  keyof StudioStrings["segmentGroup"],
  "minMembers" | "nameError"
>;

/** The verbs a save of one group dispatches, in the order a plan sends them. */
type SegmentGroupSaveVerb =
  | "studio.itinerary.group.create"
  | "studio.itinerary.group.setRange"
  | "studio.itinerary.group.update";

/**
 * SegmentGroupSaveStep is one dispatch of a save: a verb's name and the input it is sent with,
 * typed by that verb's contract.
 */
export type SegmentGroupSaveStep = {
  [Verb in SegmentGroupSaveVerb]: {
    readonly input: StudioToolInputs[Verb];
    readonly name: Verb;
  };
}[SegmentGroupSaveVerb];

/**
 * SegmentGroupSavePlan is what {@link segmentGroupSavePlan} answers for one form over one chain.
 */
export interface SegmentGroupSavePlan {
  /**
   * Whether a save would write anything, so a surface offers Save as its live action. A create
   * always writes. A save of an existing group writes where its run differs from the one the
   * chain holds or a display field moved since the form opened.
   */
  readonly changed: boolean;
  /**
   * The first field that withholds the save, the run before the name, or null. It reads the form
   * alone, so a surface that shows it can ask over any chain.
   */
  readonly refusal: SegmentGroupRefusal | null;
  /**
   * The dispatches of a save, in the order they are sent. A caller sends each once the one
   * before it has answered `ok`, and stops at the first refusal. Empty while a field refuses.
   */
  readonly steps: readonly SegmentGroupSaveStep[];
}

/**
 * heldRun reads the run `segments` holds for one group: the ids of its members, in chain order.
 */
const heldRun = (
  segments: readonly Pick<ItinerarySegment, "group_id" | "id">[],
  groupId: string,
): string[] =>
  segments.filter((segment) => segment.group_id === groupId).map((segment) => segment.id);

/**
 * segmentGroupForm reads a saved group and the chain it stands in into the form a group editor
 * opens on: the group's display fields, the run the chain holds for it, and `opened` set to what
 * the display fields hold now.
 *
 * A form that creates a group has no record to read, so its surface writes the run it proposes
 * and `opened: null` itself.
 *
 * @param group The saved group, as the itinerary holds it.
 * @param segments The itinerary's chain, read for the run the group holds.
 */
export const segmentGroupForm = (
  group: Pick<ItinerarySegmentGroup, "color" | "id" | "name" | "speed">,
  segments: readonly Pick<ItinerarySegment, "group_id" | "id">[],
): SegmentGroupForm => ({
  color: group.color,
  name: group.name,
  opened: { color: group.color, groupId: group.id, name: group.name, speed: group.speed },
  segmentIds: heldRun(segments, group.id),
  speed: group.speed,
});

/**
 * formRefusal names the first field of a form that withholds its save: a run below the floor a
 * group holds, then a name the bus refuses. The run comes first, since a group of one cannot
 * exist at all while a name is one keystroke from valid.
 */
const formRefusal = (form: SegmentGroupForm): SegmentGroupRefusal | null => {
  if (form.segmentIds.length < SEGMENT_GROUP_MIN_MEMBERS) {
    return "minMembers";
  }

  return displayNameSchema.safeParse(form.name).success ? null : "nameError";
};

/** Whether two runs name the same segments in the same order. */
const sameRun = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((id, index) => id === right[index]);

/**
 * segmentGroupSavePlan reads what a save of `form` sends, whether anything would be written, and
 * which field withholds the save.
 *
 * **A create is one verb.** `studio.itinerary.group.create` with every field, the name trimmed.
 *
 * **A save of an existing group sends its membership first, then the display fields that
 * moved.** Two verbs cannot be made atomic, so the one with a routine refusal goes first:
 * `studio.itinerary.group.setRange` is refused whenever a collaborator grouped one of the
 * segments first, and sent first it stops the save before anything is written. It is sent only
 * where the run differs from the one `segments` holds for the group, in order. Then
 * `studio.itinerary.group.update` carries the name, the colour and the speed that differ from what
 * the form opened on and no other, so a field a collaborator wrote while the form was open is
 * never put back by a save that did not touch it. A form where nothing moved sends nothing.
 *
 * **A field that refuses withholds everything**, so while `refusal` names one `steps` is empty.
 *
 * @param itineraryId The itinerary the group stands in.
 * @param segments The itinerary's chain as it stands at the save, read for the run the group
 * holds now: a collaborator's edit can land while the form is open.
 * @param form The form as it stands.
 */
export const segmentGroupSavePlan = (
  itineraryId: string,
  segments: readonly Pick<ItinerarySegment, "group_id" | "id">[],
  form: SegmentGroupForm,
): SegmentGroupSavePlan => {
  const name = form.name.trim();
  const refusal = formRefusal(form);
  const { opened } = form;

  if (opened === null) {
    const create: SegmentGroupSaveStep = {
      input: {
        color: form.color,
        itineraryId,
        name,
        segmentIds: [...form.segmentIds],
        speed: form.speed,
      },
      name: "studio.itinerary.group.create",
    };

    return { changed: true, refusal, steps: refusal === null ? [create] : [] };
  }

  const subject = { groupId: opened.groupId, itineraryId };
  const runMoved = !sameRun(heldRun(segments, opened.groupId), form.segmentIds);
  const display = {
    ...(form.color === opened.color ? {} : { color: form.color }),
    ...(name === opened.name.trim() ? {} : { name }),
    ...(form.speed === opened.speed ? {} : { speed: form.speed }),
  };
  const displayMoved = Object.keys(display).length > 0;
  const changed = runMoved || displayMoved;

  if (refusal !== null) {
    return { changed, refusal, steps: [] };
  }

  const steps: SegmentGroupSaveStep[] = [];
  if (runMoved) {
    steps.push({
      input: { ...subject, segmentIds: [...form.segmentIds] },
      name: "studio.itinerary.group.setRange",
    });
  }

  if (displayMoved) {
    steps.push({ input: { ...display, ...subject }, name: "studio.itinerary.group.update" });
  }

  return { changed, refusal, steps };
};
