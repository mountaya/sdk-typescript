import { beforeEach, expect, test, vi } from "vite-plus/test";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * makeCtx assembles a tool context over a fresh UI store with the embed grant the directions
 * open/close tools require. They read and write only the UI store's directions slot (the PDF the
 * modal builds needs the api seam, but opening and closing the dialog does not), so no api seam or
 * map is wired here.
 */
const makeCtx = (): { ctx: StudioToolContext; ui: UiStoreApi } => {
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(["embedding"]),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      videoMap: null,
      viewer: fakeViewer(),
    },
    ui,
  };
};

/**
 * makeBus wires a fresh bus with the full studio tool set registered, the shared
 * construction every test dispatches through.
 */
const makeBus = () => {
  const bus = studioToolBus();

  return bus;
};

beforeEach(() => {
  vi.restoreAllMocks();
});

test("the directions open/close tools are registered as embed tools", () => {
  const bus = makeBus();
  const manifest = bus.manifest(new Set<StudioCapability>(["embedding"]));
  const capabilityOf = (name: string) => manifest.find((entry) => entry.name === name)?.capability;

  // The dialog opens wherever the shared itinerary actions menu renders, including
  // the public embedded studio, so both verbs carry the "embedding" capability like the
  // export dialog they mirror.
  expect(capabilityOf("studio.itinerary.directions.open")).toBe("embedding");
  expect(capabilityOf("studio.itinerary.directions.close")).toBe("embedding");
});

test("studio.itinerary.directions.open refuses a personal itinerary before the target is written", async () => {
  // Printed directions are paid output, which a personal itinerary produces none of.
  const bus = makeBus();
  const { ctx, ui } = makeCtx();
  ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
  const before = ui.getState();

  const result = await bus.dispatch(ctx, "studio.itinerary.directions.open", {
    itineraryId: "itin-1",
  });

  expect(result).toEqual({
    code: "forbidden",
    error: "this itinerary is personal: only an organization's itineraries can be printed",
    ok: false,
  });
  expect(ui.getState()).toBe(before);
  expect(ui.getState().directionsTarget).toBeNull();
});

test("studio.itinerary.directions.open opens for an organization's itinerary", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();
  ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.directions.open", {
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().directionsTarget).toEqual({ itineraryId: "itin-1", segmentId: null });
});

test("studio.itinerary.directions.open seeds the itinerary-level target when no segment is given", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  const result = await bus.dispatch(ctx, "studio.itinerary.directions.open", {
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(true);
  // An absent segment opens the dialog at the itinerary level (segmentId null = the
  // whole itinerary), matching the list-menu entry.
  expect(ui.getState().directionsTarget).toEqual({ itineraryId: "itin-1", segmentId: null });
});

test("studio.itinerary.directions.open scopes the target to a segment when one is passed", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  const result = await bus.dispatch(ctx, "studio.itinerary.directions.open", {
    itineraryId: "itin-1",
    segmentId: "seg-2",
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().directionsTarget).toEqual({ itineraryId: "itin-1", segmentId: "seg-2" });
});

test("studio.itinerary.directions.close clears the target", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  await bus.dispatch(ctx, "studio.itinerary.directions.open", { itineraryId: "itin-1" });
  expect(ui.getState().directionsTarget).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.itinerary.directions.close", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().directionsTarget).toBeNull();
});
