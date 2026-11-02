import { elementsTokens } from "@mountaya/elements-react";

/**
 * studioTokens is every `--mtya-*` custom property the studio and the elements beneath it read,
 * with the value each one falls back to.
 *
 * The elements' half is SPREAD rather than restated. `elementsTokens` in
 * `@mountaya/elements-react` is the declaration of the names the element roots assign; this file
 * adds the studio's own on top, and the result is the complete list a consumer of an assembled
 * studio overrides against. `theme/rules/tokens.test.ts` holds this list against the studio's
 * sheet in both directions: every token declared here is assigned, and every token read is
 * declared.
 *
 * **They are a second seam beside the Mantine theme, not a duplicate of it.** A theme is how a
 * consumer states a brand to Mantine's own components; these are how the studio's hand-written
 * surfaces and every element it mounts are drawn, and those surfaces render no Mantine component
 * at all: a map control is a `<button>` on a canvas, and a theme has nothing to say about it.
 *
 * The values are the studio's LIGHT scheme. The dark scheme is a small override the sheet
 * applies under `[data-mtya-color-scheme="dark"]` rather than a second map here, because the
 * tokens that differ are a handful and a second full copy is two lists to keep in step.
 */
export const studioTokens = {
  ...elementsTokens,
  "--mtya-activity-badge-bg": "rgba(0, 0, 0, 0.04)",
  "--mtya-activity-badge-size": "1.75rem",
  "--mtya-activity-glyph-color": "rgb(100, 116, 139)",
  "--mtya-activity-glyph-size": "1rem",
  // The face the studio's brand wordmark is set in. `inherit` rather than a stack, because a
  // published package cannot assume a host loaded any particular face: Mountaya's own wordmark
  // is Mont, and a default naming it would render as the fallback everywhere else. A host that
  // has the face sets this; everyone else gets the type their studio is already set in.
  "--mtya-brand-font": "inherit",
  "--mtya-focus-ring-color": "#339af0",
  "--mtya-focus-ring-offset": "2px",
  "--mtya-focus-ring-width": "2px",
  "--mtya-layer-thumb-height": "52px",
  "--mtya-layer-thumb-height-sm": "40px",
  // The mark a place wears: the glyph disc the tile server paints, drawn in the studio wherever
  // one place is named. Both are set per INSTANCE by the component that draws one, which is what
  // makes them worth publishing rather than hiding: a consumer setting either on any ancestor
  // moves every mark the studio draws at once, and the per-instance value still wins.
  "--mtya-place-mark-color": "#3b82f6",
  "--mtya-place-mark-size": "28px",
  "--mtya-search-input-color": "#404040",
  "--mtya-search-input-color-dark": "var(--mantine-color-dark-0)",
  "--mtya-search-input-held-bg": "var(--mantine-color-gray-1)",
  "--mtya-search-input-held-bg-dark": "var(--mantine-color-dark-5)",
  "--mtya-search-row-hover-bg": "var(--mantine-color-gray-1)",
  "--mtya-search-row-selected-bg": "var(--mantine-color-blue-light)",
  "--mtya-segment-swatch-radius": "50%",
} as const;

/**
 * One token name, derived from {@link studioTokens} so the two cannot drift, which means it
 * covers the elements' names too, because the map spreads them.
 *
 * A closed union rather than `string`, which is what makes a typo a compile error: a `tokens`
 * prop carrying `--mtya-panel-raduis` is otherwise a declaration that lands, inherits, and
 * paints nothing, with no failure anywhere.
 */
export type StudioTokenName = keyof typeof studioTokens;

/**
 * StudioTokens is a consumer's overrides, at whatever subset they care to state.
 *
 * Values stay STRINGS even where the default is a length: they land in a `style` object as CSS
 * custom properties, and a number there is written with no unit (`--mtya-control-size: 36`
 * paints nothing and reports nothing).
 */
export type StudioTokens = Partial<Record<StudioTokenName, string>>;
