import { useCallback, useSyncExternalStore } from "react";

import type { ViewerSeam } from "@mountaya/studio";

/**
 * useStudioViewerUserId reads who is reading, and renders again when that changes.
 *
 * A session resolves after the studio mounts (the same reason the entitlement hook exists),
 * so a surface that captured `null` at mount would treat a signed-in viewer as anonymous for
 * as long as it stayed mounted.
 *
 * The same getter is the server snapshot, for the reason `useStudioViewerEntitlement` gives: the
 * seam is the host's on the server too, and hydration expects the browser's viewer to agree.
 *
 * @returns The viewer's user id, or null for an anonymous reader.
 */
export const useStudioViewerUserId = <TEntitlement extends string>(
  viewer: ViewerSeam<TEntitlement>,
): string | null => {
  const read = useCallback(() => viewer.getUserId(), [viewer]);

  return useSyncExternalStore(viewer.subscribe, read, read);
};
