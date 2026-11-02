import { useEffect, useRef } from "react";

import { POIS_OVERLAY_SLUG } from "@mountaya/studio";

import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";
import { useStudioOverlaysEntitled } from "./useStudioOverlaysEntitled.js";

/**
 * useStudioOverlayWithdrawal takes the overlays off the studio's state when the viewer stops
 * holding `map-overlays`: the active overlay is cleared and every enrichment but the points of
 * interest is turned off, through the bus.
 *
 * An overlay is drawn where the scope in view answers `map-overlays`, an answer that follows the
 * organization's agreement and, under a publishable key, its safety rules, so a reader who moves
 * to a scope that withholds it (their personal space, or an organization without Map Studio)
 * keeps nothing the new scope does not draw: the map stops drawing it either way, and a state
 * that still named it would reappear in a URL, a snapshot the co-pilot reads and the layers
 * panel's selection. The points of interest are drawn under `map-pois` and stay.
 *
 * Only a change from held to withheld withdraws, never the answer at mount: a studio opened from
 * a link before the viewer's session lands answers withheld for a moment, and what the link named
 * is then the host's to seed once it lands, not this hook's to take away.
 */
export const useStudioOverlayWithdrawal = (): void => {
  const { bus, context } = useStudioMapEditSeams();
  const entitled = useStudioOverlaysEntitled();

  // What the viewer held at the last run, so a run tells a withdrawal from the answer at mount.
  const heldRef = useRef(entitled);

  useEffect(() => {
    const held = heldRef.current;
    heldRef.current = entitled;
    if (!held || entitled) {
      return;
    }

    const { activeEnrichments, activeOverlay } = context.ui.getState();
    if (activeOverlay !== null) {
      void bus.dispatch(context, "studio.overlay.set", { overlay: null });
    }

    for (const slug of activeEnrichments) {
      if (slug !== POIS_OVERLAY_SLUG) {
        void bus.dispatch(context, "studio.overlay.enrichment.set", {
          enabled: false,
          overlay: slug,
        });
      }
    }
  }, [bus, context, entitled]);
};
