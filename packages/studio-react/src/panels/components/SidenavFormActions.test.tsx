// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { SidenavFormActions } from "./SidenavFormActions.js";

afterEach(cleanup);

const renderActions = (children: ReactNode) =>
  render(<MantineProvider>{children}</MantineProvider>);

test("renders the primary verb as the only button, full width", () => {
  renderActions(<SidenavFormActions onPrimary={() => {}} primaryLabel="Create itinerary" />);

  // The footer is the flow's single primary verb: there is no sibling cancel, because the
  // panel header's back affordance is the discard path. Mantine marks a fullWidth button with
  // data-block.
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect(screen.getByRole("button", { name: /^Create itinerary/ }).getAttribute("data-block")).toBe(
    "true",
  );
});

test("clicking the primary button fires onPrimary", () => {
  const onPrimary = vi.fn();
  renderActions(<SidenavFormActions onPrimary={onPrimary} primaryLabel="Create itinerary" />);

  fireEvent.click(screen.getByRole("button", { name: /^Create itinerary/ }));
  expect(onPrimary).toHaveBeenCalledTimes(1);
});

test("primaryDisabled disables the primary button", () => {
  renderActions(
    <SidenavFormActions onPrimary={() => {}} primaryDisabled primaryLabel="Create itinerary" />,
  );

  expect(
    (screen.getByRole("button", { name: /^Create itinerary/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test("primaryLoading marks the primary button busy", () => {
  renderActions(
    <SidenavFormActions onPrimary={() => {}} primaryLabel="Generate suggestions" primaryLoading />,
  );

  expect(
    screen.getByRole("button", { name: "Generate suggestions" }).getAttribute("data-loading"),
  ).toBe("true");
});

test("primaryDisabledReason disables the button and reveals the reason on hover", async () => {
  const { findAllByText } = renderActions(
    <SidenavFormActions
      onPrimary={() => {}}
      primaryDisabledReason="Creating itineraries is not part of this agreement."
      primaryLabel="Create itinerary"
    />,
  );

  const primary = screen.getByRole("button", { name: /^Create itinerary/ }) as HTMLButtonElement;
  expect(primary.disabled).toBe(true);

  // The disabled button sits inside a shim so its tooltip parent still receives hover; without
  // it the reason is unreachable, which is the whole failure the shim exists to prevent.
  fireEvent.mouseEnter(primary.parentElement as HTMLElement);

  expect(
    (await findAllByText("Creating itineraries is not part of this agreement.")).length,
  ).toBeGreaterThan(0);
});

test("primaryDisabledReason reaches a reader who never hovers, in the button's name", () => {
  renderActions(
    <SidenavFormActions
      onPrimary={() => {}}
      primaryDisabledReason="Creating itineraries is not part of this agreement."
      primaryLabel="Create itinerary"
    />,
  );

  expect(
    screen.getByRole("button", {
      name: "Create itinerary (Creating itineraries is not part of this agreement.)",
    }),
  ).toBeTruthy();
});

test("renders the hint when given, and no paragraph when not", () => {
  const withHint = renderActions(
    <SidenavFormActions
      hint="Keep 1, generate 4 more"
      onPrimary={() => {}}
      primaryLabel="Regenerate suggestions"
    />,
  );
  expect(screen.getByText("Keep 1, generate 4 more")).toBeTruthy();

  withHint.unmount();

  const bare = renderActions(
    <SidenavFormActions onPrimary={() => {}} primaryLabel="Create itinerary" />,
  );
  expect(bare.container.querySelector("p")).toBeNull();
});

test("a banner renders inside the footer, above the action it unblocks", () => {
  renderActions(
    <SidenavFormActions
      banner={<span data-testid="nudge">Add a card</span>}
      onPrimary={() => {}}
      primaryLabel="Create itinerary"
    />,
  );

  // Inside the sticky footer rather than in the body, so a prompt that unblocks the action
  // cannot scroll away from it.
  const banner = screen.getByTestId("nudge");
  expect(banner.closest(".mtya-sidenav-footer")).not.toBeNull();
});

test("a banner sits within the footer's inset, aligned with the button below it", () => {
  renderActions(
    <SidenavFormActions
      banner={<span data-testid="nudge">Add a card</span>}
      onPrimary={() => {}}
      primaryLabel="Create itinerary"
    />,
  );

  // The banner and the button share the footer's Stack, so both stand inside the footer's inline
  // padding: no wrapper pulls the banner out to the panel's edges.
  const banner = screen.getByTestId("nudge");
  const primary = screen.getByRole("button", { name: "Create itinerary" });
  expect(banner.parentElement).toBe(primary.parentElement);
});

test("shortcuts render between the banner and the button", () => {
  renderActions(
    <SidenavFormActions
      banner={<span data-testid="nudge">Add a card</span>}
      onPrimary={() => {}}
      primaryLabel="Create zone"
      shortcuts={<span data-testid="shortcuts">Undo</span>}
    />,
  );

  const banner = screen.getByTestId("nudge");
  const shortcuts = screen.getByTestId("shortcuts");
  const primary = screen.getByRole("button", { name: "Create zone" });
  expect(banner.compareDocumentPosition(shortcuts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    shortcuts.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("a disabled reason disables the button and stays reachable on hover", async () => {
  const { findAllByText } = renderActions(
    <SidenavFormActions
      onPrimary={() => {}}
      primaryDisabledReason="Creating zones is not part of this agreement."
      primaryLabel="Create zone"
    />,
  );

  const primary = screen.getByRole("button", {
    name: "Create zone (Creating zones is not part of this agreement.)",
  }) as HTMLButtonElement;
  expect(primary.disabled).toBe(true);

  fireEvent.mouseEnter(primary.parentElement as HTMLElement);

  expect(
    (await findAllByText("Creating zones is not part of this agreement.")).length,
  ).toBeGreaterThan(0);
});

test("the button stands alone in the footer's stack, full width", () => {
  renderActions(<SidenavFormActions onPrimary={() => {}} primaryLabel="Create zone" />);

  const primary = screen.getByRole("button", { name: "Create zone" });
  expect(primary.parentElement?.className).toContain("mantine-Stack-root");
  expect(primary.getAttribute("data-block")).toBe("true");
});
