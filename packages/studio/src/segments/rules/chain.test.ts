import { expect, test } from "vite-plus/test";

import {
  type ChainSegment,
  contiguousRunBounds,
  isContiguousRun,
  toggleableSegmentIds,
} from "./chain.js";

/** chain builds an ordered segment chain from ids alone, the only field the rules read. */
const chain = (...ids: string[]): ChainSegment[] => ids.map((id) => ({ id }));

const four = chain("a", "b", "c", "d");

test("isContiguousRun accepts an unbroken run and rejects one with a hole", () => {
  expect(isContiguousRun(four, ["a", "b", "c"])).toBe(true);
  expect(isContiguousRun(four, ["b", "c", "d"])).toBe(true);
  expect(isContiguousRun(four, ["a", "b", "d"])).toBe(false);
  expect(isContiguousRun(four, ["a", "d"])).toBe(false);
});

test("isContiguousRun accepts a single entry and rejects an empty selection", () => {
  // One entry spans one index, so the span equals the count and it is a run. An
  // empty selection spans nothing at all and is not.
  expect(isContiguousRun(four, ["c"])).toBe(true);
  expect(isContiguousRun(four, [])).toBe(false);
});

test("isContiguousRun reads the ids in any order", () => {
  // The selection arrives from a checkbox map or a Set, neither of which promises
  // chain order.
  expect(isContiguousRun(four, ["c", "a", "b"])).toBe(true);
  expect(isContiguousRun(four, ["d", "b", "c"])).toBe(true);
});

test("contiguousRunBounds and isContiguousRun refuse a selection that repeats an id", () => {
  // The contract's group and duplicate selections are `uniqueItems`, and the API refuses a
  // repeat. A rule that collapsed it would enable a choice the write then refuses.
  expect(contiguousRunBounds(four, ["b", "b", "c"])).toBeNull();
  expect(isContiguousRun(four, ["b", "a", "b"])).toBe(false);
  expect(isContiguousRun(four, ["c", "c"])).toBe(false);
});

test("toggleableSegmentIds reads a repeat as contiguousRunBounds does: the selection is no run", () => {
  // One rule for a repeat. Collapsed, the toggle would offer the ends of a run the write then
  // refuses. Held as given, the selection is no run, and the one toggle that leaves a run is
  // dropping the id it names twice.
  expect(contiguousRunBounds(four, ["b", "b", "c"])).toBeNull();
  expect([...toggleableSegmentIds(four, ["b", "b", "c"])]).toEqual(["b"]);
  // Nothing repairs a selection that is one id named twice: dropping it leaves nothing.
  expect([...toggleableSegmentIds(four, ["c", "c"])]).toEqual([]);
});

test("toggleableSegmentIds takes any iterable of kept ids, and reads a set as it reads a list", () => {
  expect(toggleableSegmentIds(four, new Set(["b", "c"]))).toEqual(
    toggleableSegmentIds(four, ["c", "b"]),
  );
});

test("isContiguousRun rejects an id the chain does not carry", () => {
  // A stale id must fail the check rather than be quietly skipped, otherwise a
  // selection pointing at a removed segment would read as a valid run.
  expect(isContiguousRun(four, ["a", "b", "ghost"])).toBe(false);
  expect(isContiguousRun(four, ["ghost"])).toBe(false);
});

test("contiguousRunBounds returns the inclusive span of a run and null otherwise", () => {
  expect(contiguousRunBounds(four, ["b", "c"])).toEqual({ first: 1, last: 2 });
  expect(contiguousRunBounds(four, ["d"])).toEqual({ first: 3, last: 3 });
  expect(contiguousRunBounds(four, ["a", "c"])).toBeNull();
  expect(contiguousRunBounds(four, [])).toBeNull();
});

test("toggleableSegmentIds offers exactly the two ends when the whole chain is kept", () => {
  // With every entry kept there is nothing left to add back, so the only legal toggles are dropping
  // the head or the tail: dropping an interior entry would leave a hole.
  const toggleable = toggleableSegmentIds(four, ["a", "b", "c", "d"]);

  expect([...toggleable].sort()).toEqual(["a", "d"]);
});

test("toggleableSegmentIds offers the run's two ends plus the entries just outside it", () => {
  // A run in the middle of a longer chain can shrink from either end and extend by
  // one at either end; the entries beyond those are unreachable without a hole.
  const five = chain("a", "b", "c", "d", "e");
  const toggleable = toggleableSegmentIds(five, ["b", "c"]);

  expect([...toggleable].sort()).toEqual(["a", "b", "c", "d"]);
  expect(toggleable.has("e")).toBe(false);
});

test("toggleableSegmentIds offers one entry when a single kept segment sits at the chain head", () => {
  // The sole kept entry cannot be dropped (an empty selection is not a run), so the only legal
  // toggle is extending onto its single neighbour.
  const toggleable = toggleableSegmentIds(four, ["a"]);

  expect([...toggleable]).toEqual(["b"]);
});

test("toggleableSegmentIds never offers dropping the last kept segment", () => {
  // The same rule from the middle of the chain: the kept entry is absent from the
  // set, and both of its neighbours are offered instead.
  const toggleable = toggleableSegmentIds(four, ["c"]);

  expect(toggleable.has("c")).toBe(false);
  expect([...toggleable].sort()).toEqual(["b", "d"]);
});

test("toggleableSegmentIds blocks a re-check that would reopen a hole", () => {
  // "a" was trimmed off the head and "b" with it. Re-checking "a" alone would leave
  // "b" out of the middle of the selection, so it is refused; "b" itself re-extends
  // the run and is offered.
  const toggleable = toggleableSegmentIds(four, ["c", "d"]);

  expect(toggleable.has("a")).toBe(false);
  expect(toggleable.has("b")).toBe(true);
});

test("toggleableSegmentIds offers every entry when nothing is kept", () => {
  // Each toggle from an empty selection yields a one-entry run, which is contiguous,
  // so a surface starting from nothing can seed the run anywhere.
  expect([...toggleableSegmentIds(four, [])].sort()).toEqual(["a", "b", "c", "d"]);
});

test("toggleableSegmentIds falls back to the predicate when the kept set is not a run", () => {
  // No surface can reach a selection with a hole, but the rule stays total: from
  // ["a", "d"] the only toggles that close back onto a run are dropping one of the two,
  // which leaves a single entry. Adding "b" or "c" would still leave a hole.
  const toggleable = toggleableSegmentIds(four, ["a", "d"]);

  expect([...toggleable].sort()).toEqual(["a", "d"]);
});

test("toggleableSegmentIds offers nothing when the kept set names an id the chain lost", () => {
  // A stale id fails the predicate for every candidate (it is in the selection no matter which
  // entry is toggled), so the answer is empty rather than a run that quietly excludes it.
  expect([...toggleableSegmentIds(four, ["b", "gone"])]).toEqual([]);
});
