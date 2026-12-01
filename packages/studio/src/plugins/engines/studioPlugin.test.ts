import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { ToolBus } from "../../bus/rules/bus.js";
import {
  type FakeStudioToolSink,
  fakeStudioToolContext,
  fakeStudioToolSink,
} from "../../testing/plugins.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioTool, StudioToolContext } from "../../viewer/rules/context.js";
import { RESERVED_PLUGIN_NAMESPACES } from "../contracts/ids.js";
import type { StudioPlugin, StudioSlotEntry } from "../contracts/plugin.js";
import { isStudioPluginError } from "../rules/errors.js";
import { StudioPluginEngine, type StudioPluginToolSink } from "./studioPlugin.js";

/**
 * The registry's contract, and most of it is about IDENTITY rather than contents.
 *
 * `at(slot)` is a `useSyncExternalStore` snapshot. Everything a React binding needs from it (no
 * infinite loop on an empty studio, no re-render of the map controls when a segment plugin
 * installs, no churn on a listener that reads during the callback) is a statement about which
 * array came back, not about what was in it. Those are the assertions that earn this file.
 *
 * The lifecycle half is the other reason: install → uninstall → install is the sequence that
 * rests on `ToolBus.unregister`, and it is asserted here rather than in the bus's own suite
 * because this is the object that drives it.
 */

const tool = (name: string): StudioTool => ({
  capability: "editor",
  description: "a plugin's own verb",
  handler: () => ({ ok: true, summary: "done" }),
  input: z.object({}),
  name,
});

const segmentPlugin = (overrides: Partial<StudioPlugin> = {}): StudioPlugin => ({
  contributions: [{ id: "send", label: "Send", run: () => {}, slot: "segment.menu" }],
  id: "acme.strava",
  ...overrides,
});

/**
 * Holds every task the registry queues on a microtask, so a case reads the fault a callback
 * threw where the runtime would raise it as an uncaught error.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A declaration as a manifest read from storage hands it over: no type stands behind it. */
const offTheWire = (text: string): StudioPlugin => JSON.parse(text) as StudioPlugin;

/**
 * A factory its author did not call, standing where a list takes a declaration. A caller with no
 * type checker writes it, so the cast is the case's subject.
 */
const notCalled = (factory: () => StudioPlugin): StudioPlugin => factory as unknown as StudioPlugin;

/** What a call threw, or undefined for one that returned. */
const thrownBy = (call: () => void): unknown => {
  try {
    call();
  } catch (error) {
    return error;
  }

  return undefined;
};

/** The defects of a refusal, or the value itself when it is no refusal of the package's. */
const defectsOf = (refusal: unknown): unknown =>
  isStudioPluginError(refusal) ? refusal.defects : refusal;

describe("the snapshot contract", () => {
  it("hands back the same array between changes", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    expect(registry.at("segment.menu")).toBe(registry.at("segment.menu"));
  });

  it("answers every empty slot with the SAME array", () => {
    // The load-bearing one. A snapshot getter that built a new value per call is an infinite
    // render loop, and the studio with no plugins installed (which is every studio by default)
    // is the case that would spin.
    const registry = new StudioPluginEngine();

    expect(registry.at("segment.menu")).toBe(registry.at("map.controls"));
    expect(registry.at("segment.menu")).toEqual([]);
  });

  it("leaves an untouched slot referentially identical across an install", () => {
    // What a memo keyed on one slot's array depends on: installing a `segment.menu` plugin must
    // not re-render the control rail.
    const registry = new StudioPluginEngine();
    const controls = registry.at("map.controls");

    registry.install(segmentPlugin());

    expect(registry.at("map.controls")).toBe(controls);
    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("restores the shared empty identity when the last contribution leaves", () => {
    // A slot that emptied has to be indistinguishable from one that was never filled, or a
    // consumer's `=== EMPTY` fast path stops working after the first uninstall.
    const registry = new StudioPluginEngine();
    const empty = registry.at("segment.menu");

    registry.install(segmentPlugin());
    registry.uninstall("acme.strava");

    expect(registry.at("segment.menu")).toBe(empty);
  });

  it("lets a listener reading `at` inside the callback already see the new list", () => {
    // The version is advanced and the index rebuilt BEFORE anything is notified, which is what
    // `useSyncExternalStore` requires: it re-reads the snapshot from inside the subscription.
    const registry = new StudioPluginEngine();
    let seen = -1;

    registry.subscribe(() => {
      seen = registry.at("segment.menu").length;
    });
    registry.install(segmentPlugin());

    expect(seen).toBe(1);
  });

  it("survives `subscribe` being called detached from the registry", () => {
    // `useSyncExternalStore(registry.subscribe, …)` passes the function, not the object. An
    // arrow property is the only spelling that survives that.
    const registry = new StudioPluginEngine();
    const { subscribe, version } = registry;
    const listener = vi.fn();

    const detach = subscribe(listener);
    registry.install(segmentPlugin());

    expect(listener).toHaveBeenCalledTimes(1);
    expect(version()).toBeGreaterThan(0);

    detach();
    registry.uninstall("acme.strava");

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does NOT resolve gates, because a gated snapshot could not be stable", () => {
    // A gate reads the tool context, which changes underneath this object with nothing to
    // notify it. So `at` is the store and `availableStudioContributions` is the render-time
    // filter, and this is the line that says which half does which.
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              gate: { capabilities: ["authenticated"] },
              id: "send",
              label: "Send",
              run: () => {},
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });

    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("sorts at mutation time, across plugins", () => {
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            { id: "late", label: "Late", order: 20, run: () => {}, slot: "segment.menu" },
          ],
          id: "acme.one",
        }),
        segmentPlugin({
          contributions: [
            { id: "early", label: "Early", order: 10, run: () => {}, slot: "segment.menu" },
          ],
          id: "acme.two",
        }),
      ],
    });

    expect(registry.at("segment.menu").map((entry) => entry.qualifiedId)).toEqual([
      "acme.two:early",
      "acme.one:late",
    ]);
  });

  it("qualifies every contribution id with its plugin", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    expect(registry.at("segment.menu")[0]).toMatchObject({
      pluginId: "acme.strava",
      qualifiedId: "acme.strava:send",
    });
  });
});

