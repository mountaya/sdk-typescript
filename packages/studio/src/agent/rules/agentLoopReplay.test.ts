import { beforeEach, expect, test, vi } from "vite-plus/test";

import {
  type ItinerarySegment,
  type ItineraryWithDetails,
  type Layers,
  Mountaya,
} from "@mountaya/client";
import type { AgentEvent, AgentInput, AgentTransport } from "@mountaya/client/events";
import { AgentEngine, createAgentScriptedTransport } from "@mountaya/elements/agent";

import { agentToolBus } from "../../../test/agentTestHelpers.js";
import { fakeMapClient } from "../../../test/itineraryTestHelpers.js";
import { registerStudioTools } from "../../bus/rules/studioRegistry.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { createStudioHandlers } from "../../handlers/index.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The worked sequence reads a vector overlay, which resolves its tile layers through
// `client.tiles.getTileLayers`. That operation is stubbed ON THE CLIENT so the loop drives
// the real bus end-to-end with no network, and so is the segment write, as a NEGATIVE: the
// agent's apply is a hand-off, so the spy proves nothing persisted behind the user's back.
//
// Both are spied on the client rather than mocked at an adapter's module, because the adapters
// ship inside `@mountaya/studio/handlers`: a mock naming a specifier that resolves
// into a linked package stops intercepting silently, and the tool underneath goes to the wire.
// Each test gets its own client and pair from the `beforeEach` below: the studio remembers the
// manifest a client read, so the one shared `fakeStudioClient()` would answer one case's overlay
// sample from another's read, and `restoreMocks` takes every spy off before the next test runs.
let client: Mountaya;

/** Spies the layer read, answering with the manifest the overlay sample resolves against. */
const spyOnLayers = () =>
  vi
    .spyOn(client.tiles, "getTileLayers")
    .mockImplementation(async () => ({ data: temperatureLayers() }));

/** Spies the segment write, which the hand-off assertions expect never to be called. */
const spyOnSegmentWrite = () =>
  vi.spyOn(client.studio.itineraries, "patchItinerarySegment").mockImplementation(async () => {
    throw new Error("the hand-off writes no segment");
  });

let fetchLayersSpy: ReturnType<typeof spyOnLayers>;
let updateSegmentSpy: ReturnType<typeof spyOnSegmentWrite>;

/**
 * temperatureLayers is the manifest the overlay sample resolves against: a single
 * weather category whose temperature overlay carries one vector source with one
 * queryable layer, so sampleAlongSegment scopes its query rather than rejecting
 * the slug as non-vector.
 */
const temperatureLayers = (): Layers =>
  ({
    itineraries: { sources: [] },
    overlays: [
      {
        children: [
          {
            capabilities: {
              client: { timestamp: true },
              server: { timestamp: false },
            },
            content_type: "application/x-protobuf",
            slug: "temperature-actual",
            sources: [
              {
                id: "temperature-actual-src",
                layers: [{ id: "temperature-actual-layer" }],
                tiles: [],
                type: "vector",
                zoom_max: 14,
                zoom_min: 0,
              },
            ],
          },
        ],
        slug: "weather",
      },
    ],
    terrains: [],
    zones: { sources: [] },
  }) as unknown as Layers;

/**
 * climbSegment is one directions segment carrying a two-point line, the route the
 * worked example samples along and then re-routes.
 */
const climbSegment = (): ItinerarySegment =>
  ({
    color: null,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6.86, 45.83],
            [6.9, 45.86],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    id: "seg-a",
    itinerary_id: "itin-1",
    mode: "directions",
    name: "Climb to the col",
    revision: 1,
  }) as unknown as ItinerarySegment;

/** colItinerary is the active itinerary the sample + edit tools read the segment from. */
const colItinerary = (): ItineraryWithDetails =>
  ({
    activity_id: "activity-1",
    id: "itin-1",
    is_private: true,
    name: "Col day",
    revision: 1,
    segments: [climbSegment()],
    waypoints: [],
  }) as unknown as ItineraryWithDetails;

/**
 * routableCatalog is the activity catalog the hand-off resolves the itinerary's
 * activity against. The agent reshapes directions-mode segments only, so a segment
 * whose activity cannot be proved routable is refused: an absent catalog reads as
 * "cannot prove" and would refuse this run's apply.
 */
const routableCatalog = [
  {
    children: [
      {
        capabilities: { analysis: true, directions: true, linestring: true },
        id: "activity-1",
        slug: "hiking-and-trail",
      },
    ],
    id: "category-1",
  },
];

