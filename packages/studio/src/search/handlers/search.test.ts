import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { DataSchema, Mountaya } from "@mountaya/client";
import { poiCategoryStyles } from "@mountaya/elements/layers";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import type { ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The search tool reaches `client.data.search` on the client the ctx carries, so the seam
// a test controls is that client. The spy captures the input so the test asserts the
// per-target boolean flip.
const dataSpies = {
  search: vi.fn(),
};

beforeEach(() => {
  dataSpies.search.mockReset();
});

/**
 * sampleSearchResult builds a minimal SearchResult the runTarget tool returns to
 * its caller; only the fields a downstream consumer reads are filled.
 */
const sampleSearchResult = (): DataSchema.SearchResult => ({
  errors: [],
  language: "EN",
  query: "Chamonix",
  targets: {
    collections: false,
    itineraries: false,
    places: true,
    pois: false,
    ways: false,
    zones: false,
  },
});

/** fakeDataClient is the client the search tools run through, carrying the spy above. */
const fakeDataClient = (): Mountaya => dataClientStub(dataSpies);

const makeCtx = (overrides: Partial<StudioToolContext> = {}): StudioToolContext => ({
  api: {
    cache: fakeStudioCache(),
    client: fakeDataClient(),
    persistence: restStudioPersistence(fakeDataClient()),
  },
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: createMapClientSpy(vi.fn),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
  ...overrides,
});

test("studio.search.run flips the requested target true and leaves every other target false", async () => {
  dataSpies.search.mockResolvedValueOnce(sampleSearchResult());
  const bus = studioToolBus();

  const result = await bus.dispatch(makeCtx(), "studio.search.run", {
    query: "Chamonix",
    target: "places",
  });

  expect(result.ok).toBe(true);
  const passed = dataSpies.search.mock.calls[0]?.[0] as DataSchema.SearchInput | undefined;
  expect(passed?.targets).toEqual({
    collections: false,
    itineraries: false,
    places: true,
    pois: false,
    ways: false,
    zones: false,
  });
});

test("studio.search.run names no surface of its own beside the input", async () => {
  // The session token the client carries is what the API records the search under.
  dataSpies.search.mockResolvedValueOnce(sampleSearchResult());

  await studioToolBus().dispatch(makeCtx(), "studio.search.run", {
    query: "Chamonix",
    target: "places",
  });

  expect(dataSpies.search.mock.calls[0]).toHaveLength(1);
});

test("studio.search.run answers a failed target as its own refusal, and the other targets answer", async () => {
  // Each call asks for one target, and the Data API answers a search whose every target failed
  // with an error, so the failed target's call is refused while its neighbours paint.
  dataSpies.search
    .mockRejectedValueOnce(
      Object.assign(new Error("search: every requested target failed"), {
        errors: [{ extensions: { code: "INTERNAL_ERROR" }, message: "Places are unavailable." }],
        status: 200,
      }),
    )
    .mockResolvedValueOnce(sampleSearchResult());
  const bus = studioToolBus();

  const [places, ways] = await Promise.all([
    bus.dispatch(makeCtx(), "studio.search.run", { query: "Chamonix", target: "places" }),
    bus.dispatch(makeCtx(), "studio.search.run", { query: "Chamonix", target: "ways" }),
  ]);

  expect(places).toMatchObject({ code: "internal", ok: false });
  expect(ways.ok).toBe(true);
});

test("studio.search.run forwards bbox, focus, language, and limit unchanged", async () => {
  dataSpies.search.mockResolvedValueOnce(sampleSearchResult());
  const bus = studioToolBus();

  await bus.dispatch(makeCtx(), "studio.search.run", {
    bbox: [6, 45, 7, 46],
    focus: [6.88, 45.85],
    language: "FR",
    limit: 10,
    query: "Chamonix",
    target: "ways",
  });

  const passed = dataSpies.search.mock.calls[0]?.[0] as DataSchema.SearchInput | undefined;
  expect(passed?.bbox).toEqual([6, 45, 7, 46]);
  expect(passed?.focus).toEqual([6.88, 45.85]);
  expect(passed?.language).toBe("FR");
  expect(passed?.limit).toBe(10);
  expect(passed?.query).toBe("Chamonix");
  expect(passed?.targets.ways).toBe(true);
});

test("studio.search.run rejects an empty query at the boundary", async () => {
  const bus = studioToolBus();

  const result = await bus.dispatch(makeCtx(), "studio.search.run", {
    query: "   ",
    target: "places",
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.search.run fails when the GraphQL seam is absent", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx({ api: undefined });

  const result = await bus.dispatch(ctx, "studio.search.run", {
    query: "Chamonix",
    target: "places",
  });

  expect(result).toMatchObject({ error: "no data-api seam", ok: false });
});

test("studio.search.highlight forwards a place payload to the map", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });

  const result = await bus.dispatch(ctx, "studio.search.highlight", {
    kind: "place",
    point: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(map.setSearchHighlight).toHaveBeenCalledWith({ kind: "place", point: [6.88, 45.85] });
});

test("studio.search.highlight forwards a POI payload with the category", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });

  const result = await bus.dispatch(ctx, "studio.search.highlight", {
    category: "HUT",
    kind: "poi",
    point: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(map.setSearchHighlight).toHaveBeenCalledWith({
    category: "HUT",
    kind: "poi",
    point: [6.88, 45.85],
  });
});

test("studio.search.highlight forwards a way payload with anchor, coordinates, and bounds", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });

  const payload = {
    anchor: [6.88, 45.85] as [number, number],
    bounds: [6, 45, 7, 46] as [number, number, number, number],
    coordinates: [
      [6, 45],
      [7, 46],
    ] as [number, number][],
    kind: "way" as const,
  };

  const result = await bus.dispatch(ctx, "studio.search.highlight", payload);

  expect(result.ok).toBe(true);
  expect(map.setSearchHighlight).toHaveBeenCalledWith(payload);
});

