import { describe, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import { registerStudioTools } from "../../bus/rules/studioRegistry.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { emptyStudioToolBus, type FakeStudioBus, fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { refreshItineraryTiles } from "./tiles.js";

/**
 * registerTilesTools wires the tile tools onto a fresh bus so each test
 * dispatches through the same path the application uses. Local to the suite so
 * a missing registration in the central register is caught here separately.
 */
const registerTilesTools = (bus: FakeStudioBus): void => {
  registerStudioTools(bus, { "studio.itinerary.tiles.refresh": refreshItineraryTiles });
};

/**
 * makeCtx builds a tool context wired to the given map client (the spy
 * variant so a test asserts `refreshItineraryTiles` was called). The
 * capability set carries `editor` so the bus gate lets the dispatch through;
 * a `null` map exercises the render-free branch the handler covers with a
 * structured failure.
 */
const makeCtx = (map: ReturnType<typeof createMapClientSpy> | null): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("refreshItineraryTiles", () => {
  test("dispatching the tool drives ctx.map.refreshItineraryTiles", async () => {
    const map = createMapClientSpy(vi.fn);
    const bus = emptyStudioToolBus();
    registerTilesTools(bus);

    const result = await bus.dispatch(makeCtx(map), "studio.itinerary.tiles.refresh", {});

    expect(result.ok).toBe(true);
    expect(map.refreshItineraryTiles).toHaveBeenCalledTimes(1);
  });

  test("returns a structured failure when no map is mounted", async () => {
    const bus = emptyStudioToolBus();
    registerTilesTools(bus);

    const result = await bus.dispatch(makeCtx(null), "studio.itinerary.tiles.refresh", {});

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("no map");
    }
  });

  test("is gated to the editor capability: an authenticated-only context is refused", async () => {
    const map = createMapClientSpy(vi.fn);
    const bus = emptyStudioToolBus();
    registerTilesTools(bus);

    const ctx: StudioToolContext = {
      capabilities: new Set<StudioCapability>(["authenticated"]),
      map,
      saveFile: inertStudioSaveFile,
      ui: createUiStore(),
      viewer: fakeViewer(),
    };

    const result = await bus.dispatch(ctx, "studio.itinerary.tiles.refresh", {});

    expect(result.ok).toBe(false);
    expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
  });

  test("threads the optional change-feed token through to the map so the refetch is token-keyed", async () => {
    const map = createMapClientSpy(vi.fn);
    const bus = emptyStudioToolBus();
    registerTilesTools(bus);

    const result = await bus.dispatch(makeCtx(map), "studio.itinerary.tiles.refresh", {
      revision: "1700000000012-0",
    });

    expect(result.ok).toBe(true);
    expect(map.refreshItineraryTiles).toHaveBeenCalledWith("1700000000012-0");
  });

  test("strips an unknown key and dispatches with the defaulted (empty) input", async () => {
    const map = createMapClientSpy(vi.fn);
    const bus = emptyStudioToolBus();
    registerTilesTools(bus);

    // The Zod object strips unknown keys (its loose default), so a stray field is
    // dropped rather than rejected: the dispatch succeeds and the refresh runs
    // with no token (a plain wall-clock cache-bust).
    const result = await bus.dispatch(makeCtx(map), "studio.itinerary.tiles.refresh", {
      bogus: "value",
    });

    expect(result.ok).toBe(true);
    expect(map.refreshItineraryTiles).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
  });
});
