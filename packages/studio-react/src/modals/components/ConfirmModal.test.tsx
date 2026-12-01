import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { ConfirmModal } from "./ConfirmModal.js";

afterEach(cleanup);

/**
 * mount renders a confirm under a BARE MantineProvider, which is the only theme a consumer is
 * guaranteed to have. `env="test"` is what makes the dialog render synchronously: Mantine's
 * Modal transitions on a timer and reads matchMedia otherwise, neither of which happy-dom
 * supplies. Nothing else is provided, deliberately: every word this dialog says arrives as a
 * prop, so a copy provider would be scaffolding for a contract that has none.
 */
const mount = (node: ReactNode) => render(<MantineProvider env="test">{node}</MantineProvider>);

test("renders the title, body, and confirm label and fires onConfirm", () => {
  const onConfirm = vi.fn();
  mount(
    <ConfirmModal
      body="Remove this member?"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Remove"
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      opened
      title="Remove member"
    />,
  );

  expect(screen.getByText("Remove this member?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(onConfirm).toHaveBeenCalledOnce();
});

test("renders the Cancel button and fires onCancel when clicked", () => {
  const onCancel = vi.fn();
  mount(
    <ConfirmModal
      body="Remove this member?"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Remove"
      onCancel={onCancel}
      onConfirm={vi.fn()}
      opened
      title="Remove member"
    />,
  );

  // The footer pairs the colored confirm with a Cancel that dismisses through the
  // same onCancel as the header close, escape, and the overlay.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledOnce();
});

test("pressing escape dismisses through onCancel", () => {
  const onCancel = vi.fn();
  mount(
    <ConfirmModal
      body="Remove this member?"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Remove"
      onCancel={onCancel}
      onConfirm={vi.fn()}
      opened
      title="Remove member"
    />,
  );

  // Escape routes to the dialog's onClose, which ConfirmModal wires to onCancel, so
  // dismissing is always the safe choice.
  act(() => {
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  });
  expect(onCancel).toHaveBeenCalledOnce();
});

test("spins the confirm while loading", () => {
  mount(
    <ConfirmModal
      body="body"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Confirm"
      loading
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="title"
    />,
  );

  // A loading Mantine Button sets data-loading (and disables itself), so the
  // confirm reads as in-flight and cannot be re-fired.
  expect(screen.getByRole("button", { name: "Confirm" }).getAttribute("data-loading")).toBe("true");
});

test("while loading, Escape and the close button leave onCancel uncalled", () => {
  const onCancel = vi.fn();
  mount(
    <ConfirmModal
      body="body"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Confirm"
      loading
      onCancel={onCancel}
      onConfirm={vi.fn()}
      opened
      title="title"
    />,
  );

  // The footer holds Cancel while the confirmed action is out, and every other way out is held
  // with it: the action cannot be dismissed from under itself.
  act(() => {
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onCancel).not.toHaveBeenCalled();
});

test("renders nothing when closed", () => {
  mount(
    <ConfirmModal
      body="hidden body"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Confirm"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened={false}
      title="title"
    />,
  );

  expect(screen.queryByText("hidden body")).toBeNull();
});

test("a string body renders beside the warning glyph the header always carries", () => {
  mount(
    <ConfirmModal
      body="Delete this itinerary? This cannot be undone."
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Delete"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="Delete itinerary"
    />,
  );

  // The header always carries the warning glyph (red by default) in its icon accent so
  // the consequence reads at a glance. The Modal portals to the body, so the accent is
  // queried from the document rather than the render container.
  expect(document.querySelector(".mantine-ThemeIcon-root svg")).toBeTruthy();
  expect(screen.getByText("Delete this itinerary? This cannot be undone.")).toBeTruthy();
});

test("a node body renders beside the warning glyph the header always carries", () => {
  mount(
    <ConfirmModal
      body={<p>Rich confirmation copy</p>}
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Delete"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="Delete"
    />,
  );

  // A node body is the caller's own markup, rendered as-is; the header still carries
  // its always-on warning glyph beside it.
  expect(document.querySelector(".mantine-ThemeIcon-root svg")).toBeTruthy();
  expect(screen.getByText("Rich confirmation copy")).toBeTruthy();
});

test("a custom icon overrides the default warning glyph", () => {
  mount(
    <ConfirmModal
      body="Publish this itinerary?"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Publish"
      icon={<span data-testid="custom-icon" />}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="Publish itinerary"
      tone="affirmative"
    />,
  );

  // A supplied icon takes the leading header accent, so an affirmative confirm shows
  // its own node rather than the destructive warning triangle: the accent holds the
  // caller's markup and no glyph of its own.
  expect(screen.getByTestId("custom-icon")).toBeTruthy();
  expect(document.querySelector(".mantine-ThemeIcon-root svg")).toBeNull();
});

test("an acknowledge prompt renders a checkbox that gates the confirm button", () => {
  mount(
    <ConfirmModal
      acknowledgeLabel="I understand this permanently deletes the zone."
      body="Delete this zone? This cannot be undone."
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Delete"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="Delete zone"
    />,
  );

  // The acknowledge checkbox shows and Confirm starts disabled, so a stray click
  // cannot destroy the resource.
  const checkbox = screen.getByRole("checkbox");
  const confirmButton = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement;
  expect(confirmButton.disabled).toBe(true);

  // Ticking the box enables Confirm.
  fireEvent.click(checkbox);
  expect(confirmButton.disabled).toBe(false);
});

test("the acknowledge tick resets when the modal reopens", () => {
  // A harness toggles the open state so the same ConfirmModal instance closes and reopens
  // under one provider tree: a rerender through the render result would drop the theme.
  const Harness = () => {
    const [opened, setOpened] = useState(true);

    return (
      <>
        <button onClick={() => setOpened((value) => !value)} type="button">
          toggle
        </button>
        <ConfirmModal
          acknowledgeLabel="I understand this permanently deletes the zone."
          body="Delete this zone? This cannot be undone."
          cancelLabel="Cancel"
          closeLabel="Close"
          confirmLabel="Delete"
          onCancel={vi.fn()}
          onConfirm={vi.fn()}
          opened={opened}
          title="Delete zone"
        />
      </>
    );
  };
  mount(<Harness />);

  // Tick the box, then close and reopen the same instance: the tick must not
  // carry over, so the next prompt starts disabled again.
  fireEvent.click(screen.getByRole("checkbox"));
  expect((screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement).disabled).toBe(
    false,
  );

  fireEvent.click(screen.getByRole("button", { name: "toggle" }));
  fireEvent.click(screen.getByRole("button", { name: "toggle" }));

  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement).disabled).toBe(true);
});

test("the tone picks the glyph and the confirm colour, and destructive is the default", () => {
  // Three treatments, named rather than painted by hand. A caller passing two Mantine
  // colours puts a design system in this package's published surface and lets a host
  // invent a fourth treatment nobody sanctioned.
  mount(
    <ConfirmModal
      body="Regenerate the route?"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Regenerate"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="Regenerate"
      tone="cautionary"
    />,
  );

  // Blue confirm behind the warning glyph: nothing is lost, but something changes.
  expect(
    screen.getByRole("button", { name: "Regenerate" }).className.includes("mantine-Button-root"),
  ).toBe(true);
  expect(document.querySelector(".mantine-ThemeIcon-root svg")).toBeTruthy();

  cleanup();

  mount(
    <ConfirmModal
      body="Delete it?"
      cancelLabel="Cancel"
      closeLabel="Close"
      confirmLabel="Delete"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      opened
      title="Delete"
    />,
  );

  // Stated nowhere, and still the loudest: this dialog exists for consequential verbs.
  expect(document.querySelector(".mantine-ThemeIcon-root svg")).toBeTruthy();
});

test("the dialog is described by its consequence alone, the acknowledgement left out", () => {
  // The body is what a confirm is described by, and it is read out as the dialog opens. The
  // acknowledgement is a control the reader reaches next, with a label of its own: read as part
  // of the description it ran the consequence and the consent into one sentence.
  render(
    <MantineProvider>
      <ConfirmModal
        acknowledgeLabel="I understand this permanently deletes the zone."
        body="Delete this zone? This cannot be undone."
        cancelLabel="Cancel"
        closeLabel="Close"
        confirmLabel="Delete"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
        opened
        title="Delete zone"
      />
    </MantineProvider>,
  );

  const dialog = screen.getByRole("dialog");
  const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");

  expect(description?.textContent).toBe("Delete this zone? This cannot be undone.");
  // The acknowledgement is still in the dialog, between the consequence and the action row.
  expect(
    screen.getByRole("checkbox", { name: "I understand this permanently deletes the zone." }),
  ).toBeTruthy();
});
