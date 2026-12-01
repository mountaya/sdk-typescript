// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { SegmentEditMode } from "@mountaya/elements/data";

// The two options are icon-only; their meaning rides a Mantine Tooltip, and happy-dom
// runs no floating-ui, so a real Tooltip never mounts its label. This stub renders the
// label inline INSIDE the segment's own <label>, which is both how the option is found
// by name and how a click on it reaches the radio. The rest of @mantine/core stays real
// so the SegmentedControl and the Popover behave as in the app.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => (
      <>
        {children}
        <span>{label}</span>
      </>
    ),
  };
});

const { MantineProvider } = await import("@mantine/core");
const { SegmentModeControl } = await import("./SegmentModeControl.js");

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

const renderControl = (props: { mode?: SegmentEditMode; opened?: boolean } = {}) => {
  const onChange = vi.fn();
  const onClose = vi.fn();

  // env="test" disables Mantine transitions so the portalled dropdown mounts synchronously:
  // happy-dom cannot drive a portal transition.
  render(
    <MantineProvider env="test">
      <SegmentModeControl
        mode={props.mode ?? "directions"}
        onChange={onChange}
        onClose={onClose}
        opened={props.opened ?? true}
      >
        <button type="button">Row menu</button>
      </SegmentModeControl>
    </MantineProvider>,
  );

  return { onChange, onClose };
};

/** option finds one engine segment by the name its tooltip gives it. */
const option = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;

test("the closed control renders only the row's trigger", () => {
  renderControl({ opened: false });

  // The popover is opened from the row's `…` menu, so at rest it is nothing but a
  // wrapper around the trigger it will later anchor to.
  expect(screen.getByRole("button", { name: "Row menu" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryAllByRole("radio")).toHaveLength(0);
});

test("the open control names itself and offers exactly the two engines", () => {
  renderControl();

  // The Popover target is an aria-hidden positioning box, so the dropdown carries its
  // own accessible name or reaches assistive technology unlabelled.
  expect(screen.getByRole("dialog", { name: "Change engine" })).toBeTruthy();

  // Icon-only options, so the two engines are reachable by the names their tooltips
  // give them: the same routed/freehand pairing the import draft row uses.
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(option("Smart routing")).toBeTruthy();
  expect(option("Freehand")).toBeTruthy();
});

test("the segment's current engine reads as the one in force", () => {
  renderControl({ mode: "directions" });

  // A segmented control is a choice WITH a current value, which is the whole reason
  // this is a popover rather than a pair of menu verbs: it says which engine is on.
  expect(option("Smart routing").checked).toBe(true);
  expect(option("Freehand").checked).toBe(false);
});

test("a freehand segment reads freehand, not the activity's default", () => {
  renderControl({ mode: "linestring" });

  // A freehand segment inside a routable activity stays freehand: the row's engine is
  // the segment's own stored mode.
  expect(option("Freehand").checked).toBe(true);
  expect(option("Smart routing").checked).toBe(false);
});

test("picking the other engine closes the popover and reports the change", () => {
  const { onChange, onClose } = renderControl({ mode: "directions" });

  fireEvent.click(screen.getByText("Freehand"));

  expect(onChange).toHaveBeenCalledWith("linestring");
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("switching from freehand to routed reports the routed engine", () => {
  const { onChange } = renderControl({ mode: "linestring" });

  fireEvent.click(screen.getByText("Smart routing"));

  expect(onChange).toHaveBeenCalledWith("directions");
});

test("tapping the engine already in force is not a change, so nothing is written", () => {
  const { onChange, onClose } = renderControl({ mode: "directions" });

  fireEvent.click(screen.getByText("Smart routing"));

  // The change is consequential (the geometry is re-derived and the routing can fail
  // outright), so it must never be raised by a look-and-tap on the current value.
  // Nothing happens at all: the popover is still open, waiting for a real pick or for
  // the user to turn away.
  expect(onChange).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: "Change engine" })).toBeTruthy();
  expect(option("Smart routing").checked).toBe(true);
});

test("Escape closes the popover, there being nothing pending to discard", () => {
  const { onChange, onClose } = renderControl();

  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
  });

  // The engine is committed by the pick itself, so cancel and dismiss mean the same
  // thing here and both simply close.
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
});

test("a press outside the dropdown closes it without writing", () => {
  const { onChange, onClose } = renderControl();

  act(() => {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
});
