import { describe, expect, it } from "vite-plus/test";

import { makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { Tool, ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import { emptyStudioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { editToolContracts } from "./edit.js";
import { createdItineraryOutputSchema, itineraryEditToolContracts } from "./itinerary.js";

/**
 * What the edit topic's verbs ANSWER, read as a caller reads it.
 *
 * The topic's contracts are the cross-family discard in `./edit.ts` and the create of an
 * itinerary in `./itinerary.ts`. Each states an `output`, and the probes below ask the studio's
 * own dispatch what it answers for a name, so a schema that drops or renames a member fails here
 * by the verb's name.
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

type Created = Awaited<ReturnType<typeof bus.dispatch<"studio.itinerary.create">>>;
type Discarded = Awaited<ReturnType<typeof bus.dispatch<"studio.edit.discardActive">>>;

describe("what an edit verb answers", () => {
  it("answers the id of the itinerary a create made, as a member read with no narrowing", () => {
    // The member is taken straight off `data` after `ok`: no `in`, no `typeof`.
    expect(holds<Same<Landed<Created>["data"]["itineraryId"], string>>(true)).toBe(true);
    expect(holds<Same<Landed<Created>["data"]["failedCollectionIds"], string[]>>(true)).toBe(true);
  });

  it("answers nothing of the editor, which the itinerary a create made always takes", () => {
    expect(holds<"opened" extends keyof Landed<Created>["data"] ? true : false>(false)).toBe(false);
  });

  it("refuses a member its schema does not hold", () => {
    expect(holds<"name" extends keyof Landed<Created>["data"] ? true : false>(false)).toBe(false);
  });

  it("answers no data for the discard", () => {
    expect(holds<Same<Discarded, ToolResult<undefined>>>(true)).toBe(true);
    // There is nothing to take: the one value `data` can hold is `undefined`.
    expect(holds<Same<Landed<Discarded>["data"], undefined>>(true)).toBe(true);
  });
});

describe("the schemas the edit topic's contracts state", () => {
  it("states the one shared schema for the verb that answers no data", () => {
    expect(editToolContracts["studio.edit.discardActive"].output).toBe(toolNoDataSchema);
  });

  it("states the created answer strict and whole", () => {
    expect(itineraryEditToolContracts["studio.itinerary.create"].output).toBe(
      createdItineraryOutputSchema,
    );
    const created = { failedCollectionIds: [], itineraryId: "itin-1" };

    expect(createdItineraryOutputSchema.safeParse(created).success).toBe(true);
    // Strict, and whole: the list of failed attaches is there even when every one landed.
    expect(createdItineraryOutputSchema.safeParse({ itineraryId: "itin-1" }).success).toBe(false);
    expect(createdItineraryOutputSchema.safeParse({ ...created, opened: true }).success).toBe(
      false,
    );
    expect(createdItineraryOutputSchema.safeParse({ ...created, name: "A route" }).success).toBe(
      false,
    );
  });

  it("holds an answer outside its schema to a rejection on the testing bus", async () => {
    // The verb's own contract, under a handler that leaves the failed attaches out. On the bus a
    // studio runs this resolves, which is why the suites dispatch through this one.
    const astray: Tool<StudioToolContext> = {
      ...itineraryEditToolContracts["studio.itinerary.create"],
      handler: () => ({ data: { itineraryId: "itin-1" }, ok: true, summary: "created" }),
      name: "studio.itinerary.create",
    };
    const checked = emptyStudioToolBus();
    checked.register(astray);

    await expect(
      checked.dispatch(makeCtx(["editor"]), "studio.itinerary.create", {
        activityId: "activity-1",
        name: "A route",
      }),
    ).rejects.toThrow("studio.itinerary.create answered data outside its output schema");
  });
});
