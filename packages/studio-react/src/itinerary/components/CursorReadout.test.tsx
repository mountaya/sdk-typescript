// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { elementTranslations, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import type { CursorReadoutData } from "../rules/cursorReadoutData.js";
import { CursorReadout } from "./CursorReadout.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * fullReadout carries every field non-empty so all eight cells render: the order +
 * caption assertions need each one present, and the Progress cell pairs distance and
 * percentage.
 */
const fullReadout: CursorReadoutData = {
  aspect: "South-West",
  distance: "6.3 km",
  elevation: "1,820 m",
  progress: "42%",
  slope: "12°",
  slopeColor: "#ff8800",
  speed: "14 km/h",
  surface: "Asphalt",
  trailDifficulty: "T2",
  waytype: "Path",
};

/** The readout resolves its captions and its units through the elements provider. */
const renderReadout = (data: CursorReadoutData) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <CursorReadout data={data} />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

test("the readout shows every cell's caption when all fields are present", () => {
  renderReadout(fullReadout);

  expect(screen.getByText("Progress")).toBeTruthy();
  expect(screen.getByText("Altitude")).toBeTruthy();
  expect(screen.getByText("Slope")).toBeTruthy();
  expect(screen.getByText("Speed")).toBeTruthy();
  expect(screen.getByText("Aspect")).toBeTruthy();
  expect(screen.getByText("Way type")).toBeTruthy();
  expect(screen.getByText("Surface")).toBeTruthy();
  expect(screen.getByText("Difficulty")).toBeTruthy();
});

test("the difficulty cell closes the strip", () => {
  // Difficulty is the last cell of the characteristics row, and the readout that
  // swaps into that row ends on it too, so the grade never moves under the cursor.
  renderReadout(fullReadout);

  const cell = screen.getByText("Difficulty").closest(".mantine-Stack-root");
  if (!cell) {
    throw new Error("expected the difficulty caption inside its stat cell");
  }

  expect(cell.parentElement?.lastElementChild).toBe(cell);
});

test("the difficulty cell reads the grade as its scale code", () => {
  renderReadout(fullReadout);

  // The grade is stated in the notation it is published in (T2 on the SAC scale),
  // the same code the characteristics row this strip swaps with shows.
  expect(screen.getByText("T2")).toBeTruthy();
});

test("the difficulty cell hides itself on an unclassified stretch", () => {
  // The panel empties the value for an untagged way, so the strip drops the cell
  // instead of asserting anything about ground it has no data for.
  renderReadout({ ...fullReadout, trailDifficulty: "" });

  expect(screen.queryByText("Difficulty")).toBeNull();
});

test("the progress cell pairs the cursor distance with the percentage along the track", () => {
  renderReadout(fullReadout);

  // Progress reads "{distance} ({progress})", joining the distance-along-track with
  // the percentage so a glance gives both the absolute and relative position.
  expect(screen.getByText("6.3 km (42%)")).toBeTruthy();
});

test("in French the way-type cell keeps the full 'Type de voie' caption, not the short legend", () => {
  render(
    <MantineProvider>
      <MountayaElementsProvider language="fr" translations={elementTranslations}>
        <StudioProvider i18n={{ language: "fr", studioTranslations }}>
          <CursorReadout data={fullReadout} />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  // The cursor readout reads profile.waytypeLabel, the full "Type de voie" caption.
  // The shortened "Voie" is the elevation analysis bar's legend alone
  // (profile.waytypeLegend), so the two surfaces read from distinct keys and never
  // share a string. English renders both keys as "Way type", so French is the only
  // place the split is observable.
  expect(screen.getByText("Type de voie")).toBeTruthy();
  expect(screen.queryByText("Voie")).toBeNull();
});

test("the optional cells hide themselves when their value is empty", () => {
  renderReadout({
    ...fullReadout,
    aspect: "",
    slope: "",
    speed: "",
    surface: "",
    waytype: "",
  });

  // The empty-valued cells drop out entirely, so a viewer without insights or an unanalyzed
  // stretch shows no blank captions.
  expect(screen.queryByText("Slope")).toBeNull();
  expect(screen.queryByText("Aspect")).toBeNull();
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
  expect(screen.queryByText("Speed")).toBeNull();

  // Progress and altitude are always present, so they stay.
  expect(screen.getByText("Progress")).toBeTruthy();
  expect(screen.getByText("Altitude")).toBeTruthy();
});
