/**
 * What a waypoint-details form holds while it is open, and what it sends when it closes.
 *
 * Three things live here: the draft shape a form binds its inputs to, the projection from a
 * persisted waypoint into one, and the projection back out into the tool input the bus accepts. The
 * seconds-to-minutes conversion happens at this one seam in both directions, because every duration
 * is seconds on the wire and no author thinks in them.
 *
 * Every rule in it is the studio's: what a draft IS, which half-filled rows are dropped, how a
 * minutes field round-trips. A Flutter or SwiftUI waypoint editor binds its own inputs and needs
 * exactly this mapping, and an agent setting a waypoint's details goes through the same tool input
 * with no form at all.
 */

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { SECONDS_PER_MINUTE } from "@mountaya/elements/units";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { WaypointAmenity, WaypointPropertyFormat } from "../../rules/types.js";
import type { StudioIds } from "../../seams/rules/ids.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";

/**
 * WaypointDetailsToolInput is what the dialog dispatches: the tool's own input minus the two ids
 * the caller already holds.
 *
 * Derived from `StudioToolInputs` rather than restated, so a contract change fails `tsc` in the
 * form that builds the patch instead of at the bus, where the only symptom is a refusal the user
 * reads as a failed save.
 *
 * Named for the TOOL rather than borrowing `WaypointDetailsPatch`, which this package publishes for
 * the store. The two are not the same shape and the difference is deliberate: the store's is
 * projected from the wire update params, so a cut-off is a `Date` and a contact carries every
 * field; the bus accepts what a caller can serialise, so a cut-off is an ISO string and a contact
 * may name one field. Both are right for their side, and a single name over both would compile at
 * the seam and fail at the other end of it.
 */
type WaypointDetailsToolInput = Omit<
  StudioToolInputs["studio.itinerary.waypoint.setDetails"],
  "itineraryId" | "waypointId"
>;

/**
 * RowId is a repeatable row's stable key, minted here and never sent.
 *
 * The array index cannot serve, in any framework that reconciles a list by key: deleting the first
 * of three photos would leave the second row's widget (its focus, its selection, its in-flight
 * composition) bound to what is now the third photo's value. A row carries its own identity for
 * exactly as long as the form is open.
 */
interface RowId {
  rowId: string;
}

/** One photo as the form holds it, with both fields present so an input is never uncontrolled. */
export interface PhotoDraft extends RowId {
  caption: string;
  url: string;
}

/** One link as the form holds it. */
export interface LinkDraft extends RowId {
  label: string;
  url: string;
}

/** One customer-defined field as the form holds it, its format defaulted to the plain one. */
export interface PropertyDraft extends RowId {
  format: WaypointPropertyFormat;
  key: string;
  label: string;
  value: string;
}

/**
 * Mints a row's key. Client-only and never persisted: see {@link RowId}.
 *
 * Through the `ids` seam rather than `crypto.randomUUID` directly, so a form rendered server-side
 * or replayed from a recording produces the same keys twice. Defaulted, so a caller with nothing to
 * say about it says nothing: the default is the absence `studioSeamAbsences` states for the ids
 * seam, read from there.
 */
export const mintRowId = (ids: StudioIds = studioSeamAbsences.ids): string => ids.next();

/**
 * WaypointDetailsDraft is the dialog's working state.
 *
 * It is NOT the wire shape, and the differences are all the same difference: the wire spells
 * "nothing here" as null and a controlled input cannot hold null without going uncontrolled. So
 * a text field is `""`, a duration is minutes or null (a number input genuinely has an empty
 * state), and a list is an array that may be empty. {@link patchFromDraft} is the one place the
 * two vocabularies meet.
 */