test("studio.search.highlight draws a way whose positions carry an altitude by their [lng, lat] pairs", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });

  const result = await bus.dispatch(ctx, "studio.search.highlight", {
    anchor: [6.5, 45.5],
    coordinates: [
      [6, 45, 1200],
      [7, 46, 1300],
    ],
    kind: "way",
  });

  expect(result.ok).toBe(true);
  expect(map.setSearchHighlight).toHaveBeenCalledWith({
    anchor: [6.5, 45.5],
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    kind: "way",
  });
});

test("studio.search.highlight fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx({ map: null });

  const result = await bus.dispatch(ctx, "studio.search.highlight", {
    kind: "place",
    point: [6.88, 45.85],
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.search.clearHighlight passes null to the map", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });

  const result = await bus.dispatch(ctx, "studio.search.clearHighlight", {});

  expect(result.ok).toBe(true);
  expect(map.setSearchHighlight).toHaveBeenCalledWith(null);
});

test("studio.search.clearHighlight fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx({ map: null });

  const result = await bus.dispatch(ctx, "studio.search.clearHighlight", {});

  expect(result).toMatchObject({ ok: false });
});

/**
 * landed is what a double answers for a chained verb nothing refused: `ok`, with the data the
 * real verb states where the orchestrator reads it. Of the opens the activation chains, each one
 * a newer open can overtake answers `opened`, and a double that left it out would answer what no
 * such verb ever does.
 */
const landed = (name: string): ToolResult =>
  name === "studio.itinerary.openForEdit" || name === "studio.zone.openForEdit"
    ? { data: { opened: true }, ok: true, summary: name }
    : { ok: true, summary: name };

/**
 * recordingBus is a stub ToolBusDispatch that records every dispatch the
 * selectResult orchestrator issues, returning a success outcome for each. It
 * lets the test assert the per-kind dispatch chain without registering the
 * downstream tools. Both dispatch members are method syntax so the stub stays
 * assignable to the typed-dispatch interface; the orchestrator only ever chains
 * by literal name (the typed path), so dispatchUnsafe records the same way.
 */
