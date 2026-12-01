import { useEffect, useMemo } from "react";

import type { TileSchema } from "@mountaya/client";
import { useMountayaLayersManifest } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import { boundsOf } from "@mountaya/elements/geo";
import { clampMapLanguage } from "@mountaya/elements/style";
import { resolveBaseTerrain, resolveDemUrl, selectVideoExportRoute } from "@mountaya/studio";

import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioDemUrl } from "../../headless/providers/studio.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/**
 * itineraryIcons builds the {icon, color} sprite list an itinerary's tiles will
 * paint: every waypoint's glyph + colour, plus the auto-emitted flag-start /
 * flag-end endpoints stamped in each segment's colour. It mirrors the studio's
 * pre-warm list (useStudioMapSync) so a secondary map registers the same sprites
 * before the tiles reference them, avoiding the one-frame
 * `Image … could not be loaded` race the styleimagemissing handler would otherwise
 * cover. An empty input yields an empty list. Shared by the secondary display maps
 * (the video preview, the Street View mini-map).
 */
export const itineraryIcons = (
  segments: { color?: string | null | undefined }[],
  waypoints: { color?: string | null | undefined; icon?: string | null | undefined }[],
): { color: string; icon: string }[] => {
  const icons: { color: string; icon: string }[] = [];

  for (const waypoint of waypoints) {
    if (waypoint.icon && waypoint.color) {
      icons.push({ color: waypoint.color, icon: waypoint.icon });
    }
  }

  for (const segment of segments) {
    if (segment.color) {
      icons.push({ color: segment.color, icon: "flag-start" });
      icons.push({ color: segment.color, icon: "flag-end" });
    }
  }

  return icons;
};

/**
 * useVideoPreviewSeed seeds the wizard's dedicated preview and recording map so it shows the
 * exported itinerary on the same base map as the editor: the WYSIWYG hand-off the dedicated map
 * exists for.
 *
 * Once the wizard client is live it applies, in order, the essentials directly through the
 * MapClient: the studio's current base terrain (resolved from the layers manifest), the user's
 * itinerary and zone tile sources, the user's preferred map label language, the waypoint and
 * endpoint sprite pre-warm and the itinerary emphasis (focus the exported itinerary, dim the rest),
 * and a fit-to-route framing (from the wizard slice's route, computed once the itinerary detail
 * loads).
 *
 * Each is applied when its own input lands and at no other time: a base terrain is a whole style
 * document, so the detail or the route landing swaps none, and a camera the reader moved is framed
 * again by another route alone. The client replays the sources, the language and the emphasis
 * across a base-map switch, so none of them follows one here. The sprites do: a style swap discards
 * the map's images and the client keeps none to replay, so they are warmed again on the style a
 * switch brings.
 *
 * It applies these directly on the wizard client rather than reusing useStudioMapSync, because that
 * hook also drives the studio's cursor selection and the waypoint magnet, studio-only concerns the
 * non-interactive preview neither needs nor should trigger: this is render setup of a dedicated
 * surface, consistent with the setBaseTerrain/addTileSources calls here, not a store mutation. The
 * emphasis and the icon list come from the exported itinerary's detail, read on the same query key
 * useVideoRouteSync uses (so the second call is a free cache hit).
 *
 * The preview mirrors the base terrain, the itinerary tiles, the language and the focused
 * itinerary's emphasis, and no other overlay the editor shows (weather, points of interest): it
 * matches the editor for the route on its base map.
 */
