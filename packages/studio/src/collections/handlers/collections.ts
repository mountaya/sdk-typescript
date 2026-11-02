import { codeForThrown } from "../../bus/rules/handlerErrors.js";
import { evictResources, invalidateLanded } from "../../data/rules/cache.js";
import { isPreconditionFailed } from "../../data/rules/restErrors.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireWritableScope } from "../../viewer/rules/scope.js";
import { refreshHeldCollection } from "./heldCollection.js";
import {
  addItineraryToCollection,
  createCollection as createCollectionRequest,
  deleteCollection as deleteCollectionRequest,
  removeItineraryFromCollection,
  setItineraryPositionInCollection,
  updateCollection as updateCollectionRequest,
} from "./restCollections.js";

/**
 * invalidateMembership invalidates the entries a collection-membership change reshapes: every
 * collection listing, since each serves the collection's record and its counts and the picker
 * of the collections holding the itinerary moves with it; the collection's own record and its
 * contents; every itinerary listing, since a listing filtered by `in_collection` holds the
 * itinerary or not by this write; and the collection's tile SPECIFICATION.
 *
 * The specification is the collection's render-layer set, so adding or removing an itinerary
 * changes exactly what the embed and share surfaces draw. Left warm, a route filed into a shared
 * folder stays off the map every visitor of that folder sees. The invalidations are
 * independent, so they run together.
 *
 * A membership change moves the collection's version, so the collection's record, where the
 * studio holds one, is read again ({@link refreshHeldCollection}): a later update of the
 * collection is then conditional on the version the change left.
 *
 * It runs once the membership write has landed, so a cache that fails to invalidate fails
 * nothing ({@link invalidateLanded}).
 */
const invalidateMembership = async (
  api: NonNullable<StudioToolContext["api"]>,
  collectionId: string,
): Promise<void> => {
  await invalidateLanded(
    api.cache,
    { kind: "collections" },
    { id: collectionId, kind: "collection" },
    { id: collectionId, kind: "collectionItineraries" },
    { kind: "itineraries" },
    { id: collectionId, kind: "collectionSpecification" },
  );
  await refreshHeldCollection(api.client, api.cache, collectionId);
};

/**
 * invalidateCollectionListing invalidates the entries the existence or the metadata of a
 * collection makes stale, the one class of write where a listing row genuinely changes
 * (create, update, delete): every collection listing, and every itinerary listing, since a
 * listing filtered by `in_collection` holds an itinerary by the collections that exist.
 *
 * Every collection listing rather than the one the reader has open: a listing covers the
 * key's organization whatever it is filtered by, so a collection created, renamed or deleted
 * reaches each of them. ctx is the first positional parameter.
 *
 * It runs once the collection's write has landed, so a cache that fails to invalidate fails
 * nothing ({@link invalidateLanded}).
 */
const invalidateCollectionListing = async (ctx: StudioToolContext): Promise<void> => {
  if (!ctx.api) {
    return;
  }

  await invalidateLanded(ctx.api.cache, { kind: "collections" }, { kind: "itineraries" });
};

/**
 * openForEdit points the studio's collection surface at one collection, so
 * activating a search-result collection lands the user on it directly. There is
 * no per-collection GET in the REST layer (the listing surface fans out a single
 * fetch the manage screens then filter by id), so the handler sets the active
 * collection slot in the UI store; the consuming component reads it through a
 * narrow selector and renders the collection's contents.
 */
export const openForEdit: StudioToolDefinition<"studio.collection.openForEdit"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setActiveCollectionId(input.collectionId);

    return { ok: true, summary: `Opened collection ${input.collectionId}.` };
  },
};

/**
 * openManageCollections opens the manage-collections modal for one entity (an
 * itinerary or a zone) by setting the entity-typed collections target in the UI
 * store. The parsed input IS the store's CollectionsTarget, so the handler
 * forwards it unchanged. The shared modal reads the target, loads the user's
 * editable collections, and dispatches the family's add/remove tools (the
 * itinerary or the zone variant) plus the shared create. ctx is the first
 * positional parameter.
 */
