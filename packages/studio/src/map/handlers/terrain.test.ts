import { afterEach, expect, test, vi } from "vite-plus/test";

import { type ItineraryWithDetails, type Layers, Mountaya } from "@mountaya/client";
import type { OverlayFeature } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { fetchLayers } from "../../layers/handlers/restLayers.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// studio.terrain.set holds a slug against the manifest its context's client read, so the cases
// below drive the real `restLayers.js` over a stubbed `fetch`: a double of that module would
// answer whichever client asked, and the client is what the manifest is remembered by.
afterEach(() => {
  vi.unstubAllGlobals();
});

// studio.terrain.set is an "embedding"-capable display verb (the embed surface seeds
// its base terrain through it), so the ctx that drives it grants "embedding" alongside
// the authenticated grant the rest of this suite's tools use.
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

/**
 * makeMapCtx wires a ctx whose map answers sampleOverlayAt, so the DEM samplers
 * run their reader path. The sampler is given explicitly so a test can model
 * full coverage (a fixed reading), partial coverage (null past a longitude), or
 * the default off-coverage (the stub's null).
 */
const makeMapCtx = (
  sampleOverlayAt: (lngLat: [number, number]) => OverlayFeature | null,
): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: createMapClientSpy(vi.fn, { sampleOverlayAt }),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

// A fixed surface reading the fake DEM returns for a covered point: the
// elevation/slope/aspect triple sampleDem parses into OverlaySampleResult. The
// slope is above the lowest steepness threshold so sampleDem attaches a band.
const coveredSurface: OverlayFeature = { aspect: 200, elevation: 2600, slope: 32 };

test("studio.terrain.set switches the base layer to the given slug", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().terrain).toBe("satellite");
});

test("studio.terrain.set accepts an arbitrary terrain slug from the manifest", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });

  expect(ctx.ui.getState().terrain).toBe("winter");
});

test("studio.terrain.set rejects an empty slug", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "" });

  expect(result).toMatchObject({ ok: false });
  // The store keeps its default slug when the input fails validation.
  expect(ctx.ui.getState().terrain).toBe("topo");
});

test("studio.terrain.set sets the light/dark tint when a variant is supplied", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // The embed seeds the org's configured terrain AND its tint through this one
  // display verb, so the variant lands on the store alongside the slug.
  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "satellite",
    variant: "dark",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().terrain).toBe("satellite");
  expect(ctx.ui.getState().terrainVariant).toBe("dark");
});

test("studio.terrain.set leaves the current tint untouched when no variant is supplied", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // The in-app terrain switcher changes only the slug, so an omitted variant keeps
  // the store's current tint (the default light) rather than resetting it.
  await bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite" });

  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("studio.terrain.set rejects an unknown variant", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // The variant is a closed light/dark enum, so a stray value is rejected at the
  // boundary and neither the slug nor the tint changes.
  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "satellite",
    variant: "sepia",
  });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("studio.terrain.sampleArea fails without a mounted map", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 7, 46],
    cols: 3,
    rows: 3,
  });

  expect(result.ok).toBe(false);
});

test("studio.terrain.sampleArea builds a cols × rows grid spanning the bbox corners", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => coveredSurface);

  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 8, 47],
    cols: 3,
    rows: 2,
  });

  expect(result.ok).toBe(true);
  const data = result.ok ? result.data : undefined;
  expect(data?.cells).toHaveLength(6);
  expect(data?.clamped).toBe(false);

  // The grid corners land on the bbox corners: col 0 = west, row 0 = south.
  const southWest = data?.cells.find((cell) => cell.row === 0 && cell.col === 0);
  const northEast = data?.cells.find((cell) => cell.row === 1 && cell.col === 2);
  expect(southWest?.lngLat).toEqual([6, 45]);
  expect(northEast?.lngLat).toEqual([8, 47]);
});

