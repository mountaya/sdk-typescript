import { expect, test } from "vite-plus/test";

import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";

// studio.overlay.timestamp.set is an "embedding"-capable display verb (the embed seeds
// its overlay time through it), so the ctx that drives it grants "embedding".
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.overlay.timestamp.set stores an RFC3339 timestamp", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.overlay.timestamp.set", {
    timestamp: "2024-06-01T12:00:00.000Z",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().overlayTimestamp).toBe("2024-06-01T12:00:00.000Z");
});

test("studio.overlay.timestamp.set clears the timestamp to now when passed null", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.overlay.timestamp.set", {
    timestamp: "2024-06-01T12:00:00.000Z",
  });
  await bus.dispatch(ctx, "studio.overlay.timestamp.set", { timestamp: null });

  expect(ctx.ui.getState().overlayTimestamp).toBeNull();
});
