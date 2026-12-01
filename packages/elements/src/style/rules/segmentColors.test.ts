import { expect, test, vi } from "vite-plus/test";

import {
  assignDistinctColors,
  LIVELY_PALETTE,
  pickLivelyColor,
  segmentColorAt,
} from "./segmentColors.js";

/**
 * The one rule in this module that is not a function of its arguments, made into one.
 *
 * With `pickLivelyColor` drawing from `Math.random` directly, a suite could check that the answer
 * is in the palette and never that it is the RIGHT member, and a Dart, Swift or Kotlin port could
 * reproduce the distribution without reproducing the rule. The draw is a parameter, so both are
 * checkable, and the conformance fixtures a second language is held to are exactly these pairs.
 */

/** A draw that walks a stated sequence, so an assertion names the index it expects to land on. */
const draws = (...values: readonly number[]): (() => number) => {
  let next = -1;

  return () => {
    next += 1;

    return values[next] ?? 0;
  };
};

test("an injected draw picks the palette member at that position", () => {
  // The floor of `draw × poolLength` indexes the pool, so a draw just under 1 is the last
  // member and a draw of 0 is the first. With no previous colour the pool IS the palette.
  expect(pickLivelyColor(null, LIVELY_PALETTE, draws(0))).toBe(LIVELY_PALETTE[0]);
  expect(pickLivelyColor(null, LIVELY_PALETTE, draws(0.999))).toBe(
    LIVELY_PALETTE[LIVELY_PALETTE.length - 1],
  );
});

test("the previous colour is removed from the pool, so the same draw lands elsewhere", () => {
  // The whole point of the rule: an appended segment is visually distinct from the one it
  // continues. Excluding a member shortens the pool, so index 0 of the filtered pool is the
  // palette's second colour rather than its first.
  expect(pickLivelyColor(LIVELY_PALETTE[0], LIVELY_PALETTE, draws(0))).toBe(LIVELY_PALETTE[1]);
});

test("the exclusion is case-insensitive, because a picker may have stored either casing", () => {
  const upper = LIVELY_PALETTE[0]?.toUpperCase();

  expect(pickLivelyColor(upper, LIVELY_PALETTE, draws(0))).toBe(LIVELY_PALETTE[1]);
});

test("a palette of one still answers, rather than excluding its way to nothing", () => {
  // The pool falls back to the whole palette when filtering empties it. Without that a
  // single-colour palette would index an empty array and the caller would get the
  // index-access fallback instead of the colour they configured.
  const single = [LIVELY_PALETTE[0] ?? "#000000"];

  expect(pickLivelyColor(single[0], single, draws(0))).toBe(single[0]);
});

test("the default draw is still a draw, so a human appending segments gets a spread", () => {
  // The parameter is defaulted, so a call that states no draw still draws. Asserted as
  // membership rather than as a value, which is all that can be said about a real draw, and
  // is exactly why the seam above exists.
  expect(LIVELY_PALETTE).toContain(pickLivelyColor());
});

test("with no draw handed over, the pool is indexed by Math.random", () => {
  // The default of the third parameter. A draw just past the first slot of the whole palette
  // is its second colour, and with the first colour excluded a draw of 0 is the second too.
  vi.spyOn(Math, "random").mockReturnValue(1 / LIVELY_PALETTE.length);

  expect(pickLivelyColor()).toBe(LIVELY_PALETTE[1]);
  expect(pickLivelyColor(null)).toBe(LIVELY_PALETTE[1]);

  vi.spyOn(Math, "random").mockReturnValue(0);

  expect(pickLivelyColor(LIVELY_PALETTE[0])).toBe(LIVELY_PALETTE[1]);
});

test("a previous colour the palette does not list removes nothing from the pool", () => {
  // The exclusion is a filter over the palette, so a colour that is no member leaves every
  // member in place: the same draw lands where it lands with no previous colour.
  expect(pickLivelyColor("#000000", LIVELY_PALETTE, draws(0))).toBe(LIVELY_PALETTE[0]);
  expect(pickLivelyColor("#000000", LIVELY_PALETTE, draws(0.999))).toBe(
    LIVELY_PALETTE[LIVELY_PALETTE.length - 1],
  );
});

/** A brand's own palette, none of whose colours is Mountaya's. */
const BRAND = ["#111111", "#222222", "#333333", "#444444", "#555555"] as const;

