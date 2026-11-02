import { useStudioViewer } from "../../headless/hooks/useStudioViewer.js";
import { useStudioViewerEntitlement } from "../../headless/hooks/useStudioViewerEntitlement.js";

/**
 * useStudioOverlaysEntitled reports, live, whether the viewer of the studio's context holds
 * `map-overlays`: the viewer answers it for the scope the studio is in, as Mountaya answers it
 * there, from the organization's agreement and, under a publishable key, its safety rules. A
 * context that states no viewer answers false, the answer the tile API gives a request for an
 * overlay it does not serve.
 */
export const useStudioOverlaysEntitled = (): boolean =>
  useStudioViewerEntitlement(useStudioViewer(), "map-overlays");
