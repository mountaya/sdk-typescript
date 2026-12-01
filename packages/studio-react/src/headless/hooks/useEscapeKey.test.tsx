import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { useEscapeKey } from "./useEscapeKey.js";

afterEach(cleanup);

/** pressKey dispatches a window keydown the way the browser would. */
const pressKey = (key: string): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { cancelable: true, key });
  window.dispatchEvent(event);

  return event;
};

test("runs the handler when Escape is pressed", () => {
  const handler = vi.fn();
  renderHook(() => useEscapeKey(handler));

  pressKey("Escape");

  expect(handler).toHaveBeenCalledTimes(1);
});

test("ignores keys other than Escape", () => {
  const handler = vi.fn();
  renderHook(() => useEscapeKey(handler));

  pressKey("Enter");
  pressKey("a");

  expect(handler).not.toHaveBeenCalled();
});

test("passes the event so the handler can preventDefault", () => {
  renderHook(() => useEscapeKey((event) => event.preventDefault()));

  const event = pressKey("Escape");

  expect(event.defaultPrevented).toBe(true);
});

test("removes the listener on unmount", () => {
  const handler = vi.fn();
  const { unmount } = renderHook(() => useEscapeKey(handler));

  unmount();
  pressKey("Escape");

  expect(handler).not.toHaveBeenCalled();
});

test("does not listen while disabled", () => {
  const handler = vi.fn();
  renderHook(() => useEscapeKey(handler, false));

  pressKey("Escape");

  expect(handler).not.toHaveBeenCalled();
});

test("stops listening when enabled flips to false", () => {
  const handler = vi.fn();
  const { rerender } = renderHook(({ enabled }) => useEscapeKey(handler, enabled), {
    initialProps: { enabled: true },
  });

  pressKey("Escape");
  rerender({ enabled: false });
  pressKey("Escape");

  // The first press fired while enabled; flipping to disabled detaches the
  // listener, so the second press does not.
  expect(handler).toHaveBeenCalledTimes(1);
});

test("reads the latest handler without re-subscribing", () => {
  const first = vi.fn();
  const second = vi.fn();
  const { rerender } = renderHook(({ handler }) => useEscapeKey(handler), {
    initialProps: { handler: first },
  });

  rerender({ handler: second });
  pressKey("Escape");

  // The ref carries the latest handler, so the second one fires even though the
  // listener attached once with the first.
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
});

test("an Escape that cancels a composition runs no handler", () => {
  // An input method cancels its composition with Escape, which dismisses nothing else.
  const handler = vi.fn();
  renderHook(() => useEscapeKey(handler));

  window.dispatchEvent(new KeyboardEvent("keydown", { isComposing: true, key: "Escape" }));
  // Safari delivers the press after the composition ended, under the input method's key code.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229 }));

  expect(handler).not.toHaveBeenCalled();
});
