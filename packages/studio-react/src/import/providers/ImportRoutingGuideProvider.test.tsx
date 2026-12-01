// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { ImportRoutingGuideProvider, useImportRoutingGuide } from "./ImportRoutingGuideProvider.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia on mount; happy-dom omits it.
beforeEach(() => {
  // The "seen" flag this provider reads is the whole subject here, so every test starts from a
  // storage of its own: the document's lives as long as the file does, and a flag one test set
  // would meet the next as a returning browser. A Map rather than a partial stub: the module
  // reads and writes through the real two-method shape, and a stub answering only `getItem`
  // would let the write half pass untested.
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key: string) => store.delete(key),
    setItem: (key: string, value: string) => store.set(key, value),
  });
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
});

/**
 * GUIDE_HEADING is a line only the open guide renders. AppModal composes Mantine's
 * parts, so the surface is identified by its own copy rather than by a dialog role.
 */
const GUIDE_HEADING = "A more precise line";

/** GuideOpener is the smallest consumer of the context: one control that asks for the guide. */
const GuideOpener = () => {
  const { open } = useImportRoutingGuide();

  return (
    <button onClick={open} type="button">
      Open the guide
    </button>
  );
};

const renderWith = (ui: UiStoreApi) =>
  render(
    <StudioProvider data={{ store: ui }}>
      {/* env="test" renders a Mantine transition's end state at once, so the dialog's
            body mounts in the same flush that opens it, with no animation frame to wait for. */}
      <MantineProvider env="test">
        <MountayaElementsProvider>
          <ImportRoutingGuideProvider>
            <GuideOpener />
          </ImportRoutingGuideProvider>
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );

test("introduces itself the first time a browser opens the import surface", () => {
  const ui = createUiStore();
  renderWith(ui);

  // Nothing on screen while the reader is elsewhere in the studio.
  expect(screen.queryByText(GUIDE_HEADING)).toBeNull();

  act(() => ui.getState().setOpenContent("import"));

  // The import's whole value is the trail matching, and a door reachable only from the
  // import fork sits AFTER the decision has been framed.
  expect(screen.getByText(GUIDE_HEADING)).toBeTruthy();
});

test("does not introduce itself twice on the same browser", () => {
  const first = createUiStore();
  const view = renderWith(first);
  act(() => first.getState().setOpenContent("import"));
  expect(screen.getByText(GUIDE_HEADING)).toBeTruthy();
  view.unmount();

  // A reader importing their fifth file is not asking to be taught; a dialog that
  // reappears every time becomes a thing to dismiss rather than read.
  const second = createUiStore();
  renderWith(second);
  act(() => second.getState().setOpenContent("import"));

  expect(screen.queryByText(GUIDE_HEADING)).toBeNull();
});

test("stays reachable on demand once it has introduced itself", () => {
  const ui = createUiStore();
  ui.getState().setOpenContent("import");
  renderWith(ui);
  // Consume the once-per-browser introduction, then dismiss it.
  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0] as HTMLElement);
  expect(screen.queryByText(GUIDE_HEADING)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));

  expect(screen.getByText(GUIDE_HEADING)).toBeTruthy();
});

test("a consumer mounted outside the provider offers a dead control, not a crash", () => {
  // The default context value is a no-op on purpose: a unit test mounting one control
  // in isolation should render it, not throw.
  render(
    <StudioProvider data={{ store: createUiStore() }}>
      <MantineProvider env="test">
        <MountayaElementsProvider>
          <GuideOpener />
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );

  const opener = screen.getByRole("button", { name: "Open the guide" });
  expect(() => fireEvent.click(opener)).not.toThrow();
  expect(screen.queryByText(GUIDE_HEADING)).toBeNull();
});

test("the provider hands the host's pictures to the dialog, and asks for none of its own", () => {
  const ui = createUiStore();
  ui.getState().setOpenContent("import");
  const pictures = {
    matched: "https://cdn.host.test/guide/snap-on.webp",
    recorded: "https://cdn.host.test/guide/snap-off.webp",
  };

  const view = render(
    <StudioProvider data={{ store: ui }}>
      <MantineProvider env="test">
        <MountayaElementsProvider>
          <ImportRoutingGuideProvider pictures={pictures}>
            <GuideOpener />
          </ImportRoutingGuideProvider>
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));

  expect(screen.getAllByRole("img").map((image) => image.getAttribute("src"))).toEqual([
    pictures.recorded,
    pictures.matched,
  ]);

  // A provider handed nothing, which is every host that has not answered: no image at all.
  view.unmount();
  renderWith(ui);
  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));

  expect(screen.getByText(GUIDE_HEADING)).toBeTruthy();
  expect(screen.queryAllByRole("img")).toEqual([]);
});