describe("the install lifecycle", () => {
  it("seeds at CONSTRUCTION, before anything can subscribe", () => {
    // What makes a plugin visible on a surface's first paint rather than after the host's first
    // effect: invisible in a test that flushes effects before asserting, and visible to a user
    // with a dropdown already open when the studio mounts.
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("registers a plugin's tools on the sink", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    expect(sink.names()).toEqual(["acme.strava.send"]);
    expect(registry.installed()).toHaveLength(1);
  });

  it("refuses a malformed plugin with every defect on the error", () => {
    const registry = new StudioPluginEngine();

    try {
      registry.install(segmentPlugin({ id: "strava" }));
      expect.unreachable("a malformed id must refuse the install");
    } catch (error) {
      expect(isStudioPluginError(error)).toBe(true);
      expect((error as { defects: { code: string }[] }).defects.map((d) => d.code)).toEqual([
        "plugin_id_invalid",
      ]);
    }
  });

  it.each([
    ["null", "null"],
    ["a number", "5"],
    ["a list", "[]"],
    ["text", '"acme.strava"'],
  ])(
    "refuses a declaration that is %s with the defect list, and never a TypeError",
    (_title, text) => {
      // The validation is total over what a wire can hold, and the registry reads nothing of a
      // declaration before it: a manifest that is no object is refused as one with no id.
      const registry = new StudioPluginEngine();

      const refusal = thrownBy(() => {
        registry.install(offTheWire(text));
      });

      expect(defectsOf(refusal)).toEqual([{ code: "plugin_id_invalid", pluginId: "" }]);
      expect(registry.installed()).toEqual([]);
    },
  );

  it("refuses a seed that is no object with the defect of a declaration that states no id", () => {
    // With no reporter the construction throws it, as it throws any refused seed. With one it
    // is handed to nobody, since a reporter is handed a declaration and this is none.
    const refused: unknown[] = [];
    const surfaced = surfacedFaults();

    const registry = new StudioPluginEngine({
      install: [offTheWire("null"), segmentPlugin()],
      onRefused: (error) => refused.push(defectsOf(error)),
    });

    expect(refused).toEqual([]);
    expect(surfaced).toEqual([]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
    expect(
      defectsOf(thrownBy(() => new StudioPluginEngine({ install: [offTheWire("null")] }))),
    ).toEqual([{ code: "plugin_id_invalid", pluginId: "" }]);
  });

  it("refuses a plugin whose tool is named as its id and a dot, and registers nothing", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({ tools: sink });

    try {
      registry.install(segmentPlugin({ tools: { "acme.strava.": tool("acme.strava.") } }));
      expect.unreachable("a tool name that ends at the prefix must refuse the install");
    } catch (error) {
      expect(isStudioPluginError(error) ? error.defects : []).toEqual([
        { code: "tool_name_empty", pluginId: "acme.strava", subject: "acme.strava." },
      ]);
    }

    expect(sink.names()).toEqual([]);
    expect(registry.installed()).toEqual([]);
  });

  it("registers no tool and touches no slot when the install is refused", () => {
    // Atomicity, stated as the two things a failed install must not have done.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({ tools: sink });
    const before = registry.at("segment.menu");

    expect(() =>
      registry.install(
        segmentPlugin({ id: "strava", tools: { "strava.send": tool("strava.send") } }),
      ),
    ).toThrow();

    expect(sink.names()).toEqual([]);
    expect(registry.at("segment.menu")).toBe(before);
    expect(registry.installed()).toEqual([]);
  });

  it("leaves ZERO registered when the sink throws on the second of three tools", () => {
    // The rollback arm. A partially registered plugin is worse than a refused one: its verbs are
    // on the bus and its menu items are not, so the model can call something the user cannot see.
    const sink = fakeStudioToolSink();
    sink.failOn("acme.strava.two");
    const registry = new StudioPluginEngine({ tools: sink });

    expect(() =>
      registry.install(
        segmentPlugin({
          tools: {
            "acme.strava.one": tool("acme.strava.one"),
            "acme.strava.three": tool("acme.strava.three"),
            "acme.strava.two": tool("acme.strava.two"),
          },
        }),
      ),
    ).toThrow();

    expect(sink.names()).toEqual([]);
    expect(registry.installed()).toEqual([]);
  });

  it("takes a plugin's tools back on uninstall", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    expect(registry.uninstall("acme.strava")).toBe(true);
    expect(sink.names()).toEqual([]);
    expect(registry.at("segment.menu")).toEqual([]);
  });

  it("never takes a studio verb down with it", () => {
    // The registry unregisters only the names IT registered, tracked as they are registered
    // rather than recomputed from the declaration, so a plugin cannot remove a verb it never
    // brought, whatever its declaration says by the time it is uninstalled.
    const sink = fakeStudioToolSink();
    sink.register(tool("studio.itinerary.export"));
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.uninstall("acme.strava");

    expect(sink.names()).toEqual(["studio.itinerary.export"]);
    expect(sink.unregistered).toEqual(["acme.strava.send"]);
  });

  it("reports rather than throws when the plugin was never installed", () => {
    expect(new StudioPluginEngine().uninstall("acme.nothing")).toBe(false);
  });

  it("installs the same plugin again after an uninstall", () => {
    // THE test that fails without `ToolBus.unregister`. Without it the second install throws on
    // the tool names the first one left on the bus, making every runtime plugin a one-way door.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({ tools: sink });
    const declaration = segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } });

    registry.install(declaration);
    registry.uninstall("acme.strava");

    expect(() => registry.install(declaration)).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.send"]);
    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("dispose leaves an EMPTY registry rather than a poisoned one", () => {
    // Installing after a dispose has to work: React's StrictMode runs an effect's cleanup
    // between two runs of the effect itself.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({ install: [segmentPlugin()], tools: sink });

    registry.dispose();

    expect(registry.installed()).toEqual([]);
    expect(() => registry.install(segmentPlugin())).not.toThrow();
  });
});

describe("reconciling against a declared list", () => {
  it("notifies ZERO times when the id set and the references are unchanged", () => {
    const declaration = segmentPlugin();
    const registry = new StudioPluginEngine({ install: [declaration] });
    const listener = vi.fn();
    registry.subscribe(listener);

    registry.sync([declaration]);

    expect(listener).not.toHaveBeenCalled();
  });

  it("installs what is new and uninstalls what is gone, notifying once", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    const listener = vi.fn();
    registry.subscribe(listener);

    registry.sync([segmentPlugin({ id: "acme.other" }), segmentPlugin({ id: "acme.third" })]);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.other", "acme.third"]);
  });

  it("replaces the stored declaration when the reference changed under one id", () => {
    // The departure from a pure by-id reconciliation, and the trap it exists for: a host that
    // changes language and passes new labels under the same ids would otherwise see nothing
    // change.
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    registry.sync([
      segmentPlugin({
        contributions: [{ id: "send", label: "Envoyer", run: () => {}, slot: "segment.menu" }],
      }),
    ]);

    expect(registry.at("segment.menu")[0]?.label).toBe("Envoyer");
  });

  it("keeps a plugin's tools registered across a replacement that did not change them", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.sync([
      segmentPlugin({
        contributions: [{ id: "send", label: "Envoyer", run: () => {}, slot: "segment.menu" }],
        tools: { "acme.strava.send": tool("acme.strava.send") },
      }),
    ]);

    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  it("empties the registry when handed an empty list", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    registry.sync([]);

    expect(registry.installed()).toEqual([]);
    expect(registry.at("segment.menu")).toEqual([]);
  });
});

