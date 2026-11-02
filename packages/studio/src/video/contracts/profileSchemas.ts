import * as z from "zod";

import type { RouteProfilePoint } from "@mountaya/elements/profile";
import { CLIMB_CATEGORIES } from "@mountaya/elements/profile";

/**
 * The profile vocabulary as the tool seam validates it.
 *
 * Both shapes are declared in `@mountaya/elements/profile`, beside the maths that produces them,
 * and both are validated here because validation is a studio concern: a profile sample array is
 * persisted in the UI store and crosses the `studio.video.route.set` boundary, so it is checked
 * rather than trusted. What is NOT a studio concern is the shape itself: a consumer drawing an
 * elevation profile needs `RouteProfilePoint` and `ClimbCategory` without taking zod to get them.
 *
 * The coupling runs one way and is compiler-enforced in both files: `satisfies z.ZodType<T>` here
 * fails if this schema drifts from the interface, and `z.enum(CLIMB_CATEGORIES)` cannot name a
 * category the tuple does not carry. Neither can go stale quietly, and neither puts a schema
 * library in a renderer-free entry.
 */

/**
 * routeProfilePointSchema is one sample on the profile chart: cumulative distance (km),
 * elevation (m), the `[lng, lat]` it was read from, and the owning segment.
 */
export const routeProfilePointSchema = z.object({
  distanceKm: z.number(),
  elevation: z.number(),
  lat: z.number(),
  lng: z.number(),
  segmentId: z.string(),
}) satisfies z.ZodType<RouteProfilePoint>;

/**
 * climbCategorySchema validates a classified climb category (Cat 4 through Cat 1, then `hc`),
 * built from the vocabulary the overlay draws with rather than restating it.
 */
export const climbCategorySchema = z.enum(CLIMB_CATEGORIES);
