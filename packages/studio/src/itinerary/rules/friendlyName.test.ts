import { expect, test, vi } from "vite-plus/test";

import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { type FriendlyNameCopy, generateFriendlyName } from "./friendlyName.js";

/** Every language Mountaya translates the studio into, with its words. */
const wordsByLanguage = { en: studioStrings.en, fr: frStudioStrings } as const;
const LANGUAGES = ["en", "fr"] as const;

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** A copy of two words per bank, in English order. */
const englishCopy: FriendlyNameCopy = {
  friendlyName: (adjective, noun) => `${adjective} ${noun}`,
  nameAdjectives: ["Golden", "Misty"],
  nameNouns: ["Ridge", "Traverse"],
};

/** sequence answers each value in turn, so a case can state the draw for each bank. */
const sequence = (...values: number[]): (() => number) => {
  let next = 0;

  return () => {
    const value = values[next] ?? 0;
    next += 1;

    return value;
  };
};

/** only narrows a language's copy to one adjective and one noun, so a case names the pair. */
const only = (copy: FriendlyNameCopy, adjective: string, noun: string): FriendlyNameCopy => ({
  friendlyName: copy.friendlyName,
  nameAdjectives: [adjective],
  nameNouns: [noun],
});

test("a fixed source names the same itinerary on every call", () => {
  // The platform's own source is pinned to the far end of each bank, so a generator that drew
  // from it rather than from the source it is handed would answer "Misty Traverse".
  vi.spyOn(Math, "random").mockReturnValue(0.99);

  expect(generateFriendlyName(englishCopy, () => 0)).toBe("Golden Ridge");
  expect(generateFriendlyName(englishCopy, () => 0)).toBe("Golden Ridge");
  expect(generateFriendlyName(englishCopy, () => 0.5)).toBe("Misty Traverse");
});

test("draws once per bank, the adjective first", () => {
  const random = vi.fn(sequence(0.5, 0));

  expect(generateFriendlyName(englishCopy, random)).toBe("Misty Ridge");
  expect(random).toHaveBeenCalledTimes(2);
  expect(generateFriendlyName(englishCopy, sequence(0, 0.5))).toBe("Golden Traverse");
});

test("a source outside [0, 1) still names a word from each bank", () => {
  // A source that answers 1 itself, a negative or NaN is outside its contract, and the name it
  // produces stays two words rather than going blank.
  expect(generateFriendlyName(englishCopy, () => 1)).toBe("Misty Traverse");
  expect(generateFriendlyName(englishCopy, () => -0.5)).toBe("Golden Ridge");
  expect(generateFriendlyName(englishCopy, () => Number.NaN)).toBe("Golden Ridge");
});

test("one empty bank names the itinerary with the other bank's word alone", () => {
  // The copy's own function is asked for two words and never for one beside a blank.
  const friendlyName = vi.fn(englishCopy.friendlyName);

  expect(generateFriendlyName({ ...englishCopy, friendlyName, nameAdjectives: [] }, () => 0)).toBe(
    "Ridge",
  );
  expect(generateFriendlyName({ ...englishCopy, friendlyName, nameNouns: [] }, () => 0)).toBe(
    "Golden",
  );
  expect(friendlyName).not.toHaveBeenCalled();
});

test("two empty banks produce an empty string", () => {
  expect(generateFriendlyName({ ...englishCopy, nameAdjectives: [], nameNouns: [] }, () => 0)).toBe(
    "",
  );
});

test("the bundle's itinerary form is a copy the generator takes as it stands", () => {
  held<StudioStrings["itineraryForm"] extends FriendlyNameCopy ? true : false>(true);

  expect(generateFriendlyName(studioStrings.en.itineraryForm, () => 0)).toBe("Golden Ridge");
});

test("the word order is the copy's: a French name reads noun then adjective, agreed", () => {
  // The first word of each French bank, and a pair that adjective, space, noun would write as
  // "Brumeux Vallée".
  const copy = frStudioStrings.itineraryForm;

  expect(generateFriendlyName(copy, () => 0)).toBe("Crête Dorée");
  expect(generateFriendlyName(only(copy, "Brumeux", "Vallée"), () => 0)).toBe("Vallée Brumeuse");
  expect(generateFriendlyName(only(copy, "Brumeux", "Sommet"), () => 0)).toBe("Sommet Brumeux");
});

test.each(LANGUAGES)("every %s name is a valid itinerary name", (language) => {
  const copy = wordsByLanguage[language].itineraryForm;

  // The generator's promise is that a new itinerary opens with a name the create form accepts,
  // so every pair a shipped bank can produce is held to the display-name rule itself.
  const refused = copy.nameAdjectives.flatMap((adjective) =>
    copy.nameNouns
      .map((noun) => generateFriendlyName(only(copy, adjective, noun), () => 0))
      .filter((name) => !displayNameSchema.safeParse(name).success),
  );

  expect(copy.nameAdjectives.length).toBeGreaterThan(1);
  expect(copy.nameNouns.length).toBeGreaterThan(1);
  expect(refused).toEqual([]);
});
