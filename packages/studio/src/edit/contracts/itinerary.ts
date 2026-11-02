/**
 * The `studio.itinerary` verb the edit topic implements: creating an itinerary.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The itinerary namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { displayNameSchema } from "../rules/draftMetadata.js";

/**
 * createdItineraryOutputSchema is the `output` of a verb that makes an itinerary: the new
 * itinerary's id and the collections it could not be attached to.
 *
 * `failedCollectionIds` is always there, and empty when every chosen collection took the
 * itinerary or none was chosen. An attach runs after the itinerary exists, so one that fails
 * never fails the verb: the answer is `ok` and names the collections left out.
 *
 * `itineraryId` is the empty string for an itinerary a create or a committed draft saved and that
 * nothing names: a POST the API made and could not answer again, with no `Location` to read it
 * at. The answer is `ok` all the same, the create surface or the session is closed, every chosen
 * collection is named as left out, and the itinerary listings are read again so it shows there;
 * it is never sent again.
 *
 * `studio.itinerary.create`, `studio.itinerary.import.confirm` and
 * `studio.itinerary.suggest.commit` state it.
 *
 * Strict, because the answer is these members and nothing beside them.
 */
export const createdItineraryOutputSchema = z.strictObject({
  failedCollectionIds: z.array(z.string()),
  itineraryId: z.string(),
});

/** Every `itinerary` verb the edit topic implements, keyed by the name the bus dispatches. */
export const itineraryEditToolContracts = {
  "studio.itinerary.create": {
    capability: "editor",
    description:
      "Create a new itinerary from an activity and a name (with an optional owning organization), set it as the active itinerary, and return its id. The activity is fixed at creation and cannot be changed afterward. Returns `edit-in-progress` while an edit is armed or another create is out: commit or cancel that edit first. While the create is out it holds the editor, and a segment, waypoint or zone edit begin and a split pick answer `edit-in-progress: create`. Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no itinerary.",
    input: z.object({
      activityId: z.string(),
      collectionIds: z.array(z.string()).optional(),
      // Private by default, so a create that omits the toggle lands private the way the import
      // flow does. The wire field is required, so the default is also what guarantees the
      // request always carries a concrete visibility rather than none.
      isPrivate: z.boolean().default(true),
      name: displayNameSchema,
      // Omitted when the caller has no writable organization, which is how the backend is told
      // to fall back to the authenticated user's own.
      organizationId: z.string().optional(),
    }),
    output: createdItineraryOutputSchema,
  },
} as const;
