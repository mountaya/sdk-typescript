import { type RefObject, useCallback, useMemo, useState } from "react";

import type { BoundingBox, FitBoundsPadding, MapClient } from "@mountaya/elements/editor";
import { specificationBounds } from "@mountaya/elements/geo";
import type { TileSpecification } from "@mountaya/elements/style";
import { EMBED_COVER_MAX_MS, type EmbedConfig, type EmbedZoomRange } from "@mountaya/studio";
import type { EmbedFramingCollection } from "@mountaya/studio/engines";

import type { StudioDispatchFn } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import type { useEmbedConstraints } from "../../map/hooks/useEmbedConstraints.js";
import { useEmbedReady } from "../../map/hooks/useEmbedReady.js";

/** EmbedConstraintsArguments are the arguments of `useEmbedConstraints` after the client. */
export type EmbedConstraintsArguments =
  Parameters<typeof useEmbedConstraints> extends [MapClient | null, ...infer Rest] ? Rest : never;

/** ViewerFramingOptions are what the read-only surface's cold load is framed from. */
interface ViewerFramingOptions {
  /** Whether the configured collection's specification failed to load. */
  readonly collectionFailed: boolean;
  /**
   * The configured collection's specification, read for the surface its tiles are asked with, or
   * undefined while it loads, when its read failed, or with no collection configured. Its `bbox`
   * is the extent a collection embed opens on.
   */
  readonly collectionSpecification: TileSpecification | undefined;
  /** The embed configuration as it stands, inbound overrides applied and clamped. */
  readonly config: EmbedConfig;
  /** The studio's dispatch, read when the fit is asked for. */
  readonly dispatchRef: RefObject<StudioDispatchFn>;
  /** Whether the configured itinerary's detail failed to load. */
  readonly itineraryFailed: boolean;
  /** Receives each ready event; absent on the share surface, which posts nothing. */
  readonly onReady: Parameters<typeof useEmbedReady>[0]["onReady"];
  /** The root the map canvas fills, which the pan lock measures. */
  readonly rootRef: RefObject<HTMLDivElement | null>;
  /** The organization's zoom range the camera is locked to. */
  readonly zoomRange: EmbedZoomRange;
}

/** ViewerFraming is what the surface frames and covers its map with. */
interface ViewerFraming {
  /** The arguments the map's camera constraints are mounted with. */
  readonly constraints: EmbedConstraintsArguments;
  /** Whether the cold-load cover is still held over the surface. */
  readonly covered: boolean;
  /** Receives the docked profile's measured height, and null once it is gone. */
  readonly setPanelHeight: (height: number | null) => void;
  /**
   * The profile sections the configuration enables, which the docked profile shows and, while an
   * itinerary is configured, the fit's padding clears.
   */
  readonly profileSections: {
    readonly showAnalysis: boolean;
    readonly showCharacteristics: boolean;
    readonly showElevation: boolean;
    readonly showPaceControl: boolean;
  };
}

/** noDockedSections is a profile that docks no section: the fit clears no profile under it. */
const noDockedSections = {
  showAnalysis: false,
  showCharacteristics: false,
  showElevation: false,
} as const;

/**
 * useViewerFraming holds the read-only surface's cold-load cover and the framing its camera
 * constraints run: an INSTANT fit of the active itinerary through the bus (the one camera mutation
 * surface), so the first painted frame is already the route, under the cover.
 *
 * An embed of a collection with no itinerary configured opens on the whole collection the same
 * way: the extent its specification answers (`bbox`, the itineraries the collection's tiles draw)
 * is fitted at once through `studio.map.fitBounds`, with the padding and the zoom ceiling an
 * itinerary's fit holds, and reported on the ready event. While that specification has not
 * answered the cover waits for it, as it waits for an itinerary's detail. An answer with no extent,
 * or a read that failed, leaves the base map alone. An itinerary configured beside the collection
 * wins: the collection is not framed while one is.
 *
 * The cover is `useEmbedReady`'s: held until the initial view paints, then lifted with a ready
 * event on every framing settle, the cold load's and each content switch's. Its deadline,
 * `EMBED_COVER_MAX_MS` on the studio's clock seam, lifts it regardless and reports `"timeout"`
 * only when the framing never settled.
 *
 * A route is expected while an itinerary is configured and its detail has not failed to load:
 * meanwhile the cover waits for the route's framed fit, so the window between the query resolving
 * and the store activating it never lifts the cover on an off-route view. The id and the
 * expectation each signal a switch, and the framing counts them as one only when one render brings
 * both, which this one does: the itinerary's query reads a key it is asked for again as loading at
 * the render that brings it, so the expectation rises with the id.
 *
 * The fit's bottom inset clears the docked profile as measured, which varies by the enabled
 * sections, and the fit is read through `dispatchRef`, so a new dispatch the host hands down asks
 * for no fit of its own. No profile docks without an itinerary configured, so the collection's
 * fit clears none.
 *
 * @param options - The configuration, the dispatch, the loads' outcomes and the surface's root.
 * @returns The constraints' arguments, the cover flag, the profile's measurement sink and sections.
 */
