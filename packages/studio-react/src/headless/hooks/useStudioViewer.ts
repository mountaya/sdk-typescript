import { inertViewer, type StudioToolContext, type StudioViewer } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";

/**
 * useStudioViewer is the viewer the mounted studio is showing this map to.
 *
 * The escape hatch under the zero-argument viewer hooks (`useStudioUnits`, `useStudioUserId`,
 * `useStudioPreferences`), for a surface asking something none of them names: the itinerary
 * ceiling of a scope, a preference write. Outside a provider it answers `inertViewer` from
 * `@mountaya/studio` rather than throwing, which is the same defined absence
 * `createStaticViewer` gives a host with no session: no user, no entitlement, no ceiling, no
 * preferences.
 *
 * Held live rather than read once, because every member is a getter and the session that fills
 * them resolves after the studio mounts.
 */
export const useStudioViewer = (): StudioViewer =>
  useStudioDispatchSlice<StudioToolContext>().context?.viewer ?? inertViewer;
