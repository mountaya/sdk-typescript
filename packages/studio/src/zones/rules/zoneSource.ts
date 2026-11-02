/**
 * The reachability query a computed zone is stored with, as the schema every boundary reads it
 * by.
 *
 * It stands in a module of its own, apart from the tool contracts, because two boundaries parse
 * it: the zone tools, which take a query from a caller, and the zone edit store's
 * `zoneEditBeginSchema`, which a host parses a session's opening by. A contract module reads the
 * store's vocabularies, so the store cannot read the contracts back, and one schema here is what
 * keeps the two from holding a query to different shapes.
 */

import * as z from "zod";

import type { RangeType } from "@mountaya/client";

import { lngLatSchema } from "../../bus/contracts/shared.js";
import { restActivitySlugSchema } from "../../itinerary/rules/activity.js";

/**
 * zoneRangeTypes is every way the contract measures a reachability band, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RangeType` in both directions: a measure the
 * contract adds leaves a missing key, and one it does not declare is an excess property.
 */
const zoneRangeTypes = {
  time: "time",
  distance: "distance",
} as const satisfies { [K in RangeType]: K };

/**
 * zoneRangeTypeSchema is how a reachability band is measured: travel `time` in seconds, or
 * travel `distance` in meters. Its members are {@link zoneRangeTypes}, the wire's
 * `ZoneSource.range_type`.
 */
export const zoneRangeTypeSchema = z.enum(zoneRangeTypes);

/**
 * ZONE_RANGES_MAX is the most bands one coverage computation may request: the ceiling on a
 * computed zone's `ranges` and on a reachability preview's.
 *
 * The contract states it in prose rather than as `maxItems`, so no generated type carries it,
 * and this is the one place the studio writes it.
 */
export const ZONE_RANGES_MAX = 6;

/**
 * zoneSourceSchema is the generative provenance a COMPUTED zone carries: the isochrones query the
 * server recomputes the polygon from on every write.
 *
 * `activity` is the routing profile as a REST activity slug rather than a bare string, `location`
 * the [lng, lat] origin, `range` THIS zone's single band value, the one that draws its polygon,
 * and `range_type` whether that band counts seconds or meters. `speed` overrides the activity's
 * own pace in km/h, `ranges` records the band set the zone was created alongside (informational:
 * only `range` draws anything), and `context` is free-form provenance stored and echoed verbatim.
 *
 * The two refinements mirror the server's own guards, so a malformed source is refused here
 * instead of a round trip later: a band must belong to the set it claims, and a pace beside a
 * DISTANCE band would be provenance that can never affect the polygon it describes.
 */
export const zoneSourceSchema = z
  .object({
    activity: restActivitySlugSchema,
    context: z.record(z.string(), z.unknown()).optional(),
    kind: z.literal("isochrones"),
    location: lngLatSchema,
    range: z.number().positive(),
    range_type: zoneRangeTypeSchema,
    ranges: z.array(z.number().positive()).max(ZONE_RANGES_MAX).optional(),
    speed: z.number().positive().optional(),
  })
  .superRefine((source, issueCtx) => {
    if (source.ranges !== undefined && !source.ranges.includes(source.range)) {
      issueCtx.addIssue({
        code: "custom",
        message: "range must be one of ranges",
        path: ["range"],
      });
    }

    if (source.speed !== undefined && source.range_type === "distance") {
      issueCtx.addIssue({
        code: "custom",
        message: "speed applies to a time range only",
        path: ["speed"],
      });
    }
  });
