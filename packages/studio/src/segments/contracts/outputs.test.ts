import { describe, expect, it } from "vite-plus/test";

import { makeCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { type FakeStudioBus, studioToolBus } from "../../testing/studio.js";
import { editCommitOutputSchema, itinerarySegmentsToolContracts } from "./itinerary.js";
import { segmentToolContracts } from "./segment.js";

/**
 * What a segments verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The handler suites beside the handlers dispatch through the checking bus, which is where an
 * answer that leaves its schema is refused. That refusal is the schema's, so the cases that parse
 * an answer by a contract's own `output` hold what the compiler cannot: a member beside the stated
 * ones.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the segments topic states a contract for. */
type SegmentsVerb = keyof typeof itinerarySegmentsToolContracts | keyof typeof segmentToolContracts;

/** The verbs of the topic that answer data: the geometry reads. */
type SegmentsReadVerb = "studio.segment.length" | "studio.segment.pointAtFraction";

/** The verb of the topic that says whether the edit it saved is closed. */
type SegmentsCommitVerb = "studio.itinerary.segment.editCommit";

const segmentsContracts = { ...itinerarySegmentsToolContracts, ...segmentToolContracts };

describe("what the segment reads answer", () => {
  it("types the length in meters and the point as a [lng, lat] pair", () => {
    type Length = Awaited<ReturnType<typeof typedBus.dispatch<"studio.segment.length">>>;
    type Point = Awaited<ReturnType<typeof typedBus.dispatch<"studio.segment.pointAtFraction">>>;

    expect(holds<Same<Length, ToolResult<{ meters: number }>>>(true)).toBe(true);
    expect(holds<Same<Point, ToolResult<{ lngLat: [number, number] }>>>(true)).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type LengthData = StudioToolOutputs["studio.segment.length"];
    type PointData = StudioToolOutputs["studio.segment.pointAtFraction"];

    expect(holds<"meters" extends keyof LengthData ? true : false>(true)).toBe(true);
    expect(holds<"kilometers" extends keyof LengthData ? true : false>(false)).toBe(false);
    expect(holds<"point" extends keyof PointData ? true : false>(false)).toBe(false);
  });

  it("lets a reader take the length after `ok` with no narrowing of its own", async () => {
    const ctx = makeCtx(["authenticated"]);
    ctx.ui.getState().setActiveItinerary(makeItinerary());

    const length = await studioToolBus().dispatch(ctx, "studio.segment.length", {
      segmentId: "seg-a",
    });
    const point = await studioToolBus().dispatch(ctx, "studio.segment.pointAtFraction", {
      fraction: 0,
      segmentId: "seg-a",
    });

    // Each read compiles only where `data` is a required member typed by its verb.
    const meters: number = length.ok ? length.data.meters : Number.NaN;
    const lng: number = point.ok ? point.data.lngLat[0] : Number.NaN;

    expect(meters).toBeGreaterThan(0);
    expect(lng).toBe(6);
  });

  it("holds a length's answer to its meters and no other member", () => {
    const { output } = segmentToolContracts["studio.segment.length"];

    expect(output.safeParse({ meters: 1250 }).success).toBe(true);
    // Strict: the compiler lets a member beside the stated one through a variable.
    expect(output.safeParse({ meters: 1250, unit: "m" }).success).toBe(false);
  });

  it("holds a point's answer to a [lng, lat] pair", () => {
    const { output } = segmentToolContracts["studio.segment.pointAtFraction"];

    expect(output.safeParse({ lngLat: [6.86, 45.83] }).success).toBe(true);
    // The elevation a stored vertex may carry is no part of the answer.
    expect(output.safeParse({ lngLat: [6.86, 45.83, 2600] }).success).toBe(false);
  });

  it("refuses a member beside a point's pair", () => {
    const { output } = segmentToolContracts["studio.segment.pointAtFraction"];

    expect(output.safeParse({ fraction: 0.5, lngLat: [6.86, 45.83] }).success).toBe(false);
  });
});

describe("what a segment commit answers", () => {
  it("types whether the edit it was sent for is closed", () => {
    type Commit = Awaited<ReturnType<typeof typedBus.dispatch<SegmentsCommitVerb>>>;
    type CommitData = StudioToolOutputs[SegmentsCommitVerb];

    expect(holds<Same<Commit, ToolResult<{ closed: boolean }>>>(true)).toBe(true);
    expect(holds<"closed" extends keyof CommitData ? true : false>(true)).toBe(true);
    // The outcome is one member. What the session holds is the store's to say.
    expect(holds<"kept" extends keyof CommitData ? true : false>(false)).toBe(false);
    expect(holds<"segmentId" extends keyof CommitData ? true : false>(false)).toBe(false);
  });

  it("lets a reader take `closed` after `ok` with no narrowing of its own", async () => {
    const ctx = makeCtx(["authenticated", "editor"]);
    ctx.ui.getState().setActiveItinerary(makeItinerary());

    // With no persistence seam the commit refuses, which is the arm a reader has to pass first.
    const committed = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.editCommit", {
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-a",
      vias: [
        [6, 45],
        [6.2, 45.2],
      ],
    });

    // The read compiles only where `data` is a required member typed by the verb.
    const closed: boolean | null = committed.ok ? committed.data.closed : null;

    expect(committed).toMatchObject({ code: "no-api", ok: false });
    expect(closed).toBeNull();
  });

  it("holds the answer to `closed` and no other member", () => {
    const { output } = itinerarySegmentsToolContracts["studio.itinerary.segment.editCommit"];

    expect(output).toBe(editCommitOutputSchema);
    expect(output.safeParse({ closed: true }).success).toBe(true);
    expect(output.safeParse({ closed: false }).success).toBe(true);
    expect(output.safeParse({}).success).toBe(false);
    expect(output.safeParse({ closed: "yes" }).success).toBe(false);
    // Strict: the compiler lets a member beside the stated one through a variable.
    expect(output.safeParse({ closed: false, kept: true }).success).toBe(false);
  });
});

describe("what every other segments verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[Exclude<SegmentsVerb, SegmentsReadVerb | SegmentsCommitVerb>];
    type Close = Awaited<ReturnType<typeof typedBus.dispatch<"studio.itinerary.directions.close">>>;

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Close, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const stated: readonly string[] = [
      "studio.itinerary.segment.editCommit",
      "studio.segment.length",
      "studio.segment.pointAtFraction",
    ];
    const silent = Object.entries(segmentsContracts).filter(([name]) => !stated.includes(name));

    // The control: a walk over no verb would pass.
    expect(silent.length).toBeGreaterThan(stated.length);
    for (const [name, contract] of silent) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });

  it("answers a summary and nothing to read", async () => {
    const ctx = makeCtx(["embedding"]);

    const closed = await studioToolBus().dispatch(ctx, "studio.itinerary.directions.close", {});

    // `closed.data` is typed `undefined`: the assignment compiles only where the verb says so.
    const data: undefined = closed.ok ? closed.data : undefined;

    expect(closed.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
