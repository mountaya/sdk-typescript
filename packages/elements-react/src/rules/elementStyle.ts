import type { CSSProperties } from "react";

/** The theming seam's own half: the `--mtya-*` custom properties, and nothing else. */
type MountayaCustomProperties = {
  readonly [property: `--mtya-${string}`]: string | undefined;
};

/**
 * The `style` every element in this package accepts: React's own, widened to admit the
 * `--mtya-*` custom properties that ARE the theming seam.
 *
 * React types `style` as `CSSProperties`, whose properties are named, so the documented way
 * to theme one element instance, `style={{ "--mtya-accent": "#e9501e" }}`, does not
 * type-check. The workaround is a cast at every call site, which is a poor trade for a
 * package whose stated theming story is "set a handful of variables": the seam is only as
 * usable as the type in front of it.
 *
 * **The union is load-bearing and the obvious intersection is wrong.** Writing this as
 * `CSSProperties & MountayaCustomProperties` reads better and NARROWS the prop instead of
 * widening it: a target carrying an index signature demands one from the source too, and
 * only a fresh object literal gets an implicit one. So the intersection accepts
 * `style={{ "--mtya-accent": … }}` while REJECTING `style={someCssPropertiesVariable}`,
 * the hoisted-constant spelling controls in this package use, and the shape any consumer
 * holding a style in a variable has. The union keeps both: a plain `CSSProperties` matches
 * the first member, a literal naming a `--mtya-` property matches the second, and a literal
 * naming neither matches nothing and still fails.
 *
 * Widened rather than replaced, so an ordinary declaration keeps its ordinary checking:
 * `backgroundColor: 12` is still an error, and only keys beginning `--mtya-` are newly
 * allowed. A consumer setting some OTHER custom property still needs a cast, which is
 * correct: this package has no opinion about those and no reason to type them.
 *
 * Values are strings because that is what a custom property is. CSS does not resolve
 * `--mtya-control-size: 32` into a length, so admitting `number` here would type-check a
 * declaration that silently does nothing.
 *
 * `elementStyle.test.ts` holds every one of those claims, in both directions.
 */
export type ElementStyle = CSSProperties | (CSSProperties & MountayaCustomProperties);

/**
 * elementStyle states an inline style that sets `--mtya-*` custom properties, with no cast.
 *
 * React types the `style` of a DOM element as `CSSProperties`, which names no custom property,
 * so a literal that sets one is refused there as an excess member. Written through this
 * function the literal is checked as an {@link ElementStyle}: a `--mtya-*` key is admitted, any
 * other unknown key is still an error, and the result is a style every element takes.
 *
 * @param style The style, as a literal that may set `--mtya-*` properties.
 * @returns `style` itself.
 */
export const elementStyle = (style: ElementStyle): ElementStyle => style;
