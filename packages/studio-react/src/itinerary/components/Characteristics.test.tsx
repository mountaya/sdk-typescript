// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ProfileCharacteristics, UnitFormatOptions } from "@mountaya/elements/profile";

import { Characteristics } from "./Characteristics.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

const metricFormat: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * fullCharacteristics carries every metric so all eight stats render: the order
 * assertion needs each one present. The duration is 3,720 s (1 h 2 min) and complete
 * (durationPartial false), the stops total 900 s, and the difficulty range spans two
 * SAC grades so the cell renders a range rather than a single code.
 */
const fullCharacteristics: ProfileCharacteristics = {
  altitudeMax: 1800,
  altitudeMin: 600,
  ascent: 815,
  descent: 420,
  distance: 12600,
  duration: 3720,
  durationPartial: false,
  slopeMax: 18,
  slopeMin: -4,
  stopDuration: 900,
  trailDifficultyMax: "alpine-hiking",
  trailDifficultyMin: "hiking",
};

const renderCharacteristics = (characteristics: ProfileCharacteristics) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <Characteristics characteristics={characteristics} unitFormat={metricFormat} />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

test("the duration stat renders the formatted duration from characteristics.duration", () => {
  renderCharacteristics(fullCharacteristics);

  // The label is shown, and the value reflects the 3,720 s estimate as "1h 2m"
  // (narrow hour + minute unit display in English, with localized spacing).
  expect(screen.getByText("Duration")).toBeTruthy();
  expect(screen.getByText(/1\s*h\s*2\s*m/)).toBeTruthy();
});

test("the duration stat hides itself when no duration estimate is present", () => {
  renderCharacteristics({ ...fullCharacteristics, duration: null });

  expect(screen.queryByText("Duration")).toBeNull();
});

test("the stat labels are not uppercased", () => {
  renderCharacteristics(fullCharacteristics);

  // The label carries no uppercase transform, so it reads in sentence case under
  // the small leading icon.
  const label = screen.getByText("Distance");
  expect(label.style.textTransform).not.toBe("uppercase");
});

test("the stats read distance, duration, altitude, ascent, descent, slope, then difficulty", () => {
  const { container } = renderCharacteristics(fullCharacteristics);

  // Each stat caption is the small dimmed label line; collected in DOM order they
  // prove the row's left-to-right sequence. Difficulty sits directly after slope,
  // and the hover readout it swaps with orders the two the same way.
  const order = [
    "Distance",
    "Duration",
    "Altitude",
    "Ascent",
    "Descent",
    "Slope",
    "Difficulty",
  ] as const;
  const labels = Array.from(container.querySelectorAll<HTMLElement>(".mantine-Text-root"))
    .map((node) => node.textContent)
    .filter((text): text is string => order.includes((text ?? "") as (typeof order)[number]));

  expect(labels).toEqual([...order]);
});

test("the difficulty stat reads the two bounds as their SAC short codes", () => {
  renderCharacteristics(fullCharacteristics);

  // The characteristics row shows the compact scale codes so the strip stays one
  // row; the full wording lives on the bar tooltip and the hover readout.
  expect(screen.getByText("T1 – T4")).toBeTruthy();
});

test("the difficulty stat collapses to a single code when the route is graded at one level", () => {
  renderCharacteristics({
    ...fullCharacteristics,
    trailDifficultyMax: "mountain-hiking",
    trailDifficultyMin: "mountain-hiking",
  });

  // A uniform route reads "T2", never "T2 – T2".
  expect(screen.getByText("T2")).toBeTruthy();
  expect(screen.queryByText("T2 – T2")).toBeNull();
});

test("the difficulty stat hides itself when no stretch carries a grade", () => {
  // Both bounds are null together (the summary skips unclassified stretches), so a
  // route on untagged ways drops the cell rather than claiming it is easy.
  renderCharacteristics({
    ...fullCharacteristics,
    trailDifficultyMax: null,
    trailDifficultyMin: null,
  });

  expect(screen.queryByText("Difficulty")).toBeNull();
});

test("the stats stay on ONE row and the overflow scrolls horizontally", () => {
  const { container } = renderCharacteristics(fullCharacteristics);

  // The row must never wrap: the elevation panel's height budget is computed from
  // a single-line characteristics row, so a second line would silently inflate the
  // panel and throw the docked embed profile's camera fit out of true.
  // Mantine drives Group's wrapping through the --group-wrap custom property.
  const row = container.querySelector<HTMLElement>(".mantine-Group-root");
  expect(row).toBeTruthy();
  expect(row?.style.getPropertyValue("--group-wrap")).toBe("nowrap");

  // The overflow is reachable by swipe rather than hidden, so a phone viewer can
  // still read every stat.
  expect(container.querySelector(".mantine-ScrollArea-root")).toBeTruthy();
});

test("a PARTIAL duration says so, in its label and in its value", () => {
  // A sum over some of the segments is a lower bound, not the route's time. A ski tour of
  // three segments whose last leg alone carries a duration would read a flat "3h 24min" for
  // 56 km, so both halves are asserted: the caption qualifies it and the value carries the
  // bound.
  renderCharacteristics({ ...fullCharacteristics, durationPartial: true });

  expect(screen.getByText("Duration (partial)")).toBeTruthy();
  expect(screen.queryByText("Duration")).toBeNull();
  expect(screen.getByText(/≥/)).toBeTruthy();
});

test("a COMPLETE duration carries no bound and no qualifier", () => {
  renderCharacteristics(fullCharacteristics);

  expect(screen.getByText("Duration")).toBeTruthy();
  expect(screen.queryByText("Duration (partial)")).toBeNull();
  expect(screen.queryByText(/≥/)).toBeNull();
});

test("the waypoint stop total is not a route characteristic", () => {
  // Every stat in this strip describes the LINE. The stop total describes the places along it,
  // and a second duration beside the moving one would read as a correction to it. It is still
  // summed on ProfileCharacteristics (each waypoint carries its own stop on its details card,
  // where the place is the subject); it simply is not one of these cells.
  renderCharacteristics(fullCharacteristics);

  expect(screen.queryByText("Stops")).toBeNull();
  // The moving duration beside it is untouched: this removes a cell, not the metric next to it.
  expect(screen.getByText("Duration")).toBeTruthy();
});
