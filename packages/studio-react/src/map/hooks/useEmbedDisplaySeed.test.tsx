// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  type EmbedConfig,
  type StudioToolContext,
  type StudioToolInputs,
  type ToolBus,
} from "@mountaya/studio";
import { fakeStudioToolContext } from "@mountaya/studio/testing";

import { useEmbedDisplaySeed } from "./useEmbedDisplaySeed.js";

/**
 * recordingBus is a ToolBus<StudioToolContext, StudioToolInputs> stub whose dispatch records
 * every (name, input) call so a test can assert which display tools the seed fired, and in what
 * order. The hook touches only dispatch, so the rest of the bus surface is cast through unknown.
 */
const recordingBus = () => {
  const calls: { input: unknown; name: string }[] = [];
  const bus = {
    dispatch: vi.fn((_ctx: StudioToolContext, name: string, input: unknown) => {
      calls.push({ input, name });

      return Promise.resolve({ ok: true, summary: "" });
    }),
  } as unknown as ToolBus<StudioToolContext, StudioToolInputs>;

  return { bus, calls };
};

// ctx is opaque to the hook (it is only threaded through to bus.dispatch), so a bare cast
// suffices.
const ctx = {} as StudioToolContext;

/** seed builds the terrain/overlay slice the hook reads from an embed config. */
const seed = (
  terrain: string,
  terrainVariant: "dark" | "light",
  overlay: string | null,
  enrichments: string[] = [],
): Pick<EmbedConfig, "enrichments" | "overlay" | "terrain" | "terrainVariant"> => ({
  enrichments,
  overlay,
  terrain,
  terrainVariant,
});

test("seeds the base terrain and active overlay once on mount", () => {
  const { bus, calls } = recordingBus();

  renderHook(() => useEmbedDisplaySeed(bus, ctx, seed("topo", "light", null)));

  expect(calls).toEqual([
    { input: { terrain: "topo", variant: "light" }, name: "studio.terrain.set" },
    { input: { overlay: null }, name: "studio.overlay.set" },
  ]);
});

test("does not re-apply the config default when the effect re-runs with an unchanged config", () => {
  // A re-run driven by a changed bus identity (the share surface's runtime re-render) with
  // an UNCHANGED config must dispatch nothing: re-applying the config default here would
  // stomp the viewer's own StudioLayersPanel terrain/overlay choice back to it, the base map
  // reverting and the overlay clearing on the share page.
  const first = recordingBus();
  const config = seed("topo", "light", null);
  const { rerender } = renderHook(({ bus }) => useEmbedDisplaySeed(bus, ctx, config), {
    initialProps: { bus: first.bus },
  });

  expect(first.calls).toHaveLength(2);

  const second = recordingBus();
  rerender({ bus: second.bus });

  expect(second.calls).toHaveLength(0);
});

test("re-applies the terrain and overlay when a genuine reconfigure changes them", () => {
  // The public embed's parent can reconfigure the view; a changed config value must still
  // flow to the map, so both changed fields re-dispatch.
  const { bus, calls } = recordingBus();
  const { rerender } = renderHook(({ config }) => useEmbedDisplaySeed(bus, ctx, config), {
    initialProps: { config: seed("topo", "light", null) },
  });
  calls.length = 0;

  rerender({ config: seed("satellite", "light", "slopes") });

  expect(calls).toEqual([
    { input: { terrain: "satellite", variant: "light" }, name: "studio.terrain.set" },
    { input: { overlay: "slopes" }, name: "studio.overlay.set" },
  ]);
});

test("re-applies only the field a partial reconfigure changed", () => {
  // A reconfigure that changes only the overlay leaves the terrain untouched, so only
  // studio.overlay.set fires: the guard is per-field, not all-or-nothing.
  const { bus, calls } = recordingBus();
  const { rerender } = renderHook(({ config }) => useEmbedDisplaySeed(bus, ctx, config), {
    initialProps: { config: seed("topo", "light", null) },
  });
  calls.length = 0;

  rerender({ config: seed("topo", "light", "weather") });

  expect(calls).toEqual([{ input: { overlay: "weather" }, name: "studio.overlay.set" }]);
});

