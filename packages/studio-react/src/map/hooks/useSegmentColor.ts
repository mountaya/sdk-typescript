import { useEffect } from "react";

import type { MapClient } from "@mountaya/elements/map-client";

/**
 * useSegmentColor paints every itinerary segment on a map client in one colour, the lines and
 * their start and end markers alike, in place of the colour each segment was saved with.
 *
 * An empty string is no tint: the client is handed null, and each segment keeps its own colour.
 * The client skips a value it already holds and restates the colour itself when its tile layers
 * are mounted again, so the effect writes only on a change of the colour or of the client.
 *
 * @param client - The map client to paint, or null before it is ready.
 * @param segmentsColor - A CSS colour, or an empty string for no tint.
 */
export const useSegmentColor = (client: MapClient | null, segmentsColor: string): void => {
  useEffect(() => {
    if (!client) {
      return;
    }

    client.setItinerarySegmentColor(segmentsColor === "" ? null : segmentsColor);
  }, [client, segmentsColor]);
};
