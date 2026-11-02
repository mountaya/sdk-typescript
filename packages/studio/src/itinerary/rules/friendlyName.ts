/**
 * FriendlyNameCopy is the slice of the copy bundle a generated itinerary name is drawn from: the
 * two word banks of the `itineraryForm` section, and the function of that section that writes one
 * name out of a word of each.
 *
 * Declared structurally rather than picked off `StudioStrings`, so the generator's signature
 * names three members and not the whole bundle. A language's `itineraryForm` section is one, and
 * is what a caller hands over.
 */
export interface FriendlyNameCopy {
  /**
   * Writes one name out of an adjective and a noun, in the language's own word order and with
   * the adjective agreed to the noun where the language asks for it.
   */
  readonly friendlyName: (adjective: string, noun: string) => string;
  /** The adjectives a name is drawn from, each in the form the language lists it under. */
  readonly nameAdjectives: readonly string[];
  /** The nouns a name is drawn from. */
  readonly nameNouns: readonly string[];
}

/**
 * pick draws one word from a bank with one call to `random`, or answers the empty string for an
 * empty bank.
 *
 * The index is clamped into the bank, so a source answering outside [0, 1) (1 itself, a negative,
 * NaN) still names a word rather than leaving the name blank. The empty bank is a defensive floor
 * that keeps the generator total under the index-access checks; the shipped banks are never
 * empty.
 */
const pick = (items: readonly string[], random: () => number): string => {
  const index = Math.floor(random() * items.length);
  const clamped = Number.isFinite(index) ? Math.min(Math.max(index, 0), items.length - 1) : 0;

  return items[clamped] ?? "";
};

/**
 * generateFriendlyName builds a two-word itinerary name from a bank of adjectives and a bank of
 * outdoor nouns ("Golden Ridge" in English, "Crête Dorée" in French), so a new itinerary opens
 * already named.
 *
 * The words and their order both come from the copy: this rule draws one adjective and one noun
 * and hands the pair to `copy.friendlyName`, which is where a language states which word comes
 * first and how the adjective agrees with the noun. The rule itself holds no language. Every pair
 * a shipped bank can produce passes the 2 to 30 character display-name rule.
 *
 * `random` is the caller's source of randomness, a function answering a number in [0, 1). It is
 * called once per bank, the adjective first. A parameter rather than a seam, because this package
 * draws nothing from the platform's randomness (that is what makes a studio rule reproducible)
 * and a seam would be one more thing every port implements for one call site. Pass `Math.random`
 * for a fresh name each time, or a fixed function for a repeatable one.
 *
 * An empty bank contributes nothing: one empty bank yields the other bank's word alone, with
 * `copy.friendlyName` not asked, and two yield the empty string.
 *
 * @param copy The `itineraryForm` section of the language the name reads in.
 * @param random The source of randomness, answering a number in [0, 1).
 * @returns The name, or the empty string when both banks are empty.
 *
 * @example
 * ```ts
 * import { frStudioStrings } from "@mountaya/studio/strings/fr";
 *
 * const name = generateFriendlyName(frStudioStrings.itineraryForm, Math.random);
 * ```
 */
export const generateFriendlyName = (copy: FriendlyNameCopy, random: () => number): string => {
  const adjective = pick(copy.nameAdjectives, random);
  const noun = pick(copy.nameNouns, random);

  if (adjective === "" || noun === "") {
    return `${adjective}${noun}`;
  }

  return copy.friendlyName(adjective, noun);
};