export const openManageCollections: StudioToolDefinition<"studio.collection.manage.open"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setCollectionsTarget(input);

    return {
      ok: true,
      summary: `Opened collection management for ${input.entity} ${input.entityId}.`,
    };
  },
};

/**
 * closeManageCollections closes the manage-collections modal by clearing the
 * collections target.
 */
export const closeManageCollections: StudioToolDefinition<"studio.collection.manage.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setCollectionsTarget(null);

    return { ok: true, summary: "Closed collection management." };
  },
};

/**
 * addItinerary adds one itinerary to a collection, then invalidates the caches a
 * membership change reshapes ({@link invalidateMembership}) so the picker, the listings
 * and the collection's rendered layers reflect the new membership. Persisting,
 * so it needs the api seam: without one it answers a `no-api` failure.
 */
export const addItinerary: StudioToolDefinition<"studio.collection.addItinerary"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return {
        code: "no-api",
        error: "add itinerary to collection: no persistence seam",
        ok: false,
      };
    }

    await addItineraryToCollection(ctx.api.client, input.collectionId, [input.itineraryId]);
    await invalidateMembership(ctx.api, input.collectionId);

    return {
      ok: true,
      summary: `Added itinerary ${input.itineraryId} to collection ${input.collectionId}.`,
    };
  },
};

/**
 * removeItinerary removes one itinerary from a collection, then invalidates the
 * same caches as the add so the membership picker and sidebar both update.
 * Persisting, so it needs the api seam: without one it answers a `no-api` failure.
 */
export const removeItinerary: StudioToolDefinition<"studio.collection.removeItinerary"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return {
        code: "no-api",
        error: "remove itinerary from collection: no persistence seam",
        ok: false,
      };
    }

    await removeItineraryFromCollection(ctx.api.client, input.collectionId, input.itineraryId);
    await invalidateMembership(ctx.api, input.collectionId);

    return {
      ok: true,
      summary: `Removed itinerary ${input.itineraryId} from collection ${input.collectionId}.`,
    };
  },
};

/**
 * reorderItinerary moves one itinerary to a new display position within a
 * collection, then invalidates the collection's contents so a listing of them reflects
 * the new order. A reorder leaves an itinerary's membership and every listing untouched, so
 * none of those caches is invalidated. It does move the collection's version, so its record is
 * marked stale too, and read again where the studio holds one ({@link refreshHeldCollection}),
 * so a later update is conditional on the version the reorder left. Persisting, so it needs the
 * api seam: without one it answers a `no-api` failure.
 */
export const reorderItinerary: StudioToolDefinition<"studio.collection.reorderItinerary"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return {
        code: "no-api",
        error: "reorder itinerary in collection: no persistence seam",
        ok: false,
      };
    }

    await setItineraryPositionInCollection(
      ctx.api.client,
      input.collectionId,
      input.itineraryId,
      input.position,
    );
    await invalidateLanded(
      ctx.api.cache,
      { id: input.collectionId, kind: "collectionItineraries" },
      { id: input.collectionId, kind: "collection" },
    );
    await refreshHeldCollection(ctx.api.client, ctx.api.cache, input.collectionId);

    return {
      ok: true,
      summary: `Moved itinerary ${input.itineraryId} to position ${input.position} in collection ${input.collectionId}.`,
    };
  },
};

