/**
 * `@mountaya/elements/style` is the style builders, with no renderer attached.
 *
 * Everything here composes or rewrites style DOCUMENTS: the tile source and layer specs,
 * the itinerary stroke family, and the label-language walk. MapLibre appears in the types
 * only, erased before anything runs: the functions take structural targets, so they drive
 * a map this package constructed, a map the consumer owns, or a bare specification object
 * equally well, and none of them costs the renderer to import.
 *
 * The root entry brings the renderer with it, by design. That is the right trade for anyone
 * drawing a map, and the wrong one for a build step assembling a style document, a server
 * deciding what a tile layer should look like, or a package whose barrel is on hundreds of
 * files that will never show a map. Those callers reach for this, and the specs they build
 * still pass straight into a live map with no translation.
 */

export { OrganizationReadEngine } from "./engines/organizationRead.js";
export {
  type ApplySpecificationOptions,
  applySpecification,
  removeSpecification,
  type StyleTarget,
  type TileSpecification,
  tileLayerSpec,
  tileSourceSpec,
} from "./rules/apply.js";
export { BASEMAP_ATTRIBUTION } from "./rules/attribution.js";
export {
  type ItineraryLineOptions,
  itineraryCasingSpec,
  itineraryDashedLineSpec,
  itineraryLineSpec,
  zoomInterpolatedWidth,
} from "./rules/itineraryLine.js";
export {
  applyLanguageToStyle,
  clampMapLanguage,
  type LanguageStyleTarget,
  languageEndonym,
  MAP_LANGUAGES,
  type MapLanguage,
} from "./rules/language.js";
export {
  type OrganizationReadState,
  organizationWatermark,
  type WatermarkPage,
  type WatermarkPlacement,
} from "./rules/organization.js";
export {
  defaultMapPaint,
  type MapPaint,
  type MapPaintOverrides,
  resolveMapPaint,
} from "./rules/paint.js";
export { type PanelFrame, type PanelLayout, panelLayout } from "./rules/panelLayout.js";
export { roadAccessColors, roadAccessGlyph } from "./rules/roadAccessColors.js";
export {
  assignDistinctColors,
  DEFAULT_SEGMENT_COLOR,
  LIVELY_PALETTE,
  pickLivelyColor,
  segmentColorAt,
} from "./rules/segmentColors.js";
