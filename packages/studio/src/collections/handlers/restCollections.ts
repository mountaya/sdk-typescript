import * as z from "zod";

import type {
  Collection,
  CollectionCreateParams,
  CollectionUpdateParams,
  Mountaya,
  ShareLink,
} from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { type DeclaredFields, declaredBody } from "../../data/rules/requestBody.js";
import { createdIdOf, reconcileMadeWrite } from "../../data/rules/restErrors.js";

/** The members a collection's create declares. */
const collectionCreateFields: DeclaredFields<CollectionCreateParams> = {
  description: true,
  is_private: true,
  name: true,
  organization_id: true,
};

/** The members a collection's update declares. */
const collectionUpdateFields: DeclaredFields<CollectionUpdateParams> = {
  description: true,
  is_private: true,
  name: true,
};

/**
 * collectionWriteEchoSchema is the narrow slice of the collection a create or an
 * update echoes back that a caller actually consumes: the id it chains further
 * writes against, and the organization whose listing the write reshaped (`null`
 * for a personal collection, which belongs to no organization).
 *
 * It is parsed rather than cast, matching the read paths and the share fetchers.
 * The organization is what makes that worth doing: it selects which cache entry
 * gets evicted, so a wire that omitted it would silently leave the wrong listing
 * stale rather than fail, and the collection would go missing from the sidebar
 * until a reload. Null is a value here, not an omission: a personal collection's
 * write is as successful as any other, and refusing its echo would report a
 * persisted change as a failure.
 */
const collectionWriteEchoSchema = z.object({
  id: z.string().min(1),
  organization_id: z.string().min(1).nullable(),
});

/**
 * CollectionWriteEcho is the parsed create/update echo, derived from
 * collectionWriteEchoSchema.
 */
export type CollectionWriteEcho = z.infer<typeof collectionWriteEchoSchema>;

const collectionWriteResponseSchema = z.object({ data: collectionWriteEchoSchema });

/**
 * readWriteAnswer parses the answer of a write the API accepted.
 *
 * By the time there is an answer to read, the write has landed: the collection exists, holds
 * its new name, or has a new share token. An answer the schema refuses is therefore no refusal
 * of the request, and a schema error would read as one (the bus words it as the caller's input
 * being invalid). So the miss is raised as an error of the package's family that names the
 * operation, says the write landed and names what could not be read, with `nextStep` telling
 * the caller how to see the state the write left. The schema's own error is its `cause`.
 *
 * @throws {MountayaElementsError} When `envelope` does not fit `schema`.
 */
const readWriteAnswer = <T>(
  schema: z.ZodType<T>,
  envelope: unknown,
  operation: string,
  nextStep: string,
): T => {
  const parsed = schema.safeParse(envelope);
  if (!parsed.success) {
    // An issue with an empty path is about the answer itself (a body that is no envelope), and
    // an empty name would say nothing was unread.
    const unread = [
      ...new Set(
        parsed.error.issues.map((issue) =>
          issue.path.length === 0 ? "the whole answer" : issue.path.map(String).join("."),
        ),
      ),
    ].join(", ");

    throw new MountayaElementsError(
      `${operation}: the write landed, and its answer could not be read (${unread}). ${nextStep}`,
      { cause: parsed.error },
    );
  }

  return parsed.data;
};

/** What a caller does after a create or an update whose echo could not be read. */
const READ_COLLECTIONS_AGAIN = "Read the collections again before retrying.";

/** What a caller does after a mint or a rotate whose token could not be read. */
const MINT_AGAIN = "Mint the link again to read it.";

/**
 * readCollection reads one collection's record as the API holds it now, `etag` included: the
 * version a later update of it is made conditional on. A non-ok response throws.
 */
export const readCollection = async (client: Mountaya, collectionId: string): Promise<Collection> =>
  (await client.studio.collections.getCollection({ collection_id: collectionId })).data;

/**
 * addItineraryToCollection adds one or more itineraries to a collection. The
 * backend accepts a batch (`{ itinerary_ids }`), so the caller passes an array
 * even for a single itinerary. The success envelope carries no data the caller
 * needs, so this resolves to void; a non-ok response throws so the caller can
 * skip its optimistic update.
 *
 * An add the API made and cannot answer again resolves as one that answered.
 */
export const addItineraryToCollection = async (
  client: Mountaya,
  collectionId: string,
  itineraryIds: string[],
): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.collections.postCollectionItineraries({
        body: { itinerary_ids: itineraryIds },
        collection_id: collectionId,
      });
    },
    () => undefined,
  );

