import type { Polygon } from "geojson";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { ZonePreview } from "../stores/zoneEdit.js";

/**
 * What a zone's save answers when the session is not the one it names, and what leaving the
 * reachability method does to the bands it painted.
 */

const zoneSpies = vi.hoisted(() => ({
  createZone: vi.fn(),
  updateZone: vi.fn(),
}));

vi.mock("./restZones.js", async () => {
  const actual = await vi.importActual<typeof import("./restZones.js")>("./restZones.js");

  return { ...actual, createZone: zoneSpies.createZone, updateZone: zoneSpies.updateZone };
});

beforeEach(() => {
  zoneSpies.createZone.mockReset();
  zoneSpies.updateZone.mockReset();
});

/** A closed ring a zone can be drawn from. */
const drawnPolygon: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/** An editor with a persistence seam, a map and a signed-in reader. */
const editor = (): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  return {
    api: {
      cache: fakeStudioCache(),
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "editor"]),
    map: createMapClientSpy(vi.fn),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

describe("studio.zone.editCommit and the session it names", () => {
  test("answers no-session when no zone edit is armed, and writes nothing", async () => {
    const ctx = editor();

    const result = await studioToolBus().dispatch(ctx, "studio.zone.editCommit", {
      intent: "edit",
      zoneId: "zone-1",
    });

    expect(result).toMatchObject({ code: "no-session", ok: false });
    expect(zoneSpies.updateZone).not.toHaveBeenCalled();
    expect(zoneSpies.createZone).not.toHaveBeenCalled();
  });

  test("answers no-session when the armed session is on another zone, and leaves that session as it is", async () => {
    const ctx = editor();
    ctx.ui.getState().beginZoneEdit({
      intent: "edit",
      level: "info",
      mode: "polygon",
      seedGeometry: drawnPolygon,
      zoneId: "zone-2",
    });
    const armed = ctx.ui.getState().zoneEditSession;

    const result = await studioToolBus().dispatch(ctx, "studio.zone.editCommit", {
      intent: "edit",
      name: "Col closure",
      zoneId: "zone-1",
    });

    expect(result).toMatchObject({ code: "no-session", ok: false });
    expect(zoneSpies.updateZone).not.toHaveBeenCalled();
    // The shape drawn on the other zone is not this save's to write, nor to end.
    expect(ctx.ui.getState().zoneEditSession).toBe(armed);
  });

  test("answers no-session for a create whose draft id is not the armed one", async () => {
    const ctx = editor();
    ctx.ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      seedGeometry: drawnPolygon,
      zoneId: "draft-2",
    });

    const result = await studioToolBus().dispatch(ctx, "studio.zone.editCommit", {
      intent: "create",
      name: "Col closure",
      zoneId: "draft-1",
    });

    expect(result).toMatchObject({ code: "no-session", ok: false });
    expect(zoneSpies.createZone).not.toHaveBeenCalled();
  });

  test("answers no-api ahead of the session it would read, with no persistence seam", async () => {
    const ctx: StudioToolContext = { ...editor(), api: undefined };

    const result = await studioToolBus().dispatch(ctx, "studio.zone.editCommit", {
      intent: "edit",
      zoneId: "zone-1",
    });

    expect(result).toMatchObject({ code: "no-api", ok: false });
  });
});

describe("studio.zone.setCreateMethod and the bands a reachability query painted", () => {
  const painted: ZonePreview = {
    activity: "hiking-and-trail",
    bands: [{ geometry: drawnPolygon, value: 1800 }],
    level: "info",
    origin: [6, 45],
    queryKey: "key-1",
  };

  test("clears the bands when the create leaves reachability for a drawn shape", async () => {
    const ctx = editor();
    ctx.ui.getState().setZoneCreateMethod("reachability");
    ctx.ui.getState().setZonePreview(painted);

    const result = await studioToolBus().dispatch(ctx, "studio.zone.setCreateMethod", {
      method: "draw",
    });

    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().zoneCreateMethod).toBe("draw");
    // Bands left painted would outlive the form that explains them.
    expect(ctx.ui.getState().zonePreview).toBeNull();
  });

  test("keeps the bands when the method asked is reachability again", async () => {
    const ctx = editor();
    ctx.ui.getState().setZoneCreateMethod("reachability");
    ctx.ui.getState().setZonePreview(painted);

    await studioToolBus().dispatch(ctx, "studio.zone.setCreateMethod", { method: "reachability" });

    expect(ctx.ui.getState().zoneCreateMethod).toBe("reachability");
    expect(ctx.ui.getState().zonePreview).toBe(painted);
  });

  test("moves the preview's serial when it clears, so an answer still out is told from the clear", async () => {
    const ctx = editor();
    ctx.ui.getState().setZoneCreateMethod("reachability");
    const before = ctx.ui.getState().zonePreviewSerial;

    await studioToolBus().dispatch(ctx, "studio.zone.setCreateMethod", { method: "draw" });

    expect(ctx.ui.getState().zonePreviewSerial).toBeGreaterThan(before);
  });
});
