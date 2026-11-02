/**
 * Emphasizing the part of a result's title that the query matched.
 *
 * Two halves, deliberately. `highlightRanges` answers where the matches are and is what a
 * row carries, so a list of a hundred rows holds a handful of index pairs rather than a
 * hundred pre-split arrays. `splitByRanges` materializes those pairs into parts at the
 * moment one row draws.
 */

import type { MatchedRange } from "./types.js";

/**
 * HighlightPart is one run of a title, flagged as matched or not. A renderer wraps the
 * matched ones and prints the rest, and the text of both is sliced from the ORIGINAL string,
 * so "MONT blanc" searched for "mont" still draws "MONT".
 */
export interface HighlightPart {
  /** Whether the run is part of what the query matched. */
  readonly match: boolean;
  /** The run, as the original title spells it. */
  readonly text: string;
}

/**
 * The accents a fold drops: the combining diacritical marks a canonical decomposition leaves
 * after a base letter, as in "É", which decomposes to "E" and an acute.
 *
 * The block, and not every combining mark, because the marks outside it are not accents: a
 * Japanese voicing mark makes "ガ" a different syllable from "カ", and an Indic vowel sign is
 * half of the syllable it sits on.
 */
const accentMarks = /[\u0300-\u036f]/g;

/** The final sigma, which a fold reads as the sigma a reader types. */
const finalSigma = /ς/g;

/**
 * The letters a fold reads as the plain letters a reader types in their place, where neither
 * lowercasing nor a canonical decomposition says so.
 *
 * The sharp s stands for two letters, and a reader on a keyboard without one types them. A stroke
 * is no combining mark: nothing separates it from the letter it crosses, so dropping accents
 * leaves "ł" where a reader typed "l". The stroke letters listed are the Latin ones a place name
 * is written with (Polish, the Scandinavian languages, Vietnamese and the South Slavic languages,
 * Maltese, Northern Sami). Each is keyed small, since a segment is lowercased first.
 */
const typedLetters: ReadonlyMap<string, string> = new Map([
  ["ß", "ss"],
  ["đ", "d"],
  ["ħ", "h"],
  ["ł", "l"],
  ["ø", "o"],
  ["ŧ", "t"],
]);

/** Any letter {@link typedLetters} holds. */
const typedLetter = /[ßđħłøŧ]/g;

/**
 * A combining mark of any kind: an accent, an Indic vowel sign, an Arabic vowel, a Japanese
 * voicing mark. Each is drawn on the letter before it, so it belongs to that letter's segment.
 */
const combiningMark = /^\p{M}/u;

/**
 * The first code point that can belong to the letter before it. Below it there is no combining
 * mark and nothing that composes with a preceding letter, so a segment boundary is certain there
 * without asking the normalizer.
 */
const FIRST_JOINING_CODE_POINT = 0x300;

/**
 * joinsSegment reports whether `point` belongs to the segment before it rather than starting one
 * of its own: a combining mark does, and so does a letter that composes with the segment under
 * canonical composition (a Hangul vowel or final jamo after the jamo it completes).
 */
const joinsSegment = (segment: string, point: string): boolean =>
  combiningMark.test(point) ||
  (segment + point).normalize("NFC") !== segment.normalize("NFC") + point.normalize("NFC");

/**
 * foldSegment folds one segment for matching: lowercased, stripped of its accents, recomposed,
 * with a final sigma read as a sigma, and with a sharp s and a stroke letter read as the letters
 * a reader types ({@link typedLetters}).
 *
 * Per segment rather than over the whole string, because a fold can change a string's length
 * ("İ" lowercases to two code units, an accent is dropped, a sharp s becomes two letters) and the
 * caller maps every folded unit back to the segment it came from. ASCII takes a short path, since
 * it has no accent to drop and lowercases in place.
 */
const foldSegment = (segment: string): string => {
  if (segment.length === 1 && segment.charCodeAt(0) < 0x80) {
    return segment.toLowerCase();
  }

  return segment
    .toLowerCase()
    .normalize("NFD")
    .replace(accentMarks, "")
    .normalize("NFC")
    .replace(finalSigma, "σ")
    .replace(typedLetter, (letter) => typedLetters.get(letter) ?? letter);
};

/** A string folded for matching, with the span of the original each folded unit came from. */
interface Folded {
  /** The folded text, which is what a query is searched for in. */
  readonly text: string;
  /** For each unit of `text`, where the segment it came from starts in the original. */
  readonly starts: readonly number[];
  /** For each unit of `text`, where the segment it came from ends in the original. */
  readonly ends: readonly number[];
}

/**
 * fold folds a string one segment at a time, recording where each folded unit came from.
 *
 * A segment is a code point together with every code point after it that joins it (see
 * {@link joinsSegment}), so a letter's marks and the letters it composes with fold with it, and
 * every unit maps back to the whole segment. That is what keeps a run from ending inside one.
 */
