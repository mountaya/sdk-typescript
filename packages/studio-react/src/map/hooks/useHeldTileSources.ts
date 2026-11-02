import { useEffect } from "react";

import type { TileSource } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/map-client";

/**
 * How many mounted hooks hold each source id, per map client.
 *
 * Keyed on the client weakly: a client that is disposed and dropped takes its counts with it.
 */
const holds = new WeakMap<MapClient, Map<string, number>>();

/**
 * useHeldTileSources draws a list of tile sources on a map client for as long as the caller is
 * mounted with them, and takes each one down when the last hook holding it lets go.
 *
 * The one effect the studio's tile-layer hooks share. A source is identified by its id: two
 * hooks handed the same id hold one source, and an unmount of either leaves it on the map for
 * the other. An embed mounting an itinerary's specification beside its collection's meets
 * exactly that.
 *
 * Each hold states its sources to the client, whoever else holds their ids. Restating is how a
 * source is updated: `MapClient.addTileSources` mounts a source that changed under a live id
 * again and skips one it already holds as stated, so a second hold draws nothing twice and a
 * source that changed under a shared id reaches the map. The count decides the removal alone.
 *
 * Nothing is added while there is no client, no list or an empty list, and a change of either
 * releases the previous list before it holds the next.
 */
export const useHeldTileSources = (
  client: MapClient | null,
  sources: readonly TileSource[] | undefined,
): void => {
  useEffect(() => {
    if (client === null || sources === undefined || sources.length === 0) {
      return;
    }

    const held = holds.get(client) ?? new Map<string, number>();
    holds.set(client, held);

    for (const { id } of sources) {
      held.set(id, (held.get(id) ?? 0) + 1);
    }

    client.addTileSources([...sources]);

    return () => {
      const released: string[] = [];
      for (const { id } of sources) {
        const remaining = (held.get(id) ?? 1) - 1;

        if (remaining > 0) {
          held.set(id, remaining);
        } else if (held.delete(id)) {
          released.push(id);
        }
      }

      if (released.length > 0) {
        client.removeTileSources(released);
      }
    };
  }, [client, sources]);
};
