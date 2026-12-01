// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { ZoneRangeInput } from "./ZoneRangeInput.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's SegmentedControl FloatingIndicator reads matchMedia + ResizeObserver at
// mount; happy-dom provides neither.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderInput = (props: Partial<Parameters<typeof ZoneRangeInput>[0]> = {}) => {
  const onChange = vi.fn();
  const onRangeTypeChange = vi.fn();

  render(
    <MountayaElementsProvider>
      <MantineProvider>
        <ZoneRangeInput
          length="metric"
          onChange={onChange}
          onRangeTypeChange={onRangeTypeChange}
          range={1800}
          rangeType="time"
          {...props}
        />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  return { onChange, onRangeTypeChange };
};

const field = (): HTMLInputElement =>
  screen.getByRole("textbox", { name: /Within/ }) as HTMLInputElement;

const unit = (name: string): HTMLInputElement =>
  screen.getByRole("radio", { name }) as HTMLInputElement;

test("the field shows the budget in the reader's unit, never the wire's", () => {
  renderInput({ range: 1800 });

  // 1800 seconds is a budget nobody states in seconds.
  expect(field().value).toBe("30");
});

test("the unit that is on is the one the number is read in", () => {
  renderInput({ range: 1800, rangeType: "time" });

  expect(unit("min").checked).toBe(true);
  expect(unit("km").checked).toBe(false);
});

test("choosing the other unit reports the measure, since the unit IS the measure", () => {
  const { onRangeTypeChange } = renderInput({ range: 1800, rangeType: "time" });

  fireEvent.click(unit("km"));

  expect(onRangeTypeChange).toHaveBeenCalledWith("distance");
});

test("the distance unit is the reader's own, so an imperial reader is offered miles", () => {
  renderInput({ length: "imperial", range: 1800, rangeType: "time" });

  expect(unit("mi")).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "km" })).toBeNull();
});

test("the unit control is named, so the radios are not two bare abbreviations", () => {
  renderInput();

  // Input.Wrapper's label binds to the number input, so the pair beside it carries
  // its own name rather than borrowing one.
  expect(screen.getByRole("radiogroup", { name: "Measure by" })).toBeTruthy();
});

test("a distance budget converts through the reader's own unit in both directions", () => {
  const { onChange } = renderInput({ range: 5000, rangeType: "distance" });

  expect(field().value).toBe("5");

  fireEvent.change(field(), { target: { value: "8" } });

  expect(onChange).toHaveBeenCalledWith(8000);
});

test("clearing the field reports nothing, so the last computable budget stands", () => {
  const { onChange } = renderInput();

  // The budget is required and a non-positive one has no polygon, so an empty field
  // is a keystroke on the way to a number rather than a value to act on.
  fireEvent.change(field(), { target: { value: "" } });

  expect(onChange).not.toHaveBeenCalled();
});

test.each(["0", "0.", "."])(
  "a budget of %s on the way to another reports nothing, so the last computable one stands",
  (typed) => {
    // No polygon is reached within nothing, and a separator alone is no number. Each is a key on
    // the way to a budget, as the emptied field is.
    const { onChange } = renderInput({ range: 1800, rangeType: "time" });

    fireEvent.change(field(), { target: { value: typed } });

    expect(onChange).not.toHaveBeenCalled();
  },
);

test("a budget typed past its zero is reported once it is one, and the field keeps each key", () => {
  const { onChange } = renderInput({ range: 1800, rangeType: "time" });

  fireEvent.change(field(), { target: { value: "0" } });
  expect(field().value).toBe("0");

  fireEvent.change(field(), { target: { value: "0." } });
  expect(field().value).toBe("0.");
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.change(field(), { target: { value: "0.5" } });

  expect(field().value).toBe("0.5");
  expect(onChange).toHaveBeenLastCalledWith(30);
});
