import { expect, test } from "vite-plus/test";

import { defaultUnits } from "@mountaya/elements/profile";

import type { ViewerPreferences } from "../../bus/rules/types.js";
import { resolveViewerUnits } from "./viewerUnits.js";

/**
 * The seam's job is to lose nothing and to fall through per FIELD.
 *
 * Both halves matter and they fail differently. A field dropped on the floor is silent: the
 * formatter still receives a legal options object, still renders, and renders the wrong thing,
 * which is how a field stored, patched and published goes unread with nothing failing. A field
 * that falls through per OBJECT is louder but just as wrong: a viewer who set only `slope`
 * would lose their language and their units to the defaults.
 */
test("every stated preference survives the resolve", () => {
  const stated: ViewerPreferences = {
    language: "fr",
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
    temperature: "fahrenheit",
  };

  expect(resolveViewerUnits(stated)).toEqual(stated);
});

test("an unstated preference takes its own default, not its neighbours'", () => {
  // Each field is stated alone and the other four must still be the contract defaults.
  expect(resolveViewerUnits({ pace: "per-distance" })).toEqual({
    language: "en",
    length: "metric",
    pace: "per-distance",
    slope: "degrees",
    temperature: "celsius",
  });

  expect(resolveViewerUnits({ temperature: "fahrenheit" })).toEqual({
    language: "en",
    length: "metric",
    pace: "per-time",
    slope: "degrees",
    temperature: "fahrenheit",
  });

  // The case a dropped `temperature` field fails: an imperial reader who kept Celsius must
  // resolve to Celsius. The system and the scale are independent preferences.
  expect(resolveViewerUnits({ length: "imperial", temperature: "celsius" })).toEqual({
    language: "en",
    length: "imperial",
    pace: "per-time",
    slope: "degrees",
    temperature: "celsius",
  });
});

test("no preferences at all resolves to the elements' own default", () => {
  // The studio's default is `defaultUnits` from `@mountaya/elements/profile`, the one every
  // element falls back to, so a studio surface and an element beside it state a distance in the
  // same unit before a viewer has said anything.
  expect(resolveViewerUnits(null)).toEqual(defaultUnits);
  expect(resolveViewerUnits(undefined)).toEqual(defaultUnits);
  expect(resolveViewerUnits({})).toEqual(defaultUnits);
});

test("an empty language is absent rather than a locale", () => {
  // The identity store defaults an unset language to "", and an empty string reaching Intl is
  // a RangeError rather than a default, so this field alone falls through on a FALSY test.
  expect(resolveViewerUnits({ language: "" }).language).toBe("en");
});