const recordingBus = (): {
  bus: ToolBusDispatch<StudioToolContext>;
  calls: Array<{ input: unknown; name: string }>;
} => {
  const calls: Array<{ input: unknown; name: string }> = [];
  const bus: ToolBusDispatch<StudioToolContext> = {
    async dispatch(_ctx: StudioToolContext, name: string, input: unknown): Promise<ToolResult> {
      calls.push({ input, name });

      return landed(name);
    },
    async dispatchUnsafe(
      _ctx: StudioToolContext,
      name: string,
      input: unknown,
    ): Promise<ToolResult> {
      calls.push({ input, name });

      return landed(name);
    },
  };

  return { bus, calls };
};

test("studio.search.selectResult on a place dispatches fitBoundsOrFly then highlight", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  const result = await realBus.dispatch(ctx, "studio.search.selectResult", {
    bounds: [6, 45, 7, 46],
    kind: "place",
    point: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(calls.map((c) => c.name)).toEqual([
    "studio.map.fitBoundsOrFly",
    "studio.search.highlight",
  ]);
  expect(calls[0]?.input).toEqual({ bounds: [6, 45, 7, 46], point: [6.88, 45.85] });
  expect(calls[1]?.input).toEqual({ kind: "place", point: [6.88, 45.85] });
});

test("studio.search.selectResult on a POI dispatches a point flight then a highlight with the category", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  await realBus.dispatch(ctx, "studio.search.selectResult", {
    category: "HUT",
    kind: "poi",
    point: [6.88, 45.85],
  });

  expect(calls.map((c) => c.name)).toEqual([
    "studio.map.fitBoundsOrFly",
    "studio.search.highlight",
  ]);
  expect(calls[1]?.input).toEqual({ category: "HUT", kind: "poi", point: [6.88, 45.85] });
});

test("studio.search.selectResult on a way dispatches fitBoundsOrFly then a way highlight", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  await realBus.dispatch(ctx, "studio.search.selectResult", {
    anchor: [6.88, 45.85],
    bounds: [6, 45, 7, 46],
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    kind: "way",
  });

  expect(calls.map((c) => c.name)).toEqual([
    "studio.map.fitBoundsOrFly",
    "studio.search.highlight",
  ]);
  expect(calls[1]?.input).toMatchObject({ kind: "way" });
});

test("studio.search.selectResult on a way whose trace carries an altitude highlights its [lng, lat] pairs", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  const result = await realBus.dispatch(ctx, "studio.search.selectResult", {
    anchor: [6, 45],
    coordinates: [
      [6, 45, 1200],
      [7, 46, 1300],
    ],
    kind: "way",
  });

  expect(result.ok).toBe(true);
  expect(calls[1]?.input).toEqual({
    anchor: [6, 45],
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    kind: "way",
  });
});

test("studio.search.selectResult on an itinerary clears the highlight then opens the editor", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  await realBus.dispatch(ctx, "studio.search.selectResult", {
    itineraryId: "itin-1",
    kind: "itinerary",
  });

  expect(calls.map((c) => c.name)).toEqual([
    "studio.search.clearHighlight",
    "studio.itinerary.openForEdit",
  ]);
  expect(calls[1]?.input).toEqual({ itineraryId: "itin-1" });
});

test("studio.search.selectResult on a collection clears the highlight then opens its edit dialog", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  await realBus.dispatch(ctx, "studio.search.selectResult", {
    collectionId: "col-1",
    description: "Alpine routes",
    isPrivate: true,
    kind: "collection",
    name: "Alpine Classics",
  });

  expect(calls.map((c) => c.name)).toEqual([
    "studio.search.clearHighlight",
    "studio.collection.editOpen",
  ]);
  // The edit-open tool takes the store's EditingCollection seed: id + the
  // metadata the modal fields are populated from.
  expect(calls[1]?.input).toEqual({
    description: "Alpine routes",
    id: "col-1",
    isPrivate: true,
    name: "Alpine Classics",
  });
});

