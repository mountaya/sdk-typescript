import { type ComponentPropsWithRef, createElement, type ReactNode, useMemo } from "react";

import {
  glyphPaint,
  type IconProvider,
  parseGlyph,
  type ShapePaint,
} from "@mountaya/elements/icons";

import { useMountayaControlIcons } from "../../headless/providers/MountayaElementsProvider.js";
import type { ElementStyle } from "../../rules/elementStyle.js";

/**
 * The allowlisted attributes React spells differently from SVG.
 *
 * React passes an unrecognised hyphenated attribute straight through to the DOM, so the glyph
 * DOES render correctly either way, measured and not assumed. What it also does is warn, once
 * per attribute per render path: "Invalid DOM property `fill-rule`. Did you mean `fillRule`?"
 * Nucleo's markup is fill-rule based, and its outline sets state a cap and a join on every
 * stroked shape, so mounting the licensed sets would turn that into a steady stream of console
 * noise in every suite and in every consumer's devtools, which is the kind of noise a real
 * warning then hides in.
 *
 * The mapping lives here rather than in `parseGlyph` because the parser serves two renderers
 * with opposite requirements: `appendGlyph` writes through `setAttribute`, where the
 * hyphenated form is the correct one and `fillRule` would be the broken spelling.
 */
export const reactAttributeNames: Readonly<Record<string, string>> = {
  "clip-rule": "clipRule",
  "fill-rule": "fillRule",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-miterlimit": "strokeMiterlimit",
};

/**
 * paintProps writes a set's paint as the props React spells SVG's paint attributes with, the
 * current colour as `currentColor`, so the glyph is drawn in the colour of the text around it.
 *
 * A record rather than one prop each: React's typing knows the joins SVG 1.1 named and not
 * `arcs` or `miter-clip`, which the rule's answer may name for a shape that states one.
 */
const paintProps = (paint: ShapePaint): Readonly<Record<string, number | string>> => ({
  fill: paint.fill === "current" ? "currentColor" : "none",
  fillRule: paint.fillRule,
  stroke: paint.stroke === "current" ? "currentColor" : "none",
  strokeLinecap: paint.lineCap,
  strokeLinejoin: paint.lineJoin,
  strokeMiterlimit: paint.miterLimit,
  strokeWidth: paint.strokeWidth,
});

/** reactAttributes renames the hyphenated attributes React would otherwise discard. */
export const reactAttributes = (attributes: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => [reactAttributeNames[name] ?? name, value]),
  );

/**
 * The attributes the component derives rather than accepts.
 *
 * Geometry and paint come from `size` and the provider, and the accessibility trio is decided
 * by `label`: a glyph cannot be half-announced, so letting a caller set `role` or
 * `aria-hidden` independently would make the two disagree.
 */
type DerivedAttributes =
  | "aria-hidden"
  | "aria-label"
  | "children"
  | "fill"
  | "fillRule"
  | "focusable"
  | "height"
  | "name"
  | "role"
  | "stroke"
  | "strokeLinecap"
  | "strokeLinejoin"
  | "strokeMiterlimit"
  | "strokeWidth"
  | "style"
  | "viewBox"
  | "width";

/**
 * A glyph is a DOM element with a name, and its props say so.
 *
 * Everything an `<svg>` accepts passes through (`ref`, `data-*`, the pointer and focus
 * handlers), because with a closed prop list a Mantine `<Tooltip>` wrapped around a glyph
 * attaches to nothing and NEVER OPENS. Nothing throws, the glyph draws correctly, and the only
 * symptom is a hint the user never sees.
 *
 * The handler vocabulary gate is satisfied by construction rather than by exception: this
 * interface declares no `on<Name>` member of its own, so there is no second spelling of a
 * gesture to review, since the names are React's.
 */