test("studio.terrain.sampleArea reports the surface triple + steepness band per covered cell", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => coveredSurface);

  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 7, 46],
    cols: 2,
    rows: 2,
  });

  const data = result.ok ? result.data : undefined;
  const covered = data?.cells ?? [];
  expect(covered.every((cell) => cell.loaded)).toBe(true);
  // The reader attaches the steepness band derived from the 32° slope.
  const first = covered[0];
  expect(first?.loaded ? first.sample : undefined).toMatchObject({
    aspect: 200,
    elevation: 2600,
    slope: 32,
    steepness_class: "30-35",
  });
});

test("studio.terrain.sampleArea marks off-coverage cells loaded:false rather than failing", async () => {
  const bus = studioToolBus();
  // Terrain covers only the western half of the bbox (longitudes below 6.5).
  const ctx = makeMapCtx((lngLat) => (lngLat[0] < 6.5 ? coveredSurface : null));

  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 7, 46],
    cols: 3,
    rows: 2,
  });

  expect(result.ok).toBe(true);
  const data = result.ok ? result.data : undefined;
  const cells = data?.cells ?? [];
  // Per row the west cell (lng 6) is loaded, the mid (6.5) + east (7) are off
  // coverage: partial coverage is reported per cell, not a whole-read failure.
  expect(cells.filter((cell) => cell.loaded).map((cell) => cell.lngLat[0])).toEqual([6, 6]);
  expect(cells.filter((cell) => !cell.loaded)).toHaveLength(4);
});

test("studio.terrain.sampleArea covers every cell off-coverage when terrain is absent", async () => {
  const bus = studioToolBus();
  // The default stub returns null everywhere (terrain not loaded).
  const ctx = makeMapCtx(() => null);

  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 7, 46],
    cols: 2,
    rows: 2,
  });

  expect(result.ok).toBe(true);
  const data = result.ok ? result.data : undefined;
  expect(data?.cells.every((cell) => !cell.loaded)).toBe(true);
  expect(result.ok && result.summary).toContain("0 with terrain");
});

test("studio.terrain.sampleArea clamps an oversized grid to the cell cap and reports it", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => coveredSurface);

  // 64 × 64 = 4096 cells, far over the 256 cap.
  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 7, 46],
    cols: 64,
    rows: 64,
  });

  expect(result.ok).toBe(true);
  const data = result.ok ? result.data : undefined;
  expect(data?.clamped).toBe(true);
  // The clamp preserves the square aspect and stays within the cap.
  expect((data?.cols ?? 0) * (data?.rows ?? 0)).toBeLessThanOrEqual(256);
  expect(data?.cols).toBe(data?.rows);
  expect(result.ok && result.summary).toContain("clamped");
});

test("studio.terrain.sampleArea rejects an inverted bbox", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => coveredSurface);

  // east < west and north < south: a zero-or-negative-area box.
  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [7, 46, 6, 45],
    cols: 3,
    rows: 3,
  });

  expect(result.ok).toBe(false);
});

test("studio.terrain.sampleArea rejects an out-of-range bbox coordinate", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => coveredSurface);

  const result = await bus.dispatch(ctx, "studio.terrain.sampleArea", {
    bbox: [6, 45, 200, 46],
    cols: 3,
    rows: 3,
  });

  expect(result.ok).toBe(false);
});

/** jsonResponse builds a fetch Response shaped the way the API answers. */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

/**
 * serveManifest has every request from here on answered by a layers manifest that lists the
 * given terrain slugs and nothing else. It hands back the stub, to count the requests by.
 */
const serveManifest = (...slugs: string[]) => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: {
        itineraries: { id: "itineraries", sources: [] },
        overlays: [],
        terrains: slugs.map((slug) => ({ slug })),
        zones: { id: "zones", sources: [] },
      },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  return fetchSpy;
};

/**
 * freshClient builds a client of its own. A manifest is remembered by the client that read it,
 * so a client shared between cases would carry one case's manifest into the next.
 */
const freshClient = (): Mountaya =>
  new Mountaya({ baseUrls: { rest: "https://api.test" }, credential: { cookie: true } });

/** withApi hands `ctx` a data seam over `client`, whose manifest is the one a handler reads. */
const withApi = (ctx: StudioToolContext, client: Mountaya): StudioToolContext => ({
  ...ctx,
  api: { cache: fakeStudioCache(), client, persistence: restStudioPersistence(client) },
});

