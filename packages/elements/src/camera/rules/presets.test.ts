import { expect, test } from "vite-plus/test";

import {
  aspectRatio,
  bitrateForOutput,
  containerExtension,
  estimatedVideoSizeMb,
  suggestVideoLengthMs,
  videoPresets,
} from "./presets.js";
import { CAMERA_OUTPUT_FORMATS } from "./vocabulary.js";

test("containerExtension is the extension the container of each output format carries", () => {
  // The one statement of it: an encoder, a map with no recorder and a testing double all name
  // the file a run writes by this rule.
  expect(CAMERA_OUTPUT_FORMATS.map((format) => [format, containerExtension(format)])).toEqual([
    ["mp4", "mp4"],
    ["webm-vp9", "webm"],
    ["webm-vp8", "webm"],
  ]);
});

test("the three platform presets share one 1080p mp4 30 fps 12 Mbps recipe, differing only in aspect", () => {
  expect(videoPresets.vertical).toEqual({
    aspect: "9:16",
    bitrateMbps: 12,
    format: "mp4",
    fps: 30,
    resolution: "1080p",
  });
  expect(videoPresets.widescreen).toEqual({
    aspect: "16:9",
    bitrateMbps: 12,
    format: "mp4",
    fps: 30,
    resolution: "1080p",
  });
  expect(videoPresets.square).toEqual({
    aspect: "1:1",
    bitrateMbps: 12,
    format: "mp4",
    fps: 30,
    resolution: "1080p",
  });
  // Every template encodes at the same fidelity (the 1080p/30/high table row) and
  // differs only in frame shape, so the three are distinguished by aspect alone.
  const aspects = Object.values(videoPresets).map((template) => template.aspect);
  expect(new Set(aspects)).toEqual(new Set(["9:16", "16:9", "1:1"]));
  for (const template of Object.values(videoPresets)) {
    expect(template.bitrateMbps).toBe(12);
    expect(template.fps).toBe(30);
    expect(template.resolution).toBe("1080p");
    expect(template.format).toBe("mp4");
  }
});

test("bitrateForOutput reads the low/medium/high tiers at 720p 30 fps", () => {
  expect(bitrateForOutput("720p", 30, "low")).toBe(2);
  expect(bitrateForOutput("720p", 30, "medium")).toBe(4);
  expect(bitrateForOutput("720p", 30, "high")).toBe(6);
});

test("bitrateForOutput rises with frame rate at 1080p", () => {
  expect(bitrateForOutput("1080p", 30, "high")).toBe(12);
  expect(bitrateForOutput("1080p", 60, "high")).toBe(18);
});

test("bitrateForOutput reads the 1440p tiers", () => {
  expect(bitrateForOutput("1440p", 30, "medium")).toBe(16);
  expect(bitrateForOutput("1440p", 60, "high")).toBe(30);
});

test("bitrateForOutput tops out at 45 Mbps for 2160p 60 fps high", () => {
  expect(bitrateForOutput("2160p", 30, "low")).toBe(14);
  expect(bitrateForOutput("2160p", 60, "medium")).toBe(32);
  // The ceiling the cameraOutputSchema bitrateMbps.max(45) bound covers.
  expect(bitrateForOutput("2160p", 60, "high")).toBe(45);
});

test("bitrateForOutput treats 24 fps as the 30 fps rate tier", () => {
  expect(bitrateForOutput("1080p", 24, "high")).toBe(bitrateForOutput("1080p", 30, "high"));
});

test("aspectRatio maps each frame aspect to its width/height ratio", () => {
  expect(aspectRatio("16:9")).toBeCloseTo(16 / 9, 10);
  expect(aspectRatio("9:16")).toBeCloseTo(9 / 16, 10);
  expect(aspectRatio("1:1")).toBe(1);
});

test("suggestVideoLengthMs is roughly one second per km plus a 10 s cushion", () => {
  // 30 km → round(30 + 10) = 40 s, inside the [20 s, 120 s] window.
  expect(suggestVideoLengthMs(30_000)).toBe(40_000);
});

test("suggestVideoLengthMs floors a short itinerary at the 20 s minimum", () => {
  // 2 km → round(2 + 10) = 12 s, clamped up to the 20 s floor.
  expect(suggestVideoLengthMs(2_000)).toBe(20_000);
  // A zero-length itinerary still floors at 20 s rather than the bare 10 s cushion.
  expect(suggestVideoLengthMs(0)).toBe(20_000);
});

test("suggestVideoLengthMs caps a long itinerary at the 120 s maximum", () => {
  // 200 km → round(200 + 10) = 210 s, clamped down to the 120 s ceiling.
  expect(suggestVideoLengthMs(200_000)).toBe(120_000);
});

test("estimatedVideoSizeMb is megabits per second times seconds over eight", () => {
  // 12 Mbps for 60 s → 12 * 60 / 8 = 90 decimal MB.
  expect(estimatedVideoSizeMb(12, 60_000)).toBe(90);
  // 45 Mbps (the table ceiling) for 120 s → 45 * 120 / 8 = 675 MB.
  expect(estimatedVideoSizeMb(45, 120_000)).toBe(675);
});

test("estimatedVideoSizeMb states a fractional estimate bit for bit", () => {
  // Pinned on the review step's arithmetic: the megabits a recording carries, then a byte's eight
  // bits. A conversion that divided before it multiplied, or rounded through a rate first, would
  // move the last digit of these.
  expect(estimatedVideoSizeMb(12.3, 20_500)).toBe(31.51875);
  expect(estimatedVideoSizeMb(0.7, 33_333)).toBe(2.9166374999999998);
  expect(estimatedVideoSizeMb(45, 119_999)).toBe(674.994375);
  expect(estimatedVideoSizeMb(2.2, 20_000)).toBe(5.5);
});
