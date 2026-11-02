import { describe, expect, test, vi } from "vitest";

import type { Zone } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { contextMenuToolContracts } from "./contextmenu.js";
import { geolocateToolContracts } from "./geolocate.js";
import { mapToolContracts } from "./map.js";
import { streetViewToolContracts } from "./streetview.js";
import { terrainToolContracts } from "./terrain.js";

/**
 * The zoom a camera lands at on a point is declared once, in `@mountaya/elements/camera`. It is
 * replaced here by one neither package would write for itself, so the contract's description and
 * each handler that flies to a point are seen to read that declaration: a studio module that
 * stated a point zoom of its own would answer another number.
 */
const ELEMENTS_ZOOM = vi.hoisted(() => 11.25);

vi.mock("@mountaya/elements/camera", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements/camera")>()),
  POINT_ZOOM: ELEMENTS_ZOOM,
}));

/** A saved zone whose polygon has no ring, so it has no bounds to frame and its anchor decides. */
const zoneWithNoExtent = vi.hoisted(
  (): Zone => ({
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: "Saved closure",
    end_at: null,
    etag: '"d1"',
    geojson: { geometry: { coordinates: [], type: "Polygon" }, properties: {}, type: "Feature" },
    has_unpublished_changes: false,
    id: "zone-1",
    is_private: true,
    level: "warning",
    mode: "polygon",
    name: "Saved closure",
    organization_id: "org-1",
    published_at: null,
    revision: 2,
    source: null,
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  }),
);

// The zone tools bind the REST adapter at module load, so the one read they make is stubbed.
vi.mock("../../zones/handlers/restZones.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../zones/handlers/restZones.js")>()),
  fetchZone: async () => zoneWithNoExtent,
}));

