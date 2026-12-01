import { expect, test } from "vite-plus/test";

import { appendHistoryStep, EDIT_HISTORY_LIMIT } from "./history.js";

/**
 * The one cap every edit history is held to.
 *
 * An edit session keeps its undo steps in memory for as long as it is open, and a segment step
 * holds a whole routed segment beside its geometry. Uncapped, a long session grows without
 * bound, so the stores append through this rule and keep the most recent steps.
 */

test("the limit is a hundred steps", () => {
  expect(EDIT_HISTORY_LIMIT).toBe(100);
});

test("a step below the limit is appended", () => {
  expect(appendHistoryStep(["a", "b"], "c")).toEqual(["a", "b", "c"]);
  expect(appendHistoryStep([], "a")).toEqual(["a"]);
});

test("a step at the limit drops the oldest, so the history keeps the most recent steps", () => {
  const full = Array.from({ length: EDIT_HISTORY_LIMIT }, (_, index) => index);

  const next = appendHistoryStep(full, EDIT_HISTORY_LIMIT);

  expect(next).toHaveLength(EDIT_HISTORY_LIMIT);
  expect(next[0]).toBe(1);
  expect(next.at(-1)).toBe(EDIT_HISTORY_LIMIT);
});

test("a history already past the limit is brought back to it", () => {
  // Not a state the stores produce, and exactly the one a cap exists to be safe against.
  const over = Array.from({ length: EDIT_HISTORY_LIMIT + 5 }, (_, index) => index);

  expect(appendHistoryStep(over, -1)).toHaveLength(EDIT_HISTORY_LIMIT);
});

test("the history it is handed is never mutated", () => {
  const past = Object.freeze(["a", "b"]);

  const next = appendHistoryStep(past, "c");

  expect(past).toEqual(["a", "b"]);
  expect(next).not.toBe(past);
});
