// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from "vite-plus/test";

import { showsFocus } from "./shownFocus.js";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A control with a tab stop, attached to the document. */
const tabStop = (): HTMLElement => {
  const control = document.createElement("div");
  control.tabIndex = 0;
  document.body.append(control);

  return control;
};

test("no element shows no focus", () => {
  expect(showsFocus(null)).toBe(false);
});

test("an element that holds no focus shows none", () => {
  expect(showsFocus(tabStop())).toBe(false);
});

test("the answer is the browser's own for :focus-visible, whatever holds the plain focus", () => {
  // happy-dom answers the selector for every focused element. A browser answers no once a
  // pointer press made the focus, which the stand-in states.
  const control = tabStop();
  control.focus();

  expect(showsFocus(control)).toBe(true);

  const matches = vi.spyOn(control, "matches").mockReturnValue(false);

  expect(showsFocus(control)).toBe(false);
  expect(matches).toHaveBeenCalledWith(":focus-visible");
});
