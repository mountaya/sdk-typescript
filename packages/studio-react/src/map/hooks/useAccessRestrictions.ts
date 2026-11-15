import { useEffect } from "react";

import type { MapClient } from "@mountaya/elements/map-client";

/**
 * useAccessRestrictions shows or hides the restricted stretches a map client draws on the
 * itinerary tiles: the stripes over a route where its access is restricted, and their warning
 * icons.
 *
 * It is how an embed applies its `with_access_restrictions`. The client skips a value it already
 * holds and keeps the choice for the layers it draws again on a base-map switch, so the effect
 * writes only on a change of the choice or of the client.
 *
 * @param client - The map client to draw on, or null before it is ready.
 * @param visible - Whether the restricted stretches are drawn.
 */
export const useAccessRestrictions = (client: MapClient | null, visible: boolean): void => {
  useEffect(() => {
    if (!client) {
      return;
    }

    client.setAccessRestrictionsVisibility(visible);
  }, [client, visible]);
};
