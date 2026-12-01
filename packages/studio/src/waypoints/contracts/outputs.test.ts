import { describe, expect, it } from "vite-plus/test";

import { makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { editCommitOutputSchema } from "../../segments/contracts/itinerary.js";
import { type FakeStudioBus, studioToolBus } from "../../testing/studio.js";
import { itineraryWaypointsToolContracts } from "./itinerary.js";

/**
 * What a waypoints verb ANSWERS, held where it is stated: beside the contract.
 *
 * One waypoints verb answers data: the commit of an authoring session says whether the session
 * it was sent for is closed. Every other one writes the store, the map or the itinerary and says
 * so in its summary. So the claims are that the commit reads `closed`, that every other verb of
 * the topic reads `undefined`, that a reader reaching for a member of that does not compile, and
 * that the schema each of those states is the shared one. The handler suites beside the handlers
 * dispatch through the checking bus, which is where an answer outside its schema is refused.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the waypoints topic states a contract for. */
type WaypointsVerb = keyof typeof itineraryWaypointsToolContracts;

/** The verb of the topic that says whether the session it saved is closed. */
type WaypointsCommitVerb = "studio.itinerary.waypoint.editCommit";

describe("what a waypoint commit answers", () => {
  it("types whether the session it was sent for is closed", () => {
    type Commit = Awaited<ReturnType<typeof typedBus.dispatch<WaypointsCommitVerb>>>;
    type CommitData = StudioToolOutputs[WaypointsCommitVerb];

    expect(holds<Same<Commit, ToolResult<{ closed: boolean }>>>(true)).toBe(true);
    expect(holds<"closed" extends keyof CommitData ? true : false>(true)).toBe(true);
    // The outcome is one member. A create answers no id to read here either.
    expect(holds<"waypointId" extends keyof CommitData ? true : false>(false)).toBe(false);
  });

  it("lets a reader take `closed` after `ok` with no narrowing of its own", async () => {
    const ctx = makeCtx(["authenticated", "editor"]);

    // With no persistence seam the commit refuses, which is the arm a reader has to pass first.
    const committed = await studioToolBus().dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
      itineraryId: "itin-1",
      waypointId: "wp-a",
    });

    // The read compiles only where `data` is a required member typed by the verb.
    const closed: boolean | null = committed.ok ? committed.data.closed : null;

    expect(committed).toMatchObject({ code: "no-api", ok: false });
    expect(closed).toBeNull();
  });

  it("states the one schema the segment commit states", () => {
    const { output } = itineraryWaypointsToolContracts["studio.itinerary.waypoint.editCommit"];

    expect(output).toBe(editCommitOutputSchema);
    expect(output.safeParse({ closed: false }).success).toBe(true);
    expect(output.safeParse({}).success).toBe(false);
    // Strict: the compiler lets a member beside the stated one through a variable.
    expect(output.safeParse({ closed: true, waypointId: "wp-a" }).success).toBe(false);
  });
});

describe("what every other waypoints verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[Exclude<WaypointsVerb, WaypointsCommitVerb>];
    type Create = Awaited<ReturnType<typeof typedBus.dispatch<"studio.itinerary.waypoint.create">>>;

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Create, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("refuses a reader that takes a member of the data", () => {
    type CreateData = StudioToolOutputs["studio.itinerary.waypoint.create"];

    // A create answers no id to read: the waypoint arrives with the itinerary's next read.
    expect(holds<CreateData extends { waypointId: string } ? true : false>(false)).toBe(false);
    expect(holds<CreateData extends object ? true : false>(false)).toBe(false);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const commit: string = "studio.itinerary.waypoint.editCommit";
    const contracts = Object.entries(itineraryWaypointsToolContracts).filter(
      ([name]) => name !== commit,
    );

    // The control: a walk over no verb would pass.
    expect(contracts.length).toBeGreaterThan(1);
    for (const [name, contract] of contracts) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });

  it("answers a summary and nothing to read", async () => {
    const ctx = makeCtx(["embedding"]);

    const opened = await studioToolBus().dispatch(ctx, "studio.itinerary.waypoint.detailsOpen", {
      waypointId: "wp-a",
    });

    // `opened.data` is typed `undefined`: the assignment compiles only where the verb says so.
    const data: undefined = opened.ok ? opened.data : undefined;

    expect(opened.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
