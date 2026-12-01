import { expect, test, vi } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../rules/capabilities.js";
import type { StudioToolContext } from "../rules/context.js";
import { createStaticViewer } from "../rules/viewer.js";

// setPreferences is an embed-capable display verb (it writes only local display
// state), so the ctx carries the signed-in studio's grant (authenticated + the
// additive embed display peer), matching the real StudioProvider surface.
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.preferences.set seeds preferences from a partial when none are hydrated", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.preferences.set", { length: "imperial" });

  expect(result.ok).toBe(true);
  const preferences = ctx.viewer.getPreferences();
  expect(preferences?.length).toBe("imperial");
  // The unset fields stay absent: a partial update carries only the field it sets.
  expect(preferences?.language).toBeUndefined();
});

test("studio.preferences.set merges only the supplied fields into existing preferences", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.viewer.setPreferences({
    language: "fr",
    length: "metric",
    slope: "degrees",
    temperature: "celsius",
  });

  await bus.dispatch(ctx, "studio.preferences.set", {
    length: "imperial",
    temperature: "fahrenheit",
  });

  const preferences = ctx.viewer.getPreferences();
  expect(preferences?.length).toBe("imperial");
  expect(preferences?.temperature).toBe("fahrenheit");
  // Untouched fields are preserved.
  expect(preferences?.language).toBe("fr");
  expect(preferences?.slope).toBe("degrees");
});

test("studio.preferences.set rejects an out-of-enum unit value", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.preferences.set", { length: "furlongs" });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.viewer.getPreferences()).toBeNull();
});

test("a human switches the display language", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // No origin: the studio's own preferences control, the embed bridge, a
  // keyboard shortcut. The language is theirs to change.
  const result = await bus.dispatch(ctx, "studio.preferences.set", { language: "fr" });

  expect(result.ok).toBe(true);
  expect(ctx.viewer.getPreferences()?.language).toBe("fr");
});

test("the agent cannot switch the display language, and writes nothing trying", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.viewer.setPreferences({ language: "en", length: "metric" });
  const setPreferencesSpy = vi.spyOn(ctx.viewer, "setPreferences");

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.preferences.set",
    { language: "fr", length: "imperial" },
  );

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  // The refusal comes BEFORE the write. A handler that rejected the language but
  // still merged the units would leave the run's units and language out of step
  // with each other, which is worse than either outcome the caller asked for.
  expect(setPreferencesSpy).not.toHaveBeenCalled();
  expect(ctx.viewer.getPreferences()?.language).toBe("en");
  expect(ctx.viewer.getPreferences()?.length).toBe("metric");
});

test("the agent switches units, and the summary names the units it landed on", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.preferences.set",
    { length: "imperial" },
  );

  expect(result.ok).toBe(true);
  expect(ctx.viewer.getPreferences()?.length).toBe("imperial");
  // The model re-grounds off the tool result, not off the units the run was
  // seeded with, so the summary has to say what they now are.
  expect(result.ok ? result.summary : "").toContain("length: imperial");
});

test("studio.preferences.set answers unavailable under a viewer that keeps no preferences", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = { ...makeCtx(), viewer: createStaticViewer() };

  const result = await bus.dispatch(ctx, "studio.preferences.set", {
    length: "imperial",
    temperature: "fahrenheit",
  });

  expect(result).toEqual({
    code: "unavailable",
    error: "set preferences: this studio's viewer keeps no preferences, so nothing changed",
    ok: false,
  });
});

test("studio.preferences.set answers ok under a host viewer that settles the write on a later turn", async () => {
  const bus = studioToolBus();
  // A host that keeps the choice in a store settling after the write returns: the read right
  // after the write still answers what was held before it.
  const viewer = createStaticViewer({
    getPreferences: () => ({ length: "metric" }),
    setPreferences: vi.fn(),
  });
  const ctx: StudioToolContext = { ...makeCtx(), viewer };

  const result = await bus.dispatch(ctx, "studio.preferences.set", { length: "imperial" });

  expect(result).toMatchObject({ ok: true, summary: expect.stringContaining("length: imperial") });
  expect(viewer.setPreferences).toHaveBeenCalledWith({ length: "imperial" });
});
