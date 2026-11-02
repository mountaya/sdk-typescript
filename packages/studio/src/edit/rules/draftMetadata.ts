import * as z from "zod";

/**
 * The bus-boundary validators for the metadata a draft itinerary stages before it is
 * persisted: the shared display-name rule plus the activity, owning organization, privacy,
 * and collections inputs.
 *
 * They are schemas rather than checks so that both ends of a draft flow are held to one rule.
 * A form validating as the user types and a tool validating what an agent submits are the
 * same question asked twice, and the only way they cannot disagree is to be the same object.
 */

/**
 * DISPLAY_NAME_MAX_LENGTH is the ceiling {@link displayNameSchema} enforces, named because
 * a couple of surfaces need the NUMBER rather than the rule: a proposed default name has to
 * be truncated to fit, or the form opens with its confirm already disabled over a name the
 * user never typed. Everything that merely VALIDATES a name should parse with the schema
 * instead of comparing against this.
 */
export const DISPLAY_NAME_MAX_LENGTH = 30;

/**
 * DISPLAY_NAME_MIN_LENGTH is the floor {@link displayNameSchema} enforces: the fewest characters
 * a display name holds once trimmed.
 */
export const DISPLAY_NAME_MIN_LENGTH = 2;

/**
 * displayNameSchema validates a segment/itinerary display name: it trims surrounding
 * whitespace, then requires {@link DISPLAY_NAME_MIN_LENGTH} to {@link DISPLAY_NAME_MAX_LENGTH}
 * characters, the constraint the API enforces, so an invalid name is rejected at the bus
 * boundary before any request goes out. It is the single source of truth for that rule: the
 * create/rename/commit tool inputs build on it, and the editor forms import it so their
 * client-side validation cannot drift from the boundary the bus re-applies.
 * {@link draftNameInput} stays free-form (an in-progress value); the confirm/commit gate
 * applies this rule.
 *
 * A character is a code point, as the contract's `maxLength` counts it and as Zod counts a
 * string's length: an emoji is one character, though it is two UTF-16 units to `.length`.
 */
export const displayNameSchema = z
  .string()
  .trim()
  .min(DISPLAY_NAME_MIN_LENGTH)
  .max(DISPLAY_NAME_MAX_LENGTH);

/**
 * fitDisplayName turns text nobody typed (a derived zone name, a map feature's name) into a
 * display name the API accepts: whitespace collapsed, then cut back to the last whole word that
 * fits, or at the ceiling for one overlong word. Under two characters it answers the empty
 * string, which the caller replaces with its own default. Typed text is validated with
 * {@link displayNameSchema}, never rewritten.
 *
 * It counts and cuts in code points, as the ceiling is counted. Counting UTF-16 units instead
 * would cut a name holding an emoji shorter than the API requires, and cutting at a unit rather
 * than a code point could split an emoji in half, leaving a lone surrogate in the name.
 */
export const fitDisplayName = (text: string): string => {
  const collapsed = text.replace(/\s+/g, " ").trim();
  const characters = Array.from(collapsed);
  // One character past the ceiling, so a word ending exactly at the ceiling is kept whole.
  const lead = characters.slice(0, DISPLAY_NAME_MAX_LENGTH + 1).join("");
  const boundary = lead.lastIndexOf(" ");
  const fitted =
    characters.length <= DISPLAY_NAME_MAX_LENGTH
      ? collapsed
      : boundary > 0
        ? lead.slice(0, boundary).trimEnd()
        : characters.slice(0, DISPLAY_NAME_MAX_LENGTH).join("");

  return displayNameSchema.safeParse(fitted).success ? fitted : "";
};

/**
 * DESCRIPTION_MAX_LENGTH is the ceiling on the free-text line under a name, wherever one is
 * offered: an itinerary's, a collection's, a place's.
 *
 * One number rather than one per resource, because the API's own validator is one rule shared
 * across all of them: a second spelling here would be a second answer to "why was my paste cut
 * off on this form and not that one". Named for the same reason the name ceiling is: a field
 * caps typing with the NUMBER, and only a save VALIDATES with the schema.
 */
export const DESCRIPTION_MAX_LENGTH = 100;

/**
 * descriptionSchema validates the free-text line under a name: trimmed, and at most
 * {@link DESCRIPTION_MAX_LENGTH} characters.
 *
 * There is no minimum, unlike the name's. An empty description is how a resource says it has
 * none, and a form that refused one would make the field mandatory by accident.
 */
export const descriptionSchema = z.string().trim().max(DESCRIPTION_MAX_LENGTH);

/** draftActivityInput validates the activity override on a draft session (null clears it). */
export const draftActivityInput = z.object({
  activityId: z.string().nullable(),
});

/** draftNameInput validates the editable itinerary name on a draft session. */
export const draftNameInput = z.object({
  name: z.string(),
});

/** draftOrganizationInput validates the owning organization id (null clears it). */
export const draftOrganizationInput = z.object({
  organizationId: z.string().nullable(),
});

/** draftPrivateInput validates the privacy flag on a draft session. */
export const draftPrivateInput = z.object({
  isPrivate: z.boolean(),
});

/** draftCollectionsInput validates the collections the draft itinerary will be added to. */
export const draftCollectionsInput = z.object({
  collectionIds: z.array(z.string()),
});
