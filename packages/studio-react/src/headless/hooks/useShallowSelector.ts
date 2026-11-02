/**
 * Reading SEVERAL slots of a store in one subscription.
 *
 * Every store hook here compares with `Object.is`, which makes a selector that builds an object
 * render its component again on every write anywhere in the store: the object is a fresh
 * allocation each time, so it never equals the last one. That is `Object.is` doing what it
 * says, and the studio's own `select*` helpers avoid it by reading a single slot.
 *
 * A surface that needs several slots has two honest options: one call per slot, or one call
 * whose result is compared by members instead of by identity. This is the second, and it is a
 * SELECTOR wrapper rather than a hook over a particular store so that one implementation serves
 * `useUiStore`, `useStoreSlice` and `useStudioStore` alike.
 *
 * It lives here rather than in `@mountaya/elements` because comparing the LAST result against
 * the next one is a React-render-cycle idea; the store underneath has no notion of a previous
 * render. And it exists at all rather than `zustand/react/shallow`'s `useShallow` because
 * reaching for that entry puts a second copy of zustand's React half in a consumer's bundle for
 * a memo this short.
 */

import { useCallback, useRef } from "react";

/**
 * isKeyed tells an array or a plain object, whose members are its own enumerable keys, from
 * every other object.
 */
const isKeyed = (value: object): value is Readonly<Record<string, unknown>> => {
  if (Array.isArray(value)) {
    return true;
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

/**
 * shallowEqual compares two selector results one level deep.
 *
 * An array or a plain object is compared by its own enumerable keys, `Object.is` per member:
 * an array falls out of that walk by its indices, which is what a selector returning a filtered
 * list needs. A `Map` is compared by its size and its entries, a `Set` by its size and its
 * members, and a `Date` by its instant. Anything nested is compared by identity, deliberately:
 * a store hands back the same array or record until a write replaces it, so identity IS the
 * change signal one level down, and a deep walk would spend real time proving that on every
 * notification.
 *
 * Every other object (a class instance, a regular expression) is equal to itself alone. Its
 * state lives in no enumerable key, so a walk over keys would call any two of them equal and
 * hand back the first answer for the life of the hook.
 */
const shallowEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false;
  }

  if (a instanceof Map || b instanceof Map) {
    return (
      a instanceof Map &&
      b instanceof Map &&
      a.size === b.size &&
      [...a].every(([key, member]) => b.has(key) && Object.is(member, b.get(key)))
    );
  }

  if (a instanceof Set || b instanceof Set) {
    return (
      a instanceof Set &&
      b instanceof Set &&
      a.size === b.size &&
      [...a].every((member) => b.has(member))
    );
  }

  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  }

  if (!isKeyed(a) || !isKeyed(b) || Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }

  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) {
    return false;
  }

  return keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
};

/**
 * useShallowSelector wraps a selector so its result is compared by members rather than by
 * identity.
 *
 * The wrapped selector may build a fresh object per call (that is the point), and the memo
 * below hands back the previous one whenever the members match, so the `Object.is` inside
 * `useSyncExternalStore` sees no change and the component sits still. An array, a plain object,
 * a `Map` and a `Set` are compared by their members, and a `Date` by its instant. Any other
 * object is compared by identity, so a selector that builds one per call (a class instance)
 * never settles, and React refuses it as it refuses an allocating selector with no wrapper.
 *
 * The selector still runs on every notification, so it must stay cheap: read slots, do not
 * compute. Sorting a list or deriving a total inside one turns every write in the store into
 * that work, and the result will not be shallow-equal anyway.
 *
 * @param selector - The selector to wrap, which may be written inline.
 * @returns The wrapped selector, to hand to `useUiStore`, `useStoreSlice` or `useStudioStore`.
 *
 * @example
 * ```tsx
 * const { agentDriving, locating } = useUiStore(
 *   useShallowSelector((state) => ({ agentDriving: state.agentDriving, locating: state.locating })),
 * );
 * ```
 */
export const useShallowSelector = <TState, TSlice>(
  selector: (state: TState) => TSlice,
): ((state: TState) => TSlice) => {
  // The last result, kept across renders so the comparison has something to compare against.
  // A ref rather than state: writing it must not itself schedule a render, and the value is
  // only ever read from inside the selector React is already calling.
  const previous = useRef<{ value: TSlice } | null>(null);

  return useCallback(
    (state: TState): TSlice => {
      const next = selector(state);

      if (previous.current !== null && shallowEqual(previous.current.value, next)) {
        return previous.current.value;
      }

      previous.current = { value: next };

      return next;
    },
    // The caller's selector is almost always an inline arrow, so a fresh identity every render
    // is the norm; depending on it would rebuild this wrapper each time. That is harmless: the
    // ref, not the callback, is what carries the memo across renders.
    [selector],
  );
};
