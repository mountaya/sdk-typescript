// @vitest-environment happy-dom

import { cleanup } from "@testing-library/react";
import type { Geometry } from "geojson";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { mount, Profile } from "../../../test/itineraryFixture.js";

/** A climb due north, about 445 m long: five vertices 0.001° apart, rising 100 m each step. */
const route: Geometry = {
  coordinates: [
    [6, 45.0, 1000],
    [6, 45.001, 1100],
    [6, 45.002, 1200],
    [6, 45.003, 1300],
    [6, 45.004, 1400],
  ],
  type: "LineString",
};

/** What an uncoloured stretch is painted with: the element's own accent. */
const ACCENT = "var(--mtya-accent)";

/** The `stop-color` of every stop, per curve gradient on the page: the chart's, the navigator's. */
const curveStopColors = (container: HTMLElement): (string | null)[][] =>
  Array.from(container.querySelectorAll('linearGradient[id$="-curve"]')).map((gradient) =>
    Array.from(gradient.querySelectorAll("stop")).map((stop) => stop.getAttribute("stop-color")),
  );

afterEach(cleanup);

test("a stretch the caller did not colour is painted with the element's accent", async () => {
  // The stops carry null for ground no stretch covers. A stop with no `stop-color` is painted
  // black, so a renderer handing null through would draw every uncoloured stretch black.
  const { container } = await mount(
    <Profile curveColors={[{ color: "#f00", from: 100, to: 200 }]} navigator route={route} />,
  );
  const gradients = curveStopColors(container);

  expect(gradients).toHaveLength(2);
  for (const colors of gradients) {
    expect(colors).toEqual([ACCENT, ACCENT, "#f00", "#f00", ACCENT, ACCENT]);
  }
});

test("a caller's own accent beside an uncoloured stretch keeps a stop of each", async () => {
  // Both paint the accent and meet at one offset. Keyed on the colour they paint, the two stops
  // there would share a key, which React reports and is free to render once.
  const error = vi.spyOn(console, "error");
  const { container } = await mount(
    <Profile curveColors={[{ color: ACCENT, from: 100, to: 200 }]} navigator route={route} />,
  );
  const gradients = curveStopColors(container);

  expect(error).not.toHaveBeenCalled();
  expect(gradients).toHaveLength(2);
  for (const colors of gradients) {
    expect(colors).toEqual([ACCENT, ACCENT, ACCENT, ACCENT, ACCENT, ACCENT]);
  }
});