test("studio.terrain.set refuses a slug the manifest does not hold, and stores nothing", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "satelite",
    variant: "dark",
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(result.ok ? "" : result.error).toContain("topo, winter");
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("studio.terrain.set stores a slug the manifest holds, with its tint, and reads no manifest for it", async () => {
  const client = freshClient();
  const fetchSpy = serveManifest("topo", "winter");
  await fetchLayers(client);
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "winter",
    variant: "dark",
  });

  expect(result).toEqual({ ok: true, summary: "Terrain set to winter." });
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("dark");
  // The one request is the read above: a hit is answered from the manifest already held.
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("on a client that has read no manifest, a slug it does not hold is refused once it is read, and the store is as it was", async () => {
  const fetchSpy = serveManifest("topo", "winter");
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());

  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "satelite",
    variant: "dark",
  });

  // A mistyped slug is never reported as set while the map draws the first terrain.
  expect(result).toEqual({
    code: "not-found",
    error: 'set terrain: the layers manifest holds no terrain "satelite". It holds: topo, winter.',
    ok: false,
  });
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("on a client that has read no manifest, a slug the manifest lists stands, and the one read is the last", async () => {
  const fetchSpy = serveManifest("topo", "winter");
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());

  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "winter",
    variant: "dark",
  });

  expect(result).toEqual({ ok: true, summary: "Terrain set to winter." });
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("dark");
  // The manifest read to hold the first pick is the one every later pick is held against.
  await bus.dispatch(ctx, "studio.terrain.set", { terrain: "topo" });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("a first pick on a cold client is held against the manifest a binding loaded into the host's cache", async () => {
  const fetchSpy = serveManifest("topo", "winter");
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());
  // A binding read the manifest through the host's cache: the client itself has read none.
  // The members a terrain pick reads, and no more: the manifest is a fixture, held to `Layers` by
  // a cast where the cache takes the record the client answers.
  const manifest = {
    itineraries: { id: "itineraries", sources: [] },
    overlays: [],
    terrains: [{ slug: "topo" }, { slug: "winter" }],
    zones: { id: "zones", sources: [] },
  } as unknown as Layers;
  ctx.api?.cache.set({ kind: "layers" }, manifest);

  const listed = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });

  expect(listed).toEqual({ ok: true, summary: "Terrain set to winter." });
  expect(ctx.ui.getState().terrain).toBe("winter");
  // A hit is answered from the manifest the cache holds, and sends no request.
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("the manifest a handler reads takes its address in the host's cache", async () => {
  serveManifest("topo", "winter");
  const client = freshClient();
  const cache = fakeStudioCache();

  const layers = await fetchLayers(client, cache);

  expect(cache.get({ kind: "layers" })).toBe(layers);
});

test("a first pick whose manifest cannot be read stands as the preference it is", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ error: "forbidden" }, 403));
  vi.stubGlobal("fetch", fetchSpy);
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "satelite" });

  // Nothing says the slug is wrong, so nothing refuses it.
  expect(result).toEqual({ ok: true, summary: "Terrain set to satelite." });
  expect(ctx.ui.getState().terrain).toBe("satelite");
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("studio.terrain.set writes the store before its dispatch yields, as a cold start relies on", async () => {
  const reader = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(reader);
  const bus = studioToolBus();
  const held = withApi(makeCtx(), reader);
  const cold = withApi(makeCtx(), freshClient());

  // Neither dispatch is awaited: a slug the held manifest lists, and a slug on a client that
  // has read no manifest, are both in the store by the time the call returns.
  void bus.dispatch(held, "studio.terrain.set", { terrain: "winter" });
  void bus.dispatch(cold, "studio.terrain.set", { terrain: "winter" });

  expect(held.ui.getState().terrain).toBe("winter");
  expect(cold.ui.getState().terrain).toBe("winter");
});

