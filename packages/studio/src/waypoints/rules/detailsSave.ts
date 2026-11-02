/**
 * What a save of one waypoint sends, in which order, and when its form counts as changed.
 *
 * A waypoint is saved through a verb for its name, one for its glyph and one for its colour, and
 * everything else it says about itself goes through `studio.itinerary.waypoint.setDetails`. A
 * details form holds all of it until Save, so the rules that turn one form into an ordered run of
 * dispatches are the studio's: which field withholds the save, which verbs go out with which
 * members, in which order, and whether anything moved at all. A surface binds its inputs to a
 * {@link WaypointDetailsForm}, asks {@link waypointSavePlan} at every change, and dispatches the
 * plan's steps when the reader saves.
 */

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import { descriptionSchema, displayNameSchema } from "../../edit/rules/draftMetadata.js";
import type { WaypointIcon } from "../../rules/types.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { itineraryWaypointsToolContracts } from "../contracts/itinerary.js";
import {
  isWaypointEmail,
  isWaypointPhone,
  isWaypointPropertyKey,
  isWaypointWebUrl,
  waypointPropertyValueMatchesFormat,
} from "./details.js";
import { draftFromWaypoint, patchFromDraft, type WaypointDetailsDraft } from "./detailsDraft.js";
import { userWaypointIconSchema } from "./icons.js";

/**
 * WaypointDetailsForm is everything a details editor holds for one waypoint while it is open: the
 * waypoint's identity (its name, its glyph, its colour), its free-text line, its details, and the
 * values it opened on.
 *
 * It is a form's state and not the wire's: a text field is a string that may be empty, and the
 * colour is never null. {@link waypointDetailsForm} reads one from a saved waypoint, a surface
 * moves its fields by spreading it, and {@link waypointSavePlan} reads what a save of one sends.
 */
export interface WaypointDetailsForm {
  /** The colour the mark is drawn in, as `#rrggbb`. */
  readonly color: string;
  /** The free-text line under the name. Empty for none. */
  readonly description: string;
  /** Everything that is not the waypoint's identity. */
  readonly details: WaypointDetailsDraft;
  /** The glyph the mark is drawn with, or null for the activity's default. */
  readonly icon: WaypointIcon | null;
  /**
   * The typed name. Emptied over a named point, it clears the name, which puts the point back on
   * its automatic name. A point of interest is never unnamed, so an emptied field keeps the name
   * it has: it writes nothing and is no change.
   */
  readonly name: string;
  /**
   * The fields as {@link waypointDetailsForm} opened them. A save compares the form with them,
   * never with the waypoint as it is saved by then, so a value the reader left as it opened is sent
   * by no verb and a collaborator's change made since stands.
   */
  readonly opened: Omit<WaypointDetailsForm, "opened">;
}

/**
 * waypointDetailsForm reads a saved waypoint into the form a details editor opens on.
 *
 * A waypoint with no name or no line opens on an empty field, and one saved with no colour opens on
 * `DEFAULT_WAYPOINT_COLOR`, the colour its mark is drawn in.
 *
 * @param waypoint The waypoint as it is saved.
 */
export const waypointDetailsForm = (waypoint: ItineraryWaypoint): WaypointDetailsForm => {
  const fields = {
    color: waypoint.color ?? DEFAULT_WAYPOINT_COLOR,
    description: waypoint.description ?? "",
    details: draftFromWaypoint(waypoint),
    icon: waypoint.icon,
    name: waypoint.name ?? "",
  };

  return { ...fields, opened: fields };
};

/**
 * WaypointDetailsRefusal names the field that withholds a save, by the key of the sentence the
 * studio's copy holds for it under `waypointDetails`.
 *
 * A key and no sentence, so a surface words it in the reader's language:
 * `strings.waypointDetails[refusal]`. The compiler holds each member to a key of the bundle.
 */
export type WaypointDetailsRefusal = Extract<
  keyof StudioStrings["waypointDetails"],
  | "descriptionInvalid"
  | "emailInvalid"
  | "keyInvalid"
  | "nameInvalid"
  | "phoneInvalid"
  | "urlInvalid"
  | "valueFormatInvalid"
>;

/** The verbs a save of one waypoint dispatches, in the order a plan sends them. */
type WaypointSaveVerb =
  | "studio.itinerary.waypoint.rename"
  | "studio.itinerary.waypoint.setIcon"
  | "studio.itinerary.waypoint.recolor"
  | "studio.itinerary.waypoint.setDetails";

/**
 * WaypointSaveStep is one dispatch of a save: a verb's name and the input it is sent with, typed
 * by that verb's contract.
 */