export interface WaypointDetailsDraft {
  address: string;
  amenities: WaypointAmenity[];
  bookingUrl: string;
  cutoffAt: Date | null;
  email: string;
  links: LinkDraft[];
  openingHours: string;
  phone: string;
  photos: PhotoDraft[];
  properties: PropertyDraft[];
  /**
   * The stop duration the waypoint stores, in seconds, as {@link draftFromWaypoint} read it.
   * Left out for a waypoint that stores none and for a draft built by hand.
   *
   * The contract stores whole seconds and the field shows whole minutes, so a stored ninety
   * seconds shows as 2. {@link patchFromDraft} sends these seconds back for as long as
   * `stopMinutes` is the value they show, so a save that did not touch the field rewrites
   * nothing. A form binds `stopMinutes` and leaves this member as it was read.
   */
  storedStopSeconds?: number | undefined;
  /** The stop duration the minutes field holds, or null for an empty field. */
  stopMinutes: number | null;
  website: string;
}

/**
 * shownMinutes is the whole minutes a field shows for a duration the contract stores in seconds,
 * or null when the field carries nothing.
 *
 * Every duration on a waypoint is seconds on the wire, and no author thinks in them: a hut stop
 * is "twenty minutes", not 1200. The form is minutes throughout and converts at this one seam,
 * which is also why every duration field is integer-only: a fractional minute would round on the
 * way in and read back as a different number than the one that was typed.
 */
const shownMinutes = (seconds: number | null | undefined): number | null =>
  seconds == null ? null : Math.round(seconds / SECONDS_PER_MINUTE);

/** storedSeconds is the seconds the contract stores for a field's minutes, whole minutes first. */
const storedSeconds = (minutes: number | null): number | null =>
  minutes === null ? null : Math.round(minutes) * SECONDS_PER_MINUTE;

/**
 * stopSeconds is the stop duration a draft sends: the seconds the waypoint stores while the
 * minutes field still shows them, and the field's whole minutes once the author changed it.
 *
 * "Changed" is read off the value and no flag: a field edited back to what it showed is a field
 * that says what it said, so the stored seconds stand.
 */
const stopSeconds = (draft: WaypointDetailsDraft): number | null => {
  const stored = draft.storedStopSeconds;

  return stored !== undefined && shownMinutes(stored) === draft.stopMinutes
    ? stored
    : storedSeconds(draft.stopMinutes);
};

/**
 * cutoffInstant is a draft's cut-off as the RFC 3339 string the contract takes, or null for none.
 *
 * @throws {MountayaElementsError} When the cut-off is an invalid `Date`. It is refused and never
 * read as "no cut-off": sending null would clear a cut-off the author meant to set.
 */
const cutoffInstant = (cutoffAt: Date | null): string | null => {
  if (cutoffAt === null) {
    return null;
  }

  if (Number.isNaN(cutoffAt.getTime())) {
    throw new MountayaElementsError(
      "patch waypoint details: the cut-off is no valid date. Set it to a date and a time, or clear it.",
    );
  }

  return cutoffAt.toISOString();
};

/** A nullable wire string as a controlled input's value. */
const text = (value: string | null | undefined): string => value ?? "";

/**
 * A controlled input's value back on the wire.
 *
 * Trimmed first, so a field holding only spaces clears rather than storing whitespace that reads
 * as a set value everywhere it is checked for presence.
 */
const orNull = (value: string): string | null => {
  const trimmed = value.trim();

  return trimmed === "" ? null : trimmed;
};

/**
 * Reads a saved waypoint into the dialog's working state.
 *
 * Every field is defaulted rather than trusted. A waypoint served by a deployment older than these
 * members carries none of them, and an itinerary whose author only ever set a phone number carries
 * a `contact` whose other members are null: both have to open the same form.
 */
export const draftFromWaypoint = (waypoint: ItineraryWaypoint): WaypointDetailsDraft => ({
  // Left out, and not stated as undefined, for a waypoint that stores no stop duration.
  ...(waypoint.timing?.stop_duration == null
    ? {}
    : { storedStopSeconds: waypoint.timing.stop_duration }),
  address: text(waypoint.contact?.address),
  amenities: [...(waypoint.amenities ?? [])],
  bookingUrl: text(waypoint.contact?.booking_url),
  cutoffAt: waypoint.timing?.cutoff_at ?? null,
  email: text(waypoint.contact?.email),
  links: (waypoint.media?.links ?? []).map((link) => ({
    label: link.label,
    rowId: mintRowId(),
    url: link.url,
  })),
  openingHours: text(waypoint.contact?.opening_hours),
  phone: text(waypoint.contact?.phone),
  photos: (waypoint.media?.photos ?? []).map((photo) => ({
    caption: text(photo.caption),
    rowId: mintRowId(),
    url: photo.url,
  })),
  properties: (waypoint.properties ?? []).map((property) => ({
    format: property.format ?? "text",
    key: property.key,
    label: property.label,
    rowId: mintRowId(),
    value: property.value,
  })),
  stopMinutes: shownMinutes(waypoint.timing?.stop_duration),
  website: text(waypoint.contact?.website),
});

