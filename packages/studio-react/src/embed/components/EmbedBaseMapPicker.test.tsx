// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { StudioProvider } from "../../headless/providers/studio.js";
import { type BaseMapOption, EmbedBaseMapPicker } from "./EmbedBaseMapPicker.js";

/**
 * EmbedBaseMapPicker is the embed wizard's base-map card grid. These tests assert it
 * renders the catalog terrains as cards under the shared picker-card testid contract and
 * that choosing a card reports the terrain slug through onChange (the caller patches the
 * terrain off it).
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// A small terrain catalog, hand-built so the picker renders without the layers
// manifest: it consumes resolved options, it does not build them.
const TERRAINS: readonly BaseMapOption[] = [
  { label: "Topographic", value: "topo" },
  { label: "Satellite", value: "satellite" },
];

const renderPicker = (
  props: Partial<Parameters<typeof EmbedBaseMapPicker>[0]> = {},
  layerThumbnail?: (kind: "overlay" | "terrain", slug: string) => string | undefined,
) =>
  render(
    <MantineProvider>
      <StudioProvider assets={{ layerThumbnail: layerThumbnail }}>
        <EmbedBaseMapPicker
          label="Base map"
          onChange={() => {}}
          options={TERRAINS}
          value="topo"
          {...props}
        />
      </StudioProvider>
    </MantineProvider>,
  );

test("renders the catalog terrains as cards", () => {
  renderPicker();

  expect(screen.getByTestId("picker-card-embed-terrain-topo")).toBeTruthy();
  expect(screen.getByTestId("picker-card-embed-terrain-satellite")).toBeTruthy();
  expect(screen.getByTestId("picker-card-embed-terrain-topo").textContent).toContain("Topographic");
});

test("selecting a terrain card emits the chosen slug", () => {
  const onChange = vi.fn();
  renderPicker({ onChange });

  fireEvent.click(screen.getByTestId("picker-card-embed-terrain-satellite"));

  expect(onChange).toHaveBeenCalledWith("satellite");
});

test("a card draws the picture the host serves for its terrain", () => {
  renderPicker({}, (kind, slug) => `/${kind}s/${slug}.webp`);

  const image = screen.getByAltText("Topographic");

  expect(image.getAttribute("src")).toBe("/terrains/topo.webp");
});

test("a host with no picture leaves the card named and medialess", () => {
  // The seam's defined absence. An <Image> pointed at nothing draws a broken tile INSIDE the
  // card, which reads as a failed load rather than as a studio whose host serves no artwork.
  renderPicker();

  expect(screen.queryByAltText("Topographic")).toBeNull();
  expect(screen.getByTestId("picker-card-embed-terrain-topo").textContent).toContain("Topographic");
});

test("the description reads under the label, as every other labelled picker's does", () => {
  renderPicker({ description: "The terrain your embedded maps open on." });

  expect(screen.getByText("The terrain your embedded maps open on.")).toBeTruthy();
});

test("a locked picker shows the chosen terrain and lets no card change it", () => {
  const onChange = vi.fn();
  renderPicker({ locked: true, onChange });

  const satellite = screen.getByTestId("picker-card-embed-terrain-satellite");
  fireEvent.click(satellite);

  expect(satellite.getAttribute("data-locked")).toBe("true");
  expect(onChange).not.toHaveBeenCalled();
});