/** The seeded cache the replay reads its activity catalog out of. */
const seededCache = (): StudioCache => {
  const cache = fakeStudioCache();
  cache.seed({ kind: "activities" }, routableCatalog);

  return cache;
};

/**
 * studioContext wires a context the worked example runs against: a real UI store
 * holding the active itinerary, a stub map client (the overlay sample frames +
 * reads through it), and the api seam the manifest fetch + the geometry persist
 * need. The bus re-validates every scripted tool input against the tool's own
 * schema, so the context only has to make each tool's seams present.
 */
const studioContext = (): StudioToolContext => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(colItinerary());
  // The run enables an overlay and reads the catalog, both an organization member's.
  const viewer = fakeViewer();
  viewer.setEntitlements("map-overlays");

  return {
    api: {
      cache: seededCache(),
      client,
      persistence: restStudioPersistence(client),
    },
    // The real signed-in studio surface grant: authenticated + editor + the
    // additive embed display peer (the enrichment toggle this run replays is
    // embed-capable), matching StudioProvider.
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui,
    viewer,
  };
};

/**
 * workedExample is the enable, inspect, route, apply turn the gateway streams
 * over one run. Each `tool-call` targets a CLIENT tool the session dispatches
 * through the bus; the `directions.compute` SERVER step is modeled as the gateway
 * narrating the routed result (a message-delta) and then emitting the client apply
 * call carrying the routed vias (the transport emitting the next client tool, as
 * a live run would after a server tool resolves).
 */
const workedExample = (): AgentEvent[] => [
  { text: "Enabling hillshade so the relief is visible. ", type: "message-delta" },
  {
    input: { enabled: true, overlay: "hillshade" },
    name: "studio.overlay.enrichment.set",
    target: "client",
    tool_call_id: "call_enrich",
    type: "tool-call",
  },
  { text: "Sampling temperature along the climb. ", type: "message-delta" },
  {
    input: { overlay: "temperature-actual", samples: 4, segmentId: "seg-a" },
    name: "studio.overlay.sampleAlongSegment",
    target: "client",
    tool_call_id: "call_sample",
    type: "tool-call",
  },
  // The directions.compute server tool runs on the gateway; it narrates the
  // routed result, then emits the client apply call with the new vias. The apply
  // is a hand-off, not a persist: the agent opens a live, draggable edit seeded
  // with its proposed vias and the USER saves it. Persisting directly
  // (segment.updateGeometry) is withheld from the model for exactly this reason.
  { text: "Routed a warmer variant; applying it. ", type: "message-delta" },
  {
    input: {
      segmentId: "seg-a",
      vias: [
        [6.86, 45.83],
        [6.88, 45.85],
        [6.9, 45.86],
      ],
    },
    name: "studio.itinerary.segment.editPropose",
    target: "client",
    tool_call_id: "call_apply",
    type: "tool-call",
  },
  { type: "awaiting-input" },
  { reason: "completed", type: "done" },
];

/**
 * recordingScripted wires the worked-example turn to a scripted transport and
 * records every input the session posts back, so a test can assert the loop posted
 * a result for each scripted tool call. The start message seeds the only turn; the
 * trailing `done` settles the run.
 */
const recordingScripted = () => {
  const inputs: AgentInput[] = [];
  const scripted = createAgentScriptedTransport(() => workedExample());

  return {
    inputs,
    transport: {
      sendInput: async (runId: string, input: AgentInput) => {
        inputs.push(input);
        await scripted.sendInput(runId, input);
      },
      startRun: scripted.startRun,
      subscribe: scripted.subscribe,
    },
  };
};

beforeEach(() => {
  client = new Mountaya({ baseUrls: { rest: "https://api.test" }, credential: { cookie: true } });
  fetchLayersSpy = spyOnLayers();
  updateSegmentSpy = spyOnSegmentWrite();
});