/**
 * createCollection creates a new collection and, when an itinerary id is
 * given, adds that itinerary into it immediately: the "create a collection in
 * the process of organizing an itinerary" flow. It then invalidates the
 * listings and the membership caches so the new collection (already containing
 * the itinerary) appears pre-checked in the reopened picker.
 * Persisting, so it needs the api seam: without one it answers a `no-api` failure. A
 * 409 from a duplicate name surfaces to the modal, which maps it onto the name field.
 *
 * The create and the add are separate requests, and the add can be refused by itself: a
 * personal collection takes no organization's itinerary. A collection that was created is
 * reported as created whatever the add answered, since a failure would leave it out of every
 * listing and send a retry into the name conflict of the collection the first attempt left. So
 * when the add is refused the result is still a success that carries the new id, names the
 * refusal's code in its summary, and lists the collection under `failedCollectionIds`, the
 * member every create flow reports a failed attach by and `failedCollectionIdsOf` reads, which
 * is otherwise empty. The listings are invalidated either way, and the membership caches only
 * when the itinerary went in.
 *
 * A scope that takes no collection ({@link requireWritableScope}) is refused before anything is
 * sent: an organization whose agreement does not include Map Studio answers `upgrade-required`.
 *
 * A create the API made and could not answer again is saved, and reconciled as one. Where
 * nothing names the collection it made, the answer is `ok` with an empty `collectionId`, the
 * answer a surface already reads as a collection that exists and that it cannot act on, and the
 * listings are read again. It is never answered as a taken name nor sent again.
 */
export const createCollection: StudioToolDefinition<"studio.collection.create"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "create collection: no persistence seam", ok: false };
    }

    const refused = requireWritableScope(ctx, "collection", input.organizationId);
    if (refused) {
      return refused;
    }

    const collection = await createCollectionRequest(ctx.api.client, {
      // Optional on the wire as well as here: an absent or empty description is
      // "none", which a create says by leaving the field out.
      description: input.description ? input.description : undefined,
      is_private: input.isPrivate,
      name: input.name,
      // Absent means the caller's personal scope; a surface filing an
      // organization's resource sends that organization so the collection is
      // created where the resource can actually be added.
      organization_id: input.organizationId,
    });

    if (collection === null) {
      // Saved, and nothing names the collection it made: the API made the create and could not
      // answer it again. It is never sent again. The listings are read again, so it shows there,
      // and the itinerary asked for is not in it, since no id is left to add it under.
      await invalidateCollectionListing(ctx);

      return {
        data: { collectionId: "", failedCollectionIds: [] },
        ok: true,
        summary:
          `Saved collection “${input.name}”. Its answer could not be given again, so the ` +
          "collection listings are read again and it shows once they answer" +
          (input.itineraryId ? `; itinerary ${input.itineraryId} was not added to it.` : "."),
      };
    }

    // The code the add was refused under, or null when it landed or none was asked for.
    let refusedAdd: string | null = null;
    if (input.itineraryId) {
      try {
        await addItineraryToCollection(ctx.api.client, collection.id, [input.itineraryId]);
      } catch (error) {
        // The collection exists. The refusal is the add's, and it is reported beside the
        // creation and never in its place.
        refusedAdd = codeForThrown(error) ?? "internal";
      }
    }

    // The new collection has to show up in every collection listing, whether or not an
    // itinerary went in with it.
    await invalidateCollectionListing(ctx);

    if (input.itineraryId && refusedAdd === null) {
      await invalidateMembership(ctx.api, collection.id);
    }

    if (refusedAdd !== null) {
      return {
        data: { collectionId: collection.id, failedCollectionIds: [collection.id] },
        ok: true,
        summary:
          `Created collection “${input.name}” (${collection.id}). Itinerary ` +
          `${input.itineraryId} was not added to it: ${refusedAdd}.`,
      };
    }

    // Return the new collection id so a caller that could not use the atomic
    // itinerary-add (a zone target) can chain its own add against it.
    return {
      data: { collectionId: collection.id, failedCollectionIds: [] },
      ok: true,
      summary: `Created collection “${input.name}”.`,
    };
  },
};

