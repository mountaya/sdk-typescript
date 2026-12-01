import { fc, test } from "@fast-check/vitest";
import { expect } from "vite-plus/test";

import { type HighlightPart, highlightRanges, splitByRanges } from "./highlight.js";
import type { MatchedRange } from "./types.js";

test("highlightRanges finds a case-insensitive match and reports its [start, end)", () => {
  expect(highlightRanges("Mont Blanc", "blanc")).toEqual([[5, 10]]);
});

test("highlightRanges finds every non-overlapping occurrence", () => {
  // "na" occurs twice in "banana"; the walk resumes past each match rather than past its
  // start, so the two ranges abut instead of overlapping.
  expect(highlightRanges("banana", "na")).toEqual([
    [2, 4],
    [4, 6],
  ]);
});

test("highlightRanges returns no ranges when the query is absent", () => {
  expect(highlightRanges("Chamonix", "zürich")).toEqual([]);
});

test("highlightRanges short-circuits on an empty value or empty query", () => {
  expect(highlightRanges("", "x")).toEqual([]);
  expect(highlightRanges("Chamonix", "")).toEqual([]);
});

test("highlightRanges matches when the query is cased differently from the value", () => {
  expect(highlightRanges("annecy", "ANNECY")).toEqual([[0, 6]]);
});

test("splitByRanges returns the whole string as one unmatched part when there are no ranges", () => {
  expect(splitByRanges("Mont Blanc", [])).toEqual([{ match: false, text: "Mont Blanc" }]);
});

test("splitByRanges interleaves plain and matched parts, preserving the source's casing", () => {
  const parts = splitByRanges("Mont Blanc", highlightRanges("Mont Blanc", "blanc"));

  expect(parts).toEqual([
    { match: false, text: "Mont " },
    // The matched slice keeps the source's capital B rather than the lowercase query's.
    { match: true, text: "Blanc" },
  ]);
});

test("splitByRanges handles a match at the very start with no leading plain part", () => {
  expect(splitByRanges("Chamonix", [[0, 4]])).toEqual([
    { match: true, text: "Cham" },
    { match: false, text: "onix" },
  ]);
});

test("splitByRanges emits the gap between two ranges and the trailing remainder", () => {
  const ranges: MatchedRange[] = [
    [0, 2],
    [4, 6],
  ];

  expect(splitByRanges("abcdef", ranges)).toEqual([
    { match: true, text: "ab" },
    { match: false, text: "cd" },
    { match: true, text: "ef" },
  ]);
});

test("highlightRanges and splitByRanges compose back to the original string", () => {
  // The property that matters to a renderer: however the title is cut up, printing the
  // parts in order prints the title.
  const value = "Refuge Albert 1er";
  const parts = splitByRanges(value, highlightRanges(value, "e"));

  expect(parts.map((part) => part.text).join("")).toBe(value);
});

test("highlightRanges emphasizes the run of the title as written, however its case folds", () => {
  // "İ" lowercases to two code units ("i" and a combining dot), so ranges found in a lowercased
  // copy land one unit late in the title: "stan" would emphasize "tanb".
  expect(splitByRanges("İstanbul", highlightRanges("İstanbul", "stan"))).toEqual([
    { match: false, text: "İ" },
    { match: true, text: "stan" },
    { match: false, text: "bul" },
  ]);
  expect(splitByRanges("MONT blanc", highlightRanges("MONT blanc", "mont"))).toEqual([
    { match: true, text: "MONT" },
    { match: false, text: " blanc" },
  ]);
});

test("highlightRanges matches without regard to accents, on either side", () => {
  expect(splitByRanges("Évian-les-Bains", highlightRanges("Évian-les-Bains", "evian"))).toEqual([
    { match: true, text: "Évian" },
    { match: false, text: "-les-Bains" },
  ]);
  expect(highlightRanges("Evian", "Évian")).toEqual([[0, 5]]);
  expect(highlightRanges("Genève", "GENEVE")).toEqual([[0, 6]]);
});

