import { describe, expect, it, vi } from "vite-plus/test";

import { formattedInstant } from "./instant.js";

describe("formattedInstant", () => {
  it("hands the formatter the instant the text names, never the text", () => {
    const format = vi.fn((instant: Date) => instant.toISOString());

    expect(formattedInstant("2026-07-14T11:00:00+02:00", format)).toBe("2026-07-14T09:00:00.000Z");
    expect(format).toHaveBeenCalledWith(new Date("2026-07-14T09:00:00.000Z"));
  });

  it.each([
    ["a date with no time", "2026-07-14"],
    ["a time with no zone", "2026-07-14T09:00:00"],
    ["a lowercase t", "2026-07-14t09:00:00Z"],
    ["an offset without its colon", "2026-07-14T09:00:00+0200"],
    ["a second of 60", "2016-12-31T23:59:60Z"],
    ["an hour of 24", "2026-07-14T24:00:00Z"],
    ["a day the month does not have", "2026-02-30T09:00:00Z"],
    ["a sentence", "at dawn"],
  ])("writes %s as it stands, the formatter unasked", (_label, value) => {
    const format = vi.fn(() => "formatted");

    expect(formattedInstant(value, format)).toBe(value);
    expect(format).not.toHaveBeenCalled();
  });
});
