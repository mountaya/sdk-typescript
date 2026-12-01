import { expect, test } from "vite-plus/test";

import {
  isPinnedToBottom,
  type ScrollViewportGeometry,
  STICK_TO_BOTTOM_THRESHOLD_PX,
} from "./stickToBottom.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/** geometry builds the three viewport fields isPinnedToBottom reads. */
const geometry = (scrollTop: number, scrollHeight: number, clientHeight: number) => ({
  clientHeight,
  scrollHeight,
  scrollTop,
});

test("a viewport scrolled to its exact bottom is pinned", () => {
  // scrollTop + clientHeight === scrollHeight: nothing hidden below the fold.
  expect(isPinnedToBottom(geometry(400, 500, 100))).toBe(true);
});

test("a viewport within the threshold of the bottom is still pinned", () => {
  // 20px of content below the fold, inside the 24px slack, still counts as bottom.
  expect(isPinnedToBottom(geometry(380, 500, 100))).toBe(true);
});

test("the threshold boundary counts as pinned", () => {
  // Exactly STICK_TO_BOTTOM_THRESHOLD_PX below the bottom is inclusive.
  expect(isPinnedToBottom(geometry(500 - 100 - STICK_TO_BOTTOM_THRESHOLD_PX, 500, 100))).toBe(true);
});

test("a viewport scrolled up past the threshold is not pinned", () => {
  // 300px of content below the fold: the reader has scrolled up to read history.
  expect(isPinnedToBottom(geometry(100, 500, 100))).toBe(false);
});

test("content that fits without scrolling is pinned", () => {
  // scrollHeight === clientHeight, scrollTop 0: a short conversation is always at
  // its bottom, so a fresh row still follows.
  expect(isPinnedToBottom(geometry(0, 100, 100))).toBe(true);
});

test("a custom threshold widens the pinned band", () => {
  // 60px below the fold is scrolled-up at the default slack but pinned at 80px.
  expect(isPinnedToBottom(geometry(340, 500, 100))).toBe(false);
  expect(isPinnedToBottom(geometry(340, 500, 100), 80)).toBe(true);
});

test("the viewport is the three measurements, and a DOM element is one", () => {
  // Structural, so the entry names no DOM type; an element a binding scrolls still passes as it is.
  expectTrue<Equals<Parameters<typeof isPinnedToBottom>[0], ScrollViewportGeometry>>();
  expectTrue<HTMLElement extends ScrollViewportGeometry ? true : false>();

  const viewport: ScrollViewportGeometry = geometry(400, 500, 100);

  expect(isPinnedToBottom(viewport)).toBe(true);
});
