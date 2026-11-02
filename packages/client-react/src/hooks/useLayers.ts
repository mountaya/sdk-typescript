import type { UseQueryResult } from "@tanstack/react-query";

import type { MountayaError, RestSchema } from "@mountaya/client";

import { useMountaya } from "../providers/MountayaProvider.js";
import { layersQueryOptions } from "../rules/catalogQueryOptions.js";
import type { MountayaResourceQueryOptions } from "./mountayaQueries.js";
import { useMountayaResourceQuery } from "./useMountayaResourceQuery.js";

/**
 * useLayers reads the tile-layer manifest: the terrain bases a surface may open on, the
 * category overlays and enrichments it may draw, and whether each one requires an organization.
 *
 * It is {@link layersQueryOptions} bound to the provider's client, one of the catalogs a studio
 * cannot draw without, beside {@link useActivities}. A layers panel, a terrain picker and every
 * hook that reconciles a source against the map resolve through it.
 *
 * The client comes from the provider rather than from an argument, like every hook here. That
 * matters more for this one than for most: the manifest is credential-scoped, so a call site
 * building its own config decides an authorization question it has no way to answer, and gets
 * it wrong silently: a session cookie returns a manifest too, just the wrong one.
 *
 * @param organizationId The organization whose studio scope the manifest is read for. Omitted or
 *   empty, the read names none.
 * @param options TanStack's options: `enabled` joins the read's own, and `select` is handed the
 *   manifest.
 */
export const useLayers = <TData = RestSchema.Layers>(
  organizationId?: string,
  options?: MountayaResourceQueryOptions<RestSchema.Layers, TData>,
): UseQueryResult<TData, MountayaError> =>
  useMountayaResourceQuery(layersQueryOptions(useMountaya(), organizationId), options);
