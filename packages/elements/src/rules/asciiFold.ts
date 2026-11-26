/** An ASCII capital, A to Z: the only letters the contract's case-blind readings fold. */
const asciiCapital = /[A-Z]/g;

/**
 * foldAsciiCapitals writes each ASCII capital, A to Z, as its small letter, and keeps every other
 * character as written.
 *
 * The fold a vocabulary written in ASCII is read through, a colour's hex digits and a tile's
 * category among them. `toLowerCase` folds by Unicode instead, which reads the Kelvin sign
 * (U+212A) as a `k` and a dotted capital I (U+0130) as two characters, so a value that only looks
 * like a word of the vocabulary would be read as that word.
 *
 * @param text The text to fold.
 * @returns The text with its ASCII capitals written small.
 */
export const foldAsciiCapitals = (text: string): string =>
  text.replace(asciiCapital, (capital) => capital.toLowerCase());
