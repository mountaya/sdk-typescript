import { invalidateLanded } from "../../data/rules/cache.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { addZoneToCollection } from "../../zones/handlers/restZones.js";
import { refreshHeldCollection } from "./heldCollection.js";
import { addItineraryToCollection } from "./restCollections.js";

/**
 * invalidateAttached marks stale what an attach reshaped in every collection it actually landed
 * in: its record, whose counts moved, its contents of the attached kind, and its tile
 * specification, the render-layer set the embed and share surfaces draw the folder from.
 *
 * Only the collections that accepted the attach are named; a refused one changed nothing. The
 * attaches have landed, so a cache that fails to evict fails nothing ({@link invalidateLanded}).
 * An attach moves each collection's version, so a record the studio holds of one is read again
 * ({@link refreshHeldCollection}), and a later update of it is conditional on that version.
 */
const invalidateAttached = async (
  api: NonNullable<StudioToolContext["api"]>,
  attached: string[],
  contents: "collectionItineraries" | "collectionZones",
): Promise<void> => {
  await invalidateLanded(
    api.cache,
    ...attached.flatMap(
      (id) =>
        [
          { id, kind: "collection" },
          { id, kind: contents },
          { id, kind: "collectionSpecification" },
        ] as const,
    ),
  );
  await Promise.all(attached.map((id) => refreshHeldCollection(api.client, api.cache, id)));
};

/**
 * attachItineraryToCollections attaches a freshly created itinerary to each chosen collection,
 * best-effort, and answers the ids of the collections that refused it so the caller can surface
 * a non-fatal signal.
 *
 * It is the create-flow analogue of the membership tools, but it NEVER fails the create the way
 * a membership tool fails its own dispatch: each attach is awaited inside its own try, a failure
 * is collected as a failed id, and the rest continue. An empty list, or a context with no `api`
 * seam, is a no-op that answers `[]`.
 *
 * Once any attach lands, it invalidates the caches the membership tools evict: every collection
 * listing, since each serves the collections' counts and the picker of where the itinerary is
 * filed, every itinerary listing, since a listing filtered by `in_collection` moves with it, and
 * each accepting collection's record, contents and tile SPECIFICATION. The create flows (create,
 * import confirm, suggest start-from) share this one attach so they evict the same caches the
 * membership tools do.
 *
 * @param ctx - The tool context, the first positional parameter as in every handler.
 */
export const attachItineraryToCollections = async (
  ctx: StudioToolContext,
  itineraryId: string,
  collectionIds: string[],
): Promise<string[]> => {
  if (!ctx.api || collectionIds.length === 0) {
    return [];
  }

  const { api } = ctx;
  const failed: string[] = [];
  const attached: string[] = [];

  for (const collectionId of collectionIds) {
    try {
      await addItineraryToCollection(api.client, collectionId, [itineraryId]);
      attached.push(collectionId);
    } catch {
      // One collection failing does not abort the rest: it is collected and the loop continues,
      // so the itinerary still lands in the collections that accept it.
      failed.push(collectionId);
    }
  }

  // Invalidate the same caches the membership tools evict so the picker, the listings, and
  // every accepting collection's rendered layers reflect the new membership; run it once after
  // the loop rather than per attach. Skip entirely when nothing attached.
  if (attached.length > 0) {
    await Promise.all([
      invalidateLanded(api.cache, { kind: "collections" }, { kind: "itineraries" }),
      invalidateAttached(api, attached, "collectionItineraries"),
    ]);
  }

  return failed;
};

/**
 * attachZoneToCollections attaches a freshly created zone to each chosen collection,
 * best-effort: the zone-family analogue of {@link attachItineraryToCollections}. It answers the
 * ids of the collections that refused it so the caller can surface a non-fatal warning.
 *
 * Like the itinerary attach it NEVER fails the zone create: each attach is awaited in its own
 * try, a failure is collected as a failed id, and the rest continue. An empty list, or a context
 * with no `api` seam, is a no-op that answers `[]`. On any successful attach every collection
 * listing is invalidated, the picker of where the zone is filed among them, so the surface
 * reflects the new membership, with each accepting collection's record, contents and tile
 * specification.
 *
 * @param ctx - The tool context, the first positional parameter as in every handler.
 */
export const attachZoneToCollections = async (
  ctx: StudioToolContext,
  zoneId: string,
  collectionIds: string[],
): Promise<string[]> => {
  if (!ctx.api || collectionIds.length === 0) {
    return [];
  }

  const { api } = ctx;
  const failed: string[] = [];
  const attached: string[] = [];

  for (const collectionId of collectionIds) {
    try {
      await addZoneToCollection(api.client, collectionId, [zoneId]);
      attached.push(collectionId);
    } catch {
      // One collection failing does not abort the rest: it is collected and the loop continues,
      // so the zone still lands in the collections that accept it.
      failed.push(collectionId);
    }
  }

  // Invalidate the same caches the zone membership tools evict so the picker and every
  // accepting collection's rendered layers reflect the new membership; run it once after the
  // loop. Skip entirely when nothing attached.
  if (attached.length > 0) {
    await Promise.all([
      invalidateLanded(api.cache, { kind: "collections" }),
      invalidateAttached(api, attached, "collectionZones"),
    ]);
  }

  return failed;
};
