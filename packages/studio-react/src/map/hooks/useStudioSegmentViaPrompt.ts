import { useEffect } from "react";

import type { MapClient } from "@mountaya/elements/editor";

import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/**
 * useStudioSegmentViaPrompt opens the segment handle prompt through the tool bus.
 *
 * It subscribes to the map's via-prompt stream once a client is live and, on each gesture
 * the active segment engine hands over (a click on an existing handle, or a right-click on
 * one in the freehand engine), dispatches studio.itinerary.segment.via.promptOpen with the
 * handle's index and coordinate. The tool projects the popup pixel and suspends the engine's
 * click grammar, so a human gesture and an agent-issued open share the one path.
 *
 * The subscription is the only mutation this hook performs; it owns no state and
 * writes nothing directly, keeping the tool bus the single surface that opens the
 * prompt. The bridge lives here because the map elements are a leaf and cannot reach
 * the bus themselves: the same shape {@link useStudioContextMenu} takes.
 *
 * @param client The map to listen on, or null before it is ready.
 */
export const useStudioSegmentViaPrompt = (client: MapClient | null): void => {
  const { bus, context } = useStudioMapEditSeams();

  useEffect(() => {
    if (!client) {
      return;
    }

    return client.onSegmentViaPrompt((prompt) => {
      void bus.dispatch(context, "studio.itinerary.segment.via.promptOpen", {
        index: prompt.index,
        lngLat: prompt.lngLat,
      });
    });
  }, [bus, client, context]);
};
