import { useMemo } from "react";

import { useMountayaMarkerIcons } from "@mountaya/elements-react";
import { useMapLanguage } from "@mountaya/elements-react/editor";
import type { MapClient } from "@mountaya/elements/editor";
import { activityMarkerIcon } from "@mountaya/elements/icons";
import {
  activityForId,
  inertStudioUrlSeam,
  type PreviewGlyphs,
  type StudioConstraintResolver,
  type StudioToolContext,
  type StudioUrlSeam,
} from "@mountaya/studio";

import { useCollabOrganizationId } from "../../collab/hooks/useCollabOrganizationId.js";
import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import {
  useStudioActivities,
  useStudioDemUrl,
  useStudioPeerName,
  useStudioToolContext,
} from "../../headless/providers/studio.js";
import { WAYPOINT_FALLBACK_ICON } from "../../itinerary/rules/waypointGlyphs.js";
import { useStudioConstraints } from "./useStudioConstraints.js";
import { useStudioContextMenu } from "./useStudioContextMenu.js";
import { useStudioEnrichment } from "./useStudioEnrichment.js";
import { useStudioItinerarySelection } from "./useStudioItinerarySelection.js";
import { useStudioLayersScope } from "./useStudioLayersScope.js";
import type { PeerDraftSink } from "./useStudioMapEditSeams.js";
import { useStudioMapSync } from "./useStudioMapSync.js";
import { useStudioOverlay } from "./useStudioOverlay.js";
import { useStudioOverlayWithdrawal } from "./useStudioOverlayWithdrawal.js";
import { useStudioPeerDrafts } from "./useStudioPeerDrafts.js";
import { useStudioPoiLayers } from "./useStudioPoiLayers.js";
import { useStudioPreviewSync } from "./useStudioPreviewSync.js";
import { useStudioSegmentEditing } from "./useStudioSegmentEditing.js";
import { useStudioSegmentViaPrompt } from "./useStudioSegmentViaPrompt.js";
import { useStudioSplitPicking } from "./useStudioSplitPicking.js";
import { useStudioSuggestionPicking } from "./useStudioSuggestionPicking.js";
import { useStudioTimestamp } from "./useStudioTimestamp.js";
import { useStudioUrlState } from "./useStudioUrlState.js";
import { useStudioWaypointEditing } from "./useStudioWaypointEditing.js";
import { useStudioZoneEditing } from "./useStudioZoneEditing.js";
import { useStudioZoneOriginPicking } from "./useStudioZoneOriginPicking.js";
import { useStudioZoneSelection } from "./useStudioZoneSelection.js";
import { useTileLayers } from "./useTileLayers.js";

/** The answers {@link useStudioMapBindings} takes from its caller rather than from the host. */
export interface UseStudioMapBindingsOptions {
  /**
   * The collaboration session of the open itinerary, which receives the local segment edit and
   * paints each collaborator's.
   *
   * @default null, the editor as a single author has it
   */
  readonly collabEngine?: PeerDraftSink | null | undefined;
  /**
   * The camera's limits: a zoom floor and ceiling, and a boundary it may not leave.
   *
   * @default no limits
   */
  readonly constraints?: StudioConstraintResolver | undefined;
  /**
   * The terrain tiles the base map bakes its relief from, as a TileJSON or XYZ template.
   *
   * @default the host's `assets.demUrl`, then the layers manifest's `elevation`
   */
  readonly demTilesUrl?: string | undefined;
  /**
   * The slice of the host's URL the map state is mirrored into and restored from.
   *
   * @default the host's `behavior.url`, and the inert seam where the host states none
   */
  readonly url?: StudioUrlSeam | undefined;
  /**
   * The collaboration session of the open zone, the zone half of `collabEngine`.
   *
   * @default null
   */
  readonly zoneCollabEngine?: PeerDraftSink | null | undefined;
}

