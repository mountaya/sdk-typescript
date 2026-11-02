import type { Collection, OrganizationRole } from "../../rules/types.js";

/**
 * EntityCollection is one row of a collection membership picker: a collection's id and name,
 * the caller's role in the organization that owns it, and whether the target entity is already
 * in it.
 *
 * It is the shape both entity families' membership reads resolve to: the collections a reader
 * can see, and the ones among them that hold the itinerary or the zone, folded by
 * {@link projectEntityCollections} so one picker renders both families.
 */
export interface EntityCollection {
  /** Whether the collection already holds the target entity. */
  has: boolean;
  id: string;
  name: string;
  /** The caller's role in the organization that owns the collection. */
  role: OrganizationRole;
}

/**
 * projectEntityCollections folds the collections a reader can see onto the shared
 * {@link EntityCollection} shape, each holding the target where `holding` lists it.
 *
 * The two are two listings: every collection the credential reaches, and the collections that
 * hold one itinerary or one zone (`getCollections` filtered by `itinerary_id` or `zone_id`). A
 * collection the second lists and the first does not is still a row, holding the target, so a
 * picker never hides a membership it could remove.
 *
 * @param collections The collections the reader can see, in the order the picker shows them.
 * @param holding The collections that hold the target.
 * @returns One row per collection, each listed once.
 */
export const projectEntityCollections = (
  collections: readonly Collection[],
  holding: readonly Collection[],
): EntityCollection[] => {
  const held = new Set(holding.map(({ id }) => id));
  const rows = new Map<string, EntityCollection>();

  for (const collection of [...collections, ...holding]) {
    if (!rows.has(collection.id)) {
      rows.set(collection.id, {
        has: held.has(collection.id),
        id: collection.id,
        name: collection.name,
        role: collection.role,
      });
    }
  }

  return [...rows.values()];
};
