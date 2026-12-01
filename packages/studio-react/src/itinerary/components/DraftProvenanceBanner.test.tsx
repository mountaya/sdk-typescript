// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { DraftProvenanceBanner } from "./DraftProvenanceBanner.js";

/** The banner draws through Mantine and resolves its words through the copy bundle. */
const renderBanner = (node: ReactElement) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>{node}</MountayaElementsProvider>
    </MantineProvider>,
  );

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia / ResizeObserver; happy-dom omits both.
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
});

afterEach(() => vi.unstubAllGlobals());

test("the suggest variant renders the suggested-route title and the create-to-add guidance", () => {
  renderBanner(<DraftProvenanceBanner draftFlow="suggest" />);

  expect(screen.getByText("Suggested route - not saved yet")).toBeTruthy();
  expect(
    screen.getByText(
      "Adjust the route, then create your itinerary to start adding segments and waypoints.",
    ),
  ).toBeTruthy();
});

test("the import variant renders the imported-draft title and the create-to-add guidance", () => {
  renderBanner(<DraftProvenanceBanner draftFlow="import" />);

  expect(screen.getByText("Imported draft - not saved yet")).toBeTruthy();
  expect(
    screen.getByText(
      "Adjust the route, then create your itinerary to start adding segments and waypoints.",
    ),
  ).toBeTruthy();
});

test("the banner renders as an Alert region for assistive tech", () => {
  const { container } = renderBanner(<DraftProvenanceBanner draftFlow="suggest" />);

  // Mantine's Alert renders with role="alert"; assert the callout is exposed as one
  // region so the unsaved-draft notice reaches assistive tech.
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
});
