import { describe, expect, test } from "vite-plus/test";

import { frStudioStrings } from "../fr/rules/fr.js";
import { studioStrings } from "./studioCopy.js";

/**
 * Every sentence of the copy that agrees with a count, read at zero, one and two.
 *
 * The rules are found, and no list of them is kept: a sentence is a count rule when the count it
 * is handed changes its words and not its figure alone. English counts zero as many and French
 * counts it as one, so each bundle is held to its own reading of zero, and every arm states the
 * count it was given.
 */

/**
 * A sentence with each figure it states replaced by one mark, so two of them compare by their
 * words.
 */
const wordsOf = (sentence: string): string => sentence.replace(/\d+/g, "#");

/** One count rule of a bundle: where it stands, and what it says for a count. */
interface CountRule {
  readonly path: string;
  readonly say: (count: number) => string;
}

/**
 * Every count rule under `node`: a function whose answer for one and for a larger count differ
 * by more than the figure. The other arguments a sentence takes are handed a word, which it
 * prints.
 */
const countRulesOf = (node: object, path: string): CountRule[] =>
  Object.keys(node).flatMap((key): CountRule[] => {
    const here = path === "" ? key : `${path}.${key}`;
    // A bundle holds text, sentences that take values and groups of both: read as what it is.
    const member: unknown = Reflect.get(node, key);
    if (typeof member === "function") {
      const say = (count: number): string => {
        try {
          const said: unknown = Reflect.apply(member, undefined, [count, "x", "y", "z"]);

          return typeof said === "string" ? said : "";
        } catch {
          // A sentence that takes no count reads its first argument as something else.
          return "";
        }
      };

      // Read at two and at seven, so a rule whose arms part past two is found as well.
      const agrees = [say(2), say(7)].some((many) => wordsOf(many) !== wordsOf(say(1)));

      return say(1) !== "" && agrees ? [{ path: here, say }] : [];
    }

    return typeof member === "object" && member !== null ? countRulesOf(member, here) : [];
  });

const english = countRulesOf(studioStrings.en, "");
const french = countRulesOf(frStudioStrings, "");

/** The rules that state a figure. One that agrees a pronoun with its count states none. */
const stating = (rules: readonly CountRule[]): CountRule[] =>
  rules.filter((rule) => /\d/.test(rule.say(1)));

describe("the count rules of the copy", () => {
  test("are found in each bundle, the ones the suites beside this name among them", () => {
    // The control: a walk that found none would hold nothing below.
    expect(english.length).toBeGreaterThan(5);
    expect(french.length).toBeGreaterThan(5);
    expect(english.map((rule) => rule.path)).toContain("collab.roster.overflow");
    expect(french.map((rule) => rule.path)).toContain("collab.roster.overflow");
    // A rule that states no figure is still found: its words follow the count. The walk is
    // held on one planted here, so it is proved whatever the bundles hold.
    const planted = countRulesOf(
      { detail: (count: number): string => (count === 1 ? "It keeps." : "They keep.") },
      "",
    );
    expect(planted.map((rule) => rule.path)).toEqual(["detail"]);
    expect(stating(planted)).toEqual([]);
  });

  test.each(stating(english))("en $path states the count it is given", ({ say }) => {
    expect(say(1)).toContain("1");
    expect(say(2)).toContain("2");
    expect(say(17)).toContain("17");
  });

  test.each(stating(french))("fr $path states the count it is given", ({ say }) => {
    expect(say(1)).toContain("1");
    expect(say(2)).toContain("2");
    expect(say(17)).toContain("17");
  });

  test.each(english)("en $path reads zero as many, or says it in words of its own", ({ say }) => {
    const zero = say(0);

    // A sentence may have an arm for none ("No itinerary"), which states no figure.
    expect(zero).not.toBe("");
    expect([wordsOf(say(2)), zero]).toContain(wordsOf(zero));
  });

  test.each(french)("fr $path reads zero as one, or says it in words of its own", ({ say }) => {
    const zero = say(0);

    expect(zero).not.toBe("");
    expect([wordsOf(say(1)), zero]).toContain(wordsOf(zero));
  });

  test.each([...english, ...french])(
    "$path says the same words for every count past one",
    ({ say }) => {
      expect(wordsOf(say(3))).toBe(wordsOf(say(2)));
      expect(wordsOf(say(250))).toBe(wordsOf(say(2)));
    },
  );
});