/**
 * createOpen opens the dedicated new-collection modal: a minimal name + privacy
 * form distinct from the manage-collections dialog (which is keyed to an
 * itinerary's membership and offers an inline create-in-the-process flow). It
 * sets the openModal slot to `"newCollection"` so the studio root mounts the
 * modal; submission dispatches studio.collection.create with no itineraryId,
 * which only creates the collection. The modal slot is decoupled from the
 * sidenav body so opening this modal leaves the sidenav chrome visible.
 */
export const createOpen: StudioToolDefinition<"studio.collection.createOpen"> = {
  handler: (ctx) => {
    ctx.ui.getState().setOpenModal("newCollection");

    return { ok: true, summary: "Opened the new-collection modal." };
  },
};

/**
 * createClose closes the dedicated new-collection modal by clearing the
 * openModal slot. Pairing the open and close on the bus keeps the modal's
 * lifecycle on the single mutation surface: a human cancel and an agent
 * close drive the same path.
 */
export const createClose: StudioToolDefinition<"studio.collection.createClose"> = {
  handler: (ctx) => {
    ctx.ui.getState().setOpenModal(null);

    return { ok: true, summary: "Closed the new-collection modal." };
  },
};

/**
 * updateCollection updates a collection's metadata (name + description + privacy), then
 * invalidates the listings so the renamed collection appears everywhere it shows. The update
 * is conditional on the `etag` of the collection the studio holds, where it holds one: a
 * collection somebody changed since answers 412, a `conflict` the bus tags as a moved version, so
 * a form reads it as a change since the reader opened the collection and never as a taken name,
 * and its record is read again ({@link refreshHeldCollection}), so the next attempt is
 * conditional on the version it would overwrite. Persisting, so it needs the api seam: without
 * one it answers a `no-api` failure. A 409 from a duplicate name surfaces to the caller, which
 * maps it onto the name field. The backend authorizes it for a write role in the organization
 * that owns the collection, and on top of it the collection's authorship or the owner or admin
 * role there (`canEditCollectionMetadata`); a personal collection, for its author.
 *
 * It also invalidates the collection's own entry (`{ kind: "collection", id }`), which no
 * listing ref reaches. A surface holding only an id reads that entry (the embed wizard titles
 * itself from it, and its private/public notice reads the privacy flag), so a warm entry would
 * keep showing the name and the privacy this write just replaced. The ref names no credential,
 * so a cache that keys its entries by credential (`createStudioCache` of
 * `@mountaya/studio-react`) marks every credential's copy, and a share visitor's copy of the
 * record drops with the owner's. The update moved the collection's version, and the echo names
 * only the collection and its organization, so the record this credential holds is read again
 * ({@link refreshHeldCollection}): a second rename is conditional on the version the first left,
 * and never refused for a change nobody else made.
 */
export const updateCollection: StudioToolDefinition<"studio.collection.update"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "update collection: no persistence seam", ok: false };
    }

    // Conditional on the version the studio read, where it holds the record: an update of a
    // collection somebody changed since is refused as a conflict rather than overwriting it.
    const held = ctx.api.cache.get({ id: input.collectionId, kind: "collection" });
    try {
      await updateCollectionRequest(
        ctx.api.client,
        input.collectionId,
        { description: input.description, is_private: input.isPrivate, name: input.name },
        held?.etag,
      );
    } catch (error) {
      // The version the studio held is not the collection's any more: the record is read again
      // before the conflict is answered, so a retry is made over what it would replace.
      if (isPreconditionFailed(error)) {
        await invalidateLanded(ctx.api.cache, { id: input.collectionId, kind: "collection" });
        await refreshHeldCollection(ctx.api.client, ctx.api.cache, input.collectionId);
      }

      throw error;
    }

    await Promise.all([
      invalidateCollectionListing(ctx),
      invalidateLanded(ctx.api.cache, { id: input.collectionId, kind: "collection" }),
    ]);
    await refreshHeldCollection(ctx.api.client, ctx.api.cache, input.collectionId);

    // A rename is summarized by the new name. An update of the description or the privacy
    // alone carries none, so it names the collection by its id.
    return {
      ok: true,
      summary:
        input.name === undefined
          ? `Updated collection ${input.collectionId}.`
          : `Updated collection “${input.name}”.`,
    };
  },
};

