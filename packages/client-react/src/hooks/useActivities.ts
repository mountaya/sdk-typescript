import type { UseQueryResult } from "@tanstack/react-query";

import type { MountayaError, RestSchema } from "@mountaya/client";

import { useMountaya } from "../providers/MountayaProvider.js";
import { activitiesQueryOptions } from "../rules/catalogQueryOptions.js";
import type { MountayaResourceQueryOptions } from "./mountayaQueries.js";
import { useMountayaResourceQuery } from "./useMountayaResourceQuery.js";

/**
 * useActivities reads the activity catalog: every outdoor activity type grouped by category,
 * with the routing capabilities and tile sources each one carries.
 *
 * It is {@link activitiesQueryOptions} bound to the provider's client, one of the catalogs a
 * studio cannot draw without, beside the layer manifest. Every routing engine offered, every
 * activity default speed and every authoring mode resolves through it: a segment list that
 * could not read it would offer an engine picker on a walk and none on a ride.
 *
 * The client comes from the provider rather than from an argument, like every hook here: a
 * consumer who has mounted `<MountayaProvider>` has already answered the credential question,
 * and asking again at each call site is how two of them end up disagreeing.
 */
export const useActivities = <TData = RestSchema.CategoryActivities[]>(
  options?: MountayaResourceQueryOptions<RestSchema.CategoryActivities[], TData>,
): UseQueryResult<TData, MountayaError> =>
  useMountayaResourceQuery(activitiesQueryOptions(useMountaya()), options);
