import { expect, test } from "vite-plus/test";

import { timeSliderWindow as elementsTimeSliderWindow } from "@mountaya/elements/layers";

import {
  TIME_OFFSET_MAX_MINUTES,
  TIME_OFFSET_MIN_MINUTES,
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  timeSliderWindow,
} from "./timeWindow.js";

test("the slider's track is the elements' own", () => {
  expect(timeSliderWindow).toBe(elementsTimeSliderWindow);
});

test("a link's time offset is bounded by the slider's track, in minutes", () => {
  // The same window both ways, so a slider and a link can never name an instant the other refuses.
  expect([TIME_WINDOW_PAST_HOURS, TIME_WINDOW_FUTURE_HOURS]).toEqual([71, 144]);
  expect(TIME_OFFSET_MIN_MINUTES).toBe(-4_260);
  expect(TIME_OFFSET_MAX_MINUTES).toBe(8_640);
});
