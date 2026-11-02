import { useEffect } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";

import { pressedInComposition } from "../rules/inputMethod.js";

/**
 * useEscapeKey runs `handler` whenever the Escape key is pressed, for as long as `enabled` is
 * true.
 *
 * The listener sits on `window`, not a focused element, so the key reaches the handler even when
 * focus is captured by the map canvas, a panorama, or a text input: Escape is treated as a global
 * dismiss, never swallowed by a typing context (the reason this hook does not use Mantine's
 * `useHotkeys`, which ignores input and textarea focus). An Escape pressed inside an input
 * method's composition is the one exception: it cancels the composition and runs no handler.
 *
 * The latest `handler` is read through a ref, so a caller need not memoize it, while the listener
 * attaches once and detaches on unmount or when `enabled` flips false.
 *
 * @param handler - Runs with the keydown event, so it can `preventDefault`.
 * @param enabled - Whether the listener is attached.
 */
export const useEscapeKey = (handler: (event: KeyboardEvent) => void, enabled = true): void => {
  const handlerRef = useLatestRef(handler);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !pressedInComposition(event)) {
        handlerRef.current(event);
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled, handlerRef]);
};
