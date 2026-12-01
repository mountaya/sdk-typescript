// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { Stat } from "./ProfileStat.js";

/**
 * One figure of the profile's stat strip: its caption over its value, a tint dot where the
 * figure belongs to a segment, and nothing at all while there is no value to show.
 */

afterEach(cleanup);

const mount = (props: { color?: string | undefined; value: string }) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <Stat color={props.color} glyph="ascent" label="Distance" value={props.value} />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

/** The tint dot: the one round box the stat draws. */
const tintDot = (container: HTMLElement): HTMLElement | null =>
  [...container.querySelectorAll<HTMLElement>("div")].find(
    (box) => box.style.borderRadius === "50%",
  ) ?? null;

test("shows the caption and the value", () => {
  mount({ value: "12.4 km" });

  expect(screen.getByText("Distance")).toBeTruthy();
  expect(screen.getByText("12.4 km")).toBeTruthy();
});

test("renders nothing for an empty value: no caption, no glyph, no box", () => {
  const { container } = mount({ value: "" });

  expect(screen.queryByText("Distance")).toBeNull();
  expect(container.querySelector("div")).toBeNull();
  expect(container.querySelector("svg")).toBeNull();
});

test("draws the tint dot in the color it is given, and none where it is given none", () => {
  const tinted = mount({ color: "#e9501e", value: "12.4 km" });
  expect(tintDot(tinted.container)?.style.backgroundColor).toBe("#e9501e");
  cleanup();

  expect(tintDot(mount({ value: "12.4 km" }).container)).toBeNull();
  cleanup();
  expect(tintDot(mount({ color: "", value: "12.4 km" }).container)).toBeNull();
});
