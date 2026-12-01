// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { createIntlFormatters } from "@mountaya/studio/seams";

import { StudioProvider } from "../../headless/providers/studio.js";
import { type DefaultView, DefaultViewControl, emptyDefaultView } from "./DefaultViewControl.js";

/**
 * DefaultViewControl is the embed's default-view body: a single capture-from-preview
 * button over a read-only readout of the captured camera. These tests drive the
 * capture (which the wizard wires to read the preview and write the view), assert the
 * readouts reflect the captured view, and assert the button shows a pending state
 * while the round-trip is in flight. The control owns no map and no view state.
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

const Providers = ({ children, locale }: { children: ReactNode; locale?: string }) => (
  <MantineProvider>
    <StudioProvider
      behavior={{
        seams: locale === undefined ? undefined : { formatters: createIntlFormatters(locale) },
      }}
    >
      {children}
    </StudioProvider>
  </MantineProvider>
);

const aView: DefaultView = { bearing: 120, center: [6.88, 45.85], pitch: 60, zoom: 14.5 };

const captureButton = () => screen.getByRole("button", { name: /set current view as default/i });

test("clicking capture invokes onCapture (the wizard reads the preview and writes the view)", async () => {
  const onCapture = vi.fn(() => Promise.resolve());

  render(
    <Providers>
      <DefaultViewControl onCapture={onCapture} view={emptyDefaultView} />
    </Providers>,
  );

  fireEvent.click(captureButton());

  await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));
});

test("the readouts reflect the captured view (zoom, bearing, pitch, center)", () => {
  render(
    <Providers>
      <DefaultViewControl onCapture={vi.fn(() => Promise.resolve())} view={aView} />
    </Providers>,
  );

  // The zoom reads to one decimal and the bearing + pitch as rounded degrees. The center is
  // stored [lng, lat] and reads latitude first, each with its hemisphere, through the one
  // spelling of a position a person reads, so this readout and the right-click menu's cannot
  // print one place two ways.
  expect(screen.getByText("14.5")).toBeTruthy();
  expect(screen.getByText("120°")).toBeTruthy();
  expect(screen.getByText("60°")).toBeTruthy();
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
});

test("an unset view shows a dash for every channel", () => {
  render(
    <Providers>
      <DefaultViewControl onCapture={vi.fn(() => Promise.resolve())} view={emptyDefaultView} />
    </Providers>,
  );

  // Every channel reads an en dash before a capture: zoom, bearing, pitch, and center. The
  // studio writes no em dash on screen.
  expect(screen.getAllByText("\u2013").length).toBe(4);
  expect(screen.queryByText("\u2014")).toBeNull();
});

test("the capture button shows a pending state until the round-trip settles", async () => {
  // A capture whose resolution the test controls, so the in-flight pending state is
  // observable between the click and the settle.
  let settle: () => void = () => {};
  const onCapture = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
  );

  render(
    <Providers>
      <DefaultViewControl onCapture={onCapture} view={emptyDefaultView} />
    </Providers>,
  );

  const button = captureButton();
  fireEvent.click(button);

  // While the preview round-trip is in flight the button is in its loading state.
  await waitFor(() => expect(button.hasAttribute("data-loading")).toBe(true));

  settle();

  // It clears once the capture settles.
  await waitFor(() => expect(button.hasAttribute("data-loading")).toBe(false));
});

test("the zoom is written in the HOST's locale, and the center in the one spelling of a position", () => {
  // `toFixed` has one decimal mark, and it is the ASCII one: a zoom written through it reads
  // `14.5` in a French studio, beside distances the same panel writes as `12,4 km`. A position
  // is exempt: a comma decimal mark beside the comma that parts two coordinates is the
  // ambiguity it exists to avoid, so it reads the same in every language.
  render(
    <Providers locale="fr-FR">
      <DefaultViewControl onCapture={vi.fn(() => Promise.resolve())} view={aView} />
    </Providers>,
  );

  expect(screen.getByText("14,5")).toBeTruthy();
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
});

test("a center south of the equator and west of Greenwich names both hemispheres", () => {
  render(
    <Providers>
      <DefaultViewControl
        onCapture={vi.fn(() => Promise.resolve())}
        view={{ ...aView, center: [-70.25, -33.5] }}
      />
    </Providers>,
  );

  expect(screen.getByText("33.5000°S 70.2500°W")).toBeTruthy();
});
