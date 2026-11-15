import type { ConfirmationValues } from "../../bus/rules/types.js";
import type { StudioStrings } from "./en.js";
import { HAZARD_CODE_SEPARATOR, routeHazardBody, routeHazardTitle } from "./routeHazardCopy.js";

/**
 * A tool's confirmation policy NAMES its wording rather than carrying it: `@mountaya/elements`
 * renders nothing and translates nothing, so a destructive tool declares `titleLabel`,
 * `descriptionLabel`, `confirmLabel`, `cancelLabel` and `acknowledgeLabel` as names and leaves
 * the sentence to whichever surface raises the prompt.
 *
 * This is that surface's answer, and it is a TABLE rather than a lookup by path. A path walk
 * would type-check against nothing: a wording renamed in the bundle would resolve to
 * `undefined`, and the dialog would ask the user to approve an irreversible act described by a
 * blank line. Every entry below is a property read, so the same rename is a compile error here,
 * naming the prompt that lost its sentence.
 *
 * Some sentences take values: a merge names the pair it is about to fold together, a split
 * names the segment and where it is cut, and the route-hazard prompt is built from the hazards
 * it found. Without them the card would describe the act in the abstract. The bundle spells them
 * as functions, so the order of the arguments is fixed here, next to the names the tool
 * produces them under.
 */
type ConfirmSentence = (copy: ConfirmSentenceStrings, values: ConfirmationValues) => string;

/**
 * The sections the table reads, named so a caller can scope to exactly them.
 *
 * Narrow rather than the whole bundle, because the surfaces that raise these prompts resolve a
 * SCOPED bundle (the confirmation gate reads `confirm`, the agent's own turn reads `prompt`), and
 * neither of them holds the sections it never renders. Written as a `Pick` over the groups the
 * entries below actually name, so an entry that names another group is a compile error here
 * rather than a blank sentence in a dialog asking the user to approve an irreversible act.
 */
type ConfirmSentenceStrings = Pick<StudioStrings, "confirm" | "editing" | "editor" | "share">;

/** text reads one interpolation value, tolerating the number form the contract also allows. */
const text = (value: string | number | undefined): string =>
  value === undefined ? "" : `${value}`;

/**
 * routeHazardWords reads the words a route-hazard prompt is built from out of the copy, and the
 * hazards it asks about out of its values, where `routeHazardConfirmation` joins their codes.
 */
const routeHazardWords = (copy: ConfirmSentenceStrings, values: ConfirmationValues) => ({
  codes: text(values.hazards).split(HAZARD_CODE_SEPARATOR),
  words: {
    closing: copy.editing.routeHazardClosing,
    hazards: copy.editing.routeHazards,
    severalTitle: copy.editing.routeHazardsTitle,
  },
});

