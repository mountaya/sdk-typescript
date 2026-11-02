import { useRef } from "react";

import { sameOverrides } from "./useStableBundle.js";

/**
 * useHeldByContent answers the value of an earlier render for as long as `value` states the same
 * thing, compared through {@link sameOverrides}.
 *
 * It holds a prop a host writes inline, an object that is new at each of its renders, so that a
 * memo keyed on it moves only when its content does. The cache is written during render, which is
 * safe because the answer is `value` itself or an earlier value equal to it: a render React
 * discards leaves a cache whose answer equals what a fresh render computes.
 *
 * @param value A tree of plain objects and arrays. Any other value in it, a function or an
 *   instance of a class, is compared by identity.
 * @returns `value`, or the earlier value it equals.
 */
export const useHeldByContent = <T>(value: T): T => {
  const held = useRef(value);

  if (!sameOverrides(held.current, value)) {
    held.current = value;
  }

  return held.current;
};
