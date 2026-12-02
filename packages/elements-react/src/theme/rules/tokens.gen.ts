// GENERATED FILE. DO NOT EDIT.
//
// The colours and the dash the elements are drawn with, from the tokens table of mountaya/schemas
// (sdk/elements/tokens.json), printed by scripts/generate/generate-elements-data.mjs.
// Regenerate with: npm run generate:elements

/**
 * Each colour token's CSS value under the light scheme, and under the dark scheme where it
 * states one. `tokens.ts` publishes the light values as `elementsTokens`, and the stylesheet
 * assigns the dark ones, which `elementTokens.test.ts` holds to these.
 */
export const tokenColors = {
  accent: {
    light: "#1c7ed6",
  },
  "control-bg": {
    dark: "#25262b",
    light: "#ffffff",
  },
  "control-bg-hover": {
    dark: "#373a40",
    light: "#f1f3f5",
  },
  "control-fg": {
    dark: "#c1c2c5",
    light: "#212529",
  },
  "control-fg-disabled": {
    dark: "#5c5f66",
    light: "#adb5bd",
  },
  dimmed: {
    light: "#868e96",
  },
  "focus-ring": {
    light: "#1c7ed6",
  },
  "panel-bg": {
    dark: "#25262b",
    light: "#ffffff",
  },
  "panel-border": {
    dark: "#373a40",
    light: "#dee2e6",
  },
  "panel-fg": {
    dark: "#c1c2c5",
    light: "#212529",
  },
  "profile-cursor": {
    dark: "#c1c2c5",
    light: "#212529",
  },
  "profile-grid-color": {
    dark: "#373a40",
    light: "#dee2e6",
  },
  "profile-lit-fill": {
    light: "rgb(233 80 30 / 12%)",
  },
  "profile-navigator-handle": {
    dark: "#c1c2c5",
    light: "#212529",
  },
  "profile-navigator-veil": {
    dark: "rgb(0 0 0 / 55%)",
    light: "rgb(255 255 255 / 62%)",
  },
  "profile-tooltip-bg": {
    dark: "#2c2e33",
    light: "#ffffff",
  },
  "profile-tooltip-fg": {
    dark: "#c1c2c5",
    light: "#212529",
  },
  "profile-waypoint-color": {
    light: "#868e96",
  },
  "profile-waypoint-line": {
    dark: "#5c5f66",
    light: "#adb5bd",
  },
  "table-border": {
    dark: "#373a40",
    light: "#dee2e6",
  },
  "table-row-hover": {
    dark: "#2c2e33",
    light: "#f1f3f5",
  },
  "table-spark-base": {
    dark: "#373a40",
    light: "#dee2e6",
  },
  "tooltip-bg": {
    dark: "#f1f3f5",
    light: "#212529",
  },
  "tooltip-fg": {
    dark: "#141517",
    light: "#ffffff",
  },
  "waypoint-card-mark-color": {
    light: "#3b82f6",
  },
  "waypoint-card-mark-fg": {
    light: "#ffffff",
  },
} as const;

/** The colour of each layer of each shadow token, as CSS values, in the order drawn. */
export const tokenShadowColors = {
  "control-shadow": {
    light: ["rgb(0 0 0 / 5%)", "rgb(0 0 0 / 10%)"],
  },
  "profile-tooltip-shadow": {
    light: ["rgb(0 0 0 / 12%)"],
  },
} as const;

/** Each dash token as the value of SVG's `stroke-dasharray`: lengths drawn and skipped. */
export const tokenDashes = {
  "profile-cursor-dash": {
    light: "3 3",
  },
} as const;