test("the agent loop drives a real enable→inspect→route→apply sequence through the bus", async () => {
  const bus = agentToolBus();
  registerStudioTools(bus, createStudioHandlers());
  const ctx = studioContext();
  const { inputs, transport } = recordingScripted();

  await new AgentEngine({
    bus,
    confirmServerTool: async () => true,
    ctx,
    observer: {},
    transport,
  }).start("make the climb warmer", "org-1");

  // Every scripted client tool was dispatched through the bus: its store/map/api
  // effect landed and a result was posted back keyed on the same tool_call_id.
  const toolResults = inputs.filter((input) => input.type === "tool-result");
  expect(toolResults.map((result) => result.tool_call_id)).toEqual([
    "call_enrich",
    "call_sample",
    "call_apply",
  ]);

  // The enrichment dispatch hit the real store action.
  expect(ctx.ui.getState().activeEnrichments).toContain("hillshade");

  // The overlay sample resolved the vector layers through the manifest, offline.
  expect(fetchLayersSpy).toHaveBeenCalledTimes(1);

  // The apply armed the hand-off rather than writing: the reshape is staged as a
  // live edit on the segment and waits for the user's Save. Nothing persisted.
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "seg-a", kind: "segment" });
  expect(updateSegmentSpy).not.toHaveBeenCalled();

  // Each posted result reports success, so the whole worked sequence ran the
  // happy path end-to-end through the bus.
  expect(toolResults.every((result) => result.ok)).toBe(true);
});

test("a bus rejection posts a failing result without derailing the rest of the run", async () => {
  // The same loop, but the apply call carries a single via, below the directions
  // floor, so the bus rejects it at the SCHEMA boundary (not the model gate: the
  // hand-off verb is one the agent is offered). The earlier client tools still
  // dispatch and post their results, proving one bad tool call does not abort the
  // run.
  const bus = agentToolBus();
  registerStudioTools(bus, createStudioHandlers());
  const ctx = studioContext();

  const inputs: AgentInput[] = [];
  const scripted = createAgentScriptedTransport(() => [
    {
      input: { enabled: true, overlay: "hillshade" },
      name: "studio.overlay.enrichment.set",
      target: "client",
      tool_call_id: "call_enrich",
      type: "tool-call",
    },
    {
      input: {
        segmentId: "seg-a",
        vias: [[6.86, 45.83]],
      },
      name: "studio.itinerary.segment.editPropose",
      target: "client",
      tool_call_id: "call_bad",
      type: "tool-call",
    },
    { type: "awaiting-input" },
    { reason: "completed", type: "done" },
  ]);

  await new AgentEngine({
    bus,
    confirmServerTool: async () => true,
    ctx,
    observer: {},
    transport: {
      sendInput: async (runId, input) => {
        inputs.push(input);
        await scripted.sendInput(runId, input);
      },
      startRun: scripted.startRun,
      subscribe: scripted.subscribe,
    },
  }).start("apply a broken route", "org-1");

  const toolResults = inputs.filter((input) => input.type === "tool-result");
  const byId = new Map(toolResults.map((result) => [result.tool_call_id, result]));

  expect(byId.get("call_enrich")?.ok).toBe(true);
  expect(byId.get("call_bad")?.ok).toBe(false);
  // The rejected geometry edit never reached the persist mutation.
  expect(updateSegmentSpy).not.toHaveBeenCalled();
});

test("a reconnect that replays the worked example runs each tool once", async () => {
  // The gateway hangs up after the turn, and none of the frames carried an id, so the
  // reconnect has no cursor to send and is answered with the whole history again. Every write
  // in it has already landed: running them a second time would stage the hand-off twice and
  // post a second result for calls the run already has answers to.
  const bus = agentToolBus();
  registerStudioTools(bus, createStudioHandlers());
  const ctx = studioContext();

  const inputs: AgentInput[] = [];
  const cursors: (string | undefined)[] = [];
  const turn = workedExample().filter((event) => event.type !== "done");
  const transport: AgentTransport = {
    sendInput: async (_runId, input) => {
      inputs.push(input);
    },
    startRun: async () => ({ runId: "run_replayed" }),
    subscribe: (_runId, handlers, options) => {
      cursors.push(options?.lastEventId);
      const replay: AgentEvent[] =
        cursors.length === 1 ? turn : [...turn, { reason: "completed", type: "done" }];

      void (async () => {
        for (const event of replay) {
          await handlers.onFrame({ event });
        }

        handlers.onClose(cursors.length === 1 ? "ended" : "terminal");
      })();

      return () => {};
    },
  };

  await new AgentEngine({
    bus,
    confirmServerTool: async () => true,
    ctx,
    observer: {},
    transport,
  }).start("make the climb warmer", "org-1");

  expect(cursors).toEqual([undefined, undefined]);
  const toolResults = inputs.filter((input) => input.type === "tool-result");
  expect(toolResults.map((result) => result.tool_call_id)).toEqual([
    "call_enrich",
    "call_sample",
    "call_apply",
  ]);
  expect(fetchLayersSpy).toHaveBeenCalledTimes(1);
  expect(updateSegmentSpy).not.toHaveBeenCalled();
});
