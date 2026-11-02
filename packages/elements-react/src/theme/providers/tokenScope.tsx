import { createContext, type ReactNode, use, useMemo } from "react";

import { useMountayaTokens } from "../../headless/providers/MountayaElementsProvider.js";
import type { ElementStyle } from "../../rules/elementStyle.js";

/** Whether an element above already carries the provider's tokens. False with none above. */
const TokenScopeContext = createContext(false);

/** ElementTokenScopeProps are the tree drawn under an element that carries the tokens. */
interface ElementTokenScopeProps {
  readonly children: ReactNode;
}

/**
 * ElementTokenScope marks what it wraps as drawn under an element that carries the provider's
 * tokens: an element root, or the outermost control, panel or part of a tree with no root.
 *
 * The stylesheet says the same thing with a `:not()`. An element inside a root reads that
 * root's token block, and one inside another of the family reads the outer one's, so only the
 * outermost assigns itself a block. This is that rule for the half the sheet cannot write: the
 * tokens a host hands `MountayaElementsProvider`, which reach the page as an inline style.
 * Written again one level down, the provider's value would shadow a token the host set on the
 * outer element's own `style`.
 *
 * It renders no element of its own.
 */
export const ElementTokenScope = ({ children }: ElementTokenScopeProps) => (
  <TokenScopeContext value={true}>{children}</TokenScopeContext>
);

/**
 * useMountayaTokenStyle answers the inline style a control, a panel or a part writes on its
 * outermost element: the provider's tokens under the caller's `style` where no element of the
 * family stands above it, and the caller's `style` as given otherwise.
 *
 * An element root does not call it. A root assigns its own block whatever stands above it, so
 * it merges `useMountayaTokens` at every mount. Both wrap what they draw in
 * {@link ElementTokenScope}.
 *
 * The order is the roots': a per-element `style` outranks a provider-level token.
 *
 * @param style The caller's `style` for the element.
 * @returns `style` itself where an element above carries the tokens, and where the provider
 *   set none, so an element is handed a new object only when there is something to merge. The
 *   merged style otherwise, one object for as long as the tokens and `style` are.
 */
export const useMountayaTokenStyle = (
  style: ElementStyle | undefined,
): ElementStyle | undefined => {
  const scoped = use(TokenScopeContext);
  const tokens = useMountayaTokens();

  return useMemo(
    () => (scoped || Object.keys(tokens).length === 0 ? style : { ...tokens, ...style }),
    [scoped, style, tokens],
  );
};