test("studio.search.selectResult on a zone clears the highlight then opens the zone", async () => {
  const realBus = studioToolBus();
  const { bus, calls } = recordingBus();
  const ctx = makeCtx({ bus });

  await realBus.dispatch(ctx, "studio.search.selectResult", {
    bounds: [6, 45, 7, 46],
    kind: "zone",
    point: [6.88, 45.85],
    zoneId: "zone-1",
  });

  expect(calls.map((c) => c.name)).toEqual([
    "studio.search.clearHighlight",
    "studio.zone.openForEdit",
  ]);
  expect(calls[1]?.input).toEqual({
    bounds: [6, 45, 7, 46],
    point: [6.88, 45.85],
    zoneId: "zone-1",
  });
});

test("studio.search.selectResult fails when the bus is not available", async () => {
  const realBus = studioToolBus();
  const ctx = makeCtx({ bus: undefined });

  const result = await realBus.dispatch(ctx, "studio.search.selectResult", {
    kind: "place",
    point: [6.88, 45.85],
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.search.query.set writes the query into the UI store", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.search.query.set", { query: "Chamonix" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().searchQuery).toBe("Chamonix");
});

test("studio.search.query.set accepts an empty query as a clear", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.search.query.set", { query: "hut" });
  const cleared = await bus.dispatch(ctx, "studio.search.query.set", { query: "" });

  expect(cleared.ok).toBe(true);
  expect(ctx.ui.getState().searchQuery).toBe("");
});

test("studio.search.query.set rejects a non-string payload at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.search.query.set", { query: 42 });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().searchQuery).toBe("");
});

test("studio.search.query.set rejects an unauthenticated capability set", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx({ capabilities: new Set<StudioCapability>() });

  const result = await bus.dispatch(ctx, "studio.search.query.set", { query: "Chamonix" });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().searchQuery).toBe("");
});

test("studio.search.viewportScope.set flips the viewport-scope flag", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const off = await bus.dispatch(ctx, "studio.search.viewportScope.set", { scoped: false });
  expect(off.ok).toBe(true);
  expect(ctx.ui.getState().searchViewportScope).toBe(false);

  const on = await bus.dispatch(ctx, "studio.search.viewportScope.set", { scoped: true });
  expect(on.ok).toBe(true);
  expect(ctx.ui.getState().searchViewportScope).toBe(true);
});

test("studio.search.viewportScope.set rejects a non-boolean payload at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.search.viewportScope.set", { scoped: "yes" });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().searchViewportScope).toBe(true);
});

test("studio.search.viewportScope.set rejects an unauthenticated capability set", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx({ capabilities: new Set<StudioCapability>() });

  const result = await bus.dispatch(ctx, "studio.search.viewportScope.set", { scoped: false });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().searchViewportScope).toBe(true);
});

test("the search UI tools are withheld from the agent manifest but stay dispatchable", async () => {
  const bus = studioToolBus();

  // The co-pilot's search surface is the studio.data.* tools (geocode, search,
  // pois, reverseGeocode); the studio.search.* tools drive the human search tab
  // (its query box, viewport toggle, per-target fan-out, result activation, and
  // result overlay), so each is agentHidden and absent from the LLM manifest even
  // though the capability set grants it. That keeps a duplicate search surface out
  // of what the agent reasons over.
  const manifestNames = new Set(
    bus.manifest(new Set<StudioCapability>(["authenticated", "editor"])).map((entry) => entry.name),
  );
  for (const name of [
    "studio.search.clearHighlight",
    "studio.search.highlight",
    "studio.search.query.set",
    "studio.search.run",
    "studio.search.selectResult",
    "studio.search.viewportScope.set",
  ]) {
    expect(manifestNames.has(name), `${name} must be withheld from the agent manifest`).toBe(false);
  }

  // agentHidden shapes only the LLM's visible surface: a UI (or internal-chain)
  // dispatch still runs the handler as it always does. A pure store write and the
  // Data API fan-out both dispatch normally.
  dataSpies.search.mockResolvedValueOnce(sampleSearchResult());
  const ctx = makeCtx();
  const setQuery = await bus.dispatch(ctx, "studio.search.query.set", { query: "Chamonix" });
  const run = await bus.dispatch(ctx, "studio.search.run", { query: "Chamonix", target: "places" });

  expect(setQuery.ok).toBe(true);
  expect(ctx.ui.getState().searchQuery).toBe("Chamonix");
  expect(run.ok).toBe(true);
});