export const useViewerFraming = ({
  collectionFailed,
  collectionSpecification,
  config,
  dispatchRef,
  itineraryFailed,
  onReady,
  rootRef,
  zoomRange,
}: ViewerFramingOptions): ViewerFraming => {
  // The active itinerary and the resolved terrain ride the ready event, so a host learns which
  // content settled and on what base map.
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  const activeTerrain = useUiStore((state) => state.terrain);
  const [measuredPanelHeight, setMeasuredPanelHeight] = useState<number | null>(null);
  const expectsItinerary = config.itineraryId !== null && !itineraryFailed;
  // The collection frames only an embed with no itinerary configured: one configured beside it
  // wins, whether its detail loads or fails.
  const collectionId = config.itineraryId === null ? config.collectionId : null;
  const expectsCollection =
    collectionId !== null && collectionSpecification === undefined && !collectionFailed;
  // Read where it is received: a box across the antimeridian is answered west past east, and
  // framed and locked here with its east edge past 180, as every box the studio holds is.
  const collectionBounds =
    collectionId === null ? null : specificationBounds(collectionSpecification?.bbox ?? null);

  const { covered, onFramed } = useEmbedReady({
    activeItineraryId,
    activeTerrain,
    configTerrain: config.terrain,
    configuredItineraryId: config.itineraryId,
    itineraryFailed,
    onReady,
    timeoutMs: EMBED_COVER_MAX_MS,
  });

  const dispatchFit = useCallback(
    (segmentId: string | null, padding: FitBoundsPadding): Promise<void> =>
      dispatchRef
        .current("studio.map.fitBoundsToSegment", { animate: false, padding, segmentId })
        .then(() => undefined),
    [dispatchRef],
  );

  const fitCollection = useCallback(
    (bounds: BoundingBox, padding: FitBoundsPadding, maxZoom: number): Promise<void> =>
      dispatchRef
        .current("studio.map.fitBounds", { animate: false, bounds, maxZoom, padding })
        .then(() => undefined),
    [dispatchRef],
  );

  // One object per extent, so a render that changes nothing hands the framing nothing new.
  const collection = useMemo(
    (): EmbedFramingCollection | null =>
      collectionId === null || collectionBounds === null
        ? null
        : { bounds: collectionBounds, id: collectionId },
    [collectionBounds, collectionId],
  );

  const profileSections = useMemo(
    () => ({
      showAnalysis: config.withProfileAnalysis,
      showCharacteristics: config.withProfileCharacteristics,
      showElevation: config.withProfileElevation,
      showPaceControl: config.withProfilePaceControl,
    }),
    [
      config.withProfileAnalysis,
      config.withProfileCharacteristics,
      config.withProfileElevation,
      config.withProfilePaceControl,
    ],
  );

  const framing = useMemo(
    () => ({
      canvasRef: rootRef,
      collection,
      configuredItineraryId: config.itineraryId,
      expectsCollection,
      expectsItinerary,
      fitCollection,
      measuredPanelHeight,
      onFramed,
    }),
    [
      collection,
      config.itineraryId,
      expectsCollection,
      expectsItinerary,
      fitCollection,
      measuredPanelHeight,
      onFramed,
      rootRef,
    ],
  );

  // The sections the fit clears are the ones the surface docks, and none docks without an
  // itinerary configured.
  const dockedSections = config.itineraryId === null ? noDockedSections : profileSections;

  const constraints = useMemo(
    (): EmbedConstraintsArguments => [zoomRange, dispatchFit, dockedSections, framing],
    [dispatchFit, dockedSections, framing, zoomRange],
  );

  return { constraints, covered, setPanelHeight: setMeasuredPanelHeight, profileSections };
};