export type WaypointSaveStep = {
  [Verb in WaypointSaveVerb]: {
    readonly input: StudioToolInputs[Verb];
    readonly name: Verb;
  };
}[WaypointSaveVerb];

/**
 * WaypointSavePlan is what {@link waypointSavePlan} answers for one form over one saved waypoint.
 */
export interface WaypointSavePlan {
  /**
   * Whether anything a save would write has moved, so a surface offers Save as its live action.
   * A name emptied over a named point is a change, since it clears the name. One emptied over a
   * point of interest is none, and neither is white space around a value that did not move.
   */
  readonly changed: boolean;
  /** The first field that withholds the save, in the order the sections stand, or null. */
  readonly refusal: WaypointDetailsRefusal | null;
  /**
   * The dispatches of a save, in the order they are sent. A caller sends each once the one
   * before it has answered `ok`, and stops at the first refusal. Empty while a field refuses.
   */
  readonly steps: readonly WaypointSaveStep[];
}

/** Whether a field holds a value its rule refuses. An empty field holds nothing to refuse. */
const filledAndRefused = (value: string, accepts: (value: string) => boolean): boolean =>
  value.trim() !== "" && !accepts(value.trim());

/**
 * detailsRefusal names the first details field that shows an error, or null when none does.
 *
 * Each check is the rule the field itself shows its error by, in the order the sections stand:
 * the contact's telephone, its email and its two web addresses, a photo's and a link's address,
 * then a custom field's key and its value against its format.
 */
const detailsRefusal = (details: WaypointDetailsDraft): WaypointDetailsRefusal | null => {
  if (filledAndRefused(details.phone, isWaypointPhone)) {
    return "phoneInvalid";
  }

  if (filledAndRefused(details.email, isWaypointEmail)) {
    return "emailInvalid";
  }

  const addresses = [
    details.website,
    details.bookingUrl,
    ...details.photos.map((photo) => photo.url),
    ...details.links.map((link) => link.url),
  ];
  if (addresses.some((address) => filledAndRefused(address, isWaypointWebUrl))) {
    return "urlInvalid";
  }

  if (
    details.properties.some((property) => filledAndRefused(property.key, isWaypointPropertyKey))
  ) {
    return "keyInvalid";
  }

  const mismatched = details.properties.some(
    (property) => !waypointPropertyValueMatchesFormat(property.value, property.format),
  );

  return mismatched ? "valueFormatInvalid" : null;
};

/**
 * formRefusal names the first field of a form that withholds its save: the name, the line, then
 * the details ({@link detailsRefusal}).
 *
 * An empty name is no error: it clears a point's name and keeps the one a point of interest
 * has. A name of one character is neither empty nor a name, and the bus refuses it.
 */
const formRefusal = (form: WaypointDetailsForm): WaypointDetailsRefusal | null => {
  const name = form.name.trim();
  if (name !== "" && !displayNameSchema.safeParse(name).success) {
    return "nameInvalid";
  }

  // A field caps typing at the ceiling and shortens no value that arrived over it, so a waypoint
  // described before the ceiling stood opens its form already too long.
  if (!descriptionSchema.safeParse(form.description).success) {
    return "descriptionInvalid";
  }

  return detailsRefusal(form.details);
};

/** The members of the details a save writes, each of which replaces its stored value whole. */
const DETAILS_MEMBERS = ["amenities", "contact", "media", "properties", "timing"] as const;

/** What a draft sends, the two ids aside. */
type WaypointDetailsPatch = ReturnType<typeof patchFromDraft>;

/**
 * openedPatches holds the patch each opened draft would send, so a plan asked at every change of
 * a form reads its baseline once.
 */
const openedPatches = new WeakMap<WaypointDetailsDraft, WaypointDetailsPatch>();

/** The patch an opened draft would send, read once per draft. */
const openedPatch = (draft: WaypointDetailsDraft): WaypointDetailsPatch => {
  const held = openedPatches.get(draft);
  if (held !== undefined) {
    return held;
  }

  const patch = patchFromDraft(draft);
  openedPatches.set(draft, patch);

  return patch;
};

/** A text field as the wire holds it: trimmed, and null where nothing is left. */
const orNull = (value: string): string | null => {
  const trimmed = value.trim();

  return trimmed === "" ? null : trimmed;
};

