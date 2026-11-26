import { tokenColors, tokenDashes, tokenShadowColors } from "./tokens.gen.js";

/** The colours of the control shadow's two layers, the nearer first. */
const [controlShadowNear, controlShadowFar] = tokenShadowColors["control-shadow"].light;

/**
 * elementsTokens is every `--mtya-*` custom property this package's elements are drawn with,
 * paired with the value each one falls back to.
 *
 * It is the token CONTRACT: the published answer to "what may I restyle" for an elements-only
 * consumer, who would otherwise have to read the whole stylesheet. Each package owns the names
 * it declares, so a consumer of `@mountaya/elements-react` reads this list and not the studio's
 * `studioTokens` from `@mountaya/studio-react`.
 *
 * **They are the seam, not a duplicate of one.** There is no theme object here and no design
 * system; an element is a `<button>` on a canvas and a `<svg>` in a card, and a custom property
 * is the whole of how a consumer restyles one.
 *
 * The values are the LIGHT scheme. The dark scheme is a small override the sheet applies under
 * `[data-mtya-color-scheme="dark"]` rather than a second map here, because the tokens that differ
 * are a handful and a second full copy is two lists to keep in step.
 *
 * The colours, the colour each shadow and the waypoint line carry, and the cursor's dash are the
 * contract's, printed from its tokens table (`tokens.gen.ts`), so every Mountaya SDK draws the
 * elements in the same colours. The sizes, the font, the radii and the shadows' offsets are this
 * package's own, written here, as each platform writes its own.
 *
 * `elementTokens.test.ts` holds this against the stylesheet in both directions: every token an
 * element root declares is here, and every name here is declared by one of them.
 */
export const elementsTokens = {
  "--mtya-accent": tokenColors.accent.light,
  "--mtya-control-bg": tokenColors["control-bg"].light,
  "--mtya-control-bg-hover": tokenColors["control-bg-hover"].light,
  "--mtya-control-fg": tokenColors["control-fg"].light,
  "--mtya-control-fg-disabled": tokenColors["control-fg-disabled"].light,
  "--mtya-control-gap": "4px",
  "--mtya-control-radius": "8px",
  "--mtya-control-shadow": `0 1px 3px ${controlShadowNear}, 0 1px 2px ${controlShadowFar}`,
  "--mtya-control-size": "36px",
  "--mtya-dimmed": tokenColors.dimmed.light,
  "--mtya-edge-inset": "16px",
  "--mtya-focus-ring": tokenColors["focus-ring"].light,
  "--mtya-font": 'system-ui, -apple-system, "Segoe UI", roboto, sans-serif',
  "--mtya-panel-bg": tokenColors["panel-bg"].light,
  "--mtya-panel-border": tokenColors["panel-border"].light,
  "--mtya-panel-fg": tokenColors["panel-fg"].light,
  "--mtya-panel-radius": "12px",
  "--mtya-panel-width": "340px",
  "--mtya-profile-axis-font-size": "11px",
  "--mtya-profile-axis-size": "68px",
  "--mtya-profile-band-size": "8px",
  "--mtya-profile-chart-size": "120px",
  "--mtya-profile-cursor": tokenColors["profile-cursor"].light,
  "--mtya-profile-cursor-dash": tokenDashes["profile-cursor-dash"].light,
  "--mtya-profile-grid-color": tokenColors["profile-grid-color"].light,
  "--mtya-profile-lit-fill": tokenColors["profile-lit-fill"].light,
  "--mtya-profile-navigator-handle": tokenColors["profile-navigator-handle"].light,
  "--mtya-profile-navigator-size": "36px",
  "--mtya-profile-navigator-veil": tokenColors["profile-navigator-veil"].light,
  "--mtya-profile-padding": "12px 16px",
  "--mtya-profile-section-gap": "4px",
  "--mtya-profile-tooltip-bg": tokenColors["profile-tooltip-bg"].light,
  "--mtya-profile-tooltip-fg": tokenColors["profile-tooltip-fg"].light,
  "--mtya-profile-tooltip-shadow": `0 2px 8px ${tokenShadowColors["profile-tooltip-shadow"].light[0]}`,
  "--mtya-profile-waypoint-color": tokenColors["profile-waypoint-color"].light,
  "--mtya-profile-waypoint-line": `1px dashed ${tokenColors["profile-waypoint-line"].light}`,
  "--mtya-profile-waypoint-open-size": "24px",
  "--mtya-profile-waypoint-size": "8px",
  "--mtya-profile-xaxis-size": "34px",
  "--mtya-table-border": tokenColors["table-border"].light,
  "--mtya-table-card-gap": "8px",
  "--mtya-table-cell-padding": "8px 12px",
  "--mtya-table-font-size": "13px",
  "--mtya-table-header-font-size": "11px",
  "--mtya-table-padding": "12px 16px",
  "--mtya-table-row-hover": tokenColors["table-row-hover"].light,
  "--mtya-table-spark-base": tokenColors["table-spark-base"].light,
  "--mtya-table-spark-inline-size": "140px",
  "--mtya-table-spark-size": "28px",
  "--mtya-tooltip-bg": tokenColors["tooltip-bg"].light,
  "--mtya-tooltip-fg": tokenColors["tooltip-fg"].light,
  "--mtya-waypoint-card-gap": "16px",
  "--mtya-waypoint-card-mark-color": tokenColors["waypoint-card-mark-color"].light,
  "--mtya-waypoint-card-mark-fg": tokenColors["waypoint-card-mark-fg"].light,
  "--mtya-waypoint-card-mark-size": "36px",
} as const;

/** Every `--mtya-*` name an element reads. */
export type ElementTokenName = keyof typeof elementsTokens;

/**
 * ElementTokens is a consumer's overrides: any subset of the names above.
 *
 * `Partial` rather than a full record, because the point is to restate ONE. A theme that had to
 * name every token to change an accent would be a theme nobody writes twice.
 */
export type ElementTokens = Partial<Record<ElementTokenName, string>>;