/**
 * removeItineraryFromCollection removes one itinerary from a collection, which leaves the
 * itinerary itself untouched. A removal names one itinerary, so a caller removing several sends
 * one per itinerary. It resolves to void; a non-ok response throws, a 404 among them where the
 * collection does not hold the itinerary.
 *
 * A removal the API made and cannot answer again resolves as one that answered.
 */
export const removeItineraryFromCollection = async (
  client: Mountaya,
  collectionId: string,
  itineraryId: string,
): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.collections.deleteCollectionItinerary({
        collection_id: collectionId,
        itinerary_id: itineraryId,
      });
    },
    () => undefined,
  );

/**
 * setItineraryPositionInCollection sets one itinerary's zero-based display
 * position within a collection, so a reorder moves a single itinerary to a new
 * slot and the backend resequences the rest. The success envelope carries no
 * data the caller needs, so this resolves to void; a non-ok response throws so
 * the caller can revert its optimistic reorder.
 *
 * A move the API made and cannot answer again resolves as one that answered.
 */
export const setItineraryPositionInCollection = async (
  client: Mountaya,
  collectionId: string,
  itineraryId: string,
  position: number,
): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.collections.patchCollectionItinerary({
        body: { position },
        collection_id: collectionId,
        itinerary_id: itineraryId,
      });
    },
    () => undefined,
  );

/**
 * createCollection creates a new collection from a name + description + privacy flag, in
 * the organization the params name or, without one, in the caller's personal scope. It
 * resolves to the echo's id and organization ({@link CollectionWriteEcho}), which is what a
 * caller chains its next write against and keys its cache eviction on. A non-ok response
 * throws (including the 409 a duplicate name produces, which the caller surfaces as a name
 * conflict).
 *
 * A create the API made and cannot answer again is never sent again: it resolves to the
 * collection its first answer's `Location` names, in the organization the params asked for, or
 * to null where that answer named none. Null is a collection that was saved and that the caller
 * cannot name, so it reads its collection listings again rather than creating it a second time.
 *
 * @throws {MountayaElementsError} When the create landed and its echo could not be read
 * ({@link readWriteAnswer}).
 */
export const createCollection = async (
  client: Mountaya,
  params: CollectionCreateParams,
): Promise<CollectionWriteEcho | null> =>
  reconcileMadeWrite<CollectionWriteEcho | null>(
    async () => {
      const envelope = await client.studio.collections.postCollection({
        body: declaredBody(params, collectionCreateFields),
      });

      return readWriteAnswer(
        collectionWriteResponseSchema,
        envelope,
        "create collection",
        READ_COLLECTIONS_AGAIN,
      ).data;
    },
    (answer) => {
      // The collection was made where the create asked for it: the organization the params
      // name, or the personal scope, which names none.
      const id = createdIdOf(answer);

      return id === undefined ? null : { id, organization_id: params.organization_id ?? null };
    },
  );

/**
 * updateCollection updates a collection's metadata (name + description +
 * privacy) and resolves to the echo's id and organization ({@link CollectionWriteEcho}),
 * which names the listing the write reshaped. Every field is optional: the backend
 * `PATCH` keeps the current value of anything omitted, so an inline rename sends
 * the name alone rather than re-sending the unchanged description + privacy. A
 * non-ok response throws (including the 409 a duplicate name produces, which the
 * caller surfaces as a name conflict). `ifMatch` is the `etag` the collection was read under:
 * sent, the update lands only on that version, and a 412 says the collection changed since.
 *
 * An update the API made and cannot answer again resolves to the collection read again, and is
 * never sent a second time.
 *
 * @throws {MountayaElementsError} When the update landed and its echo could not be read
 * ({@link readWriteAnswer}).
 */
export const updateCollection = async (
  client: Mountaya,
  collectionId: string,
  params: CollectionUpdateParams,
  ifMatch?: string,
): Promise<CollectionWriteEcho> =>
  reconcileMadeWrite(
    async () => {
      const envelope = await client.studio.collections.patchCollection({
        body: declaredBody(params, collectionUpdateFields),
        collection_id: collectionId,
        ifMatch,
      });

      return readWriteAnswer(
        collectionWriteResponseSchema,
        envelope,
        "update collection",
        READ_COLLECTIONS_AGAIN,
      ).data;
    },
    async () =>
      readWriteAnswer(
        collectionWriteResponseSchema,
        await client.studio.collections.getCollection({ collection_id: collectionId }),
        "update collection",
        READ_COLLECTIONS_AGAIN,
      ).data,
  );