test("highlightRanges keeps a decomposed accent inside the run it belongs to", () => {
  // "E" followed by a combining acute is one letter written as two code units. A run ending
  // on the letter takes its accent along rather than leaving it outside the emphasis.
  const decomposed = "E\u0301vian";

  expect(highlightRanges(decomposed, "evian")).toEqual([[0, 6]]);
  expect(highlightRanges(decomposed, "e")).toEqual([[0, 2]]);
});

/** "किला" (a fort): KA carrying the vowel sign I, then LA carrying the vowel sign AA. */
const KILA = "\u0915\u093f\u0932\u093e";

/** "كَتَب" (he wrote): KAF and TEH, each carrying a fatha, a short vowel mark, then BEH. */
const KATABA = "\u0643\u064e\u062a\u064e\u0628";

/** "ガイド" (a guide), precomposed: GA, I, DO. */
const GAIDO = "\u30ac\u30a4\u30c9";

/** The same word decomposed: KA and a combining voicing mark, I, then TO and a voicing mark. */
const GAIDO_DECOMPOSED = "\u30ab\u3099\u30a4\u30c8\u3099";

test("highlightRanges never ends a run between a letter and a mark on it", () => {
  // A vowel sign or a vowel mark composes with nothing, so the fold keeps it as a unit of its
  // own. A run ending on the letter before it would leave the mark at the start of the next
  // part, drawn on nothing.
  expect(splitByRanges(KILA, highlightRanges(KILA, "\u0915"))).toEqual([
    { match: true, text: "\u0915\u093f" },
    { match: false, text: "\u0932\u093e" },
  ]);
  expect(splitByRanges(KATABA, highlightRanges(KATABA, "\u0643"))).toEqual([
    { match: true, text: "\u0643\u064e" },
    { match: false, text: "\u062a\u064e\u0628" },
  ]);
  // A query that starts on a mark emphasizes the letter the mark sits on, for the same reason.
  expect(highlightRanges(KILA, "\u093f")).toEqual([[0, 2]]);
});

test("highlightRanges folds a letter and the marks it composes with as the one letter", () => {
  // A voicing mark composes with the kana before it into another syllable, so "カ" begins no
  // "ガ" in either spelling. The decomposed title answers as the precomposed one does, rather
  // than emphasizing "カ" and leaving its voicing mark detached.
  expect(highlightRanges(GAIDO_DECOMPOSED, "\u30ab")).toEqual([]);
  expect(highlightRanges(GAIDO, "\u30ab")).toEqual([]);
  // Either spelling of the syllable finds the other.
  expect(splitByRanges(GAIDO_DECOMPOSED, highlightRanges(GAIDO_DECOMPOSED, "\u30ac"))).toEqual([
    { match: true, text: "\u30ab\u3099" },
    { match: false, text: "\u30a4\u30c8\u3099" },
  ]);
  expect(highlightRanges(GAIDO, "\u30ab\u3099")).toEqual([[0, 1]]);
});

test("highlightRanges finds a Hangul syllable in either spelling", () => {
  // A syllable and the jamo it composes from are one letter, written two ways.
  expect(highlightRanges("\uac00", "\u1100\u1161")).toEqual([[0, 1]]);
  expect(highlightRanges("\u1100\u1161", "\uac00")).toEqual([[0, 2]]);
});

test("highlightRanges reads a final sigma as the sigma a reader types", () => {
  expect(highlightRanges("ΟΔΟΣ", "οδος")).toEqual([[0, 4]]);
  expect(highlightRanges("οδος", "ΟΔΟΣ")).toEqual([[0, 4]]);
});

