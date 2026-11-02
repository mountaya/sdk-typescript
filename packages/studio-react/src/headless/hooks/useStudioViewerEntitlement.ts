import { useCallback, useSyncExternalStore } from "react";

import type { ViewerSeam } from "@mountaya/studio";

/**
 * useStudioViewerEntitlement reports whether the host extends a named entitlement to the viewer,
 * and renders again when that answer changes.
 *
 * It exists because reading the seam directly is correct and stale. `hasEntitlement` is a
 * function so a handler can ask late (the context is built once per mount and a membership
 * resolves after it), but a component that calls it during render captures one answer and
 * keeps it. The surfaces gated on an entitlement are exactly the ones a session changes
 * underneath, because accepting an invitation, a change to an organization's agreement and
 * resolving a membership all happen without the studio remounting. The component renders
 * refused, the entitlement arrives, and nothing tells React to look again.
 *
 * `useSyncExternalStore` rather than an effect and a piece of state: it is the same subscription
 * either way, and this one is torn during a concurrent render instead of showing the previous
 * answer for a frame. `viewer.subscribe` matches its contract exactly, which is why the seam
 * declares it in that shape.
 *
 * The getter is memoized on the pair it reads, so a host whose viewer identity is stable (every
 * one built from a store is) subscribes again only when the entitlement asked for changes.
 *
 * The same getter is the server snapshot. The seam is the host's on the server as in the browser,
 * so a host whose server knows the viewer renders the entitled surface there; hydration then reads
 * the browser's viewer and expects the same answer, as React requires of every server snapshot.
 *
 * @param viewer - The viewer seam to ask.
 * @param entitlement - The entitlement asked about.
 * @returns Whether the viewer holds it.
 */
export const useStudioViewerEntitlement = <TEntitlement extends string>(
  viewer: ViewerSeam<TEntitlement>,
  entitlement: TEntitlement,
): boolean => {
  const read = useCallback(() => viewer.hasEntitlement(entitlement), [viewer, entitlement]);

  return useSyncExternalStore(viewer.subscribe, read, read);
};
