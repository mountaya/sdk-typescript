import type { UseQueryResult } from "@tanstack/react-query";

import type { ItineraryWithDetails, MountayaError } from "@mountaya/client";
import { useItinerary } from "@mountaya/client-react";
import { withItineraryAnalysis } from "@mountaya/studio";

/**
 * useStudioItinerary reads one itinerary with every segment's analysis arrays normalized.
 *
 * The wire spells "not computed" and "not entitled" the same way (`null` on `slope_info`,
 * `steps`, `surface_info`, `trail_difficulty_info` and `way_type_info`), and this studio's
 * surfaces are written against empty arrays. `withItineraryAnalysis` is the one place that
 * collapse happens, and binding it here is what keeps it from being restated at every read.
 *
 * **`@mountaya/client-react` cannot bind it.** That package is a headless adapter over the
 * API client and holds no map vocabulary: importing `@mountaya/elements` to normalize a
 * response would make every consumer of its query hooks take on a dependency they may never
 * render with. So the published `useItinerary` answers with the wire record, and the
 * normalizer belongs to whoever holds the studio domain: this package, which is the one that
 * peers both halves.
 *
 * It rides `select`, so the CACHE holds the wire record and the projection happens at the
 * read edge. That is what lets a route loader prefetch through the published builder and a
 * component read through this hook without the two disagreeing about what is stored.
 * `withItineraryAnalysis` is a module-level reference, so TanStack memoizes the projection
 * rather than re-running it on every render.
 *
 * Its error is the published read's, a `MountayaError`: a timeout or a dropped connection
 * reaches a surface as surely as a refusal the API answered.
 */
export const useStudioItinerary = (
  itineraryId: string | undefined,
  surface?: "draft" | "published",
): UseQueryResult<ItineraryWithDetails, MountayaError> =>
  useItinerary(itineraryId, { select: withItineraryAnalysis, surface });
