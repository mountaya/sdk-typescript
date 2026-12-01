import { expect, test } from "vite-plus/test";

import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioUrlSeam } from "../../viewer/rules/url.js";
import { createUiStore } from "../stores/uiStore.js";

const makeCtx = (
  capabilities: StudioCapability[] = ["authenticated"],
  url?: StudioUrlSeam,
): StudioToolContext => ({
  capabilities: new Set(capabilities),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  url,
  viewer: fakeViewer(),
});

const contentOpenToolNames = [
  "studio.itinerary.createOpen",
  "studio.itinerary.suggestOpen",
  "studio.zone.open",
] as const;

const modalOpenToolNames = [
  "studio.collection.createOpen",
  "studio.collection.createClose",
] as const;

test("studio.itinerary.createOpen opens the create content slot and navigates", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx(["authenticated"], url);

  const result = await bus.dispatch(ctx, "studio.itinerary.createOpen", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(url.written).toContainEqual({ creating: true });
});

test("studio.itinerary.createOpen falls back to a store-only open when no router is wired", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.itinerary.createOpen", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("create");
});

test("studio.itinerary.import.open opens the import content slot and seeds a session", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("import");
  // open seeds a fresh import session on the default provider so the shell has
  // state to render, not just the content slot.
  expect(ctx.ui.getState().importSession?.provider).toBe("gpx");
});

test("studio.itinerary.suggestOpen opens the suggest content slot", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

test("studio.zone.open opens the zone content slot", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.open", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("studio.collection.createOpen opens the new-collection modal slot", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.collection.createOpen", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openModal).toBe("newCollection");
});

test("studio.collection.createClose clears the new-collection modal slot", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.collection.createOpen", {});
  expect(ctx.ui.getState().openModal).toBe("newCollection");

  const result = await bus.dispatch(ctx, "studio.collection.createClose", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openModal).toBeNull();
});

test("opening a modal leaves the sidenav body slot untouched", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.itinerary.import.open", {});
  expect(ctx.ui.getState().openContent).toBe("import");

  await bus.dispatch(ctx, "studio.collection.createOpen", {});
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().openModal).toBe("newCollection");
});

test("opening one content slot clears any prior open content", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.itinerary.import.open", {});
  expect(ctx.ui.getState().openContent).toBe("import");

  await bus.dispatch(ctx, "studio.zone.open", {});
  expect(ctx.ui.getState().openContent).toBe("zone");

  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

for (const name of contentOpenToolNames) {
  test(`${name} strips unknown extra properties at the boundary`, async () => {
    const bus = studioToolBus();
    const ctx = makeCtx();

    const result = await bus.dispatch(ctx, name, { surprise: true });

    expect(result.ok).toBe(true);
  });

  test(`${name} rejects a non-object payload at the boundary`, async () => {
    const bus = studioToolBus();
    const ctx = makeCtx();

    const result = await bus.dispatch(ctx, name, "not an object");

    expect(result).toMatchObject({ ok: false });
  });

  test(`${name} is filtered out of the manifest when authenticated is not granted`, () => {
    const bus = studioToolBus();

    const embedOnly = bus.manifest(new Set<StudioCapability>(["embedding"]));
    expect(embedOnly.find((entry) => entry.name === name)).toBeUndefined();

    const empty = bus.manifest(new Set<StudioCapability>());
    expect(empty.find((entry) => entry.name === name)).toBeUndefined();
  });

  test(`${name} dispatch is denied without the authenticated capability`, async () => {
    const bus = studioToolBus();
    const ctx = makeCtx([]);

    const result = await bus.dispatch(ctx, name, {});

    expect(result).toMatchObject({ ok: false });
    expect(ctx.ui.getState().openContent).toBeNull();
  });
}

for (const name of modalOpenToolNames) {
  test(`${name} strips unknown extra properties at the boundary`, async () => {
    const bus = studioToolBus();
    const ctx = makeCtx();

    const result = await bus.dispatch(ctx, name, { surprise: true });

    expect(result.ok).toBe(true);
  });

  test(`${name} rejects a non-object payload at the boundary`, async () => {
    const bus = studioToolBus();
    const ctx = makeCtx();

    const result = await bus.dispatch(ctx, name, "not an object");

    expect(result).toMatchObject({ ok: false });
  });

  test(`${name} is filtered out of the manifest when authenticated is not granted`, () => {
    const bus = studioToolBus();

    const embedOnly = bus.manifest(new Set<StudioCapability>(["embedding"]));
    expect(embedOnly.find((entry) => entry.name === name)).toBeUndefined();

    const empty = bus.manifest(new Set<StudioCapability>());
    expect(empty.find((entry) => entry.name === name)).toBeUndefined();
  });

  test(`${name} dispatch is denied without the authenticated capability`, async () => {
    const bus = studioToolBus();
    const ctx = makeCtx([]);

    const result = await bus.dispatch(ctx, name, {});

    expect(result).toMatchObject({ ok: false });
    expect(ctx.ui.getState().openModal).toBeNull();
  });
}
