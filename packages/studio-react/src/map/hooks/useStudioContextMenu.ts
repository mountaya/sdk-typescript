import { useEffect } from "react";

import type { MapClient } from "@mountaya/elements/editor";

import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/**
 * useStudioContextMenu opens the right-click context menu through the tool bus.
 *
 * It subscribes to the map's contextmenu stream once a client is live and, on each
 * right-click, dispatches studio.contextmenu.open with the [lng, lat] under the cursor: the
 * tool reads the map to resolve the popup pixel and the points of interest there, so a human
 * right-click and an agent-issued open share the one path. The subscription is the only
 * mutation this hook performs; it owns no state and writes nothing directly, keeping the tool
 * bus the single surface that opens the menu. The bridge lives here because the map elements
 * are a leaf and cannot reach the bus themselves. The bus and the context come from the
 * published studio context through {@link useStudioMapEditSeams}, so any host's studio
 * provider serves them.
 *
 * @param client The map to listen on, or null before it is ready.
 */
export const useStudioContextMenu = (client: MapClient | null): void => {
  const { bus, context } = useStudioMapEditSeams();

  useEffect(() => {
    if (!client) {
      return;
    }

    return client.onContextMenu((event) => {
      void bus.dispatch(context, "studio.contextmenu.open", { lngLat: event.lngLat });
    });
  }, [bus, client, context]);
};
