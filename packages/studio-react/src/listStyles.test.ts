import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "vite-plus/test";

// The editor list's stylesheet carries affordances that live entirely in CSS (the
// gutter's accelerator reveal, the group chip's edit glyph, the empty row's opt-out of
// the row treatment), so none of them costs a React state nor a re-render on pointer
// move down a long chain. happy-dom does not apply CSS-module rules to computed
// styles, so the contract is pinned by reading the stylesheet text directly.
const css = readFileSync(resolve(import.meta.dirname, "styles.css"), "utf8");

/**
 * ruleBlock extracts the declarations of the first rule whose selector list starts at
 * `selector`, so an assertion pins one rule's body rather than matching a declaration
 * anywhere in the sheet. It searches from `from`, which is what lets a rule nested in
 * a media query be reached past its unnested namesake.
 */
const ruleBlock = (selector: string, from = 0): string => {
  const start = css.indexOf(selector, from);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);

  return css.slice(open + 1, close);
};

/** REDUCED_MOTION is the guard every animated declaration in this sheet sits behind. */
const REDUCED_MOTION = "@media (prefers-reduced-motion: no-preference) {";

test("the group chip takes back the pointer cursor the seam drops", () => {
  // `.mtya-editor-list > .mtya-segment-seam` sets `cursor: default`, which would otherwise leave the one real
  // click target in the gutter looking like static copy.
  expect(ruleBlock(".mtya-group-chip {")).toContain("cursor: pointer;");
});

test("an inert group chip drops the pointer cursor rather than promising a click", () => {
  // Keyed on aria-disabled, not on :disabled. The chip stays a REAL, focusable button
  // while the co-pilot drives: it is the one control the whole run shares, and a
  // native disabled button would drop it from the tab order and swallow the hover its
  // tooltip needs to say why it is inert.
  expect(ruleBlock('.mtya-group-chip[aria-disabled="true"] {')).toContain("cursor: default;");
  expect(css).not.toContain(".mtya-group-chip:disabled");
});

test("the chip's edit glyph is always present and revealed on hover AND on focus", () => {
  // The chip is a real button in the tab order, so a keyboard user must reach the same
  // affordance a pointer does. The glyph rides an opacity fade rather than mounting and
  // unmounting, so the chip's width never shifts under the pointer.
  expect(ruleBlock(".mtya-group-chip-glyph {")).toContain("opacity: 0;");

  const reveal =
    ".mtya-group-chip:hover .mtya-group-chip-glyph,\n.mtya-group-chip:focus-visible .mtya-group-chip-glyph";
  expect(css).toContain(reveal);
  expect(ruleBlock(reveal)).toContain("opacity: 1;");
});

test("the chip's fade sits inside the reduced-motion guard, and the reveal itself does not", () => {
  // Turning motion off must drop the animation, never the affordance, so only the
  // transition is gated.
  const guard = css.indexOf(REDUCED_MOTION, css.indexOf(".mtya-group-chip-glyph {"));
  expect(ruleBlock(".mtya-group-chip-glyph {", guard)).toContain("transition: opacity 100ms ease;");
});

test("an open engine picker holds the gutter's reveal, which hover alone cannot", () => {
  // The dropdown is portalled out of the seam, so the pointer moving into it leaves
  // every hover selector the reveal is built on and the pill would fade out from under
  // its own menu.
  expect(css).toContain(
    ".mtya-editor-list > .mtya-segment-seam[data-menu-open] .mtya-segment-seam-controls",
  );
});

test("the empty row keeps its inline padding and drops the block half", () => {
  // The explainer inside is the shared empty state at its inline size, which pads
  // itself vertically by xs; the row's own xs padding stacked on top of it stood an
  // empty list half a row taller than the rows that replace it. Only the block half is
  // given back, so the explainer still starts on the same inline edge as every row.
  const block = ruleBlock(".mtya-editor-list > .mtya-editor-list-empty {");
  expect(block).toContain("padding-block: 0;");
  expect(block).not.toContain("padding-inline");
});

test("reaching for merge highlights the rows on BOTH sides of the gutter", () => {
  // The verb names its operands before the click, and it does so without a React hover
  // state: the row above is reached by what FOLLOWS it (the only direction CSS has),
  // the row below by the plain adjacent-sibling combinator. Both take the same
  // background a row takes on its own hover, so the pair reads as one selection.
  const preview =
    ".mtya-editor-list > *:has(+ .mtya-segment-seam [data-merge]:hover),\n.mtya-editor-list > .mtya-segment-seam:has([data-merge]:hover) + *";
  expect(css).toContain(preview);
  expect(ruleBlock(preview)).toContain("background-color: var(--mantine-color-gray-1);");
});
