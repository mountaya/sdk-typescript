/**
 * The pixel sizes this package renders at.
 *
 * Declared here rather than read from a theme, because a theme is the consumer's. These are
 * the sizes the assembled studio draws at, and a licensee mounting `<SegmentRow>` gets them; a
 * licensee who wants different ones overrides through Mantine's own props on the component,
 * which is the escape hatch a Mantine consumer already knows.
 *
 * They are numbers rather than CSS custom properties for the same reason the marker colours
 * are: they seed component props (`<ColorSwatch size={…}>`), and a custom property does not
 * resolve in a prop position.
 *
 * They are EXPORTED, and that is the other half of the same decision: a consumer mounting a
 * published row beside one of their own has to be able to draw its glyph at the same size, and
 * reading the number out of a rendered DOM node is not an API. A theme is the consumer's; these
 * are what this package decided, published so the two can be reconciled. These values are the
 * reference for any other declaration of the scale.
 */

/**
 * SWATCH_SIZE is the diameter of the round colour swatch that anchors a recolour control.
 *
 * Large enough to read as a colour rather than a dot at a glance, and small enough to sit on
 * one line beside a segment's name without pushing the row's height past its neighbours.
 */
export const SWATCH_SIZE = 28;

/**
 * iconSizes names the glyph sizes the studio draws at, by role rather than by number.
 *
 * `xs` is a chevron inside a menu item, `sm` an inline glyph beside text, `md` a control's own
 * icon, `lg` a header accent. Naming them is what keeps a row's glyph and the glyph in the menu
 * that row opens the same size: they are the same role, and a literal at each call site is how
 * those drift apart.
 */
export const iconSizes = { lg: 24, md: 18, sm: 16, xs: 14 } as const;

/**
 * STUDIO_CONTROL_ICON_SIZE is the glyph size inside a boxed map control.
 *
 * A touch smaller than {@link iconSizes}'s `md`, which is what a control's icon takes
 * everywhere ELSE: a glyph on a map control sits inside a filled box over terrain, and the
 * extra breathing room is what stops it reading as a solid tile at that size. It is its own
 * constant rather than a step on the shared scale for exactly that reason: the scale names
 * roles a glyph plays beside text, and this one is not one of them.
 */
export const STUDIO_CONTROL_ICON_SIZE = 16;

/**
 * SWATCH_SECTION_WIDTH is how wide an input's leading section must be to hold a
 * {@link SWATCH_SIZE} swatch with the gap that keeps the typed value off it.
 *
 * Mantine sizes a left section from ONE number, so the swatch's size and that gap have to be
 * added together somewhere, and doing it at the call site is how the sum drifts the moment the
 * swatch is resized. Stated here, beside the term it is built from.
 */
export const SWATCH_SECTION_WIDTH = SWATCH_SIZE + 12;

/**
 * INPUT_LABEL_MARGIN_BOTTOM is the label-to-input gap a labelled control carries.
 *
 * A CSS length rather than a number, because it is spent as a Mantine spacing value and not as
 * a component prop, which is the one place in this file where the reasoning above inverts.
 *
 * It is published for the case Mantine's own label slot cannot serve: a control whose label
 * shares its line with something else (a guide link, a count) has to compose that row by
 * hand, and a hand-composed row inherits none of the label treatment. Reading the gap from here
 * keeps it on the same rhythm as every field beside it instead of restating the value.
 */
export const INPUT_LABEL_MARGIN_BOTTOM = "6px";

/**
 * STUDIO_PROMPT_COLUMN_WIDTH is how wide the studio's top-left column is: the search bar and
 * whatever sits on its row.
 *
 * A width rather than a max-width: the results dropdown shares the column's left edge and
 * overhangs to the right, so the column has to hold one number for the dropdown to anchor on.
 */
export const STUDIO_PROMPT_COLUMN_WIDTH = 280;

/**
 * STUDIO_COPILOT_PANEL_WIDTH is how wide the full-height co-pilot panel is.
 *
 * DERIVED from the search column's width rather than set beside it, and the derivation is the
 * decision: the studio's two left-anchored columns share one width so they read as one grid,
 * and two numbers that happen to agree today are two numbers that stop agreeing the first time
 * either is tuned. It also keeps the panel compact, leaving as much of the map visible as a
 * left-edge panel can.
 */
export const STUDIO_COPILOT_PANEL_WIDTH = STUDIO_PROMPT_COLUMN_WIDTH;

/**
 * STUDIO_COPILOT_SLIDE_MS is how long the co-pilot's open/close slide takes.
 *
 * Shared by the panel's own transform and by the left inset the map chrome rides while it is
 * open, so the two move as ONE thing rather than as a panel and a delayed reflow. Honour
 * `prefers-reduced-motion` at the call site: a zero duration, or no transition at all.
 */
export const STUDIO_COPILOT_SLIDE_MS = 280;

/**
 * STUDIO_NAVBAR_WIDTH is how wide the studio's left rail is, from the small breakpoint up.
 *
 * The rail carries a tree of itineraries with their measurements beside each name, which is
 * what sets the number: narrower and a two-line name is the common case rather than the
 * exception. A full-screen wizard sizes its own settings rail to the same value, so the two
 * line up on the same edge and cannot drift apart, which is the reason this is one constant
 * rather than a number at each surface.
 */
export const STUDIO_NAVBAR_WIDTH = 340;

/**
 * StudioSize is the size vocabulary the studio's published components take.
 *
 * Mantine's own `MantineSize` in a published prop position would make a consumer's call site
 * depend on Mantine's types to pass a string it already knows, and it would put the design
 * system in this package's public API, where the whole point of the boundary is that it is an
 * implementation choice. The values are identical; this package owns the name.
 */
export type StudioSize = "lg" | "md" | "sm" | "xl" | "xs";

/**
 * StudioSpace is a spacing step, which is {@link StudioSize} plus the two things a spacing prop
 * additionally accepts: the `xxs` step below `xs` that this package declares itself, and a raw
 * number of pixels for a one-off nobody should name.
 */
export type StudioSpace = StudioSize | "xxs" | number;
