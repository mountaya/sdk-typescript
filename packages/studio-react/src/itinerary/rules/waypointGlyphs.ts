import { type GlyphComponent, markerGlyphTable } from "@mountaya/elements-react";
import { type WaypointIcon, waypointIconSchema } from "@mountaya/studio";

/**
 * waypointGlyphTable maps the fixed WaypointIcon vocabulary to the glyph that draws it, so a
 * user-pickable waypoint marked on the profile, on the sidenav row, in the icon picker, and on
 * the map all read the same shape.
 *
 * Named TABLE, because `WAYPOINT_GLYPHS` is already taken one package down and means something
 * else: in `@mountaya/elements/icons` it is the tuple of glyph NAMES, the wire's own closed
 * vocabulary, which `waypointIconSchema` is built from. This is the lookup FROM one of those
 * names TO the component that draws it, and both are published. A consumer importing the wrong
 * one gets a plausible value and a type error several frames away from the import, which is the
 * cost of one name with two meanings.
 *
 * The seam is the MARKER one, which is what makes that sentence true rather than aspirational: a
 * waypoint icon names a place, the tile sprite is rasterized from the same glyph table these
 * adapters read, and `<ItineraryProfileWaypoints>` in `@mountaya/elements-react` reads it too. One
 * set answers all three, so the pin in a coloured disc and the pin on the map are one picture.
 *
 * Exhaustive because it is derived: `waypointIconSchema` carries every value including the
 * auto-emitted `flag-start` and `flag-end` endpoints the user cannot pick, so a caller can render
 * an endpoint marker from this lookup without a second fallback. The picker grid iterates the
 * narrower USER_WAYPOINT_ICONS vocabulary, so endpoint glyphs are silently excluded there.
 */
export const waypointGlyphTable: Record<WaypointIcon, GlyphComponent> = markerGlyphTable(
  waypointIconSchema.options,
);

/**
 * WAYPOINT_FALLBACK_ICON is the glyph the renderer falls back to when a waypoint carries no
 * explicit icon: a null icon draws it, whatever the activity. Shared across the sidenav row, the
 * icon picker initial state, and the elevation overlay so an icon-less waypoint reads
 * consistently.
 *
 * There is deliberately no colour twin beside it. `DEFAULT_WAYPOINT_COLOR` in
 * `@mountaya/elements/icons` is the one fallback tint, because the tile server paints the
 * same hex when a waypoint names none; a second constant here would render the same waypoint
 * in one colour on the sidenav and another on the map. `waypointGlyphs.test.ts` pins the two
 * together.
 */
export const WAYPOINT_FALLBACK_ICON = "map-pin" satisfies WaypointIcon;
