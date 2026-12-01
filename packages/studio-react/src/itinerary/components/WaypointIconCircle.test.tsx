// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

// The icon picker is code-split and pulls in Mantine's picker widgets; stub it so the circle
// mounts without driving those internals. It is only reached inside the popover, which these
// size assertions never open; the stub is what keeps that true rather than incidental.
vi.mock("./WaypointIconPicker.js", () => ({
  WaypointIconPicker: () => <button type="button">pick tent</button>,
}));

const { WaypointIconCircle } = await import("./WaypointIconCircle.js");

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Popover reads matchMedia; happy-dom omits it.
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

const renderCircle = () =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <WaypointIconCircle
          color="#2196f3"
          icon="droplet"
          label="Change waypoint color and icon"
          waypointId="wp-a"
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

test("the disk renders at the compact 28px circle size", () => {
  renderCircle();

  // The disc is the inline-styled Box behind the trigger button; its width/height
  // are the 28px CIRCLE_SIZE (React serializes the numeric style values as px) so
  // the circle sits centered against the row's two lines without crowding them.
  const trigger = screen.getByRole("button", { name: "Change waypoint color and icon" });
  const disk = trigger.querySelector("div") as HTMLElement;
  expect(disk).toBeTruthy();
  expect(disk.style.width).toBe("28px");
  expect(disk.style.height).toBe("28px");
});

test("the glyph renders at the 16px glyph size, keeping a colored ring around it", () => {
  renderCircle();

  // The glyph carries its size on the SVG width/height attributes; the 16px
  // iconSizes.sm glyph leaves a clear colored ring inside the 28px SWATCH_SIZE disc,
  // the same glyph-to-disc proportion as the on-map sprite.
  const trigger = screen.getByRole("button", { name: "Change waypoint color and icon" });
  const glyph = trigger.querySelector("svg") as SVGElement;
  expect(glyph).toBeTruthy();
  expect(glyph.getAttribute("width")).toBe("16");
  expect(glyph.getAttribute("height")).toBe("16");
});

test("disabled: the disk is aria-disabled and mounts no color/icon popover", () => {
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <WaypointIconCircle
          color="#2196f3"
          disabled
          icon="droplet"
          label="Change waypoint color and icon"
          waypointId="wp-a"
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  const button = screen.getByRole("button", { name: "Change waypoint color and icon" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  // The disc still paints its glyph for context, but there is no popover trigger wiring,
  // so the icon / color pickers never mount.
  expect(screen.queryByText("pick tent")).toBeNull();
  expect(button.querySelector("svg")).toBeTruthy();
});

test("Escape dismisses the open picker, wherever focus is", async () => {
  // The gesture the segment speed editor answers to. Mantine hangs `closeOnEscape` off a
  // handler on the DROPDOWN, so it fires only while focus is inside it, and this popover traps
  // no focus: the click that opens it leaves focus on the disc, where Escape would reach
  // nothing at all. The listener is on the window for exactly that reason: it answers with
  // focus on the disc, in the picker, or on the map canvas underneath.
  renderCircle();

  fireEvent.click(screen.getByRole("button", { name: "Change waypoint color and icon" }));
  expect(await screen.findByText("pick tent")).toBeTruthy();

  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
  });

  await waitFor(() => expect(screen.queryByText("pick tent")).toBeNull());
});