test("studio.search.highlight accepts every styled POI category", async () => {
  // The highlight's category vocabulary is derived from poiCategoryStyles rather
  // than hand-listed, because a hand list that DROPS a member still satisfies
  // z.ZodType<PoiCategory> (a subset is assignable), so the bound catches typos
  // and supersets but never an omission. This walks the styled set the map can
  // actually paint and proves each one survives the bus boundary; a category the
  // map styles but the highlight rejects is a result the user cannot select.
  const realBus = studioToolBus();
  const ctx = makeCtx();

  for (const category of Object.keys(poiCategoryStyles)) {
    const result = await realBus.dispatch(ctx, "studio.search.highlight", {
      category,
      kind: "poi",
      point: [6.88, 45.85],
    });

    expect(result, `category ${category} was rejected at the bus boundary`).toMatchObject({
      ok: true,
    });
  }
});

test("studio.search.run accepts every data-API search target flag", () => {
  // The target vocabulary is the FIELD SET of SearchTargetsInput, not the
  // SearchTarget enum: the query enables targets by boolean flag. Walking the
  // generated input's keys proves the tool speaks every target the SDL declares.
  const targets: (keyof DataSchema.SearchTargetsInput)[] = [
    "collections",
    "itineraries",
    "places",
    "pois",
    "ways",
    "zones",
  ];

  for (const target of targets) {
    expect(
      studioToolContracts["studio.search.run"].input.safeParse({ query: "Chamonix", target })
        .success,
      `target ${target} was rejected at the bus boundary`,
    ).toBe(true);
  }
});

/**
 * answeringBus is {@link recordingBus} with an answer per tool: a name listed in `answers` is
 * answered with it, and every other dispatch succeeds.
 */
const answeringBus = (
  answers: Record<string, ToolResult>,
): { bus: ToolBusDispatch<StudioToolContext>; calls: string[] } => {
  const calls: string[] = [];
  const answer = async (name: string): Promise<ToolResult> => {
    calls.push(name);

    return answers[name] ?? landed(name);
  };

  return {
    bus: {
      dispatch: (_ctx: StudioToolContext, name: string) => answer(name),
      dispatchUnsafe: (_ctx: StudioToolContext, name: string) => answer(name),
    },
    calls,
  };
};

test("studio.search.selectResult answers the refusal of the open it chained, so the row can say why nothing opened", async () => {
  // A bus's dispatch never rejects: a refusal is a result. An itinerary a collaborator deleted
  // since the search ran is one, and a row told `ok` would show it as opened.
  const realBus = studioToolBus();
  const gone = {
    code: "not-found",
    detail: "This itinerary no longer exists.",
    error: "open itinerary: 404",
    ok: false,
  } as const;
  const forbidden = { code: "forbidden", error: "open: 403", ok: false } as const;

  const opened = async (answers: Record<string, ToolResult>, input: unknown) =>
    realBus.dispatchUnsafe(
      makeCtx({ bus: answeringBus(answers).bus }),
      "studio.search.selectResult",
      input,
    );

  expect(
    await opened(
      { "studio.itinerary.openForEdit": gone },
      { itineraryId: "itin-1", kind: "itinerary" },
    ),
  ).toEqual(gone);
  expect(
    await opened(
      { "studio.collection.editOpen": forbidden },
      { collectionId: "col-1", description: null, isPrivate: true, kind: "collection", name: "A" },
    ),
  ).toEqual(forbidden);
  expect(
    await opened({ "studio.zone.openForEdit": forbidden }, { kind: "zone", zoneId: "zone-1" }),
  ).toEqual(forbidden);
});

