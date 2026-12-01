// @vitest-environment happy-dom

import { MantineProvider, rem } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { SWATCH_SIZE } from "../../rules/sizing.js";
import { SuggestionRowLayout, SuggestionRowPin } from "./SuggestionRowLayout.js";

afterEach(cleanup);

/** RowCase is what one case varies about the row. */
interface RowCase {
  readonly busy?: boolean | undefined;
  readonly children?: ReactNode | undefined;
  readonly inert?: boolean | undefined;
  readonly label?: string | undefined;
  readonly onBodyClick?: (() => void) | undefined;
  readonly onPreview?: (() => void) | undefined;
  readonly selected?: boolean | undefined;
}

/**
 * renderRow mounts one row with a climbing route's metrics, its handlers spies unless the case
 * hands its own.
 */
const renderRow = ({
  busy,
  children,
  inert,
  label,
  onBodyClick = vi.fn(),
  onPreview = vi.fn(),
  selected = false,
}: RowCase = {}) => {
  const view = render(
    <MantineProvider>
      <SuggestionRowLayout
        ascent="320 m"
        busy={busy}
        color="#15aabf"
        distance="12.4 km"
        duration="2h 30m"
        inert={inert}
        label={label}
        onBodyClick={onBodyClick}
        onPreview={onPreview}
        selected={selected}
      >
        {children}
      </SuggestionRowLayout>
    </MantineProvider>,
  );
  const row = view.container.querySelector(".mantine-Group-root") as HTMLElement;

  return { ...view, onBodyClick, onPreview, row };
};

test("anchors the row on the candidate's colour at the editor rows' swatch size", () => {
  const { container } = renderRow();

  const swatch = container.querySelector(".mantine-ColorSwatch-root") as HTMLElement;
  expect(swatch.style.getPropertyValue("--cs-size")).toBe(rem(SWATCH_SIZE));
  expect(container.innerHTML).toContain("#15aabf");
});

test("states the route in the shared metric line, swatch first and trailing control last", () => {
  const { container } = renderRow({
    children: <SuggestionRowPin checked={false} disabled={false} label="Pin" onToggle={vi.fn()} />,
  });

  expect(screen.getByText("12.4 km")).toBeTruthy();
  expect(screen.getByText("320 m")).toBeTruthy();
  expect(screen.getByText("2h 30m")).toBeTruthy();

  const swatch = container.querySelector(".mantine-ColorSwatch-root") as HTMLElement;
  const line = screen.getByRole("button");
  const pin = screen.getByRole("checkbox");
  expect(swatch.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(line.compareDocumentPosition(pin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("previews on hover and on focus, and hands a click on the metric line to its caller", () => {
  const { onBodyClick, onPreview, row } = renderRow();

  fireEvent.mouseEnter(row);
  expect(onPreview).toHaveBeenCalledTimes(1);

  // A Tab lands on the metric line, and its focus bubbles to the row.
  fireEvent.focusIn(screen.getByRole("button"));
  expect(onPreview).toHaveBeenCalledTimes(2);

  fireEvent.click(screen.getByRole("button"));
  expect(onBodyClick).toHaveBeenCalledTimes(1);
});

test("a selected row carries the edge's attribute and reads its metrics bolder", () => {
  const { row } = renderRow({ selected: true });

  expect(row.hasAttribute("data-selected")).toBe(true);
  expect((screen.getByText("12.4 km") as HTMLElement).style.fontWeight).toBe("600");
});

test("an unselected row reads at the line's own weight", () => {
  const { row } = renderRow();

  expect(row.hasAttribute("data-selected")).toBe(false);
  expect((screen.getByText("12.4 km") as HTMLElement).style.fontWeight).toBe("");
});

test("an inert row previews nothing and ignores a click, yet keeps its line focusable", () => {
  const { onBodyClick, onPreview, row } = renderRow({ inert: true });

  fireEvent.mouseEnter(row);
  fireEvent.focusIn(screen.getByRole("button"));
  fireEvent.click(screen.getByRole("button"));

  expect(onPreview).not.toHaveBeenCalled();
  expect(onBodyClick).not.toHaveBeenCalled();
  expect(row.hasAttribute("data-inert")).toBe(true);

  // Reported, never natively disabled: the line the reader just activated keeps its focus.
  const line = screen.getByRole("button") as HTMLButtonElement;
  expect(line.disabled).toBe(false);
  expect(line.getAttribute("aria-disabled")).toBe("true");
});

test("names the metric line by its label where the caller gives one", () => {
  renderRow({ label: "Route 2" });

  expect(screen.getByRole("button", { name: "Route 2" })).toBeTruthy();
});

test("a busy row shows a loader in place of its trailing control and reports itself busy", () => {
  const { container } = renderRow({
    busy: true,
    children: <SuggestionRowPin checked={false} disabled={false} label="Pin" onToggle={vi.fn()} />,
  });

  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(container.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.getByRole("button").getAttribute("aria-busy")).toBe("true");
});

test("the pin flips on a click, by its label, and stays out of the row's preview", () => {
  const onToggle = vi.fn();
  const { onPreview } = renderRow({
    children: (
      <SuggestionRowPin checked disabled={false} label="Pin this route" onToggle={onToggle} />
    ),
  });

  const pin = screen.getByRole("checkbox", { name: "Pin this route" }) as HTMLInputElement;
  expect(pin.checked).toBe(true);

  // Focus bubbles, so without the pin's own guard a Tab onto it would preview the route.
  fireEvent.focusIn(pin);
  expect(onPreview).not.toHaveBeenCalled();

  fireEvent.click(pin);
  expect(onToggle).toHaveBeenCalledTimes(1);
});

test("a disabled pin takes no change", () => {
  renderRow({
    children: <SuggestionRowPin checked={false} disabled label="Pin" onToggle={vi.fn()} />,
  });

  expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
});
