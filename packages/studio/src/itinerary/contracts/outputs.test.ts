import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { Tool, ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import { createdItineraryOutputSchema } from "../../edit/contracts/itinerary.js";
import { emptyStudioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { itineraryToolContracts, openedOutputSchema } from "./itinerary.js";

/**
 * What the itinerary's verbs ANSWER, read as a caller reads it.
 *
 * Each contract of `./itinerary.ts` states an `output`, and the type of the verb's `data` is
 * inferred from it. The probes below ask the studio's own dispatch what it answers for a name,
 * so they hold the whole path a reader depends on: the schema, the outputs map and the result.
 * A probe names the type it asks about, so a schema that drops or renames a member fails here by
 * the verb's name, where a suppression comment would go on passing.
 *
 * The handlers are held to the same schemas where they run: every suite beside them dispatches
 * through the testing bus, which rejects an answer outside its tool's `output`.
 */

/**
 * The studio's bus as a handler holds it, declared and never built: a probe reads what a dispatch
 * answers for one name off the method's own type.
 */
declare const bus: ToolBusDispatch<StudioToolContext, StudioToolInputs, StudioToolOutputs>;

/** Landed is the `ok` arm of an answer, which is where a reader takes its data. */
type Landed<TAnswer> = Extract<TAnswer, { ok: true }>;

type Opened = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.openForEdit">>>;
type Previewed = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.import.submitPreview">>>;
type Resliced = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.import.setGranularity">>>;
type Confirmed = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.import.confirm">>>;
type Committed = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.suggest.commit">>>;
type Rerouted = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.import.setActivity">>>;
type Duplicated = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.duplicate">>>;
type Generated = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.suggest.generate">>>;
type Activated = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.activate">>>;
type Deleted = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.delete">>>;
type Selected = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.segment.select">>>;
type Renamed = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.rename">>>;
type Removed = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.segment.remove">>>;
type Published = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.publish">>>;
type Staged = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.suggest.startFrom">>>;
type Kept = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.suggest.toggleKeep">>>;
type ImportOpened = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.import.open">>>;
type SuggestOpened = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.suggestOpen">>>;
type WaypointSelected = Awaited<
  ReturnType<typeof bus.dispatch<"studio.itinerary.waypoint.select">>
>;

describe("what an itinerary verb answers", () => {
  it("answers whether an open landed, as a member read with no narrowing", () => {
    // The member is taken straight off `data` after `ok`: no `in`, no `typeof`.
    expect(holds<Same<Landed<Opened>["data"]["opened"], boolean>>(true)).toBe(true);
    expect(holds<Same<Opened, ToolResult<{ opened: boolean }>>>(true)).toBe(true);
  });

  it("answers the counts of an import preview", () => {
    expect(holds<Same<Landed<Previewed>["data"]["segmentCount"], number>>(true)).toBe(true);
    expect(holds<Same<Landed<Previewed>["data"]["fallbackCount"], number>>(true)).toBe(true);
  });

  it("answers the preview's counts from a change of granularity or activity only when it previews again", () => {
    interface Counts {
      fallbackCount: number;
      segmentCount: number;
    }

    // With no source submitted the verb records the choice and answers no data, so the member is
    // one a reader tests before it takes a count.
    expect(holds<Same<Landed<Resliced>["data"], Counts | undefined>>(true)).toBe(true);
    expect(holds<Same<Landed<Rerouted>["data"], Counts | undefined>>(true)).toBe(true);
  });

  it("answers the id of the copy a duplicate made", () => {
    expect(holds<Same<Landed<Duplicated>["data"]["itineraryId"], string>>(true)).toBe(true);
  });

  it("answers the figures of each generated candidate, the count and the next step", () => {
    interface CandidateFacts {
      ascentMeters: number;
      color: string;
      distanceMeters: number;
      durationSeconds: number;
      seed: number;
    }

    expect(holds<Same<Landed<Generated>["data"]["candidates"], CandidateFacts[]>>(true)).toBe(true);
    expect(holds<Same<Landed<Generated>["data"]["count"], number>>(true)).toBe(true);
    expect(holds<Same<Landed<Generated>["data"]["next"], string>>(true)).toBe(true);
  });

  it("answers the itinerary a confirm or a commit made and the collections that did not attach", () => {
    interface Created {
      failedCollectionIds: string[];
      itineraryId: string;
    }

    expect(holds<Same<Landed<Confirmed>["data"], Created>>(true)).toBe(true);
    expect(holds<Same<Landed<Committed>["data"], Created>>(true)).toBe(true);
  });

  it("refuses a member its schema does not hold", () => {
    expect(holds<"itineraryId" extends keyof Landed<Opened>["data"] ? true : false>(false)).toBe(
      false,
    );
    expect(holds<"activated" extends keyof Landed<Confirmed>["data"] ? true : false>(false)).toBe(
      false,
    );
  });

  it("answers no data for a verb that writes and reports", () => {
    expect(holds<Same<Deleted, ToolResult<undefined>>>(true)).toBe(true);
    // A write through the mutation sink and a publish answer a summary too.
    expect(holds<Same<Renamed, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Removed, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Published, ToolResult<undefined>>>(true)).toBe(true);
    // There is nothing to take: the one value `data` can hold is `undefined`.
    expect(holds<Same<Landed<Deleted>["data"], undefined>>(true)).toBe(true);
  });

  it("answers which of its outcomes a verb landed on, as a member read with no narrowing", () => {
    // Each of these answers `ok` for more than one outcome, and its summary is narration no
    // caller may parse. The member is taken straight off `data` after `ok`.
    expect(holds<Same<Landed<Activated>["data"]["activated"], boolean>>(true)).toBe(true);
    expect(holds<Same<Activated, ToolResult<{ activated: boolean }>>>(true)).toBe(true);
    expect(holds<Same<Selected, ToolResult<{ held: boolean }>>>(true)).toBe(true);
    expect(holds<Same<WaypointSelected, Selected>>(true)).toBe(true);
    expect(holds<Same<Staged, ToolResult<{ staged: boolean }>>>(true)).toBe(true);
    expect(holds<Same<Kept, ToolResult<{ capped: boolean; kept: boolean }>>>(true)).toBe(true);
    expect(holds<Same<ImportOpened, ToolResult<{ seeded: boolean; shown: boolean }>>>(true)).toBe(
      true,
    );
    expect(holds<Same<SuggestOpened, ImportOpened>>(true)).toBe(true);
    // A member of another verb's answer is not there to read.
    expect(holds<"opened" extends keyof Landed<Activated>["data"] ? true : false>(false)).toBe(
      false,
    );
    expect(holds<"kept" extends keyof Landed<Staged>["data"] ? true : false>(false)).toBe(false);
  });
});

describe("the schemas the itinerary's contracts state", () => {
  /** Each contract of the module with the `output` it states, or undefined where it states none. */
  const stated = Object.entries(itineraryToolContracts).map(
    ([name, contract]): [string, z.ZodTypeAny | undefined] => [
      name,
      "output" in contract ? contract.output : undefined,
    ],
  );

  it("states an output for every verb of the module", () => {
    expect(stated.length).toBeGreaterThan(0);
    expect(stated.filter(([, output]) => output === undefined).map(([name]) => name)).toEqual([]);
  });

  it("states the one shared schema wherever a verb answers no data", () => {
    // A second spelling of "no data" is a place for the two to drift apart.
    const spelledHere = stated
      .filter(([, output]) => output instanceof z.ZodUndefined && output !== toolNoDataSchema)
      .map(([name]) => name);

    expect(spelledHere).toEqual([]);
    // The control: the sweep above reads verbs that do state it.
    expect(stated.filter(([, output]) => output === toolNoDataSchema).length).toBeGreaterThan(0);
  });

  it("states the opened answer by the schema the zone opens share", () => {
    expect(itineraryToolContracts["studio.itinerary.openForEdit"].output).toBe(openedOutputSchema);
    expect(openedOutputSchema.safeParse({ opened: false }).success).toBe(true);
    // Strict: an open answers this member and nothing beside it.
    expect(openedOutputSchema.safeParse({ itineraryId: "itin-1", opened: true }).success).toBe(
      false,
    );
  });

  it("states a strict object for every verb that tells its outcomes apart", () => {
    const outcomes = [
      ["studio.itinerary.activate", { activated: true }],
      ["studio.itinerary.import.open", { seeded: false, shown: true }],
      ["studio.itinerary.segment.select", { held: false }],
      ["studio.itinerary.suggest.startFrom", { staged: true }],
      ["studio.itinerary.suggest.toggleKeep", { capped: true, kept: false }],
      ["studio.itinerary.suggestOpen", { seeded: true, shown: false }],
      ["studio.itinerary.waypoint.select", { held: true }],
    ] as const;

    for (const [name, data] of outcomes) {
      const output: z.ZodTypeAny = itineraryToolContracts[name].output;

      expect(output.safeParse(data).success, name).toBe(true);
      // Strict, and every member is there on every `ok` path: neither more nor fewer.
      expect(output.safeParse({ ...data, opened: true }).success, name).toBe(false);
      expect(output.safeParse({}).success, name).toBe(false);
      expect(output.safeParse(undefined).success, name).toBe(false);
    }
  });

  it("states the committed draft's answer strict and whole on the confirm and on the commit", () => {
    const created = { failedCollectionIds: [], itineraryId: "itin-1" };

    for (const name of [
      "studio.itinerary.import.confirm",
      "studio.itinerary.suggest.commit",
    ] as const) {
      const output: z.ZodTypeAny = itineraryToolContracts[name].output;

      expect(output, name).toBe(createdItineraryOutputSchema);
      expect(output.safeParse(created).success, name).toBe(true);
      expect(output.safeParse({ failedCollectionIds: [] }).success, name).toBe(false);
      expect(output.safeParse({ ...created, name: "A route" }).success, name).toBe(false);
    }
  });

  it("holds an answer outside its schema to a rejection on the testing bus", async () => {
    // The verb's own contract, under a handler that answers a member the schema does not hold.
    // On the bus a studio runs this resolves, which is why the suites dispatch through this one.
    const astray: Tool<StudioToolContext> = {
      ...itineraryToolContracts["studio.itinerary.openForEdit"],
      handler: () => ({ data: { opened: "yes" }, ok: true, summary: "opened" }),
      name: "studio.itinerary.openForEdit",
    };
    const checked = emptyStudioToolBus();
    checked.register(astray);

    await expect(
      checked.dispatch(makeCtx(["authenticated"]), "studio.itinerary.openForEdit", {
        itineraryId: "itin-1",
      }),
    ).rejects.toThrow("studio.itinerary.openForEdit answered data outside its output schema");
  });
});
