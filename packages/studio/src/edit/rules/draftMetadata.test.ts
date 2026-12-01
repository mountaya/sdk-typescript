import { expect, test } from "vite-plus/test";

import { descriptionSchema, displayNameSchema, fitDisplayName } from "./draftMetadata.js";

test("fitDisplayName keeps proposed text that already fits, collapsing its whitespace", () => {
  expect(fitDisplayName("30 min by hiking")).toBe("30 min by hiking");
  expect(fitDisplayName("  30 min \n by   hiking ")).toBe("30 min by hiking");
});

test("fitDisplayName cuts long proposed text back to the last whole word that fits", () => {
  const fitted = fitDisplayName("30 min en ski de randonnée nordique");

  expect(fitted).toBe("30 min en ski de randonnée");
  expect(displayNameSchema.safeParse(fitted).success).toBe(true);
});

test("fitDisplayName keeps a word that ends exactly at the ceiling", () => {
  // Thirty characters, the last one closing a word: nothing is cut.
  const exact = "12345 7890123 5678901 34567890";

  expect(exact).toHaveLength(30);
  expect(fitDisplayName(`${exact} more`)).toBe(exact);
});

test("fitDisplayName cuts a single overlong word at the ceiling", () => {
  expect(fitDisplayName("a".repeat(40))).toBe("a".repeat(30));
});

/** A character outside the Basic Multilingual Plane: one code point, two UTF-16 units. */
const ASTRAL = "🏔";

test("the display-name ceiling counts an astral-plane character once, as the contract does", () => {
  // The contract's `maxLength` counts code points, and the server counts runes. Thirty
  // mountains are thirty characters there and sixty units to `.length`; the rule is the
  // contract's, so thirty pass and thirty-one do not.
  expect(ASTRAL.repeat(30)).toHaveLength(60);
  expect(displayNameSchema.safeParse(ASTRAL.repeat(30)).success).toBe(true);
  expect(displayNameSchema.safeParse(ASTRAL.repeat(31)).success).toBe(false);
  expect(descriptionSchema.safeParse(ASTRAL.repeat(100)).success).toBe(true);
  expect(descriptionSchema.safeParse(ASTRAL.repeat(101)).success).toBe(false);
});

test("fitDisplayName keeps a name that fits in characters though not in UTF-16 units", () => {
  // Twenty-nine letters and a mountain: thirty characters, thirty-one units. Counting units would
  // cut it to twenty-nine characters the API takes whole.
  const name = `${"a".repeat(29)}${ASTRAL}`;

  expect(name).toHaveLength(31);
  expect(fitDisplayName(name)).toBe(name);
});

test("fitDisplayName never cuts an astral-plane character in half", () => {
  // Cutting at a UTF-16 unit could leave the high surrogate of the thirtieth character alone at
  // the end, a string no renderer draws and no server stores as written.
  const fitted = fitDisplayName(ASTRAL.repeat(40));

  expect(fitted).toBe(ASTRAL.repeat(30));
  // No surrogate without its partner: a high one not followed by a low one, or a low one not
  // preceded by a high one.
  expect(fitted).not.toMatch(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
  );
});

test("fitDisplayName answers text holding no name with the empty string", () => {
  // A map feature with no name, or a one-letter one, proposes nothing a name can be made of,
  // so the caller falls back to its own default rather than sending text the API refuses.
  expect(fitDisplayName("")).toBe("");
  expect(fitDisplayName("   ")).toBe("");
  expect(fitDisplayName(" A ")).toBe("");
});
