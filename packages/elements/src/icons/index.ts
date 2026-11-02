/**
 * `@mountaya/elements/icons` is the glyph pipeline, with no renderer attached.
 *
 * Providers hold sets of named path data, the parser turns markup into elements through an
 * allowlist, and the activity resolver maps a Mountaya activity slug onto whichever set is
 * installed. Glyphs end up inside markers and controls, but building and choosing them is
 * string-and-DOM work: nothing here reads a canvas, and nothing imports `maplibre-gl`.
 *
 * The root entry brings the renderer with it, by design. That is the right trade for anyone
 * drawing a map, and the wrong one for a legend, a picker, or a package whose barrel reaches
 * files that will never show a map. Those callers reach for this, and the provider they build
 * plugs into a map later at no cost to what is already written.
 */

export { ACTIVITY_MARKER_PREFIX, activityMarkerIcon } from "./rules/activities.js";
export {
  AMENITY_GLYPHS,
  type AmenityGlyph,
  amenityGlyph,
  WAYPOINT_AMENITIES,
  WAYPOINT_AMENITY_GROUPS,
  WAYPOINT_PROPERTY_FORMATS,
  type WaypointAmenity,
  type WaypointAmenityGroupId,
  type WaypointPropertyFormat,
} from "./rules/amenities.js";
export { lucideIconProvider } from "./rules/lucideMarkers.gen.js";
export { lucideUiIconProvider } from "./rules/lucideUi.gen.js";
export { allowedAttributes, type GlyphElement, parseGlyph } from "./rules/parse.js";
export {
  createIconProvider,
  fallbackProvider,
  type GlyphPaint,
  type IconProvider,
  type IconProviderOptions,
} from "./rules/provider.js";
export { WAYPOINT_ICON_PREFIX, waypointIconImageId } from "./rules/sprites.js";
export { UI_GLYPHS, type UiGlyph } from "./rules/ui.js";
export {
  DEFAULT_WAYPOINT_COLOR,
  DEFAULT_WAYPOINT_ICON,
  USER_WAYPOINT_ICONS,
  type UserWaypointIcon,
  WAYPOINT_FALLBACK_GLYPH,
  WAYPOINT_GLYPHS,
  WAYPOINT_ICON_GROUPS,
  type WaypointGlyph,
  type WaypointIconGroupId,
} from "./rules/waypoints.js";
