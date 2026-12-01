// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { LocationPermissionModal } from "./LocationPermissionModal.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

// The modal reads { bus, ctx } from useStudio and the open + denied state from the
// UI store / Permissions API. A recording dispatch captures the tools it routes
// through the bus (Share location → studio.geolocate.confirm, Cancel → the close tool), and
// the open flag is a hoisted holder so a test can mount the modal open.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

const promptOpen = vi.hoisted(() => ({ current: true }));

// A PARTIAL mock: only the studio's state read is driven from the holder, so the dialog
// still renders through the real shell, tokens and theme, and every other published hook
// beside it stays the real one.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

// How a host's geolocation seam answers the permission read: the studio's own, a read that
// rejects, or one still out.
const permissionRead = vi.hoisted(() => ({
  current: "studio" as "pending" | "rejects" | "studio",
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../headless/providers/studio.js")>();

  return {
    ...actual,
    useStudioGeolocation: () => {
      const seam = actual.useStudioGeolocation();

      if (permissionRead.current === "rejects") {
        return { ...seam, permission: () => Promise.reject(new Error("the host could not tell")) };
      }

      return permissionRead.current === "pending"
        ? { ...seam, permission: () => new Promise<PermissionState>(() => {}) }
        : seam;
    },
  };
});

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: { geolocatePromptOpen: boolean }) => unknown) =>
    selector({ geolocatePromptOpen: promptOpen.current }),
}));

// The denied state is read from the Permissions API; a hoisted holder lets a test
// flip it between the neutral prompt and the already-denied recovery copy.
const permissionState = vi.hoisted(() => ({ current: "prompt" as PermissionState }));

beforeEach(() => {
  promptOpen.current = true;
  permissionState.current = "prompt";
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
  // Patch only the Permissions API onto the existing navigator (replacing the whole
  // object would strip the properties happy-dom and the render rely on); the read
  // resolves whichever state the holder is set to.
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: vi.fn(async () => ({ state: permissionState.current })) },
  });
});

afterEach(() => {
  permissionRead.current = "studio";
  dispatch.mockClear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "permissions");
});

const renderModal = () =>
  render(
    <MountayaElementsProvider>
      <MantineProvider>
        <LocationPermissionModal />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("renders nothing when the geolocate prompt is closed", () => {
  promptOpen.current = false;
  renderModal();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("renders the footer with the Cancel and Share location buttons", async () => {
  renderModal();

  // The shared ModalFooter pairs the Share location confirm with a Cancel that dismisses the
  // prompt the same way the header close does.
  expect(screen.getByRole("button", { name: "Share location" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();

  // The neutral prompt leaves Share location actionable once the (prompt-state) permission
  // read settles.
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Share location" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
});

test("the footer Cancel dispatches the geolocate close tool through the bus", () => {
  renderModal();

  // The Cancel button reuses the close tool, the same dismiss path the header close
  // and escape take.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(dispatch).toHaveBeenCalledWith("studio.geolocate.prompt.close", {});
});

test("disables Share location when the browser has already denied location", async () => {
  permissionState.current = "denied";
  renderModal();

  // The denied read disables Share location so the click is not silently swallowed, and the
  // recovery note + settings link stand in to explain why.
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Share location" }) as HTMLButtonElement).disabled,
    ).toBe(true),
  );
  expect(
    screen.getByText("Your browser blocks location access. Open site settings to enable it."),
  ).toBeTruthy();
});

test("the denied state says what to do in words, and links to no address a page cannot open", async () => {
  // A settings page is a privileged address: Chromium refuses a page's navigation to it and no
  // other browser knows the scheme, so a link there would be the dialog's one control and open
  // nothing for anyone.
  permissionState.current = "denied";
  renderModal();

  await screen.findByText("Your browser blocks location access. Open site settings to enable it.");

  expect(screen.queryByRole("link")).toBeNull();
  expect(document.querySelector("a[href]")).toBeNull();
  expect(document.body.innerHTML).not.toContain("chrome://");
});

test("Share location dispatches the geolocate confirm tool through the bus", async () => {
  renderModal();

  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Share location" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Share location" }));

  expect(dispatch).toHaveBeenCalledWith("studio.geolocate.confirm", {});
});

test("escape dismisses the modal and dispatches the geolocate close tool through the bus", () => {
  renderModal();

  // The dialog's onClose (header close, escape, overlay, and the footer Cancel) all
  // dispatch the close tool. Escape routes to it here.
  act(() => {
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  });

  expect(dispatch).toHaveBeenCalledWith("studio.geolocate.prompt.close", {});
});

test("a permission read that rejects renders the neutral prompt and leaves nothing unhandled", async () => {
  // The read is a host seam; one that rejects answers as an unknown permission does.
  permissionRead.current = "rejects";
  renderModal();

  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Share location" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  expect(
    screen.queryByText("Your browser blocks location access. Open site settings to enable it."),
  ).toBeNull();
});

test("a prompt opened again shows no blocked note from the open before while its read is out", async () => {
  permissionState.current = "denied";
  const view = renderModal();
  await waitFor(() =>
    expect(
      screen.getByText("Your browser blocks location access. Open site settings to enable it."),
    ).toBeTruthy(),
  );

  promptOpen.current = false;
  view.rerender(
    <MountayaElementsProvider>
      <MantineProvider>
        <LocationPermissionModal />
      </MantineProvider>
    </MountayaElementsProvider>,
  );
  // The viewer changed the setting meanwhile, and the next read has not answered yet.
  permissionRead.current = "pending";
  promptOpen.current = true;
  view.rerender(
    <MountayaElementsProvider>
      <MantineProvider>
        <LocationPermissionModal />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  expect(
    screen.queryByText("Your browser blocks location access. Open site settings to enable it."),
  ).toBeNull();
});
