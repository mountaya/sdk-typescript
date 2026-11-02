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
 * `elementTokens.test.ts` holds this against the stylesheet in both directions: every token an
 * element root declares is here, and every name here is declared by one of them.
 */
export const elementsTokens = {
  "--mtya-accent": "#1c7ed6",
  "--mtya-control-bg": "#ffffff",
  "--mtya-control-bg-hover": "#f1f3f5",
  "--mtya-control-fg": "#212529",
  "--mtya-control-fg-disabled": "#adb5bd",
  "--mtya-control-gap": "4px",
  "--mtya-control-radius": "8px",
  "--mtya-control-shadow": "0 1px 3px rgb(0 0 0 / 5%), 0 1px 2px rgb(0 0 0 / 10%)",
  "--mtya-control-size": "36px",
  "--mtya-dimmed": "#868e96",
  "--mtya-edge-inset": "16px",
  "--mtya-font": 'system-ui, -apple-system, "Segoe UI", roboto, sans-serif',
  "--mtya-panel-bg": "#ffffff",
  "--mtya-panel-border": "#dee2e6",
  "--mtya-panel-fg": "#212529",
  "--mtya-panel-radius": "12px",
  "--mtya-panel-width": "280px",
  "--mtya-profile-axis-font-size": "11px",
  "--mtya-profile-axis-size": "68px",
  "--mtya-profile-band-size": "8px",
  "--mtya-profile-chart-size": "120px",
  "--mtya-profile-cursor": "#212529",
  "--mtya-profile-cursor-dash": "3 3",
  "--mtya-profile-grid-color": "#dee2e6",
  "--mtya-profile-lit-fill": "rgb(233 80 30 / 12%)",
  "--mtya-profile-navigator-handle": "#212529",
  "--mtya-profile-navigator-size": "36px",
  "--mtya-profile-navigator-veil": "rgb(255 255 255 / 62%)",
  "--mtya-profile-padding": "12px 16px",
  "--mtya-profile-section-gap": "4px",
  "--mtya-profile-tooltip-bg": "#ffffff",
  "--mtya-profile-tooltip-fg": "#212529",
  "--mtya-profile-tooltip-shadow": "0 2px 8px rgb(0 0 0 / 12%)",
  "--mtya-profile-waypoint-color": "#868e96",
  "--mtya-profile-waypoint-line": "1px dashed #adb5bd",
  "--mtya-profile-waypoint-open-size": "24px",
  "--mtya-profile-waypoint-size": "8px",
  "--mtya-profile-xaxis-size": "34px",
  "--mtya-table-border": "#dee2e6",
  "--mtya-table-card-gap": "8px",
  "--mtya-table-cell-padding": "8px 12px",
  "--mtya-table-font-size": "13px",
  "--mtya-table-header-font-size": "11px",
  "--mtya-table-padding": "12px 16px",
  "--mtya-table-row-hover": "#f1f3f5",
  "--mtya-table-spark-base": "#dee2e6",
  "--mtya-table-spark-inline-size": "140px",
  "--mtya-table-spark-size": "28px",
  "--mtya-tooltip-bg": "#212529",
  "--mtya-tooltip-fg": "#ffffff",
  "--mtya-waypoint-card-gap": "16px",
  "--mtya-waypoint-card-mark-color": "#3b82f6",
  "--mtya-waypoint-card-mark-fg": "#fff",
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