describe("running a contribution's verb", () => {
  const entryFor = (registry: StudioPluginEngine<unknown>) => {
    const entry = registry.at("segment.menu")[0];
    if (entry === undefined) {
      throw new Error("the fixture installs one segment contribution");
    }

    return entry as StudioSlotEntry<"segment.menu">;
  };

  const target = { itineraryId: "itin-1", segmentId: "seg-1" } as const;

  it("reports `ran`, and hands the verb the context and the target", async () => {
    const run = vi.fn();
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [{ id: "send", label: "Send", run, slot: "segment.menu" }],
        }),
      ],
    });
    const ctx = fakeStudioToolContext();

    await expect(registry.run(entryFor(registry), ctx, target)).resolves.toBe("ran");
    expect(run).toHaveBeenCalledWith(ctx, target);
  });

  it("awaits a promise the verb returns", async () => {
    let settled = false;
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              id: "send",
              label: "Send",
              run: async () => {
                await Promise.resolve();
                settled = true;
              },
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });

    await registry.run(entryFor(registry), fakeStudioToolContext(), target);

    expect(settled).toBe(true);
  });

  it("reports `threw` and never rejects", async () => {
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              id: "send",
              label: "Send",
              run: () => {
                throw new Error("the plugin's own failure");
              },
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });

    await expect(registry.run(entryFor(registry), fakeStudioToolContext(), target)).resolves.toBe(
      "threw",
    );
  });

  it("reports `threw` for a rejected promise too", async () => {
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              id: "send",
              label: "Send",
              run: () => Promise.reject(new Error("no")),
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });

    await expect(registry.run(entryFor(registry), fakeStudioToolContext(), target)).resolves.toBe(
      "threw",
    );
  });

  it("reports `gated` when the gate no longer passes", async () => {
    // A menu can outlive the entitlement that opened it, so the gate is re-checked at the click
    // rather than trusted from the render.
    const viewer = fakeViewer();
    viewer.setEntitlements("video-export");
    const run = vi.fn();
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              gate: { entitlements: ["video-export"] },
              id: "send",
              label: "Send",
              run,
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });
    const ctx = fakeStudioToolContext({ viewer });

    await expect(registry.run(entryFor(registry), ctx, target)).resolves.toBe("ran");

    viewer.setEntitlements();

    await expect(registry.run(entryFor(registry), ctx, target)).resolves.toBe("gated");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("reports `inert` for a view with no verb", async () => {
    const registry = new StudioPluginEngine<string>({
      install: [
        {
          contributions: [{ id: "band", slot: "segment.menu", view: "<a custom row/>" }],
          id: "acme.avalanche",
        },
      ],
    });
    const entry = registry.at("segment.menu")[0];

    await expect(
      registry.run(
        entry as StudioSlotEntry<"segment.menu", string>,
        fakeStudioToolContext(),
        target,
      ),
    ).resolves.toBe("inert");
  });

  it("reports `unknown` once the plugin has been uninstalled", async () => {
    const run = vi.fn();
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [{ id: "send", label: "Send", run, slot: "segment.menu" }],
        }),
      ],
    });
    const entry = entryFor(registry);

    registry.uninstall("acme.strava");

    await expect(registry.run(entry, fakeStudioToolContext(), target)).resolves.toBe("unknown");
    expect(run).not.toHaveBeenCalled();
  });

  it("reports every outcome to an observer, with a latency", async () => {
    const events: { outcome: string; qualifiedId: string }[] = [];
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    registry.observe((event) => {
      events.push({ outcome: event.outcome, qualifiedId: event.qualifiedId });
      expect(event.latencyMs).toBeGreaterThanOrEqual(0);
      expect(event.slot).toBe("segment.menu");
    });

    await registry.run(entryFor(registry), fakeStudioToolContext(), target);

    expect(events).toEqual([{ outcome: "ran", qualifiedId: "acme.strava:send" }]);
  });

  it("hands the thrown value to the caller's reporter, beside the outcome", async () => {
    // How a binding gets the error to a host seam next to the contribution it came from: the
    // outcome alone cannot carry one, and an observer is registered per registry rather than
    // per call.
    const failure = new Error("the plugin's own failure");
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              id: "send",
              label: "Send",
              run: () => {
                throw failure;
              },
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });
    const reported: unknown[] = [];

    await expect(
      registry.run(entryFor(registry), fakeStudioToolContext(), target, (error) =>
        reported.push(error),
      ),
    ).resolves.toBe("threw");
    expect(reported).toEqual([failure]);
  });

  it("does not call the reporter when nothing threw", async () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    const onError = vi.fn();

    await registry.run(entryFor(registry), fakeStudioToolContext(), target, onError);

    expect(onError).not.toHaveBeenCalled();
  });

  it("still resolves when the reporter itself throws", async () => {
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              id: "send",
              label: "Send",
              run: () => {
                throw new Error("the plugin's own failure");
              },
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });

    const surfaced = surfacedFaults();
    const fault = new Error("and the host's reporter is down too");

    await expect(
      registry.run(entryFor(registry), fakeStudioToolContext(), target, () => {
        throw fault;
      }),
    ).resolves.toBe("threw");

    // The reporter's own fault is the host's defect: it changes no outcome and is hidden from
    // nobody, so it reaches the program as an uncaught error of its own.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("carries the thrown value on the event", async () => {
    const failure = new Error("the plugin's own failure");
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [
            {
              id: "send",
              label: "Send",
              run: () => {
                throw failure;
              },
              slot: "segment.menu",
            },
          ],
        }),
      ],
    });
    const seen: unknown[] = [];
    registry.observe((event) => seen.push(event.error));

    await registry.run(entryFor(registry), fakeStudioToolContext(), target);

    expect(seen).toEqual([failure]);
  });

  it("is unchanged by an observer that throws", async () => {
    // A telemetry sink must never change what a plugin's verb did: the same stance the bus
    // takes for its own observers.
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    const surfaced = surfacedFaults();
    const fault = new Error("the host's telemetry is down");
    const after = vi.fn();
    registry.observe(() => {
      throw fault;
    });
    registry.observe(after);

    await expect(registry.run(entryFor(registry), fakeStudioToolContext(), target)).resolves.toBe(
      "ran",
    );

    // Every observer hears the run, and the fault of the one that threw is surfaced apart.
    expect(after).toHaveBeenCalledTimes(1);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

describe("the type parameter this package never binds", () => {
  it("lets a tools-only plugin install into a registry whose view type is bound", () => {
    // `TView` appears only in OUTPUT position, which is what keeps `StudioPlugin<never>`
    // assignable to `StudioPlugin<SomeView>`. Moving it into a parameter makes the two types
    // unrelated and takes a port's first milestone with it.
    const toolsOnly: StudioPlugin = {
      id: "acme.headless",
      tools: { "acme.headless.ping": tool("acme.headless.ping") },
    };
    const registry = new StudioPluginEngine<string>({ install: [toolsOnly] });

    expect(registry.installed()).toHaveLength(1);
  });

  it("registers a tools-only plugin's verbs and contributes nothing anywhere", () => {
    // A port's first milestone, and a render-free consumer's whole use of this entry: verbs on
    // the bus, nothing on any surface.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [
        { id: "acme.headless", tools: { "acme.headless.ping": tool("acme.headless.ping") } },
      ],
      tools: sink,
    });

    expect(sink.names()).toEqual(["acme.headless.ping"]);
    expect(registry.at("segment.menu")).toBe(registry.at("map.controls"));
  });
});

/** The one segment contribution the fixture installs, as the registry holds it. */
const segmentEntry = (registry: StudioPluginEngine<unknown>): StudioSlotEntry<"segment.menu"> => {
  const entry = registry.at("segment.menu")[0];
  if (entry === undefined) {
    throw new Error("the fixture installs one segment contribution");
  }

  return entry as StudioSlotEntry<"segment.menu">;
};

const segmentTarget = { itineraryId: "itin-1", segmentId: "seg-1" } as const;

