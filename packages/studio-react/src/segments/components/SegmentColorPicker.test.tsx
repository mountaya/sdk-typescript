// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { SegmentColorPicker } from "./SegmentColorPicker.js";

afterEach(cleanup);

// Mantine's color-field widgets read matchMedia; happy-dom omits it.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

/**
 * HarnessProps mirror the picker's public props so a test can drive the value and spy on
 * both change handlers.
 */
interface HarnessProps {
  onChange: (color: string) => void;
  onChangeEnd: (color: string) => void;
  value: string;
}

// treeFor is reused for render and rerender so a value change flows through the same tree.
// No strings provider: the field's accessible name is the package's own default, which is
// what a consumer who supplies no override actually gets.
const treeFor = (props: HarnessProps) => (
  <MantineProvider env="test">
    <SegmentColorPicker {...props} />
  </MantineProvider>
);

// hexInput reads back the hex field by its accessible label.
const hexInput = () => screen.getByLabelText("Hex color") as HTMLInputElement;

// renderPicker mounts the picker with spyable handlers, defaulting either handler to a
// throwaway spy when a test does not assert on it.
const renderPicker = (
  value: string,
  handlers: Partial<Pick<HarnessProps, "onChange" | "onChangeEnd">> = {},
) =>
  render(
    treeFor({
      onChange: handlers.onChange ?? vi.fn(),
      onChangeEnd: handlers.onChangeEnd ?? vi.fn(),
      value,
    }),
  );

test("shows the current value in the hex field with a color-swatch preview", () => {
  const { container } = renderPicker("#40c057");

  expect(hexInput().value).toBe("#40c057");

  // The hex field's left section carries a ColorSwatch previewing the live color next to
  // the text; the palette swatches live in a separate picker subtree.
  const preview = container.querySelector("[data-position='left'] [class*='ColorSwatch']");
  expect(preview).toBeTruthy();
});

test("previews a typed hex via onChange and persists once on blur via onChangeEnd", () => {
  const onChange = vi.fn();
  const onChangeEnd = vi.fn();
  renderPicker("#40c057", { onChange, onChangeEnd });

  fireEvent.change(hexInput(), { target: { value: "#228be6" } });
  expect(onChange).toHaveBeenCalledWith("#228be6");

  fireEvent.blur(hexInput());
  expect(onChangeEnd).toHaveBeenCalledTimes(1);
  expect(onChangeEnd).toHaveBeenCalledWith("#228be6");
});

test("persists a typed hex via onChangeEnd when Enter is pressed", () => {
  const onChangeEnd = vi.fn();
  renderPicker("#40c057", { onChangeEnd });

  fireEvent.change(hexInput(), { target: { value: "#228be6" } });
  fireEvent.keyDown(hexInput(), { key: "Enter" });

  expect(onChangeEnd).toHaveBeenCalledTimes(1);
  expect(onChangeEnd).toHaveBeenCalledWith("#228be6");
});

test("keeps an incomplete hex local and reverts the field to the live value on blur", () => {
  const onChange = vi.fn();
  const onChangeEnd = vi.fn();
  renderPicker("#40c057", { onChange, onChangeEnd });

  fireEvent.change(hexInput(), { target: { value: "#12" } });
  expect(hexInput().value).toBe("#12");
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.blur(hexInput());
  expect(onChangeEnd).not.toHaveBeenCalled();
  expect(hexInput().value).toBe("#40c057");
});

test("constrains the field to a leading-# hex, dropping other characters and extra digits", () => {
  const onChange = vi.fn();
  renderPicker("#40c057", { onChange });

  // A body pasted without a "#", with mixed case and a trailing extra byte, lands as a
  // single leading "#" plus at most six hex digits; a complete hex previews lowercased.
  fireEvent.change(hexInput(), { target: { value: "40C057ff" } });
  expect(hexInput().value).toBe("#40C057");
  expect(onChange).toHaveBeenCalledWith("#40c057");

  // Non-hex characters drop out entirely, leaving a bare "#": incomplete, so no preview.
  onChange.mockClear();
  fireEvent.change(hexInput(), { target: { value: "xyz" } });
  expect(hexInput().value).toBe("#");
  expect(onChange).not.toHaveBeenCalled();
});

test("re-seeds the field when a picker-driven value change arrives", () => {
  const props: HarnessProps = { onChange: vi.fn(), onChangeEnd: vi.fn(), value: "#40c057" };
  const { rerender } = render(treeFor(props));

  expect(hexInput().value).toBe("#40c057");

  // A drag or swatch click moves the controlled value; the field mirrors it.
  rerender(treeFor({ ...props, value: "#e64980" }));
  expect(hexInput().value).toBe("#e64980");
});

test("a hex field that is only visited writes nothing", () => {
  // The field is seeded with the colour it opened on, which always parses. Reading it and
  // leaving is not a choice of that colour: for a segment that follows its activity's colour
  // the seed is a placeholder, and a write would make the placeholder the segment's own.
  const onChangeEnd = vi.fn();
  renderPicker("#868e96", { onChangeEnd });

  hexInput().focus();
  fireEvent.blur(hexInput());
  fireEvent.keyDown(hexInput(), { key: "Enter" });

  expect(onChangeEnd).not.toHaveBeenCalled();
});

test("a hex typed and then typed back to the colour the field opened on writes nothing", () => {
  const onChangeEnd = vi.fn();
  const props: HarnessProps = { onChange: vi.fn(), onChangeEnd, value: "#40c057" };
  const { rerender } = render(treeFor(props));

  fireEvent.change(hexInput(), { target: { value: "#228be6" } });
  rerender(treeFor({ ...props, value: "#228be6" }));
  fireEvent.change(hexInput(), { target: { value: "#40C057" } });
  rerender(treeFor({ ...props, value: "#40c057" }));
  fireEvent.blur(hexInput());

  expect(onChangeEnd).not.toHaveBeenCalled();
});

test("Enter and the blur that follows it write the typed colour once", () => {
  const onChangeEnd = vi.fn();
  const props: HarnessProps = { onChange: vi.fn(), onChangeEnd, value: "#40c057" };
  const { rerender } = render(treeFor(props));

  fireEvent.change(hexInput(), { target: { value: "#228be6" } });
  rerender(treeFor({ ...props, value: "#228be6" }));
  fireEvent.keyDown(hexInput(), { key: "Enter" });
  fireEvent.blur(hexInput());

  expect(onChangeEnd).toHaveBeenCalledTimes(1);
  expect(onChangeEnd).toHaveBeenCalledWith("#228be6");
});
