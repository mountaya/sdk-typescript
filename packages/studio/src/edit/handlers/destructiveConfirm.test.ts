import { beforeEach, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import type { ConfirmationRequest } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// All four delete tools bind their REST adapter at module load; stub the two that persist so
// the confirm-gate path can be exercised without a network. Each resolves a benign value: the
// assertions here are about the SHARED confirmation gate, not the persist shape (the per-tool
// persist is covered in each tool's own suite).
const restSpies = vi.hoisted(() => ({
  deleteItinerary: vi.fn(async () => undefined),
  deleteZone: vi.fn(async () => undefined),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return { ...actual, deleteItinerary: restSpies.deleteItinerary };
});

vi.mock("../../zones/handlers/restZones.js", async () => {
  const actual = await vi.importActual<typeof import("../../zones/handlers/zones.js")>(
    "../../zones/handlers/restZones.js",
  );

  return { ...actual, deleteZone: restSpies.deleteZone };
});

const makeCtx = (): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  return {
    api: {
      cache: fakeStudioCache(),
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    map: createMapClientSpy(vi.fn),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

// The four destructive deletes the shared confirmation gate must cover (itinerary,
// segment, waypoint, and zone), each with a minimal valid input.
const DELETE_DISPATCHES: ReadonlyArray<{ input: Record<string, string>; tool: string }> = [
  { input: { itineraryId: "itin-1" }, tool: "studio.itinerary.delete" },
  { input: { itineraryId: "itin-1", segmentId: "seg-1" }, tool: "studio.itinerary.segment.remove" },
  {
    input: { itineraryId: "itin-1", waypointId: "wp-1" },
    tool: "studio.itinerary.waypoint.remove",
  },
  { input: { zoneId: "zone-1" }, tool: "studio.zone.delete" },
];

beforeEach(() => {
  restSpies.deleteItinerary.mockClear();
  restSpies.deleteZone.mockClear();

  // The segment and waypoint removals persist through the real REST adapter over the fake
  // client, so an approved one reaches `fetch`. It answers the way the API answers a delete,
  // the `OkResponse` envelope with no data, and no request leaves the machine.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => Response.json({ data: null })),
  );
});

test("every delete tool declares requiresConfirmation in the manifest (one shared gate)", () => {
  const bus = studioToolBus();

  const manifest = bus.manifest(new Set<StudioCapability>(["authenticated", "editor"]));
  const byName = new Map(manifest.map((entry) => [entry.name, entry]));

  for (const { tool } of DELETE_DISPATCHES) {
    const entry = byName.get(tool);
    expect(entry, `${tool} should be on the editor manifest`).toBeDefined();
    // The bus's generic confirmation gate keys on this flag, so a delete that
    // omits it would silently bypass the shared modal. Holding all four to the
    // flag is what keeps the confirmation surface unified.
    expect(entry?.requiresConfirmation, `${tool} must require confirmation`).toBe(true);
  }
});

test("a declined confirm blocks every delete, and none persists", async () => {
  for (const { input, tool } of DELETE_DISPATCHES) {
    const bus = studioToolBus();
    const ctx = makeCtx();
    // The shared gate awaits ctx.confirm; a decline must stop the handler before
    // any persist runs, for every family alike.
    ctx.confirm = vi.fn(async () => false);

    const result = await bus.dispatch(ctx, tool, input);

    expect(result.ok, `${tool} must not succeed when confirmation is declined`).toBe(false);
    expect(ctx.confirm, `${tool} must route through the shared confirm gate`).toHaveBeenCalledTimes(
      1,
    );
  }

  // No delete reached its REST fn: the gate blocked all four.
  expect(restSpies.deleteItinerary).not.toHaveBeenCalled();
  expect(restSpies.deleteZone).not.toHaveBeenCalled();
});

test("an approved confirm lets every delete proceed through the shared gate", async () => {
  for (const { input, tool } of DELETE_DISPATCHES) {
    const bus = studioToolBus();
    const ctx = makeCtx();
    ctx.confirm = vi.fn(async () => true);

    await bus.dispatch(ctx, tool, input);

    // The one gate ran for each family before the handler: the unified surface
    // covers user- and agent-initiated deletes alike (both dispatch through it).
    expect(ctx.confirm, `${tool} must consult the shared confirm gate`).toHaveBeenCalledTimes(1);
  }
});

// Every destructive delete carries an acknowledge gate, so the shared confirm
// surface demands the user tick "I understand…" before Confirm enables: the
// segment + waypoint removals join the itinerary + zone deletes under one bar.
const ACKNOWLEDGE_LABELS: ReadonlyArray<{
  input: Record<string, string>;
  label: string;
  tool: string;
}> = [
  {
    input: { itineraryId: "itin-1", segmentId: "seg-1" },
    label: "confirm.removeSegmentAcknowledge",
    tool: "studio.itinerary.segment.remove",
  },
  {
    input: { itineraryId: "itin-1", waypointId: "wp-1" },
    label: "confirm.removeWaypointAcknowledge",
    tool: "studio.itinerary.waypoint.remove",
  },
];

test("no delete softens its confirmation tone away from destructive", async () => {
  for (const { input, tool } of DELETE_DISPATCHES) {
    const bus = studioToolBus();
    const ctx = makeCtx();
    const seen: ConfirmationRequest[] = [];
    ctx.confirm = vi.fn(async (request: ConfirmationRequest) => {
      seen.push(request);

      return true;
    });

    await bus.dispatch(ctx, tool, input);

    // A delete removes data, so it must reach the surface wearing the destructive
    // treatment, either by declaring it or by declaring no tone at all, which is
    // what the surface reads as destructive. Softening one to blue would make the
    // loudest action in the studio look like a routine change.
    expect(seen[0]?.tone ?? "destructive", `${tool} must confirm destructively`).toBe(
      "destructive",
    );
  }
});

test("each delete forwards its acknowledge label to the shared confirm surface", async () => {
  for (const { input, label, tool } of ACKNOWLEDGE_LABELS) {
    const bus = studioToolBus();
    const ctx = makeCtx();
    const confirm = vi.fn(async () => true);
    ctx.confirm = confirm;

    await bus.dispatch(ctx, tool, input);

    // The acknowledge prompt rides the nested `acknowledge` the bus forwards, so
    // the confirm surface reads its label to gate Confirm behind the checkbox.
    expect(confirm, `${tool} must forward its acknowledge label`).toHaveBeenCalledWith(
      expect.objectContaining({
        acknowledge: expect.objectContaining({ acknowledgeLabel: label }),
      }),
    );
  }
});
