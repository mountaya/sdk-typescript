import type { StudioEntitlement, StudioToolContext } from "@mountaya/studio";

import { outsideStudio, useStudioDispatchSlice } from "../providers/studio.js";
import { useStudioViewerEntitlement } from "./useStudioViewerEntitlement.js";

/**
 * useStudioEntitlement reports whether the viewer holds an entitlement, live.
 *
 * The seam is the one the tool handlers already gate on, so a surface reveals exactly what the
 * bus would accept, by construction rather than by coincidence: with the handlers asking
 * `viewer.hasEntitlement` and the components deriving a feature again from whatever store the
 * host happens to keep, two derivations of one rule agree until one of them is fixed.
 *
 * Unlike its unit sibling, an absent provider is refused rather than defaulted: "in what units"
 * has a safe answer and "may this viewer do X" does not. Answering `false` outside a provider
 * would gate a surface on a guess, and answering `true` would open one.
 *
 * @param entitlement - The entitlement asked about.
 * @returns Whether the viewer holds it, read again when the viewer says it changed.
 * @throws {MountayaElementsError} When no studio is mounted above the caller.
 */
export const useStudioEntitlement = (entitlement: StudioEntitlement): boolean => {
  const { context } = useStudioDispatchSlice<StudioToolContext>();
  if (!context) {
    throw outsideStudio("useStudioEntitlement");
  }

  return useStudioViewerEntitlement(context.viewer, entitlement);
};
