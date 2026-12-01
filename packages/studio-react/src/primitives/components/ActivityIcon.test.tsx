// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createIconProvider } from "@mountaya/elements/icons";

import { ActivityIcon } from "./ActivityIcon.js";

afterEach(cleanup);

/** A marker set carrying artwork for exactly one activity, so the absent case is real. */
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

test("draws the silhouette the installed marker set carries for the activity", () => {
  const { container } = render(<ActivityIcon slug="hiking-and-trail" />, { wrapper: wrap });

  // The badge chrome and the glyph inside it, both painted by the package's own stylesheet.
  expect(container.querySelector(".mtya-activity-badge")).not.toBeNull();
  expect(container.querySelector(".mtya-activity-glyph")).not.toBeNull();
});

test("renders nothing at all for an activity the set has no artwork for", () => {
  // Not an empty chip. A tinted square with no mark in it reads as a broken image in the middle
  // of a row, where an absent badge reads as an activity that simply has no silhouette, which
  // is the honest report, and the one `activityMarkerIcon` answers null to produce.
  const { container } = render(<ActivityIcon slug="ski-touring" />, { wrapper: wrap });

  expect(container.querySelector(".mtya-activity-badge")).toBeNull();
});

test("a label turns the badge from decorative into a named affordance", () => {
  // Unlabelled it is hidden from assistive technology, because the row's own name already
  // carries the identity and a second announcement of the same fact is noise.
  const bare = render(<ActivityIcon slug="hiking-and-trail" />, { wrapper: wrap });
  expect(bare.container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  bare.unmount();

  render(<ActivityIcon label="Hiking" slug="hiking-and-trail" />, { wrapper: wrap });
  expect(screen.getByLabelText("Hiking")).not.toBeNull();
});

test("the glyph scales with the badge without a second prop", () => {
  // A rem badge gets a proportional rem glyph, so a taller surface passes one size rather than
  // two that a later edit can put out of step.
  const { container } = render(<ActivityIcon size="3.5rem" slug="hiking-and-trail" />, {
    wrapper: wrap,
  });

  const badge = container.querySelector(".mtya-activity-badge") as HTMLElement;
  expect(badge.style.getPropertyValue("--mtya-activity-badge-size")).toBe("3.5rem");
  expect(badge.style.getPropertyValue("--mtya-activity-glyph-size")).toBe("2rem");
});

test("an explicit glyphSize beats the proportional default", () => {
  // The escape hatch for a surface whose chip and mark are not in the usual ratio: a large
  // badge wanting a small silhouette inside it.
  const { container } = render(
    <ActivityIcon glyphSize="0.5rem" size="3.5rem" slug="hiking-and-trail" />,
    { wrapper: wrap },
  );

  const badge = container.querySelector(".mtya-activity-badge") as HTMLElement;
  expect(badge.style.getPropertyValue("--mtya-activity-glyph-size")).toBe("0.5rem");
});

test("the badge takes its colours from the sheet, so the dark scheme and a host's tokens reach it", () => {
  // A custom property written on the element wins over the one it would inherit, so a colour
  // stated inline would shadow the studio's dark answer and a host's own token alike.
  const { container } = render(<ActivityIcon slug="hiking-and-trail" />, { wrapper: wrap });

  const badge = container.querySelector(".mtya-activity-badge") as HTMLElement;
  expect(badge.style.getPropertyValue("--mtya-activity-badge-bg")).toBe("");
  expect(badge.style.getPropertyValue("--mtya-activity-glyph-color")).toBe("");
});

test.each(["1.2.3rem", "..rem", ".rem", "1.rem", "2em", "32px"])(
  "a badge size that is no plain rem number (%s) leaves the glyph at its default",
  (size) => {
    // A size the glyph cannot be scaled from states no glyph size at all: the stylesheet's own
    // default stands, where a number read from it loosely would set a length that is no number.
    const { container } = render(<ActivityIcon size={size} slug="hiking-and-trail" />, {
      wrapper: wrap,
    });

    const badge = container.querySelector(".mtya-activity-badge") as HTMLElement;
    expect(badge.style.getPropertyValue("--mtya-activity-badge-size")).toBe(size);
    expect(badge.style.getPropertyValue("--mtya-activity-glyph-size")).toBe("");
  },
);

test.each([
  ["7rem", "4rem"],
  [".875rem", "0.5rem"],
  [" 3.5rem ", "2rem"],
])("a plain rem size (%s) still scales the glyph to %s", (size, glyphSize) => {
  const { container } = render(<ActivityIcon size={size} slug="hiking-and-trail" />, {
    wrapper: wrap,
  });

  const badge = container.querySelector(".mtya-activity-badge") as HTMLElement;
  expect(badge.style.getPropertyValue("--mtya-activity-glyph-size")).toBe(glyphSize);
});
