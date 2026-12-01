import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { AppModal } from "../components/AppModal.js";
import { ModalFooter } from "../components/ModalFooter.js";
import { type DiscardGuardCopy, useDiscardGuard } from "./useDiscardGuard.js";

afterEach(cleanup);

const copy: DiscardGuardCopy = {
  body: "Discarding clears the changes you were making.",
  closeLabel: "Close",
  discardLabel: "Discard & leave",
  keepLabel: "Continue editing",
  title: "Unsaved changes",
};

/**
 * A form-backed dialog as a consumer writes one: a name field, the guard's dismissal on the
 * shell and on the footer's Cancel, and the question beside it.
 */
const RenameDialog = ({ onClose, pending }: { onClose: () => void; pending?: boolean }) => {
  const [draft, setDraft] = useState("Alps");
  const guard = useDiscardGuard({ changed: draft !== "Alps", copy, onClose, pending });

  return (
    <>
      <AppModal
        closeLabel="Close"
        description="The name a reader sees."
        footer={
          <ModalFooter
            cancelLabel="Cancel"
            confirmLabel="Rename"
            onCancel={guard.dismiss}
            onConfirm={vi.fn()}
          />
        }
        onClose={guard.dismiss}
        opened
        title="Rename"
      >
        <input
          aria-label="Name"
          onChange={(event) => setDraft(event.currentTarget.value)}
          value={draft}
        />
      </AppModal>
      {guard.question}
    </>
  );
};

const mount = (props: { onClose?: () => void; pending?: boolean } = {}) => {
  const onClose = props.onClose ?? vi.fn();
  render(
    <MantineProvider env="test">
      <RenameDialog onClose={onClose} pending={props.pending} />
    </MantineProvider>,
  );

  return onClose;
};

const type = (value: string): void => {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value } });
};

const question = (): HTMLElement | null =>
  screen.queryByRole("dialog", { name: "Unsaved changes" });

test.each([
  ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
  ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
  ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
] as const)("%s closes an untouched form at once", (_name, leave) => {
  const onClose = mount();

  leave();

  expect(onClose).toHaveBeenCalledOnce();
  expect(question()).toBeNull();
});

test.each([
  ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
  ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
  ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
] as const)("%s over a changed form asks first, in the caller's words", async (_name, leave) => {
  const onClose = mount();
  type("Pyrenees");

  leave();

  const asked = await screen.findByRole("dialog", { name: "Unsaved changes" });
  expect(within(asked).getByText(copy.body)).toBeTruthy();
  expect(within(asked).getByRole("button", { name: "Continue editing" })).toBeTruthy();
  expect(within(asked).getByRole("button", { name: "Discard & leave" })).toBeTruthy();
  // Asking is not leaving.
  expect(onClose).not.toHaveBeenCalled();
});

test("staying keeps what was typed and puts the focus back where it was", async () => {
  const onClose = mount();
  type("Pyrenees");
  const field = screen.getByLabelText<HTMLInputElement>("Name");
  field.focus();

  fireEvent.keyDown(document.body, { key: "Escape" });
  const asked = await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(within(asked).getByRole("button", { name: "Continue editing" }));

  await waitFor(() => expect(question()).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  expect(field.value).toBe("Pyrenees");
  // The question's shell hands the focus back once it is gone, a task later.
  await waitFor(() => expect(document.activeElement).toBe(field));
});

test("discarding closes the dialog, once", async () => {
  const onClose = mount();
  type("Pyrenees");

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const asked = await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(within(asked).getByRole("button", { name: "Discard & leave" }));

  expect(onClose).toHaveBeenCalledOnce();
  await waitFor(() => expect(question()).toBeNull());
});

test("Escape over the question answers the question, and the dialog under it stays", async () => {
  // Both dialogs listen for the key. The one under the question hears the Escape that answers
  // it too, and a dismissal that arrives while the question stands is not taken.
  const onClose = mount();
  type("Pyrenees");

  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.keyDown(document.body, { key: "Escape" });

  await waitFor(() => expect(question()).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: "Rename" })).toBeTruthy();
});

test("the question is asked once, however many dismissals arrive", async () => {
  mount();
  type("Pyrenees");

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(screen.getAllByRole("dialog", { name: "Unsaved changes" })).toHaveLength(1);
});

test("no dismissal is taken while a save is out", () => {
  const onClose = mount({ pending: true });
  type("Pyrenees");

  fireEvent.keyDown(document.body, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(onClose).not.toHaveBeenCalled();
  expect(question()).toBeNull();
});
