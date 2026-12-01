import { expect, test } from "vite-plus/test";

import { LIVELY_PALETTE } from "@mountaya/elements/style";

import { hexColorSchema } from "./colors.js";

test("hexColorSchema accepts 3- and 6-digit hex colors", () => {
  expect(hexColorSchema.safeParse("#abc").success).toBe(true);
  expect(hexColorSchema.safeParse("#aabbcc").success).toBe(true);
  // Every lively palette color satisfies the schema it pairs with.
  for (const color of LIVELY_PALETTE) {
    expect(hexColorSchema.safeParse(color).success).toBe(true);
  }
});

test("hexColorSchema rejects names, bad digits, and a missing hash", () => {
  expect(hexColorSchema.safeParse("red").success).toBe(false);
  expect(hexColorSchema.safeParse("#xyz").success).toBe(false);
  expect(hexColorSchema.safeParse("abcabc").success).toBe(false);
});

test("hexColorSchema takes either casing of a digit, and refuses any other length", () => {
  expect(hexColorSchema.safeParse("#ABC").success).toBe(true);
  expect(hexColorSchema.safeParse("#AaBbCc").success).toBe(true);
  // Four and eight digits carry an alpha channel, which a segment's colour does not.
  expect(hexColorSchema.safeParse("#abcd").success).toBe(false);
  expect(hexColorSchema.safeParse("#aabbccdd").success).toBe(false);
  expect(hexColorSchema.safeParse("#ab").success).toBe(false);
  expect(hexColorSchema.safeParse("#").success).toBe(false);
});

test("hexColorSchema refuses a colour with anything around it, and a value that is no text", () => {
  expect(hexColorSchema.safeParse(" #aabbcc").success).toBe(false);
  expect(hexColorSchema.safeParse("#aabbcc ").success).toBe(false);
  expect(hexColorSchema.safeParse("#aabbcc\n").success).toBe(false);
  expect(hexColorSchema.safeParse("").success).toBe(false);
  expect(hexColorSchema.safeParse(0xaabbcc).success).toBe(false);
  expect(hexColorSchema.safeParse(null).success).toBe(false);
});