export const useVideoPreviewSeed = (client: MapClient | null): void => {
  // The catalogue the MAP already holds, rather than a second read of the same endpoint.
  // Two caches over one manifest can answer differently across a credential change or a
  // refetch, and the symptom is an overlay this surface offers and the map refuses, which
  // reads as a broken toggle rather than as a stale cache.
  const { manifest: layers } = useMountayaLayersManifest();
  // The host's elevation raster, so the preview bakes the same relief the editor does: a
  // recording that came out flat against a hillshaded editor would read as a rendering bug.
  const demUrl = useStudioDemUrl();
  const language = useStudioPreferences()?.language;
  const route = useUiStore(selectVideoExportRoute);
  const itineraryId = useUiStore((state) => state.videoExport?.itineraryId ?? null);
  const { terrain, terrainVariant } = useUiStoreShallow((state) => ({
    terrain: state.terrain,
    terrainVariant: state.terrainVariant,
  }));

  // Read the exported itinerary's detail off the same query useVideoRouteSync drives
  // (the PUBLISHED surface, so the waypoint icons and the emphasis describe the same
  // snapshot the tiles paint), sharing that cache and that credential rather than issuing
  // a second request. Without an id the query stays disabled, so the icon pre-warm +
  // emphasis wait for the detail.
  const { data: detail } = useStudioItinerary(itineraryId ?? undefined, "published");

  // The base map the studio shows, as the manifest resolves it. Its members are what the
  // switch below is keyed on, so a manifest read again with the same style swaps nothing.
  const baseTerrain = useMemo(
    () =>
      layers
        ? resolveBaseTerrain(
            layers.terrains ?? [],
            terrain,
            terrainVariant,
            resolveDemUrl(layers, demUrl),
          )
        : null,
    [demUrl, layers, terrain, terrainVariant],
  );
  const styleUrl = baseTerrain?.styleUrl;
  const terrainDemUrl = baseTerrain?.demUrl;

  // The base terrain, first: the effects below run behind it on the mount. Across every switch
  // after it the client replays what they apply, the sprites aside, which are warmed again.
  useEffect(() => {
    if (!client || styleUrl === undefined) {
      return;
    }

    client.setBaseTerrain(terrainDemUrl ? { demUrl: terrainDemUrl, styleUrl } : { styleUrl });
  }, [client, styleUrl, terrainDemUrl]);

  // The tile sources. The manifest is cast from the openapi boundary, so each overlay is
  // guarded: itineraries + zones are the two vector layers the studio draws, and the preview
  // shows the same itinerary geometry the editor does.
  useEffect(() => {
    if (!client || !layers) {
      return;
    }

    const sources: TileSchema.TileSource[] = [
      ...(layers.itineraries?.sources ?? []),
      ...(layers.zones?.sources ?? []),
    ];
    if (sources.length > 0) {
      client.addTileSources(sources);
    }
  }, [client, layers]);

  // The label language. Gated on the manifest as the rest of the seed is.
  const seeded = layers !== undefined && layers !== null;
  useEffect(() => {
    if (!client || !seeded) {
      return;
    }

    client.setMapLanguage(clampMapLanguage(language));
  }, [client, language, seeded]);

  // Pre-warm the exported itinerary's waypoint + endpoint sprites so its first tile paint never
  // logs a missing-image race, as the studio's render setup does (useStudioMapSync). Gated on
  // the detail, so it waits for the fetched waypoints and segments.
  //
  // The style and the elevation raster are among its inputs and are not read: they are the two
  // members the switch above is keyed on, and the client swaps the style for either. The sprites
  // are registered on the style that stands, a switch discards them with it, and the client keeps
  // none to replay. This effect is declared behind the base terrain's, so on a switch it runs
  // behind the swap.
  useEffect(() => {
    if (!client || !seeded || !detail || !itineraryId) {
      return;
    }

    const icons = itineraryIcons(detail.segments ?? [], detail.waypoints ?? []);
    if (icons.length > 0) {
      client.prewarmItineraryIcons(icons);
    }
    // oxlint-disable-next-line mountaya/no-extra-effect-deps -- the style and the raster key a switch.
  }, [client, detail, itineraryId, seeded, styleUrl, terrainDemUrl]);

  // Focus the exported itinerary and dim the rest, so the flight shows the right route. The
  // emphasis is the only per-itinerary draw the tile layers need beyond the sources. Gated on
  // the detail as the pre-warm is, and stated again when the id or the detail changes.
  useEffect(() => {
    if (!client || !seeded || !detail || !itineraryId) {
      return;
    }

    client.setItineraryEmphasis({ id: itineraryId, mode: "itinerary" });
  }, [client, detail, itineraryId, seeded]);

  // Frame the route so the preview opens on the itinerary rather than the seed
  // camera. The route lives on the wizard slice (the route-set tool computes it
  // from the exported itinerary's detail), so the framing matches the flight and
  // runs when the route lands or another replaces it, decoupled from the studio's
  // active itinerary.
  useEffect(() => {
    if (!client || !seeded || !route) {
      return;
    }

    const bounds = boundsOf([{ coordinates: route.line, type: "LineString" }]);
    if (bounds) {
      client.fitBounds(bounds);
    }
  }, [client, route, seeded]);
};
