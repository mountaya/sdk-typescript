import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  createSegmentGroupEditSlice,
  type SegmentGroupEditSliceActions,
  type SegmentGroupEditSliceState,
  segmentGroupEditInitialState,
} from "./segmentGroupEdit.js";
import {
  createSegmentSplitSlice,
  type SegmentSplitSliceActions,
  type SegmentSplitSliceState,
  segmentSplitInitialState,
  segmentSplitPickSchema,
  selectSegmentSplitPick,
} from "./segmentSplit.js";

/**
 * The split-pick slot on its own. See the note in `segmentGroupEdit.test.ts`: the slice's contract
 * is pinned here, its composition into Mountaya's studio store where that store is built. The group
 * slot rides along for the same reason: to give the merge assertion a second slot to be about.
 */

type Store = SegmentGroupEditSliceActions &
  SegmentGroupEditSliceState &
  SegmentSplitSliceActions &
  SegmentSplitSliceState;

const store = () =>
  createStore<Store>()((...args) => ({
    ...segmentGroupEditInitialState,
    ...segmentSplitInitialState,
    ...createSegmentGroupEditSlice(...args),
    ...createSegmentSplitSlice(...args),
  }));

/** pick is the armed split-point pick the tool layer writes into the slot. */
const pick = { itineraryId: "itin-1", segmentId: "seg-a" };

test("the pick starts disarmed", () => {
  // The disarmed sentinel is null rather than an empty object, which is what lets the
  // map surface decide whether to arm its cross cursor at all with one truthiness
  // check rather than by inspecting fields.
  expect(store().getState().segmentSplitPick).toBeNull();
});

test("the setter arms the pick and disarms it on null", () => {
  const ui = store();

  ui.getState().setSegmentSplitPick(pick);
  expect(ui.getState().segmentSplitPick).toEqual(pick);

  // The same whole-slot setter clears it: the pick keeps no narrower fields, so
  // cancelling is passing null rather than a second action.
  ui.getState().setSegmentSplitPick(null);
  expect(ui.getState().segmentSplitPick).toBeNull();
});

test("the narrow selector reads the armed pick straight off the slot", () => {
  const ui = store();
  ui.getState().setSegmentSplitPick(pick);

  // The selector is what a map surface subscribes through, so it must return the slot
  // by IDENTITY: a fresh object per read would re-render the surface on every
  // unrelated store write.
  expect(selectSegmentSplitPick(ui.getState())).toBe(ui.getState().segmentSplitPick);
  expect(selectSegmentSplitPick(store().getState())).toBeNull();
});

test("the schema accepts the tool input shape and rejects a malformed one", () => {
  // The slot's value is the split-pick tool's own input, so the schema is what keeps
  // an agent-issued arm from writing a pick the map surface cannot resolve.
  expect(segmentSplitPickSchema.safeParse(pick).success).toBe(true);
  expect(segmentSplitPickSchema.safeParse({ itineraryId: "itin-1" }).success).toBe(false);
  expect(segmentSplitPickSchema.safeParse({ itineraryId: "itin-1", segmentId: 7 }).success).toBe(
    false,
  );
});

test("arming a split leaves a neighbouring dialog slot untouched", () => {
  const ui = store();
  ui.getState().setSegmentGroupEdit({
    groupId: null,
    itineraryId: "itin-1",
    seedSegmentIds: ["seg-a", "seg-b"],
  });

  ui.getState().setSegmentSplitPick(pick);

  // Independent single-slot pointers, not one shared "open surface" field. A whole-slot
  // `set` that spelled its key wrong, or that replaced the state rather than merging
  // into it, would close whichever dialog is open.
  expect(ui.getState().segmentGroupEdit).not.toBeNull();
});