/**
 * deleteCollection permanently deletes a collection (its itineraries and zones are not
 * deleted, only the grouping). It is destructive, so it sets
 * requiresConfirmation: the bus gate prompts through ctx.confirm before the handler
 * runs, the same flow the itinerary/zone deletes use. After the delete it clears the
 * active collection slot when the deleted collection is the one being viewed, then
 * invalidates the listings. Persisting, so it needs
 * the api seam. The backend authorizes it as it authorizes a rename (`canDeleteCollection`): a
 * write role in the owning organization, and on top of it the collection's authorship or the
 * owner or admin role there; a personal collection, for its author.
 *
 * It also invalidates the collection's own entry (`{ kind: "collection", id }`), for the same
 * reason the update does: no listing ref reaches it. Left standing, the record of a deleted
 * collection would go on answering a surface holding only the id (the embed wizard, the share
 * dialog), which would title and gate itself from a deleted folder until the entry aged out on
 * its own.
 *
 * An invalidated entry is stale and may still answer, so where the cache states an `evict` the
 * handler removes the entry as well ({@link evictResources}), and a read of the id then
 * answers nothing.
 */
export const deleteCollection: StudioToolDefinition<"studio.collection.delete"> = {
  // Deleting a whole collection is high-stakes, so it gates behind an "I
  // understand…" acknowledge and carries its own title/body/confirm copy for the
  // shared confirm dialog ("Delete collection" rather than the generic prompt).
  confirmation: {
    acknowledgeLabel: "confirm.deleteCollectionAcknowledge",
    confirmLabel: "confirm.delete",
    descriptionLabel: "confirm.deleteCollection.body",
    titleLabel: "confirm.deleteCollection.title",
  },
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "delete collection: no persistence seam", ok: false };
    }

    await deleteCollectionRequest(ctx.api.client, input.collectionId);

    if (ctx.ui.getState().activeCollectionId === input.collectionId) {
      ctx.ui.getState().setActiveCollectionId(null);
    }

    // The server has confirmed the delete, and no read will replace the collection's own
    // entry: a cache that can remove it does, beside the invalidation below.
    evictResources(ctx.api.cache, { id: input.collectionId, kind: "collection" });

    // The collection's own entry is named without a credential, so a cache that keys its
    // entries by credential drops every credential's copy, not only the one of the session that
    // deleted it.
    await Promise.all([
      invalidateCollectionListing(ctx),
      invalidateLanded(ctx.api.cache, { id: input.collectionId, kind: "collection" }),
    ]);

    return { ok: true, summary: `Deleted collection ${input.collectionId}.` };
  },
  requiresConfirmation: true,
};

/**
 * editOpen opens the edit-collection modal bound to one collection by setting
 * the edit-collection slot (its id + seed metadata). The shared modal reads the
 * slot, seeds its fields, and dispatches studio.collection.update on submit. The
 * input is the store's EditingCollection shape, forwarded unchanged.
 */
export const editOpen: StudioToolDefinition<"studio.collection.editOpen"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setCollectionToEdit(input);

    return { ok: true, summary: `Opened edit for collection ${input.id}.` };
  },
};

/**
 * editClose closes the edit-collection modal by clearing the edit-collection
 * slot. Pairing open and close on the bus keeps the modal lifecycle on the
 * single mutation surface.
 */
export const editClose: StudioToolDefinition<"studio.collection.editClose"> = {
  handler: (ctx) => {
    ctx.ui.getState().setCollectionToEdit(null);

    return { ok: true, summary: "Closed the edit-collection dialog." };
  },
};
