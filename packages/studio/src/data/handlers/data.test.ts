import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { DataSchema } from "@mountaya/client";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { restStudioPersistence } from "../rules/persistence.js";

// The data tools reach `client.data.<operation>` on the client the ctx already carries, so
// the seam a test controls is that client rather than a module. A `vi.mock` intercepting a
// wrapper by name would keep passing once the wrapper is gone, and the tool underneath would
// then issue a real request.
const dataSpies = {
  geocode: vi.fn(async () => ({ count: 1, places: [{ name: "Chamonix" }] })),
  pois: vi.fn(async () => ({ count: 2, pois: [{ name: "Spring" }, { name: "Hut" }] })),
  reverseGeocode: vi.fn(async () => ({ places: [{ name: "Mont Blanc" }], point: [6.9, 45.9] })),
  search: vi.fn(async () => ({
    places: { count: 1, places: [] },
    pois: { count: 0, pois: [] },
    query: "chamonix",
  })),
};

const dataStub = dataClientStub(dataSpies);

/**
 * makeCtx wires a ctx whose api seam carries the client the data tools read the Data API
 * through. options.noApi drops the api seam entirely: the no-data-api path.
 */
const makeCtx = (
  capabilities: StudioCapability[],
  options: { noApi?: boolean } = {},
): StudioToolContext => ({
  api: options.noApi
    ? undefined
    : { cache: fakeStudioCache(), client: dataStub, persistence: restStudioPersistence(dataStub) },
  capabilities: new Set(capabilities),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

const run = (ctx: StudioToolContext, name: string, input: unknown) => {
  const bus = studioToolBus();

  return bus.dispatch(ctx, name, input);
};

/** Requires `true`, so a probe that stops holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** The POI categories a `studio.data.pois` call accepts, read off the published input type. */
type PoisCategory = StudioToolInputs["studio.data.pois"]["categories"][number];

/** The POI categories a `studio.data.search` call accepts. */
type SearchPoiCategory = NonNullable<
  StudioToolInputs["studio.data.search"]["poiCategories"]
>[number];

beforeEach(() => {
  dataSpies.pois.mockClear();
  dataSpies.search.mockClear();
  dataSpies.geocode.mockClear();
  dataSpies.reverseGeocode.mockClear();
});

test("studio.data.pois maps a buffered point to a GeoJSON Point spine and returns the data", async () => {
  const result = await run(makeCtx(["authenticated"]), "studio.data.pois", {
    area: { bufferMeters: 200, kind: "bufferedPoint", lngLat: [6.9, 45.9] },
    categories: ["WATER_SOURCE"],
    limit: 5,
  });

  expect(result).toMatchObject({ data: { count: 2 }, ok: true });
  expect(dataSpies.pois).toHaveBeenCalledWith({
    buffered: { bufferMeters: 200, geometry: { coordinates: [6.9, 45.9], type: "Point" } },
    categories: ["WATER_SOURCE"],
    language: undefined,
    limit: 5,
  });
});

test("studio.data.pois maps a buffered line to a LineString spine", async () => {
  await run(makeCtx(["authenticated"]), "studio.data.pois", {
    area: {
      bufferMeters: 150,
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      kind: "bufferedLine",
    },
    categories: ["HUT", "SHELTER"],
  });

  expect(dataSpies.pois).toHaveBeenCalledWith({
    buffered: {
      bufferMeters: 150,
      geometry: {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "LineString",
      },
    },
    categories: ["HUT", "SHELTER"],
    language: undefined,
    limit: undefined,
  });
});

test("studio.data.pois maps a bbox area and omits the buffered field", async () => {
  await run(makeCtx(["authenticated"]), "studio.data.pois", {
    area: { bbox: [6, 45, 7, 46], kind: "bbox" },
    categories: ["PEAK"],
  });

  expect(dataSpies.pois).toHaveBeenCalledWith({
    bbox: [6, 45, 7, 46],
    categories: ["PEAK"],
    language: undefined,
    limit: undefined,
  });
});

test("studio.data.pois rejects an over-cap category list at the boundary", async () => {
  const tooMany = Array.from({ length: 11 }, () => "PEAK");
  const result = await run(makeCtx(["authenticated"]), "studio.data.pois", {
    area: { bbox: [6, 45, 7, 46], kind: "bbox" },
    categories: tooMany,
  });

  expect(result.ok).toBe(false);
  expect(dataSpies.pois).not.toHaveBeenCalled();
});

test("studio.data.pois rejects an unknown POI category", async () => {
  const result = await run(makeCtx(["authenticated"]), "studio.data.pois", {
    area: { bbox: [6, 45, 7, 46], kind: "bbox" },
    categories: ["NOT_A_CATEGORY"],
  });

  expect(result.ok).toBe(false);
  expect(dataSpies.pois).not.toHaveBeenCalled();
});

test("the POI category list is the Data API's own, in both directions", () => {
  // A category the contract declares and the tools refuse is a query the model can form and
  // the bus answers with `invalid-input`: nothing about it fails until a reader asks for a
  // hospital. Each probe is a compile error when its direction stops holding, so a list that
  // drifts either way fails the type-check rather than a dispatch.
  held<[DataSchema.PoiCategory] extends [PoisCategory] ? true : false>(true);
  held<[PoisCategory] extends [DataSchema.PoiCategory] ? true : false>(true);
  held<[DataSchema.PoiCategory] extends [SearchPoiCategory] ? true : false>(true);
  held<[SearchPoiCategory] extends [DataSchema.PoiCategory] ? true : false>(true);
});

test("studio.data.pois and studio.data.search accept every category the Data API declares", async () => {
  // Somewhere to sleep, somewhere to park a van, somewhere to get help: places a route plans
  // around, and categories a list tied one way can lack without failing anything.
  const categories = ["ACCOMMODATION", "CARAVAN_SITE", "HOSPITAL"];

  const pois = await run(makeCtx(["authenticated"]), "studio.data.pois", {
    area: { bbox: [6, 45, 7, 46], kind: "bbox" },
    categories,
  });
  const search = await run(makeCtx(["authenticated"]), "studio.data.search", {
    poiCategories: categories,
    query: "refuge",
    targets: ["pois"],
  });

  expect(pois).toMatchObject({ ok: true });
  expect(dataSpies.pois).toHaveBeenCalledWith(expect.objectContaining({ categories }));
  expect(search).toMatchObject({ ok: true });
  expect(dataSpies.search).toHaveBeenCalledWith(expect.objectContaining({ pois: categories }));
});

test("studio.data.pois fails with no data-api seam", async () => {
  const result = await run(makeCtx(["authenticated"], { noApi: true }), "studio.data.pois", {
    area: { bbox: [6, 45, 7, 46], kind: "bbox" },
    categories: ["PEAK"],
  });

  expect(result.ok).toBe(false);
  expect(dataSpies.pois).not.toHaveBeenCalled();
});

test("studio.data.search maps the targets array to per-target booleans", async () => {
  const result = await run(makeCtx(["authenticated"]), "studio.data.search", {
    query: "chamonix",
    targets: ["places", "pois"],
  });

  expect(result).toMatchObject({ ok: true });
  expect(dataSpies.search).toHaveBeenCalledWith({
    bbox: undefined,
    categories: undefined,
    focus: undefined,
    language: undefined,
    limit: undefined,
    pois: undefined,
    query: "chamonix",
    targets: { places: true, pois: true },
  });
  // The co-pilot's question is no studio preview: no Embedded Studio mark rides it, nor any
  // options beside the input.
  expect(dataSpies.search.mock.calls[0]).toHaveLength(1);
});

test("studio.data.search requires at least one target", async () => {
  const result = await run(makeCtx(["authenticated"]), "studio.data.search", {
    query: "chamonix",
    targets: [],
  });

  expect(result.ok).toBe(false);
  expect(dataSpies.search).not.toHaveBeenCalled();
});

test("studio.data.search takes an empty query for the pois target alone, as the Data API does", async () => {
  // The contract lets the pois target list the POIs of the requested categories with no text,
  // and refuses an empty query for every other target. The tool holds both halves of that rule
  // rather than a stricter copy of one.
  const pois = await run(makeCtx(["authenticated"]), "studio.data.search", {
    poiCategories: ["WATER_SOURCE"],
    query: "  ",
    targets: ["pois"],
  });
  const both = await run(makeCtx(["authenticated"]), "studio.data.search", {
    query: "",
    targets: ["places", "pois"],
  });

  expect(pois).toMatchObject({ ok: true });
  expect(dataSpies.search).toHaveBeenCalledTimes(1);
  expect(dataSpies.search).toHaveBeenCalledWith(expect.objectContaining({ query: "" }));
  expect(both).toMatchObject({ code: "invalid-input", ok: false });
});

test("studio.data.search and studio.data.geocode refuse a query past the Data API's ceiling", async () => {
  const long = "a".repeat(201);

  const search = await run(makeCtx(["authenticated"]), "studio.data.search", {
    query: long,
    targets: ["pois"],
  });
  const geocode = await run(makeCtx(["authenticated"]), "studio.data.geocode", { query: long });
  const fits = await run(makeCtx(["authenticated"]), "studio.data.geocode", {
    query: ` ${"a".repeat(200)} `,
  });

  expect(search).toMatchObject({ code: "invalid-input", ok: false });
  expect(geocode).toMatchObject({ code: "invalid-input", ok: false });
  expect(fits).toMatchObject({ ok: true });
});

test("studio.data.search builds a place-category filter from the requested categories", async () => {
  await run(makeCtx(["authenticated"]), "studio.data.search", {
    placeCategories: ["NATURAL_FEATURE", "POPULATED_PLACE"],
    query: "mont blanc",
    targets: ["places"],
  });

  expect(dataSpies.search).toHaveBeenCalledWith(
    expect.objectContaining({
      categories: {
        address: false,
        administrativeArea: false,
        amenity: false,
        country: false,
        naturalFeature: true,
        other: false,
        populatedPlace: true,
        transitStation: false,
      },
    }),
  );
});

test("studio.data.geocode forwards the query and biases by focus", async () => {
  const result = await run(makeCtx(["authenticated"]), "studio.data.geocode", {
    focus: [6.86, 45.83],
    query: "Chamonix",
  });

  expect(result).toMatchObject({ data: { count: 1 }, ok: true });
  expect(dataSpies.geocode).toHaveBeenCalledWith({
    bbox: undefined,
    categories: undefined,
    focus: [6.86, 45.83],
    language: undefined,
    limit: undefined,
    query: "Chamonix",
  });
});

test("studio.data.reverseGeocode forwards the anchor point and radius", async () => {
  const result = await run(makeCtx(["authenticated"]), "studio.data.reverseGeocode", {
    point: [6.9, 45.9],
    radiusMeters: 500,
  });

  expect(result).toMatchObject({ ok: true });
  expect(dataSpies.reverseGeocode).toHaveBeenCalledWith({
    categories: undefined,
    language: undefined,
    limit: undefined,
    point: [6.9, 45.9],
    radiusMeters: 500,
  });
});

test("the data tools are authenticated-capability (an embed sees none)", async () => {
  const bus = studioToolBus();

  const embed = bus.manifest(new Set<StudioCapability>(["embedding"])).map((entry) => entry.name);
  expect(embed).not.toContain("studio.data.pois");

  const authed = bus
    .manifest(new Set<StudioCapability>(["authenticated"]))
    .map((entry) => entry.name);
  expect(authed).toEqual(
    expect.arrayContaining([
      "studio.data.pois",
      "studio.data.search",
      "studio.data.geocode",
      "studio.data.reverseGeocode",
    ]),
  );
});
