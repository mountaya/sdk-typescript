// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, type MockInstance, test, vi } from "vite-plus/test";

import { StudioSectionBoundary } from "./StudioSectionBoundary.js";

afterEach(cleanup);

/** The error the layers surface of these cases throws on render. */
const SURFACE_FAULT = "the layers surface threw";

/** FaultySurface throws on every render, as a panel with a defect in its render does. */
const FaultySurface = () => {
  throw new Error(SURFACE_FAULT);
};

/**
 * The calls a spy on `console.error` saw that carry anything but the planted fault. React
 * reports each error a boundary catches there, and a case that silences the report of its own
 * fixture holds this to empty, so an error it did not plant still fails it.
 */
const unplantedReports = (spy: MockInstance<typeof console.error>) =>
  spy.mock.calls.filter(
    (call) => !call.some((arg: unknown) => arg instanceof Error && arg.message === SURFACE_FAULT),
  );

/**
 * PanelSwitch mounts the boundary over one of two surfaces, as the studio mounts it over
 * whichever panel is open, with or without a key that names the surface shown.
 */
const PanelSwitch = ({ keyed }: { keyed: boolean }) => {
  const [panel, setPanel] = useState<"layers" | "preferences">("layers");
  const surface = panel === "layers" ? <FaultySurface /> : <div>Preferences surface</div>;

  return (
    <MantineProvider>
      <button onClick={() => setPanel("preferences")} type="button">
        open preferences
      </button>
      {keyed ? (
        <StudioSectionBoundary key={panel}>{surface}</StudioSectionBoundary>
      ) : (
        <StudioSectionBoundary>{surface}</StudioSectionBoundary>
      )}
    </MantineProvider>
  );
};

test("a surface that throws is replaced by the retry card", () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  render(<PanelSwitch keyed />);

  expect(screen.getByRole("button", { name: "Reload panel" })).toBeTruthy();
  expect(consoleError).toHaveBeenCalled();
  expect(unplantedReports(consoleError)).toEqual([]);
});

test("a boundary keyed by what it shows lets the caught error leave with the surface that threw", () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  render(<PanelSwitch keyed />);
  fireEvent.click(screen.getByRole("button", { name: "open preferences" }));

  expect(screen.getByText("Preferences surface")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reload panel" })).toBeNull();
  expect(unplantedReports(consoleError)).toEqual([]);
});

test("a boundary with no key holds the error over whatever it wraps next, until its retry", () => {
  // What the docblock states: the mount is what names the surface. Without a key the retry
  // card stands over the next surface, and the retry is what shows it.
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  render(<PanelSwitch keyed={false} />);
  fireEvent.click(screen.getByRole("button", { name: "open preferences" }));

  expect(screen.queryByText("Preferences surface")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Reload panel" }));
  expect(screen.getByText("Preferences surface")).toBeTruthy();
  expect(unplantedReports(consoleError)).toEqual([]);
});
