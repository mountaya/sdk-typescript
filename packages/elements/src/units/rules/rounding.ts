/**
 * Rounding a figure a reader is shown, on the decimal they would write it as.
 *
 * A double holds 0.85 as 0.84999999999999997…, so a rounding of its binary value to one place,
 * which is what `toFixed` does, writes `0.8` where the reader sees a half and expects `0.9`.
 * `Intl.NumberFormat` rounds the decimal, and so does every other SDK of the contract: a figure
 * written without a locale's number format is rounded here instead, by arithmetic alone, so it
 * reads the same on every engine and in every language the contract is implemented in.
 */

/** The most fraction digits a figure is rounded to; a request for more reads this many. */
const MAX_FRACTION_DIGITS = 20;

/**
 * The powers of ten a figure is scaled by, 10^0 up to 10^20, each parsed from its decimal and so
 * exact, where an exponentiation is only as exact as the engine's `Math.pow`.
 */
const POWERS_OF_TEN = Array.from({ length: MAX_FRACTION_DIGITS + 1 }, (_, exponent) =>
  Number(`1e${exponent}`),
);

/**
 * The magnitude, scaled to the digits kept, from which a value is left as it is: 2^48. Under it a
 * double's neighbours are so close that only one decimal of one more digit than kept reads as
 * it, so the halfway decimal is that one or none.
 */
const SCALED_LIMIT = 2 ** 48;

/**
 * roundHalfAwayFromZero rounds a value to `fractionDigits` places, half away from zero on its
 * decimal value: the decimal a reader writes the double as, never the binary value it holds.
 * 0.85 to one place is 0.9, as it reads, and 2.675 to two is 2.68.
 *
 * The answer is the double nearest the rounded decimal, which `toFixed(fractionDigits)` writes
 * with no further rounding. A value that rounds to zero is +0, so it is written with no sign. A
 * value that is not finite comes back as it is, and so does one so large that no place it is
 * rounded to is a fraction of it. `fractionDigits` is read as a whole number from 0 to 20.
 *
 * @param value The figure to round.
 * @param fractionDigits How many places to keep.
 * @returns The rounded figure.
 */
export const roundHalfAwayFromZero = (value: number, fractionDigits: number): number => {
  if (!Number.isFinite(value)) {
    return value;
  }

  const digits = Math.min(Math.max(Math.trunc(fractionDigits) || 0, 0), MAX_FRACTION_DIGITS);
  const scale = POWERS_OF_TEN[digits] ?? 1;
  const magnitude = Math.abs(value);
  const scaled = magnitude * scale;
  if (scaled >= SCALED_LIMIT) {
    return value;
  }

  const lower = Math.floor(scaled);
  // The halfway decimal above `lower`, as the double nearest it: an odd count of halves over a
  // power of ten, each exact, divided once. A value that is that double reads as the halfway
  // decimal and is rounded away from zero; any other lies wholly on one side of it.
  const halfway = (2 * lower + 1) / (2 * scale);
  const count = magnitude >= halfway ? lower + 1 : lower;
  if (count === 0) {
    return 0;
  }

  const rounded = count / scale;

  return value < 0 ? -rounded : rounded;
};
