import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vite-plus/test";

import { frStudioStrings } from "../fr/rules/fr.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** The module each translation is declared in, keyed by its language. */
const sources = {
  en: join(import.meta.dirname, "en.ts"),
  fr: join(import.meta.dirname, "..", "fr", "rules", "fr.ts"),
} as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * The plural rules of the copy decide something, and decide it by the count they are given.
 *
 * A sentence that needs a count is a function with one arm per form the language has. A rule
 * whose two arms read the same decides nothing, and one that writes a figure of its own states
 * a count nobody handed it.
 */

describe("a plural rule", () => {
  test.each(TRANSLATED)("of the %s bundle has no two arms that read the same", (language) => {
    const source = readFileSync(sources[language], "utf8");
    const arms = [...source.matchAll(/\?\s*(`[^`]*`|"[^"]*")\s*:\s*(`[^`]*`|"[^"]*")/g)];

    // A scan that read no rule would agree with any bundle.
    expect(arms.length).toBeGreaterThan(5);
    expect(arms.filter((match) => match[1] === match[2]).map((match) => match[1])).toEqual([]);
  });

  test("agrees `segments` with the total a share is stated out of, in English", () => {
    const { yourFileMatched } = studioStrings.en.import.guide;

    expect(yourFileMatched(1, 1)).toBe("1 of 1 segment could be matched to the trail network.");
    expect(yourFileMatched(0, 1)).toBe("0 of 1 segment could be matched to the trail network.");
    expect(yourFileMatched(1, 3)).toBe("1 of 3 segments could be matched to the trail network.");
    expect(yourFileMatched(2, 3)).toBe("2 of 3 segments could be matched to the trail network.");
  });

  test("states the count it was given, zero included, in French", () => {
    const { yourFileMatched } = frStudioStrings.import.guide;

    expect(yourFileMatched(0, 3)).toBe(
      "0 segment sur 3 a pu être aligné sur le réseau de sentiers.",
    );
    expect(yourFileMatched(1, 3)).toBe(
      "1 segment sur 3 a pu être aligné sur le réseau de sentiers.",
    );
    expect(yourFileMatched(2, 3)).toBe(
      "2 segments sur 3 ont pu être alignés sur le réseau de sentiers.",
    );
  });
});

describe("one key", () => {
  test("says one thing in every language: a refused segment name states the length it takes", () => {
    for (const language of TRANSLATED) {
      const { renameError } = translated[language].segments;

      expect(renameError, language).toMatch(/2\D+30/);
    }
  });
});
