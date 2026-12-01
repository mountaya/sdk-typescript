// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { SectionCard } from "./SectionCard.js";

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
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

test("the one card of a section holds its content and no heading of its own", () => {
  render(
    <MantineProvider>
      <SectionCard>
        <p>fields</p>
      </SectionCard>
    </MantineProvider>,
  );

  expect(screen.getByText("fields")).toBeTruthy();
  expect(screen.queryByRole("heading")).toBeNull();
});

test("a card that shares its section says what it is, a level under the section", () => {
  render(
    <MantineProvider>
      <SectionCard heading={{ description: "How a visitor reaches the place.", title: "Contact" }}>
        <p>fields</p>
      </SectionCard>
    </MantineProvider>,
  );

  const heading = screen.getByRole("heading", { level: 4, name: "Contact" });

  expect(heading.classList.contains("mtya-section-card-title")).toBe(true);
  expect(screen.getByText("How a visitor reaches the place.")).toBeTruthy();
  expect(screen.getByText("fields")).toBeTruthy();
});

test("the card states its own shape, whatever a host's theme gives a Card", () => {
  // A host's theme sets a Card's defaults: here a borderless, unpadded one. A published card
  // that inherited them would be the settings-card shape only by coincidence.
  const { container } = render(
    <MantineProvider
      theme={{
        components: { Card: { defaultProps: { padding: 0, radius: 0, withBorder: false } } },
      }}
    >
      <SectionCard>
        <p>fields</p>
      </SectionCard>
    </MantineProvider>,
  );

  const card = container.querySelector(".mantine-Card-root");

  expect(card?.hasAttribute("data-with-border")).toBe(true);
  expect(card?.getAttribute("style")).toContain("--paper-radius: var(--mantine-radius-md)");
  expect(card?.getAttribute("style")).toContain("--card-padding: var(--mantine-spacing-lg)");
});
