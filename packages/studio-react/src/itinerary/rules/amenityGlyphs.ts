import { type GlyphComponent, markerGlyphTable } from "@mountaya/elements-react";
import { amenityGlyph } from "@mountaya/elements/icons";
import { type WaypointAmenity, waypointAmenitySchema } from "@mountaya/studio";

/**
 * amenityGlyphs maps each service a waypoint can declare onto the badge the studio draws it
 * with, from the seam that draws PLACES.
 *
 * The marker set is the right one for a service badge: a control set knows `zoom-in` and nothing
 * about a shower, and `<ItineraryProfileAmenities>` in `@mountaya/elements-react` reads that same seam, so
 * a badge over this chart and a badge over an embedded one are one glyph rather than two tables
 * that happen to agree.
 *
 * The vocabulary comes from `waypointAmenitySchema`, and the `amenity-` namespace from
 * `amenityGlyph`, so neither the list of services nor the convention for naming their glyphs is
 * restated here. The annotation is what a reader needs and the derivation is what keeps it true:
 * an amenity added to the contract arrives with a badge rather than with a compile error.
 *
 * Built once at module scope, because each entry is a component IDENTITY. A chip grid that
 * rebuilt its adapters per render would remount every badge behind it on every keystroke.
 */
export const amenityGlyphs: Record<WaypointAmenity, GlyphComponent> = markerGlyphTable(
  waypointAmenitySchema.options,
  amenityGlyph,
);