test("highlightRanges finds every match of a short query, and nothing for an absent one", () => {
  expect(
    splitByRanges("Col de la Croix de Fer", highlightRanges("Col de la Croix de Fer", "de")),
  ).toEqual([
    { match: false, text: "Col " },
    { match: true, text: "de" },
    { match: false, text: " la Croix " },
    { match: true, text: "de" },
    { match: false, text: " Fer" },
  ]);
  expect(highlightRanges("Col de la Croix de Fer", "zermatt")).toEqual([]);
});

test("highlightRanges reads a sharp s as the two letters it stands for, on either side", () => {
  // A reader on a keyboard with no sharp s types "strasse", and a title written without one is
  // searched by a reader who has it. Lowercasing alone leaves the sharp s as it is.
  expect(splitByRanges("Bahnhofstraße", highlightRanges("Bahnhofstraße", "strasse"))).toEqual([
    { match: false, text: "Bahnhof" },
    { match: true, text: "straße" },
  ]);
  expect(splitByRanges("Hauptstrasse", highlightRanges("Hauptstrasse", "straße"))).toEqual([
    { match: false, text: "Haupt" },
    { match: true, text: "strasse" },
  ]);
  // The capital sharp s lowercases to the small one, and folds with it.
  expect(highlightRanges("STRAẞE", "strasse")).toEqual([[0, 6]]);
});

test("highlightRanges never ends a run inside a sharp s", () => {
  // The sharp s folds to two units and is one letter of the title: a query ending on the first of
  // them emphasizes the whole letter, and two matches inside it are one run.
  expect(splitByRanges("Straße", highlightRanges("Straße", "stras"))).toEqual([
    { match: true, text: "Straß" },
    { match: false, text: "e" },
  ]);
  expect(splitByRanges("Maß", highlightRanges("Maß", "s"))).toEqual([
    { match: false, text: "Ma" },
    { match: true, text: "ß" },
  ]);
});

test.each([
  ["Łódź", "lodz"],
  ["Tromsø", "tromso"],
  ["Đà Nẵng", "da nang"],
  ["Ħamrun", "hamrun"],
  ["Kárášjohka Ŧ", "karasjohka t"],
])(
  "highlightRanges reads the stroke letters of %s as the letters under the stroke",
  (title, typed) => {
    // A stroke is no combining mark: no canonical decomposition separates it from its letter, so
    // dropping accents leaves it in place.
    expect(highlightRanges(title, typed)).toEqual([[0, title.length]]);
    expect(highlightRanges(typed, title)).toEqual([[0, typed.length]]);
  },
);

test("highlightRanges finds nothing for a query that folds to nothing", () => {
  // A lone combining accent is no letter to look for.
  expect(highlightRanges("Évian", "\u0301")).toEqual([]);
});

test("highlightRanges leaves a surrogate pair whole", () => {
  expect(splitByRanges("⛰️ 🏔 Mont Blanc", highlightRanges("⛰️ 🏔 Mont Blanc", "blanc"))).toEqual([
    { match: false, text: "⛰️ 🏔 Mont " },
    { match: true, text: "Blanc" },
  ]);
});

/**
 * Titles drawn from the letters every rule above is about: plain and accented, precomposed and
 * decomposed, the "İ" whose lowercase is two code units, the three sigmas, and a character
 * outside the basic plane.
 */
const titles = fc.string({
  maxLength: 24,
  unit: fc.constantFrom(...[..."aeinsEÉéİIıΣσς🏔- ßẞłŁøØđĐ"], "e\u0301"),
});

/**
 * Titles drawn from every kind of code point that joins the letter before it: an accent, both
 * spellings of an accented letter, an Indic vowel sign and nasal mark, an Arabic vowel mark, a
 * kana with and without its voicing mark, the Hangul jamo a syllable composes from, and both
 * spellings of the dotted capital I.
 */
const spellings = fc.string({
  maxLength: 12,
  unit: fc.constantFrom(
    "a",
    " ",
    "E",
    "\u00c9",
    "E\u0301",
    "\u0301",
    "\u0915",
    "\u093f",
    "\u0902",
    "\u0643",
    "\u064e",
    "\u30ab",
    "\u30ac",
    "\u3099",
    "\uac00",
    "\u1100",
    "\u1161",
    "\u11a8",
    "\u0130",
    "I\u0307",
  ),
});

