import { expect, test } from "vite-plus/test";

import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { videoExportSchema } from "../stores/videoExport.js";
import { VIDEO_STEP_ORDER } from "./stepOrder.js";

test("VIDEO_STEP_ORDER walks every wizard step exactly once", () => {
  // The slice's step enum is unordered and the order lives only here. Every enum member appears
  // exactly once, so a rail, a step indicator and Back and Next can never skip or repeat a step.
  const enumSteps = [...videoExportSchema.shape.step.options].sort();

  expect([...VIDEO_STEP_ORDER].sort()).toEqual(enumSteps);
  expect(new Set(VIDEO_STEP_ORDER).size).toBe(VIDEO_STEP_ORDER.length);
});

test("the wizard walks format, camera, profile overlay, then review", () => {
  expect(VIDEO_STEP_ORDER).toEqual(["format", "camera", "profile", "review"]);
});

test("every step is named by the copy bundle", () => {
  // A step indicator and a rail's label read `video.steps[step].label`, so a step the bundle
  // stopped naming would render an empty label where a missing key should fail.
  for (const step of VIDEO_STEP_ORDER) {
    expect(studioStrings.en.video.steps[step].label).not.toBe("");
    expect(frStudioStrings.video.steps[step].label).not.toBe("");
  }
});
