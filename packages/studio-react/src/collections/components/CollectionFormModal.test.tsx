// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ToolResult } from "@mountaya/studio";
import type { FormErrorCopy } from "@mountaya/studio/strings";
import { studioStrings } from "@mountaya/studio/strings";

import { type CollectionFormCopy, CollectionFormModal } from "./CollectionFormModal.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia, the autosize Textarea subscribes to
// document.fonts, and the privacy SegmentedControl's FloatingIndicator reads
// ResizeObserver; happy-dom omits all three, so stub them so the dialog renders.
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
  if (!document.fonts) {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
  }
});

afterEach(() => vi.unstubAllGlobals());

const copy: CollectionFormCopy = {
  cancel: "Cancel",
  close: "Close",
  descriptionLabel: "Description",
  nameError: "Name must be between 2 and 30 characters.",
  nameLabel: "Name",
  namePlaceholder: "My collection",
  submit: "Save",
  subtitle: "Collections group related itineraries so you can organize and share them together.",
  title: "New collection",
};

// The `formError` section the dialog resolves a failure through: the real published English
// copy, unchanged, so the assertions read the sentences a consumer actually gets.
const formError: FormErrorCopy = studioStrings.en.formError;

const success: ToolResult = { ok: true, summary: "Created." };

/**
 * renderModal mounts the dialog in the one provider it needs. `env="test"` disables Mantine's
 * transitions, so the modal's portal content mounts synchronously: happy-dom never advances
 * the requestAnimationFrame those transitions schedule, so without it the dialog is queried
 * before it exists.
 */
const renderModal = (ui: ReactElement) =>
  render(<MantineProvider env="test">{ui}</MantineProvider>);

// The name input is the first textbox (the description is the second); the
// placeholder is unique to it, so query by placeholder rather than label (a
// required Mantine label appends a marker that breaks an exact label match).
const nameInput = (): HTMLInputElement =>
  screen.getByPlaceholderText("My collection") as HTMLInputElement;

test("rejects a too-short name on its field without calling onSubmit", async () => {
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(() => Promise.resolve(success));
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={vi.fn()}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Name must be between 2 and 30 characters.")).toBeTruthy();
  expect(onSubmit).not.toHaveBeenCalled();
});

test("submits trimmed values when the form is valid", async () => {
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(() => Promise.resolve(success));
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={vi.fn()}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "  Alpine loops  " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit).toHaveBeenCalledWith({
    description: "",
    isPrivate: true,
    name: "Alpine loops",
  });
});

test("surfaces a taken name through the inline alert and stays open", async () => {
  // The 409 a collection create or update answers is a name another collection carries, so
  // the conflict reads as that, never as a request to reload.
  const onClose = vi.fn();
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(() =>
    Promise.resolve({ code: "conflict", error: "duplicate", ok: false }),
  );
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Taken name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  // A conflict resolves through the shared mapper to the resource conflict copy in
  // the inline alert, the same place every other failure surfaces, not the field.
  expect(
    await screen.findByText("Another collection already has this name. Choose a different one."),
  ).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

test("shows the resolved message in the inline alert on a generic failure", async () => {
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(() =>
    Promise.resolve({ code: "internal", error: "boom", ok: false }),
  );
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={vi.fn()}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Valid name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  // `internal` is a code the copy names, so its sentence stands rather than the handler's
  // raw "boom", and it lands in the inline alert above the footer, not on the name field,
  // which is the split this case exists to pin. The raw-error fallback for a code the copy
  // does NOT name is held by the suite of `mapToolError` in `@mountaya/studio`.
  expect(await screen.findByText(formError.internal)).toBeTruthy();
});

test("closes on a successful submit", async () => {
  const onClose = vi.fn();
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(() => Promise.resolve(success));
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Fresh name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

test("resets the fields to the seed after a successful submit", async () => {
  const onClose = vi.fn();
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(() => Promise.resolve(success));
  // A host that mounts the dialog unkeyed reopens the same instance, so the instance must
  // hand the next open a fresh seed rather than the just-submitted values.
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Fresh name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(nameInput().value).toBe("");
});

test("seeds the fields from the initial values", () => {
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      initial={{ description: "Weekend rides", isPrivate: false, name: "Rides" }}
      onClose={vi.fn()}
      onSubmit={vi.fn(() => Promise.resolve(success))}
      opened
    />,
  );

  expect(nameInput().value).toBe("Rides");
  expect((screen.getByDisplayValue("Weekend rides") as HTMLTextAreaElement).value).toBe(
    "Weekend rides",
  );
});

test("spins the submit button while the submit is pending", async () => {
  let resolveSubmit: (result: ToolResult) => void = () => undefined;
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(
    () =>
      new Promise<ToolResult>((resolve) => {
        resolveSubmit = resolve;
      }),
  );
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={vi.fn()}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Pending name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  // A pending submit is conveyed by the confirm spinning (data-loading), so an
  // in-flight submit reads as busy and cannot be re-fired.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" }).getAttribute("data-loading")).toBe("true"),
  );

  resolveSubmit(success);
});

test("the footer Cancel dismisses through onClose", () => {
  const onClose = vi.fn();
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={vi.fn()}
      opened
    />,
  );

  // The footer pairs the submit confirm with a Cancel that routes to onClose, the
  // same dismiss path as the header close.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
});

test("renders the shared privacy control as a segmented control, defaulting to private", () => {
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={vi.fn()}
      onSubmit={vi.fn(() => Promise.resolve(success))}
      opened
    />,
  );

  // The privacy choice reads through the shared PrivacyControl (a SegmentedControl of
  // radio inputs), not a checkbox; the create seed is private, so the Private segment
  // starts selected.
  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const privateRadio = radios.find((radio) => radio.value === "private");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(privateRadio?.checked).toBe(true);
});