/** contextOver wires a signed-in editor's tool context over `map`. */
const contextOver = (map: NonNullable<StudioToolContext["map"]>): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  return {
    api: {
      cache: fakeStudioCache(),
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

test("the fitBoundsOrFly description states the zoom elements publishes as its default", () => {
  expect(mapToolContracts["studio.map.fitBoundsOrFly"].description).toContain(
    `at zoom (default ${ELEMENTS_ZOOM}).`,
  );
});

test("the map contracts state no point zoom of their own", async () => {
  const contracts = await import("./map.js");

  expect(Object.keys(contracts)).not.toContain("POINT_ZOOM");
});

test("studio.map.fitBoundsOrFly lands a point with no zoom at the declared one", async () => {
  const map = createMapClientSpy(vi.fn);

  const result = await studioToolBus().dispatch(contextOver(map), "studio.map.fitBoundsOrFly", {
    point: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(map.setViewport).toHaveBeenCalledWith({ center: [6.88, 45.85], zoom: ELEMENTS_ZOOM });
});

test.each(["studio.zone.openForEdit", "studio.zone.openForView"] as const)(
  "%s lands a zone with no extent on its anchor at the declared zoom",
  async (tool) => {
    const map = createMapClientSpy(vi.fn);

    const result = await studioToolBus().dispatch(contextOver(map), tool, {
      point: [6.05, 45.05],
      zoneId: "zone-1",
    });

    expect(result.ok).toBe(true);
    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(map.setViewport).toHaveBeenCalledWith({ center: [6.05, 45.05], zoom: ELEMENTS_ZOOM });
  },
);

describe("a coordinate a caller names", () => {
  test.each([
    ["studio.map.fitBoundsOrFly", { point: [45.9, 106.8] }],
    ["studio.map.fitBoundsOrFly", { bounds: [5, -91, 10, 40] }],
    ["studio.map.fitBounds", { bounds: [5, 40, 10, 95] }],
    ["studio.contextmenu.open", { lngLat: [45.9, 106.8] }],
    ["studio.contextmenu.open", { lngLat: [6.86, -90.5] }],
  ] as const)("%s refuses a latitude outside the world: %j", async (tool, input) => {
    const map = createMapClientSpy(vi.fn);

    const result = await studioToolBus().dispatchUnsafe(contextOver(map), tool, input);

    expect(result).toMatchObject({ code: "invalid-input", ok: false });
    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(map.setViewport).not.toHaveBeenCalled();
    expect(map.project).not.toHaveBeenCalled();
  });

  test.each([
    ["studio.map.fitBoundsOrFly", { point: [Number.POSITIVE_INFINITY, 45] }],
    ["studio.map.fitBounds", { bounds: [5, 40, Number.NaN, 45] }],
    ["studio.contextmenu.open", { lngLat: [Number.NEGATIVE_INFINITY, 45] }],
  ] as const)("%s refuses a number that is not finite: %j", async (tool, input) => {
    const result = await studioToolBus().dispatchUnsafe(
      contextOver(createMapClientSpy(vi.fn)),
      tool,
      input,
    );

    expect(result).toMatchObject({ code: "invalid-input", ok: false });
  });

  test("a longitude past the antimeridian is taken, as a click on a world copy names one", async () => {
    const map = createMapClientSpy(vi.fn);

    const result = await studioToolBus().dispatch(contextOver(map), "studio.contextmenu.open", {
      lngLat: [366.86, 45.83],
    });

    expect(result.ok).toBe(true);
    expect(map.project).toHaveBeenCalledWith([366.86, 45.83]);
  });

  test("a box whose west is east of its east is taken: it crosses the antimeridian", async () => {
    const map = createMapClientSpy(vi.fn);

    const result = await studioToolBus().dispatch(contextOver(map), "studio.map.fitBounds", {
      bounds: [170, -10, -170, 10],
    });

    expect(result.ok).toBe(true);
    expect(map.fitBounds).toHaveBeenCalledWith(
      [170, -10, -170, 10],
      undefined,
      undefined,
      undefined,
    );
  });

  test("the poles themselves are inside the world", async () => {
    const map = createMapClientSpy(vi.fn);

    const result = await studioToolBus().dispatch(contextOver(map), "studio.map.fitBounds", {
      bounds: [-180, -90, 180, 90],
    });

    expect(result.ok).toBe(true);
  });
});

describe("studio.map.applyCamera's bearing", () => {
  test.each([
    [-90, 270],
    [-180, 180],
    [-0.5, 359.5],
    [0, 0],
    [120, 120],
    [360, 0],
  ])(
    "a bearing of %d, as studio.map.getView answers one, is applied as %d",
    async (bearing, applied) => {
      const map = createMapClientSpy(vi.fn);

      const result = await studioToolBus().dispatch(contextOver(map), "studio.map.applyCamera", {
        bearing,
        pitch: 30,
      });

      expect(result.ok).toBe(true);
      expect(map.applyCamera).toHaveBeenCalledWith({ bearing: applied, pitch: 30 });
    },
  );

  test.each([-180.5, 361])(
    "a bearing of %d is outside a turn either way and is refused",
    async (bearing) => {
      const map = createMapClientSpy(vi.fn);

      const result = await studioToolBus().dispatch(contextOver(map), "studio.map.applyCamera", {
        bearing,
      });

      expect(result).toMatchObject({ code: "invalid-input", ok: false });
      expect(map.applyCamera).not.toHaveBeenCalled();
    },
  );

  test("a view with no bearing is applied with none", async () => {
    const map = createMapClientSpy(vi.fn);

    await studioToolBus().dispatch(contextOver(map), "studio.map.applyCamera", { zoom: 12 });

    expect(map.applyCamera).toHaveBeenCalledWith({ zoom: 12 });
  });
});

describe("what a model reads of the map verbs", () => {
  test("no description of a map, terrain, context menu, geolocate or street view verb holds an em dash", () => {
    const contracts = {
      ...mapToolContracts,
      ...terrainToolContracts,
      ...contextMenuToolContracts,
      ...geolocateToolContracts,
      ...streetViewToolContracts,
    };

    for (const [name, contract] of Object.entries(contracts)) {
      expect(contract.description, name).not.toContain("\u2014");
    }
  });

  test("the verbs that take a fix say what a fix that failed answers", () => {
    // A model reads `ok` and the code: a refused permission is the reader's to grant, and a
    // device or a page that gives no position is nothing a second call changes.
    for (const description of [
      mapToolContracts["studio.map.locate"].description,
      geolocateToolContracts["studio.geolocate.confirm"].description,
    ]) {
      expect(description).toContain(
        "Returns `forbidden` when the permission to read the position is refused, and `unavailable` when the device gives no position or the page has no geolocation",
      );
    }
  });
});
