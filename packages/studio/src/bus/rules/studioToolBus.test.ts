import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { holds } from "../../../test/typeProbes.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioToolInputs, StudioToolOutputs } from "../contracts/studioTools.js";
import type { ToolBus } from "./bus.js";
import { createStudioHandlers } from "./handlerRegistry.js";
import { createStudioToolBus } from "./studioToolBus.js";

/**
 * The bus a headless host builds in one call: the studio's verbs, its recognizers and its
 * reserved namespaces, each held here as what a host gets without naming it.
 */

const context = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("createStudioToolBus", () => {
  it("registers every default handler when given none", () => {
    const bus = createStudioToolBus();

    expect(bus.registered().map((tool) => tool.name)).toEqual(Object.keys(createStudioHandlers()));
  });

  it("answers a studio verb typed by the studio's inputs and outputs", async () => {
    const bus = createStudioToolBus();
    holds<
      typeof bus extends ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>
        ? true
        : false
    >(true);

    const result = await bus.dispatch(context(), "studio.alert.dismiss", {});

    expect(result.ok).toBe(true);
  });

  it("keeps every studio verb on the bus: unregister takes none back", () => {
    const bus = createStudioToolBus();

    expect(bus.unregister("studio.alert.dismiss")).toBe(false);
    expect(bus.registered().some((tool) => tool.name === "studio.alert.dismiss")).toBe(true);
  });

  it("registers the handler map given in place of the defaults", async () => {
    const bus = createStudioToolBus({
      handlers: { "studio.alert.dismiss": () => ({ ok: true, summary: "host dismiss" }) },
    });

    expect(bus.registered().map((tool) => tool.name)).toEqual(["studio.alert.dismiss"]);
    const result = await bus.dispatch(context(), "studio.alert.dismiss", {});
    expect(result).toEqual({ ok: true, summary: "host dismiss" });
  });

  it("asks the studio's recognizers before a host's own", async () => {
    const bus = createStudioToolBus({
      handlers: {
        "studio.alert.dismiss": () => {
          throw Object.assign(new Error("stale revision"), { name: "RevisionConflictError" });
        },
        "studio.alert.show": () => {
          throw Object.assign(new Error("quota"), { name: "HostQuotaError" });
        },
      },
      recognizers: [() => "unavailable"],
    });

    const conflict = await bus.dispatch(context(), "studio.alert.dismiss", {});
    const hosted = await bus.dispatch(context(), "studio.alert.show", {
      level: "info",
      message: "quota",
    });

    expect(conflict.ok ? null : conflict.code).toBe("conflict");
    expect(hosted.ok ? null : hosted.code).toBe("unavailable");
  });

  it("keeps a host's own namespace on the bus beside the studio's", () => {
    const bus = createStudioToolBus({ reserved: ["acme"] });
    bus.register({
      capability: "authenticated",
      description: "Measure a route.",
      handler: () => ({ ok: true, summary: "measured" }),
      input: z.object({}),
      name: "acme.route.measure",
    });

    expect(bus.unregister("acme.route.measure")).toBe(false);
    expect(bus.unregister("studio.alert.dismiss")).toBe(false);
  });

  it("describes a tool by the playbook a host hands over", () => {
    const bus = createStudioToolBus({
      playbook: [{ description: "Dismiss the map's alert.", id: "studio.alert.dismiss" }],
    });

    const entry = bus
      .manifest(new Set<StudioCapability>(["authenticated", "editor", "embedding"]))
      .find((tool) => tool.name === "studio.alert.dismiss");

    expect(entry?.description).toBe("Dismiss the map's alert.");
  });
});
