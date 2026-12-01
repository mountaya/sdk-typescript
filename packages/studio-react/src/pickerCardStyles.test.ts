import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "vite-plus/test";

// The picker card drives the terrain, overlay and unit-preference grids. Its checked-state
// contract is pinned by reading the stylesheet text rather than computed styles: a DOM
// environment applies no author stylesheet, so the rules that matter here (a selection ring
// that costs no layout) are only visible in the source.
//
// Read as text, in the package that ships the sheet, because a consumer cannot see any of it:
// the ring is a pseudo-element, and a card that reflows on selection looks like a list that
// jumps rather than like a broken rule.
const css = readFileSync(resolve(import.meta.dirname, "styles.css"), "utf8");

/**
 * block extracts the declarations of the first rule whose selector matches, so an assertion
 * reads one rule rather than the whole sheet, where a property set on some other card state
 * would satisfy it.
 */
const block = (selector: string): string => {
  const start = css.indexOf(`${selector} {`);

  expect(start, `${selector} is not in the stylesheet`).toBeGreaterThan(-1);

  const open = css.indexOf("{", start);

  return css.slice(open + 1, css.indexOf("}", open));
};

test("the base card border is 1px so the checked state has no extra width to add", () => {
  expect(css).toContain("border: 1px solid var(--mantine-color-default-border);");
});

test("the selection-ring overlay carries the inset primary ring", () => {
  // A 1px inset box-shadow on the always-present overlay, so it paints above the bled
  // thumbnail and never shifts the card's layout.
  expect(block(".mtya-picker-card::after")).toContain(
    "box-shadow: inset 0 0 0 1px var(--mantine-primary-color-filled);",
  );
});

test("the checked card never widens its border, so selecting a card cannot shift row height", () => {
  // A `border-width: 2px` would add a pixel and reflow the row. The ring rides the inset
  // overlay instead, so the checked rule sets no width: it only turns the border primary.
  expect(block(".mtya-picker-card:where([data-checked])")).not.toContain("border-width");
});

test("the selection ring fades in via the overlay's opacity transition", () => {
  // A pseudo-element cannot transition in and out of existence, so the ring is always present
  // at opacity 0 and fades in when the card is checked.
  expect(block(".mtya-picker-card::after")).toContain("opacity: 0;");
  expect(block(".mtya-picker-card::after")).toContain("transition: opacity 120ms ease;");
  expect(css).toContain(".mtya-picker-card:where([data-checked])::after {");
});

test("a locked card stays hit-testable, so its name can still marquee on hover", () => {
  // The marquee's only trigger is `[data-marquee-host]:hover`, and the host IS the card root:
  // `pointer-events: none` would take it out of hit testing and freeze every over-long title
  // at its ellipsis. A reader looking at a locked card is exactly the one who needs to see the
  // whole name. The disabled control is what blocks the click.
  const locked = block('.mtya-picker-card[data-locked="true"]');

  expect(locked).not.toContain("pointer-events");
  expect(locked).toContain("cursor: not-allowed;");
  expect(locked).toContain("filter: grayscale(1);");
});

test("a locked card holds its neutral border under the pointer", () => {
  // Hit-testable means the shared hover lift reaches a locked card too, and a lifted border on
  // a card that cannot be picked reads as an invitation. The lock overrides it back.
  expect(css).toContain('.mtya-picker-card[data-locked="true"]:where(:hover) {');
});
