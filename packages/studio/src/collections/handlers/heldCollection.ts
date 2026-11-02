import type { Mountaya } from "@mountaya/client";

import type { StudioCache } from "../../data/rules/cache.js";
import { readCollection } from "./restCollections.js";

/**
 * refreshHeldCollection reads a collection's record again and seeds it, where the studio holds
 * one, once a write that moved the collection's version has landed or a conditional update was
 * refused for a version the collection has moved past.
 *
 * The record is what a collection's update is made conditional on: its `etag` rides `If-Match`.
 * Marking the entry stale does not move it, since a cache keeps an entry nothing observes as it
 * was until a read replaces it. A rename after an earlier rename, a membership change or a
 * reorder would then send the version the studio read first, and be refused as a change somebody
 * else made, every time, until the entry aged out. Read again, the entry holds the version the API
 * holds now, so the next update is conditional on what it would replace. Evicting it instead would
 * make that update unconditional, and it would overwrite a change it never saw.
 *
 * A collection the studio holds no record of is read nowhere: the next update sends no `If-Match`,
 * as it would have. It never rejects: a read that fails leaves the entry as the write's
 * invalidation marked it, and the next update meets the 412 and reads it then.
 *
 * @param client The client the write was made through.
 * @param cache The cache the write's handler was handed.
 * @param collectionId The collection whose version moved.
 */
export const refreshHeldCollection = async (
  client: Mountaya,
  cache: StudioCache,
  collectionId: string,
): Promise<void> => {
  const ref = { id: collectionId, kind: "collection" } as const;
  if (cache.get(ref) === undefined) {
    return;
  }

  try {
    cache.set(ref, await readCollection(client, collectionId));
  } catch {
    // Left as the write's invalidation marked it: the next update reads it on its 412.
  }
};