test("a terrain the manifest gained since a handler last read it is stored", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  // The manifest gains a terrain. A binding that reads it through its own cache offers the new
  // terrain in its picker, and the pick is dispatched here.
  const fetchSpy = serveManifest("topo", "winter", "satellite");
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const result = await bus.dispatch(ctx, "studio.terrain.set", {
    terrain: "satellite",
    variant: "dark",
  });

  expect(result).toEqual({ ok: true, summary: "Terrain set to satellite." });
  expect(ctx.ui.getState().terrain).toBe("satellite");
  expect(ctx.ui.getState().terrainVariant).toBe("dark");
  // A miss costs one read, and the manifest it answers is the one held from here on.
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  await bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite" });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("a slug the manifest still lacks when read again is refused with the terrains it holds by then", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  const fetchSpy = serveManifest("topo", "winter", "satellite");
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "satelite" });

  expect(result).toEqual({
    code: "not-found",
    error:
      'set terrain: the layers manifest holds no terrain "satelite". It holds: topo, winter, satellite.',
    ok: false,
  });
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("a manifest that lists no terrain refuses a slug and says it lists none", async () => {
  const client = freshClient();
  serveManifest();
  await fetchLayers(client);
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "topo" });

  expect(result).toEqual({
    code: "not-found",
    error: 'set terrain: the layers manifest holds no terrain "topo". It lists no terrain.',
    ok: false,
  });
});

test("a manifest that cannot be read again refuses the slug against the one already held", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ error: "forbidden" }, 403));
  vi.stubGlobal("fetch", fetchSpy);
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite" });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(result.ok ? "" : result.error).toContain("It holds: topo, winter.");
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("a slug is held against the manifest its own context's client read, and no other client's", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  const bus = studioToolBus();

  await expect(
    bus.dispatch(withApi(makeCtx(), client), "studio.terrain.set", { terrain: "satelite" }),
  ).resolves.toMatchObject({ code: "not-found", ok: false });
  // Another client reads a manifest of its own, which lists the slug the first one's lacks.
  serveManifest("topo", "satelite");
  const other = withApi(makeCtx(), freshClient());
  await expect(
    bus.dispatch(other, "studio.terrain.set", { terrain: "satelite" }),
  ).resolves.toMatchObject({ ok: true });
  expect(other.ui.getState().terrain).toBe("satelite");
});

/**
 * holdManifestReads has every request from here on held open. It hands back the stub and the
 * way to answer each held request, in the order they were made, with a manifest of given slugs.
 */
const holdManifestReads = () => {
  const releases: ((response: Response) => void)[] = [];
  const held = vi.fn<typeof fetch>(
    () =>
      new Promise<Response>((resolve) => {
        releases.push(resolve);
      }),
  );
  vi.stubGlobal("fetch", held);

  return {
    answer: (index: number, ...slugs: string[]): void => {
      releases[index]?.(
        jsonResponse({
          data: {
            itineraries: { id: "itineraries", sources: [] },
            overlays: [],
            terrains: slugs.map((slug) => ({ slug })),
            zones: { id: "zones", sources: [] },
          },
        }),
      );
    },
    held,
  };
};

test("a pick made while an earlier pick's manifest is read again is the one the store keeps", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  // The reader picks a terrain the manifest gained (a miss, read again), then one the held
  // manifest lists (a hit, stored at once).
  const first = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite", variant: "dark" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
  const second = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });
  expect(second).toEqual({ ok: true, summary: "Terrain set to winter." });

  reads.answer(0, "topo", "winter", "satellite");

  // The earlier pick is answered, and says a later one stands: it stores no slug and no tint.
  const answered = await first;
  expect(answered.ok).toBe(true);
  expect(answered.ok ? answered.summary : "").toContain("a later switch");
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("of two picks whose manifest is read again, the later pick is the one stored whichever read answers first", async () => {
  const client = freshClient();
  serveManifest("topo");
  await fetchLayers(client);
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const first = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
  const second = bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(2));

  // The second read answers first, then the first.
  reads.answer(1, "topo", "winter", "satellite");
  await second;
  expect(ctx.ui.getState().terrain).toBe("winter");
  reads.answer(0, "topo", "winter", "satellite");
  await first;

  expect(ctx.ui.getState().terrain).toBe("winter");
});

test("an earlier pick the manifest still lacks is refused not-found, whatever was picked after it", async () => {
  const client = freshClient();
  serveManifest("topo", "winter");
  await fetchLayers(client);
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), client);

  const first = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satelite" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });
  reads.answer(0, "topo", "winter");

  expect(await first).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().terrain).toBe("winter");
});

