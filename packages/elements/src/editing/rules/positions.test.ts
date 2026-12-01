import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { readEditColor, readEditPosition } from "./positions.js";

describe("readEditPosition", () => {
  test.each([
    [[6.5, 45.2]],
    [[-180, -90]],
    // A panned map reports a longitude past the antimeridian, and the renderer wraps it.
    [[540.25, 90]],
    // A stored position can carry an elevation, which an edit reads past.
    [[6.5, 45.2, 1820]],
  ])("hands back %j, the position a map can place, as it was given", (position) => {
    expect(readEditPosition(position, "AnEngine", "pinnedStart")).toBe(position);
  });

  test("hands back an option left out as it was given, and reads nothing of it", () => {
    expect(readEditPosition(undefined, "AnEngine", "pinnedStart")).toBeUndefined();
    expect(readEditPosition(null, "AnEngine", "initialLngLat")).toBeNull();
  });

  test("ends its refusal on how the option states no position, where the caller says how", () => {
    expect(() =>
      readEditPosition([6, Number.NaN], "AnEngine", "initialLngLat", "pass null for no position"),
    ).toThrow(
      "AnEngine: initialLngLat is [6,NaN]; pass [longitude, latitude] as two finite numbers, the " +
        "latitude from -90 to 90, or pass null for no position.",
    );
  });

  test.each([
    ["a longitude that is no number", [Number.NaN, 45], "[NaN,45]"],
    ["an infinite longitude", [Number.NEGATIVE_INFINITY, 45], "[-Infinity,45]"],
    ["a latitude that is no number", [6, Number.NaN], "[6,NaN]"],
    ["an infinite latitude", [6, Number.POSITIVE_INFINITY], "[6,Infinity]"],
    ["a latitude past the north pole", [6, 90.5], "[6,90.5]"],
    ["a latitude past the south pole", [6, -95], "[6,-95]"],
    ["no latitude", [6], "[6]"],
    ["no ordinate", [], "[]"],
    ["a longitude written as text", ["6", 45], '["6",45]'],
    ["a value that is no list", { lat: 45, lng: 6 }, '{"lat":45,"lng":6}'],
  ])("refuses %s by the engine, the option and the value", (_what, position, printed) => {
    // The value is whatever a caller with no type-check wrote where a position belongs.
    const read = () => readEditPosition(position as number[], "AnEngine", "pinnedEnd");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      `AnEngine: pinnedEnd is ${printed}; pass [longitude, latitude] as two finite numbers, the ` +
        "latitude from -90 to 90, or leave it out.",
    );
  });
});

describe("readEditColor", () => {
  test.each([
    ["#1c7ed6", "#1c7ed6"],
    ["#FA5252", "#FA5252"],
    // The contract stores a segment's colour in either hex form.
    ["#f0a", "#ff00aa"],
    ["#ABC", "#AABBCC"],
  ])("hands back %s as the six-digit form %s", (color, drawn) => {
    expect(readEditColor(color, "AnEngine")).toBe(drawn);
  });

  test.each([
    ["a colour name", "red", '"red"'],
    ["a hex with no #", "1c7ed6", '"1c7ed6"'],
    ["a hex with an alpha", "#1c7ed6ff", '"#1c7ed6ff"'],
    ["a digit that is not hexadecimal", "#1c7ed g", '"#1c7ed g"'],
    ["an empty colour", "", '""'],
    ["a value that is no text", 0x1c7ed6, "1867478"],
  ])("refuses %s by the engine, the option and the value", (_what, color, printed) => {
    // The value is whatever a caller with no type-check wrote where a colour belongs.
    const read = () => readEditColor(color as string, "AnEngine");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      `AnEngine: color is ${printed}; pass a colour as #rrggbb or #rgb, hexadecimal digits.`,
    );
  });
});
