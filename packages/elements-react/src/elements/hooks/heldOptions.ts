import { useRef } from "react";

import { sameMembers } from "../rules/sameMembers.js";

/**
 * useHeld answers `value`, or the value an earlier render answered while the two state the
 * same members down to `depth` levels.
 *
 * The ref is written during render, which is safe for this one answer: whatever it holds is
 * equal by members to the value of the render that reads it, so a value kept from a render
 * React threw away states exactly what the committed one does.
 */
const useHeld = <T>(value: T, depth: number): T => {
  const held = useRef(value);

  if (!sameMembers(held.current, value, depth)) {
    held.current = value;
  }

  return held.current;
};

/**
 * useHeldOptions holds an options object a host writes inline at its first identity while its
 * members stay the same, so a part memoized on it is skipped at a host render that changed
 * nothing.
 *
 * Members are compared three levels down: `{ mode: "slope", stops: [{ at, color }] }` written
 * inline holds, and so does a list of such objects. A value that is no object is compared by
 * `Object.is`.
 */
export const useHeldOptions = <T>(value: T): T => useHeld(value, 3);

/**
 * useHeldList holds a list at its first identity while it holds the same entries, by identity,
 * in the same order: a new array of the same legs is the same chain.
 */
export const useHeldList = <T>(list: readonly T[] | undefined): readonly T[] | undefined =>
  useHeld(list, 1);
