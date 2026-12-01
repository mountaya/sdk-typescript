// @vitest-environment happy-dom

import { Button, MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { Glyph } from "../../internal/components/Glyph.js";
import { EmptyState } from "./EmptyState.js";

afterEach(cleanup);

/**
 * The glyph a caller passes in. A real one rather than a bare `<svg />`, because half the
 * assertions below are about WHERE the glyph sits relative to the copy, and a stand-in that
 * renders a different node shape would answer those questions about the stand-in.
 */
const icon = <Glyph name="search-empty" />;

const renderState = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

test("renders the title, description, and action", () => {
  renderState(
    <EmptyState
      action={<Button>Create one</Button>}
      description="Nothing matches your search."
      icon={icon}
      title="No results"
    />,
  );

  expect(screen.getByText("No results")).toBeTruthy();
  expect(screen.getByText("Nothing matches your search.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Create one" })).toBeTruthy();
});

test("omits the description and action when not supplied", () => {
  renderState(<EmptyState icon={icon} title="Empty" />);

  expect(screen.getByText("Empty")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

test("the default size renders the title as an order-4 heading", () => {
  renderState(<EmptyState icon={icon} title="Nothing here" />);

  // The full-size block keeps the established order-4 heading.
  expect(screen.getByRole("heading", { level: 4, name: "Nothing here" })).toBeTruthy();
});

test("the compact size renders the title as a smaller order-5 heading", () => {
  renderState(<EmptyState icon={icon} size="compact" title="Nothing here" />);

  // The compact block tightens the heading to order-5 for a narrow sidenav.
  expect(screen.getByRole("heading", { level: 5, name: "Nothing here" })).toBeTruthy();
});

test("the compact size renders the description at the xs font size", () => {
  renderState(
    <EmptyState
      description="Add your first one below."
      icon={icon}
      size="compact"
      title="Nothing yet"
    />,
  );

  // The compact block drops the description to the dense xs tier; Mantine threads
  // the size into the Text font-size custom property.
  const description = screen.getByText("Add your first one below.");
  expect(description.getAttribute("style") ?? "").toContain("--mantine-font-size-xs");
});

test("the inline size renders the title as the ask bar's label, not a heading", () => {
  renderState(<EmptyState icon={icon} size="inline" title="Nothing here" />);

  // The inline block sits a few rows from the co-pilot ask bar and is built to its
  // measurements, so its title is that bar's medium-weight xs label rather than a
  // heading. It is also the honest element: an in-list note explaining an absence is
  // not a section of the document.
  expect(screen.queryByRole("heading", { name: "Nothing here" })).toBeNull();

  const title = screen.getByText("Nothing here");
  expect(title.getAttribute("style") ?? "").toContain("--mantine-font-size-xs");
  expect(title.getAttribute("style") ?? "").toContain("500");
});

test("the inline size leads with the glyph beside the copy rather than above it", () => {
  renderState(
    <EmptyState description="Nothing pending." icon={icon} size="inline" title="Nothing yet" />,
  );

  // Row orientation: the glyph is a SIBLING of the copy column, not a block stacked
  // above it, which is what keeps an in-list explainer to roughly one row of height.
  // Nucleo glyphs carry no class, so the svg is reached by a scoped query.
  const copy = screen.getByText("Nothing yet").parentElement;
  expect(copy?.querySelector("svg")).toBeNull();
  expect(copy?.previousElementSibling?.querySelector("svg")).toBeTruthy();
});

test("the inline glyph anchors to the title's line, not to the block's middle", () => {
  renderState(
    <EmptyState
      description="Nothing pending. Add one from the control below to get started."
      icon={icon}
      size="inline"
      title="Nothing yet"
    />,
  );

  // The description runs to one line or three depending on the copy, the language, and
  // the panel width. Centred, the chip drifts down with it and the same block reads with
  // its glyph beside the heading in one language and floating in the margin in another.
  const row = screen.getByText("Nothing yet").parentElement?.parentElement as HTMLElement | null;

  expect(row?.style.getPropertyValue("--group-align")).toBe("flex-start");
});

test("the compact size stacks the glyph above the copy", () => {
  renderState(
    <EmptyState description="Nothing pending." icon={icon} size="compact" title="Nothing yet" />,
  );

  // Column orientation: the glyph shares the centered stack with the copy, the
  // full-view treatment the inline row deliberately does not use.
  const copy = screen.getByRole("heading", { level: 5, name: "Nothing yet" }).parentElement;
  expect(copy?.querySelector("svg")).toBeTruthy();
});

test("the inline size renders the description at the xs font size", () => {
  renderState(
    <EmptyState description="Nothing pending." icon={icon} size="inline" title="Nothing yet" />,
  );

  // The inline block keeps the description at the dense xs tier, matching its
  // order-6 xs title.
  const description = screen.getByText("Nothing pending.");
  expect(description.getAttribute("style") ?? "").toContain("--mantine-font-size-xs");
});

test("the inline glyph is bare, and a step up from the chip it replaced", () => {
  renderState(<EmptyState icon={icon} size="inline" title="Nothing yet" />);

  // It takes no chip: a filled chip is an object on the surface, and inside a bordered
  // list box it would read as a row that had lost its content rather than as a note about the
  // box being empty. The ask bar a few rows above keeps its chip because the bar is a
  // control. Losing the chip costs weight, though (a filled 22px chip and a bare 22px
  // glyph do not carry the same beside the same line), so the box steps up to `md`.
  // Mantine resolves a named ThemeIcon size to its own size token, so the assertion
  // reads that token rather than a resolved length.
  const box = screen.getByText("Nothing yet").parentElement
    ?.previousElementSibling as HTMLElement | null;

  expect(box?.style.getPropertyValue("--ti-size")).toBe("var(--ti-size-md)");
  expect(box?.getAttribute("data-variant")).toBe("transparent");
});