describe("what a reconciliation OWNS", () => {
  it("leaves an imperatively installed plugin alone", () => {
    // The two install paths compose rather than competing, which is what the host's prop
    // promises: a settings screen that enables a plugin and a declared array are two
    // authorities, and a `sync` that dropped every id absent from ITS list would silently
    // uninstall the other's the moment the array's identity changed.
    const registry = new StudioPluginEngine();
    registry.install(segmentPlugin({ id: "acme.from-settings" }));

    registry.sync([segmentPlugin({ id: "acme.declared" })]);

    expect(
      registry
        .installed()
        .map((plugin) => plugin.id)
        .sort(),
    ).toEqual(["acme.declared", "acme.from-settings"]);
  });

  it("takes back what a CONSTRUCTOR seed installed, because that is the same declared list", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    registry.sync([]);

    expect(registry.installed()).toEqual([]);
  });

  it("takes ownership of an id a declaration names, even one installed imperatively first", () => {
    // The composition has to resolve somewhere, and the declaration is the authority that can
    // still see the id: a host who lists it is asking for it to track the list from then on.
    const registry = new StudioPluginEngine();
    registry.install(segmentPlugin());

    registry.sync([segmentPlugin()]);
    registry.sync([]);

    expect(registry.installed()).toEqual([]);
  });

  it("does not advance the version on a no-op sync", () => {
    // The scalar a consumer subscribes to for "anything changed". A reconciliation that moved it
    // without changing anything would re-render every surface reading it on every host render.
    const declaration = segmentPlugin();
    const registry = new StudioPluginEngine({ install: [declaration] });
    const before = registry.version();

    registry.sync([declaration]);

    expect(registry.version()).toBe(before);
  });

  it("reconciles a duplicated id once rather than replacing it with itself", () => {
    const first = segmentPlugin();
    const second = segmentPlugin();
    const registry = new StudioPluginEngine();
    const listener = vi.fn();
    registry.subscribe(listener);

    registry.sync([first, second]);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("re-registers a replacement's tools when the names changed", () => {
    // The unchanged-names case is covered above. This is the other half: a plugin that renamed
    // its verb has to leave the old name behind, or the bus keeps offering one nothing answers.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.sync([segmentPlugin({ tools: { "acme.strava.push": tool("acme.strava.push") } })]);

    expect(sink.names()).toEqual(["acme.strava.push"]);
    expect(sink.unregistered).toContain("acme.strava.send");
  });
});

describe("a refusal the caller asked to hear about", () => {
  const malformed: StudioPlugin = { contributions: [], id: "nope" };

  it("throws with no reporter, as the direct API always has", () => {
    const registry = new StudioPluginEngine();

    expect(() => {
      registry.sync([malformed]);
    }).toThrow();
  });

  it("applies every declaration it can before it throws, wherever the refused one stands", () => {
    for (const declared of [
      [malformed, segmentPlugin()],
      [segmentPlugin(), malformed],
    ]) {
      const registry = new StudioPluginEngine();
      const listener = vi.fn();
      registry.subscribe(listener);

      expect(() => {
        registry.sync(declared);
      }).toThrow(expect.objectContaining({ name: "StudioPluginError" }));

      expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
      expect(listener).toHaveBeenCalledTimes(1);
    }
  });

  it("throws the first refusal of several, once the list is through", () => {
    const registry = new StudioPluginEngine();
    const second: StudioPlugin = { contributions: [], id: "nope-too" };

    try {
      registry.sync([malformed, second, segmentPlugin()]);
      expect.unreachable("a refused declaration with no reporter throws");
    } catch (error) {
      expect(
        isStudioPluginError(error) ? error.defects.map((defect) => defect.pluginId) : [],
      ).toEqual(["nope"]);
    }

    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("tells subscribers of a replacement the sink refused, before it throws", () => {
    // The incumbent is dropped before the replacement's tools are offered to the sink, so a
    // refusal there empties a slot. The subscribers hear of it whether or not a reporter does.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });
    const listener = vi.fn();
    registry.subscribe(listener);
    sink.failOn("acme.strava.push");

    expect(() => {
      registry.sync([segmentPlugin({ tools: { "acme.strava.push": tool("acme.strava.push") } })]);
    }).toThrow("refused acme.strava.push");

    expect(registry.installed()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("leaves the sink as it found it when a seed is refused with no reporter", () => {
    // Nothing holds a registry whose constructor threw, so nothing could take the earlier
    // seeds' tools back afterwards, and the next construction over the sink would be refused.
    const sink = fakeStudioToolSink();
    const seed = segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } });

    expect(() => new StudioPluginEngine({ install: [seed, malformed], tools: sink })).toThrow(
      expect.objectContaining({ name: "StudioPluginError" }),
    );
    expect(sink.names()).toEqual([]);

    expect(() => new StudioPluginEngine({ install: [seed], tools: sink })).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  it("reports and SKIPS with one, leaving every other declaration installed", () => {
    // The React case: `sync` runs in a layout effect, and a throw there unmounts the studio over
    // one malformed plugin. A missing item is a smaller failure than a missing editor.
    const registry = new StudioPluginEngine();
    const refused: string[] = [];

    registry.sync([malformed, segmentPlugin()], (error, plugin) => {
      refused.push(plugin.id);
      expect(isStudioPluginError(error)).toBe(true);
    });

    expect(refused).toEqual(["nope"]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("surfaces the fault of a reporter that throws, and still applies the rest of the list", () => {
    const registry = new StudioPluginEngine();
    const surfaced = surfacedFaults();
    const fault = new Error("the host's reporter is down");

    expect(() => {
      registry.sync([malformed, segmentPlugin()], () => {
        throw fault;
      });
    }).not.toThrow();

    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("hands a member of the list that is no object to no reporter, and surfaces its refusal", () => {
    // A reporter is handed a declaration and nothing else, so it reads `plugin.id` with no
    // narrowing of its own. A member that is no object states nothing a reporter could name:
    // its refusal reaches the program as an uncaught error on a microtask, and never leaves
    // through the list, since the caller reconciles inside a render tree.
    const refused: string[] = [];
    const surfaced = surfacedFaults();
    const registry = new StudioPluginEngine();
    const listener = vi.fn();
    registry.subscribe(listener);

    expect(() => {
      registry.sync(
        [offTheWire("null"), segmentPlugin(), offTheWire('"acme.strava"'), malformed],
        (_error, plugin) => refused.push(plugin.id),
      );
    }).not.toThrow();

    expect(refused).toEqual(["nope"]);
    expect(surfaced.map((task) => defectsOf(thrownBy(task)))).toEqual([
      [{ code: "plugin_id_invalid", pluginId: "" }],
      [{ code: "plugin_id_invalid", pluginId: "" }],
    ]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("queues nothing for a seed that is no object, and surfaces it at the first reconciliation", () => {
    // A binding seeds inside a render, where a queued throw would fire for a render its
    // framework discards and for a server's. The reconciliation of the same list runs once the
    // binding has committed, and is where the refusal is surfaced, once.
    const refused: string[] = [];
    const surfaced = surfacedFaults();
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const declared = [offTheWire("null"), segmentPlugin(), malformed];
    const registry = new StudioPluginEngine({ install: declared, onRefused: report });

    expect(refused).toEqual(["nope"]);
    expect(surfaced).toEqual([]);

    registry.sync(declared, report);
    registry.sync(declared, report);

    expect(refused).toEqual(["nope"]);
    expect(surfaced.map((task) => defectsOf(thrownBy(task)))).toEqual([
      [{ code: "plugin_id_invalid", pluginId: "" }],
    ]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("throws the refusal of a declaration that is no object once the list is through, with no reporter", () => {
    const registry = new StudioPluginEngine();

    const refusal = thrownBy(() => {
      registry.sync([offTheWire("null"), segmentPlugin()]);
    });

    expect(defectsOf(refusal)).toEqual([{ code: "plugin_id_invalid", pluginId: "" }]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("carries every defect on the reported error", () => {
    const registry = new StudioPluginEngine();
    const codes: string[] = [];

    registry.sync(
      [{ contributions: [{ id: "Bad Id", slot: "segment.menu" }], id: "nope" }],
      (error) => {
        if (isStudioPluginError(error)) {
          codes.push(...error.defects.map((defect) => defect.code));
        }
      },
    );

    expect(codes.sort()).toEqual([
      "contribution_empty",
      "contribution_id_invalid",
      "plugin_id_invalid",
    ]);
  });

  it("reports a refused SEED at construction rather than throwing out of the constructor", () => {
    const refused: string[] = [];
    const registry = new StudioPluginEngine({
      install: [malformed, segmentPlugin()],
      onRefused: (_error, plugin) => refused.push(plugin.id),
    });

    expect(refused).toEqual(["nope"]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("keeps the incumbent when a REPLACEMENT is refused", () => {
    // `sync` replaces by dropping and re-adopting, so a replacement validated after the drop
    // would cost the host a working plugin: the one outcome neither reporting nor throwing can
    // put right. The replacement is validated while the incumbent is still installed.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.sync(
      [
        segmentPlugin({
          contributions: [{ id: "Send It", label: "Send", run: () => {}, slot: "segment.menu" }],
          tools: { "acme.strava.send": tool("acme.strava.send") },
        }),
      ],
      () => {},
    );

    expect(registry.at("segment.menu")).toHaveLength(1);
    expect(registry.at("segment.menu")[0]?.id).toBe("send");
    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  it("validates a replacement against a scope its own incumbent is out of", () => {
    // The corollary: re-declaring the same id with the same tool names is the NORMAL case (a
    // host re-localizing their labels), and it must not read as `plugin_id_taken` plus one
    // `tool_name_taken` per verb.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.sync([
      segmentPlugin({
        contributions: [{ id: "send", label: "Envoyer", run: () => {}, slot: "segment.menu" }],
        tools: { "acme.strava.send": tool("acme.strava.send") },
      }),
    ]);

    expect(registry.at("segment.menu")[0]?.label).toBe("Envoyer");
  });
});

describe("how often a refusal is reported", () => {
  const malformed: StudioPlugin = { contributions: [], id: "nope" };

  it("reports a declaration the seed refused once, however often the list is reconciled", () => {
    // A host seeds the registry in its first render and reconciles the same list in an effect,
    // then again whenever it restates the list. One malformed declaration is one report.
    const refused: string[] = [];
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const declared = [malformed, segmentPlugin()];
    const registry = new StudioPluginEngine({ install: declared, onRefused: report });

    registry.sync(declared, report);
    registry.sync([...declared], report);
    // Restated as another object under the same id, as a list written inline is.
    registry.sync([{ ...malformed }, declared[1] ?? segmentPlugin()], report);

    expect(refused).toEqual(["nope"]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("reports a refusal again once the list stopped stating it and states it again", () => {
    const refused: string[] = [];
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const registry = new StudioPluginEngine();

    registry.sync([malformed], report);
    registry.sync([], report);
    registry.sync([malformed], report);

    expect(refused).toEqual(["nope", "nope"]);
  });

  it("reports a declaration again when it is refused for another reason", () => {
    const codes: string[][] = [];
    const report = (error: unknown): void => {
      codes.push(isStudioPluginError(error) ? error.defects.map((defect) => defect.code) : []);
    };
    const registry = new StudioPluginEngine();

    registry.sync([malformed], report);
    registry.sync(
      [{ ...malformed, contributions: [{ id: "Bad Id", slot: "segment.menu" }] }],
      report,
    );

    expect(codes.map((round) => [...round].sort())).toEqual([
      ["plugin_id_invalid"],
      ["contribution_empty", "contribution_id_invalid", "plugin_id_invalid"],
    ]);
  });

  it("surfaces a member that is no object once while the list goes on stating it", () => {
    const surfaced = surfacedFaults();
    const registry = new StudioPluginEngine();
    const report = (): void => {};

    registry.sync([offTheWire("null"), segmentPlugin()], report);
    registry.sync([offTheWire("null"), segmentPlugin()], report);

    expect(surfaced).toHaveLength(1);

    registry.sync([segmentPlugin()], report);
    registry.sync([offTheWire("null"), segmentPlugin()], report);

    expect(surfaced).toHaveLength(2);
  });

  it("surfaces each member of a list written inline once, a function among them", () => {
    // A host that writes its list inline states it anew on every render: the seed, then one
    // reconciliation a render. A factory nobody called is a function, and another each time.
    const surfaced = surfacedFaults();
    const strava = segmentPlugin();
    const inline = (): readonly StudioPlugin[] => [
      offTheWire("null"),
      strava,
      offTheWire('"acme.typo"'),
      notCalled(() => strava),
    ];
    const report = (): void => {};
    const registry = new StudioPluginEngine({ install: inline(), onRefused: report });

    registry.sync(inline(), report);
    registry.sync(inline(), report);
    registry.sync(inline(), report);

    // One for the null, one for the text and one for the function.
    expect(surfaced.map((task) => defectsOf(thrownBy(task)))).toEqual([
      [{ code: "plugin_id_invalid", pluginId: "" }],
      [{ code: "plugin_id_invalid", pluginId: "" }],
      [{ code: "plugin_id_invalid", pluginId: "" }],
    ]);
    expect(registry.installed()).toEqual([strava]);
  });

  it("reports a declaration that states no id once, while a list written inline restates it", () => {
    const refused: unknown[] = [];
    const report = (error: unknown): void => {
      refused.push(error);
    };
    const registry = new StudioPluginEngine({
      install: [offTheWire('{"contributions":[]}')],
      onRefused: report,
    });

    registry.sync([offTheWire('{"contributions":[]}')], report);
    registry.sync([offTheWire('{"contributions":[]}')], report);

    expect(refused).toHaveLength(1);

    // Another declaration that states no id is told apart by the words of its refusal.
    registry.sync(
      [
        offTheWire('{"contributions":[]}'),
        offTheWire('{"contributions":[{"id":"Bad Id","slot":"segment.menu"}]}'),
      ],
      report,
    );

    expect(refused).toHaveLength(2);
  });

  it("reports a plugin a bus refused at the attach once, whatever the reconciliation calls it", () => {
    // The bus holds the name for its owner. The attach is refused in the bus's own words, and
    // the reconciliation after it refuses the declaration it meets anew at the validation, as a
    // name that is taken: one fact, worded by the sink and then by the registry, and one report.
    const refused: string[] = [];
    const report = (error: unknown, plugin: StudioPlugin): void => {
      refused.push(`${plugin.id}: ${isStudioPluginError(error) ? "defects" : "the sink's own"}`);
    };
    const bus = new ToolBus<StudioToolContext>();
    bus.register(tool("acme.strava.send"));
    const declared = [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })];
    const registry = new StudioPluginEngine({ install: declared, onRefused: report });

    registry.attachTools(bus, report);
    registry.sync(declared, report);
    registry.sync(declared, report);

    expect(refused).toEqual(["acme.strava: the sink's own"]);
    expect(registry.installed()).toEqual([]);

    // Once the list stopped stating the plugin, its refusal is a new one.
    registry.sync([], report);
    registry.sync(declared, report);

    expect(refused).toEqual(["acme.strava: the sink's own", "acme.strava: defects"]);
  });

  it("holds no refusal of an attach against a plugin no declared list states", () => {
    // An install a caller asked for is no member of a declared list. The attach that refuses it
    // says so, and a list that states the id afterwards is told of its own refusal.
    const refused: string[] = [];
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const bus = new ToolBus<StudioToolContext>();
    bus.register(tool("acme.strava.send"));
    const plugin = segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } });
    const registry = new StudioPluginEngine();
    registry.install(plugin);

    registry.attachTools(bus, report);
    registry.sync([plugin], report);

    expect(refused).toEqual(["acme.strava", "acme.strava"]);
  });

  it("reports a plugin a sink refused once, while the list goes on stating it", () => {
    // The attach takes the plugin's install back and reports it. The list still states it, so
    // each reconciliation offers it to the sink again, and the sink refuses it again.
    const refused: string[] = [];
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const sink = fakeStudioToolSink();
    const declared = [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })];
    const registry = new StudioPluginEngine({ install: declared, onRefused: report });
    sink.failOn("acme.strava.send");

    registry.attachTools(sink, report);
    registry.sync(declared, report);
    registry.sync(declared, report);

    expect(refused).toEqual(["acme.strava"]);

    // The sink takes it at last, and a later refusal is a new one.
    sink.failOn(null);
    registry.sync(declared, report);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);

    sink.failOn("acme.strava.push");
    registry.sync(
      [segmentPlugin({ tools: { "acme.strava.push": tool("acme.strava.push") } })],
      report,
    );
    expect(refused).toEqual(["acme.strava", "acme.strava"]);
  });

  it("tells a list of its refusals again once the engine was disposed", () => {
    // A disposed engine is an empty one: the list its next holder declares is stated for the
    // first time, and that holder was told of nothing.
    const refused: string[] = [];
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const registry = new StudioPluginEngine({ install: [malformed], onRefused: report });

    registry.dispose();
    registry.sync([malformed], report);

    expect(refused).toEqual(["nope", "nope"]);
  });

  it("throws at every reconciliation with no reporter, since each call is asked for by its caller", () => {
    const registry = new StudioPluginEngine();

    for (const _round of [1, 2]) {
      expect(() => {
        registry.sync([malformed]);
      }).toThrow(expect.objectContaining({ name: "StudioPluginError" }));
    }
  });
});

describe("the tool sink as a LIFETIME", () => {
  it("moves every installed plugin's tools onto a sink attached later", () => {
    // The host's case exactly: the registry is constructed during render, where registering onto
    // a bus would be a side effect, and the bus arrives in a layout effect.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
    });

    registry.attachTools(sink);

    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  it("moves them again when the sink is REPLACED, leaving nothing on the old one", () => {
    // A React host rebuilds its bus whenever its handlers, grants or confirm gate move. A
    // registry holding the one it was constructed with would keep registering onto a dead bus.
    const first = fakeStudioToolSink();
    const second = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: first,
    });

    registry.attachTools(second);

    expect(first.names()).toEqual([]);
    expect(second.names()).toEqual(["acme.strava.send"]);
  });

  it("gives every name back on detach", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.attachTools(null);

    expect(sink.names()).toEqual([]);
    expect(registry.installed()).toHaveLength(1);
  });

  it("registers a plugin adopted while a sink is attached, on THAT sink", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine();
    registry.attachTools(sink);

    registry.sync([segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })]);

    expect(sink.names()).toEqual(["acme.strava.send"]);
  });

  /**
   * Two plugins that may both state one tool name: an id nested under another's, so the name
   * carries the prefix of each. The only defect of the second is then the name being taken.
   */
  const nested = {
    claimed: [
      { code: "tool_name_taken", pluginId: "acme.strava.pro", subject: "acme.strava.pro.send" },
    ],
    inner: (): StudioPlugin => ({
      id: "acme.strava.pro",
      tools: { "acme.strava.pro.send": tool("acme.strava.pro.send") },
    }),
    outer: (): StudioPlugin => ({
      id: "acme.strava",
      tools: { "acme.strava.pro.send": tool("acme.strava.pro.send") },
    }),
  };

  it("refuses a second plugin claiming a taken name even with NO sink attached", () => {
    // `toolNames` is ownership rather than registration state, which is what makes the collision
    // answerable while `attachTools` has yet to arrive.
    const registry = new StudioPluginEngine({ install: [nested.outer()] });

    const refusal = thrownBy(() => {
      registry.install(nested.inner());
    });

    expect(defectsOf(refusal)).toEqual(nested.claimed);
  });

  it("still refuses it once the sink has been detached", () => {
    // A detach takes the tools off the sink and leaves the names their plugins': a second
    // plugin claiming one is refused when it asks, and never when the next sink arrives.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({ install: [nested.outer()], tools: sink });

    registry.attachTools(null);
    const refusal = thrownBy(() => {
      registry.install(nested.inner());
    });

    expect(sink.names()).toEqual([]);
    expect(defectsOf(refusal)).toEqual(nested.claimed);

    const refused: string[] = [];
    const next = fakeStudioToolSink();
    registry.attachTools(next, (_error, plugin) => refused.push(plugin.id));

    expect(refused).toEqual([]);
    expect(next.names()).toEqual(["acme.strava.pro.send"]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("frees the names of a plugin the incoming sink refused, and takes nothing off that sink", () => {
    // The sink holds the name for somebody else. The plugin loses its install, its claim goes
    // with it, and the tool the sink holds is never asked back.
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({ install: [nested.outer()] });
    sink.register(tool("acme.strava.pro.send"));
    sink.failOn("acme.strava.pro.send");

    registry.attachTools(sink, () => {});

    expect(registry.installed()).toEqual([]);
    expect(sink.names()).toEqual(["acme.strava.pro.send"]);
    expect(sink.unregistered).toEqual([]);

    registry.attachTools(null);
    expect(() => {
      registry.install(nested.inner());
    }).not.toThrow();
  });

  it("uninstalls a plugin whose tools the new sink refuses, rather than half-installing it", () => {
    // Half-installed is the one state nothing downstream can see: the contributions are on the
    // menu and the verbs are on no bus, so the item is there and the co-pilot cannot reach it.
    const refused: string[] = [];
    const sink = fakeStudioToolSink();
    sink.failOn("acme.strava.send");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
    });

    registry.attachTools(sink, (_error, plugin) => refused.push(plugin.id));

    expect(refused).toEqual(["acme.strava"]);
    expect(registry.installed()).toEqual([]);
    expect(registry.at("segment.menu")).toEqual([]);
  });

  it("moves every other plugin's tools before it throws a refusal nobody was handed", () => {
    const sink = fakeStudioToolSink();
    sink.failOn("acme.strava.send");
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }),
        { id: "acme.huts", tools: { "acme.huts.show": tool("acme.huts.show") } },
      ],
    });
    const listener = vi.fn();
    registry.subscribe(listener);

    expect(() => {
      registry.attachTools(sink);
    }).toThrow("refused acme.strava.send");

    // The plugin the sink refused is uninstalled, the one after it is whole, and the
    // subscribers heard of the slot that emptied.
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.huts"]);
    expect(sink.names()).toEqual(["acme.huts.show"]);
    expect(registry.at("segment.menu")).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("notifies when a refusal emptied a slot, and not otherwise", () => {
    const sink = fakeStudioToolSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
    });
    const listener = vi.fn();
    registry.subscribe(listener);

    registry.attachTools(sink);
    expect(listener).not.toHaveBeenCalled();

    const hostile = fakeStudioToolSink();
    hostile.failOn("acme.strava.send");
    registry.attachTools(hostile, () => {});

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("reads its collision scope from the sink it is attached to NOW", () => {
    // `scope()` asks the live sink what names are taken, so a studio verb on the new bus refuses
    // a plugin that was installable against the old one.
    const sink = fakeStudioToolSink();
    sink.register(tool("acme.strava.send"));
    const registry = new StudioPluginEngine();
    registry.attachTools(sink);

    expect(() => {
      registry.install(segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }));
    }).toThrow();
  });
});

describe("a sink that throws while a name is taken back", () => {
  /** A sink whose `unregister` throws for one name, and whose `registered` throws on demand. */
  const faultySink = (): FakeStudioToolSink & { failRegistered: (failing: boolean) => void } => {
    const sink = fakeStudioToolSink();
    let failing = false;

    return {
      ...sink,
      failRegistered: (next) => {
        failing = next;
      },
      registered: () => {
        if (failing) {
          throw new MountayaElementsError("the sink cannot list its tools");
        }

        return sink.registered();
      },
      unregister: (name) => {
        if (name === "acme.strava.send") {
          throw new MountayaElementsError(`the sink cannot release ${name}`);
        }

        return sink.unregister(name);
      },
    };
  };

  const strava = (): StudioPlugin =>
    segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } });
  const huts: StudioPlugin = {
    contributions: [{ id: "show", label: "Show huts", run: () => {}, slot: "map.controls" }],
    id: "acme.huts",
  };
  const cols: StudioPlugin = {
    contributions: [{ id: "show", label: "Show cols", run: () => {}, slot: "zone.menu" }],
    id: "acme.cols",
  };

  it("applies the whole list and tells subscribers once, and surfaces the sink's fault apart", () => {
    const surfaced = surfacedFaults();
    const registry = new StudioPluginEngine({ install: [strava(), huts], tools: faultySink() });
    const listener = vi.fn();
    registry.subscribe(listener);

    expect(() => {
      registry.sync([huts, cols]);
    }).not.toThrow();

    // The plugin whose tool the sink could not release is uninstalled all the same, the
    // declaration after it landed, and the subscribers heard of both.
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.huts", "acme.cols"]);
    expect(registry.at("segment.menu")).toEqual([]);
    expect(registry.at("zone.menu")).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);

    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow("the sink cannot release acme.strava.send");
  });

  it("uninstalls the plugin and tells subscribers when the sink throws on its release", () => {
    const surfaced = surfacedFaults();
    const registry = new StudioPluginEngine({ install: [strava()], tools: faultySink() });
    const listener = vi.fn();
    registry.subscribe(listener);

    expect(registry.uninstall("acme.strava")).toBe(true);

    expect(registry.installed()).toEqual([]);
    expect(registry.at("segment.menu")).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(surfaced).toHaveLength(1);
  });

  it("reports a replacement the sink could not be read for, keeps its incumbent and applies the rest", () => {
    const refused: string[] = [];
    const sink = faultySink();
    const incumbent = huts;
    const registry = new StudioPluginEngine({ install: [incumbent], tools: sink });
    const listener = vi.fn();
    registry.subscribe(listener);

    sink.failRegistered(true);
    registry.sync([{ ...huts }, cols], (error, plugin) => {
      refused.push(`${plugin.id}: ${error instanceof Error ? error.message : ""}`);
    });

    // Neither declaration could be validated while the sink would not say what it holds: each
    // is reported, the incumbent stands, and nothing left the list early.
    expect(refused).toEqual([
      "acme.huts: the sink cannot list its tools",
      "acme.cols: the sink cannot list its tools",
    ]);
    expect(registry.installed()).toEqual([incumbent]);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("the snapshot-shaped getters", () => {
  it("hands back the same `installed` array between changes", () => {
    // Shaped like a snapshot, so it will be read as one:
    // `useSyncExternalStore(registry.subscribe, registry.installed)` is the obvious thing for a
    // consumer holding the registry to write, and a fresh array per call is an infinite loop.
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    expect(registry.installed()).toBe(registry.installed());
  });

  it("hands back a NEW one after an install", () => {
    const registry = new StudioPluginEngine();
    const before = registry.installed();

    registry.install(segmentPlugin());

    expect(registry.installed()).not.toBe(before);
    expect(registry.installed()).toHaveLength(1);
  });

  it("survives `installed` being called detached from the registry", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    const installed = registry.installed;

    expect(installed()).toHaveLength(1);
  });
});

describe("the listeners and the observers", () => {
  it("notifies every listener even when one throws", () => {
    // Each loop has to hold the property the other holds. A listener that throws must not skip
    // the rest AND must not propagate out of the `install` that already changed the state, which
    // would break, from the outside, the atomicity this class guarantees.
    const registry = new StudioPluginEngine();
    const surfaced = surfacedFaults();
    const fault = new Error("a subscriber blew up");
    const second = vi.fn();
    registry.subscribe(() => {
      throw fault;
    });
    registry.subscribe(second);

    expect(() => {
      registry.install(segmentPlugin());
    }).not.toThrow();
    expect(second).toHaveBeenCalledTimes(1);
    expect(registry.at("segment.menu")).toHaveLength(1);

    // The fault is the subscriber's own. It is no outcome of the install and it is hidden from
    // nobody: it reaches the program as an uncaught error, once per change.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("survives a listener that detaches itself while being notified", () => {
    const registry = new StudioPluginEngine();
    const second = vi.fn();
    const detach = registry.subscribe(() => detach());
    registry.subscribe(second);

    registry.install(segmentPlugin());

    expect(second).toHaveBeenCalledTimes(1);
  });

  it("detaches an observer when its own return is called", async () => {
    const events: string[] = [];
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    const detach = registry.observe((event) => events.push(event.outcome));

    detach();
    await registry.run(segmentEntry(registry), fakeStudioToolContext(), segmentTarget);

    expect(events).toEqual([]);
  });

  it("drops every listener and observer on dispose, and tells them first", () => {
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });
    const listener = vi.fn();
    const observer = vi.fn();
    registry.subscribe(listener);
    registry.observe(observer);

    registry.dispose();

    // Told once that the registry emptied (a surface that outlives it has to stop drawing the
    // menu it last saw), and nothing after that.
    expect(listener).toHaveBeenCalledTimes(1);

    registry.install(segmentPlugin());

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("what `unknown` means when a menu outlives its declaration", () => {
  it("reports `unknown` for an entry whose declaration was REPLACED", () => {
    // A qualified id is stable across a replacement, so matching on it would let a stale entry
    // pass the liveness check, and then run the OLD closure against the NEW declaration's gate.
    // `adopt` builds a fresh entry object every time, so identity is exactly the documented
    // semantics: "the plugin was uninstalled, or its declaration replaced".
    const stale = vi.fn();
    const fresh = vi.fn();
    const registry = new StudioPluginEngine({
      install: [
        segmentPlugin({
          contributions: [{ id: "send", label: "Send", run: stale, slot: "segment.menu" }],
        }),
      ],
    });
    const held = segmentEntry(registry);

    registry.sync([
      segmentPlugin({
        contributions: [{ id: "send", label: "Envoyer", run: fresh, slot: "segment.menu" }],
      }),
    ]);

    return expect(registry.run(held, fakeStudioToolContext(), segmentTarget)).resolves.toBe(
      "unknown",
    );
  });

  it("still runs the entry the CURRENT declaration produced", async () => {
    const fresh = vi.fn();
    const registry = new StudioPluginEngine({ install: [segmentPlugin()] });

    registry.sync([
      segmentPlugin({
        contributions: [{ id: "send", label: "Envoyer", run: fresh, slot: "segment.menu" }],
      }),
    ]);

    await expect(
      registry.run(segmentEntry(registry), fakeStudioToolContext(), segmentTarget),
    ).resolves.toBe("ran");
    expect(fresh).toHaveBeenCalledTimes(1);
  });
});

describe("what a reserved bus does to a plugin's own lifecycle", () => {
  /**
   * A sink that refuses to give back a name under a reserved vendor segment, as a bus built with
   * `new ToolBus({ reserved: RESERVED_PLUGIN_NAMESPACES })` does: the studio's own, which
   * `createStudioToolBus` builds.
   *
   * `discard` is the hand of the sink's owner, who may take off it a name the sink keeps from
   * the registry.
   */
  const guardedSink = (
    ...alsoReserved: string[]
  ): FakeStudioToolSink & { discard: (name: string) => void } => {
    const sink = fakeStudioToolSink();
    const reserved: readonly string[] = [...RESERVED_PLUGIN_NAMESPACES, ...alsoReserved];

    return {
      ...sink,
      discard: (name) => {
        sink.unregister(name);
      },
      // A bus refuses a name it already holds, which is what a name it would not release is.
      register: (registered) => {
        if (sink.names().includes(registered.name)) {
          throw new MountayaElementsError(`tool already registered: ${registered.name}`);
        }

        sink.register(registered);
      },
      unregister: (name) =>
        reserved.includes(name.split(".")[0] ?? "") ? false : sink.unregister(name),
    };
  };

  it("takes a plugin's tools back, because a plugin can never own a reserved name", () => {
    // The guard and the id rules are one answer in two halves: a plugin id may not claim a
    // reserved vendor segment, and a plugin's tools are prefixed with its own id, so the names
    // this registry owns are never the names the bus refuses to release. An uninstall that
    // silently left verbs on the bus would be the next `register` throwing on a name nothing
    // holds any more.
    const sink = guardedSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });

    registry.uninstall("acme.strava");

    expect(sink.names()).toEqual([]);
    expect(() => {
      registry.install(segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }));
    }).not.toThrow();
  });

  it("installs the same declaration again on a sink that would not release its tools", () => {
    // A host may reserve its own vendor segment on the bus and install a plugin under it. That
    // bus registers the plugin's tools and never gives them back, so the registry keeps the
    // names as the plugin's own: the tool the sink still holds is the tool being installed.
    const sink = guardedSink("acme");
    const declaration = segmentPlugin({
      tools: { "acme.strava.send": tool("acme.strava.send") },
    });
    const registry = new StudioPluginEngine({ install: [declaration], tools: sink });

    expect(registry.uninstall("acme.strava")).toBe(true);
    expect(registry.at("segment.menu")).toEqual([]);
    expect(sink.names()).toEqual(["acme.strava.send"]);

    expect(() => {
      registry.install(declaration);
    }).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.send"]);
    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("keeps a plugin whole across a detach and a new attach of a sink that kept its tools", () => {
    // The path a React host takes in StrictMode: the effect that attaches the bus runs, its
    // cleanup detaches, and it runs again over the same bus.
    const refused: string[] = [];
    const sink = guardedSink("acme");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
    });

    registry.attachTools(sink, (_error, plugin) => refused.push(plugin.id));
    registry.attachTools(null);
    registry.attachTools(sink, (_error, plugin) => refused.push(plugin.id));

    expect(refused).toEqual([]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
    expect(sink.names()).toEqual(["acme.strava.send"]);

    // Another sink owes the registry nothing of the first one's: the tools are registered there.
    const next = guardedSink("acme");
    registry.attachTools(next, (_error, plugin) => refused.push(plugin.id));

    expect(refused).toEqual([]);
    expect(next.names()).toEqual(["acme.strava.send"]);
  });

  it("keeps a plugin whole across two sinks that each kept its tools, there and back", () => {
    // What a sink kept is a fact about that sink, and it stands while another one is attached.
    const refused: string[] = [];
    const report = (_error: unknown, plugin: StudioPlugin): void => {
      refused.push(plugin.id);
    };
    const first = guardedSink("acme");
    const second = guardedSink("acme");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
    });

    registry.attachTools(first, report);
    registry.attachTools(second, report);
    registry.attachTools(first, report);
    registry.attachTools(second, report);

    expect(refused).toEqual([]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
    expect(registry.at("segment.menu")).toHaveLength(1);
    expect(first.names()).toEqual(["acme.strava.send"]);
    expect(second.names()).toEqual(["acme.strava.send"]);
  });

  it("gives a sink the tool again when it no longer lists the name it had kept, on the way back", () => {
    // What the registry remembers of a sink is no proof of what the sink holds: its owner may
    // take a kept name off it while the registry is on another one. A tool adopted on that
    // memory alone would leave the plugin installed with its verb on no sink.
    const refused: string[] = [];
    const first = guardedSink("acme");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: first,
    });

    registry.attachTools(fakeStudioToolSink());
    expect(first.names()).toEqual(["acme.strava.send"]);

    first.discard("acme.strava.send");
    registry.attachTools(first, (_error, plugin) => refused.push(plugin.id));

    expect(refused).toEqual([]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
    expect(first.names()).toEqual(["acme.strava.send"]);
  });

  it("gives a sink the tool again when it no longer lists the name it had kept, on a new install", () => {
    const sink = guardedSink("acme");
    const declaration = segmentPlugin({
      tools: { "acme.strava.send": tool("acme.strava.send") },
    });
    const registry = new StudioPluginEngine({ install: [declaration], tools: sink });

    registry.uninstall("acme.strava");
    sink.discard("acme.strava.send");
    registry.install(declaration);

    expect(sink.names()).toEqual(["acme.strava.send"]);
    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("takes another tool under a name the sink had kept and no longer lists", () => {
    // The refusal of a new tool under a kept name stands for a name the sink still holds. One
    // it no longer lists is free, and the sink can be given any tool under it.
    const sink = guardedSink("acme");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });
    const next = tool("acme.strava.send");

    registry.uninstall("acme.strava");
    sink.discard("acme.strava.send");

    expect(() => {
      registry.install(segmentPlugin({ tools: { "acme.strava.send": next } }));
    }).not.toThrow();
    expect(sink.registered()).toHaveLength(1);
    expect(sink.registered()[0]).toBe(next);
  });

  it("leaves to its owner a kept name the sink's owner gave another tool, and refuses the plugin", () => {
    // The sink's owner may take a kept name off it and register a tool of its own under it. The
    // sink lists the very tool it is given, so the registry can tell that what stands there is
    // not what it handed over: the name is taken, as any name the sink holds for somebody else.
    const sink = guardedSink("acme");
    const declaration = segmentPlugin({
      tools: { "acme.strava.send": tool("acme.strava.send") },
    });
    const registry = new StudioPluginEngine({ install: [declaration], tools: sink });
    const owners = tool("acme.strava.send");

    registry.uninstall("acme.strava");
    sink.discard("acme.strava.send");
    sink.register(owners);

    expect(
      defectsOf(
        thrownBy(() => {
          registry.install(declaration);
        }),
      ),
    ).toEqual([{ code: "tool_name_taken", pluginId: "acme.strava", subject: "acme.strava.send" }]);
    expect(registry.installed()).toEqual([]);
    expect(sink.registered()).toEqual([owners]);
    expect(sink.registered()[0]).toBe(owners);
  });

  it("offers a sink the tool again when its owner gave the kept name another tool, on the way back", () => {
    // An attach validates nothing: the sink is offered the tool and answers for the name itself.
    const refused: unknown[] = [];
    const first = guardedSink("acme");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: first,
    });
    const owners = tool("acme.strava.send");

    registry.attachTools(fakeStudioToolSink());
    first.discard("acme.strava.send");
    first.register(owners);
    registry.attachTools(first, (error) => refused.push(error));

    expect(refused).toEqual([
      expect.objectContaining({ message: "tool already registered: acme.strava.send" }),
    ]);
    expect(registry.installed()).toEqual([]);
    expect(first.registered()[0]).toBe(owners);
  });

  it("refuses a plugin whose kept name the sink cannot be read for, and meets the tool once it can", () => {
    // Whether a kept tool still stands is the sink's to say. A sink that throws from that read
    // refuses the plugin as one that throws from `register` does: the plugin loses its install
    // and the reporter hears the sink's own error.
    const refused: string[] = [];
    const guarded = guardedSink("acme");
    let failing = false;
    const first: StudioPluginToolSink = {
      ...guarded,
      registered: () => {
        if (failing) {
          throw new MountayaElementsError("the sink cannot list its tools");
        }

        return guarded.registered();
      },
    };
    const declaration = segmentPlugin({
      tools: { "acme.strava.send": tool("acme.strava.send") },
    });
    const registry = new StudioPluginEngine({ install: [declaration], tools: first });

    registry.attachTools(fakeStudioToolSink());
    failing = true;
    registry.attachTools(first, (error, plugin) => {
      refused.push(`${plugin.id}: ${error instanceof Error ? error.message : ""}`);
    });

    expect(refused).toEqual(["acme.strava: the sink cannot list its tools"]);
    expect(registry.installed()).toEqual([]);
    expect(registry.at("segment.menu")).toEqual([]);

    // The tool never left the sink, and the declaration meets it there once the sink answers.
    failing = false;
    expect(() => {
      registry.install(declaration);
    }).not.toThrow();
    expect(guarded.names()).toEqual(["acme.strava.send"]);
    expect(registry.at("segment.menu")).toHaveLength(1);
  });

  it("installs the same declaration again on a sink that wraps what it holds and would not release it", () => {
    // A sink may decorate a tool as it takes it, and hand another object back from `registered`
    // on every call. What it kept is read by name: the tool the registry handed over is the one
    // it meets again.
    const held = new Map<string, StudioTool>();
    const sink: StudioPluginToolSink = {
      register: (registered) => {
        if (held.has(registered.name)) {
          throw new MountayaElementsError(`tool already registered: ${registered.name}`);
        }

        held.set(registered.name, { ...registered });
      },
      registered: () => [...held.values()].map((wrapped) => ({ ...wrapped })),
      unregister: () => false,
    };
    const declaration = segmentPlugin({
      tools: { "acme.strava.send": tool("acme.strava.send") },
    });
    const registry = new StudioPluginEngine({ install: [declaration], tools: sink });

    expect(registry.uninstall("acme.strava")).toBe(true);
    expect(() => {
      registry.install(declaration);
    }).not.toThrow();
    expect(registry.at("segment.menu")).toHaveLength(1);
    expect([...held.keys()]).toEqual(["acme.strava.send"]);

    // Another tool under the kept name is still one the sink can never be given.
    registry.uninstall("acme.strava");
    expect(() => {
      registry.install(segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }));
    }).toThrow(/acme\.strava\.send.*would not release/);
  });

  it("refuses a new tool under a name the sink kept, and says why", () => {
    const sink = guardedSink("acme");
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: sink,
    });
    registry.uninstall("acme.strava");

    expect(() => {
      registry.install(segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } }));
    }).toThrow(/acme\.strava\.send.*would not release/);
    expect(registry.installed()).toEqual([]);

    // Another plugin still meets the name as taken, as it does any name the sink holds.
    expect(() => {
      registry.install({
        id: "acme.other",
        tools: { "acme.strava.send": tool("acme.strava.send") },
      });
    }).toThrow(expect.objectContaining({ name: "StudioPluginError" }));
  });

  it("installs the declaration put right after a refused install left a tool on the sink", () => {
    // The rollback of a refused install asks the sink for what it had registered, and this sink
    // gives nothing back. The tool it kept is the plugin's own, as after an uninstall.
    const sink = guardedSink("acme");
    const send = tool("acme.strava.send");
    const declare = (): StudioPlugin => ({
      id: "acme.strava",
      tools: { "acme.strava.send": send, "acme.strava.sync": tool("acme.strava.sync") },
    });
    const registry = new StudioPluginEngine({ tools: sink });

    sink.failOn("acme.strava.sync");
    expect(() => {
      registry.install(declare());
    }).toThrow(/refused acme\.strava\.sync/);
    expect(registry.installed()).toEqual([]);
    expect(sink.names()).toEqual(["acme.strava.send"]);

    // Another plugin meets the name as taken, as it does any name the sink holds.
    expect(() => {
      registry.install({ id: "acme.other", tools: { "acme.strava.send": send } });
    }).toThrow(/tool_name_taken \(acme\.strava\.send\)/);

    sink.failOn(null);
    expect(() => {
      registry.install(declare());
    }).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.send", "acme.strava.sync"]);
    expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  });

  it("installs the declaration again after a refused attach left a tool on the sink", () => {
    // The same rollback through `attachTools`: the sink refuses the plugin's second tool, the
    // plugin loses its install, and its first tool stays where the sink kept it.
    const refused: string[] = [];
    const sink = guardedSink("acme");
    const declaration: StudioPlugin = {
      id: "acme.strava",
      tools: {
        "acme.strava.send": tool("acme.strava.send"),
        "acme.strava.sync": tool("acme.strava.sync"),
      },
    };
    const registry = new StudioPluginEngine({ install: [declaration] });

    sink.failOn("acme.strava.sync");
    registry.attachTools(sink, (_error, plugin) => refused.push(plugin.id));

    expect(refused).toEqual(["acme.strava"]);
    expect(registry.installed()).toEqual([]);
    expect(sink.names()).toEqual(["acme.strava.send"]);

    sink.failOn(null);
    expect(() => {
      registry.install(declaration);
    }).not.toThrow();
    expect(sink.names()).toEqual(["acme.strava.send", "acme.strava.sync"]);
  });

  it("holds over the bus itself, which keeps a reserved segment's tool by identity", () => {
    // The sink of the cases above stands for a `ToolBus` that reserves the plugin's vendor
    // segment. This one is that bus, with a refusal in front of its `register`: what the
    // registry remembers is the tool the bus hands back from `registered`.
    const bus: StudioPluginToolSink = new ToolBus<StudioToolContext>({
      reserved: [...RESERVED_PLUGIN_NAMESPACES, "acme"],
    });
    let refusing = true;
    const sink: StudioPluginToolSink = {
      register: (registered) => {
        if (refusing && registered.name === "acme.strava.sync") {
          throw new MountayaElementsError(`refused ${registered.name}`);
        }

        bus.register(registered);
      },
      registered: () => bus.registered(),
      unregister: (name) => bus.unregister(name),
    };
    const declaration: StudioPlugin = {
      id: "acme.strava",
      tools: {
        "acme.strava.send": tool("acme.strava.send"),
        "acme.strava.sync": tool("acme.strava.sync"),
      },
    };
    const registry = new StudioPluginEngine({ tools: sink });
    const held = (): string[] => bus.registered().map((registered) => registered.name);

    expect(() => {
      registry.install(declaration);
    }).toThrow(/refused acme\.strava\.sync/);
    expect(held()).toEqual(["acme.strava.send"]);

    refusing = false;
    registry.install(declaration);
    expect(held()).toEqual(["acme.strava.send", "acme.strava.sync"]);

    expect(registry.uninstall("acme.strava")).toBe(true);
    registry.install(declaration);
    expect(held()).toEqual(["acme.strava.send", "acme.strava.sync"]);
    expect(registry.installed()).toEqual([declaration]);
  });

  it("moves a plugin's tools onto a new sink with none left behind", () => {
    // The same property through `attachTools`, which is the path a React host actually takes
    // every time its bus is rebuilt.
    const first = guardedSink();
    const second = guardedSink();
    const registry = new StudioPluginEngine({
      install: [segmentPlugin({ tools: { "acme.strava.send": tool("acme.strava.send") } })],
      tools: first,
    });

    registry.attachTools(second);

    expect(first.names()).toEqual([]);
    expect(second.names()).toEqual(["acme.strava.send"]);
  });
});