test("studio.search.selectResult does not say an itinerary was opened for an open a newer one superseded", async () => {
  // `studio.itinerary.openForEdit` answers `ok` with `data.opened: false` for an open that a
  // newer open overtook while it loaded: nothing of that itinerary is on the screen.
  const realBus = studioToolBus();
  const superseded: ToolResult = {
    data: { opened: false },
    ok: true,
    summary: "Left the editor to a newer open: itinerary itin-1 was not opened.",
  };

  const result = await realBus.dispatch(
    makeCtx({ bus: answeringBus({ "studio.itinerary.openForEdit": superseded }).bus }),
    "studio.search.selectResult",
    { itineraryId: "itin-1", kind: "itinerary" },
  );

  expect(result).toEqual(superseded);
});

test("studio.search.selectResult does not say a zone was opened for an open a newer one superseded", async () => {
  // `studio.zone.openForEdit` answers the same way for an open a newer one overtook: `ok`, with
  // `data.opened: false`, and no zone bound to the surface.
  const realBus = studioToolBus();
  const superseded: ToolResult = {
    data: { opened: false },
    ok: true,
    summary: "Left the zone surface to a newer open: zone zone-1 was not opened.",
  };

  const result = await realBus.dispatch(
    makeCtx({ bus: answeringBus({ "studio.zone.openForEdit": superseded }).bus }),
    "studio.search.selectResult",
    { kind: "zone", zoneId: "zone-1" },
  );

  expect(result).toEqual(superseded);

  // The control: a zone open that landed is answered in the activation's own words, with no data.
  expect(
    await realBus.dispatch(makeCtx({ bus: answeringBus({}).bus }), "studio.search.selectResult", {
      kind: "zone",
      zoneId: "zone-1",
    }),
  ).toEqual({ ok: true, summary: "Opened a zone." });
});

test("studio.search.selectResult opens what the row names when there is no highlight to clear", async () => {
  // Clearing the highlight is housekeeping before the open. With no map mounted there is none
  // to clear, and that refusal is no reason to report the open as failed.
  const realBus = studioToolBus();
  const { bus, calls } = answeringBus({
    "studio.search.clearHighlight": { code: "no-map", error: "no map", ok: false },
  });

  const result = await realBus.dispatch(makeCtx({ bus }), "studio.search.selectResult", {
    itineraryId: "itin-1",
    kind: "itinerary",
  });

  expect(result).toEqual({ ok: true, summary: "Opened an itinerary for edit." });
  expect(calls).toEqual(["studio.search.clearHighlight", "studio.itinerary.openForEdit"]);
});

test("studio.search.selectResult answers the first refusal of a camera move and its highlight, and stops there", async () => {
  const realBus = studioToolBus();
  const noMap = { code: "no-map", error: "no map is currently mounted", ok: false } as const;
  const place = { kind: "place", point: [6.88, 45.85] } as const;

  const unmoved = answeringBus({ "studio.map.fitBoundsOrFly": noMap });
  expect(
    await realBus.dispatch(makeCtx({ bus: unmoved.bus }), "studio.search.selectResult", place),
  ).toEqual(noMap);
  expect(unmoved.calls).toEqual(["studio.map.fitBoundsOrFly"]);

  const unpainted = answeringBus({ "studio.search.highlight": noMap });
  expect(
    await realBus.dispatch(makeCtx({ bus: unpainted.bus }), "studio.search.selectResult", {
      category: "HUT",
      kind: "poi",
      point: [6.88, 45.85],
    }),
  ).toEqual(noMap);
  expect(
    await realBus.dispatch(makeCtx({ bus: unpainted.bus }), "studio.search.selectResult", {
      anchor: [6.88, 45.85],
      kind: "way",
    }),
  ).toEqual(noMap);
});
