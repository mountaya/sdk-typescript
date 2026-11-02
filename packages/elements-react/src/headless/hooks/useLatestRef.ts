import { type RefObject, useInsertionEffect, useRef } from "react";

/**
 * useLatestRef mirrors `value` into a ref as each render commits, so a closure built once (a
 * listener attached at mount, a subscription's observer, a handler handed to something
 * long-lived) reads the current value at call time instead of the one captured on the render
 * that built it. Without it, those closures have to be rebuilt whenever the value changes, and
 * rebuilding one means tearing down the live thing it was attached to.
 *
 * The write happens in an insertion effect, as the render commits and before any layout effect
 * runs or the browser dispatches an event against the new UI. A render React throws away (a
 * transition that suspends, a render that is retried) therefore leaves the value of the UI on
 * screen, which is the one a handler fired against that UI acts on.
 *
 * The ref is read where a handler or an effect fires, never while rendering: during a render it
 * still holds the value of the last commit.
 *
 * The returned ref keeps one identity for the component's life, so a memoized callback that
 * reads it needs no dependency on the value itself.
 *
 * @example
 * ```tsx
 * import { useLatestRef } from "@mountaya/elements-react/headless";
 * import { useEffect } from "react";
 *
 * const useWindowResize = (onResize: () => void): void => {
 *   const latest = useLatestRef(onResize);
 *
 *   useEffect(() => {
 *     const listener = (): void => latest.current();
 *     window.addEventListener("resize", listener);
 *
 *     return () => window.removeEventListener("resize", listener);
 *   }, [latest]);
 * };
 * ```
 */
export const useLatestRef = <T>(value: T): RefObject<T> => {
  const ref = useRef(value);

  useInsertionEffect(() => {
    ref.current = value;
  });

  return ref;
};