test("a first pick the manifest lacks leaves a later pick in the store when it is refused", async () => {
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());

  // Both picks are in the store as they are dispatched: neither waits on its read to draw.
  const first = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satelite", variant: "dark" });
  expect(ctx.ui.getState().terrain).toBe("satelite");
  const second = bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });
  expect(ctx.ui.getState().terrain).toBe("winter");
  // The two picks wait on one read of the manifest.
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));

  reads.answer(0, "topo", "winter");

  expect(await first).toMatchObject({ code: "not-found", ok: false });
  expect(await second).toEqual({ ok: true, summary: "Terrain set to winter." });
  // The store is the later pick's, and the tint the refused pick wrote is gone with it.
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
  expect(reads.held).toHaveBeenCalledTimes(1);
});

test.each([
  ["two picks the manifest lacks", ["satelite", "sattelite"], "topo"],
  ["a pick it lists, then one it lacks", ["winter", "satelite"], "winter"],
] as const)(
  "of %s, written ahead of the manifest, the store is left on what stands",
  async (_case, slugs, standing) => {
    const reads = holdManifestReads();
    const bus = studioToolBus();
    const ctx = withApi(makeCtx(), freshClient());

    const answers = slugs.map((terrain) => bus.dispatch(ctx, "studio.terrain.set", { terrain }));
    await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
    reads.answer(0, "topo", "winter");
    await Promise.all(answers);

    // Never a slug a refused pick wrote: the last pick's refusal puts back what stood before it.
    expect(ctx.ui.getState().terrain).toBe(standing);
  },
);

/**
 * coldPickThenManifest dispatches one pick on a client that has read no manifest, then lets
 * another reader of the same client land the manifest while the pick's own read is still held.
 *
 * It is the window the cases below share: the pick was written ahead and waits on read 0, and
 * every later pick takes another path, since the client now remembers a manifest (read 1).
 */
const coldPickThenManifest = async (choice: StudioToolInputs["studio.terrain.set"]) => {
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const client = freshClient();
  const ctx = withApi(makeCtx(), client);

  const first = bus.dispatch(ctx, "studio.terrain.set", choice);
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
  // The snapshot, the introspection and the overlay samplers read the manifest too.
  const other = fetchLayers(client);
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(2));
  reads.answer(1, "topo", "winter");
  await other;

  return { bus, ctx, first, reads };
};

