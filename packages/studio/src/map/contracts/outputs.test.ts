import { describe, expect, it, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeStudioBus, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { OverlaySampleResult } from "../rules/terrainReading.js";
import type { contextMenuToolContracts } from "./contextmenu.js";
import type { geolocateToolContracts } from "./geolocate.js";
import type { mapToolContracts } from "./map.js";
import type { streetViewToolContracts } from "./streetview.js";
import { terrainToolContracts } from "./terrain.js";

/**
 * What a map verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The handler suites beside the handlers dispatch through the checking bus, which is where an
 * answer that leaves its schema is refused.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the map topic states a contract for. */
type MapVerb =
  | keyof typeof contextMenuToolContracts
  | keyof typeof geolocateToolContracts
  | keyof typeof mapToolContracts
  | keyof typeof streetViewToolContracts
  | keyof typeof terrainToolContracts;

/** The verbs of the topic that answer data: the reads of the terrain. */
type TerrainReadVerb =
  | "studio.terrain.sampleAlongSegment"
  | "studio.terrain.sampleArea"
  | "studio.terrain.sampleAt";

type PointSample = StudioToolOutputs["studio.terrain.sampleAt"];
type SegmentSamples = StudioToolOutputs["studio.terrain.sampleAlongSegment"];
type AreaSamples = StudioToolOutputs["studio.terrain.sampleArea"];

/** A context whose map answers one surface reading wherever it is asked. */
const mapContext = (reading: Record<string, number> | null): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: createMapClientSpy(vi.fn, { sampleOverlayAt: () => reading }),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("what the terrain reads answer", () => {
  it("types a point's sample as the reading, or as the reason there is none", () => {
    type Answer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.terrain.sampleAt">>>;

    expect(holds<Same<Answer, ToolResult<PointSample>>>(true)).toBe(true);
    expect(
      holds<
        Same<
          PointSample,
          | { lngLat: [number, number]; loaded: false; reason: string }
          | { lngLat: [number, number]; loaded: true; sample: OverlaySampleResult }
        >
      >(true),
    ).toBe(true);
  });

  it("types a segment's samples and an area's cells, each loaded or not", () => {
    expect(
      holds<
        Same<
          SegmentSamples["samples"][number],
          | { fraction: number; lngLat: [number, number]; loaded: false }
          | {
              fraction: number;
              lngLat: [number, number];
              loaded: true;
              sample: OverlaySampleResult;
            }
        >
      >(true),
    ).toBe(true);
    expect(holds<Same<SegmentSamples["segmentId"], string>>(true)).toBe(true);
    expect(
      holds<
        Same<
          AreaSamples["cells"][number],
          | { col: number; lngLat: [number, number]; loaded: false; row: number }
          | {
              col: number;
              lngLat: [number, number];
              loaded: true;
              row: number;
              sample: OverlaySampleResult;
            }
        >
      >(true),
    ).toBe(true);
    expect(
      holds<
        Same<
          Omit<AreaSamples, "cells">,
          { bbox: [number, number, number, number]; clamped: boolean; cols: number; rows: number }
        >
      >(true),
    ).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type Loaded = Extract<PointSample, { loaded: true }>;
    type Unloaded = Extract<PointSample, { loaded: false }>;

    expect(holds<"sample" extends keyof Loaded ? true : false>(true)).toBe(true);
    // The reading sits under `sample`, and a point with no terrain holds none.
    expect(holds<"elevation" extends keyof Loaded ? true : false>(false)).toBe(false);
    expect(holds<"sample" extends keyof Unloaded ? true : false>(false)).toBe(false);
    expect(holds<"readings" extends keyof SegmentSamples ? true : false>(false)).toBe(false);
    expect(holds<"grid" extends keyof AreaSamples ? true : false>(false)).toBe(false);
  });

  it("lets a reader take a sample after `ok` with no narrowing but the answer's own", async () => {
    const result = await studioToolBus().dispatch(
      mapContext({ aspect: 200, elevation: 2600, slope: 32 }),
      "studio.terrain.sampleAt",
      { lngLat: [6.86, 45.83] },
    );

    // The read compiles only where `data` is a required member typed by its verb.
    const elevation: number | undefined =
      result.ok && result.data.loaded ? result.data.sample.elevation : undefined;

    expect(elevation).toBe(2600);
  });

  it("lets a reader take the reason where no terrain is loaded", async () => {
    const result = await studioToolBus().dispatch(mapContext(null), "studio.terrain.sampleAt", {
      lngLat: [6.86, 45.83],
    });

    const reason: string | undefined =
      result.ok && !result.data.loaded ? result.data.reason : undefined;

    expect(reason).toContain("terrain is not loaded");
  });

  it("holds each arm of a point's sample to its own members", () => {
    const { output } = terrainToolContracts["studio.terrain.sampleAt"];
    const lngLat = [6.86, 45.83];

    expect(output.safeParse({ lngLat, loaded: true, sample: { elevation: 2600 } }).success).toBe(
      true,
    );
    expect(output.safeParse({ lngLat, loaded: false, reason: "not loaded" }).success).toBe(true);
    // A loaded point states its reading, and a point with none states why.
    expect(output.safeParse({ lngLat, loaded: true }).success).toBe(false);
    expect(output.safeParse({ lngLat, loaded: false }).success).toBe(false);
    expect(
      output.safeParse({ lngLat, loaded: false, reason: "not loaded", sample: {} }).success,
    ).toBe(false);
  });

  it("holds an area's answer to its members and no other", () => {
    const { output } = terrainToolContracts["studio.terrain.sampleArea"];
    const answer = {
      bbox: [6, 45, 7, 46],
      cells: [
        { col: 0, lngLat: [6, 45], loaded: false, row: 0 },
        { col: 1, lngLat: [7, 45], loaded: true, row: 0, sample: { slope: 12 } },
      ],
      clamped: false,
      cols: 2,
      rows: 1,
    };

    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse({ ...answer, total: 2 }).success).toBe(false);
    expect(output.safeParse({ ...answer, cols: 2.5 }).success).toBe(false);
  });
});

describe("what every other map verb answers", () => {
  it("is no data: a reader that reaches for `data` reads undefined", () => {
    type NoDataVerb = Exclude<MapVerb, TerrainReadVerb>;
    type Answer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.map.fitBounds">>>;

    // One verb left unstated would widen the union to `unknown`.
    expect(holds<Same<StudioToolOutputs[NoDataVerb], undefined>>(true)).toBe(true);
    expect(holds<Same<Answer, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Extract<Answer, { ok: true }>["data"], undefined>>(true)).toBe(true);
  });

  it("answers a summary and nothing else through the bus", async () => {
    const ctx = mapContext(null);

    const result = await studioToolBus().dispatch(ctx, "studio.streetview.open", {
      lat: 45.83,
      lng: 6.86,
    });

    const data: undefined = result.ok ? result.data : undefined;

    expect(result.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