test("seeds the privacy control to public when the initial values are public", () => {
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      initial={{ description: "", isPrivate: false, name: "Public rides" }}
      onClose={vi.fn()}
      onSubmit={vi.fn(() => Promise.resolve(success))}
      opened
    />,
  );

  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const publicRadio = radios.find((radio) => radio.value === "public");
  expect(publicRadio?.checked).toBe(true);
});

test("the modal close button has an accessible name", () => {
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={vi.fn()}
      onSubmit={vi.fn(() => Promise.resolve(success))}
      opened
    />,
  );

  // Mantine's Modal renders a close button with a default accessible label, so the
  // dialog is dismissible by assistive tech without per-modal wiring.
  expect(screen.getByRole("button", { name: /close/i })).toBeTruthy();
});

/** A submit a case settles when it chooses, with the handler that started it. */
const heldSubmit = () => {
  let settle: (result: ToolResult) => void = () => undefined;
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(
    () =>
      new Promise<ToolResult>((resolve) => {
        settle = resolve;
      }),
  );

  return { onSubmit, settle: (result: ToolResult) => settle(result) };
};

test("a submit in flight holds the X and Escape as it holds Cancel, and its landing closes once", async () => {
  // The dialog cannot be left while its write is out: left by the X or by Escape, the landing
  // would call `onClose` a second time and close whichever dialog its host had opened since.
  const { onSubmit, settle } = heldSubmit();
  const onClose = vi.fn();
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Pending name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();

  await act(async () => {
    settle(success);
  });

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a submit that is refused hands the X and Escape back", async () => {
  // The control for the case above: the hold is the flight's, and ends with it.
  const { onSubmit, settle } = heldSubmit();
  const onClose = vi.fn();
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Pending name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  await act(async () => {
    settle({ code: "conflict", error: "taken", ok: false });
  });
  expect(onClose).not.toHaveBeenCalled();

  // The way out is the reader's again. The form still holds the name they typed, so it asks
  // before dropping it, and the answer that discards is what closes.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const question = await screen.findByRole("dialog", { name: "Unsaved changes" });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(within(question).getByRole("button", { name: "Discard & leave" }));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a submit that rejects hands the ways out back, and reads as a refusal in the alert", async () => {
  // A host's bus may reject and an `onSubmit` a host wrote may throw. The flight ends either
  // way, so the hold ends with it, and the rejection is said where every refusal is said. The
  // form does not await its submit, so a rejection it did not read would be nobody's to hold.
  let fail: (reason: Error) => void = () => undefined;
  const onSubmit = vi.fn<(values: unknown) => Promise<ToolResult>>(
    () =>
      new Promise<ToolResult>((_resolve, reject) => {
        fail = reject;
      }),
  );
  const onClose = vi.fn();
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  renderModal(
    <CollectionFormModal
      copy={copy}
      formError={formError}
      onClose={onClose}
      onSubmit={onSubmit}
      opened
    />,
  );

  fireEvent.change(nameInput(), { target: { value: "Pending name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  process.on("unhandledRejection", record);
  try {
    await act(async () => {
      fail(new Error("the bus rejected"));
      // Node reports a rejection nothing held once the microtasks of its turn have drained.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  } finally {
    process.off("unhandledRejection", record);
  }

  // Both ways out answer again, and each asks before dropping the name the form still holds.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "Unsaved changes" })).getByRole("button", {
      name: "Continue editing",
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "Unsaved changes" })).getByRole("button", {
      name: "Discard & leave",
    }),
  );

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.getByText(formError.internal)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save" }).getAttribute("data-loading")).toBeNull();
  expect(unhandled).toEqual([]);
});

test("a dialog its host closed while the submit was out is not closed again by the landing", async () => {
  // A host may close the dialog itself while the write is out, and open another collection
  // dialog on the same state. The landing is for a dialog that is gone, and closes nothing.
  const { onSubmit, settle } = heldSubmit();
  const onClose = vi.fn();
  const dialog = (opened: boolean) => (
    <MantineProvider env="test">
      <CollectionFormModal
        copy={copy}
        formError={formError}
        onClose={onClose}
        onSubmit={onSubmit}
        opened={opened}
      />
    </MantineProvider>
  );
  const view = render(dialog(true));

  fireEvent.change(nameInput(), { target: { value: "Pending name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  view.rerender(dialog(false));
  await act(async () => {
    settle(success);
  });

  expect(onClose).not.toHaveBeenCalled();
});

test("a dialog its host replaced while the submit was out is not closed by the stale landing", async () => {
  // The create and the edit wrappers key the dialog, so a host that closes it, or opens it on
  // another collection, mounts a new one and unmounts the one whose write is out. Its landing
  // must not close the dialog that stands in its place.
  const { onSubmit, settle } = heldSubmit();
  const onClose = vi.fn();
  const dialog = (collectionId: string) => (
    <MantineProvider env="test">
      <CollectionFormModal
        copy={copy}
        formError={formError}
        key={collectionId}
        onClose={onClose}
        onSubmit={onSubmit}
        opened
      />
    </MantineProvider>
  );
  const view = render(dialog("col-a"));

  fireEvent.change(nameInput(), { target: { value: "Pending name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  view.rerender(dialog("col-b"));
  await act(async () => {
    settle(success);
  });

  expect(onClose).not.toHaveBeenCalled();
});

test("a dialog its host closed and opened again on the same mount is left as it is by the stale landing", async () => {
  // A host may mount the dialog itself with no key, close it by its own means while the write
  // is out and open it again. The instance is the same and it is open, and the landing is for
  // the opening before: it closes nothing and leaves what the reader typed since.
  const { onSubmit, settle } = heldSubmit();
  const onClose = vi.fn();
  const dialog = (opened: boolean) => (
    <MantineProvider env="test">
      <CollectionFormModal
        copy={copy}
        formError={formError}
        onClose={onClose}
        onSubmit={onSubmit}
        opened={opened}
      />
    </MantineProvider>
  );
  const view = render(dialog(true));

  fireEvent.change(nameInput(), { target: { value: "First name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  view.rerender(dialog(false));
  view.rerender(dialog(true));
  fireEvent.change(nameInput(), { target: { value: "Second name" } });

  await act(async () => {
    settle(success);
  });

  expect({ closes: onClose.mock.calls.length, typed: nameInput().value }).toEqual({
    closes: 0,
    typed: "Second name",
  });
});

test("a refusal that lands on another opening of the same mount is not written into it", async () => {
  const { onSubmit, settle } = heldSubmit();
  const dialog = (opened: boolean) => (
    <MantineProvider env="test">
      <CollectionFormModal
        copy={copy}
        formError={formError}
        onClose={() => undefined}
        onSubmit={onSubmit}
        opened={opened}
      />
    </MantineProvider>
  );
  const view = render(dialog(true));

  fireEvent.change(nameInput(), { target: { value: "First name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  view.rerender(dialog(false));
  view.rerender(dialog(true));

  await act(async () => {
    settle({ code: "conflict", error: "taken", ok: false });
  });

  expect(screen.queryByRole("alert")).toBeNull();
});

test("a refusal that lands while the dialog is closed is not shown at its next opening", async () => {
  // A host that mounts the dialog unkeyed closes it while the write is out, and the refusal
  // lands while it is closed, still on the opening the submit was sent from. A refusal on a
  // closed dialog is nobody's to read, so the next opening shows none.
  const { onSubmit, settle } = heldSubmit();
  const dialog = (opened: boolean) => (
    <MantineProvider env="test">
      <CollectionFormModal
        copy={copy}
        formError={formError}
        onClose={() => undefined}
        onSubmit={onSubmit}
        opened={opened}
      />
    </MantineProvider>
  );
  const view = render(dialog(true));

  fireEvent.change(nameInput(), { target: { value: "First name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

  view.rerender(dialog(false));
  await act(async () => {
    settle({ code: "conflict", error: "taken", ok: false });
  });
  view.rerender(dialog(true));

  expect(screen.queryByRole("alert")).toBeNull();
});

test.each([
  ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
  ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
  ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
] as const)(
  "%s closes an untouched form at once, and asks over a changed one",
  async (_name, leave) => {
    const onClose = vi.fn();
    renderModal(
      <CollectionFormModal
        copy={copy}
        formError={formError}
        initial={{ description: "", isPrivate: true, name: "Alps" }}
        onClose={onClose}
        onSubmit={vi.fn(async () => success)}
        opened
      />,
    );

    // Every way out is one dismissal: none of them is the one that skips the question.
    fireEvent.change(nameInput(), { target: { value: "Pyrenees" } });
    leave();
    const question = await screen.findByRole("dialog", { name: "Unsaved changes" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Continue editing" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull(),
    );

    // Back to how it opened, it holds nothing to ask about.
    fireEvent.change(nameInput(), { target: { value: "Alps" } });
    leave();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull();
  },
);
