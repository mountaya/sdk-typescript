// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

// happy-dom runs no floating-ui, so a real Tooltip never mounts its label. A spy stands in: it
// records each tooltip's label and the events that open it, and renders its target inline.
const headerTooltips = vi.hoisted(() => vi.fn());

vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({
      children,
      events,
      label,
    }: {
      children: ReactNode;
      events?: { focus?: boolean };
      label: ReactNode;
    }) => {
      headerTooltips({ focus: events?.focus ?? false, label });

      return children;
    },
  };
});

const { SidenavContentHeader } = await import("./SidenavContentHeader.js");

afterEach(() => {
  cleanup();
  headerTooltips.mockClear();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

test("renders a live back button that fires onBack on click", () => {
  const onBack = vi.fn();
  render(<SidenavContentHeader backLabel="Back" onBack={onBack} title="Edit route" />, { wrapper });

  const back = screen.getByRole("button", { name: "Back" });
  expect(back.hasAttribute("disabled")).toBe(false);

  fireEvent.click(back);
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("backDisabled freezes the affordance and merges the reason into the accessible name", () => {
  const onBack = vi.fn();
  render(
    <SidenavContentHeader
      backDisabled
      backDisabledLabel="Wait for the run to finish."
      backLabel="Back"
      onBack={onBack}
      title="Edit route"
    />,
    { wrapper },
  );

  // The disabled control's accessible name combines the action with the reason, as every
  // disabled control of the studio words it, so assistive technology hears WHY it is frozen
  // rather than only that it is.
  const back = screen.getByRole("button", { name: "Back (Wait for the run to finish.)" });
  expect(back.getAttribute("aria-disabled")).toBe("true");

  fireEvent.click(back);
  expect(onBack).not.toHaveBeenCalled();
});

test("a frozen back arrow takes focus, so the reason its tooltip opens on is reachable", () => {
  // The tooltip opens on focus as on hover. A natively disabled button takes none and is out of
  // the tab order, so the arrow is frozen by its state and stays a stop a keyboard reaches.
  render(
    <SidenavContentHeader
      backDisabled
      backDisabledLabel="Wait for the run to finish."
      backLabel="Back"
      onBack={vi.fn()}
      title="Edit route"
    />,
    { wrapper },
  );

  const back = screen.getByRole<HTMLButtonElement>("button", {
    name: "Back (Wait for the run to finish.)",
  });
  expect(back.disabled).toBe(false);
  expect(back.getAttribute("tabindex")).not.toBe("-1");
  expect(back.hasAttribute("data-disabled")).toBe(true);

  back.focus();
  expect(document.activeElement).toBe(back);
  expect(headerTooltips).toHaveBeenCalledExactlyOnceWith({
    focus: true,
    label: "Wait for the run to finish.",
  });
});

test("a frozen back arrow with no reason raises no tooltip, and still does not leave", () => {
  // A tooltip with nothing to say is an empty bubble over the arrow.
  const onBack = vi.fn();
  render(
    <SidenavContentHeader backDisabled backLabel="Back" onBack={onBack} title="Edit route" />,
    {
      wrapper,
    },
  );

  expect(headerTooltips).not.toHaveBeenCalled();
  const back = screen.getByRole("button", { name: "Back" });
  expect(back.getAttribute("aria-disabled")).toBe("true");

  fireEvent.click(back);
  expect(onBack).not.toHaveBeenCalled();
});

test("the icon variant renders the leading node in place of the back button", () => {
  render(
    <SidenavContentHeader
      actions={<button type="button">Close</button>}
      icon={<span data-testid="leading-icon">bot</span>}
      title="Outdoor intelligence"
    />,
    { wrapper },
  );

  // The static affordance stands in for the back arrow: no back button renders, and the
  // dismiss lives in the actions slot instead.
  expect(screen.getByTestId("leading-icon")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Close" })).not.toBeNull();
  expect(screen.getByText("Outdoor intelligence")).not.toBeNull();
});

test("the description renders through the header's own second line", () => {
  render(<SidenavContentHeader description="Draft" icon={<span />} title="Mont Blanc" />, {
    wrapper,
  });

  // A string description is the header's to lay out: a caller who could pass nodes here would
  // resolve a single line to a height a sibling panel's does not match.
  expect(screen.getByText("Draft")).not.toBeNull();
});