/**
 * useStudioMapBindings binds a map to the studio above it, with every binding
 * `MountayaStudio` mounts on its own map.
 *
 * The bindings are the hooks of this entry: the store reflected on the map
 * ({@link useStudioMapSync}), the viewer's label language, the camera limits, the scope the
 * layers manifest is read for, the tile layers, the overlays, enrichments, points of interest and
 * time of day, the overlays withdrawn as the viewer stops holding them, the click selection of
 * itineraries and zones, the segment, waypoint and zone edit engines, the collaborators' drafts,
 * the split, suggestion and zone-origin picks, the context menu, the via prompt, the video
 * preview and the URL mirror. They mount in one fixed order, the studio's own, and their effects
 * run in it. Call it once per map, under the same `StudioProvider` the studio's surfaces read.
 *
 * Each individual hook stays published for a host that binds a narrower map: one that draws the
 * itinerary and takes no edits mounts the selection and the sync alone.
 *
 * @param client - The map to bind, or null while none is mounted: every binding waits for it.
 * @param options - The answers only the caller has. The DEM and the URL seam fall back to the
 *   host's; the camera limits default to none and the collaboration sessions to null.
 *
 * @example
 * ```tsx
 * import type { MapClient } from "@mountaya/elements/editor";
 * import { useStudioMapBindings } from "@mountaya/studio-react/map";
 *
 * declare const client: MapClient | null;
 *
 * const OwnStudioMap = () => {
 *   useStudioMapBindings(client, { demTilesUrl: "https://tiles.example.com/dem.json" });
 *
 *   return null;
 * };
 * ```
 */
export const useStudioMapBindings = (
  client: MapClient | null,
  options: UseStudioMapBindingsOptions = {},
): void => {
  const { collabEngine = null, constraints, demTilesUrl, url, zoneCollabEngine = null } = options;
  const ctx = useStudioToolContext<StudioToolContext>();
  const hostDemUrl = useStudioDemUrl();

  // The stated raster wins, then the host's `assets.demUrl`; `useStudioMapSync` falls back to
  // the manifest when neither is set.
  useStudioMapSync(client, demTilesUrl ?? hostDemUrl);

  // The preview composites artwork into a canvas, so it takes a table of resolved marks built
  // from the same marker seam every other place-mark draws through. Memoized on the provider's
  // identity, which the preview compares to decide whether a frame needs redrawing.
  const markerIcons = useMountayaMarkerIcons();
  const previewGlyphs = useMemo<PreviewGlyphs>(
    () => ({
      activityMarkerIcon: (activity) => activityMarkerIcon(markerIcons, activity),
      WAYPOINT_FALLBACK_ICON,
    }),
    [markerIcons],
  );
  useStudioPreviewSync(client, previewGlyphs);

  const resolvePeerName = useStudioPeerName(useCollabOrganizationId());
  useMapLanguage(client, useStudioPreferences()?.language);
  useStudioContextMenu(client);
  useStudioConstraints(client, constraints);
  useStudioLayersScope();
  useTileLayers(client);
  useStudioOverlay(client);
  useStudioOverlayWithdrawal();

  // The open itinerary's routing profile, resolved out of the host's activity catalog by two
  // narrow reads: the activity id is a primitive and changes only with the itinerary, and the
  // catalog is a static list.
  const activityCategories = useStudioActivities();
  const activityId = useUiStore((state) => state.activeItinerary?.activity_id);
  const activitySlug =
    activityId === undefined
      ? undefined
      : (activityForId(activityCategories ?? [], activityId)?.slug ?? undefined);

  useStudioItinerarySelection(client, { activitySlug });
  useStudioZoneSelection(client);
  useStudioSegmentEditing(client, collabEngine);
  useStudioSegmentViaPrompt(client);
  useStudioWaypointEditing(client);
  useStudioZoneEditing(client, zoneCollabEngine);
  useStudioPeerDrafts(client, resolvePeerName);
  // Handed no pin, so the pick wears the one of the scheme the studio root states.
  useStudioSplitPicking(client);
  useStudioSuggestionPicking(client);
  useStudioZoneOriginPicking(client);
  useStudioEnrichment(client);
  useStudioPoiLayers(client);
  useStudioTimestamp(client);
  useStudioUrlState(url ?? ctx.url ?? inertStudioUrlSeam);
};
