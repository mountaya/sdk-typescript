import { expect, test } from "vite-plus/test";

import { cameraShotBaseSchema } from "../contracts/cameraSchemas.js";
import {
  DEFAULT_HOLD_MS,
  DEFAULT_SHOT_PITCH_DEG,
  DEFAULT_SHOT_ZOOM,
  PREVIEW_PLAN_REFRESH_DEBOUNCE_MS,
} from "./shotDefaults.js";

test("a shot added by hand starts at a mid-range framing and a two-second hold", () => {
  expect(DEFAULT_SHOT_PITCH_DEG).toBe(60);
  expect(DEFAULT_SHOT_ZOOM).toBe(13);
  expect(DEFAULT_HOLD_MS).toBe(2_000);
});

test("every default is a value the shot schema accepts", () => {
  // A default the schema refused would make the add it seeds fail on every click.
  const { holdMs, pitchDeg, zoom } = cameraShotBaseSchema.shape;

  expect(pitchDeg.safeParse(DEFAULT_SHOT_PITCH_DEG).success).toBe(true);
  expect(zoom.safeParse(DEFAULT_SHOT_ZOOM).success).toBe(true);
  expect(holdMs.safeParse(DEFAULT_HOLD_MS).success).toBe(true);
});

test("a preview redraws a quarter of a second after its plan's last edit", () => {
  expect(PREVIEW_PLAN_REFRESH_DEBOUNCE_MS).toBe(250);
});
