// @vitest-environment happy-dom

import { MantineProvider, Radio } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { RadioOptionCard } from "./RadioOptionCard.js";

afterEach(cleanup);

// Mantine's Radio.Card reads matchMedia; happy-dom omits it.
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

const renderCard = (card: ReactNode) =>
  render(
    <MantineProvider>
      <Radio.Group value="drone">{card}</Radio.Group>
    </MantineProvider>,
  );

test("renders the title and description", () => {
  renderCard(
    <RadioOptionCard
      checked
      description="A sweeping aerial orbit"
      glyph="camera-mode-helicopter"
      title="Drone"
      value="drone"
    />,
  );

  expect(screen.getByText("Drone")).toBeTruthy();
  expect(screen.getByText("A sweeping aerial orbit")).toBeTruthy();
});

test("renders a title-only card when no description is given", () => {
  renderCard(
    <RadioOptionCard checked={false} glyph="camera-mode-helicopter" title="GPX" value="gpx" />,
  );

  // A compact list card carries its whole label in the title, so the dimmed
  // description line is absent rather than empty.
  expect(screen.getByText("GPX")).toBeTruthy();
  expect(screen.getByRole("radio")).toBeTruthy();
});

test("renders a media element in place of the icon when media is given", () => {
  renderCard(
    <RadioOptionCard
      checked={false}
      description="A ready-made preset"
      glyph="camera-mode-helicopter"
      media={<div data-testid="aspect-glyph" />}
      title="Widescreen"
      value="widescreen"
    />,
  );

  // The leading affordance prefers the media element: when media is supplied the
  // icon ThemeIcon is not rendered at all, glyph included.
  expect(screen.getByTestId("aspect-glyph")).toBeTruthy();
  expect(document.querySelector(".mantine-ThemeIcon-root")).toBeNull();
});

test("renders the icon glyph when no media is given", () => {
  renderCard(
    <RadioOptionCard
      checked={false}
      description="A smart fly-through"
      glyph="camera-mode-helicopter"
      title="Smart"
      value="smart"
    />,
  );

  // With no media the card falls back to the glyph framed in the ThemeIcon.
  expect(document.querySelector(".mantine-ThemeIcon-root svg")).toBeTruthy();
});

test("renders the specs line only when specs are supplied", () => {
  const { rerender } = renderCard(
    <RadioOptionCard
      checked={false}
      description="A ready-made preset"
      specs="1080p · 16:9 · 30 fps · 12 Mbps"
      title="Widescreen"
      value="widescreen"
    />,
  );

  expect(screen.getByText("1080p · 16:9 · 30 fps · 12 Mbps")).toBeTruthy();

  rerender(
    <MantineProvider>
      <Radio.Group value="drone">
        <RadioOptionCard
          checked={false}
          description="No specs here"
          glyph="camera-mode-helicopter"
          title="Custom"
          value="custom"
        />
      </Radio.Group>
    </MantineProvider>,
  );

  expect(screen.queryByText("1080p · 16:9 · 30 fps · 12 Mbps")).toBeNull();
});

test("reflects the checked state on its radio control", () => {
  renderCard(
    <RadioOptionCard
      checked
      description="Selected option"
      glyph="camera-mode-helicopter"
      title="Drone"
      value="drone"
    />,
  );

  // Radio.Card renders a role="radio" control carrying the checked state, so the
  // selected affordance is addressable as a checked radio.
  expect(screen.getByRole("radio", { checked: true })).toBeTruthy();
});

test("blocks selection when disabled", () => {
  renderCard(
    <RadioOptionCard
      checked={false}
      description="Locked while the director drives"
      disabled
      glyph="camera-mode-helicopter"
      title="Drone"
      value="drone"
    />,
  );

  // A disabled card disables its radio control, so the option cannot be selected
  // while the group it belongs to is inactive.
  const radio = screen.getByRole("radio");
  expect((radio as HTMLButtonElement).disabled).toBe(true);
});