test("a draw at or past the end of the pool still answers a colour of the palette given", () => {
  // A draw is under 1 by contract, and a seam a host supplies may answer 1. The answer stays
  // the caller's colour: a brand never draws in a colour it did not list.
  expect(pickLivelyColor(null, BRAND, draws(1))).toBe("#555555");
  expect(pickLivelyColor(null, BRAND, draws(7.5))).toBe("#555555");
  expect(pickLivelyColor(null, BRAND, draws(-0.2))).toBe("#111111");
  expect(pickLivelyColor(null, BRAND, draws(Number.NaN))).toBe("#111111");
});

test("segmentColorAt reads the palette by position, wrapping past its end", () => {
  expect(segmentColorAt(0)).toBe(LIVELY_PALETTE[0]);
  expect(segmentColorAt(5)).toBe(LIVELY_PALETTE[5]);
  expect(segmentColorAt(LIVELY_PALETTE.length)).toBe(LIVELY_PALETTE[0]);
  expect(segmentColorAt(37)).toBe(LIVELY_PALETTE[37 % LIVELY_PALETTE.length]);
  expect(segmentColorAt(6, BRAND)).toBe("#222222");
});

test("segmentColorAt answers a colour of the palette given for a position it cannot read", () => {
  // A position before the first wraps backwards, a fraction reads the position it is past, and
  // a number that is none reads the first. Each is a member of the palette the caller listed.
  expect(segmentColorAt(-1, BRAND)).toBe("#555555");
  expect(segmentColorAt(-6, BRAND)).toBe("#555555");
  expect(segmentColorAt(2.7, BRAND)).toBe("#333333");
  expect(segmentColorAt(Number.NaN, BRAND)).toBe("#111111");
  expect(segmentColorAt(Number.POSITIVE_INFINITY, BRAND)).toBe("#111111");
});

test("a palette that lists no colour is Mountaya's own, for each of the three rules", () => {
  expect(segmentColorAt(1, [])).toBe(LIVELY_PALETTE[1]);
  expect(pickLivelyColor(null, [], draws(0))).toBe(LIVELY_PALETTE[0]);
  expect(assignDistinctColors(2, [], [])).toEqual([LIVELY_PALETTE[0], LIVELY_PALETTE[6]]);
});

test("assignDistinctColors strides evenly over the colours no row holds", () => {
  // Three over the whole wheel: every fourth colour.
  expect(assignDistinctColors(3, [])).toEqual([
    LIVELY_PALETTE[0],
    LIVELY_PALETTE[4],
    LIVELY_PALETTE[8],
  ]);
  // Two reserved leave ten, in palette order, and the stride is over those ten.
  expect(assignDistinctColors(3, ["#fa5252", "#E64980"])).toEqual([
    LIVELY_PALETTE[2],
    LIVELY_PALETTE[5],
    LIVELY_PALETTE[8],
  ]);
  // Over a palette of the caller's own, none of the answers is Mountaya's.
  expect(assignDistinctColors(2, ["#111111"], BRAND)).toEqual(["#222222", "#444444"]);
});

test("assignDistinctColors always answers the count asked for, and nothing for none", () => {
  // More than remain: the pool is walked one by one, then again from its top.
  expect(assignDistinctColors(7, [], BRAND)).toEqual([...BRAND, "#111111", "#222222"]);
  // Every colour reserved: the whole wheel again, where nothing would be nothing to pick from.
  expect(assignDistinctColors(2, [...BRAND], BRAND)).toEqual(["#111111", "#333333"]);
  expect(assignDistinctColors(0, [])).toEqual([]);
  expect(assignDistinctColors(-3, [])).toEqual([]);
});

test("a reserved colour reserves the palette's colour its ASCII capitals fold to, and no other", () => {
  // The Kelvin sign is no capital K, so `\u212Ahaki` reserves nothing of this palette, where a
  // Unicode fold would read it as `khaki` and take it off the wheel.
  const palette = ["khaki", "olive", "teal", "navy"];

  expect(assignDistinctColors(2, ["\u212Ahaki"], palette)).toEqual(["khaki", "teal"]);
  expect(assignDistinctColors(2, ["KHAKI"], palette)).toEqual(["olive", "teal"]);
});
