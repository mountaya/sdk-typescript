import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { segmentGroupEditTargetSchema, selectSegmentGroupEdit } from "./segmentGroupEdit.js";

/**
 * The group form's slot as the studio's composed store carries it.
 *
 * The slice's own contract (the setter, the selector's identity guarantee, the schema) is pinned
 * beside the slice, where it holds for any store the creator lands in. What only this store can say
 * is that the slice is composed into it at all, and that it coexists with the slices beside it: a
 * `set` that replaced the state rather than merging into it would close whichever other dialog is
 * open, and no test over the slice alone would see that.
 */

/** creating is the form's create-mode target: no group yet, seeded with a run. */
const creating = {
  groupId: null,
  itineraryId: "itin-1",
  seedSegmentIds: ["seg-a", "seg-b"],
};

test("the composed store carries the group form, closed", () => {
  const ui = createUiStore();

  expect(ui.getState().segmentGroupEdit).toBeNull();
  expect(ui.getState().setSegmentGroupEdit).toBeTypeOf("function");
});

test("the slice's setter and selector reach the composed store's slot", () => {
  const ui = createUiStore();
  ui.getState().setSegmentGroupEdit(creating);

  // The selector is the published one, read against this store's state: it is what proves
  // the slot the slice writes and the slot the studio reads are the same slot.
  expect(selectSegmentGroupEdit(ui.getState())).toBe(ui.getState().segmentGroupEdit);
  expect(segmentGroupEditTargetSchema.safeParse(ui.getState().segmentGroupEdit).success).toBe(true);
});

test("opening the group form leaves the other two dialog slots untouched", () => {
  const ui = createUiStore();
  ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });
  ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });

  ui.getState().setSegmentGroupEdit(creating);

  // Independent single-slot pointers, not one shared "open surface" field: a whole-slot
  // `set` that replaced the state rather than merging into it would disarm a split pick the
  // user is mid-gesture on.
  expect(ui.getState().segmentSplitPick).not.toBeNull();
  expect(ui.getState().itineraryDuplicate).not.toBeNull();
});
