import { describe, expect, it } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeStudioBus, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../rules/capabilities.js";
import type { StudioToolContext } from "../rules/context.js";
import { preferencesToolContracts } from "./preferences.js";

/**
 * What a viewer verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb it asks about, so a verb that starts answering data fails it
 * by name, where a suppression comment would pass for any error on its line. The handler suite
 * beside the handlers dispatches through the checking bus, which is where an answer that leaves
 * its schema is refused.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the viewer topic states a contract for. */
type ViewerVerb = keyof typeof preferencesToolContracts;

describe("what every viewer verb answers", () => {
  it("is no data: a reader that reaches for `data` reads undefined", () => {
    type Answer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.preferences.set">>>;

    // One verb left unstated would widen the union to `unknown`.
    expect(holds<Same<StudioToolOutputs[ViewerVerb], undefined>>(true)).toBe(true);
    expect(holds<Same<Answer, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Extract<Answer, { ok: true }>["data"], undefined>>(true)).toBe(true);
  });

  it("refuses a member, since the answer holds none", () => {
    type Data = StudioToolOutputs["studio.preferences.set"];

    // The merged preferences are read from the viewer seam, never from the answer.
    expect(holds<Data extends { length: string } ? true : false>(false)).toBe(false);
    expect(holds<Data extends object ? true : false>(false)).toBe(false);
  });

  it("states the one shared schema for no data", () => {
    expect(preferencesToolContracts["studio.preferences.set"].output).toBe(toolNoDataSchema);
  });

  it("answers a summary and nothing else through the bus", async () => {
    const ctx: StudioToolContext = {
      capabilities: new Set<StudioCapability>(["embedding"]),
      map: null,
      saveFile: inertStudioSaveFile,
      ui: createUiStore(),
      viewer: fakeViewer(),
    };

    const result = await studioToolBus().dispatch(ctx, "studio.preferences.set", {
      length: "imperial",
    });

    const data: undefined = result.ok ? result.data : undefined;

    expect(result.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
