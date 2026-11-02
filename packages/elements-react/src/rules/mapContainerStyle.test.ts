import { describe, expect, test } from "vitest";

import { mapContainerStyle } from "./mapContainerStyle.js";

describe("mapContainerStyle", () => {
  const fill = { height: "100%", width: "100%" };

  test("fills the parent for a container given neither a class nor a style", () => {
    expect(mapContainerStyle(undefined, undefined)).toEqual(fill);
  });

  test("hands the same fill at every call, so an unsized container re-renders on no new style", () => {
    expect(mapContainerStyle(undefined, undefined)).toBe(mapContainerStyle("", undefined));
  });

  test("leaves a container whose className names a class with no inline size", () => {
    expect(mapContainerStyle("map", undefined)).toBeUndefined();
    expect(mapContainerStyle(" map tall ", undefined)).toBeUndefined();
  });

  test.each([
    ["an empty string", ""],
    ["blank space", "  "],
    ["a tab and a line feed", "\t\n"],
  ])("reads a className of %s as no class, and fills the parent", (_name, className) => {
    expect(mapContainerStyle(className, undefined)).toEqual(fill);
  });

  test("answers a style as given, with the fill neither added nor merged", () => {
    const style = { height: 320 };

    expect(mapContainerStyle(undefined, style)).toBe(style);
    expect(mapContainerStyle("map", style)).toBe(style);
    expect(mapContainerStyle("", style)).toBe(style);
  });

  test("answers an empty style as given: a caller who passes one sizes the container itself", () => {
    const style = {};

    expect(mapContainerStyle(undefined, style)).toBe(style);
  });
});
