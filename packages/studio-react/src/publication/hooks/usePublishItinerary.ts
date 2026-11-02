import { useCallback } from "react";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { type PublishAct, usePublishAct } from "./usePublishAct.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish"] as const;

/**
 * usePublishItinerary is the single publish action behind every itinerary publication surface:
 * the editor panel, the wizard notice, and the never-published panel all call it. It dispatches
 * `studio.itinerary.publish` through {@link usePublishAct}, the machine the zone's band shares.
 *
 * @param itineraryId The itinerary the act publishes.
 * @returns The act and whether it is in flight.
 */
export const usePublishItinerary = (itineraryId: string): PublishAct => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const send = useCallback(
    (id: string) => dispatch("studio.itinerary.publish", { itineraryId: id }),
    [dispatch],
  );

  return usePublishAct(itineraryId, send, words.publish.failed);
};
