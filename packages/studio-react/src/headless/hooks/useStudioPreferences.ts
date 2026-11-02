import type { ViewerPreferences } from "@mountaya/studio";

import { useStudioViewer } from "./useStudioViewer.js";
import { useStudioViewerPreferences } from "./useStudioViewerPreferences.js";

/** useStudioPreferences is `useStudioViewerPreferences` over the viewer already in context. */
export const useStudioPreferences = (): ViewerPreferences | null =>
  useStudioViewerPreferences(useStudioViewer());
