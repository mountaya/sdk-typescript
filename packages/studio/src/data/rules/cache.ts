/**
 * The studio's server-state cache, named by RESOURCE rather than by query key.
 *
 * A studio tool writes to the platform and then has to make the affected reads stale. A handler
 * that built query keys would know the key SHAPE, and a shape that gains a segment would silently
 * orphan every reader still building the old one: a key is an array, two arrays that differ are
 * simply two entries, and nothing anywhere fails.
 *
 * So the seam is semantic. A handler says WHICH RESOURCE it changed (`{ kind: "itinerary", id }`)
 * and the host decides what that is in its cache. Three consequences follow:
 *
 * 1. **A handler cannot build a key, so it cannot build a wrong one.** The vocabulary is the
 *    client's {@link ResourceRef}, which is closed, so naming a resource that does not exist is a
 *    compile error.
 * 2. **A host that caches differently still works.** `createStudioCache` of
 *    `@mountaya/studio-react` binds this seam to TanStack Query over the published operation
 *    keys. A consumer with their own data layer implements these few functions instead of
 *    adopting a key convention.
 * 3. **A key-shape change is one edit.** The binding moves; the handlers do not.
 *
 * The vocabulary is the client's because the resources are the CONTRACT's (an itinerary, a zone,
 * a collection), and the seam is the studio's because a handler is what writes through it.
 */

import type {
  CategoryActivities,
  Collection,
  ItineraryWithDetails,
  Layers,
  ResourceRef,
  Zone,
} from "@mountaya/client";

/**
 * StudioCacheValues is what the studio reads and seeds under each kind of resource: the record
 * the client answers for it.
 *
 * It types {@link StudioCache.get} and {@link StudioCache.set} by the key, so a read names no type
 * of its own and a seed of another shape under a kind does not compile. A kind the studio only
 * marks stale (a listing, read a page at a time and narrowed by its filters, or a collection's
 * contents) has no entry: it is named to `invalidate` and `evict` alone.
 */
export interface StudioCacheValues {
  /** The activity catalog. */
  activities: CategoryActivities[];
  /** One collection's own record. */
  collection: Collection;
  /** One itinerary, as the editor holds it or as it is published. */
  itinerary: ItineraryWithDetails;
  /** The layers manifest the credential may draw. */
  layers: Layers;
  /** One zone. */
  zone: Zone;
}

/**
 * StudioCacheRef names one entry the studio reads or seeds: a {@link ResourceRef} whose kind
 * {@link StudioCacheValues} holds a record for.
 */
export type StudioCacheRef<Kind extends keyof StudioCacheValues = keyof StudioCacheValues> =
  Extract<ResourceRef, { kind: Kind }>;

/**
 * StudioCache is what a studio tool may do to the cache: read one entry, seed one entry, mark
 * several stale, and, where the cache states it, remove one ({@link StudioCache.evict}). A read
 * and a seed are typed by the kind of resource their key names ({@link StudioCacheValues}).
 *
 * The verbs are deliberately few. A handler that could reach a real cache client would
 * reach for `fetchQuery`, `cancelQueries`, or a subscription, and each of those is a data-layer
 * decision the surface owns, made from inside a handler that cannot see the surface.
 *
 * `invalidate` is VARIADIC because a write is almost never one resource: creating an itinerary
 * inside a collection touches the itinerary, its listing and the collection's contents, and
 * passing them together is what makes that one awaited round rather than one per resource.
 */
export interface StudioCache {
  /**
   * Remove a resource's entry, so a later `get` of it answers `undefined`.
   *
   * `invalidate` marks an entry stale, and a cache that keeps stale data goes on answering it
   * until a read replaces it. A deleted resource has no such read to wait for, so a delete calls
   * this for what it deleted, beside its `invalidate` and never in its place. Its reach is
   * `invalidate`'s for the same key: every entry that verb would mark stale is removed.
   *
   * Optional, and a property, so a host forwards one it may not hold. A cache that leaves it
   * out is told `invalidate` alone and may go on answering the deleted record, which a handler
   * that must not read one back guards against with a record of its own.
   */
  evict?: ((key: ResourceRef) => void) | undefined;
  /**
   * The value currently cached for a resource, or `undefined` when nothing has read it yet.
   *
   * The synchronous read a handler uses to answer from what the surface already holds, which
   * is the difference between a tool that repaints instantly and one that spends a request
   * to receive what is on screen. It never fetches: an empty cache answers `undefined` and the
   * handler decides whether that is a reason to write or a reason to stop.
   */
  get: <Kind extends keyof StudioCacheValues>(
    key: StudioCacheRef<Kind>,
  ) => StudioCacheValues[Kind] | undefined;
  /** Mark these resources stale, so the next read fetches the persisted truth. */
  invalidate: (...keys: readonly ResourceRef[]) => Promise<void>;
  /**
   * Seed a resource with a value the handler already has.
   *
   * The seam a write-through uses after a create: the response IS the persisted record, so
   * writing it here means the effect that fires next reads the same value the store holds
   * rather than racing the query that is about to resolve.
   */
  set: <Kind extends keyof StudioCacheValues>(
    key: StudioCacheRef<Kind>,
    value: StudioCacheValues[Kind],
  ) => void;
}

/**
 * evictResources removes the entries of resources that no longer exist, through a cache that
 * states {@link StudioCache.evict}.
 *
 * A delete runs it once the server has confirmed, for each entry that names what it deleted. It
 * stands beside the delete's `invalidate` and replaces none of it: the listings the resource
 * appeared in still hold a truth to read again, and the resource's own entries do not.
 *
 * It never throws. The delete has landed by the time the cache is told, and a cache that fails
 * to remove an entry says nothing about that write: thrown from here, the fault would be
 * reported as the delete's failure, over a resource the server no longer holds.
 *
 * @param cache The cache the delete writes to.
 * @param keys The entries to remove, each named as an `invalidate` names it.
 * @returns Whether the cache removed them all. False for a cache that states no `evict`, and for
 * one whose `evict` threw for an entry: such an entry may stand, and a `get` may still answer
 * it.
 */
export const evictResources = (cache: StudioCache, ...keys: readonly ResourceRef[]): boolean => {
  if (cache.evict === undefined) {
    return false;
  }

  let removed = true;
  for (const key of keys) {
    try {
      // Called on the cache, so one written as a class reads its own `this`.
      cache.evict(key);
    } catch {
      // The entry may stand, which the answer says. The other entries are removed all the same.
      removed = false;
    }
  }

  return removed;
};

/**
 * invalidateLanded marks resources stale once the write that changed them has landed.
 *
 * It never rejects. The server has confirmed the write by the time the cache is told, and a
 * cache that fails to mark an entry stale (one that refetches at once and meets a failed read,
 * say) says nothing about that write: thrown from here, the fault would be reported as the
 * write's failure, and a retry would send again a create or a delete that is done. The entries
 * are read again by whatever reads them next.
 *
 * An invalidation that runs ahead of a write, or with none, is the cache's own verb: a fault
 * there is the caller's to hear.
 *
 * @param cache The cache the write's handler was handed.
 * @param keys The resources to mark stale, in one round.
 * @returns Whether the cache marked them stale.
 */
export const invalidateLanded = async (
  cache: StudioCache,
  ...keys: readonly ResourceRef[]
): Promise<boolean> => {
  try {
    // Called on the cache, so one written as a class reads its own `this`.
    await cache.invalidate(...keys);

    return true;
  } catch {
    return false;
  }
};
