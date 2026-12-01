// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { EditingCollection } from "@mountaya/studio";

import { EditCollectionModal } from "./EditCollectionModal.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia, the privacy SegmentedControl reads ResizeObserver
// (its FloatingIndicator), and the autosize description Textarea subscribes to
// document.fonts; happy-dom omits all three.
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

afterEach(() => {
  vi.unstubAllGlobals();
  dispatch.mockClear();
  slot.current = alpine;
});

// A recording bus captures the update the dialog dispatches, so a test reads the whole
// submitted payload rather than a render.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

// The edit-collection slot: a non-null value both mounts the dialog and carries the
// metadata it seeds its fields from.
const slot = vi.hoisted(
  () =>
    ({
      current: {
        description: "Classic routes",
        id: "col-1",
        isPrivate: true,
        name: "Alpine Classics",
      },
    }) as { current: EditingCollection | null },
);

// A PARTIAL mock: only the slot is driven from here, so the dialog renders through the
// package's real shell, tokens, and theme.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: { collectionToEdit: EditingCollection | null }) => unknown) =>
    selector({ collectionToEdit: slot.current }),
}));

const alpine: EditingCollection = {
  description: "Classic routes",
  id: "col-1",
  isPrivate: true,
  name: "Alpine Classics",
};

const winter: EditingCollection = {
  description: "Ski lines",
  id: "col-2",
  isPrivate: false,
  name: "Winter Lines",
};

// A FRESH element per render: React bails out of re-rendering a subtree handed the
// identical element reference, which would keep the dialog on the slot it first read.
const tree = () => (
  <MantineProvider>
    <EditCollectionModal />
  </MantineProvider>
);

const renderModal = () => render(tree());

const nameField = () => screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
const descriptionField = () =>
  screen.getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement;

test("renders nothing while the slot is empty", () => {
  slot.current = null;

  renderModal();

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

test("seeds every field from the bound collection", () => {
  renderModal();

  // The slot IS the seed: the dialog opens from a sidenav row that already holds the
  // collection's metadata, so it fetches nothing to fill itself in.
  expect(nameField().value).toBe("Alpine Classics");
  expect(descriptionField().value).toBe("Classic routes");
  expect(screen.getByText("Alpine Classics")).toBeTruthy();
});

test("submits the full name + description + privacy triple", async () => {
  renderModal();

  fireEvent.change(nameField(), { target: { value: "Alpine Classics 2026" } });

  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  // The form holds all three fields, so it submits all three: the values it sends are
  // the ones on screen, whether or not the user touched them. The API's PATCH would
  // preserve anything omitted, but a form that shows a field and then withholds it is
  // describing a state it did not save.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.update", {
      collectionId: "col-1",
      description: "Classic routes",
      isPrivate: true,
      name: "Alpine Classics 2026",
    }),
  );
});

test("emptying the description clears it, which the update spells as null", async () => {
  renderModal();

  fireEvent.change(descriptionField(), { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.update", {
      collectionId: "col-1",
      description: null,
      isPrivate: true,
      name: "Alpine Classics",
    }),
  );
});

test("a collection with no description opens with an empty field", () => {
  slot.current = { ...alpine, description: null };

  renderModal();

  expect(descriptionField().value).toBe("");
});

test("a different collection opening re-seeds the fields", () => {
  const { rerender } = renderModal();

  fireEvent.change(nameField(), { target: { value: "Half-typed rename" } });

  slot.current = winter;
  rerender(tree());

  // The dialog is keyed on the collection id, so a fresh target REMOUNTS it. Without
  // that key the shared form (which seeds at mount and resets only on success) would
  // carry one collection's half-typed name into the next one's edit and save it there.
  expect(nameField().value).toBe("Winter Lines");
  expect(descriptionField().value).toBe("Ski lines");
});

test("a slot carrying no id resolves a failure instead of dispatching", async () => {
  // The slot is a tool INPUT, so it arrives from whatever dispatched the open: a
  // sidenav row, or the agent. A blank id is the shape that reaches the guard: it
  // resolves a failure the shared form surfaces in its alert, rather than sending an
  // update keyed on nothing and letting the API answer for it.
  slot.current = { description: "", id: "", isPrivate: true, name: "Nameless" };

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy());
  expect(dispatch).not.toHaveBeenCalledWith("studio.collection.update", expect.anything());
});

test("dismissing routes the close through the bus", () => {
  renderModal();

  // Escape takes the same onClose path the header close button and the footer Cancel
  // take, so the dialog exits through the single mutation surface.
  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(dispatch).toHaveBeenCalledWith("studio.collection.editClose", {});
});
