// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, expect, test } from "vite-plus/test";

import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import {
  ACTIVITY_BADGE_BACKGROUND,
  ACTIVITY_GLYPH_COLOR,
  activityBadgeOf,
} from "./activityBadge.js";

/** The studio's sheet, whose root states the tokens the badge paints from in each scheme. */
const SHEET = readFileSync(resolve(import.meta.dirname, "../../styles.css"), "utf8");

/** The light pair, as the rule answers it where it reads no token. */
const light = { background: ACTIVITY_BADGE_BACKGROUND, color: ACTIVITY_GLYPH_COLOR };

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

/**
 * studioRoot loads the sheet and plants a studio root in `scheme` that is also its editor root,
 * and answers it: the element the sheet states the tokens on.
 */
const studioRoot = (scheme: "dark" | "light"): HTMLElement => {
  const sheet = document.createElement("style");
  sheet.textContent = SHEET;
  document.head.append(sheet);
  const root = document.createElement("div");
  root.className = "mtya-studio";
  root.setAttribute("data-mtya-color-scheme", scheme);
  root.setAttribute(EDITOR_ROOT_ATTRIBUTE, "");
  document.body.append(root);

  return root;
};

test("the light pair is the sheet's light tokens", () => {
  // The follow-marker paints values, not tokens; the two agree, or one activity reads as two
  // marks.
  expect(activityBadgeOf({ current: studioRoot("light") })).toEqual(light);
});

test("under the dark scheme the badge is the pair the sheet's dark rule states", () => {
  const dark = activityBadgeOf({ current: studioRoot("dark") });

  expect(dark).not.toEqual(light);
  expect(SHEET).toContain(`--mtya-activity-badge-bg: ${dark.background};`);
  expect(SHEET).toContain(`--mtya-activity-glyph-color: ${dark.color};`);
});

test("a token the host restates on the root is the one the badge wears", () => {
  const root = studioRoot("light");
  root.style.setProperty("--mtya-activity-badge-bg", "#fff4e6");

  expect(activityBadgeOf({ current: root })).toEqual({ ...light, background: "#fff4e6" });
});

test("where no studio root stands the badge is the light pair", () => {
  expect(activityBadgeOf(null)).toBe(activityBadgeOf({ current: null }));
  expect(activityBadgeOf(null)).toEqual(light);
});

test("with no ref the studio's root is found in the document", () => {
  studioRoot("dark");

  expect(activityBadgeOf(null)).not.toEqual(light);
});

test("one pair answers one object, so a pin built from it keeps its identity", () => {
  const root = studioRoot("dark");

  expect(activityBadgeOf({ current: root })).toBe(activityBadgeOf({ current: root }));
});
