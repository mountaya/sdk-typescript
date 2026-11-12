import type { ExpressionSpecification, FilterSpecification } from "maplibre-gl";

// Pure expressions, for layers no specification declares. `applySpecification` mounts
// what a tile specification describes; the stripe overlay and the clock badge are
// synthetic, drawn by the studio from a zone's time window, so there is nothing
// published for these to be a second copy of.

/**
 * This module holds the pure MapLibre expression builders that drive a zone's
 * time-bound styling: the diagonal-stripe overlay and the clock badge an
 * out-of-window zone gets. They live apart from the OverlayRenderer so the
 * boundary cases (a zone with no start, no end, both, the now==start / now==end
 * edges) are unit-testable without a map: each function takes the reference epoch
 * and feature properties are read through MapLibre `get` expressions, so the
 * builders are deterministic and side-effect-free. The renderer injects the
 * current epoch as a LITERAL (MapLibre cannot read the wall clock) and re-applies
 * the result on its reference driver: via setFilter on the stripe layer, and as the
 * filter the clock badges are read under, which keeps the tiles cached
 * and uses no per-feature feature-state.
 *
 * The base opacity is NOT time-bound: an active zone and an out-of-window zone
 * paint their fill at the SAME uniform opacity ({@link ZONE_FILL_OPACITY}). The
 * only time distinction is ADDITIVE: the out-of-window zone gains the
 * diagonal-stripe overlay fill and the clock badge, both limited to the
 * out-of-window set by the one filter, so the base layers carry no active/inactive
 * opacity case at all.
 */

// The uniform opacity every zone FILL paints at, active or out-of-window alike: a
// low semi-transparent fill so the terrain stays legible THROUGH a zone rather than
// the zone reading as an opaque patch that hides the map beneath it. It is the
// renderer's own value, applied directly and never read from the manifest paint, so a
// stale/cached `/v1/tile-layers` (or a backend not carrying the per-kind opacity) can never
// push an active zone to an opaque 1. It mirrors the backend's zone fill opacity so the
// two agree, but this value is authoritative for what paints.
export const ZONE_FILL_OPACITY = 0.3;

// The opacity an out-of-window zone FILL paints its diagonal-stripe pattern at, on
// the SEPARATE stripe overlay layer above the base fill. The stripe image already
// carries transparent gaps in its own alpha (terrain shows BETWEEN the stripes)
// so the out-of-window read comes from the stripe pattern plus the clock badge, an
// ADDITIVE distinction over the shared base opacity rather than a dim. A lower
// fill-opacity would multiply the stripes down until they barely register, so the
// overlay keeps a moderate opacity and the gaps do the visual work.
export const ZONE_INACTIVE_FILL_OPACITY = 0.55;

// The far-future epoch sentinel a zone with no `end_at` coalesces to, so an
// open-ended zone counts as active for any plausible reference. Year ~5138 in
// epoch seconds, comfortably beyond any real zone end while staying a safe
// double-precision integer.
export const ZONE_OPEN_END_EPOCH = 1e11;

/**
 * zoneActiveExpression builds the per-feature boolean MapLibre expression that is
 * true when a zone is ACTIVE at the given reference epoch (seconds): its window
 * contains the reference, or it is unbounded on the relevant side.
 *
 * `start_at`/`end_at` are epoch-seconds tile properties that may be absent (an
 * unbounded zone). `["get", …]` yields null for an absent property, and a numeric
 * comparison against null throws, so each side is coalesced to a sentinel that
 * makes an unbounded edge always-pass: a missing start to 0 (started since the
 * epoch) and a missing end to {@link ZONE_OPEN_END_EPOCH} (ends in the far
 * future). The predicate is `start <= reference AND reference <= end`. Boundaries
 * are INCLUSIVE (now == start and now == end both count as active), matching the
 * backend point-in-time filter (`start_at <= ts AND end_at >= ts`). The reference
 * is baked in as a literal so the whole expression is re-built and re-applied
 * whenever the reference advances.
 */
export const zoneActiveExpression = (referenceEpoch: number): ExpressionSpecification => [
  "all",
  ["<=", ["coalesce", ["get", "start_at"], 0], referenceEpoch],
  ["<=", referenceEpoch, ["coalesce", ["get", "end_at"], ZONE_OPEN_END_EPOCH]],
];

/**
 * ZONE_STRIPE_IMAGE_PREFIX is the head of the image id an out-of-window zone's stripe pattern is
 * registered under: `zone-stripe-` followed by the zone's level.
 *
 * It is declared here once. {@link zoneStripeFillPattern} concatenates it with the feature's
 * level, and the sprite module registers each level's stripe, and answers a missing image, under
 * the same id, so a pattern never names an image nothing installed.
 */
export const ZONE_STRIPE_IMAGE_PREFIX = "zone-stripe-";

/**
 * zoneStripeFillPattern is the per-level `fill-pattern` value the inactive-only
 * stripe overlay fill layer paints: a zone resolves to its `zone-stripe-<level>`
 * diagonal-stripe image, keyed off the feature's `level` property (the renderer
 * warm-loads one stripe image per level under those exact ids). It carries NO
 * active/inactive case: the stripe overlay layer is FILTERED to out-of-window
 * zones ({@link zoneClockVisibilityFilter}), so an active zone is never reached and
 * needs no empty-pattern branch.
 *
 * Crucially the stripe rides its OWN overlay layer above the base fill, never the
 * base fill's `fill-pattern`. A `fill-pattern` set on the base fill layer makes
 * MapLibre render NO fill for any feature whose pattern is empty/missing (it
 * ignores `fill-color` entirely), which hides every active zone and makes it
 * unclickable. Keeping the pattern on a separate inactive-only layer leaves the base
 * fill's solid `fill-color` intact for every zone.
 */
export const zoneStripeFillPattern = (): ExpressionSpecification => [
  "concat",
  ZONE_STRIPE_IMAGE_PREFIX,
  ["get", "level"],
];

/**
 * zoneClockVisibilityFilter builds the FILTER that picks the INACTIVE zones at the
 * given reference: the negation of {@link zoneActiveExpression}. The clock badge and
 * the stripes show only where a zone is out of its window, so the stripe layer
 * paints under this filter and the badges are read under it (the renderer asks the
 * map which zones on screen pass it, and draws one badge for each), which keeps
 * active zones out of both entirely.
 */
export const zoneClockVisibilityFilter = (referenceEpoch: number): FilterSpecification => {
  const inactive: FilterSpecification = ["!", zoneActiveExpression(referenceEpoch)];

  return inactive;
};
