import type { FocusEvent } from "react";

/**
 * focusLeaves answers whether a blur inside an element takes focus out of it: to nothing, or to
 * an element it does not contain. A table reads it on its body, so focus moving from one row to
 * the next keeps a row lit and focus leaving the rows clears it, as a pointer leaving does.
 */
export const focusLeaves = (event: FocusEvent<HTMLElement>): boolean => {
  const next = event.relatedTarget;

  return !(next instanceof Node && event.currentTarget.contains(next));
};