/** Any title either alphabet draws. */
const anyTitle = fc.oneof(titles, spellings);

/** Whether a code point that combines with the letter before it starts `text`. */
const startsWithMark = (text: string): boolean => /^\p{M}/u.test(text);

/** The parts a title splits into, each normalized, so two spellings of one title compare. */
const normalizedParts = (value: string, query: string): HighlightPart[] =>
  splitByRanges(value, highlightRanges(value, query)).map((part) => ({
    match: part.match,
    text: part.text.normalize("NFC"),
  }));

test.prop([anyTitle, anyTitle])(
  "highlightRanges and splitByRanges reassemble the title exactly, in disjoint ordered runs",
  (value, query) => {
    const ranges = highlightRanges(value, query);
    let cursor = 0;

    for (const [start, end] of ranges) {
      expect(start).toBeGreaterThanOrEqual(cursor);
      expect(end).toBeGreaterThan(start);
      expect(end).toBeLessThanOrEqual(value.length);
      cursor = end;
    }

    expect(
      splitByRanges(value, ranges)
        .map((part) => part.text)
        .join(""),
    ).toBe(value);
  },
);

test.prop([titles, fc.nat(), fc.nat()])(
  "highlightRanges finds a query cut from the title itself",
  (value, from, to) => {
    const points = [...value];
    const start = from % (points.length + 1);
    const end = start + (to % (points.length - start + 1));
    const query = points.slice(start, end).join("");

    // A cut holding only combining accents folds to nothing, which is no query at all.
    fc.pre(query.replace(/[\u0300-\u036f]/g, "").length > 0);

    expect(highlightRanges(value, query).length).toBeGreaterThan(0);
  },
);

test.prop([spellings, spellings])(
  "highlightRanges never starts or ends a run beside a combining mark",
  (value, query) => {
    // A run may start on a mark only where the title itself does: a mark at the very start has
    // no letter to be drawn on.
    for (const [start, end] of highlightRanges(value, query)) {
      expect(start === 0 || !startsWithMark(value.slice(start))).toBe(true);
      expect(startsWithMark(value.slice(end))).toBe(false);
    }
  },
);

test.prop([spellings, spellings], { numRuns: 400 })(
  "highlightRanges answers alike for every spelling of a title and of a query",
  (value, query) => {
    const written = normalizedParts(value.normalize("NFC"), query.normalize("NFC"));

    expect(normalizedParts(value.normalize("NFD"), query.normalize("NFC"))).toEqual(written);
    expect(normalizedParts(value.normalize("NFC"), query.normalize("NFD"))).toEqual(written);
    expect(normalizedParts(value.normalize("NFD"), query.normalize("NFD"))).toEqual(written);
  },
);

/**
 * typed spells a title the way a reader without its letters types it: lowercased, a sharp s as two
 * letters, and each stroke letter as the letter under its stroke.
 */
const typed = (title: string): string =>
  title
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ł", "l")
    .replaceAll("ø", "o")
    .replaceAll("đ", "d")
    .replaceAll("ħ", "h")
    .replaceAll("ŧ", "t");

/** Titles drawn from the letters a fold reads as other letters, beside the letters they read as. */
const foldedLetters = fc.string({
  maxLength: 16,
  minLength: 1,
  unit: fc.constantFrom(..."aselodht ßẞłŁøØđĐħĦŧŦ"),
});

test.prop([foldedLetters])(
  "highlightRanges finds a whole title under the spelling a reader types, and the reverse",
  (title) => {
    expect(highlightRanges(title, typed(title))).toEqual([[0, title.length]]);
    expect(highlightRanges(typed(title), title)).toEqual([[0, typed(title).length]]);
  },
);
