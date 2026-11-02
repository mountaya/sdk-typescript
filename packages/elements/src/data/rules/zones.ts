/**
 * What a zone IS, as vocabulary: the geometric primitive it is drawn as, and how severe it is.
 *
 * Both are closed sets and both are map-leaf STRUCTURAL TWINS of a backend enum: the wire owns
 * the persisted spelling, and `wireVocabulary.test.ts` pins these to it, so a backend change
 * breaks a type-check here rather than diverging in silence.
 *
 * They are in `./data` rather than in `./editor` beside the edit options that carry them,
 * because a tuple of strings is not an editor: an overlay painting a zone's severity colour
 * reads `ZONE_LEVELS`, a filter chip lists `ZONE_MODES`, and neither wants the imperative map
 * surface. `@mountaya/studio` builds `z.enum(ZONE_MODES)` from them at the one seam where a
 * zone arrives untrusted, and that is the reason the schemas are not here: a vocabulary that
 * exists only inside a schema is one every other language's SDK retypes by hand.
 */

import type { RestSchema } from "@mountaya/client";

/**
 * zoneModes is every authoring mode the contract gives a zone, each keyed by itself, in the order
 * {@link ZONE_MODES} lists them.
 *
 * The `satisfies` clause ties it to the generated `ZoneMode` in both directions: a mode the
 * contract adds leaves a missing key, and one it does not declare is an excess property of the
 * literal, so `tsc` fails at this declaration either way. Each value is typed by its own key, so
 * none can name another mode in place of its own.
 */
const zoneModes = {
  circle: "circle",
  polygon: "polygon",
  sector: "sector",
  sensor: "sensor",
  freehand: "freehand",
} as const satisfies { [K in RestSchema.ZoneMode]: K };

/**
 * ZONE_MODES is the closed set of zone authoring modes: the geometric primitive a zone is drawn
 * as.
 *
 * `select` is NOT a member: it is TerraDraw's edit mode, which the engine arms alongside the
 * active draw mode, never a zone's own mode. Every mode draws a filled Polygon area: `freehand`
 * traces its area by a single drag while the rest place it parametrically or vertex-by-vertex.
 *
 * Read off the keys of a record the contract's own type keys, so a mode the contract adds or
 * drops fails to compile here. `Object.keys` answers `string[]`: the assertion states the order
 * the record is written in, which a key list's type does not carry, and `zones.test.ts` holds
 * the two to one order.
 */
export const ZONE_MODES: readonly ["circle", "polygon", "sector", "sensor", "freehand"] =
  Object.keys(zoneModes) as ["circle", "polygon", "sector", "sensor", "freehand"];

/** ZoneMode is one zone authoring mode. */
export type ZoneMode = (typeof ZONE_MODES)[number];

/**
 * zoneLevels is every severity the contract gives a zone, each keyed by itself, in the order
 * {@link ZONE_LEVELS} lists them. It is tied to the generated `ZoneLevel` as {@link zoneModes}
 * is to `ZoneMode`.
 */
const zoneLevels = {
  info: "info",
  resolved: "resolved",
  warning: "warning",
  danger: "danger",
} as const satisfies { [K in RestSchema.ZoneLevel]: K };

/**
 * ZONE_LEVELS is the closed set of zone severity levels.
 *
 * The value is `resolved` (NOT `success`); it drives the data-driven colour the tile layers and
 * the live draft paint (see `zoneLevelColors`).
 *
 * Read off the keys of a record the contract's own type keys, as {@link ZONE_MODES} is.
 */
export const ZONE_LEVELS: readonly ["info", "resolved", "warning", "danger"] = Object.keys(
  zoneLevels,
) as ["info", "resolved", "warning", "danger"];

/** ZoneLevel is one zone severity level. */
export type ZoneLevel = (typeof ZONE_LEVELS)[number];
