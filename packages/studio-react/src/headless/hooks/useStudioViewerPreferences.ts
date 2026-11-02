import { useCallback, useRef, useSyncExternalStore } from "react";

import { sameViewerValues, type ViewerPreferences, type ViewerSeam } from "@mountaya/studio";

/**
 * useStudioViewerPreferences reads the viewer's stated preferences and renders again when they
 * change.
 *
 * Generic over the entitlement vocabulary although it reads none: `hasEntitlement` takes the
 * vocabulary as an ARGUMENT, so a seam closed over a narrower one is not assignable to the open
 * `ViewerSeam<string>`, and a `StudioViewer` handed to a hook spelled that way would fail to
 * compile for a member the hook never touches.
 *
 * The sibling of `useStudioViewerEntitlement`, and it exists for the same reason spelled out there:
 * every member of the seam is a GETTER, because a tool handler asks once at dispatch time. A
 * component that calls `viewer.getPreferences()` during render captures one answer and keeps
 * it, so a viewer who switches to imperial goes on reading kilometers until something
 * unrelated renders the surface again. Nothing throws and nothing is red; the numbers are just
 * wrong.
 *
 * The same cached getter is the server snapshot, for the reason `useStudioViewerEntitlement`
 * gives: the seam is the host's on the server too, and hydration expects the browser's viewer to
 * agree. Sharing the cache is what keeps both reads the same object.
 */
export const useStudioViewerPreferences = <TEntitlement extends string>(
  viewer: ViewerSeam<TEntitlement>,
): ViewerPreferences | null => {
  const cached = useRef<ViewerPreferences | null>(null);

  const read = useCallback(() => {
    const resolved = viewer.getPreferences();
    const previous = cached.current;

    if (previous !== null && resolved !== null && sameViewerValues(previous, resolved)) {
      return previous;
    }

    cached.current = resolved;

    return resolved;
  }, [viewer]);

  return useSyncExternalStore(viewer.subscribe, read, read);
};
