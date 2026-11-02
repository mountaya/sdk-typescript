/**
 * The merge an override is folded with: every bundle of words, and the map's paint, resolve
 * through it.
 *
 * It lives in `./i18n` because that entry is renderer-free and depends on nothing but the
 * language vocabulary, so the elements' words, the studio's words and the map's paint all reach
 * one merge without reaching each other.
 */

import type { PartialDeep } from "./bundle.js";

/**
 * The keys a patch never folds on: each names a member every object has, and an override read
 * from JSON that states one would reach the section's prototype rather than a word.
 */
const PROTOTYPE_KEYS: readonly string[] = ["__proto__", "constructor", "prototype"];

/**
 * isNested reports a value the merge descends into rather than replaces.
 *
 * An array is deliberately not one. A list that merged index by index would keep the tail of a
 * longer default behind a shorter override, which reads as copy the application never wrote.
 */
const isNested = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * mergeSection merges one section's overrides onto its defaults, at whatever depth the
 * override reaches.
 *
 * Recursive rather than a spread per level. The deepest key in the contract is
 * `tooltips.zoomIn.title`, and a merge written to that depth stops being a merge the moment
 * a section grows a level: the third level would be assigned wholesale and every sibling key
 * under it would blank. That failure never throws (it renders as empty labels), so the
 * shape of the contract is not the thing to encode here.
 *
 * A string leaf always replaces, and so does a list. Only two objects merge. A key written as
 * `undefined` or `null` is one left out, and the default under it stands, and so is a key named
 * `__proto__`, `constructor` or `prototype`, which an override read from JSON may state.
 *
 * Exported because every bundle resolves through it. One merge: a consumer who has learnt how
 * overriding a control's label works has learnt how overriding a dialog's sentence works, and
 * there is one depth rule rather than several that agree by hand.
 *
 * @param base The section's defaults, which the merge never mutates.
 * @param patch The override, at any depth.
 * @returns A new section with the override folded on.
 */
export const mergeSection = <T extends object>(base: T, patch: PartialDeep<T>): T =>
  // The fold copies `base` and writes over it only what `patch` states of `T`, so its answer is
  // a `T`: the one place the walk's untyped records are read back as the section they are.
  foldOnto(base, patch) as T;

/**
 * changesNothing answers whether folding `patch` onto `base` would change no word: every member
 * the patch states is one the merge skips, the very value `base` holds there, or a section that
 * changes nothing in turn. A fold that changes nothing keeps `base` itself, so a value compared
 * by reference stays the same.
 *
 * @param base The section's defaults.
 * @param patch The override, at any depth.
 * @returns `true` when {@link mergeSection} would answer a copy equal to `base` word for word.
 */
export const changesNothing = <T extends object>(base: T, patch: PartialDeep<T>): boolean =>
  statesNothingNew(base, patch);

/** statesNothingNew is the walk {@link changesNothing} runs, over plain records. */
const statesNothingNew = (base: object, patch: object): boolean => {
  const current: Readonly<Record<string, unknown>> = { ...base };

  return Object.entries(patch).every(([key, value]) => {
    if (value === undefined || value === null || PROTOTYPE_KEYS.includes(key)) {
      return true;
    }

    const held = Object.hasOwn(current, key) ? current[key] : undefined;
    return held === value || (isNested(held) && isNested(value) && statesNothingNew(held, value));
  });
};

/**
 * foldOnto is the walk {@link mergeSection} runs, over plain records: a copy of `base` with each
 * member `patch` states folded on.
 */
const foldOnto = (base: object, patch: object): Record<string, unknown> => {
  const section: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(patch)) {
    // Left out: `undefined`, or the `null` a JavaScript caller writes for the same thing. Folded
    // on, a `null` would blank the word or replace a section with nothing to read.
    if (value === undefined || value === null || PROTOTYPE_KEYS.includes(key)) {
      continue;
    }

    const current = section[key];
    // Defined rather than assigned, so a key is an own member of the copy whatever it names.
    Object.defineProperty(section, key, {
      configurable: true,
      enumerable: true,
      value: isNested(current) && isNested(value) ? foldOnto(current, value) : value,
      writable: true,
    });
  }

  return section;
};
