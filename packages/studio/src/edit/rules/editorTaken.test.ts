import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { selectEditorTakenBy } from "./editorTaken.js";

test("selectEditorTakenBy names the armed engine's kind, a split pick, a create's hold, or nothing", () => {
  const ui = createUiStore();
  expect(selectEditorTakenBy(ui.getState())).toBeNull();

  ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });
  expect(selectEditorTakenBy(ui.getState())).toBe("split-pick");
  ui.getState().setSegmentSplitPick(null);

  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  expect(selectEditorTakenBy(ui.getState())).toBe("linestring");
  ui.getState().cancelSegmentEdit();

  const hold = { kind: "create" } as const;
  ui.getState().reserveEditor(hold);
  expect(selectEditorTakenBy(ui.getState())).toBe("create");
  ui.getState().releaseEditor(hold);
  expect(selectEditorTakenBy(ui.getState())).toBeNull();
});
