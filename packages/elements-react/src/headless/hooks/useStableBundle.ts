/**
 * Resolving a bundle without re-rendering everything under the provider on every render.
 *
 * Its own module because two packages need it: `MountayaElementsProvider` resolves the elements'
 * words and `StudioProvider` resolves the studio's, and the two differ only in what they resolve
 * THROUGH. {@link useStableBundle} says why one copy matters.
 */

import { useRef } from "react";

import type { MapLanguage } from "@mountaya/elements/style";

/**
 * sameOverrides reports whether two trees of plain data say the same thing.
 *
 * A plain object and an array are compared member by member, through their own enumerable keys;
 * anything else is compared by identity, a function and an instance of a class among them. A
 * class keeps its methods on its prototype and may keep its state in private fields, so two
 * instances with the same own members can still answer differently, and only the same instance
 * is known to say the same thing. The walk terminates on the props it reads, which are trees
 * written as literals with no cycle, so it answers no cycle and no date.
 */
export const sameOverrides = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true;
  }

  if (!isPlainTree(left) || !isPlainTree(right)) {
    return false;
  }

  const keys = Object.keys(left);

  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameOverrides(left[key], right[key]))
  );
};

/** Whether a value is a plain object or an array, the two shapes compared by their members. */
const isPlainTree = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null || Array.isArray(value);
};

/**
 * sameWording reports whether two override trees word the same thing, where a formatter is one
 * thing whatever function states it.
 *
 * {@link sameOverrides} with one difference: two function leaves under one key are the same. A
 * formatter written in the JSX is a new function at every render and has no content to compare,
 * so what two trees can be held to is that each states one there. It is the comparison for a
 * reader that calls no formatter, which is the one reader two such trees cannot tell apart.
 */
export const sameWording = (left: unknown, right: unknown): boolean => {
  if (left === right || (typeof left === "function" && typeof right === "function")) {
    return true;
  }

  if (!isPlainTree(left) || !isPlainTree(right)) {
    return false;
  }

  const keys = Object.keys(left);

  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameWording(left[key], right[key]))
  );
};

/**
 * useHeldBundle keeps the bundle `resolve` answered for as long as the language and the source
 * are the same and `same` reads the overrides as the same.
 *
 * The one cache behind {@link useStableBundle} and {@link useSettledBundle}, so the comparison of
 * the language and of the source is written once for both.
 */
const useHeldBundle = <TOverrides, TResolved>(
  language: MapLanguage,
  overrides: TOverrides | undefined,
  source: unknown,
  resolve: (language: MapLanguage, overrides: TOverrides | undefined) => TResolved,
  same: (left: unknown, right: unknown) => boolean,
): TResolved => {
  const cache = useRef<{
    input: TOverrides | undefined;
    language: MapLanguage;
    output: TResolved;
    source: unknown;
  } | null>(null);
  const cached = cache.current;

  // The language and the source are compared too, and by identity, because they select the BASE
  // rather than a patch: two renders whose overrides are equal still resolve to different copy
  // across a language switch, or once the translations handed over change, and a cache keyed on
  // the overrides alone would keep serving the old one.
  if (
    cached !== null &&
    cached.language === language &&
    cached.source === source &&
    same(cached.input, overrides)
  ) {
    return cached.output;
  }

  const output = resolve(language, overrides);
  cache.current = { input: overrides, language, output, source };

  return output;
};

/**
 * useStableBundle resolves a copy bundle, and keeps the SAME object while the overrides say the
 * same thing.
 *
 * The case it exists for is the one the README documents: overrides written as an object literal
 * in the JSX. That literal is a new object on every render of the component holding the provider,
 * so an identity-keyed memo misses every time, the context value is rebuilt, and every element
 * under it re-renders, through a pan, on every frame.
 *
 * The cache is written during render, which is safe here precisely because the value is a pure
 * function of the input: a render that finds it filled returns something equal to what a fresh
 * resolve would produce, so a double-invoked render cannot observe a difference. The identity is
 * the only thing that changes, and the identity is the point.
 *
 * Generic over the bundle rather than written twice, because the two bundles differ only in what
 * they resolve THROUGH. A second copy of this would be a second place for the language comparison
 * to be forgotten, and forgetting it does not throw: it serves the previous language's words
 * after a switch.
 *
 * @param language The language the bundle is resolved for. A different one resolves again,
 *   whatever the overrides say.
 * @param overrides The overrides as the render wrote them, compared through
 *   {@link sameOverrides}.
 * @param resolve Resolves the bundle, called only when the language, what the overrides say or
 *   the function itself has changed. A resolver that closes over the translations a host handed
 *   over is held for as long as they stand, so a new set of translations resolves again.
 * @returns One object across the renders whose language, overrides and resolver say the same
 *   thing.
 */
export const useStableBundle = <TOverrides, TResolved>(
  language: MapLanguage,
  overrides: TOverrides | undefined,
  resolve: (language: MapLanguage, overrides: TOverrides | undefined) => TResolved,
): TResolved => useHeldBundle(language, overrides, resolve, resolve, sameOverrides);

/**
 * useSettledBundle answers the bundle of the first render that worded what this one words, for
 * the readers that call no formatter.
 *
 * `following` is what {@link useStableBundle} resolved for the same language and overrides: a
 * new bundle whenever a formatter among the overrides is a new function, which one written in
 * the JSX is at every render. The settled bundle is that bundle, held for as long as
 * {@link sameWording} holds. So it is `following` itself until a formatter is restated, and
 * from then on it differs in its formatters alone: it keeps those of the render it was held
 * from. It is handed to a reader that calls none, which renders for no restated formatter, and
 * a reader that calls one is handed `following`.
 *
 * @param language The language `following` was resolved for.
 * @param overrides The overrides as the render wrote them.
 * @param following The bundle resolved for this render.
 * @param source What `following` was resolved through, compared by identity: a new one settles
 *   again whatever the overrides word.
 * @returns One object across the renders whose overrides word the same thing in one language,
 *   through one source.
 */
export const useSettledBundle = <TOverrides, TResolved>(
  language: MapLanguage,
  overrides: TOverrides | undefined,
  following: TResolved,
  source: unknown,
): TResolved => useHeldBundle(language, overrides, source, () => following, sameWording);
