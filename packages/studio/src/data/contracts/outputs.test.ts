import { readFile } from "node:fs/promises";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it, vi } from "vite-plus/test";

import type {
  DataSchema,
  GeocodeResult,
  PoisResult,
  ReverseGeocodeResult,
  SearchResult,
} from "@mountaya/client";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { type FakeStudioBus, fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { restStudioPersistence } from "../rules/persistence.js";
import { dataToolContracts, searchResultSchema } from "./data.js";
import { itineraryDataToolContracts } from "./itinerary.js";

/**
 * What a data verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Each `studio.data` read answers the entity the Data API answered, typed by the client that
 * decoded it. Its `output` names that generated type and restates none of it, so the probes
 * below are held against `DataSchema` itself: a member the contract renames is a member these
 * verbs rename with it.
 *
 * A probe is a conditional type, because the claim is about what a reader compiles against,
 * where a suppression comment would pass for any error on its line. The reads are dispatched as
 * well, through the checking bus, which refuses an answer that leaves its schema.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every `itinerary` verb the data topic states a contract for: the profile verbs. */
type ProfileVerb = keyof typeof itineraryDataToolContracts;

/** A context whose client answers the Data API operations a test stands in for. */
const dataCtx = (client: ReturnType<typeof dataClientStub>): StudioToolContext => ({
  ...makeCtx(["authenticated"]),
  api: { cache: fakeStudioCache(), client, persistence: restStudioPersistence(client) },
});

describe("what the Data API reads answer", () => {
  it("types each answer as the entity the client decoded", () => {
    type Geocode = Awaited<ReturnType<typeof typedBus.dispatch<"studio.data.geocode">>>;
    type Pois = Awaited<ReturnType<typeof typedBus.dispatch<"studio.data.pois">>>;
    type Reverse = Awaited<ReturnType<typeof typedBus.dispatch<"studio.data.reverseGeocode">>>;
    type Search = Awaited<ReturnType<typeof typedBus.dispatch<"studio.data.search">>>;

    expect(holds<Same<Geocode, ToolResult<DataSchema.GeocodeResult>>>(true)).toBe(true);
    expect(holds<Same<Pois, ToolResult<DataSchema.PoisResult>>>(true)).toBe(true);
    expect(holds<Same<Reverse, ToolResult<DataSchema.ReverseGeocodeResult>>>(true)).toBe(true);
    expect(holds<Same<Search, ToolResult<DataSchema.SearchResult>>>(true)).toBe(true);
  });

  it("names each answer by the name the client publishes at its root", () => {
    // The root names of `@mountaya/client` are what a declaration file prints for an inferred
    // answer, so the verbs' outputs are those types and the studio declares none beside them.
    expect(holds<Same<StudioToolOutputs["studio.data.geocode"], GeocodeResult>>(true)).toBe(true);
    expect(holds<Same<StudioToolOutputs["studio.data.pois"], PoisResult>>(true)).toBe(true);
    expect(
      holds<Same<StudioToolOutputs["studio.data.reverseGeocode"], ReverseGeocodeResult>>(true),
    ).toBe(true);
    expect(holds<Same<StudioToolOutputs["studio.data.search"], SearchResult>>(true)).toBe(true);
  });

  it("declares no second name for an answer, in the Data API vocabulary or on the root", async () => {
    const src = join(import.meta.dirname, "..", "..");
    const parsed = async (...path: string[]): Promise<ts.SourceFile> =>
      ts.createSourceFile(
        "module.ts",
        await readFile(join(src, ...path), "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );

    // An interface over a generated answer is a second name for it: one the studio's root would
    // publish beside the client's, for a consumer to pick between.
    const vocabulary = await parsed("data", "rules", "dataTypes.ts");
    expect(
      vocabulary.statements.filter(ts.isInterfaceDeclaration).map((entry) => entry.name.text),
    ).toEqual([]);

    const root = await parsed("index.ts");
    const published = root.statements.flatMap((statement) =>
      ts.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map((element) => element.name.text)
        : [],
    );
    expect(published.length).toBeGreaterThan(100);
    expect(
      published.filter((name) =>
        [
          "GeocodeResult",
          "PoisResult",
          "PoisResult",
          "ReverseGeocodeResult",
          "SearchResult",
        ].includes(name),
      ),
    ).toEqual([]);
  });

  it("refuses a member the entity does not hold", () => {
    type GeocodeData = StudioToolOutputs["studio.data.geocode"];
    type PoisData = StudioToolOutputs["studio.data.pois"];

    expect(holds<"places" extends keyof GeocodeData ? true : false>(true)).toBe(true);
    expect(holds<"results" extends keyof GeocodeData ? true : false>(false)).toBe(false);
    expect(holds<"pois" extends keyof PoisData ? true : false>(true)).toBe(true);
    expect(holds<"places" extends keyof PoisData ? true : false>(false)).toBe(false);
  });

  it("states one schema for a search result, whichever verb answers it", () => {
    // The control: two absent schemas are identical too.
    expect(searchResultSchema).toBeDefined();
    expect(dataToolContracts["studio.data.search"].output).toBe(searchResultSchema);
  });

  it("holds an answer to being an object, and to nothing the contract already states", () => {
    for (const [name, contract] of Object.entries(dataToolContracts)) {
      // The entity is the client's to check. What the bus can tell is an answer from none.
      expect(contract.output.safeParse({}).success, name).toBe(true);
      expect(contract.output.safeParse(undefined).success, name).toBe(false);
      expect(contract.output.safeParse(null).success, name).toBe(false);
      expect(contract.output.safeParse("a result").success, name).toBe(false);
    }
  });

  it("lets a reader take a member after `ok` with no narrowing of its own", async () => {
    const client = dataClientStub({
      geocode: vi.fn(async () => ({ count: 1, places: [{ name: "Chamonix" }] })),
      pois: vi.fn(async () => ({ count: 2, pois: [{ name: "Spring" }, { name: "Hut" }] })),
    });
    const bus = studioToolBus();

    const geocoded = await bus.dispatch(dataCtx(client), "studio.data.geocode", {
      query: "Chamonix",
    });
    const listed = await bus.dispatch(dataCtx(client), "studio.data.pois", {
      area: { bbox: [6.8, 45.8, 7, 46], kind: "bbox" },
      categories: ["WATER_SOURCE"],
    });

    // Each read compiles only where `data` is a required member typed by its verb.
    const places: number = geocoded.ok ? geocoded.data.count : Number.NaN;
    const names: (string | null | undefined)[] = listed.ok
      ? listed.data.pois.map((poi) => poi.name)
      : [];

    expect(places).toBe(1);
    expect(names).toEqual(["Spring", "Hut"]);
  });
});

describe("what the profile verbs answer", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[ProfileVerb];
    type Pace = Awaited<ReturnType<typeof typedBus.dispatch<"studio.itinerary.profile.pace.set">>>;

    // One probe over the union: a profile verb that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Pace, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const contracts = Object.entries(itineraryDataToolContracts);

    // The control: a walk over no verb would pass.
    expect(contracts.length).toBeGreaterThan(1);
    for (const [name, contract] of contracts) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });

  it("answers a summary and nothing to read", async () => {
    const cleared = await studioToolBus().dispatch(
      makeCtx(["embedding"]),
      "studio.itinerary.profile.pace.set",
      { speedKmh: null },
    );

    // `cleared.data` is typed `undefined`: the assignment compiles only where the verb says so.
    const data: undefined = cleared.ok ? cleared.data : undefined;

    expect(cleared.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
