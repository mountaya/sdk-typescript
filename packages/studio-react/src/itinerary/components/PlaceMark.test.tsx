// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";

import { SWATCH_SIZE } from "../../rules/sizing.js";
import { PlaceMark } from "./PlaceMark.js";

/**
 * The disc a waypoint is drawn as in a list: its tint, its glyph sized from the disc, and the
 * halo of a selected one.
 */

afterEach(cleanup);

const mount = (props: Parameters<typeof PlaceMark>[0]) => {
  const { container } = render(
    <MantineProvider>
      <MountayaElementsProvider>
        <PlaceMark {...props} />
      </MountayaElementsProvider>
    </MantineProvider>,
  );
  const mark = container.querySelector<HTMLElement>(".mtya-place-mark");
  if (mark === null) {
    throw new Error("the mark is not rendered");
  }

  return {
    color: mark.style.getPropertyValue("--mtya-place-mark-color"),
    glyph: mark.querySelector("svg"),
    halo: mark.getAttribute("data-halo"),
    size: mark.style.getPropertyValue("--mtya-place-mark-size"),
  };
};

test("paints the disc in the waypoint's color, at the size it is given", () => {
  const mark = mount({ color: "#e9501e", icon: "droplet", size: 40 });

  expect(mark.color).toBe("#e9501e");
  expect(mark.size).toBe("40px");
});

test("a waypoint with no color takes the default tint", () => {
  expect(mount({ color: null, icon: "droplet" }).color).toBe(DEFAULT_WAYPOINT_COLOR);
});

test("defaults the disc to the swatch size", () => {
  expect(mount({ color: null, icon: "droplet" }).size).toBe(`${SWATCH_SIZE}px`);
});

test("sizes the glyph from the disc by the one ratio, rounded to a whole pixel", () => {
  // Fifty-five hundredths of the disc: 22 of 40, and 17 of 30 (16.5 rounds up).
  expect(mount({ color: null, icon: "droplet", size: 40 }).glyph?.getAttribute("width")).toBe("22");
  expect(mount({ color: null, icon: "droplet", size: 30 }).glyph?.getAttribute("width")).toBe("17");
});

test("a waypoint with no icon draws the fallback glyph, and never an empty disc", () => {
  const fallback = mount({ color: null, icon: null });
  const named = mount({ color: null, icon: "droplet" });

  expect(fallback.glyph).not.toBeNull();
  expect(fallback.glyph?.innerHTML).not.toBe(named.glyph?.innerHTML);
});

test("sets the halo attribute for a haloed mark, and none otherwise", () => {
  expect(mount({ color: null, halo: true, icon: "droplet" }).halo).toBe("true");
  expect(mount({ color: null, halo: false, icon: "droplet" }).halo).toBeNull();
  expect(mount({ color: null, icon: "droplet" }).halo).toBeNull();
});
