import type { ReactNode } from "react";

/**
 * isEmptySlot reports whether a slot was handed one of React's empty values: `undefined`, `null`
 * or a boolean.
 *
 * A slot filled by a condition (`toolbar={canExport && <Export />}`) hands `false` when the
 * condition fails, and React draws nothing for it. A wrapper mounted for every value but
 * `undefined` then draws an empty box around that nothing, so a component tests its slot here
 * before it mounts the element that holds it.
 */
export const isEmptySlot = (node: ReactNode): boolean =>
  node === undefined || node === null || typeof node === "boolean";
