import type { ReactNode } from "react";

/**
 * drawsNothing reports whether React draws nothing for a node a host states.
 *
 * A seam member typed as a node admits more spellings of "nothing" than `null`: a host that
 * writes `showNotice && <Card />` states `false`, and one that reads an unset word states the
 * empty string. React draws none of them, so a surface that decides whether to open on a host's
 * node and the body that draws the node ask this one rule, and the two never disagree.
 *
 * A number is drawn, zero included. A list draws nothing where none of its members draws
 * anything, so a host that states a filtered list of nodes is read as it renders. An element is
 * drawn as far as this rule can tell: what its component returns is known only once React
 * renders it.
 *
 * @param node - The node the host states.
 * @returns True for `null`, `undefined`, a boolean, the empty string and a list of those.
 */
export const drawsNothing = (node: ReactNode): boolean =>
  node === null ||
  node === undefined ||
  typeof node === "boolean" ||
  node === "" ||
  (Array.isArray(node) && node.every(drawsNothing));
