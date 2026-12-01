import { MantineProvider } from "@mantine/core";
// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { type PublicationState, publicationColor } from "@mountaya/studio/strings";

import { PublicationDot } from "./PublicationDot.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

/** dotFor renders the mark for one state and hands back the painted element. */
const dotFor = (state: PublicationState): HTMLElement => {
  const { container } = render(
    <MantineProvider>
      <PublicationDot state={state} />
    </MantineProvider>,
  );

  return container.querySelector('[class*="dot"]') as HTMLElement;
};

test("every publication state paints its shared hue", () => {
  // publicationColor is the ONE place a state becomes a colour, so a badge in the
  // editor and a notice on a wizard preview cannot drift into saying the same thing in
  // two hues. Walking the record is what makes that claim hold for a state added later.
  //
  // Mantine resolves `bg` to the theme's filled custom property inline, so the hue is
  // asserted through the variable it lands in rather than through a data attribute it
  // never emits.
  for (const state of Object.keys(publicationColor) as PublicationState[]) {
    const dot = dotFor(state);
    expect(dot.style.background).toBe(`var(--mantine-color-${publicationColor[state]}-filled)`);
    cleanup();
  }
});

test("the two settled states are told apart, and loading borrows the inert grey", () => {
  // The distinctions the header actually trades on: behind needs an act (orange),
  // current is settled (teal), a fault is not a stage of the publication (red), and
  // loading renders nothing until the detail lands so it borrows never-published grey.
  expect(publicationColor.dirty).not.toBe(publicationColor.published);
  expect(publicationColor.error).not.toBe(publicationColor.dirty);
  expect(publicationColor.loading).toBe(publicationColor.unpublished);
});

test("the dot is decorative: it carries no accessible name", () => {
  // The state is already written out in the text beside it, so a reader announcing the
  // colour as well would say the same thing twice.
  const dot = dotFor("dirty");

  expect(dot.getAttribute("aria-hidden")).toBe("true");
  expect(dot.textContent).toBe("");
});
