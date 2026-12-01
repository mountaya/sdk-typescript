// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { StudioPortalScope } from "../../theme/components/StudioPortalScope.js";
import { mountayaStudioTheme } from "../../theme/rules/mountayaStudioTheme.js";
import { FullscreenModal } from "./FullscreenModal.js";

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia; happy-dom omits it.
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

const renderModal = (onClose: () => void) =>
  render(
    <MantineProvider>
      <FullscreenModal ariaLabel="Export as video" onClose={onClose}>
        <div data-testid="surface-body">body</div>
      </FullscreenModal>
    </MantineProvider>,
  );

test("renders its children inside a fullscreen dialog named by its label", () => {
  renderModal(vi.fn());

  // The children (the framed surface) render unconditionally inside a modal dialog, and the
  // label is on the element that carries the dialog role: a label on the wrapper around it
  // names nothing, and the dialog is then announced as "dialog" alone.
  expect(screen.getByTestId("surface-body")).toBeTruthy();
  const dialog = screen.getByRole("dialog", { name: "Export as video" });
  expect(dialog.getAttribute("aria-label")).toBe("Export as video");
  expect(document.querySelectorAll("[aria-label='Export as video']")).toHaveLength(1);
});

test("the dialog is described by nothing: a whole surface is no description", () => {
  renderModal(vi.fn());

  // Mantine points aria-describedby at its own body part, which here would be the whole wizard
  // read out as one sentence. The shell mounts no such part, so the dialog states its name only.
  expect(screen.getByRole("dialog").hasAttribute("aria-describedby")).toBe(false);
});

test("the modal renders without its own close button so the framed header owns the close", () => {
  renderModal(vi.fn());

  // withCloseButton is false: the modal renders no built-in close affordance, so the
  // only close control is the one the framed header provides.
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
});

test("the escape key dispatches the supplied onClose", () => {
  const onClose = vi.fn();
  renderModal(onClose);

  // The Modal closes on Escape; the shell forwards that to the caller's handler,
  // which the surfaces wire to their close dispatch.
  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("under the studio's theme, the dialog fills the studio and its shell fills the dialog", () => {
  // The bound is the stylesheet's, scoped under `.mtya-studio`, and a DOM environment applies
  // no author stylesheet, so what is held here is the half the components own: the theme names
  // the dialog's parts, the modal lands in the studio's own portal node, and the shell's column
  // hangs from the dialog box and its body. The browser suite measures the boxes themselves.
  render(
    <MantineProvider theme={mountayaStudioTheme}>
      <div className="mtya-studio">
        <StudioPortalScope>
          <FullscreenModal ariaLabel="Export as video" onClose={vi.fn()}>
            <div data-testid="surface-body">body</div>
          </FullscreenModal>
        </StudioPortalScope>
      </div>
    </MantineProvider>,
  );

  const root = document.querySelector(".mtya-studio .mtya-modal[data-full-screen]");
  expect(root, "the dialog is not drawn inside the studio").toBeTruthy();
  expect(root?.querySelector(".mtya-modal-overlay")).toBeTruthy();
  expect(root?.querySelector(".mtya-modal-inner")).toBeTruthy();

  const content = screen.getByRole("dialog");
  expect(content.classList.contains("mtya-modal-content")).toBe(true);
  expect(content.classList.contains("mtya-fullscreen-content")).toBe(true);

  const body = screen.getByTestId("surface-body").closest(".mtya-fullscreen-body");
  expect(body, "the shell's body carries no fullscreen class").toBeTruthy();
  expect(body?.querySelector(".mtya-fullscreen-shell")).toBeTruthy();
});
