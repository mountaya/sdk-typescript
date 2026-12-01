// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { type GlyphOption, GlyphPickerGrid, type GlyphPickerGridProps } from "./GlyphPickerGrid.js";

/**
 * A picker of glyph cards: one card per option, one of them chosen, and a pick reported by the
 * option's own value.
 */

afterEach(cleanup);

const options: readonly GlyphOption[] = [
  { glyph: "ascent", label: "Steepest first", value: "steep" },
  { glyph: "descent", label: "Gentlest first", value: "gentle" },
  { glyph: "itinerary", label: "As drawn", value: "drawn" },
];

const mount = (props: Partial<GlyphPickerGridProps> = {}) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <GlyphPickerGrid
          cols={3}
          kindSlug="order"
          onChange={() => {}}
          options={options}
          value="gentle"
          {...props}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

const card = (value: string): HTMLElement => screen.getByTestId(`picker-card-order-${value}`);

test("draws one card per option, under a test id built from the kind and the value, in order", () => {
  const { container } = mount();

  expect(
    [...container.querySelectorAll("[data-testid^='picker-card-']")].map((node) =>
      node.getAttribute("data-testid"),
    ),
  ).toEqual(["picker-card-order-steep", "picker-card-order-gentle", "picker-card-order-drawn"]);
  expect(card("steep").textContent).toContain("Steepest first");
  expect(card("steep").querySelector("svg")).not.toBeNull();
});

test("the card of the selected value is the checked radio, and no other is", () => {
  mount({ value: "drawn" });

  expect(options.map(({ value }) => [value, card(value).getAttribute("aria-checked")])).toEqual([
    ["steep", "false"],
    ["gentle", "false"],
    ["drawn", "true"],
  ]);
});

test("a pick reports the option's own value, as it was handed", () => {
  const onChange = vi.fn();
  mount({ onChange });

  fireEvent.click(card("steep"));

  expect(onChange).toHaveBeenCalledExactlyOnceWith("steep");
});

test("a value that matches no option checks no card", () => {
  mount({ value: "unknown" });

  expect(options.map(({ value }) => card(value).getAttribute("aria-checked"))).toEqual([
    "false",
    "false",
    "false",
  ]);
});

test("locked disables every card, and a press reports nothing", () => {
  const onChange = vi.fn();
  mount({ locked: true, onChange });

  for (const { value } of options) {
    expect(card(value).hasAttribute("disabled")).toBe(true);
    expect(card(value).getAttribute("data-locked")).toBe("true");
    fireEvent.click(card(value));
  }

  expect(onChange).not.toHaveBeenCalled();
});

test("an unlocked grid marks no card locked", () => {
  mount();

  expect(options.map(({ value }) => card(value).hasAttribute("data-locked"))).toEqual([
    false,
    false,
    false,
  ]);
});
