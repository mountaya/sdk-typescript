import { describe, expect, it } from "vite-plus/test";

import { makeCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { type FakeStudioBus, studioToolBus } from "../../testing/studio.js";
import { collabToolContracts } from "./collab.js";

/**
 * What a collab verb ANSWERS, held where it is stated: beside the contract.
 *
 * Every collab verb is the receive side of a frame: it reconciles the studio with a change made
 * elsewhere and answers a summary, with nothing for the session that dispatched it to read. So
 * the whole namespace states the shared no-data schema, and the probes below fail by name the
 * day one of its verbs states data or stops stating anything.
 *
 * A probe is a conditional type, because the claim is about what a reader compiles against,
 * where a suppression comment would pass for any error on its line.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the collab topic states a contract for. */
type CollabVerb = keyof typeof collabToolContracts;

/** The editor session a frame belongs to. */
const editorResource = { id: "itin-1", kind: "itineraries" } as const;

describe("what every collab verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[CollabVerb];
    type Applied = Awaited<ReturnType<typeof typedBus.dispatch<"studio.collab.change.apply">>>;
    type Snapshot = Awaited<ReturnType<typeof typedBus.dispatch<"studio.collab.lock.snapshot">>>;

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Applied, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Snapshot, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("refuses a read of a member, since there is none", () => {
    type SnapshotData = StudioToolOutputs["studio.collab.lock.snapshot"];
    type Answer = Extract<ToolResult<SnapshotData>, { ok: true }>;

    // A snapshot is applied and not echoed: the locks it carried are in the store.
    expect(holds<SnapshotData extends { locks: unknown } ? true : false>(false)).toBe(false);
    // And `data` is optional on the answer, as it is wherever a verb says there is nothing.
    expect(holds<Same<Answer, { data?: undefined; ok: true; summary: string }>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const contracts = Object.entries(collabToolContracts);

    // The control: a walk over no verb would pass.
    expect(contracts.length).toBeGreaterThan(1);
    for (const [name, contract] of contracts) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });

  it("answers a summary and nothing to read", async () => {
    const ctx = makeCtx(["authenticated"]);
    const bus = studioToolBus();

    const joined = await bus.dispatch(ctx, "studio.collab.presence.set", {
      connectedAt: 1_767_225_600_000,
      resource: editorResource,
      userId: "user-2",
    });
    const reset = await bus.dispatch(ctx, "studio.collab.reset", { resource: editorResource });

    // Each `data` is typed `undefined`: the assignment compiles only where the verb says so.
    const joinedData: undefined = joined.ok ? joined.data : undefined;
    const resetData: undefined = reset.ok ? reset.data : undefined;

    expect([joined.ok, reset.ok]).toEqual([true, true]);
    expect([joinedData, resetData]).toEqual([undefined, undefined]);
  });
});
