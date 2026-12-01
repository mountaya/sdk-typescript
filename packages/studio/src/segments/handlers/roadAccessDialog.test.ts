import { expect, test } from "vite-plus/test";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * makeCtx assembles a tool context over a fresh UI store, granted the capabilities the case
 * tests. The dialog verbs write one store slot and nothing else, so no map is wired.
 */
const makeCtx = (capabilities: StudioCapability[]): { ctx: StudioToolContext; ui: UiStoreApi } => {
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(capabilities),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      videoMap: null,
      viewer: fakeViewer(),
    },
    ui,
  };
};

const stretch = { itineraryId: "it-a", kind: "private", segmentId: "seg-a" } as const;

test("the dialog verbs are gated on `embedding`, so a visitor on an embed reads the warning", async () => {
  expect(studioToolContracts["studio.itinerary.segment.roadAccessOpen"].capability).toBe(
    "embedding",
  );
  expect(studioToolContracts["studio.itinerary.segment.roadAccessClose"].capability).toBe(
    "embedding",
  );

  // A surface holding no capability at all is refused rather than quietly opening nothing.
  const { ctx } = makeCtx([]);
  const refused = await studioToolBus().dispatch(
    ctx,
    "studio.itinerary.segment.roadAccessOpen",
    stretch,
  );

  expect(refused.ok).toBe(false);
});

test("roadAccessOpen seeds the slot with the stretch, and roadAccessClose clears it", async () => {
  const bus = studioToolBus();
  const { ctx, ui } = makeCtx(["embedding"]);

  expect(ui.getState().roadAccessDialog).toBeNull();

  const opened = await bus.dispatch(ctx, "studio.itinerary.segment.roadAccessOpen", stretch);

  expect(opened.ok).toBe(true);
  expect(ui.getState().roadAccessDialog).toEqual(stretch);

  const closed = await bus.dispatch(ctx, "studio.itinerary.segment.roadAccessClose", {});

  expect(closed.ok).toBe(true);
  expect(ui.getState().roadAccessDialog).toBeNull();
});

test("roadAccessOpen takes only a kind the map draws a stretch with", () => {
  const input = studioToolContracts["studio.itinerary.segment.roadAccessOpen"].input;

  expect(input.safeParse(stretch).success).toBe(true);
  // A tollway is a route advisory the map draws no stretch for.
  expect(input.safeParse({ ...stretch, kind: "tollway" }).success).toBe(false);
});

test("neither verb is offered to the co-pilot", () => {
  const visible = studioToolBus()
    .manifest(new Set<StudioCapability>(["authenticated", "editor", "embedding", "share"]))
    .map((entry) => entry.name);

  expect(visible).not.toContain("studio.itinerary.segment.roadAccessOpen");
  expect(visible).not.toContain("studio.itinerary.segment.roadAccessClose");
  // The positive control: a sibling that is not hidden is in the same manifest.
  expect(visible).toContain("studio.itinerary.segment.recolor");
});
