import { describe, expect, it } from "vite-plus/test";

import { type StudioTone, toneColor } from "./tone.js";

/** The Mantine colour each tone of a studio action is drawn in. */
describe("toneColor", () => {
  it.each<[StudioTone, string]>([
    ["primary", "blue"],
    ["caution", "orange"],
    ["danger", "red"],
  ])("draws %s in %s", (tone, color) => {
    expect(toneColor(tone)).toBe(color);
  });
});
