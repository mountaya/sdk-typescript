import { useStudioViewer } from "./useStudioViewer.js";
import { useStudioViewerUserId } from "./useStudioViewerUserId.js";

/** useStudioUserId is `useStudioViewerUserId` over the viewer already in context. */
export const useStudioUserId = (): string | null => useStudioViewerUserId(useStudioViewer());
