import { useEffect, useMemo, useRef } from "react";

import { useMountayaLayersManifest } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import {
  activeSegmentLines,
  itineraryEmphasisFor,
  itinerarySpriteIcons,
  resolveBaseTerrain,
  resolveDemUrl,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/**
 * useStudioMapSync reflects the studio's store on the map: the base terrain, the sprites and
 * snap lines of the open itinerary, and the emphasis that matches the selection.
 *
 * The itinerary's geometry is painted by the always-on tile layers, so what this hook applies
 * is everything around it, in four effects declared in this order, each over its own inputs:
 *
 * 1. **The base terrain**, resolved by `resolveBaseTerrain` from the layers manifest and applied
 *    with `setBaseTerrain` when the slug, the tint or the elevation raster changed, or the map
 *    did, and only then. A switch reloads the style and wipes every layer, so it runs first, and
 *    the client replays the emphasis on the new layers. The manifest can resolve after the map
 *    mounts, so the terrain is applied on the first run where a config resolves.
 * 2. **The open itinerary's sprites**, on a change of the itinerary and behind every terrain
 *    applied: each waypoint's icon in its colour and the start and finish flags in each
 *    segment's, registered ahead of the tiles (a tile that names a sprite before it exists logs a
 *    missing image for a frame). A style swap discards the map's images and the client keeps
 *    none to replay, so a switch warms them again on the style it brings.
 * 3. **The snap lines**, on a change of the itinerary: the lines a waypoint being placed snaps
 *    to, `activeSegmentLines`' answer. The client holds them apart from the style, so a switch
 *    hands them no second time. An empty list turns the snap off.
 * 4. **The emphasis**, on a change of the selection or of the open itinerary's id: the selected
 *    segment or waypoint, else the open itinerary, else none. Everything but the focused entity
 *    is dimmed. A write that replaces the open itinerary under the same id leaves an emphasis
 *    another surface set where it is.
 *
 * The terrain is applied on the client directly, as the owner of the map's style, while the
 * emphasis is dispatched as `studio.itinerary.emphasis.set`, so a reader's click and an
 * agent's call highlight through one path. The store is the source of truth: tools write it
 * and this hook renders it. It lives in this package because a map client reads no store and
 * fetches no manifest.
 *
 * @param client The map to reflect the store on, or null while none is mounted.
 * @param demUrl The host's elevation raster, which wins over the manifest's own
 *   (`resolveDemUrl`). With neither, the map renders flat.
 */
export const useStudioMapSync = (client: MapClient | null, demUrl?: string): void => {
  const { bus, context } = useStudioMapEditSeams();
  const { manifest: layers } = useMountayaLayersManifest();
  const { terrain, terrainVariant } = useUiStoreShallow((state) => ({
    terrain: state.terrain,
    terrainVariant: state.terrainVariant,
  }));
  const activeItinerary = useUiStore((state) => state.activeItinerary);
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  const selection = useUiStore((state) => state.selection);

  // What was last handed to which map: the slug, the tint and the elevation raster. Only a
  // change of one of them reloads the style, and a map that replaces another has been handed
  // nothing, whatever the one before it holds.
  const appliedTerrainRef = useRef<{ client: MapClient; key: string } | null>(null);
  const dem = resolveDemUrl(layers, demUrl);
  const baseTerrain = useMemo(
    () => resolveBaseTerrain(layers?.terrains ?? [], terrain, terrainVariant, dem),
    [dem, layers, terrain, terrainVariant],
  );
  // The terrain the map is handed, keyed as the switch is, or null while no config resolves.
  const terrainKey = baseTerrain ? `${terrain}|${terrainVariant}|${dem ?? ""}` : null;

  useEffect(() => {
    if (!client) {
      appliedTerrainRef.current = null;

      return;
    }

    const applied = appliedTerrainRef.current;

    if (baseTerrain && terrainKey && (applied?.client !== client || applied.key !== terrainKey)) {
      client.setBaseTerrain(baseTerrain);
      appliedTerrainRef.current = { client, key: terrainKey };
    }
  }, [baseTerrain, client, terrainKey]);

  // The terrain's key is an input and is not read: a switch discards the sprites with the style
  // it replaces. This effect is declared behind the terrain's, so it runs behind every swap, the
  // first one on the mount included.
  useEffect(() => {
    if (!client || !activeItinerary) {
      return;
    }

    const icons = itinerarySpriteIcons(activeItinerary);
    if (icons.length > 0) {
      client.prewarmItineraryIcons(icons);
    }
    // oxlint-disable-next-line mountaya/no-extra-effect-deps -- the terrain's key is what a switch is keyed on, it is not read.
  }, [client, activeItinerary, terrainKey]);

  useEffect(() => {
    if (!client) {
      return;
    }

    client.setActiveItinerarySegments(activeSegmentLines(activeItinerary));
  }, [client, activeItinerary]);

  useEffect(() => {
    if (!client) {
      return;
    }

    void bus.dispatch(
      context,
      "studio.itinerary.emphasis.set",
      itineraryEmphasisFor(
        selection,
        activeItineraryId === null ? null : { id: activeItineraryId },
      ),
    );
  }, [client, bus, context, selection, activeItineraryId]);
};