const fold = (value: string): Folded => {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let start = 0;
  let index = 0;

  const close = (end: number): void => {
    const folded = foldSegment(value.slice(start, end));
    for (let unit = 0; unit < folded.length; unit += 1) {
      starts.push(start);
      ends.push(end);
    }

    text += folded;
    start = end;
  };

  for (const point of value) {
    // Below the first joining code point a new segment is certain, so the normalizer is asked
    // only above it.
    const startsSegment =
      index > start &&
      (point.charCodeAt(0) < FIRST_JOINING_CODE_POINT ||
        !joinsSegment(value.slice(start, index), point));
    if (startsSegment) {
      close(index);
    }

    index += point.length;
  }

  if (index > start) {
    close(index);
  }

  return { ends, starts, text };
};

/**
 * highlightRanges returns every `[start, end)` range of `value` that matches `query` without
 * regard to case or accents, non-overlapping and in order.
 *
 * Both sides are folded the same way, one segment at a time. A segment is a letter with every
 * combining mark after it and every letter that composes with it (a Hangul vowel or final jamo).
 * Each is lowercased, stripped of the combining diacritical marks a canonical decomposition
 * leaves (so "evian" matches "Évian" and "GENEVE" matches "Genève"), recomposed, and read with a
 * final sigma as a sigma, a sharp s as "ss" and a Latin letter written with a stroke (đ, ħ, ł, ø,
 * ŧ) as the letter under it, so "strasse" matches "Straße" and "lodz" matches "Łódź", in either
 * direction. Folding a whole segment makes two spellings of one letter fold alike:
 * "가" matches the two jamo it composes from, and "ガ" the "カ" and voicing mark it composes
 * from. A mark that composes makes another letter, so "カ" matches no "ガ" however either is
 * spelled, while a mark that composes with nothing (an Indic vowel sign, an Arabic vowel) is
 * matched past, so "क" finds the "कि" it begins.
 *
 * The matches are found in the folded title and mapped back to the title as written, so every
 * range is a run of whole segments of the original string. A fold that changes a string's length
 * never moves the emphasis: "stan" in "İstanbul" emphasizes "stan", although "İ" lowercases to
 * two code units. And a run never ends between a letter and a mark on it: "क" in "किला"
 * emphasizes "कि", the consonant with its vowel sign, never the consonant alone. Nor inside a
 * letter that folds to two: "stras" in "Straße" emphasizes "Straß".
 *
 * The unit is that segment, a code point with its combining marks and what composes with it, and
 * never the extended grapheme cluster a reader counts as one character. The two differ where
 * code points are joined by something other than a mark: a run can end inside an emoji sequence
 * joined by a zero width joiner, between the two regional indicators of a flag, before an emoji
 * modifier, or inside an Indic conjunct ("क" in "क्षेत्र" emphasizes the consonant and its
 * virama). Clusters are found by `Intl.Segmenter`, which this rule does not construct: the
 * package builds every `Intl` object in one bounded cache (`profile/rules/intl.ts`), which holds
 * formatters and no segmenter, so a title is cut at segments. Segmenting by cluster would take a
 * segmenter there, or a seam a host fills.
 *
 * The fold drops accents and nothing else a script writes above or below a letter. An Arabic
 * vowel mark, a hamza on an alef and a Hebrew point are kept, so an unvowelled word of two
 * letters or more matches no vowelled spelling of it.
 *
 * Either side empty, or a query that folds to nothing (a lone accent), short-circuits to no
 * ranges, so a renderer falls through to plain text rather than to a single empty part.
 *
 * @example
 * highlightRanges("Évian-les-Bains", "evian"); // [[0, 5]]
 */
export const highlightRanges = (value: string, query: string): MatchedRange[] => {
  if (value.length === 0 || query.length === 0) {
    return [];
  }

  const needle = fold(query).text;
  if (needle.length === 0) {
    return [];
  }

  const haystack = fold(value);
  const ranges: [number, number][] = [];
  let from = 0;

  while (from <= haystack.text.length - needle.length) {
    const index = haystack.text.indexOf(needle, from);
    if (index === -1) {
      break;
    }

    const start = haystack.starts[index] ?? 0;
    const end = haystack.ends[index + needle.length - 1] ?? value.length;
    const previous = ranges.at(-1);

    // Two matches inside one segment's fold map onto the same run of the original, so they
    // merge rather than overlap: `splitByRanges` takes its ranges sorted and disjoint.
    if (previous !== undefined && start < previous[1]) {
      previous[1] = Math.max(previous[1], end);
    } else {
      ranges.push([start, end]);
    }

    from = index + needle.length;
  }

  return ranges;
};

/**
 * splitByRanges materializes a string into plain and matched parts.
 *
 * The ranges are taken as sorted and non-overlapping, which is what `highlightRanges`
 * guarantees, so the walk is one linear pass with no sort and no overlap arithmetic.
 */
export const splitByRanges = (value: string, ranges: readonly MatchedRange[]): HighlightPart[] => {
  if (ranges.length === 0) {
    return [{ match: false, text: value }];
  }

  const parts: HighlightPart[] = [];
  let cursor = 0;

  for (const [start, end] of ranges) {
    if (start > cursor) {
      parts.push({ match: false, text: value.slice(cursor, start) });
    }

    parts.push({ match: true, text: value.slice(start, end) });
    cursor = end;
  }

  if (cursor < value.length) {
    parts.push({ match: false, text: value.slice(cursor) });
  }

  return parts;
};
