// @vitest-environment happy-dom

import { MantineProvider, Radio, Text } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { PickerCard } from "./PickerCard.js";

afterEach(cleanup);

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
  // The name's overflow hook constructs a ResizeObserver, which happy-dom does not ship; a
  // no-op stub lets the card render without it.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * renderInGroup mounts the card inside a Radio.Group, which is where Radio.Card reads its
 * checked state from: `selected` is the group's current value, so a card whose value matches
 * reads as checked.
 */
const renderInGroup = (selected: string, card: ReactNode) =>
  render(
    <MantineProvider>
      <Radio.Group value={selected}>{card}</Radio.Group>
    </MantineProvider>,
  );

test("renders its media slot and name", () => {
  renderInGroup(
    "topo",
    <PickerCard kindSlug="terrain" name="Topographic" value="topo">
      <Text>media</Text>
    </PickerCard>,
  );

  expect(screen.getByText("media")).not.toBeNull();
  expect(screen.getByText("Topographic")).not.toBeNull();
});

test("the name renders in a span that does not mark overflow at rest", () => {
  renderInGroup(
    "topo",
    <PickerCard kindSlug="terrain" name="Topographic" value="topo">
      <Text>media</Text>
    </PickerCard>,
  );

  // happy-dom reports scrollWidth as 0, so the hook measures no overflow and the reveal
  // attribute stays off: the name is a plain truncating span.
  const nameNode = screen.getByText("Topographic");

  expect(nameNode.tagName).toBe("SPAN");
  expect(nameNode.getAttribute("data-overflowing")).toBeNull();
});

test("the selected card reads as the checked radio", () => {
  renderInGroup(
    "satellite",
    <PickerCard kindSlug="terrain" name="Satellite" value="satellite">
      <Text>media</Text>
    </PickerCard>,
  );

  const card = screen.getByTestId("picker-card-terrain-satellite");

  expect(card.getAttribute("aria-checked")).toBe("true");
  expect(card.getAttribute("data-checked")).not.toBeNull();
});

test("an unselected card is not checked", () => {
  renderInGroup(
    "topo",
    <PickerCard kindSlug="terrain" name="Satellite" value="satellite">
      <Text>media</Text>
    </PickerCard>,
  );

  expect(screen.getByTestId("picker-card-terrain-satellite").getAttribute("aria-checked")).toBe(
    "false",
  );
});

test("a locked card carries data-locked and is non-interactive", () => {
  renderInGroup(
    "topo",
    <PickerCard kindSlug="terrain" locked name="Satellite" value="satellite">
      <Text>media</Text>
    </PickerCard>,
  );

  const card = screen.getByTestId("picker-card-terrain-satellite");

  // The lock forwards data-locked to the root and disables the underlying control; the
  // stylesheet pairs that with grayscale and a not-allowed cursor.
  expect(card.getAttribute("data-locked")).toBe("true");
  expect(card.hasAttribute("disabled")).toBe(true);
});

test("a card with no kindSlug writes no test id", () => {
  // The slug only names a test id, so a consumer who needs none states none.
  const { container } = renderInGroup(
    "topo",
    <PickerCard name="Topographic" value="topo">
      <span>media</span>
    </PickerCard>,
  );

  expect(container.querySelector("[data-testid^='picker-card-']")).toBeNull();
});
