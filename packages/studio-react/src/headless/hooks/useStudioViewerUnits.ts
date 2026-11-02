import { useCallback, useRef, useSyncExternalStore } from "react";

import type { UnitFormatOptions } from "@mountaya/elements/profile";
import { resolveViewerUnits, sameViewerValues, type ViewerSeam } from "@mountaya/studio";

/**
 * useStudioViewerUnits resolves the viewer's preferences into the options every formatter takes.
 *
 * The snapshot is CACHED on the values it resolves to, and that is a requirement rather than
 * an optimisation. `useSyncExternalStore` compares snapshots with `Object.is` and renders again
 * when they differ, so a getter returning a fresh object literal every call differs from
 * itself on every check: React renders, reads again, differs again, and the component loops
 * until the browser gives up. Returning the SAME object while the values are unchanged is what
 * makes an object-valued snapshot legal at all.
 *
 * It also preserves the property the call sites depend on: the identity changes only when the
 * units do, so a memoized row formatting several metrics per candidate is not invalidated by an
 * unrelated render.
 *
 * The comparison walks the resolved object's own keys rather than naming them.
 * `UnitFormatOptions` is fully populated by `resolveViewerUnits` (every member has a value), so
 * the walk is exact, and it is the one form that cannot fall behind the shape. A named subset
 * would answer the STALE object for a change to a member it leaves out (a `pace` or a
 * `temperature`): every formatter in the studio would go on rendering the previous unit while
 * the store already held the new one, which reads as a preference control that does nothing.
 *
 * The same cached getter is the server snapshot, for the reason `useStudioViewerEntitlement`
 * gives: the seam is the host's on the server too, and hydration expects the browser's viewer to
 * agree. Sharing the cache is what keeps both reads the same object.
 */
export const useStudioViewerUnits = <TEntitlement extends string>(
  viewer: ViewerSeam<TEntitlement>,
): UnitFormatOptions => {
  const cached = useRef<UnitFormatOptions | null>(null);

  const read = useCallback(() => {
    const resolved = resolveViewerUnits(viewer.getPreferences());
    const previous = cached.current;

    if (previous !== null && sameViewerValues(previous, resolved)) {
      return previous;
    }

    cached.current = resolved;

    return resolved;
  }, [viewer]);

  return useSyncExternalStore(viewer.subscribe, read, read);
};