const confirmCopy: ReadonlyMap<string, ConfirmSentence> = new Map<string, ConfirmSentence>([
  ["confirm.delete", (copy) => copy.confirm.delete],
  ["confirm.deleteCollection.body", (copy) => copy.confirm.deleteCollection.body],
  ["confirm.deleteCollection.title", (copy) => copy.confirm.deleteCollection.title],
  ["confirm.deleteCollectionAcknowledge", (copy) => copy.confirm.deleteCollectionAcknowledge],
  ["confirm.deleteItinerary.body", (copy) => copy.confirm.deleteItinerary.body],
  ["confirm.deleteItinerary.title", (copy) => copy.confirm.deleteItinerary.title],
  ["confirm.deleteItineraryAcknowledge", (copy) => copy.confirm.deleteItineraryAcknowledge],
  ["confirm.deleteZone.body", (copy) => copy.confirm.deleteZone.body],
  ["confirm.deleteZone.title", (copy) => copy.confirm.deleteZone.title],
  ["confirm.deleteZoneAcknowledge", (copy) => copy.confirm.deleteZoneAcknowledge],
  ["confirm.merge", (copy) => copy.confirm.merge],
  [
    "confirm.mergeSegments.body",
    (copy, values) => copy.confirm.mergeSegments.body(text(values.first), text(values.second)),
  ],
  ["confirm.mergeSegments.title", (copy) => copy.confirm.mergeSegments.title],
  ["confirm.removeSegment.body", (copy) => copy.confirm.removeSegment.body],
  ["confirm.removeSegment.title", (copy) => copy.confirm.removeSegment.title],
  ["confirm.removeSegmentAcknowledge", (copy) => copy.confirm.removeSegmentAcknowledge],
  ["confirm.removeWaypoint.body", (copy) => copy.confirm.removeWaypoint.body],
  ["confirm.removeWaypoint.title", (copy) => copy.confirm.removeWaypoint.title],
  ["confirm.removeWaypointAcknowledge", (copy) => copy.confirm.removeWaypointAcknowledge],
  ["confirm.setSegmentMode.body", (copy) => copy.confirm.setSegmentMode.body],
  ["confirm.setSegmentMode.confirm", (copy) => copy.confirm.setSegmentMode.confirm],
  ["confirm.setSegmentMode.title", (copy) => copy.confirm.setSegmentMode.title],
  ["confirm.split", (copy) => copy.confirm.split],
  [
    "confirm.splitSegment.body",
    (copy, values) => copy.confirm.splitSegment.body(text(values.name), text(values.distance)),
  ],
  ["confirm.splitSegment.title", (copy) => copy.confirm.splitSegment.title],
  ["confirm.unpublish", (copy) => copy.confirm.unpublish],
  ["confirm.unpublishItinerary.body", (copy) => copy.confirm.unpublishItinerary.body],
  ["confirm.unpublishItinerary.title", (copy) => copy.confirm.unpublishItinerary.title],
  ["confirm.unpublishItineraryAcknowledge", (copy) => copy.confirm.unpublishItineraryAcknowledge],
  ["confirm.unpublishZone.body", (copy) => copy.confirm.unpublishZone.body],
  ["confirm.unpublishZone.title", (copy) => copy.confirm.unpublishZone.title],
  ["confirm.unpublishZoneAcknowledge", (copy) => copy.confirm.unpublishZoneAcknowledge],
  // The route-hazard prompt. It is NOT a per-tool confirmation policy: it is raised through
  // ctx.confirm by SegmentDraftEngine, as routeHazardConfirmation builds it, because whether to
  // ask depends on the computed route rather than on which tool ran. It names its wording the
  // same way, so it needs entries here like any other: without them `confirmSentence` would
  // answer undefined and the dialog would fall back to the generic "Confirm?" title and
  // "Confirm" button over a body that IS specific. The title and the description are built from
  // the hazards' codes, so the prompt names the kind of way in the reader's own language.
  [
    "editing.routeHazardDescription",
    (copy, values) => {
      const { codes, words } = routeHazardWords(copy, values);

      return routeHazardBody(codes, words);
    },
  ],
  ["editing.routeHazardConfirm", (copy) => copy.editing.routeHazardConfirm],
  [
    "editing.routeHazardTitle",
    (copy, values) => {
      const { codes, words } = routeHazardWords(copy, values);

      return routeHazardTitle(codes, words);
    },
  ],
  ["editor.unsavedEdits.body", (copy) => copy.editor.unsavedEdits.body],
  ["editor.unsavedEdits.continue", (copy) => copy.editor.unsavedEdits.continue],
  ["editor.unsavedEdits.discard", (copy) => copy.editor.unsavedEdits.discard],
  ["editor.unsavedEdits.title", (copy) => copy.editor.unsavedEdits.title],
  ["share.disableConfirm.body", (copy) => copy.share.disableConfirm.body],
  ["share.disableConfirm.confirm", (copy) => copy.share.disableConfirm.confirm],
  ["share.disableConfirm.title", (copy) => copy.share.disableConfirm.title],
  ["share.rotateConfirm.body", (copy) => copy.share.rotateConfirm.body],
  ["share.rotateConfirm.confirm", (copy) => copy.share.rotateConfirm.confirm],
  ["share.rotateConfirm.title", (copy) => copy.share.rotateConfirm.title],
]);

/** CONFIRM_COPY_LABELS is the set the table answers, for the gate that holds it to the registry. */
export const CONFIRM_COPY_LABELS: readonly string[] = [...confirmCopy.keys()];

/**
 * confirmSentence resolves one label a confirmation policy named, or `undefined` when the policy
 * did not name that field, which is how a tool asks for the generic prompt, so the caller's
 * fallback is the intended answer and not an error.
 *
 * An UNKNOWN label answers `undefined` too, and that is deliberate: a generic prompt is a worse
 * dialog than a specific one but it is still a true one, where an echoed identifier is neither.
 * `confirmCopy.test.ts` is what stops a label reaching here unknown in the first place.
 *
 * @param copy The studio's copy the sentence is read from.
 * @param label The label the policy named, such as `share.rotateConfirm.title`.
 * @param values The values the sentence interpolates.
 * @default values {}
 * @returns The sentence, or `undefined` for a label that is absent or unknown.
 */
export const confirmSentence = (
  copy: ConfirmSentenceStrings,
  label: string | undefined,
  values: ConfirmationValues = {},
): string | undefined => {
  if (label === undefined) {
    return undefined;
  }

  return confirmCopy.get(label)?.(copy, values);
};
