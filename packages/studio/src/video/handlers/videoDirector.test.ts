import { describe, expect, it } from "vite-plus/test";

import type { CameraPlan } from "@mountaya/elements/camera";

import { refuted, type Same } from "../../../test/typeProbes.js";
import { createStudioHandlers } from "../../bus/rules/handlerRegistry.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { cameraPlanSchema } from "../contracts/cameraSchemas.js";
import {
  createVideoDirectorBus,
  type VideoDirectorToolBus,
  videoDirectorRegistry,
} from "./videoDirector.js";

const authenticated: ReadonlySet<StudioCapability> = new Set<StudioCapability>(["authenticated"]);

/** Every verb the director bus carries, read off the registry rather than listed. */
type DirectorVerb = keyof typeof videoDirectorRegistry;

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** The bus the probes ask about, declared and never built. */
declare const directorBus: VideoDirectorToolBus;

/** What a dispatch of one director verb answers, read off the bus's own method. */
type DirectorAnswer<TName extends DirectorVerb> = Awaited<
  ReturnType<typeof directorBus.dispatch<TName>>
>;

// A render-free context: the dispatch below is refused by the bus before any
// handler runs, so no map, api seam, or hydrated store is needed.
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("createVideoDirectorBus", () => {
  it("advertises only the studio.video.* camera-direction verbs", () => {
    const bus = createVideoDirectorBus();
    const names = bus.manifest(authenticated).map((entry) => entry.name);

    // The director bus is scoped to the camera vocabulary the model directs with.
    expect([...names].sort()).toEqual([
      "studio.video.mode.set",
      "studio.video.orbit",
      "studio.video.plan.get",
      "studio.video.shot.add",
      "studio.video.shot.addHold",
      "studio.video.shot.remove",
      "studio.video.shot.set",
    ]);
  });

  it("excludes the wizard-shell, preview/record, and download verbs", () => {
    const bus = createVideoDirectorBus();
    const names = new Set(bus.manifest(authenticated).map((entry) => entry.name));

    // The director directs the camera; it never opens/closes the wizard, drives
    // the preview transport, or saves a file: those stay user-driven.
    for (const excluded of [
      "studio.video.open",
      "studio.video.close",
      "studio.video.step.set",
      "studio.video.duration.set",
      "studio.video.output.set",
      "studio.video.preview.start",
      "studio.video.record",
      "studio.video.download",
    ]) {
      expect(names.has(excluded)).toBe(false);
    }
  });

  it("carries no tool outside the studio.video namespace", () => {
    const bus = createVideoDirectorBus();
    const names = bus.manifest(authenticated).map((entry) => entry.name);

    // Every advertised verb is a studio.video.* tool: the model cannot reach an
    // itinerary or map edit through this bus.
    for (const name of names) {
      expect(name.startsWith("studio.video.")).toBe(true);
    }
  });
});

describe("videoDirectorRegistry", () => {
  it("names exactly the camera vocabulary", () => {
    // The registry is what the bus, the typed dispatch, and the wire manifest are
    // all derived from, so widening the director's reach shows up as a diff on
    // this list rather than as one more entry nobody reads.
    expect(Object.keys(videoDirectorRegistry).sort()).toEqual([
      "studio.video.mode.set",
      "studio.video.orbit",
      "studio.video.plan.get",
      "studio.video.shot.add",
      "studio.video.shot.addHold",
      "studio.video.shot.remove",
      "studio.video.shot.set",
    ]);
  });

  it("holds only tools the studio registry also holds", () => {
    // The director is a SCOPED view of the studio tool set, never a parallel one:
    // each verb it advertises is the same tool object a studio click dispatches,
    // so a tool renamed or dropped from the studio cannot survive here.
    const handlers = createStudioHandlers();

    for (const [name, tool] of Object.entries(videoDirectorRegistry)) {
      expect(Object.hasOwn(handlers, name), `${name} must be a studio tool`).toBe(true);
      expect(tool.name).toBe(name);
    }
  });

  it("refuses a dispatch for a tool it never registered", async () => {
    const bus = createVideoDirectorBus();

    // The compile-time half, stated as the claim rather than as a suppression. The director
    // bus is typed to its OWN registry, so an ordinary studio verb is not a name it can be
    // dispatched with, and a suppression here would say only that the line failed to
    // compile, which is also what a renamed `dispatch` would say.
    //
    // The control is the pair: `studio.video.orbit` is a director verb and
    // `studio.itinerary.update` is a studio verb that is not, so an empty registry cannot
    // refute the second while reading like a registry that was scoped correctly.
    held<"studio.video.orbit" extends DirectorVerb ? true : false>(true);
    refuted<"studio.itinerary.update" extends DirectorVerb ? true : false>(false);

    // The runtime agrees with the compiler: the tool was never registered here. The cast is
    // what the probe above makes safe to write: it is the one call in this file that names a
    // verb the bus does not carry, and it is here to check the REFUSAL rather than the typing.
    const rejected = await bus.dispatch(
      makeCtx(),
      "studio.itinerary.update" as unknown as DirectorVerb,
      {} as never,
    );

    expect(rejected.ok).toBe(false);
    expect(rejected.ok ? undefined : rejected.code).toBe("unknown-tool");
  });

  it("answers each verb's own data through the scoped bus, as the studio's bus does", async () => {
    held<Same<DirectorAnswer<"studio.video.plan.get">, ToolResult<{ plan: CameraPlan }>>>(true);
    held<Same<DirectorAnswer<"studio.video.shot.addHold">, ToolResult<{ id: string }>>>(true);
    held<Same<DirectorAnswer<"studio.video.orbit">, ToolResult<undefined>>>(true);
    refuted<
      "plan" extends keyof Extract<DirectorAnswer<"studio.video.shot.add">, { ok: true }>["data"]
        ? true
        : false
    >(false);

    const bus = createVideoDirectorBus();
    const viewer = fakeViewer();
    viewer.setEntitlements("video-export", "video-organization-modes");
    const ctx: StudioToolContext = { ...makeCtx(), viewer };
    // The wizard's open is not a director verb, so the plan is put in the store directly.
    ctx.ui.getState().setVideoExport({
      itineraryId: "itin-1",
      plan: cameraPlanSchema.parse({ mode: "director" }),
      route: null,
      segmentId: null,
      status: { kind: "idle" },
      step: "camera",
    });

    const added = await bus.dispatch(ctx, "studio.video.shot.add", {
      at: 0.5,
      pitchDeg: 60,
      zoom: 14,
    });
    const read = await bus.dispatch(ctx, "studio.video.plan.get", {});

    // Each read compiles only where the director bus names its outputs.
    const id: string | undefined = added.ok ? added.data.id : undefined;
    const shots: string[] = read.ok ? read.data.plan.shots.map((shot) => shot.id) : [];

    expect(id).toBeTypeOf("string");
    expect(shots).toEqual([id]);
  });
});
