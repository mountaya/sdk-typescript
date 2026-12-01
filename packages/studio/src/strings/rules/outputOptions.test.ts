import { expect, test } from "vite-plus/test";

import {
  CAMERA_ASPECTS,
  CAMERA_FPS,
  CAMERA_OUTPUT_FORMATS,
  CAMERA_RESOLUTIONS,
  QUALITY_TIERS,
} from "@mountaya/elements/camera";

import { frStudioStrings } from "../fr/rules/fr.js";
import {
  ASPECT_OPTIONS,
  FORMAT_OPTIONS,
  FPS_OPTIONS,
  QUALITY_OPTIONS,
  RESOLUTION_OPTIONS,
} from "./outputOptions.js";
import { studioStrings } from "./studioCopy.js";

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * The Custom matrix offers every value the recorder takes, in the recorder's order.
 *
 * Each list mirrors a tuple `@mountaya/elements/camera` closes. A list short of a member is a
 * frame rate or a container the recorder accepts and no reader can choose, and the element types
 * say nothing of it: they refuse a wrong member and not a missing one.
 */
test("each output option list offers its camera vocabulary, whole and in order", () => {
  expect(FORMAT_OPTIONS.map((option) => option.value)).toEqual([...CAMERA_OUTPUT_FORMATS]);
  expect([...RESOLUTION_OPTIONS]).toEqual([...CAMERA_RESOLUTIONS]);
  expect(FPS_OPTIONS.map((option) => option.value)).toEqual([...CAMERA_FPS]);
  expect(QUALITY_OPTIONS.map((option) => option.value)).toEqual([...QUALITY_TIERS]);
  expect([...ASPECT_OPTIONS]).toEqual([...CAMERA_ASPECTS]);
});

test("every labelled option names a sentence of the format matrix, one each", () => {
  const matrix = studioStrings.en.video.format.matrix;
  const keys = [...FORMAT_OPTIONS, ...FPS_OPTIONS, ...QUALITY_OPTIONS].map(
    (option) => option.labelKey,
  );

  for (const key of keys) {
    expect(typeof matrix[key], key).toBe("string");
  }

  expect(new Set(keys).size).toBe(keys.length);
});

test.each(["en", "fr"] as const)(
  "every labelled option reads a sentence that says something in the %s bundle",
  (language) => {
    const matrix = translated[language].video.format.matrix;

    for (const option of [...FORMAT_OPTIONS, ...FPS_OPTIONS, ...QUALITY_OPTIONS]) {
      const label = matrix[option.labelKey];

      expect(typeof label === "string" ? label : "", `${language} ${option.labelKey}`).toMatch(
        /\S/,
      );
    }
  },
);

test("no option list offers a value twice", () => {
  for (const values of [
    FORMAT_OPTIONS.map((option) => option.value),
    FPS_OPTIONS.map((option) => option.value),
    QUALITY_OPTIONS.map((option) => option.value),
    [...RESOLUTION_OPTIONS],
    [...ASPECT_OPTIONS],
  ]) {
    expect(new Set<string | number>(values).size).toBe(values.length);
    expect(values.length).toBeGreaterThan(0);
  }
});
