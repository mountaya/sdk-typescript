import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vite-plus/test";

/**
 * The elements README's account of a drawn segment's geometry, held to the contract it restates.
 *
 * A drawn linestring segment is a GeometryCollection of its line and the vertices drawn only where
 * resampling added positions AND the vertices drawn number fewer than the line's sample budget. A
 * dense recorded track is a bare `LineString` even where resampling filled a gap in it. A README
 * that calls every resampled line a collection has a reader take a bare `LineString` for a line
 * that was never resampled, and look for drawn vertices the answer does not carry.
 *
 * The budget is the contract's (`ItinerarySegment.geojson` in the schemas checkout), so the
 * README's numbers are read against the contract's own sentence rather than against a copy kept
 * here. It sits at the root beside `contract-checkout.test.mjs` for the reason that file gives: a
 * package suite reading the sibling checkout would replay a cached pass after the contract
 * changed.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const README = join(ROOT, "packages", "elements", "README.md");
const CONTRACT = join(
  ROOT,
  "..",
  "schemas",
  "openapi",
  "api",
  "components",
  "schemas",
  "itinerary",
  "ItinerarySegment.yaml",
);

const HEADING = "## Reading the platform's geometry";

/** The README's statement of the budget: metres per position, floor and ceiling. */
const README_BUDGET =
  /the vertices drawn number fewer than the line's sample budget \(one position per ([\d,]+) m of its distance, plus two, between ([\d,]+) and ([\d,]+)\)/;

/** The contract's statement of the same budget. */
const CONTRACT_BUDGET =
  /one position per ([\d,]+) m of its `distance`, plus two, never fewer than ([\d,]+) and never more than ([\d,]+)/;

/**
 * One `## ` section of a Markdown document, from its heading to the next `## ` heading, with its
 * whitespace folded so a sentence wrapped across lines reads as one. An absent heading answers "".
 */
const section = (markdown, heading) => {
  const from = markdown.indexOf(heading);
  if (from === -1) {
    return "";
  }

  const to = markdown.indexOf("\n## ", from + heading.length);

  return markdown.slice(from, to === -1 ? undefined : to).replace(/\s+/g, " ");
};

/**
 * The budget a sentence states, as numbers in the order the pattern captures them, or null where
 * the text holds no such sentence. A thousands separator is read as one, so "4,000" is 4000.
 */
const budgetIn = (text, pattern) => {
  const match = pattern.exec(text);

  return match === null ? null : match.slice(1).map((figure) => Number(figure.replaceAll(",", "")));
};

const geometrySection = () => section(readFileSync(README, "utf8"), HEADING);

describe("the readers this file pins the README with", () => {
  test("a section ends at the next second-level heading and keeps its subheadings", () => {
    const markdown = [
      "# Title",
      HEADING,
      "Inside.",
      "### A subheading",
      "Still inside.",
      "## Next",
      "Outside.",
    ].join("\n");

    expect(section(markdown, HEADING)).toBe(`${HEADING} Inside. ### A subheading Still inside.`);
  });

  test("a heading the document does not hold answers an empty section", () => {
    expect(section("# Title\n## Another\nText.", HEADING)).toBe("");
  });

  test("a budget is read with its thousands separators, and an absent one is null", () => {
    expect(
      budgetIn(
        "the vertices drawn number fewer than the line's sample budget (one position per 50 m of its distance, plus two, between 400 and 4,000)",
        README_BUDGET,
      ),
    ).toEqual([50, 400, 4000]);
    expect(budgetIn("a line resampled to one position per 50 m", README_BUDGET)).toBeNull();
  });
});

test("the elements README states when a drawn line is a collection", () => {
  const prose = geometrySection();

  expect(prose, `packages/elements/README.md has no "${HEADING}" section`).not.toBe("");
  expect(
    budgetIn(prose, README_BUDGET),
    "the section does not state the sample budget a drawn line is a collection under",
  ).not.toBeNull();
  expect(prose).toContain(
    "a dense recorded track is a bare `LineString` even when resampling filled a gap in it",
  );
  // The sentence that made every resampled line a collection, which ended at "added positions".
  expect(prose).not.toMatch(/drawn when resampling added positions\. /);
});

test("the budget the elements README states is the contract's", () => {
  if (!existsSync(CONTRACT)) {
    // Absent locally is tolerated; under CI it means the gate is not running at all, as
    // `contract-checkout.test.mjs` holds for every check of the sibling checkout.
    expect(
      process.env.CI,
      "no sibling schemas checkout, so the README's sample budget is unchecked: clone it beside this repository",
    ).not.toBe("true");

    return;
  }

  const stated = budgetIn(readFileSync(CONTRACT, "utf8").replace(/\s+/g, " "), CONTRACT_BUDGET);

  expect(stated, "ItinerarySegment.yaml states no sample budget this test can read").not.toBeNull();
  expect(budgetIn(geometrySection(), README_BUDGET)).toEqual(stated);
});
