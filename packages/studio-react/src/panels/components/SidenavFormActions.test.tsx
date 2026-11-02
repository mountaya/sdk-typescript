// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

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

test("secondary verbs sit on the button's row before it, and the button takes the rest of it", () => {
  const onUndo = vi.fn();
  renderActions(
    <SidenavFormActions
      onPrimary={() => {}}
      primaryLabel="Create zone"
      secondary={
        <>
          <button onClick={onUndo} type="button">
            Undo
          </button>
          <button type="button">Redo</button>
        </>
      }
    />,
  );

  const [undo, redo, primary] = screen.getAllByRole("button");
  expect(undo?.textContent).toBe("Undo");
  expect(redo?.textContent).toBe("Redo");
  expect(primary?.textContent).toBe("Create zone");
  // One row: the lesser verbs and the box holding the button share a parent, and the button
  // fills its box, which grows into whatever the lesser verbs leave.
  const box = primary?.parentElement;
  expect(box?.parentElement).toBe(undo?.parentElement);
  expect(primary?.getAttribute("data-block")).toBe("true");

  fireEvent.click(undo as HTMLElement);
  expect(onUndo).toHaveBeenCalledOnce();
});

test("a disabled reason beside secondary verbs disables the button alone and stays reachable", async () => {
  const { findAllByText } = renderActions(
    <SidenavFormActions
      onPrimary={() => {}}
      primaryDisabledReason="Creating zones is not part of this agreement."
      primaryLabel="Create zone"
      secondary={<button type="button">Undo</button>}
    />,
  );

  const primary = screen.getByRole("button", {
    name: "Create zone (Creating zones is not part of this agreement.)",
  }) as HTMLButtonElement;
  expect(primary.disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(false);

  fireEvent.mouseEnter(primary.parentElement as HTMLElement);

  expect(
    (await findAllByText("Creating zones is not part of this agreement.")).length,
  ).toBeGreaterThan(0);
});

test("without secondary verbs the button stands alone, with no row around it", () => {
  renderActions(<SidenavFormActions onPrimary={() => {}} primaryLabel="Create zone" />);

  const primary = screen.getByRole("button", { name: "Create zone" });
  expect(primary.parentElement?.className).toContain("mantine-Stack-root");
});
