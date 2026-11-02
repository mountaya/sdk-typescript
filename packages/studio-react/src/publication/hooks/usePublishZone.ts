import { useCallback } from "react";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { type PublishAct, usePublishAct } from "./usePublishAct.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish"] as const;

/**
 * usePublishZone is the publish action behind the zone's publication band, the twin of
 * `usePublishItinerary`: it dispatches `studio.zone.publish` through {@link usePublishAct}, so a
 * zone's publish is pressed, held in flight and refused exactly as an itinerary's is.
 *
 * @param zoneId The zone the act publishes.
 * @returns The act and whether it is in flight.
 */
export const usePublishZone = (zoneId: string): PublishAct => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const send = useCallback(
    (id: string) => dispatch("studio.zone.publish", { zoneId: id }),
    [dispatch],
  );

  return usePublishAct(zoneId, send, words.publish.zone.failed);
};
