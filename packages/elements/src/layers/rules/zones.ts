/**
 * The zone tile contract: the source-layer name, and the severity palette.
 *
 * As with itineraries, a manifest layer's `id` is unstable and the `source_layer` is the
 * stable thing to match on. A zone is a single polygon whatever mode drew it, so zone tiles
 * carry exactly one source-layer.
 */

import type { RestSchema } from "@mountaya/client";

/**
 * The source-layer the zone vector tiles emit: `fills` carries the polygon every zone mode
 * draws. A manifest may style it more than once (an area and its outline), and every one of
 * those layers names this source-layer.
 */
export const ZONE_FILL_SOURCE_LAYER = "fills";

/**
 * zoneLevelColors maps each zone severity level to the hex colour its tile geometry
 * paints in.
 *
 * The platform bakes the same mapping into the tile layer paint, so this is what a live
 * draft, a legend swatch, or a zone you render yourself must use to match the served
 * tiles. A divergence paints a persisted zone and an unsaved one of the same level in two
 * different colours.
 *
 * Typed as `Record<ZoneLevel, string>` against the published enum, so a level added to the
 * contract surfaces here as a compile error rather than a silently missing colour. Note the
 * resolved level is spelled `resolved`, not `success`.
 */
export const zoneLevelColors: Readonly<Record<RestSchema.ZoneLevel, string>> = {
  danger: "#f03e3e",
  info: "#1c7ed6",
  resolved: "#37b24d",
  warning: "#f59f00",
};

/**
 * ZONE_DEFAULT_COLOR is what a data-driven `match` on `level` should coalesce to for a
 * feature whose level is unset or outside the known set. It is its own constant so the
 * fallback reads as a deliberate choice rather than a copy of the info hex.
 */
export const ZONE_DEFAULT_COLOR = zoneLevelColors.info;
