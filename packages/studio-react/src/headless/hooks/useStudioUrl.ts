import { inertStudioUrlSeam, type StudioToolContext, type StudioUrlSeam } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";

/**
 * useStudioUrl reads the studio's own slice of the address bar, or `inertStudioUrlSeam`
 * where the host supplied none.
 *
 * The inert seam is the published one rather than a local twin: a studio with no router still
 * mutates its store and simply does not land back on what was open after a reload, and that is
 * one answer with one implementation, which the assembled studio hands to `useStudioUrlState`
 * from the other side of the same absence.
 *
 * Reach for it where a surface needs a value that has to SURVIVE A RELOAD and travel in a link
 * (the collection scope a sidenav is browsing, the itinerary a detail panel is open on). State
 * that does not need either belongs in the store, which is cheaper and does not touch history.
 *
 * **A reader binds the seam's `subscribe` and `read` with `useSyncExternalStore`.** `read`
 * answers one object until a mirrored value changes, so the binding renders again on a change
 * and on nothing else. The seam arrives on the tool context, which is built once, so a host
 * builds its seam once and memoizes it.
 */
export const useStudioUrl = (): StudioUrlSeam =>
  useStudioDispatchSlice<StudioToolContext>().context?.url ?? inertStudioUrlSeam;
