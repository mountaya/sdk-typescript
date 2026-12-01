import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { defaultMapPaint, resolveMapPaint } from "@mountaya/elements";
import { elementsTokens } from "@mountaya/elements-react";

import { type StudioTokenName, studioTokens } from "./tokens.js";
import { studioTokenStyle } from "./tokenStyle.js";

/**
 * The token list and the stylesheets that declare and read it, held against each other.
 *
 * A `--mtya-*` token is a contract with two halves in two languages: a name a consumer sets in
 * TypeScript, and a `var()` a stylesheet reads. Nothing else checks that pairing: a token
 * renamed in the sheet still compiles, a token added to the sheet is simply absent from the
 * published list, and a consumer who sets it gets a declaration that lands, inherits and paints
 * nothing. Both failures are silent in review and invisible in a browser.
 *
 * So this reads the text of THIS package's sheet, and nothing else. Reading the
 * elements' one too, by relative path across the workspace, is a package reading another
 * package's source rather than its contract, which works only because the two share a
 * repository and becomes a broken path the day either moves. `@mountaya/elements-react` publishes
 * `elementsTokens` and holds it against its own root blocks in `elementTokens.test.ts`;
 * `studioTokens` spreads it, so the elements' half is checked where it is declared and this file
 * checks the studio's.
 */
const sheet = (path: string): string => readFileSync(join(import.meta.dirname, path), "utf8");

const STUDIO_SHEET = sheet("../../styles.css");

/** Every `--mtya-*` name a sheet DECLARES, on the left of a colon. */
const declared = (css: string): Set<string> =>
  new Set([...css.matchAll(/^\s*(--mtya-[a-z0-9-]+)\s*:/gm)].flatMap(([, name]) => name ?? []));

