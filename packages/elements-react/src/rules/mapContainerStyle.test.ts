import { describe, expect, test } from "vite-plus/test";

import { mapContainerStyle, withEdgeInset } from "./mapContainerStyle.js";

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

describe("withEdgeInset", () => {
  const fill = { height: "100%", width: "100%" };

  test("answers the style itself where the provider states no inset", () => {
    expect(withEdgeInset(fill, {})).toBe(fill);
    expect(withEdgeInset(fill, { "--mtya-accent": "#e9501e" })).toBe(fill);
    expect(withEdgeInset(undefined, {})).toBeUndefined();
  });

  test("adds the provider's inset to a container, sized or not", () => {
    const tokens = { "--mtya-accent": "#e9501e", "--mtya-edge-inset": "24px" };

    expect(withEdgeInset(fill, tokens)).toEqual({ ...fill, "--mtya-edge-inset": "24px" });
    expect(withEdgeInset(undefined, tokens)).toEqual({ "--mtya-edge-inset": "24px" });
  });

  test("leaves a container the inset its own style states", () => {
    const own = { "--mtya-edge-inset": "8px", height: 320 } as const;

    expect(withEdgeInset(own, { "--mtya-edge-inset": "24px" })).toEqual(own);
  });
});
