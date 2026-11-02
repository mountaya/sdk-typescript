import { useCallback, useSyncExternalStore } from "react";

import type { StudioViewer } from "@mountaya/studio";

/**
 * useStudioViewerItineraryLimit reads how many itineraries the viewer may own in the scope
 * `organizationId` names, and renders again when that answer changes.
 *
 * The ceiling's counterpart of `useStudioViewerEntitlement`, for the reason given there:
 * `getItineraryLimit` is a function so a handler can ask late, and a component that calls it
 * during render keeps the answer of the render it called it in. A ceiling lands after the studio
 * mounts (the reader's own space is answered by a read of its own), so a create surface that
 * asked once would offer a create at the ceiling and leave the reader to meet the refusal.
 *
 * The same getter is the server snapshot, for the reason `useStudioViewerEntitlement` gives: the
 * seam is the host's on the server too, and hydration expects the browser's viewer to agree.
 *
 * @param viewer - The viewer seam to ask.
 * @param organizationId - The scope the itineraries are kept in: an organization, or the reader's
 *   own space in any spelling the host's scope predicate reads, an omitted id among them.
 * @returns The ceiling the viewer states for the scope, or null where none is in force: none
 *   applies, or none is known yet.
 */
export const useStudioViewerItineraryLimit = (
  viewer: Pick<StudioViewer, "getItineraryLimit" | "subscribe">,
  organizationId?: string | null | undefined,
): number | null => {
  const read = useCallback(
    () => viewer.getItineraryLimit(organizationId),
    [viewer, organizationId],
  );

  return useSyncExternalStore(viewer.subscribe, read, read);
};
