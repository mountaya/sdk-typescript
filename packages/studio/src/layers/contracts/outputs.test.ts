import { describe, expect, it } from "vite-plus/test";

import type { OverlayFeature } from "@mountaya/elements/map-client";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import type { FakeStudioBus } from "../../testing/studio.js";
import type { itineraryLayersToolContracts } from "./itinerary.js";
import { overlayToolContracts } from "./overlay.js";

/**
 * What a layers verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The handler suites beside the handlers dispatch through the checking bus, which is where an
 * answer that leaves its schema is refused.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the layers topic states a contract for. */
type LayersVerb = keyof typeof itineraryLayersToolContracts | keyof typeof overlayToolContracts;

/** The verbs of the topic that answer data: the two reads of a vector overlay. */
type OverlayReadVerb = "studio.overlay.sampleAlongSegment" | "studio.overlay.sampleAt";

type PointSample = StudioToolOutputs["studio.overlay.sampleAt"];
type SegmentSamples = StudioToolOutputs["studio.overlay.sampleAlongSegment"];

/** What a dispatch of the point read answers, as a reader holds it. */
type PointAnswer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.overlay.sampleAt">>>;

describe("what the overlay reads answer", () => {
  it("types a point's sample as the features under it", () => {
    expect(holds<Same<PointAnswer, ToolResult<PointSample>>>(true)).toBe(true);
    expect(
      holds<
        Same<
          PointSample,
          {
            covered: boolean;
            lngLat: [number, number];
            overlay: string;
            properties: OverlayFeature[];
          }
        >
      >(true),
    ).toBe(true);
  });

  it("types a segment's samples by their distance from its start", () => {
    expect(
      holds<
        Same<
          SegmentSamples,
          {
            count: number;
            coveredCount: number;
            overlay: string;
            samples: { distanceKm: number; properties: OverlayFeature[] }[];
            totalDistanceKm: number;
          }
        >
      >(true),
    ).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    expect(holds<"covered" extends keyof PointSample ? true : false>(true)).toBe(true);
    expect(holds<"features" extends keyof PointSample ? true : false>(false)).toBe(false);
    expect(holds<"segmentId" extends keyof SegmentSamples ? true : false>(false)).toBe(false);
    expect(
      holds<"fraction" extends keyof SegmentSamples["samples"][number] ? true : false>(false),
    ).toBe(false);
  });

  it("lets a reader take a feature's property after `ok` with no narrowing of its own", () => {
    const answer: PointAnswer = {
      data: { covered: true, lngLat: [6.86, 45.83], overlay: "snow", properties: [{ depth: 40 }] },
      ok: true,
      summary: "Sampled the snow overlay.",
    };

    // The read compiles only where `data` is a required member typed by its verb.
    const depth = answer.ok && answer.data.covered ? answer.data.properties[0]?.depth : undefined;

    expect(depth).toBe(40);
  });

  it("holds a point's answer to its members and no other", () => {
    const { output } = overlayToolContracts["studio.overlay.sampleAt"];
    const answer = { covered: false, lngLat: [6.86, 45.83], overlay: "snow", properties: [] };

    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse({ ...answer, properties: [{ depth: 40, open: true }] }).success).toBe(
      true,
    );
    expect(output.safeParse({ ...answer, timestamp: "2026-03-14T09:00:00Z" }).success).toBe(false);
    // A feature's property is a scalar or null, as the map client states it.
    expect(output.safeParse({ ...answer, properties: [{ depth: { cm: 40 } }] }).success).toBe(
      false,
    );
  });

  it("holds a segment's answer to its members and no other", () => {
    const { output } = overlayToolContracts["studio.overlay.sampleAlongSegment"];
    const answer = {
      count: 2,
      coveredCount: 1,
      overlay: "snow",
      samples: [
        { distanceKm: 0, properties: [] },
        { distanceKm: 1.5, properties: [{ depth: 40 }] },
      ],
      totalDistanceKm: 1.5,
    };

    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse({ ...answer, count: 1.5 }).success).toBe(false);
    expect(
      output.safeParse({ ...answer, samples: [{ distanceKm: 0, fraction: 0, properties: [] }] })
        .success,
    ).toBe(false);
  });
});

describe("what every other layers verb answers", () => {
  it("is no data: a reader that reaches for `data` reads undefined", () => {
    type NoDataVerb = Exclude<LayersVerb, OverlayReadVerb>;
    type Answer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.overlay.set">>>;

    // One verb left unstated would widen the union to `unknown`.
    expect(holds<Same<StudioToolOutputs[NoDataVerb], undefined>>(true)).toBe(true);
    expect(holds<Same<Answer, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Extract<Answer, { ok: true }>["data"], undefined>>(true)).toBe(true);
  });
});
