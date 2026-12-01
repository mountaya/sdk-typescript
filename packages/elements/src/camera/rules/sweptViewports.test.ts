import { expect, test } from "vite-plus/test";

import type { ShotCamera } from "./plan.js";
import { capturesSweptViewports } from "./sweptViewports.js";

const pose = (overrides: Partial<ShotCamera> = {}): ShotCamera => ({
  bearing: 30,
  center: [6.8, 45.8],
  pitch: 60,
  zoom: 14,
  ...overrides,
});

test("a track whose every frame holds the swept viewport is captured as swept", () => {
  expect(capturesSweptViewports([pose(), pose({ zoom: 13 })], [pose(), pose({ zoom: 13 })])).toBe(
    true,
  );
  expect(capturesSweptViewports([], [])).toBe(true);
});

test.each([
  ["a zoom", { zoom: 13 }],
  ["a pitch", { pitch: 45 }],
  ["a bearing", { bearing: 31 }],
  ["a longitude", { center: [6.9, 45.8] } satisfies Partial<ShotCamera>],
  ["a latitude", { center: [6.8, 45.9] } satisfies Partial<ShotCamera>],
])("a frame that moved %s is not captured as swept", (_label, moved) => {
  expect(capturesSweptViewports([pose(), pose()], [pose(), pose(moved)])).toBe(false);
});

test("a track of another length is not captured as swept", () => {
  expect(capturesSweptViewports([pose(), pose()], [pose()])).toBe(false);
  expect(capturesSweptViewports([pose()], [pose(), pose()])).toBe(false);
});