test("a refused pick written ahead is undone when a later pick, held against a manifest read meanwhile, is refused too", async () => {
  const { bus, ctx, first, reads } = await coldPickThenManifest({ terrain: "satelite" });

  // The second pick is held against the remembered manifest, which lacks it, and reads again.
  const second = bus.dispatch(ctx, "studio.terrain.set", { terrain: "sattelite" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(3));
  reads.answer(0, "topo", "winter");
  expect(await first).toMatchObject({ code: "not-found", ok: false });
  reads.answer(2, "topo", "winter");
  expect(await second).toMatchObject({ code: "not-found", ok: false });

  // Both were refused, so nothing is stored: the first takes back the slug it alone wrote,
  // whatever was dispatched after it.
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("a refused pick written ahead leaves no tint behind a listed pick stored meanwhile", async () => {
  const { bus, ctx, first, reads } = await coldPickThenManifest({
    terrain: "satelite",
    variant: "dark",
  });
  expect(ctx.ui.getState().terrainVariant).toBe("dark");

  // The second pick names a listed slug and no tint: stored at once off the remembered manifest.
  expect(await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" })).toEqual({
    ok: true,
    summary: "Terrain set to winter.",
  });
  reads.answer(0, "topo", "winter");
  expect(await first).toMatchObject({ code: "not-found", ok: false });

  // The later pick stands, in the tint that stood before the refused one.
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("a refused pick written ahead leaves the tint a later pick named", async () => {
  const { bus, ctx, first, reads } = await coldPickThenManifest({
    terrain: "satelite",
    variant: "dark",
  });

  await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter", variant: "dark" });
  reads.answer(0, "topo", "winter");
  expect(await first).toMatchObject({ code: "not-found", ok: false });

  // The tint is the later pick's own, whatever the refused one wrote before it.
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("dark");
});

test("a refused pick written ahead leaves no tint behind a pick stored once its manifest was read again", async () => {
  const { bus, ctx, first, reads } = await coldPickThenManifest({
    terrain: "satelite",
    variant: "dark",
  });

  // The manifest gained a terrain since the other reader's read: a miss, read again, stored.
  const second = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satellite" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(3));
  reads.answer(2, "topo", "winter", "satellite");
  expect(await second).toEqual({ ok: true, summary: "Terrain set to satellite." });
  reads.answer(0, "topo", "winter");
  expect(await first).toMatchObject({ code: "not-found", ok: false });

  expect(ctx.ui.getState().terrain).toBe("satellite");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("a refused pick written ahead takes back what it wrote and nothing a host stored since", async () => {
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());

  const first = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satelite", variant: "dark" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
  // A host writes the store itself while the read is held: no pick of the verb stored this.
  ctx.ui.getState().setTerrain("winter");
  reads.answer(0, "topo", "winter");
  expect(await first).toMatchObject({ code: "not-found", ok: false });

  // The slug is the host's and stays. The tint is still the refused pick's, and goes.
  expect(ctx.ui.getState().terrain).toBe("winter");
  expect(ctx.ui.getState().terrainVariant).toBe("light");
});

test("a refused pick written ahead is taken back to what a host stored before it", async () => {
  const reads = holdManifestReads();
  const bus = studioToolBus();
  const ctx = withApi(makeCtx(), freshClient());

  const first = bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });
  await vi.waitFor(() => expect(reads.held).toHaveBeenCalledTimes(1));
  // A host writes the store itself between the two picks: no pick of the verb stored this.
  ctx.ui.getState().setTerrain("topo");
  ctx.ui.getState().setTerrainVariant("dark");
  const second = bus.dispatch(ctx, "studio.terrain.set", { terrain: "satelite" });
  expect(ctx.ui.getState().terrain).toBe("satelite");
  reads.answer(0, "topo", "winter");

  expect(await first).toMatchObject({ ok: true });
  expect(await second).toMatchObject({ code: "not-found", ok: false });
  // The host's slug stood before the refused pick, and its tint was never the pick's to move.
  expect(ctx.ui.getState().terrain).toBe("topo");
  expect(ctx.ui.getState().terrainVariant).toBe("dark");
});

test("studio.terrain.set during an edit stores the terrain and says when the switch applies", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.terrain.set", { terrain: "winter" });

  expect(result).toEqual({
    ok: true,
    summary:
      "Terrain set to winter. An edit holds the base map, so the switch applies when the edit ends.",
  });
  expect(ctx.ui.getState().terrain).toBe("winter");
});

test("a reading that holds no number for a channel drops that channel and keeps the rest", async () => {
  const bus = studioToolBus();
  // A host's own map client may answer null, or a number that is none, for a channel.
  const ctx = makeMapCtx(() => ({ aspect: Number.NaN, elevation: 1200, slope: null }));

  const result = await bus.dispatch(ctx, "studio.terrain.sampleAt", { lngLat: [6.86, 45.83] });

  expect(result).toMatchObject({
    data: { loaded: true, sample: { elevation: 1200 } },
    ok: true,
  });
  expect(result.ok ? result.data : null).not.toHaveProperty("sample.slope");
  expect(result.ok ? result.data : null).not.toHaveProperty("sample.aspect");
});

test("a reading that holds no channel at all is a point with no terrain loaded", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => ({ aspect: null, elevation: null, slope: "steep" }));

  const result = await bus.dispatch(ctx, "studio.terrain.sampleAt", { lngLat: [6.86, 45.83] });

  expect(result).toMatchObject({ data: { loaded: false }, ok: true });
});

/**
 * itineraryOf builds an open itinerary whose one segment runs along `coordinates`, or has no
 * geometry.
 */
