import { useMemo } from "react";

import { itineraryToRouteGeometry } from "@mountaya/elements/camera";

import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/**
 * VideoRouteState is the preview stage's readiness: `loading` until the exported
 * itinerary's detail lands, `empty` when it flattens to no usable route line (a
 * geometry-less itinerary or segment), `error` when the detail will never land at all
 * (the fetch was refused), and `ready` once there is a flight to fly.
 *
 * `error` is separate from `empty` because the two need opposite copy: an empty
 * itinerary is a fact about the route and the user fixes it by drawing one, while a
 * failed fetch is a fault and the user fixes it by retrying. It is separate from
 * `loading` because a cover that cannot resolve must not keep spinning.
 */
export type VideoRouteState = "empty" | "error" | "loading" | "ready";

/**
 * useVideoRouteReady reports whether the wizard's flight has a route yet, for the
 * preview stage's loading/empty overlays. It reuses the SAME disabled-query
 * pattern useVideoRouteSync uses (the same read under the same credential, so
 * React Query dedupes this onto the fetch the route sync already opened) and
 * derives emptiness from the DETAIL directly (the same itineraryToRouteGeometry
 * flatten the sync dispatches) rather than from the store slot, so the readout never
 * flashes "empty" in the frame between the detail landing and the route.set
 * dispatch. Mounted once per open alongside the route sync (the wizard subtree is
 * keyed by itinerary id).
 */
export const useVideoRouteReady = (): VideoRouteState => {
  const { itineraryId, segmentId } = useUiStoreShallow((state) => ({
    itineraryId: state.videoExport?.itineraryId ?? null,
    segmentId: state.videoExport?.segmentId ?? null,
  }));

  // Without an itinerary there is nothing to fetch, so the query stays disabled and the
  // state holds. It reads the PUBLISHED surface, the same one the route sync flies, so
  // readiness describes the geometry actually on the stage.
  const { data, isError } = useStudioItinerary(itineraryId ?? undefined, "published");

  return useMemo(() => {
    if (!data) {
      // A refused fetch will not resolve on its own, so it leaves the loading cover
      // rather than holding it open for as long as the wizard stays open.
      return isError ? "error" : "loading";
    }

    return itineraryToRouteGeometry(data, segmentId) ? "ready" : "empty";
  }, [data, isError, segmentId]);
};