/** Every `--mtya-*` name a sheet READS, inside a `var()`. */
const read = (css: string): Set<string> =>
  new Set([...css.matchAll(/var\(\s*(--mtya-[a-z0-9-]+)/g)].flatMap(([, name]) => name ?? []));

/**
 * The tokens a COMPONENT publishes inline, per instance, rather than a consumer theming.
 *
 * Each is a value a component hands to CSS on one element. Most are a measurement the studio
 * takes at runtime (a panel's own top inset, the font metrics of the row a rename field
 * replaces, the offset of a finger dragging the profile sheet). The rest are a constant the
 * component states once in TypeScript for a container query in the sheet to apply (the widths
 * of a wizard's rail and of its open section, the gap between a waypoint tab's cards). Either
 * way there is nothing for a consumer to set and no default that could be right. They are read
 * by the sheet and declared by a `style` prop, which is why they are neither in the list nor in
 * the root block.
 */
const publishedInline = new Set([
  "--mtya-panel-top",
  "--mtya-pe-card-gap",
  "--mtya-rename-fw",
  "--mtya-rename-fz",
  "--mtya-rename-lh",
  "--mtya-section-rail-width",
  "--mtya-sheet-drag",
  "--mtya-size",
  "--mtya-wizard-panel-width",
  "--mtya-x",
  "--mtya-y",
]);

test("the studio root declares exactly the published token list", () => {
  // Exactly, in both directions. A token in the list but not the sheet is a name a consumer can
  // set that reaches nothing; a token in the sheet but not the list is a decision this package
  // made and did not publish, so the only way to find it is to read the CSS.
  const root = /\.mtya-studio \{([\s\S]*?)\n\}/.exec(STUDIO_SHEET)?.[1];

  expect(root, "no .mtya-studio block found: this test is reading the wrong file").toBeDefined();

  const inRoot = declared(root ?? "");

  expect([...inRoot].sort()).toEqual(Object.keys(studioTokens).sort());
});

test("every token this sheet reads is one a consumer can set", () => {
  // The half that catches a rename. A `var(--mtya-panel-radius)` whose declaration was renamed
  // to `--mtya-panel-radii` still parses, still falls back, and still paints: at the fallback,
  // forever, for everyone.
  const reads = read(STUDIO_SHEET);
  const settable = new Set<string>(Object.keys(studioTokens));

  const unsettable = [...reads].filter((name) => !settable.has(name) && !publishedInline.has(name));

  expect(unsettable, "read by a sheet, but not in studioTokens").toEqual([]);
});

test("every element token is one the studio publishes, because it spreads them", () => {
  // The studio mounts those elements, so a consumer restyling a studio restyles them too, and
  // the list they read has to be ONE list. It is a spread rather than a second copy, so this
  // asserts the spread rather than an agreement between two hand-kept maps: a `studioTokens`
  // that stopped including `elementsTokens` would leave a consumer unable to name half of what
  // their studio draws, and nothing else here would notice.
  const missing = Object.keys(elementsTokens).filter((name) => !(name in studioTokens));

  expect(missing, "published by @mountaya/elements-react, absent from studioTokens").toEqual([]);

  // And the values came from there rather than being restated beside them.
  for (const [name, value] of Object.entries(elementsTokens)) {
    expect(studioTokens[name as StudioTokenName], `${name} disagrees with the elements'`).toBe(
      value,
    );
  }
});

test("the dark scheme overrides only tokens that exist", () => {
  // A dark override for a token nobody declares is a rule that paints nothing, and it reads in a
  // diff exactly like one that works.
  const dark = /\[data-mtya-color-scheme="dark"\] \.mtya-studio \{([\s\S]*?)\n\}/.exec(
    STUDIO_SHEET,
  )?.[1];

  expect(dark, "no dark .mtya-studio block found").toBeDefined();

  for (const name of declared(dark ?? "")) {
    expect(
      studioTokens,
      `${name} is overridden in the dark scheme but never declared`,
    ).toHaveProperty(name);
  }
});

test("studioTokenStyle answers an empty object rather than undefined", () => {
  // It lands in a `style` prop, and a `style={undefined}` on one branch and an object on the
  // other is a re-render every time a host's `tokens` goes from absent to present.
  expect(studioTokenStyle(undefined)).toEqual({});

  const tokens: Partial<Record<StudioTokenName, string>> = { "--mtya-accent": "#e9501e" };

  expect(studioTokenStyle(tokens)).toEqual({ "--mtya-accent": "#e9501e" });
});

test("a paint override reaches the canvas, which no token can", () => {
  // The paint seam's half of the two-way check this file keeps, and it is here rather than beside
  // `resolveMapPaint` because the pairing it holds spans the two mechanisms: a `--mtya-*` token
  // themes the chrome AROUND the canvas and a `MapPaint` value themes what is drawn INSIDE it.
  // MapLibre evaluates paint expressions in its own renderer against no DOM element, so
  // `var(--mtya-accent)` reaches it as an unreadable string, which means the two seams can never
  // be collapsed, and a consumer who reaches for the wrong one gets a layer drawn in MapLibre's
  // fallback with nothing failing anywhere.
  const themed = resolveMapPaint({ itinerary: { casingColor: "#f8f9fa" } });

  expect(themed.itinerary.casingColor).toBe("#f8f9fa");

  // And the same negative promise the token list makes: naming one thing changes one thing.
  expect(themed.itinerary.casingOpacity).toBe(defaultMapPaint.itinerary.casingOpacity);
  expect(themed.itinerary.lineWidthStops).toEqual(defaultMapPaint.itinerary.lineWidthStops);
  expect(themed.layerRanks).toEqual(defaultMapPaint.layerRanks);
});

test("no paint value is spelled as a custom property, because one could never resolve", () => {
  // The rule the comment above states, asserted. A `var(--mtya-…)` in this table would read as the
  // family's own theming idiom, pass review, and paint MapLibre's fallback on every surface, and
  // the only place that is catchable is here, because it compiles and renders.
  const values = JSON.stringify(defaultMapPaint);

  expect(values).not.toContain("var(");
  expect(values).not.toContain("--mtya-");
});
