import type { IconProvider, UiGlyph } from "@mountaya/elements/icons";

import {
  useMountayaControlIcons,
  useMountayaMarkerIcons,
  useMountayaUiIcons,
} from "../../headless/providers/MountayaElementsProvider.js";
import type { GlyphComponent } from "../rules/glyphComponent.js";
import { Glyph as PublishedGlyph } from "./Glyph.js";

/**
 * Adapters from a glyph ROLE to a drawable component.
 *
 * Almost every glyph table should hold role NAMES: the data stays data and the drawing stays in
 * the component. These exist for the tables that cannot, because something reads the entry AS a
 * component rather than rendering it: a Mantine `leftSection`, a profile dot that seats one
 * inside its disc, a row that answers several destinations at once.
 *
 * They are published rather than left to each host to write because the alternative is a
 * registry pairing every contextual-menu action with a concrete icon component imported straight
 * from a licensed package. A licensee needs the same bridge and has no more business importing
 * an icon library to build it than Mountaya has.
 */

/**
 * iconAdapter wraps one glyph name, drawn through one seam, in the published component shape.
 *
 * The shared half of the adapters below, so the lossy mapping is stated once. The component
 * shape's `title` becomes the published `label`, which renders an `aria-label` and `role="img"`
 * rather than an SVG `<title>`: both name the element for a screen reader, and only the second also
 * stops it being announced as an unlabelled graphic. A `color` becomes an inline one, because a
 * glyph paints from `currentColor` and takes no colour prop.
 *
 * Every call mints a component IDENTITY, so a table built at module scope is the only shape this
 * belongs in. Calling it during a render hands React a new component type on every pass, which
 * remounts the glyph and everything under it rather than re-rendering it.
 */
const iconAdapter = (useSeam: () => IconProvider, name: string): GlyphComponent => {
  const GlyphAdapter: GlyphComponent = ({ className, color, size, title }) => {
    const icons = useSeam();

    return (
      <PublishedGlyph
        className={className}
        icons={icons}
        label={title}
        name={name}
        size={typeof size === "number" ? size : undefined}
        style={color === undefined ? undefined : { color }}
      />
    );
  };

  return GlyphAdapter;
};

/**
 * uiGlyphIcon adapts a studio ROLE to the published component shape, for a table that carries one.
 *
 * Deliberately narrow. Almost every glyph table in the studio is a table of role NAMES, which is
 * the better shape: the data stays data and the drawing stays in the component. The adapters
 * exist for the tables that cannot be, because something reads them as a COMPONENT rather than
 * rendering them itself: the profile dot seats a component inside its disc, the POI switch row
 * takes one for its chip, and the share row's lookup answers several destinations at once.
 */
export const uiGlyphIcon = (name: UiGlyph): GlyphComponent => iconAdapter(useMountayaUiIcons, name);

/** controlGlyphIcon is its twin on the FILLED control seam, for a mark with no outline form. */
export const controlGlyphIcon = (name: UiGlyph): GlyphComponent =>
  iconAdapter(useMountayaControlIcons, name);

/**
 * markerGlyphIcon is its twin on the seam that draws PLACES.
 *
 * The third seam, and the one that is not about chrome at all. Its two siblings are families of
 * ROLES, where this is a family of THINGS: a summit, a refuge, a water point, a car park. Which
 * set answers is decided by what an itinerary SAYS rather than by what this product looks like,
 * so a control set has no glyph for a refuge, and reaching for one draws every place on a curve
 * as the same fallback pin.
 *
 * `name` is a string where its siblings narrow to the role vocabulary, and that is the marker
 * vocabulary's own shape rather than an omission here: `Waypoint.glyph` is a string on the wire,
 * `amenityGlyph` takes one, `PoiCategoryStyle.icon` is one. The element layer names places and
 * does not close them. What holds the spelling instead is the suite of `WAYPOINT_GLYPHS` in
 * `@mountaya/elements/icons`, which requires the bundled marker set to answer every published
 * place name, and the tables that call this, each keyed by the wire enum it serves.
 */
export const markerGlyphIcon = (name: string): GlyphComponent =>
  iconAdapter(useMountayaMarkerIcons, name);

/**
 * markerGlyphTable maps a closed vocabulary onto the marker glyph each of its names draws.
 *
 * The vocabulary is READ rather than restated. These lists are closed enums the API owns, and
 * `@mountaya/studio`'s schemas already hold them against the wire in both directions, so
 * a table spelling its own copy of the names would be a second list that agrees until the day one
 * of them grows. Taking the schema's options instead makes the two unable to disagree, which is
 * stronger than the compile error a hand-written table earns when the contract moves.
 *
 * `glyph` is how a vocabulary whose glyph names are not its own values reaches them: the amenity
 * badges are `amenity-`-prefixed, and the prefix belongs to the published `amenityGlyph` rather
 * than to any table here.
 *
 * The assertion is the one cast in this file and the one place it is safe: `Object.fromEntries`
 * widens a key union to `string` and nothing in the standard library narrows it back, while the
 * keys are exactly the union the parameter declares.
 */
export const markerGlyphTable = <TName extends string>(
  names: readonly TName[],
  glyph: (name: TName) => string = (name) => name,
): Record<TName, GlyphComponent> =>
  Object.fromEntries(names.map((name) => [name, markerGlyphIcon(glyph(name))])) as Record<
    TName,
    GlyphComponent
  >;
