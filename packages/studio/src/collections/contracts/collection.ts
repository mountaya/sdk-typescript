/**
 * Collections: the folders an itinerary or a zone belongs to, and the dialogs that manage them.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * A collection holds TWO families, and they are kept apart on purpose. `addItinerary` /
 * `removeItinerary` and `addZone` / `removeZone` are separate verbs rather than one polymorphic
 * pair, because the two resources are separate everywhere below this line: different endpoints,
 * different membership reads, different things going stale when one moves. What is shared is the
 * dialog: `manage.open` takes an entity-tagged target, and the surface behind it dispatches
 * whichever family that target names.
 *
 * A collection is scoped by ONE organization and never moves between them. Omitting
 * `organizationId` on a create files it in the caller's personal scope, which is the only
 * sensible answer for a caller with no scope of its own. A folder only ever holds resources from
 * its own organization, so a personal collection cannot take an organization's itinerary.
 *
 * A `studio.collection` verb another topic implements is stated in that topic's own contracts, in
 * a module of this name: the zones topic states `addZone` and `removeZone`.
 */

import * as z from "zod";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { descriptionSchema, displayNameSchema } from "../../edit/rules/draftMetadata.js";
import { collectionsTargetSchema, editingCollectionSchema } from "../stores/collections.js";

/** The one id every collection-scoped verb that names nothing narrower is keyed on. */
const collectionRefInput = z.object({ collectionId: z.string() });

/** The two ids an itinerary's membership in a collection is keyed on. */
const itineraryMembershipInput = z.object({
  collectionId: z.string(),
  itineraryId: z.string(),
});

/**
 * collectionNameSchema is what a collection is called: the package's one display-name rule
 * ({@link displayNameSchema}), which the collection form validates against too, so the tool and
 * the form refuse the same name before the request goes out and never after it comes back.
 */
const collectionNameSchema = displayNameSchema;

/**
 * collectionDescriptionSchema is a collection's optional one-liner: the package's one
 * description rule ({@link descriptionSchema}).
 *
 * Optional where a verb takes it because it is optional on the wire: a create omits it (or
 * sends text that trims to nothing) for a collection with none, and a read reports that as
 * `null`.
 */
const collectionDescriptionSchema = descriptionSchema;

/**
 * Every `studio.collection` verb the collections topic implements, keyed by the name the bus
 * dispatches.
 */
export const collectionToolContracts = {
  "studio.collection.addItinerary": {
    capability: "editor",
    description: "Add an itinerary to a collection.",
    input: itineraryMembershipInput,
    output: toolNoDataSchema,
  },
  "studio.collection.create": {
    capability: "editor",
    description:
      "Create a new collection, optionally adding an itinerary to it as part of the same action. Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no collection.",
    // `itineraryId` is the create-while-organizing flow: the itinerary goes in the moment the
    // collection exists, so a picker reopened afterwards shows it already ticked. Absent when a
    // collection is created empty.
    input: z.object({
      description: collectionDescriptionSchema.optional(),
      isPrivate: z.boolean(),
      itineraryId: z.string().optional(),
      name: collectionNameSchema,
      // Omitted for the caller's personal space.
      organizationId: z.string().optional(),
    }),
    // The id of the collection it created, so a caller can act on it in the same gesture, or the
    // empty string for a collection that was saved and that nothing names: a create the API made
    // and could not answer again, with no `Location` to read. `failedCollectionIds` is always
    // there, the member every create verb reports a failed attach by: empty when the itinerary
    // asked for went in or none was asked for, and naming the collection when the itinerary was
    // refused.
    output: z.strictObject({
      collectionId: z.string(),
      failedCollectionIds: z.array(z.string()),
    }),
  },
  "studio.collection.createClose": {
    capability: "authenticated",
    description: "Close the new-collection modal.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.collection.createOpen": {
    capability: "authenticated",
    description: "Open the new-collection modal.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.collection.delete": {
    capability: "editor",
    description: "Permanently delete a collection.",
    input: collectionRefInput,
    output: toolNoDataSchema,
  },
  "studio.collection.editClose": {
    capability: "authenticated",
    description: "Close the edit-collection dialog.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.collection.editOpen": {
    capability: "authenticated",
    description: "Open the dialog for editing a collection's name, description, and privacy.",
    // The dialog is bound by its seed rather than by an id it would then have to resolve: the
    // whole editable record rides in, so the fields are populated before anything is read.
    input: editingCollectionSchema,
    output: toolNoDataSchema,
  },
  "studio.collection.manage.close": {
    capability: "authenticated",
    description: "Close the manage-collections dialog.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.collection.manage.open": {
    capability: "authenticated",
    description:
      "Open the dialog for managing which collections an entity (an itinerary or a zone) belongs to.",
    // One dialog serves both families, so the target carries which one it is for and the surface
    // dispatches the matching add/remove pair.
    input: collectionsTargetSchema,
    output: toolNoDataSchema,
  },
  "studio.collection.openForEdit": {
    capability: "authenticated",
    description: "Point the studio's collection surface at one collection so it opens for editing.",
    input: collectionRefInput,
    // It sets a slot and reads nothing back, so no later open overtakes it and it answers no
    // `opened`, where the itinerary's and the zone's opens do.
    output: toolNoDataSchema,
  },
  "studio.collection.removeItinerary": {
    capability: "editor",
    description: "Remove an itinerary from a collection.",
    input: itineraryMembershipInput,
    output: toolNoDataSchema,
  },
  "studio.collection.reorderItinerary": {
    capability: "editor",
    description: "Set an itinerary's display position within a collection.",
    // Zero-based, and a non-negative integer rather than a free number: the backend takes the
    // same constraint, so a malformed index is refused here instead of round-tripping.
    input: z.object({
      collectionId: z.string(),
      itineraryId: z.string(),
      position: z.number().int().min(0),
    }),
    output: toolNoDataSchema,
  },
  "studio.collection.update": {
    capability: "editor",
    description:
      "Update a collection's name, description, and/or privacy. Anything left out keeps its current value; a `null` description clears it.",
    // All three are optional because the write keeps the current value of anything omitted. That
    // is what lets an inline rename send the name alone instead of restating a description it
    // would otherwise have to invent, and clobber. A description is cleared with `null`, which
    // is how the write tells "clear it" from "leave it alone".
    input: z.object({
      collectionId: z.string(),
      description: collectionDescriptionSchema.nullable().optional(),
      isPrivate: z.boolean().optional(),
      name: collectionNameSchema.optional(),
    }),
    output: toolNoDataSchema,
  },
} as const;