/**
 * Builds the patch the tool takes from the dialog's working state.
 *
 * **Every member is named.** Each one REPLACES its stored value wholesale, so the patch is the
 * whole of what the form says about the waypoint, and `waypointSavePlan` compares it member by
 * member with the patch of the form as it opened to send the members that moved. A section the
 * author emptied is `null` rather than an object of nulls, which is what makes a cleared field
 * read as cleared everywhere instead of as an empty shell that still exists.
 *
 * `cutoff_at` goes out as RFC 3339 because the contract is a string there; the handler turns it
 * into the `Date` the client takes. `toISOString` is UTC, which is correct: the instant is the
 * instant, and only its SPELLING is local.
 *
 * `stop_duration` goes out as the seconds the waypoint stores while the minutes field still shows
 * them (`storedStopSeconds`), and as the field's whole minutes once the author changed it. A save
 * that did not touch the field therefore sends back a stored ninety seconds as ninety.
 *
 * @throws {MountayaElementsError} When `draft.cutoffAt` is an invalid `Date`. An invalid instant is
 * refused and never sent as a cleared cut-off.
 */
export const patchFromDraft = (draft: WaypointDetailsDraft): WaypointDetailsToolInput => {
  const timing = {
    cutoff_at: cutoffInstant(draft.cutoffAt),
    stop_duration: stopSeconds(draft),
  };

  const contact = {
    address: orNull(draft.address),
    booking_url: orNull(draft.bookingUrl),
    email: orNull(draft.email),
    opening_hours: orNull(draft.openingHours),
    phone: orNull(draft.phone),
    website: orNull(draft.website),
  };

  // A photo needs a URL to be a photo; a link needs both halves. A half-filled row is the one the
  // author is still typing, and dropping it here is what lets the list keep an empty row for them
  // to type INTO without that row failing the save.
  //
  // `rowId` is dropped by construction: each row is rebuilt from its own fields rather than
  // spread, so the form's own row key can never reach the wire as an extra property the
  // contract does not admit.
  const photos = draft.photos
    .filter((photo) => photo.url.trim() !== "")
    .map((photo) => ({ caption: orNull(photo.caption), url: photo.url.trim() }));

  const links = draft.links
    .filter((link) => link.label.trim() !== "" && link.url.trim() !== "")
    .map((link) => ({ label: link.label.trim(), url: link.url.trim() }));

  const properties = draft.properties
    .filter((property) => property.key.trim() !== "" && property.label.trim() !== "")
    .map((property) => ({
      format: property.format,
      key: property.key.trim(),
      label: property.label.trim(),
      value: property.value.trim(),
    }));

  const media = { links, photos };

  return {
    amenities: draft.amenities,
    contact: Object.values(contact).every((value) => value === null) ? null : contact,
    media: links.length === 0 && photos.length === 0 ? null : media,
    properties: properties.length === 0 ? null : properties,
    timing: Object.values(timing).every((value) => value === null) ? null : timing,
  };
};

/**
 * The keys already spoken for, so a new custom field can propose one that is free.
 *
 * A duplicate key is refused by the tool rather than deduped, which is the right call and a poor
 * thing to discover on Save: the picker proposes `field-2` rather than a second `field-1`.
 */
export const nextPropertyKey = (properties: readonly PropertyDraft[]): string => {
  const taken = new Set(properties.map((property) => property.key));

  let index = properties.length + 1;
  while (taken.has(`field-${index}`)) {
    index += 1;
  }

  return `field-${index}`;
};
