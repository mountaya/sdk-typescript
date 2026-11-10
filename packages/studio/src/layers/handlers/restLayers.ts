import type { Layers, Mountaya } from "@mountaya/client";

import type { StudioCache, StudioCacheRef } from "../../data/rules/cache.js";

/**
 * The manifest each client last read for each studio scope, for {@link loadedLayers}. Keyed by
 * the client and held weakly: a manifest is narrowed to its credential, so one client's is not
 * another's, and it goes with the client that read it. Within a client it is keyed by the scope
 * it was read for, the empty string standing for the read that names none, since a scope's
 * manifest lists the overlays of that scope alone.
 */
const manifests = new WeakMap<Mountaya, Map<string, Layers>>();

/** The key a scope's manifest is held under: the organization, or empty for none. */
const scopeKey = (organizationId: string | undefined): string => organizationId ?? "";

/** The address of a scope's manifest in the host's cache, naming no scope for the read of none. */
const layersRef = (organizationId: string | undefined): StudioCacheRef<"layers"> =>
  organizationId === undefined ? { kind: "layers" } : { kind: "layers", organizationId };

/**
 * fetchLayers loads the tile-layer manifest from the Tile API's GET /v1/tile-layers: the zones +
 * itineraries vector overlays the studio renders, plus the terrain bases and category overlays.
 * It is the Tile API's own catalog, read under `tiles`, so a credential that draws tiles reads
 * it, and under a publishable key or a share token it lists only the overlays the
 * organization's allowlist admits: a picker built from it offers no overlay whose tiles the
 * Tile API then refuses.
 *
 * It is the render-free half of a read whose React half is `useLayers` on
 * `@mountaya/client-react`. The tool handlers that read it (the snapshot, introspection, the
 * overlay samplers and `studio.terrain.set`) run outside React and take the caller's client
 * explicitly, so they cannot reach a hook.
 *
 * The envelope's `data` is taken as the client types it, not parsed again: the client's types
 * come from the same operation the server serves, so re-validating the heavy generated shape
 * would prove what the contract already guarantees. A non-ok response throws so a caller drives
 * its own error state.
 *
 * `organizationId` names the studio scope the manifest is read for, sent as `organization_id`,
 * and every tile URL of an overlay it lists names the scope. Under a publishable key or a share
 * token the API lists the overlays the scope draws; to Mountaya's own pages it lists every
 * overlay. Null or omitted, the read names none.
 *
 * The manifest it answers is remembered for its client and its scope, which is what
 * {@link loadedLayers} reads. A read that throws leaves the one already remembered. Handed the
 * host's `cache`, it also writes the manifest at its address there (`{ kind: "layers" }`, with
 * the scope's `organizationId`), so a binding that reads the manifest through that cache finds
 * the one a handler loaded.
 */
export const fetchLayers = async (
  client: Mountaya,
  cache?: StudioCache | undefined,
  organizationId?: string | null | undefined,
): Promise<Layers> => {
  const named = organizationId ?? undefined;
  const { data: layers } = await client.tiles.getTileLayers({
    query: { organization_id: named },
  });
  const held = manifests.get(client) ?? new Map<string, Layers>();
  held.set(scopeKey(named), layers);
  manifests.set(client, held);
  cache?.set(layersRef(named), layers);

  return layers;
};

/**
 * loadedLayers answers the manifest `client` last read through {@link fetchLayers} for the scope
 * `organizationId` names, or the one the host's `cache` holds at that manifest's address
 * (`{ kind: "layers" }`, with the scope's `organizationId`) where the client has read none, or
 * undefined when neither holds one.
 *
 * The synchronous read of a handler that holds a slug against the manifest and must not wait
 * on a request to do it: a display verb that seeds a cold start (a terrain from a link, an
 * embed's configuration) writes the store before anything draws, and a round trip there would
 * let a map draw the default first. It never fetches. Handed the cache, it sees a manifest a
 * binding loaded through it. Undefined means "nothing here has read one", and never "there is
 * none".
 *
 * The manifest it answers is as old as the client's last read, and a manifest gains entries
 * while a client lives. So a hit is an answer and a miss is not one yet: a handler that would
 * refuse a slug this manifest lacks reads it again first (`fetchLayers`), as
 * `studio.terrain.set` does. Undefined is no answer either: that verb writes its pick, then
 * reads the manifest to hold the pick against.
 */
export const loadedLayers = (
  client: Mountaya,
  cache?: StudioCache | undefined,
  organizationId?: string | null | undefined,
): Layers | undefined => {
  const named = organizationId ?? undefined;

  return manifests.get(client)?.get(scopeKey(named)) ?? cache?.get(layersRef(named));
};
