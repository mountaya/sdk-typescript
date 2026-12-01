// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { joinMetadata, METADATA_SEPARATOR, RowMetadata } from "./RowMetadata.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

const renderMetadata = (props: { ascent: string; distance: string }) =>
  render(
    <MantineProvider>
      <RowMetadata {...props} />
    </MantineProvider>,
  );

/**
 * ascentCaption returns the glyph captioning the ascent value, or null when the value
 * stands uncaptioned. The trend glyph is the ascent's own caption, so it is read from
 * the group that pairs the two rather than from the line as a whole.
 */
const ascentCaption = (ascent: HTMLElement): Element | null =>
  ascent.closest(".mantine-Group-root")?.querySelector("svg") ?? null;

test("renders the distance, the interpunct separator, and the ascent with its trend glyph", () => {
  renderMetadata({ ascent: "600 m", distance: "9 km" });

  // Both metrics render as their own inline text, with the interpunct between them
  // and the small ascent trend glyph as the ascent's caption.
  expect(screen.getByText("9 km")).toBeTruthy();
  expect(screen.getByText("·")).toBeTruthy();
  expect(ascentCaption(screen.getByText("600 m"))).toBeTruthy();
});

test("ascent only: shows the trend glyph and ascent with no separator", () => {
  renderMetadata({ ascent: "600 m", distance: "" });

  expect(ascentCaption(screen.getByText("600 m"))).toBeTruthy();
  // With no distance there is nothing to separate from, so the interpunct is gone.
  expect(screen.queryByText("·")).toBeNull();
});

test("distance only: shows the distance with no separator and no trend glyph", () => {
  const { container } = renderMetadata({ ascent: "", distance: "9 km" });

  expect(screen.getByText("9 km")).toBeTruthy();
  // With no ascent there is no caption glyph and no separator to draw.
  expect(container.querySelector("svg")).toBeNull();
  expect(screen.queryByText("·")).toBeNull();
});

test("neither part: renders nothing", () => {
  const { container } = renderMetadata({ ascent: "", distance: "" });

  // RowMetadata collapses to null when no metric is present, so the row reads as
  // its name alone: no trend glyph and no separator. (The provider injects a
  // media-query <style> into the container, so we assert on the absence of
  // RowMetadata's own output rather than an empty container.)
  expect(container.querySelector("svg")).toBeNull();
  expect(screen.queryByText("·")).toBeNull();
});

test("joinMetadata drops the absent parts before joining, so no separator dangles", () => {
  // The formatters answer an empty string for a metric the record does not carry, which is
  // what makes this the right shape: a caller hands their results straight in rather than
  // guarding each one, and a row with only a distance reads "12 km" instead of "12 km · · ".
  expect(joinMetadata(["12 km", "", "↗ 400 m"])).toBe(`12 km${METADATA_SEPARATOR}↗ 400 m`);
  expect(joinMetadata(["12 km", "", ""])).toBe("12 km");
  expect(joinMetadata(["", "", ""])).toBe("");
});

test("joinMetadata pads the separator where the renderer trims it", () => {
  // A STRING has no flex gap to space its parts, which is the whole difference between this
  // and the component beside it: trimming here would run two values together.
  expect(joinMetadata(["a", "b"])).toContain(" · ");
});
