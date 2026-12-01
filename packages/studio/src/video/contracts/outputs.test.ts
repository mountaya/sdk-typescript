import { describe, expect, it } from "vite-plus/test";

import type { CameraPlan } from "@mountaya/elements/camera";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeStudioBus, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { cameraPlanSchema } from "./cameraSchemas.js";
import { videoToolContracts } from "./video.js";

/**
 * What a video verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The handler suite beside the handlers dispatches through the checking bus, which is where an
 * answer that leaves its schema is refused.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the video topic states a contract for. */
type VideoVerb = keyof typeof videoToolContracts;

/** The verbs of the topic that answer data: the two that mint a shot, the plan's read, the seek. */
type VideoDataVerb =
  | "studio.video.plan.get"
  | "studio.video.preview.seek"
  | "studio.video.shot.add"
  | "studio.video.shot.addHold";

/** What a dispatch of the seek answers, as a reader holds it. */
type SeekAnswer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.video.preview.seek">>>;

/** A context whose viewer holds the export and the organization modes, with the wizard closed. */
const directingContext = (): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setEntitlements("video-export", "video-organization-modes");

  return {
    capabilities: new Set<StudioCapability>(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

describe("what the video verbs that answer data hold", () => {
  it("types a minted shot by its id, the plan's read by the plan, the seek by whether it parked", () => {
    type Added = Awaited<ReturnType<typeof typedBus.dispatch<"studio.video.shot.add">>>;

    expect(holds<Same<Added, ToolResult<{ id: string }>>>(true)).toBe(true);
    expect(holds<Same<StudioToolOutputs["studio.video.shot.addHold"], { id: string }>>(true)).toBe(
      true,
    );
    expect(
      holds<Same<StudioToolOutputs["studio.video.plan.get"], { plan: CameraPlan }>>(true),
    ).toBe(true);
    expect(holds<Same<SeekAnswer, ToolResult<{ parked: boolean }>>>(true)).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type Seek = StudioToolOutputs["studio.video.preview.seek"];
    type Read = StudioToolOutputs["studio.video.plan.get"];

    expect(holds<"parked" extends keyof Seek ? true : false>(true)).toBe(true);
    expect(holds<"fraction" extends keyof Seek ? true : false>(false)).toBe(false);
    expect(holds<"shots" extends keyof Read ? true : false>(false)).toBe(false);
    expect(
      holds<"shot" extends keyof StudioToolOutputs["studio.video.shot.add"] ? true : false>(false),
    ).toBe(false);
  });

  it("lets a reader take the shot's id and the plan after `ok` with no narrowing of its own", async () => {
    const bus = studioToolBus();
    const ctx = directingContext();
    await bus.dispatch(ctx, "studio.video.open", { itineraryId: "itin-1" });

    const added = await bus.dispatch(ctx, "studio.video.shot.add", {
      at: 0.5,
      pitchDeg: 60,
      zoom: 14,
    });
    const read = await bus.dispatch(ctx, "studio.video.plan.get", {});

    // Each read compiles only where `data` is a required member typed by its verb.
    const id: string | undefined = added.ok ? added.data.id : undefined;
    const held: string[] = read.ok ? read.data.plan.shots.map((shot) => shot.id) : [];

    expect(id).toBeTypeOf("string");
    expect(held).toEqual([id]);
  });

  it("lets a park read whether its seek parked", () => {
    const answer: SeekAnswer = { data: { parked: true }, ok: true, summary: "Seeked." };

    const parked: boolean = answer.ok && answer.data.parked;

    expect(parked).toBe(true);
  });

  it("holds the plan's read to a whole plan, with no default to fill a missing member", () => {
    const { output } = videoToolContracts["studio.video.plan.get"];
    const plan = cameraPlanSchema.parse({ mode: "smart" });

    expect(output.safeParse({ plan }).success).toBe(true);
    // The store's schema fills these in. An answer states them, since the bus parses none.
    expect(cameraPlanSchema.safeParse({ mode: "smart" }).success).toBe(true);
    expect(output.safeParse({ plan: { mode: "smart" } }).success).toBe(false);
    expect(
      output.safeParse({ plan: { ...plan, shots: [{ at: 0.5, id: "shot-1" }] } }).success,
    ).toBe(false);
    expect(output.safeParse({ plan, route: null }).success).toBe(false);
  });

  it("holds a minted shot and a seek to their one member", () => {
    const added = videoToolContracts["studio.video.shot.add"].output;
    const seek = videoToolContracts["studio.video.preview.seek"].output;

    expect(added.safeParse({ id: "shot-1" }).success).toBe(true);
    expect(added.safeParse({ id: "shot-1", at: 0.5 }).success).toBe(false);
    expect(seek.safeParse({ parked: false }).success).toBe(true);
    expect(seek.safeParse({ parked: "no" }).success).toBe(false);
    expect(videoToolContracts["studio.video.shot.addHold"].output).toBe(added);
  });
});

describe("what every other video verb answers", () => {
  it("is no data: a reader that reaches for `data` reads undefined", () => {
    type NoDataVerb = Exclude<VideoVerb, VideoDataVerb>;
    type Answer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.video.record">>>;

    // One verb left unstated would widen the union to `unknown`.
    expect(holds<Same<StudioToolOutputs[NoDataVerb], undefined>>(true)).toBe(true);
    expect(holds<Same<Answer, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Extract<Answer, { ok: true }>["data"], undefined>>(true)).toBe(true);
  });

  it("answers a summary and nothing else through the bus", async () => {
    const result = await studioToolBus().dispatch(directingContext(), "studio.video.open", {
      itineraryId: "itin-1",
    });

    const data: undefined = result.ok ? result.data : undefined;

    expect(result.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
