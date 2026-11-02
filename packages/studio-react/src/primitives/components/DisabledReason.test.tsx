// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { DisabledReason } from "./DisabledReason.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * renderItem mounts a disabled control carrying its reason, the exact shape every
 * disabled menu verb uses: the verb's own label, then the sentence inside it.
 */
const renderItem = (reason: string) =>
  render(
    <MantineProvider>
      <button disabled type="button">
        Split segment
        <DisabledReason>{reason}</DisabledReason>
      </button>
    </MantineProvider>,
  );

test("the reason lands in the control's accessible name", () => {
  renderItem("Finish or cancel your current edit first.");

  // This is the whole point: a disabled control is dropped from the tab order and a
  // Tooltip only exists once something hovers it, so without this a keyboard or
  // screen-reader user meets a dimmed row that never says why. Browsing the menu, they
  // hear the verb and the reason together. The reason opens on a space inside a parenthesis, so
  // the name reads the same whether a name computation spaces the hidden text from the verb or
  // not.
  expect(
    screen.getByRole("button", {
      name: "Split segment (Finish or cancel your current edit first.)",
    }),
  ).toBeTruthy();
});

test("the reason is visually hidden, not laid out beside the verb", () => {
  const { container } = renderItem("Finish or cancel your current edit first.");

  // It is the same sentence the Tooltip already shows a pointer user, so painting it
  // inside the item too would say the rule twice and blow out every menu's width.
  const hidden = container.querySelector('[class*="VisuallyHidden"], [class*="visuallyHidden"]');
  expect(hidden?.textContent).toBe(" (Finish or cancel your current edit first.)");
});

test("it adds no disabled state and no tab stop of its own", () => {
  const { container } = renderItem("Only the first or last segment can be deleted.");

  // Its JSDoc promises it changes NEITHER: the control refuses exactly as a disabled control
  // does, only not silently. A `disabled` or a `tabindex` emitted here would either double the
  // refusal or hand back a focus stop the menu deliberately does not offer.
  const reason = container.querySelector("button > span") as HTMLElement;
  expect(reason.hasAttribute("disabled")).toBe(false);
  expect(reason.hasAttribute("tabindex")).toBe(false);
  expect(reason.hasAttribute("aria-hidden")).toBe(false);
});
