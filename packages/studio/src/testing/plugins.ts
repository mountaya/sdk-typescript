/**
 * The two doubles a plugin's own suite needs, and neither one is a plugin.
 *
 * A consumer writing a plugin has two things worth testing that they cannot reach with the
 * published API alone: whether their gate opens under the grants they expect, and whether their
 * tools land on a bus and come back off it. The first needs a {@link StudioToolContext}, whose
 * required members include two whole subsystems, and the second needs something that records
 * what a registry did to it.
 *
 * Here rather than under `@mountaya/studio/plugins`, because an `index.ts` is legal only where
 * `package.json#exports` names one: a `plugins/testing/` barrel would either be unreachable or
 * would put doubles on a production consumer's import path. The fixtures entry is where doubles
 * live, and it is already off every other barrel.
 */

import { MountayaElementsError } from "@mountaya/elements/errors";

import { createUiStore } from "../chrome/stores/uiStore.js";
import type { StudioPluginToolSink } from "../plugins/engines/studioPlugin.js";
import { inertStudioSaveFile } from "../seams/rules/saveFile.js";
import type { StudioCapability } from "../viewer/rules/capabilities.js";
import type { StudioTool, StudioToolContext } from "../viewer/rules/context.js";
import { createStaticViewer } from "../viewer/rules/viewer.js";

/**
 * FakeStudioToolSink is a recording {@link StudioPluginToolSink}: it holds the tools a registry
 * registered, remembers every name taken back off it, and can be made to refuse one.
 *
 * `failOn` is the half worth having. A registry's install is atomic, and the only step that can
 * fail is tool registration, so the property "a sink throwing on the second of three tools
 * leaves zero registered" is untestable without something that throws on demand, and a real bus
 * only throws on a duplicate name, which is a different failure arriving at the same place.
 *
 * `register` refuses a name the sink holds, as a `ToolBus` does, so a registry that registers
 * one tool twice fails over this sink as it fails over a bus. A name taken back is free again.
 */
export interface FakeStudioToolSink extends StudioPluginToolSink {
  /** Refuses the named tool at `register`, throwing. Pass null to refuse nothing. */
  failOn: (name: string | null) => void;
  /** Every name `register` accepted, in order, minus the ones taken back. */
  readonly names: () => readonly string[];
  /** Every name `unregister` was called with, in order, whether or not it was there. */
  readonly unregistered: string[];
}

/** fakeStudioToolSink builds a recording sink holding no tools. */
export const fakeStudioToolSink = (): FakeStudioToolSink => {
  const tools = new Map<string, StudioTool>();
  const unregistered: string[] = [];
  let refuse: string | null = null;

  return {
    failOn: (name) => {
      refuse = name;
    },
    names: () => [...tools.keys()],
    register: (tool) => {
      if (tool.name === refuse) {
        throw new MountayaElementsError(`refused ${tool.name}`);
      }

      // After the refusal a suite asked for, so `failOn` on a held name reads as that refusal.
      if (tools.has(tool.name)) {
        throw new MountayaElementsError(`tool already registered: ${tool.name}`);
      }

      tools.set(tool.name, tool);
    },
    registered: () => [...tools.values()],
    unregister: (name) => {
      unregistered.push(name);

      return tools.delete(name);
    },
    unregistered,
  };
};

/**
 * fakeStudioToolContext builds the minimal context a gate is evaluated against and a `run` is
 * handed.
 *
 * Minimal DELIBERATELY: it fills the required members and nothing else, and every optional seam
 * keeps the stated meaning its omission has. A fixture that filled them all in would make a test
 * pass on a context no real surface builds.
 *
 * `capabilities`, `map`, `ui` and `viewer` have no defined absence, so each gets the smallest
 * honest value. `saveFile` does have one, and it is what this fills in: `inertStudioSaveFile`,
 * so a tool that produces a file writes nothing and reaches no document in a suite. Pass a
 * recording `saveFile` to read what a tool saved.
 *
 * It starts with the editor's grant and an anonymous viewer, which is the pair a plugin author
 * is most often gating against: `capabilities` says what the SURFACE is and `viewer` says what
 * the PERSON holds, and the second one answering "nothing" is what an unhydrated session looks
 * like. Use `fakeViewer` next door when the entitlements have to move during the test.
 */
export const fakeStudioToolContext = (
  overrides: Partial<StudioToolContext> = {},
): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: createStaticViewer(),
  ...overrides,
});
