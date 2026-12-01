// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { NewCollectionModal } from "./NewCollectionModal.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia, the privacy SegmentedControl reads
// ResizeObserver (its FloatingIndicator), and the autosize description Textarea
// subscribes to document.fonts; happy-dom omits all three.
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
  scope.current = undefined;
});

// A recording bus captures the create the dialog dispatches, so a test can read the
// scope off the payload rather than off a render.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

// The sidenav scope is an organization id when the tree is showing one and undefined for
// the personal scope, which is how the listing endpoints spell it. The holder stands in
// for whichever organization the tree beside the dialog is on.
const scope = vi.hoisted(() => ({ current: undefined as string | undefined }));

// The open-modal slot, driven from a holder so a test can close and reopen the dialog
// the way the sidenav action does.
const openModal = vi.hoisted(() => ({ current: "newCollection" as string | null }));

// A PARTIAL mock: only the open-modal slot is driven from here, so the dialog renders
// through the package's real shell, tokens, and theme.
vi.mock("../../headless/hooks/useCollectionScope.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useCollectionScope.js")>()),
  // The scope seam itself, not the URL underneath it: the published useCollectionScope
  // reaches its own module's useStudioUrl by a relative path, so a stand-in hung on this
  // barrel would be bypassed and the dialog would read the inert default (an absent
  // scope) with nothing failing.
  useCollectionScope: () => scope.current,
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: { openModal: string | null }) => unknown) =>
    selector({ openModal: openModal.current }),
}));

const renderModal = () =>
  render(
    <MantineProvider>
      <NewCollectionModal />
    </MantineProvider>,
  );

const submitNamed = (name: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection" }));
};

beforeEach(() => {
  dispatch.mockClear();
  openModal.current = "newCollection";
  scope.current = undefined;
});

test("creates into the organization the sidenav scope is on", async () => {
  scope.current = "org-alps";

  renderModal();
  submitNamed("Alps guiding");

  // The new collection has to appear in the tree the reader is looking at, and hold that
  // organization's itineraries, so it is created in the scope, not in the caller's
  // personal one.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      isPrivate: true,
      name: "Alps guiding",
      organizationId: "org-alps",
    }),
  );
  // Nothing was written in the description, so the create leaves it out.
  expect(dispatch).not.toHaveBeenCalledWith(
    "studio.collection.create",
    expect.objectContaining({ description: expect.anything() }),
  );
});

test("creates into the personal scope when the sidenav is on no organization", async () => {
  scope.current = undefined;

  renderModal();
  submitNamed("Weekend rides");

  // The personal scope is the ABSENCE of the key, so the create omits it and the
  // collection lands in the caller's personal scope.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      isPrivate: true,
      name: "Weekend rides",
      organizationId: undefined,
    }),
  );
});

test("dismissing the dialog routes the close through the bus", () => {
  renderModal();

  // Escape takes the same onClose path the header close button and the footer Cancel
  // take, so the modal exits through the single mutation surface.
  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(dispatch).toHaveBeenCalledWith("studio.collection.createClose", {});
});

test("cancelling clears the form for the next open", () => {
  const { rerender } = renderModal();

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Abandoned draft" },
  });

  const reopen = () =>
    rerender(
      <MantineProvider>
        <NewCollectionModal />
      </MantineProvider>,
    );

  // Close, then open again. The shared form seeds its fields at MOUNT and resets them
  // only on a successful submit, so a form that stayed mounted across the close would
  // hold the abandoned name (and the description, the privacy toggle and any error
  // message with it) on the next open. Each opening mounts a fresh one.
  openModal.current = null;
  reopen();

  openModal.current = "newCollection";
  reopen();

  expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("");
});

test("a closed dialog leaves no node in the document", () => {
  openModal.current = null;
  const portals = document.querySelectorAll("[data-portal]").length;

  renderModal();

  expect(document.querySelector(".mantine-Modal-root")).toBeNull();
  expect(document.querySelectorAll("[data-portal]")).toHaveLength(portals);
});
