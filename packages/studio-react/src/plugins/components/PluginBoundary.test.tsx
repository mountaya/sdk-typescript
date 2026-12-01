// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, type MockInstance, test, vi } from "vite-plus/test";

import { createStaticViewer, createUiStore, type StudioToolContext } from "@mountaya/studio";
import { StudioPluginEngine } from "@mountaya/studio/plugins";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import type {
  StudioPluginErrorReporter,
  StudioReactPlugin,
} from "../../headless/providers/plugins.js";
import { StudioPluginsProvider } from "../../headless/providers/plugins.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { PluginMenuItems } from "./PluginMenuItems.js";

/**
 * What the boundary is FOR.
 *
 * Both of its promises are about a `view` that throws during render: that the failure is contained
 * to one contribution and draws nothing in its place, and that the host hears about it with the
 * contribution named. A boundary whose fallback was wrong, or whose report never fired, would look
 * exactly like a plugin that rendered nothing, and every menu around it would still be fine, so
 * nothing else in the suite would go red.
 *
 * The third promise: it RESETS when the declaration is replaced. React holds a caught error until
 * the boundary unmounts, so without a key that moves, a view that threw once stays blank for the
 * life of the boundary, which is forever on the slots mounted for as long as the studio is.
 */

/** What the fixture throws: every test here renders it at least once. */
const BROKEN = "the plugin's view is broken";

/**
 * The spy on `console.error`, where React reports each render error a boundary catches.
 *
 * The throw is the fixture, so the spy silences its report, and the check after each test holds
 * the spy to that report alone: an error a test did not plant still fails it, rather than going
 * quiet with the one it did.
 */
let reported: MockInstance<typeof console.error>;

beforeEach(() => {
  reported = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();

  // After the unmount, so a report printed while the tree tears down is held to the same rule.
  expect(reported).toHaveBeenCalled();
  expect(
    reported.mock.calls.filter(
      (call) => !call.some((arg: unknown) => arg instanceof Error && arg.message === BROKEN),
    ),
    "console.error carried something other than React's report of the fixture's throw",
  ).toEqual([]);
});

const Boom = (): ReactNode => {
  throw new Error(BROKEN);
};

const throwingPlugin: StudioReactPlugin = {
  contributions: [{ id: "band", slot: "segment.menu", view: <Boom /> }],
  id: "acme.broken",
};

const workingPlugin: StudioReactPlugin = {
  contributions: [{ id: "band", slot: "segment.menu", view: <div data-testid="fixed">fixed</div> }],
  id: "acme.broken",
};

const neighbour: StudioReactPlugin = {
  contributions: [
    { id: "fine", slot: "segment.menu", view: <div data-testid="neighbour">still here</div> },
  ],
  id: "acme.neighbour",
};

const target = { itineraryId: "itin-1", segmentId: "seg-1" } as const;

/** The one surface under test: a slot's items, drawn through the renderer a menu mounts. */
const Slot = () => <PluginMenuItems items={usePluginSlot("segment.menu", target)} />;

const mount = (registry: StudioPluginEngine<ReactNode>, onError: StudioPluginErrorReporter) => {
  const store = createUiStore();
  const context: StudioToolContext = {
    capabilities: new Set(["editor"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: store,
    viewer: createStaticViewer(),
  };

  return render(
    <StudioProvider data={{ context, store }}>
      <StudioPluginsProvider plugins={{ engine: registry, onError }}>
        <Slot />
      </StudioPluginsProvider>
    </StudioProvider>,
  );
};

test("draws NOTHING in place of a view that threw", () => {
  // A null fallback rather than `StudioSectionBoundary`'s retry card, because every place this is
  // mounted makes the report a worse failure than the thing it reports: a card inside a
  // `Menu.Dropdown` is a dropdown row the height of a panel.
  const registry = new StudioPluginEngine<ReactNode>({ install: [throwingPlugin] });

  const { container } = mount(registry, () => {});

  expect(container.textContent).toBe("");
});

test("reports the throw to the host, with the contribution named", () => {
  // The error alone is somebody else's stack trace. The actionable half is whose item it was.
  const onError = vi.fn();
  const registry = new StudioPluginEngine<ReactNode>({ install: [throwingPlugin] });

  mount(registry, onError);

  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError.mock.calls[0]?.[0]).toMatchObject({
    contribution: {
      pluginId: "acme.broken",
      qualifiedId: "acme.broken:band",
      slot: "segment.menu",
    },
    kind: "view",
  });
  expect(onError.mock.calls[0]?.[0]?.error).toBeInstanceOf(Error);
});

test("passes React's component stack alongside, rather than folded into the error", () => {
  // Where INSIDE the plugin's own view it broke: the one question the contribution cannot
  // answer. A third parameter, so what the host receives first is always the value the plugin
  // actually threw.
  const onError = vi.fn();
  const registry = new StudioPluginEngine<ReactNode>({ install: [throwingPlugin] });

  mount(registry, onError);

  const failure = onError.mock.calls[0]?.[0];

  expect(failure?.error).toHaveProperty("message", BROKEN);
  expect(failure?.info).toHaveProperty("componentStack");
});

test("leaves its NEIGHBOURS on the menu", () => {
  // The difference between a studio with one missing item and a studio with an empty dropdown,
  // and only the second one reads as the package's fault.
  const registry = new StudioPluginEngine<ReactNode>({
    install: [throwingPlugin, neighbour],
  });

  mount(registry, () => {});

  expect(screen.getByTestId("neighbour")).toBeTruthy();
});

test("stays silent, rather than throwing, when the host wired no reporter", () => {
  const registry = new StudioPluginEngine<ReactNode>({ install: [throwingPlugin] });

  expect(() => mount(registry, () => {})).not.toThrow();
});

test("RESETS when the declaration is replaced, so a fixed plugin comes back", () => {
  // Keyed on the pair, not on `qualifiedId` alone: that survives an uninstall and a reinstall
  // unchanged, so a view that threw once would stay blank even after the host swapped in a
  // working declaration. `sequence` is re-assigned on every adopt, and keying on the pair is
  // what makes a replacement remount the boundary and nothing else does.
  const registry = new StudioPluginEngine<ReactNode>({ install: [throwingPlugin] });

  const { container } = mount(registry, () => {});

  expect(container.textContent).toBe("");

  act(() => registry.sync([workingPlugin]));

  expect(screen.getByTestId("fixed")).toBeTruthy();
});

test("resets across an uninstall and a REINSTALL of the same declaration", () => {
  // The same property from the other direction: the qualified id is identical either side, so a
  // boundary keyed on it alone would still be holding the first error.
  const registry = new StudioPluginEngine<ReactNode>({ install: [throwingPlugin] });

  mount(registry, () => {});
  act(() => {
    registry.uninstall("acme.broken");
    registry.install(workingPlugin);
  });

  expect(screen.getByTestId("fixed")).toBeTruthy();
});
