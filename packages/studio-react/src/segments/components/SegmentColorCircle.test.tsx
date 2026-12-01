// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

// The real color picker is code-split and pulls in Mantine's color-field widgets;
// stub it with a button that fires onChangeEnd so the circle's recolor wiring is
// tested without driving the picker internals.
vi.mock("./SegmentColorPicker.js", () => ({
  SegmentColorPicker: ({ onChangeEnd }: { onChangeEnd: (color: string) => void }) => (
    <button onClick={() => onChangeEnd("#228be6")} type="button">
      pick blue
    </button>
  ),
}));

const { SegmentColorCircle } = await import("./SegmentColorCircle.js");

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Popover reads matchMedia; happy-dom omits it.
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

test("opening the circle and choosing a color calls onRecolor with the chosen hex", async () => {
  const onRecolor = vi.fn();

  render(
    <MantineProvider>
      <SegmentColorCircle color="#fa5252" label="Change segment color" onRecolor={onRecolor} />
    </MantineProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Change segment color" }));

  const pick = await screen.findByText("pick blue");
  fireEvent.click(pick);

  await waitFor(() => expect(onRecolor).toHaveBeenCalledWith("#228be6"));
});

test("the swatch renders at the compact 28px circle size", () => {
  const { container } = render(
    <MantineProvider>
      <SegmentColorCircle color="#fa5252" label="Change segment color" onRecolor={vi.fn()} />
    </MantineProvider>,
  );

  // The circle spans the row's two lines without crowding them: ColorSwatch sizes
  // its disk through the --cs-size var, and a 28px size resolves to 1.75rem
  // (28 / 16) through Mantine's rem scale.
  const swatch = container.querySelector('[class*="ColorSwatch"]') as HTMLElement;
  expect(swatch).toBeTruthy();
  expect(swatch.getAttribute("style")).toContain("--cs-size: calc(1.75rem");
});

test("disabled: the swatch is aria-disabled and clicking it never opens the recolor popover", () => {
  const onRecolor = vi.fn();
  render(
    <MantineProvider>
      <SegmentColorCircle
        color="#fa5252"
        disabled
        label="Change segment color"
        onRecolor={onRecolor}
      />
    </MantineProvider>,
  );

  const button = screen.getByRole("button", { name: "Change segment color" });
  expect(button.getAttribute("aria-disabled")).toBe("true");

  // Clicking the inert swatch opens no popover, so the stubbed picker never mounts and
  // no recolor can be dispatched.
  fireEvent.click(button);
  expect(screen.queryByText("pick blue")).toBeNull();
  expect(onRecolor).not.toHaveBeenCalled();
});

test("Escape dismisses the open picker without recolouring", async () => {
  // Same gesture and same defect as the waypoint disk: Mantine's own `closeOnEscape` never sees
  // the key while focus is still on the swatch that opened the popover. Escape here DISMISSES
  // rather than reverts: a swatch click has already persisted through `onChangeEnd`, so there
  // is no uncommitted draft to throw away, and pressing it without touching the picker writes
  // nothing at all.
  const onRecolor = vi.fn();

  render(
    <MantineProvider>
      <SegmentColorCircle color="#fa5252" label="Change segment color" onRecolor={onRecolor} />
    </MantineProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Change segment color" }));
  expect(await screen.findByText("pick blue")).toBeTruthy();

  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
  });

  await waitFor(() => expect(screen.queryByText("pick blue")).toBeNull());
  expect(onRecolor).not.toHaveBeenCalled();
});

test("a control that goes disabled closes its picker, which stays closed once it is live again", async () => {
  // A collaborator takes the segment's lock while the picker is open. The picker goes with
  // the control, and the lock's release reopens nothing the reader did not ask for.
  const circle = (disabled: boolean) => (
    <MantineProvider>
      <SegmentColorCircle
        color="#fa5252"
        disabled={disabled}
        label="Change segment color"
        onRecolor={vi.fn()}
      />
    </MantineProvider>
  );
  const view = render(circle(false));
  fireEvent.click(screen.getByRole("button", { name: "Change segment color" }));
  expect(await screen.findByText("pick blue")).toBeTruthy();

  view.rerender(circle(true));
  expect(screen.queryByText("pick blue")).toBeNull();

  view.rerender(circle(false));
  // The picker's chunk loaded with the first open, so a picker that reopened would show once
  // the lazy boundary settles, which these awaits let it do.
  await import("./SegmentColorPicker.js");
  await act(async () => {});
  expect(screen.queryByText("pick blue")).toBeNull();
});
