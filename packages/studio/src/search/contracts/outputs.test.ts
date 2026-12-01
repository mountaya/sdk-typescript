import { describe, expect, it, vi } from "vite-plus/test";

import type { DataSchema } from "@mountaya/client";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import { searchResultSchema } from "../../data/contracts/data.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { openedOutputSchema } from "../../itinerary/contracts/itinerary.js";
import { type FakeStudioBus, fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { overlaySearchToolContracts } from "./overlay.js";
import { searchToolContracts } from "./search.js";

/**
 * What a search verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The verbs that answer data are dispatched as well, through the checking bus, which refuses an
 * answer that leaves its schema.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

const searchContracts = { ...overlaySearchToolContracts, ...searchToolContracts };

/** Every verb the search topic states a contract for. */
type SearchVerb = keyof typeof searchContracts;

/** The verbs of the topic that answer data: the run, and the activation on one of its paths. */
const SEARCH_DATA_VERBS = [
  "studio.search.run",
  "studio.search.selectResult",
] as const satisfies readonly SearchVerb[];

type SearchDataVerb = (typeof SEARCH_DATA_VERBS)[number];

/** A search result with one section, as the Data API answers a run of the places target. */
const placesResult = (): DataSchema.SearchResult => ({
  errors: [],
  language: "EN",
  places: { count: 1, places: [] },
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

/**
 * chainedOver builds a context whose bus answers one chained verb with `answer` and every other
 * with a bare success, so the activation is run over an open whose answer the test states.
 */
const chainedOver = (verb: string, answer: ToolResult): StudioToolContext => {
  const answered = async (name: string): Promise<ToolResult> =>
    name === verb ? answer : { ok: true, summary: name };
  const bus: ToolBusDispatch<StudioToolContext> = {
    dispatch: (_ctx: StudioToolContext, name: string) => answered(name),
    dispatchUnsafe: (_ctx: StudioToolContext, name: string) => answered(name),
  };

  return { ...makeCtx(["authenticated"]), bus };
};

describe("what a search run answers", () => {
  it("types the answer as the Data API's search result", () => {
    type Run = Awaited<ReturnType<typeof typedBus.dispatch<"studio.search.run">>>;

    expect(holds<Same<Run, ToolResult<DataSchema.SearchResult>>>(true)).toBe(true);
  });

  it("refuses a member the entity does not hold", () => {
    type RunData = StudioToolOutputs["studio.search.run"];

    expect(holds<"errors" extends keyof RunData ? true : false>(true)).toBe(true);
    expect(holds<"places" extends keyof RunData ? true : false>(true)).toBe(true);
    expect(holds<"results" extends keyof RunData ? true : false>(false)).toBe(false);
    expect(holds<"routes" extends keyof RunData ? true : false>(false)).toBe(false);
  });

  it("states the schema `studio.data.search` states, so a reader of either reads one type", () => {
    // The control: two absent schemas are identical too.
    expect(searchResultSchema).toBeDefined();
    expect(searchToolContracts["studio.search.run"].output).toBe(searchResultSchema);
  });

  it("lets a reader take a section after `ok` with no narrowing of its own", async () => {
    const client = dataClientStub({ search: vi.fn(async () => placesResult()) });
    const ctx: StudioToolContext = {
      ...makeCtx(["authenticated"]),
      api: { cache: fakeStudioCache(), client, persistence: restStudioPersistence(client) },
    };

    const run = await studioToolBus().dispatch(ctx, "studio.search.run", {
      query: "Chamonix",
      target: "places",
    });

    // The read compiles only where `data` is a required member typed by its verb.
    const count: number = run.ok ? (run.data.places?.count ?? 0) : Number.NaN;
    const failed: number = run.ok ? run.data.errors.length : Number.NaN;

    expect(count).toBe(1);
    expect(failed).toBe(0);
  });
});

describe("what an activated result answers", () => {
  it("types the data as the opened answer, there on one path alone", () => {
    type Selected = Awaited<ReturnType<typeof typedBus.dispatch<"studio.search.selectResult">>>;
    type Answer = Extract<Selected, { ok: true }>;

    expect(holds<Same<Selected, ToolResult<{ opened: boolean } | undefined>>>(true)).toBe(true);
    // Optional, so a reader tests it: most activations answer a summary and nothing beside it.
    expect(
      holds<Same<Answer, { data?: { opened: boolean } | undefined; ok: true; summary: string }>>(
        true,
      ),
    ).toBe(true);
    expect(
      holds<"itineraryId" extends keyof NonNullable<Answer["data"]> ? true : false>(false),
    ).toBe(false);
  });

  it("states the opened answer of the itinerary open, made optional", () => {
    const output = searchToolContracts["studio.search.selectResult"].output;

    expect(output.safeParse(undefined).success).toBe(true);
    expect(output.safeParse({ opened: false }).success).toBe(true);
    expect(output.safeParse({ opened: false, zoneId: "zone-1" }).success).toBe(false);
    expect(output.unwrap()).toBe(openedOutputSchema);
  });

  it("answers no data for a result it activated", async () => {
    const selected = await studioToolBus().dispatch(
      chainedOver("studio.itinerary.openForEdit", {
        data: { opened: true },
        ok: true,
        summary: "Opened itinerary itin-1.",
      }),
      "studio.search.selectResult",
      { itineraryId: "itin-1", kind: "itinerary" },
    );

    const opened: boolean | undefined = selected.ok ? selected.data?.opened : undefined;

    expect(selected).toEqual({ ok: true, summary: "Opened an itinerary for edit." });
    expect(opened).toBeUndefined();
  });

  it("answers the itinerary open's own data for an open a newer one overtook", async () => {
    const selected = await studioToolBus().dispatch(
      chainedOver("studio.itinerary.openForEdit", {
        data: { opened: false },
        ok: true,
        summary: "Left the editor to a newer open: itinerary itin-1 was not opened.",
      }),
      "studio.search.selectResult",
      { itineraryId: "itin-1", kind: "itinerary" },
    );

    // The one path with data, read with the one test an optional member asks for.
    const opened: boolean | undefined = selected.ok ? selected.data?.opened : undefined;

    expect(opened).toBe(false);
  });
});

describe("what every other search verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[Exclude<SearchVerb, SearchDataVerb>];
    type Highlight = Awaited<ReturnType<typeof typedBus.dispatch<"studio.search.highlight">>>;

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Highlight, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const data: readonly string[] = SEARCH_DATA_VERBS;
    const silent = Object.entries(searchContracts).filter(([name]) => !data.includes(name));

    // The control: a walk over no verb would pass.
    expect(silent.length).toBeGreaterThan(data.length);
    for (const [name, contract] of silent) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });

  it("answers a summary and nothing to read", async () => {
    const scoped = await studioToolBus().dispatch(
      makeCtx(["authenticated"]),
      "studio.search.viewportScope.set",
      { scoped: true },
    );

    // `scoped.data` is typed `undefined`: the assignment compiles only where the verb says so.
    const data: undefined = scoped.ok ? scoped.data : undefined;

    expect(scoped.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
