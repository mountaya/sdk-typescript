// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createIconProvider } from "@mountaya/elements/icons";

import { DialogSubject } from "./DialogSubject.js";

/** A marker set carrying the one activity these cases name. */
const markerIcons = createIconProvider({
  markup: { "activity-hiking-and-trail": '<path d="M2 16 L9 3 L16 16 Z" />' },
  name: "test-markers",
  paint: "fill",
});

const wrap = ({ children }: { children: ReactNode }) => (
  <MantineProvider>
    <MountayaElementsProvider markerIcons={markerIcons}>{children}</MountayaElementsProvider>
  </MantineProvider>
);

const renderWithProviders = (ui: ReactNode) => render(ui, { wrapper: wrap });

/**
 * DialogSubject is the identity line a dialog header states under its title. These
 * tests pin the parts that appear only when they have something to say (the
 * separator, the ascent caption, the activity glyph) and the shrink order that
 * decides what survives when the name is longer than the header.
 */

afterEach(cleanup);

test("a subject with no measurements reads as its name alone", () => {
  const { container } = renderWithProviders(<DialogSubject name="Tour du Mont Blanc" />);

  // A dot with nothing on its right is a dangling mark, so the separator belongs to
  // the measurements rather than to the name.
  expect(screen.getByText("Tour du Mont Blanc")).toBeTruthy();
  expect(container.textContent).not.toContain("·");
});

test("a distance with no ascent shows the separator once and no ascent caption", () => {
  const { container } = renderWithProviders(
    <DialogSubject ascent="" distance="28.4 km" name="Tour du Mont Blanc" />,
  );

  expect(screen.getByText("28.4 km")).toBeTruthy();
  // One separator, between the name and the metrics: RowMetadata adds its own only
  // when BOTH a distance and an ascent are present.
  expect(container.textContent?.match(/·/g)).toHaveLength(1);
  expect(container.querySelector("svg")).toBeNull();
});

test("an ascent with no distance keeps its trend caption and adds no stray separator", () => {
  const { container } = renderWithProviders(
    <DialogSubject ascent="2 100 m" distance="" name="Tour du Mont Blanc" />,
  );

  expect(screen.getByText("2 100 m")).toBeTruthy();
  expect(container.textContent?.match(/·/g)).toHaveLength(1);
  // The trend arrow captions the ascent, so it renders only beside a present one.
  expect(container.querySelector("svg")).toBeTruthy();
});

test("a long name gives up its width rather than pushing the measurements out", () => {
  const name = "A".repeat(200);
  renderWithProviders(<DialogSubject ascent="2 100 m" distance="28.4 km" name={name} />);

  // The name is the line's one flexible part: it truncates while the fixed-form
  // measurements stay legible. Asserted on the truncate marker Mantine sets, since
  // happy-dom computes no layout.
  expect(screen.getByText(name).getAttribute("data-truncate")).toBe("end");
  expect(screen.getByText("28.4 km")).toBeTruthy();
  expect(screen.getByText("2 100 m")).toBeTruthy();
});

test("a qualifier sits between the name and the measurements", () => {
  const { container } = renderWithProviders(
    <DialogSubject
      ascent="640 m"
      distance="8.2 km"
      name="Tour du Mont Blanc"
      qualifier="The Climb"
    />,
  );

  // A segment name identifies nothing on its own, so the scope narrows the itinerary
  // rather than replacing it, and the measurements follow the scope.
  expect(container.textContent).toMatch(/Tour du Mont Blanc.*The Climb.*8\.2 km/);
});

test("a subject with no activity paints no glyph", () => {
  const { container } = renderWithProviders(<DialogSubject name="Weekend rides" />);

  // A collection, an API key, and a security boundary are named resources with no
  // activity; the badge is simply absent rather than an empty tinted square.
  expect(container.querySelector("[style*='--mtya-activity-badge-size']")).toBeNull();
});

test("an activity glyph renders at the identity line's reduced size", () => {
  const { container } = renderWithProviders(
    <DialogSubject name="Tour du Mont Blanc" slug="hiking-and-trail" />,
  );

  const badge = container.querySelector("[style*='--mtya-activity-badge-size']") as HTMLElement;
  expect(badge.style.getPropertyValue("--mtya-activity-badge-size")).toBe("1.1rem");
  expect(badge.style.getPropertyValue("--mtya-activity-glyph-size")).toBe("0.7rem");
});
