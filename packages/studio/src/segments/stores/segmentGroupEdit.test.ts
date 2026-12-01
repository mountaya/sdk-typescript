import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  createSegmentGroupEditSlice,
  type SegmentGroupEditSliceActions,
  type SegmentGroupEditSliceState,
  segmentGroupEditInitialState,
  segmentGroupEditTargetSchema,
  selectSegmentGroupEdit,
} from "./segmentGroupEdit.js";
import {
  createSegmentSplitSlice,
  type SegmentSplitSliceActions,
  type SegmentSplitSliceState,
  segmentSplitInitialState,
} from "./segmentSplit.js";

/**
 * The slice composed on its own, which is how a consumer that wants the group form and nothing else
 * assembles it. Mountaya's studio composes the same creator into a much larger store, and that
 * composition is asserted where the store is built; what is pinned here is the slice's own
 * contract, which holds for any store it lands in.
 *
 * The split slot rides along because the independence assertion below is about `set` merging rather
 * than replacing: a claim that needs a second slot to be a claim at all.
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

/** creating is the form's create-mode target: no group yet, seeded with a run. */
const creating = {
  groupId: null,
  itineraryId: "itin-1",
  seedSegmentIds: ["seg-a", "seg-b"],
};

/** editing is the form's edit-mode target: an existing group, no seed to propose. */
const editing = { groupId: "grp-1", itineraryId: "itin-1", seedSegmentIds: [] };

test("the group form starts closed", () => {
  expect(store().getState().segmentGroupEdit).toBeNull();
});

test("the setter opens the form and closes it on null", () => {
  const ui = store();

  ui.getState().setSegmentGroupEdit(creating);
  expect(ui.getState().segmentGroupEdit).toEqual(creating);

  ui.getState().setSegmentGroupEdit(null);
  expect(ui.getState().segmentGroupEdit).toBeNull();
});

test("a null groupId is create mode and a non-null one is edit mode", () => {
  const ui = store();

  // The two modes are ONE slot distinguished by a nullable id rather than two, which
  // is what lets the form key its body on the target and remount when either changes.
  ui.getState().setSegmentGroupEdit(creating);
  expect(ui.getState().segmentGroupEdit?.groupId).toBeNull();

  ui.getState().setSegmentGroupEdit(editing);
  expect(ui.getState().segmentGroupEdit?.groupId).toBe("grp-1");
});

test("the narrow selector reads the open target straight off the slot", () => {
  const ui = store();
  ui.getState().setSegmentGroupEdit(creating);

  // The mount guard subscribes through this, so it must return the slot by identity:
  // a fresh object per read would remount the whole form on unrelated store writes.
  expect(selectSegmentGroupEdit(ui.getState())).toBe(ui.getState().segmentGroupEdit);
  expect(selectSegmentGroupEdit(store().getState())).toBeNull();
});

test("the schema accepts the tool input shape and rejects a malformed one", () => {
  expect(segmentGroupEditTargetSchema.safeParse(creating).success).toBe(true);
  expect(segmentGroupEditTargetSchema.safeParse(editing).success).toBe(true);

  // An empty seed is legal (edit mode reads its members off the chain), but the field itself is
  // required, and the ids in it are strings.
  expect(
    segmentGroupEditTargetSchema.safeParse({ groupId: null, itineraryId: "itin-1" }).success,
  ).toBe(false);
  expect(
    segmentGroupEditTargetSchema.safeParse({ ...creating, seedSegmentIds: "seg-a" }).success,
  ).toBe(false);
});

test("opening the group form leaves a neighbouring dialog slot untouched", () => {
  const ui = store();
  ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  ui.getState().setSegmentGroupEdit(creating);

  // Independent single-slot pointers, not one shared "open surface" field: a whole-slot
  // `set` that replaced the state rather than merging into it would disarm a split pick
  // the user is mid-gesture on.
  expect(ui.getState().segmentSplitPick).not.toBeNull();
});