export interface GlyphProps extends Omit<ComponentPropsWithRef<"svg">, DerivedAttributes> {
  /** A role from `UI_GLYPHS`: `zoom-in`, `layers`, `geolocate`. */
  readonly name: string;
  /**
   * Restated rather than inherited, and `style` below with it.
   *
   * Both arrive through the `<svg>` props this extends, so neither line changes the type. They
   * are written out because these two are the placement contract every published element owes a
   * host (`apiShape.test.tsx` holds every one of them to it), and a reader should not have to
   * resolve an `Omit` to find out whether a glyph can be positioned.
   */
  readonly className?: string | undefined;
  /**
   * An accessible name, for the rare glyph that IS the control rather than decoration.
   *
   * Absent by default, and the default is the common case: a glyph beside a label repeats it,
   * so announcing both makes a screen reader say everything twice. Passing one flips the
   * element from `aria-hidden` to `role="img"`: a glyph cannot be half-announced, and leaving
   * `aria-hidden` on an element that carries the only name renders it unreachable rather than
   * merely unlabelled.
   */
  readonly label?: string | undefined;
  readonly size?: number | undefined;
  /**
   * Inline style on the glyph. Typed `ElementStyle` rather than `CSSProperties`, so it admits the
   * `--mtya-*` custom properties every element is themed through, which the DOM typing does not.
   */
  readonly style?: ElementStyle | undefined;
  /**
   * The set to draw from, when it is not the control set.
   *
   * For a surface that binds a set of its own and draws every glyph from it: a studio's wrapper
   * over its interface set, a waypoint layer over a set of places. The glyph reads the set's
   * paint mode, stroke width and view box with its shapes, so one `name` drawn from two sets is
   * two different drawings.
   *
   * @default The provider's control set, as `useMountayaControlIcons()` answers it.
   */
  readonly icons?: IconProvider | undefined;
  /**
   * What to draw when the provider has no shape under this name.
   *
   * `null` by default, and the default is right for a control: a zoom button whose glyph is
   * missing should not grow a word where an icon belongs. It is wrong for anything drawing a
   * DATUM (a place's services, say), because a host that has not registered the `amenity-*`
   * family then gets an empty cell over data the itinerary genuinely carries, and nothing
   * anywhere says so. Those call sites pass the name as text.
   *
   * @default null
   */
  readonly fallback?: ReactNode;
}

/**
 * Glyph draws one icon from the provider's control set, or from the set `icons` names.
 *
 * Two things here are less obvious than they look.
 *
 * The **paint mode** is read from the set on every draw rather than assumed, through
 * `glyphPaint`. Nucleo glyphs are filled shapes with no fill of their own; Lucide glyphs are
 * open strokes with `fill="none"`. Painting one the other way renders nothing at all (a blank
 * button, with no error), so a component that hardcoded either would break the moment a set is
 * swapped, which is the whole point of the seam. A shape's own fill, stroke, cap, join and miter
 * limit replace the set's for that shape alone, as SVG reads an attribute on a shape over one on
 * the element around it.
 *
 * The markup is **parsed into real elements**, never injected. `parseGlyph` allowlists a short
 * list of shape tags and geometry attributes and drops everything else, so an application
 * that builds a provider from a source it does not fully control cannot turn an icon into
 * an execution.
 */
export const Glyph = ({
  name,
  label,
  size = 16,
  style,
  fallback = null,
  icons: set,
  ...rest
}: GlyphProps) => {
  // Read unconditionally, then overridden: `??` would short-circuit the hook call, and a
  // hook that runs on some renders and not others is the one shape React cannot recover from.
  const controlIcons = useMountayaControlIcons();
  const icons = set ?? controlIcons;

  // Parsing is string work on every render otherwise, and a control stack redraws on every
  // camera move. Keyed on the provider as well as the name: swapping icon sets has to
  // re-parse, and a stale memo would keep drawing the previous set's shapes.
  const shapes = useMemo(() => parseGlyph(icons.markup(name) ?? ""), [icons, name]);

  if (shapes.length === 0) {
    return fallback;
  }

  return (
    <svg
      {...rest}
      {...paintProps(glyphPaint(icons))}
      aria-hidden={label === undefined ? "true" : undefined}
      aria-label={label}
      focusable="false"
      height={size}
      role={label === undefined ? undefined : "img"}
      style={style}
      viewBox={`0 0 ${icons.viewBox} ${icons.viewBox}`}
      width={size}
    >
      {shapes.map((shape, index) =>
        // createElement rather than a switch over the tag names: the parser already decided which
        // tags are allowed, so re-enumerating them here would be a second allowlist to keep in step
        // with the first.
        createElement(shape.tag, {
          key: `${shape.tag}-${index}`,
          ...reactAttributes(shape.attributes),
        }),
      )}
    </svg>
  );
};
