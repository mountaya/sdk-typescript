import { expect, test } from "vite-plus/test";

import { type CameraShot, insertShotSorted } from "@mountaya/elements/camera";

import {
  cameraOutputSchema,
  cameraPlanSchema,
  cameraShotSchema,
  routeGeometrySchema,
} from "../../index.js";

const baseShot = (overrides: Partial<CameraShot> = {}): CameraShot => ({
  at: 0.5,
  bearingMode: "follow",
  holdMs: 0,
  id: "shot-1",
  pitchDeg: 60,
  speedScale: 1,
  zoom: 14,
  ...overrides,
});

test("cameraPlanSchema parses a fully-specified plan", () => {
  const parsed = cameraPlanSchema.parse({
    mode: "cinematic",
    output: { aspect: "9:16", format: "webm-vp9", fps: 60, resolution: "1440p" },
    shots: [baseShot({ at: 0, id: "a" }), baseShot({ at: 1, id: "b" })],
    targetDurationMs: 30_000,
    version: 1,
  });

  expect(parsed.mode).toBe("cinematic");
  expect(parsed.shots).toHaveLength(2);
  expect(parsed.output.fps).toBe(60);
  expect(parsed.targetDurationMs).toBe(30_000);
});

test("cameraPlanSchema applies defaults for an output-only plan", () => {
  const parsed = cameraPlanSchema.parse({ mode: "smart" });

  expect(parsed.version).toBe(1);
  expect(parsed.shots).toEqual([]);
  expect(parsed.targetDurationMs).toBe(20_000);
  // A fresh plan is vertical-first and truthful: the default output matches the
  // Vertical preset (9:16, 1080p H.264 30 fps), so the checked preset and the framed
  // aspect agree from the first frame. The bitrate is left absent so the encoder
  // picks the resolution's default (12 Mbps at 1080p, the Vertical template's rate).
  expect(parsed.output).toEqual({
    aspect: "9:16",
    format: "mp4",
    fps: 30,
    preset: "vertical",
    quality: "high",
    resolution: "1080p",
  });
  expect(parsed.output.bitrateMbps).toBeUndefined();
});

test("cameraPlanSchema rejects an unknown mode", () => {
  expect(() => cameraPlanSchema.parse({ mode: "orbit" })).toThrow();
});

test("cameraPlanSchema rejects a duration outside the allowed range", () => {
  expect(() => cameraPlanSchema.parse({ mode: "smart", targetDurationMs: 1_000 })).toThrow();
  expect(() => cameraPlanSchema.parse({ mode: "smart", targetDurationMs: 200_000 })).toThrow();
});

test("cameraShotSchema applies defaults for the optional fields", () => {
  const parsed = cameraShotSchema.parse({ at: 0.25, id: "s", pitchDeg: 45, zoom: 12 });

  expect(parsed.bearingMode).toBe("follow");
  expect(parsed.holdMs).toBe(0);
  expect(parsed.speedScale).toBe(1);
  expect(parsed.bearingDeg).toBeUndefined();
});

test("cameraShotSchema rejects a progress above 1", () => {
  expect(() => cameraShotSchema.parse({ at: 1.2, id: "s", pitchDeg: 45, zoom: 12 })).toThrow();
});

test("cameraShotSchema rejects a pitch above 85", () => {
  expect(() => cameraShotSchema.parse({ at: 0.5, id: "s", pitchDeg: 90, zoom: 12 })).toThrow();
});

test("cameraShotSchema rejects a bearing above 360", () => {
  expect(() =>
    cameraShotSchema.parse({ at: 0.5, bearingDeg: 400, id: "s", pitchDeg: 45, zoom: 12 }),
  ).toThrow();
});

test("cameraOutputSchema rejects an fps outside the supported set", () => {
  expect(() => cameraOutputSchema.parse({ fps: 25 })).toThrow();
});

test("cameraOutputSchema rejects a bitrate outside the allowed range", () => {
  expect(() => cameraOutputSchema.parse({ bitrateMbps: 100 })).toThrow();
});

test("routeGeometrySchema rejects a line with fewer than two points", () => {
  expect(() => routeGeometrySchema.parse({ line: [[0, 0]] })).toThrow();
});

test("routeGeometrySchema accepts a line with optional elevations", () => {
  const parsed = routeGeometrySchema.parse({
    elevations: [100, 200],
    line: [
      [6, 45],
      [6.1, 45.1],
    ],
  });

  expect(parsed.line).toHaveLength(2);
  expect(parsed.elevations).toEqual([100, 200]);
});

test("insertShotSorted keeps the shot list ascending by progress", () => {
  let shots: CameraShot[] = [];
  shots = insertShotSorted(shots, baseShot({ at: 0.5, id: "mid" }));
  shots = insertShotSorted(shots, baseShot({ at: 0, id: "start" }));
  shots = insertShotSorted(shots, baseShot({ at: 1, id: "end" }));
  shots = insertShotSorted(shots, baseShot({ at: 0.25, id: "quarter" }));

  expect(shots.map((shot) => shot.id)).toEqual(["start", "quarter", "mid", "end"]);
});

test("insertShotSorted places a tied shot after the existing one and leaves the input intact", () => {
  const original = [baseShot({ at: 0.5, id: "first" })];
  const next = insertShotSorted(original, baseShot({ at: 0.5, id: "second" }));

  expect(next.map((shot) => shot.id)).toEqual(["first", "second"]);
  expect(original).toHaveLength(1);
});