/**
 * waypointSavePlan reads what a save of `form` over `waypoint` sends, whether anything moved since
 * the form opened, and which field withholds the save.
 *
 * **A field that refuses withholds everything.** The name, the glyph and the colour are verbs of
 * their own, sent ahead of the details. A save let through with a details field in error would
 * write them and then have its details refused, leaving the waypoint half saved. So while `refusal`
 * names a field, `steps` is empty.
 *
 * **The order is the identity verbs that moved, then the details that moved.** The rename, the
 * glyph and the recolour, each only where its value moved, since each is a request of its own, then
 * `studio.itinerary.waypoint.setDetails` with the details members and the line that moved, and none
 * of the others: each member it names replaces its stored value whole, so a member sent back as the
 * form opened on it would undo a collaborator's change made since. A form where nothing moved sends
 * nothing, whatever a collaborator changed meanwhile. A caller stops at the first step the bus
 * refuses, which leaves the surface open on the value that was refused.
 *
 * Details the bus would refuse for a reason no field states (two custom fields under one key) are
 * sent alone. The bus's refusal is then what the reader is shown, and no identity verb is written
 * ahead of it.
 *
 * **What counts as moved.** Each field is compared with the value it opened on
 * ({@link WaypointDetailsForm.opened}). A name is compared trimmed. An emptied one clears the name
 * of a point opened under one, as `null` to `studio.itinerary.waypoint.rename`, and is no change
 * over a point of interest, which is never unnamed, or over a point opened with none. The line is
 * compared trimmed. A glyph counts when it is one a reader can pick: an endpoint flag a waypoint
 * carries is sent by no verb. The colour is compared with the one the mark was drawn in as the form
 * opened, `DEFAULT_WAYPOINT_COLOR` for a waypoint saved with none. The details are compared as the
 * patch each would send, member by member, so the keys a form mints for its rows count for nothing.
 *
 * @param itineraryId The itinerary that holds the waypoint.
 * @param waypoint The waypoint as it is saved now: the save names its id, and its mode decides
 * whether an emptied name clears.
 * @param form The form as it stands.
 * @throws {MountayaElementsError} When `form.details.cutoffAt` is an invalid `Date`, as
 * `patchFromDraft` refuses one: an invalid instant is never sent as a cleared cut-off.
 */
export const waypointSavePlan = (
  itineraryId: string,
  waypoint: ItineraryWaypoint,
  form: WaypointDetailsForm,
): WaypointSavePlan => {
  const subject = { itineraryId, waypointId: waypoint.id };
  const { opened } = form;
  const name = form.name.trim();
  const openedName = opened.name.trim();
  // An emptied name is the clear, which only a point takes: a point of interest keeps its name.
  const nameMoved =
    name === "" ? waypoint.mode === "point" && openedName !== "" : name !== openedName;
  const icon = userWaypointIconSchema.safeParse(form.icon);
  const iconMoved = icon.success && icon.data !== opened.icon;
  const colorMoved = form.color !== opened.color;

  const descriptionMoved = form.description.trim() !== opened.description.trim();

  // The details are compared as the patch each side would send, member by member, so a save
  // names the members that moved and no other.
  const patch = patchFromDraft(form.details);
  const baseline = openedPatch(opened.details);
  const movedDetails = DETAILS_MEMBERS.filter(
    (member) => JSON.stringify(patch[member]) !== JSON.stringify(baseline[member]),
  );
  const detailsMoved = descriptionMoved || movedDetails.length > 0;

  const changed = nameMoved || iconMoved || colorMoved || detailsMoved;

  const refusal = formRefusal(form);
  if (refusal !== null) {
    return { changed, refusal, steps: [] };
  }

  const details: WaypointSaveStep | null = detailsMoved
    ? {
        input: {
          ...(movedDetails.includes("amenities") ? { amenities: patch.amenities } : {}),
          ...(movedDetails.includes("contact") ? { contact: patch.contact } : {}),
          ...(movedDetails.includes("media") ? { media: patch.media } : {}),
          ...(movedDetails.includes("properties") ? { properties: patch.properties } : {}),
          ...(movedDetails.includes("timing") ? { timing: patch.timing } : {}),
          ...subject,
          ...(descriptionMoved ? { description: orNull(form.description) } : {}),
        },
        name: "studio.itinerary.waypoint.setDetails",
      }
    : null;
  const accepted =
    details === null ||
    itineraryWaypointsToolContracts["studio.itinerary.waypoint.setDetails"].input.safeParse(
      details.input,
    ).success;
  if (details !== null && !accepted) {
    return { changed, refusal, steps: [details] };
  }

  const steps: WaypointSaveStep[] = [];
  if (nameMoved) {
    steps.push({
      input: { ...subject, name: name === "" ? null : name },
      name: "studio.itinerary.waypoint.rename",
    });
  }

  if (iconMoved) {
    steps.push({
      input: { ...subject, icon: icon.data },
      name: "studio.itinerary.waypoint.setIcon",
    });
  }

  if (colorMoved) {
    steps.push({
      input: { ...subject, color: form.color },
      name: "studio.itinerary.waypoint.recolor",
    });
  }

  if (details !== null) {
    steps.push(details);
  }

  return { changed, refusal, steps };
};
