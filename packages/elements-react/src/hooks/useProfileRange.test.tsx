// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { ProfileRange } from "@mountaya/elements/profile";

import { type UseProfileRangeOptions, useProfileRange } from "./useProfileRange.js";

afterEach(cleanup);

/** Twenty-four kilometers of itinerary. */
const TOTAL_DISTANCE = 24_000;

const wholeItinerary: ProfileRange = { from: 0, to: TOTAL_DISTANCE };

const mountRange = (initialProps: UseProfileRangeOptions) =>
  renderHook((props: UseProfileRangeOptions) => useProfileRange(props), { initialProps });

describe("an uncontrolled window", () => {
  test("starts as the whole itinerary", () => {
    const { result } = mountRange({ totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual(wholeItinerary);
  });

  test("starts at defaultRange when one is given", () => {
    const { result } = mountRange({
      defaultRange: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    expect(result.current.range).toEqual({ from: 4000, to: 16_000 });
  });

  test("moves itself when it is set, and reports the window it drew", () => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { result } = mountRange({ onRangeChange, totalDistance: TOTAL_DISTANCE });

    act(() => result.current.setRange({ from: 6000, to: 9000 }));

    expect(result.current.range).toEqual({ from: 6000, to: 9000 });
    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 6000, to: 9000 });
  });

  test("moves itself with no onRangeChange to report to", () => {
    const { result } = mountRange({ totalDistance: TOTAL_DISTANCE });

    act(() => result.current.setRange({ from: 6000, to: 9000 }));

    expect(result.current.range).toEqual({ from: 6000, to: 9000 });
  });

  test("reads defaultRange once, so a later one moves nothing", () => {
    const { rerender, result } = mountRange({
      defaultRange: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    rerender({ defaultRange: { from: 1000, to: 2000 }, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual({ from: 4000, to: 16_000 });
  });

  test("keeps defaultRange while the itinerary is still resolving, and applies it when it lands", () => {
    // An itinerary read by id has no length for its first renders. Clamped into state then, the
    // default would be the empty window for good.
    const { rerender, result } = mountRange({
      defaultRange: { from: 4000, to: 16_000 },
      totalDistance: 0,
    });
    expect(result.current.range).toEqual({ from: 0, to: 0 });

    rerender({ defaultRange: { from: 4000, to: 16_000 }, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual({ from: 4000, to: 16_000 });
  });

  test("is drawn inside a shorter itinerary that replaces the one it was set over", () => {
    const { rerender, result } = mountRange({
      defaultRange: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    rerender({ totalDistance: 10_000 });

    expect(result.current.range).toEqual({ from: 4000, to: 10_000 });
  });

  test("lying wholly past a shorter itinerary's end, is drawn as that itinerary's last stretch", () => {
    const { rerender, result } = mountRange({
      defaultRange: { from: 18_000, to: 22_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    rerender({ totalDistance: 10_000 });

    // The narrowest window a chart draws, a hundred meters, against the end.
    expect(result.current.range).toEqual({ from: 9900, to: 10_000 });
  });

  test("with no window of its own, follows the itinerary's length as the whole of it", () => {
    const { rerender, result } = mountRange({ totalDistance: TOTAL_DISTANCE });

    rerender({ totalDistance: 30_000 });

    expect(result.current.range).toEqual({ from: 0, to: 30_000 });
  });
});

describe("a controlled window", () => {
  test("is the one its caller holds", () => {
    const { rerender, result } = mountRange({
      range: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });
    expect(result.current.range).toEqual({ from: 4000, to: 16_000 });

    rerender({ range: { from: 8000, to: 12_000 }, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual({ from: 8000, to: 12_000 });
  });

  test("null is the whole itinerary, held by the caller", () => {
    const { result } = mountRange({ range: null, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual(wholeItinerary);
  });

  test("null is controlled, where undefined is not: a set reports and moves nothing", () => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { result } = mountRange({ onRangeChange, range: null, totalDistance: TOTAL_DISTANCE });

    act(() => result.current.setRange({ from: 6000, to: 9000 }));

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 6000, to: 9000 });
    expect(result.current.range).toEqual(wholeItinerary);
  });

  test("is never written to the hook's own state, so letting go of control shows no drag made under it", () => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { rerender, result } = mountRange({
      onRangeChange,
      range: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    act(() => result.current.setRange({ from: 6000, to: 9000 }));
    expect(result.current.range).toEqual({ from: 4000, to: 16_000 });

    rerender({ onRangeChange, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual(wholeItinerary);
  });

  test("wins over defaultRange", () => {
    const { result } = mountRange({
      defaultRange: { from: 1000, to: 2000 },
      range: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    expect(result.current.range).toEqual({ from: 4000, to: 16_000 });
  });

  test("moves when its caller writes back what onRangeChange reported, and settles there", () => {
    const reported: ProfileRange[] = [];
    const { rerender, result } = mountRange({
      onRangeChange: (next) => reported.push(next),
      range: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });

    act(() => result.current.setRange({ from: 23_990, to: 26_000 }));
    const [written] = reported;
    rerender({ range: written, totalDistance: TOTAL_DISTANCE });

    // What was reported is what is drawn: written back, it is drawn as it stands.
    expect(result.current.range).toEqual(written);
    expect(reported).toHaveLength(1);
  });
});

describe("every window passes the clamp, in and out", () => {
  const cases: readonly (readonly [string, ProfileRange, ProfileRange])[] = [
    [
      "a window with no width is widened to the narrowest one",
      { from: 5000, to: 5000 },
      { from: 5000, to: 5100 },
    ],
    [
      "ends written backwards are put in order",
      { from: 16_000, to: 4000 },
      { from: 4000, to: 16_000 },
    ],
    [
      "an end past the itinerary stops at its end",
      { from: 20_000, to: 30_000 },
      { from: 20_000, to: TOTAL_DISTANCE },
    ],
    [
      "a start before the itinerary stops at its start",
      { from: -500, to: 3000 },
      { from: 0, to: 3000 },
    ],
    [
      "a narrow window at the very end is widened backwards",
      { from: 23_990, to: 26_000 },
      { from: 23_900, to: TOTAL_DISTANCE },
    ],
  ];

  test.each(cases)("controlled: %s", (_what, written, drawn) => {
    const { result } = mountRange({ range: written, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual(drawn);
  });

  test.each(cases)("as a default: %s", (_what, written, drawn) => {
    const { result } = mountRange({ defaultRange: written, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toEqual(drawn);
  });

  test.each(cases)("set uncontrolled, drawn and reported alike: %s", (_what, written, drawn) => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { result } = mountRange({ onRangeChange, totalDistance: TOTAL_DISTANCE });

    act(() => result.current.setRange(written));

    expect(result.current.range).toEqual(drawn);
    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith(drawn);
  });

  test.each(cases)("set controlled, reported as it would be drawn: %s", (_what, written, drawn) => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { result } = mountRange({ onRangeChange, range: null, totalDistance: TOTAL_DISTANCE });

    act(() => result.current.setRange(written));

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith(drawn);
  });

  test("an itinerary with no length draws the empty window, whatever is asked", () => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { result } = mountRange({
      onRangeChange,
      range: { from: 4000, to: 16_000 },
      totalDistance: 0,
    });

    act(() => result.current.setRange({ from: 1000, to: 2000 }));

    expect(result.current.range).toEqual({ from: 0, to: 0 });
    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 0, to: 0 });
  });
});

describe("what a render that changes nothing keeps", () => {
  test("an uncontrolled window is one object, and its setter one function", () => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { rerender, result } = mountRange({ onRangeChange, totalDistance: TOTAL_DISTANCE });
    const first = result.current;

    rerender({ onRangeChange, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toBe(first.range);
    expect(result.current.setRange).toBe(first.setRange);
  });

  test("a controlled window held as one object by its caller is one object here", () => {
    const held: ProfileRange = { from: 4000, to: 16_000 };
    const { rerender, result } = mountRange({ range: held, totalDistance: TOTAL_DISTANCE });
    const first = result.current.range;

    rerender({ range: held, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toBe(first);
  });

  test("a controlled window written inline is one object across renders that state the same ends", () => {
    const { rerender, result } = mountRange({
      range: { from: 4000, to: 16_000 },
      totalDistance: TOTAL_DISTANCE,
    });
    const first = result.current.range;

    rerender({ range: { from: 4000, to: 16_000 }, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).toBe(first);

    // Another end is another window.
    rerender({ range: { from: 4000, to: 18_000 }, totalDistance: TOTAL_DISTANCE });

    expect(result.current.range).not.toBe(first);
    expect(result.current.range).toEqual({ from: 4000, to: 18_000 });
  });

  test("the setter of the latest render reports to the handler of the latest render", () => {
    const first = vi.fn<(next: ProfileRange) => void>();
    const second = vi.fn<(next: ProfileRange) => void>();
    const { rerender, result } = mountRange({
      onRangeChange: first,
      totalDistance: TOTAL_DISTANCE,
    });

    rerender({ onRangeChange: second, totalDistance: TOTAL_DISTANCE });
    act(() => result.current.setRange({ from: 6000, to: 9000 }));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith({ from: 6000, to: 9000 });
  });

  test("the setter clamps against the itinerary of the latest render", () => {
    const onRangeChange = vi.fn<(next: ProfileRange) => void>();
    const { rerender, result } = mountRange({ onRangeChange, totalDistance: TOTAL_DISTANCE });

    rerender({ onRangeChange, totalDistance: 10_000 });
    act(() => result.current.setRange({ from: 6000, to: 16_000 }));

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 6000, to: 10_000 });
  });
});
