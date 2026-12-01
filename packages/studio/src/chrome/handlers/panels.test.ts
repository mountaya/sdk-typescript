import { expect, test } from "vite-plus/test";

import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";

// The panel toggle is an embed-capable display verb, so the ctx carries the
// signed-in studio's grant (authenticated + the additive embed display peer),
// matching the real StudioProvider surface that drives these panels.
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.panel.toggle opens a closed panel", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.panel.toggle", { panel: "layers" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openPanel).toBe("layers");
});

test("studio.panel.toggle closes the panel when it is already open", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.panel.toggle", { panel: "preferences" });
  await bus.dispatch(ctx, "studio.panel.toggle", { panel: "preferences" });

  expect(ctx.ui.getState().openPanel).toBeNull();
});

test("studio.panel.toggle replaces the open panel when a different one is toggled", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.panel.toggle", { panel: "layers" });
  await bus.dispatch(ctx, "studio.panel.toggle", { panel: "preferences" });

  expect(ctx.ui.getState().openPanel).toBe("preferences");
});

test("studio.panel.toggle rejects an unknown panel name", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.panel.toggle", { panel: "elevation" });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().openPanel).toBeNull();
});
