import { poiCategoryStyles } from "@mountaya/elements/layers";
import { type GlyphComponent, markerGlyphIcon } from "@mountaya/elements-react";

/**
 * PoiFallbackGlyph is the mark a category outside the styled set is drawn with.
 *
 * The marker vocabulary's own teardrop rather than the chrome seam's `pin`, so a stand-in and
 * the marks it stands beside come from one family at one weight. Two families in one column
 * reads as a rendering fault rather than as a fallback.
 */
export const PoiFallbackGlyph: GlyphComponent = markerGlyphIcon("map-pin");

/**
 * poiGlyphs holds one adapter per glyph name the POI contract uses, keyed by that name.
 *
 * The names come from `poiCategoryStyles` in `@mountaya/elements`, which states the API's
 * overlay contract, and they are READ from it rather than restated: a category added to the
 * API arrives carrying its glyph name and is drawn without anything here changing. The
 * distinct names are keyed rather than the categories, because several share a glyph (`CAFE`
 * and `RESTAURANT` are both the cutlery).
 *
 * Built once at module scope, because each entry is a component IDENTITY. Minting one per lookup
 * would remount every chip in the overlay menu on every render of the menu.
 *
 * The single source for the POI mark, so a marker on the map, a switch row in the overlay menu
 * and the right-click tooltip's header all draw the same glyph from the same set.
 */
const poiGlyphs: Record<string, GlyphComponent> = Object.fromEntries(
  [...new Set(Object.values(poiCategoryStyles).map((style) => style.icon))].map((icon) => [
    icon,
    markerGlyphIcon(icon),
  ]),
);

/**
 * resolvePoiGlyph maps a POI contract icon NAME to the component that draws it, falling back to
 * a map pin for a name outside the contract so an unstyled category still renders.
 */
export const resolvePoiGlyph = (iconName: string): GlyphComponent =>
  poiGlyphs[iconName] ?? PoiFallbackGlyph;
