import { expect, test } from "vite-plus/test";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeViewer, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { selectWaypointDetails } from "../stores/waypointDetails.js";

/**
 * makeCtx assembles a tool context over a fresh UI store, granted the capability the CALLER is
 * testing. The dialog verbs read and write one store slot and nothing else, so neither a map nor
 * a persistence seam is wired.
 */
const makeCtx = (
  capabilities: StudioCapability[],
): { ctx: StudioToolContext; ui: UiStoreApi; viewer: FakeViewer } => {
  const viewer = fakeViewer();
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(capabilities),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      videoMap: null,
      viewer,
    },
    ui,
    viewer,
  };
};

test("the dialog verbs are gated on `embedding`, not on `editor`", async () => {
  // The gate is what decides whether a marker on a public embed answers a click at all. The dialog
  // is a READER first (services, opening hours, a booking link), and the form half is withheld by
  // the surface reading its own capability set rather than by refusing the open. On `editor` these
  // would be inert everywhere a visitor actually meets a waypoint.
  expect(studioToolContracts["studio.itinerary.waypoint.detailsOpen"].capability).toBe("embedding");
  expect(studioToolContracts["studio.itinerary.waypoint.detailsClose"].capability).toBe(
    "embedding",
  );

  // The declaration and the gate agree, which a constant on its own does not prove: a surface
  // holding no capability at all is refused rather than quietly opening nothing.
  const { ctx } = makeCtx([]);
  const refused = await studioToolBus().dispatch(ctx, "studio.itinerary.waypoint.detailsOpen", {
    waypointId: "wp-a",
  });

  expect(refused.ok).toBe(false);
});

test("detailsOpen seeds the slot with the place, and detailsClose clears it", async () => {
  const bus = studioToolBus();
  const { ctx, ui } = makeCtx(["authenticated", "editor", "embedding", "share"]);

  expect(selectWaypointDetails(ui.getState())).toBeNull();

  const opened = await bus.dispatch(ctx, "studio.itinerary.waypoint.detailsOpen", {
    waypointId: "wp-a",
  });

  expect(opened.ok).toBe(true);
  // The ID ALONE. The dialog resolves the waypoint out of the open itinerary on every render,
  // which is what lets a peer's rename land in a dialog somebody else already has open, and what
  // makes a waypoint deleted underneath it close rather than show a stale copy.
  expect(selectWaypointDetails(ui.getState())).toEqual({ waypointId: "wp-a" });

  const closed = await bus.dispatch(ctx, "studio.itinerary.waypoint.detailsClose", {});

  expect(closed.ok).toBe(true);
  expect(selectWaypointDetails(ui.getState())).toBeNull();
});

test("opening on a second place replaces the first rather than stacking", async () => {
  const bus = studioToolBus();
  const { ctx, ui } = makeCtx(["embedding"]);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.detailsOpen", { waypointId: "wp-a" });
  await bus.dispatch(ctx, "studio.itinerary.waypoint.detailsOpen", { waypointId: "wp-b" });

  expect(selectWaypointDetails(ui.getState())).toEqual({ waypointId: "wp-b" });
});

test("neither verb is offered to the co-pilot", () => {
  // They open a surface that then waits for a human to fill it in, and the run already has
  // `studio.itinerary.waypoint.setDetails` to write the same fields in one call: a run that opened
  // this instead would be asking the user to finish its own work. `manifest` is the AGENT's view of
  // the bus, so an `agentHidden` tool is absent from it while staying dispatchable by the UI that
  // owns it.
  const bus = studioToolBus();
  const visible = bus
    .manifest(new Set<StudioCapability>(["authenticated", "editor", "embedding", "share"]))
    .map((entry) => entry.name);

  expect(visible).not.toContain("studio.itinerary.waypoint.detailsOpen");
  expect(visible).not.toContain("studio.itinerary.waypoint.detailsClose");
  // The positive control: a sibling that is NOT hidden is in the same manifest, so the two
  // assertions above cannot pass because the reader found nothing at all.
  expect(visible).toContain("studio.itinerary.waypoint.setDetails");
});
