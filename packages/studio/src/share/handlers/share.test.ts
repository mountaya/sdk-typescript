import { beforeEach, expect, test, vi } from "vite-plus/test";

import { makeApiCtx } from "../../../test/itineraryTestHelpers.js";
import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import {
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * makeCtx assembles a tool context over a fresh identity + UI store. The share tools
 * read only the UI store's share slot (unlike embed, they run no entitlement gate),
 * so no map is wired here.
 */
const makeCtx = (): { ctx: StudioToolContext; viewer: FakeViewer; ui: UiStoreApi } => {
  const viewer = fakeViewer();
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(["authenticated"]),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      videoMap: null,
      viewer,
    },
    viewer,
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

test("studio.share.open and studio.share.close are registered as authenticated tools", () => {
  const bus = makeBus();
  const manifest = bus.manifest(new Set<StudioCapability>(["authenticated"]));

  // The open/close tools stay "authenticated" (they run inside the signed-in app); it
  // is the read-only VIEW verbs the share surface drives that carry the "share"
  // capability, asserted below.
  expect(manifest.find((entry) => entry.name === "studio.share.open")?.capability).toBe(
    "authenticated",
  );
  expect(manifest.find((entry) => entry.name === "studio.share.close")?.capability).toBe(
    "authenticated",
  );
});

test("studio.share.open states its personal refusal in the description an agent reads", () => {
  const bus = makeBus();
  const manifest = bus.manifest(new Set<StudioCapability>(["authenticated"]));

  // An agent reads each tool's description alone, so the refusal it would meet is stated there.
  expect(manifest.find((entry) => entry.name === "studio.share.open")?.description).toContain(
    "Refused for a personal itinerary",
  );
});

test("studio.share.open seeds the share slot for a viewer holding no entitlement", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  // A fresh identity holds no entitlement and no membership. Unlike embed, sharing needs
  // neither, so the open still seeds the slot.
  const result = await bus.dispatch(ctx, "studio.share.open", { id: "itin-1", kind: "itinerary" });

  expect(result.ok).toBe(true);
  expect(ui.getState().share).toEqual({ id: "itin-1", kind: "itinerary" });
});

test("studio.share.open opens even after membership is explicitly dropped", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();

  // No membership gate: an identity that is explicitly not an organization member
  // still opens, proving the tool runs no membership check.
  viewer.setEntitlements();
  const result = await bus.dispatch(ctx, "studio.share.open", { id: "itin-2", kind: "itinerary" });

  expect(result.ok).toBe(true);
  expect(ui.getState().share).toEqual({ id: "itin-2", kind: "itinerary" });
});

test("studio.share.open opens the sheet for a collection as for an itinerary", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  // A collection holds a link as an itinerary does, so the bus opens its sheet: a host or the
  // co-pilot reaches it by the same verb.
  const result = await bus.dispatch(ctx, "studio.share.open", { id: "col-1", kind: "collection" });

  expect(result).toEqual({
    ok: true,
    summary: "Opened the share-link modal for collection col-1.",
  });
  expect(ui.getState().share).toEqual({ id: "col-1", kind: "collection" });
});

test("studio.share.open refuses a collection the session knows to be personal", async () => {
  const bus = makeBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated"], cache);
  cache.seed({ id: "col-1", kind: "collection" }, { id: "col-1", organization_id: null });

  const result = await bus.dispatch(ctx, "studio.share.open", { id: "col-1", kind: "collection" });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(ctx.ui.getState().share).toBeNull();
});

test("studio.share.close clears the share slot", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  await bus.dispatch(ctx, "studio.share.open", { id: "itin-1", kind: "itinerary" });
  expect(ui.getState().share).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.share.close", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().share).toBeNull();
});

test("a share-surface ctx (embed + share) is denied an editor tool like rename", async () => {
  const bus = makeBus();
  // The share surface holds exactly the embed display grant plus "share", never
  // "editor", so a mutation tool is denied on the capability gate before any handler.
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["embedding", "share"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    videoMap: null,
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: "Renamed",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("capability-denied");
});

test("the read-only view verbs declare the embed capability, so EVERY read-only surface drives them", () => {
  const bus = makeBus();
  const manifest = bus.manifest(
    new Set<StudioCapability>(["authenticated", "editor", "embedding", "share"]),
  );
  const capabilityOf = (name: string) => manifest.find((entry) => entry.name === name)?.capability;

  // These four are graded "embedding", the one grant the PUBLIC EMBED holds. The embed's own
  // docked elevation profile renders a segment chooser: graded any higher, its every pick
  // would be refused on the capability gate (silently, because a refusal is a structured
  // result rather than a throw) while `studio.map.fitBoundsToSegment` ("embedding") flies the
  // camera to the segment anyway. The camera would move, the profile would not, and the
  // console would stay clean.
  //
  // None of the four writes anything: they move focus, hover and emphasis. "embedding" is
  // documented as the surface where a visitor drives the map and changes nothing, which is
  // exactly what they are.
  expect(capabilityOf("studio.itinerary.segment.select")).toBe("embedding");
  expect(capabilityOf("studio.itinerary.waypoint.select")).toBe("embedding");
  expect(capabilityOf("studio.itinerary.emphasis.set")).toBe("embedding");

  // hover.set is agentHidden (it echoes a pointer, which an agent does not have), so it is
  // absent from the LLM manifest by design and has to be read off the contract table. It is
  // graded "embedding" for the same reason as the four above: the embed's own map-click wiring
  // dispatches it on every feature crossed.
  expect(studioToolContracts["studio.itinerary.hover.set"].capability).toBe("embedding");
});

test("the embed grant ALONE drives the read-only view verbs", async () => {
  // What the four lines above hold, asserted end to end rather than on the manifest: a
  // surface holding "embedding" and nothing else dispatches a selection and it lands.
  const bus = makeBus();
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    videoMap: null,
    viewer: fakeViewer(),
  };

  const hover = await bus.dispatch(ctx, "studio.itinerary.hover.set", { hovered: null });
  expect(hover.ok).toBe(true);

  const waypoint = await bus.dispatch(ctx, "studio.itinerary.waypoint.select", {
    waypointId: "wp-1",
  });
  expect(waypoint.ok).toBe(true);
  expect(ctx.ui.getState().selection).toEqual({ id: "wp-1", kind: "waypoint" });

  // Last, because all three write the ONE selection slot: run concurrently, the waypoint
  // pick would land on top of the segment one and this would assert nothing.
  const segment = await bus.dispatch(ctx, "studio.itinerary.segment.select", {
    segmentId: "seg-1",
  });
  expect(segment.ok).toBe(true);
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-1", kind: "segment" });
});
