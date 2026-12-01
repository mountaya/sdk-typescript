import { useMemo } from "react";

import { useItinerarySpecification } from "@mountaya/client-react";
import { useMapLanguage } from "@mountaya/elements-react/editor";
import type { MapClient } from "@mountaya/elements/editor";
import type { TileSpecification } from "@mountaya/elements/style";
import type { EmbedConfig } from "@mountaya/studio";

import { useAccessRestrictions } from "../../map/hooks/useAccessRestrictions.js";
import { useEmbedConstraints } from "../../map/hooks/useEmbedConstraints.js";
import { useSegmentColor } from "../../map/hooks/useSegmentColor.js";
import { useSpecificationLayers } from "../../map/hooks/useSpecificationLayers.js";
import { useStudioContextMenu } from "../../map/hooks/useStudioContextMenu.js";
import { useStudioEnrichment } from "../../map/hooks/useStudioEnrichment.js";
import { useStudioItinerarySelection } from "../../map/hooks/useStudioItinerarySelection.js";
import { useStudioMapSync } from "../../map/hooks/useStudioMapSync.js";
import { useStudioOverlay } from "../../map/hooks/useStudioOverlay.js";
import { useStudioTimestamp } from "../../map/hooks/useStudioTimestamp.js";
import type { EmbedConstraintsArguments } from "./useViewerFraming.js";

/** ViewerMapBindingsOptions is what the read-only surface draws and frames its map from. */
interface ViewerMapBindingsOptions {
  /**
   * The configured collection's specification, as the surface reads it for its framing too, or
   * undefined while it loads or with no collection configured.
   */
  readonly collectionSpecification: TileSpecification | undefined;
  /** The embed configuration as it stands, inbound overrides applied and clamped. */
  readonly config: EmbedConfig;
  /** How the cold load is framed and locked: the arguments of `useEmbedConstraints`. */
  readonly constraints: EmbedConstraintsArguments;
  /** The elevation raster the store-to-map sync reads, or undefined for the manifest's. */
  readonly demUrl: string | undefined;
}

/**
 * useViewerMapBindings mounts every display binding of the read-only surface's map, in the order
 * the map hears of them. These reflect the UI store onto the map and never mutate server state:
 * the authoring bindings the in-app studio mounts (editing, suggestion picking, URL state) are
 * absent, and the context menu is mounted for its read-only readouts.
 *
 * The hooks that read the embed's data resolve the provider's credential, so the read authorizes
 * as a visitor: under a session cookie the anonymous embed's fetch is refused and no tile source
 * is ever added. The camera constraints frame the active itinerary once on the cold load (an
 * INSTANT fit with a bottom inset sized to the measured docked panel), lock panning to the route
 * and hold the organization's effective zoom range, leaving tilt and rotation free inside the lock.
 *
 * The configured itinerary and collection are drawn from their own scoped tile specifications,
 * never from the aggregate `/v1/tile-layers` manifest the in-app studio mounts: the aggregate
 * source draws every itinerary and zone the caller can view, which on a public surface would show
 * the whole organization. The itinerary's is read here, gated on its id; the collection's is handed
 * over, since the surface frames a collection embed on it too (see
 * `useViewerCollectionSpecification`). Both reach the selection binding, which has to know which
 * sources the geometry landed on.
 *
 * Points of interest are absent: the store starts from the embed's baseline with no POI group,
 * the POI control mounts only in the in-app studio, the layers panel withholds the switch, and the
 * tile API would refuse the tiles anyway.
 *
 * @param client - The map client, or null before the map is ready.
 * @param options - The configuration, the collection's specification, the framing and the
 *   elevation raster.
 */
export const useViewerMapBindings = (
  client: MapClient | null,
  { collectionSpecification, config, constraints, demUrl }: ViewerMapBindingsOptions,
): void => {
  useStudioMapSync(client, demUrl);
  const { data: itinerarySpecification } = useItinerarySpecification(
    config.itineraryId ?? undefined,
  );

  // The sources the itinerary geometry is drawn from, and the one thing the selection binding
  // cannot infer: these sources are keyed by the itinerary's and the collection's own id, where
  // the aggregate manifest it defaults to is keyed by a fixed one. Empty until a specification
  // lands, which is the honest answer for that window.
  const geometrySources = useMemo(
    () => [...(itinerarySpecification?.sources ?? []), ...(collectionSpecification?.sources ?? [])],
    [collectionSpecification, itinerarySpecification],
  );

  // A click on the route selects that segment, as the docked profile's chooser does, and a click
  // on a waypoint's marker opens the place as a read-only card. Read-only: a click arms no edit
  // and never swaps the itinerary the surface was configured with.
  useStudioItinerarySelection(client, { readOnly: true, sources: geometrySources });
  useMapLanguage(client, config.preferredLanguage);
  useEmbedConstraints(client, ...constraints);
  useSpecificationLayers(client, config.itineraryId === null ? undefined : itinerarySpecification);
  // The organization's one embed colour, when it set one. The share view resolves it empty, so
  // both it and the in-app studio keep the colours each segment's author picked.
  useSegmentColor(client, config.segmentsColor);
  // The restricted stretches of the routes, which an embed may leave out. The share view always
  // draws them.
  useAccessRestrictions(client, config.withAccessRestrictions);
  // Overlays and the enrichment stack the layers panel switches are an organization member's:
  // each reads the host viewer's `map-overlays` answer for the organization that published this.
  useStudioOverlay(client);
  useStudioEnrichment(client);
  useStudioTimestamp(client);
  // The configured collection's itineraries and zones. What a collection embed may expose of them
  // is the owning organization's decision, which the specification endpoint already applies.
  useSpecificationLayers(
    client,
    config.collectionId === null ? undefined : collectionSpecification,
  );
  // The right-click readouts. The popup's one authoring affordance is editor-gated and hidden, so
  // an anonymous visitor reads the elevation, POI, overlay and zone readouts and changes nothing.
  useStudioContextMenu(client);
};