/**
 * deleteCollection permanently deletes a collection. Its itineraries and zones are
 * not deleted: only the collection grouping is removed.
 * The success envelope carries nothing the caller needs, so this resolves to
 * void; a non-ok response throws.
 *
 * A delete the API made and cannot answer again resolves as one that answered.
 */
export const deleteCollection = async (client: Mountaya, collectionId: string): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.collections.deleteCollection({ collection_id: collectionId });
    },
    () => undefined,
  );

/**
 * collectionShareSchema is a collection's share link as a mint, a rotate or a read answers it.
 * The token is validated at the boundary rather than cast, matching the repo's
 * Zod-parse-at-the-edge norm for write responses.
 *
 * The non-empty bound is load-bearing, not decoration. An empty token parses as a
 * perfectly good string, and a rotate that resolved one would report success while
 * the dialog kept displaying the URL that write had just retired: the user copies a
 * dead link believing the reset landed. An answer that does not fit throws instead
 * ({@link readWriteAnswer}), which the bus classifies and the dialog surfaces as a
 * failure, leaving the old link visible AND saying so.
 */
const collectionShareSchema = z.object({
  created_at: z.date(),
  share_token: z.string().min(1),
});

/** collectionShareResponseSchema is the REST envelope around a minted or rotated share link. */
const collectionShareResponseSchema = z.object({ data: collectionShareSchema });

/**
 * mintCollectionShareLink gets-or-creates the share link for one collection and
 * resolves it. The POST carries no body (the collection id in the path is the
 * whole request) and answers the link already set where there is one, so reopening the share
 * modal returns the same token rather than churning it. Unlike an itinerary link, the token it
 * mints carries the collection's itineraries and zones with it, which is why the backend
 * gates the mint on a grant the collection merely being public does not confer. It
 * authenticates through the client's strategy and Zod-parses the envelope at the
 * boundary; a non-ok response throws a typed API error carrying the status and
 * the backend's own localized sentence, so the tool bus classifies the refusal (a 403
 * becomes `forbidden`) instead of collapsing every failure into a generic internal one.
 */
export const mintCollectionShareLink = async (
  client: Mountaya,
  collectionId: string,
): Promise<ShareLink> => {
  const envelope = await client.studio.collections.postCollectionShareLink({
    collection_id: collectionId,
  });

  return readWriteAnswer(
    collectionShareResponseSchema,
    envelope,
    "mint collection share link",
    MINT_AGAIN,
  ).data;
};

/**
 * rotateCollectionShareLink invalidates the current share token and resolves a fresh
 * one, so the previous link stops authorizing reads immediately. Same bodyless POST +
 * envelope-parse + structured-throw-on-non-ok contract as the mint, on the /rotate
 * path. Rotating and minting both need a write role, so a member whose role is read-only
 * meets a 403 on either, and the structured throw is what lets the bus say so. A collection
 * with no link to rotate is a 409.
 */
export const rotateCollectionShareLink = async (
  client: Mountaya,
  collectionId: string,
): Promise<ShareLink> => {
  const envelope = await client.studio.collections.postCollectionShareLinkRotate({
    collection_id: collectionId,
  });

  return readWriteAnswer(
    collectionShareResponseSchema,
    envelope,
    "rotate collection share link",
    MINT_AGAIN,
  ).data;
};

/**
 * disableCollectionShareLink revokes the collection's share link entirely: the token
 * is cleared and every URL carrying it stops resolving. The success envelope carries
 * nothing the caller needs, a collection with no link included, so this resolves to void; a
 * non-ok response throws the same typed API error the mint and the rotate do.
 */
export const disableCollectionShareLink = async (
  client: Mountaya,
  collectionId: string,
): Promise<void> => {
  await client.studio.collections.deleteCollectionShareLink({
    collection_id: collectionId,
  });
};

/**
 * fetchCollectionShareLink reads the collection's share link without setting one: the link, or
 * `null` where none is set. Reading it needs the write role a mint needs.
 */
export const fetchCollectionShareLink = async (
  client: Mountaya,
  collectionId: string,
): Promise<ShareLink | null> => {
  const envelope = await client.studio.collections.getCollectionShareLink({
    collection_id: collectionId,
  });

  return z.object({ data: collectionShareSchema.nullable() }).parse(envelope).data;
};
