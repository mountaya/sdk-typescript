import { descriptionSchema, displayNameSchema } from "../../edit/rules/draftMetadata.js";

/**
 * What a zone is called and described by, as the bounds the zone tools hold both to.
 *
 * The name and description bounds stand in a module of their own, apart from the rules a zone
 * form decides with. The tool contracts parse against them, and a module that validates a tool
 * call reads them here and carries no form rule. The form's rules publish the same names on.
 */

/**
 * zoneNameSchema is what a zone is called: 2 to 30 characters once trimmed. A name is also unique
 * within the owning organization, which only the API can tell: a taken one is refused with a
 * `conflict`.
 *
 * A contract and no form rule: the tool handlers parse against it, so a form deciding when its
 * Save is available reads the same answer the bus gives. It is the studio's shared rule, since a
 * zone is named like every other resource.
 */
export const zoneNameSchema = displayNameSchema;

/**
 * zoneDescriptionSchema is the free text beside a zone's name: at most 100 characters once
 * trimmed, and optional. A create omits it for none; an update clears it with `null`, or with text
 * that trims to nothing.
 *
 * A contract for the reason {@link zoneNameSchema} is one, and the studio's shared rule likewise.
 */
export const zoneDescriptionSchema = descriptionSchema;