const itineraryOf = (coordinates: [number, number][] | null): ItineraryWithDetails =>
  ({
    id: "itin-1",
    segments: [
      { geojson: coordinates === null ? null : { coordinates, type: "LineString" }, id: "seg-a" },
    ],
    waypoints: [],
  }) as unknown as ItineraryWithDetails;

test("studio.terrain.sampleAlongSegment reads twelve points when the caller names no count", async () => {
  const bus = studioToolBus();
  const ctx = makeMapCtx(() => coveredSurface);
  ctx.ui.getState().setActiveItinerary(
    itineraryOf([
      [6, 45],
      [6.1, 45],
    ]),
  );

  const result = await bus.dispatch(ctx, "studio.terrain.sampleAlongSegment", {
    segmentId: "seg-a",
  });

  const data = result.ok ? result.data : null;
  expect(data?.samples).toHaveLength(12);
  // The endpoints are read, so the sample spans the whole segment.
  expect(data?.samples[0]?.fraction).toBe(0);
  expect(data?.samples.at(-1)?.fraction).toBe(1);
});

test("studio.terrain.sampleAlongSegment tells apart no open itinerary, an unknown segment and one with no line", async () => {
  const bus = studioToolBus();
  const closed = makeMapCtx(() => coveredSurface);
  const open = makeMapCtx(() => coveredSurface);
  // A segment before its first route lands carries no geometry.
  open.ui.getState().setActiveItinerary(itineraryOf(null));

  await expect(
    bus.dispatch(closed, "studio.terrain.sampleAlongSegment", { segmentId: "seg-a" }),
  ).resolves.toMatchObject({ code: "no-session", ok: false });
  await expect(
    bus.dispatch(open, "studio.terrain.sampleAlongSegment", { segmentId: "seg-z" }),
  ).resolves.toMatchObject({ code: "not-found", ok: false });
  await expect(
    bus.dispatch(open, "studio.terrain.sampleAlongSegment", { segmentId: "seg-a" }),
  ).resolves.toMatchObject({ code: "invalid-input", ok: false });
});

test("studio.terrain.sampleAlongSegment refuses a line of one point, as the overlay's sampler does", async () => {
  const bus = studioToolBus();
  const sampleOverlayAt = vi.fn(() => coveredSurface);
  const ctx = makeMapCtx(sampleOverlayAt);
  // One point is a place, and there is nothing to read along.
  ctx.ui.getState().setActiveItinerary(itineraryOf([[6, 45]]));

  const result = await bus.dispatch(ctx, "studio.terrain.sampleAlongSegment", {
    segmentId: "seg-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: "segment seg-a has no line geometry",
    ok: false,
  });
  expect(sampleOverlayAt).not.toHaveBeenCalled();
});

test("studio.terrain.sampleAlongSegment refuses a line that cannot be measured, and never answers ok with no reading", async () => {
  const bus = studioToolBus();
  const sampleOverlayAt = vi.fn(() => coveredSurface);
  const ctx = makeMapCtx(sampleOverlayAt);
  // Two coordinates, one of them no finite longitude: the walk answers no location at any
  // fraction, so there is nowhere to read.
  ctx.ui.getState().setActiveItinerary(
    itineraryOf([
      [Number.NaN, 45],
      [6.1, 45],
    ]),
  );

  const result = await bus.dispatch(ctx, "studio.terrain.sampleAlongSegment", {
    segmentId: "seg-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: "segment seg-a holds a line that cannot be measured",
    ok: false,
  });
  expect(sampleOverlayAt).not.toHaveBeenCalled();
});

test("no sentence the terrain samplers answer holds an em dash", async () => {
  const bus = studioToolBus();

  const unloaded = await bus.dispatch(
    makeMapCtx(() => null),
    "studio.terrain.sampleAt",
    { lngLat: [6.86, 45.83] },
  );
  const clamped = await bus.dispatch(
    makeMapCtx(() => coveredSurface),
    "studio.terrain.sampleArea",
    { bbox: [6, 45, 7, 46], cols: 64, rows: 64 },
  );

  expect(JSON.stringify(unloaded)).not.toContain("\u2014");
  expect(JSON.stringify(clamped)).not.toContain("\u2014");
  expect(clamped.ok ? clamped.summary : "").toContain("clamped");
});
