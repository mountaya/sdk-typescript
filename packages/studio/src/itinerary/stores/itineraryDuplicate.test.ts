import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  createSegmentGroupEditSlice,
  type SegmentGroupEditSliceActions,
  type SegmentGroupEditSliceState,
  segmentGroupEditInitialState,
} from "../../segments/stores/segmentGroupEdit.js";
import {
  createSegmentSplitSlice,
  type SegmentSplitSliceActions,
  type SegmentSplitSliceState,
  segmentSplitInitialState,
} from "../../segments/stores/segmentSplit.js";
import {
  createItineraryDuplicateSlice,
  type ItineraryDuplicateSliceActions,
  type ItineraryDuplicateSliceState,
  itineraryDuplicateInitialState,
  itineraryDuplicateTargetSchema,
  selectItineraryDuplicate,
} from "./itineraryDuplicate.js";

/**
 * The duplicate slot beside the two other single-slot dialog pointers. All three are needed
 * together because the assertions below are about `set` MERGING rather than replacing, which
 * is not a claim a single slot can make.
 */
type Store = ItineraryDuplicateSliceActions &
  ItineraryDuplicateSliceState &
  SegmentGroupEditSliceActions &
  SegmentGroupEditSliceState &
  SegmentSplitSliceActions &
  SegmentSplitSliceState;

const createUiStore = () =>
  createStore<Store>()((...args) => ({
    ...itineraryDuplicateInitialState,
    ...segmentGroupEditInitialState,
    ...segmentSplitInitialState,
    ...createItineraryDuplicateSlice(...args),
    ...createSegmentGroupEditSlice(...args),
    ...createSegmentSplitSlice(...args),
  }));

/** target is the itinerary the duplicate form opens on, the whole of what it stores. */
const target = { itineraryId: "itin-1" };

test("the duplicate form starts closed", () => {
  expect(createUiStore().getState().itineraryDuplicate).toBeNull();
});

test("the setter opens the form and closes it on null", () => {
  const ui = createUiStore();

  ui.getState().setItineraryDuplicate(target);
  expect(ui.getState().itineraryDuplicate).toEqual(target);

  ui.getState().setItineraryDuplicate(null);
  expect(ui.getState().itineraryDuplicate).toBeNull();
});

test("the slot holds the source itinerary and nothing the user chooses", () => {
  const ui = createUiStore();
  ui.getState().setItineraryDuplicate(target);

  // The copy's name, its target organization, and the kept selections all live in the
  // form until it is submitted. Mirroring them here would make every keystroke a store
  // write, and the store the place a half-filled form is remembered.
  expect(Object.keys(ui.getState().itineraryDuplicate ?? {})).toEqual(["itineraryId"]);
});

test("the narrow selector reads the open target straight off the slot", () => {
  const ui = createUiStore();
  ui.getState().setItineraryDuplicate(target);

  expect(selectItineraryDuplicate(ui.getState())).toBe(ui.getState().itineraryDuplicate);
  expect(selectItineraryDuplicate(createUiStore().getState())).toBeNull();
});

test("the schema accepts the tool input shape and rejects a malformed one", () => {
  expect(itineraryDuplicateTargetSchema.safeParse(target).success).toBe(true);
  expect(itineraryDuplicateTargetSchema.safeParse({}).success).toBe(false);
  expect(itineraryDuplicateTargetSchema.safeParse({ itineraryId: null }).success).toBe(false);
});

test("opening the duplicate form leaves the other two dialog slots untouched", () => {
  const ui = createUiStore();
  ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });
  ui.getState().setSegmentGroupEdit({
    groupId: "grp-1",
    itineraryId: "itin-1",
    seedSegmentIds: [],
  });

  ui.getState().setItineraryDuplicate(target);

  expect(ui.getState().segmentSplitPick).not.toBeNull();
  expect(ui.getState().segmentGroupEdit).not.toBeNull();
});
