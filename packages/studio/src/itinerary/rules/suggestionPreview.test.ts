import { expect, test, vi } from "vite-plus/test";

import type { SuggestionCandidate } from "../../index.js";
import {
  SUGGESTION_END_ICON,
  SUGGESTION_PREVIEW_COLOR,
  SUGGESTION_START_ICON,
  suggestionPreviewRender,
} from "./suggestionPreview.js";

// The tile contract's endpoint vocabulary under names no literal in the module could spell, so
// the cases below hold the two pins to the contract's own glyphs.
vi.mock("@mountaya/elements/layers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements/layers")>()),
  ITINERARY_ENDPOINT_ICONS: ["probe-start", "probe-end"],
}));

/**
 * candidate assembles a SuggestionCandidate from a seed + a line, defaulting the
 * metric fields the render never reads. An optional `color` overrides the default
 * so a test can prove the previewed line takes the candidate's own color. The
 * geometry rides as the plain wire LineString the suggestions query returns; the
 * builder runs it through extractLineStrings the same way the import preview does.
 */
const candidate = (
  seed: number,
  coordinates: [number, number][],
  color = "#fa5252",
): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 0,
  color,
  descentMeters: 0,
  distanceMeters: 0,
  durationSeconds: 0,
  elevation: {
    altitudeMax: 0,
    altitudeMin: 0,
    ascent: 0,
    descent: 0,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: { coordinates, type: "LineString" },
  kept: false,
  seed,
  summary: "",
});

test("the selected candidate paints one solid line in its own color", () => {
  const render = suggestionPreviewRender({
    candidates: [
      candidate(
        1,
        [
          [6, 45],
          [6.1, 45.1],
        ],
        "#fa5252",
      ),
      candidate(
        2,
        [
          [7, 46],
          [7.1, 46.1],
        ],
        "#15aabf",
      ),
    ],
    end: null,
    routeType: "loop",
    selectedSeed: 2,
    start: null,
  });

  // Only the selected candidate (seed 2) is drawn, solid, in THAT candidate's own
  // color (so the line matches its results-row swatch). The other candidate (seed 1)
  // is never painted, so its color never appears either.
  expect(render.lines).toEqual([
    {
      color: "#15aabf",
      coordinates: [
        [7, 46],
        [7.1, 46.1],
      ],
      dashed: false,
    },
  ]);
});

test("the previewed line takes the candidate color while the endpoint pins stay neutral", () => {
  const render = suggestionPreviewRender({
    candidates: [
      candidate(
        1,
        [
          [6, 45],
          [6.1, 45.1],
        ],
        "#82c91e",
      ),
    ],
    end: [7, 46],
    routeType: "point_to_point",
    selectedSeed: 1,
    start: [6, 45],
  });

  // The line carries the candidate's own color; both endpoint pins stay the shared
  // neutral suggestion color (they mark the one start/end the whole batch shares, not
  // any single route).
  expect(render.lines[0]?.color).toBe("#82c91e");
  expect(render.waypoints.map((waypoint) => waypoint.color)).toEqual([
    SUGGESTION_PREVIEW_COLOR,
    SUGGESTION_PREVIEW_COLOR,
  ]);
});

test("no selection paints no line", () => {
  const render = suggestionPreviewRender({
    candidates: [candidate(1, [[6, 45]])],
    end: null,
    routeType: "loop",
    selectedSeed: null,
    start: null,
  });

  expect(render.lines).toEqual([]);
});

test("a selected seed no longer in the list paints no line", () => {
  // A regenerate can drop a previously-selected fresh-but-unkept candidate; the
  // builder resolves it to null rather than throwing or drawing a stale line.
  const render = suggestionPreviewRender({
    candidates: [candidate(1, [[6, 45]])],
    end: null,
    routeType: "loop",
    selectedSeed: 99,
    start: null,
  });

  expect(render.lines).toEqual([]);
});

test("a start point paints a start pin in the suggestion color", () => {
  const render = suggestionPreviewRender({
    candidates: [],
    end: null,
    routeType: "loop",
    selectedSeed: null,
    start: [6.5, 45.5],
  });

  expect(render.waypoints).toEqual([
    { color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_START_ICON, lngLat: [6.5, 45.5] },
  ]);
});

test("a point-to-point route with start and end paints both endpoint pins", () => {
  const render = suggestionPreviewRender({
    candidates: [],
    end: [7, 46],
    routeType: "point_to_point",
    selectedSeed: null,
    start: [6, 45],
  });

  // Start then end, both in the suggestion color with the start/finish glyphs.
  expect(render.waypoints).toEqual([
    { color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_START_ICON, lngLat: [6, 45] },
    { color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_END_ICON, lngLat: [7, 46] },
  ]);
});

test("a loop never draws an end pin even with a stale end set", () => {
  // A loop returns to its start, so it has no distinct end; an `end` left from a
  // prior point-to-point pick must not paint under a loop.
  const render = suggestionPreviewRender({
    candidates: [],
    end: [7, 46],
    routeType: "loop",
    selectedSeed: null,
    start: [6, 45],
  });

  expect(render.waypoints).toEqual([
    { color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_START_ICON, lngLat: [6, 45] },
  ]);
});

test("a point-to-point route with no end set paints only the start pin", () => {
  const render = suggestionPreviewRender({
    candidates: [],
    end: null,
    routeType: "point_to_point",
    selectedSeed: null,
    start: [6, 45],
  });

  expect(render.waypoints).toEqual([
    { color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_START_ICON, lngLat: [6, 45] },
  ]);
});

test("an empty session draws nothing", () => {
  const render = suggestionPreviewRender({
    candidates: [],
    end: null,
    routeType: "loop",
    selectedSeed: null,
    start: null,
  });

  expect(render).toEqual({ lines: [], waypoints: [] });
});

test("the two endpoint pins wear the glyphs the itinerary tiles stamp, read off the tile contract", () => {
  expect([SUGGESTION_START_ICON, SUGGESTION_END_ICON]).toEqual(["probe-start", "probe-end"]);

  const render = suggestionPreviewRender({
    candidates: [],
    end: [7, 46],
    routeType: "point_to_point",
    selectedSeed: null,
    start: [6, 45],
  });

  expect(render.waypoints.map((waypoint) => waypoint.icon)).toEqual(["probe-start", "probe-end"]);
});

test("a selected candidate drawn as a MultiLineString paints every line it holds", () => {
  const tracks: SuggestionCandidate = {
    ...candidate(1, []),
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.01, 45],
        ],
        [
          [6.02, 45],
          [6.03, 45],
        ],
      ],
      type: "MultiLineString",
    },
  };

  const render = suggestionPreviewRender({
    candidates: [tracks],
    end: null,
    routeType: "loop",
    selectedSeed: 1,
    start: null,
  });

  expect(render.lines.map((line) => line.coordinates)).toEqual([
    [
      [6, 45],
      [6.01, 45],
    ],
    [
      [6.02, 45],
      [6.03, 45],
    ],
  ]);
});
