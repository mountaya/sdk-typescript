import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { segmentSplitPickSchema, selectSegmentSplitPick } from "./segmentSplit.js";

/**
 * The split-pick slot as the studio's composed store carries it. See the note in
 * `segmentGroupEdit.test.ts`: the slice's own contract is pinned where the slice lives, and
 * what is asserted here is its composition into this store and its independence from the
 * slices beside it.
 */

/** pick is the armed split-point pick the tool layer writes into the slot. */
const pick = { itineraryId: "itin-1", segmentId: "seg-a" };

test("the composed store carries the split pick, disarmed", () => {
  const ui = createUiStore();

  expect(ui.getState().segmentSplitPick).toBeNull();
  expect(ui.getState().setSegmentSplitPick).toBeTypeOf("function");
});

test("the slice's setter and selector reach the composed store's slot", () => {
  const ui = createUiStore();
  ui.getState().setSegmentSplitPick(pick);

  expect(selectSegmentSplitPick(ui.getState())).toBe(ui.getState().segmentSplitPick);
  expect(segmentSplitPickSchema.safeParse(ui.getState().segmentSplitPick).success).toBe(true);
});

test("arming a split leaves the other two dialog slots untouched", () => {
  const ui = createUiStore();
  ui.getState().setSegmentGroupEdit({
    groupId: null,
    itineraryId: "itin-1",
    seedSegmentIds: ["seg-a", "seg-b"],
  });
  ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });

  ui.getState().setSegmentSplitPick(pick);

  // The slots are independent single-slot pointers, not one shared "open surface" field. A
  // whole-slot `set` that spelled its key wrong, or that replaced the state rather than
  // merging into it, would close whichever dialog is open.
  expect(ui.getState().segmentGroupEdit).not.toBeNull();
  expect(ui.getState().itineraryDuplicate).not.toBeNull();
});