test("seeds active enrichments on mount and toggles only the delta on reconfigure", () => {
  const { bus, calls } = recordingBus();
  const { rerender } = renderHook(({ config }) => useEmbedDisplaySeed(bus, ctx, config), {
    initialProps: { config: seed("topo", "light", null, ["hillshade"]) },
  });

  // On mount the configured enrichment is enabled alongside the terrain/overlay seed.
  expect(calls).toContainEqual({
    input: { enabled: true, overlay: "hillshade" },
    name: "studio.overlay.enrichment.set",
  });

  // A reconfigure that adds a slug enables ONLY the newcomer; the already-active one is untouched.
  calls.length = 0;
  rerender({ config: seed("topo", "light", null, ["hillshade", "aspectslope"]) });
  expect(calls).toEqual([
    { input: { enabled: true, overlay: "aspectslope" }, name: "studio.overlay.enrichment.set" },
  ]);

  // A reconfigure that drops a slug (e.g. the allowlist re-clamp) disables exactly that slug.
  calls.length = 0;
  rerender({ config: seed("topo", "light", null, ["aspectslope"]) });
  expect(calls).toEqual([
    { input: { enabled: false, overlay: "hillshade" }, name: "studio.overlay.enrichment.set" },
  ]);
});

test("seeds once under StrictMode's double mount", () => {
  // `reactStrictMode` is renderHook's root-level StrictMode, the one that replays effects: the
  // second run finds the first run's seed applied and dispatches nothing more.
  const { bus, calls } = recordingBus();

  renderHook(() => useEmbedDisplaySeed(bus, ctx, seed("topo", "light", "slopes", ["hillshade"])), {
    reactStrictMode: true,
  });

  expect(calls.map((call) => call.name)).toEqual([
    "studio.terrain.set",
    "studio.overlay.set",
    "studio.overlay.enrichment.set",
  ]);
});

test("a store the host replaces under the mounted hook is seeded whole, through its own context", () => {
  // A host that hands a mounted viewer another store hands it a fresh one: no terrain, no
  // overlay, no enrichment. The configuration has not changed, and the seed applied to the store
  // that left says nothing of the one that arrived.
  const { bus } = recordingBus();
  const config = seed("topo", "light", "slopes", ["hillshade"]);
  const first = fakeStudioToolContext({ ui: createUiStore() });
  const second = fakeStudioToolContext({ ui: createUiStore() });
  const { rerender } = renderHook(({ context }) => useEmbedDisplaySeed(bus, context, config), {
    initialProps: { context: first },
  });
  const seeded = vi.mocked(bus.dispatch).mock.calls.length;

  rerender({ context: second });

  const replayed = vi.mocked(bus.dispatch).mock.calls.slice(seeded);
  expect(replayed.map(([, name, input]) => ({ input, name }))).toEqual([
    { input: { terrain: "topo", variant: "light" }, name: "studio.terrain.set" },
    { input: { overlay: "slopes" }, name: "studio.overlay.set" },
    { input: { enabled: true, overlay: "hillshade" }, name: "studio.overlay.enrichment.set" },
  ]);
  expect(replayed.every(([context]) => context === second)).toBe(true);
});

test("another context over the same store is seeded nothing again", () => {
  // The store is what holds the reader's own choices. A context rebuilt around it, as a host
  // does when a seam of its own changes, leaves them where they are.
  const { bus } = recordingBus();
  const config = seed("topo", "light", "slopes", ["hillshade"]);
  const ui = createUiStore();
  const { rerender } = renderHook(({ context }) => useEmbedDisplaySeed(bus, context, config), {
    initialProps: { context: fakeStudioToolContext({ ui }) },
  });
  const seeded = vi.mocked(bus.dispatch).mock.calls.length;

  rerender({ context: fakeStudioToolContext({ ui }) });

  expect(vi.mocked(bus.dispatch).mock.calls).toHaveLength(seeded);
});
