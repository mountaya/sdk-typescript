import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type StudioViewer,
  type UiStoreApi,
} from "@mountaya/studio";
import { StudioPluginEngine } from "@mountaya/studio/plugins";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import type { StudioPluginErrorReporter, StudioReactPlugin } from "../providers/plugins.js";
import { StudioPluginsProvider, useStudioPlugins } from "../providers/plugins.js";
import { StudioProvider } from "../providers/studio.js";
import { usePluginSlot } from "./usePluginSlot.js";

/**
 * The hook's contract, and most of it is about IDENTITY.
 *
 * This is called once per segment row and once per waypoint row, so a result that churns costs a
 * memo on every row of a long list. The reference assertions below are what stop that, and
 * they are the reason the target is read through a ref rather than depended on.
 *
 * The other half is the refusal. `usePluginSlot` is INERT outside a host and never throws, as a
 * menu still has to render in a story or a snapshot test, and `useStudioPlugins` beside it
 * throws, because a register call that goes nowhere has no symptom at all.
 */

afterEach(cleanup);

const plugin = (id = "acme.strava"): StudioReactPlugin => ({
  contributions: [{ id: "send", label: "Send", run: () => {}, slot: "segment.menu" }],
  id,
});

const contextWith = (
  store: UiStoreApi,
  viewer: StudioViewer = createStaticViewer(),
): StudioToolContext => ({
  capabilities: new Set(["editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: store,
  viewer,
});

/**
 * A tree carrying a registry and a tool context, which is what a real host mounts.
 *
 * The context and the binding are built ONCE per wrapper rather than in the render body. A real
 * host memoizes both (`MountayaStudioHost` builds its tool context again only when what it reads
 * changes), so a harness that rebuilt them per render would assert against a studio nobody
 * mounts.
 */
const wrapperFor = (
  registry: StudioPluginEngine<ReactNode>,
  store = createUiStore(),
  onError: StudioPluginErrorReporter = () => {},
  viewer: StudioViewer = createStaticViewer(),
) => {
  const binding = { engine: registry, onError };
  const context = contextWith(store, viewer);

  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ context, store }}>
      <StudioPluginsProvider plugins={binding}>{children}</StudioPluginsProvider>
    </StudioProvider>
  );
};

const target = { itineraryId: "itin-1", segmentId: "seg-1" } as const;

test("answers the same reference across a re-render with no provider at all", () => {
  // The inert case, and the one that would be an infinite render loop if the empty answer were
  // built per call: a studio with no plugins is every studio by default.
  const { rerender, result } = renderHook(() => usePluginSlot("segment.menu", target));
  const first = result.current;

  rerender();

  expect(result.current).toBe(first);
  expect(first).toEqual([]);
});

test("answers the same reference with a target rebuilt as a fresh literal every render", () => {
  // The reason the target is read through a latest-ref rather than depended on. A call site
  // writing `usePluginSlot("segment.menu", { itineraryId, segmentId })` is the natural spelling,
  // and depending on its identity would rebuild this result on every render of every row.
  const registry = new StudioPluginEngine<ReactNode>({ install: [plugin()] });
  const { rerender, result } = renderHook(
    () => usePluginSlot("segment.menu", { itineraryId: "itin-1", segmentId: "seg-1" }),
    { wrapper: wrapperFor(registry) },
  );
  const first = result.current;

  rerender();

  expect(result.current).toBe(first);
  expect(first).toHaveLength(1);
});

test("answers the shared empty array when every gate refuses", () => {
  const registry = new StudioPluginEngine<ReactNode>({
    install: [
      {
        contributions: [
          {
            gate: { capabilities: ["authenticated"] },
            id: "send",
            label: "Send",
            run: () => {},
            slot: "segment.menu",
          },
        ],
        id: "acme.strava",
      },
    ],
  });
  const { rerender, result } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: wrapperFor(registry),
  });
  const first = result.current;

  rerender();

  expect(first).toEqual([]);
  expect(result.current).toBe(first);
});

test("re-reads when the registry changes", () => {
  const registry = new StudioPluginEngine<ReactNode>();
  const { result } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: wrapperFor(registry),
  });

  expect(result.current).toHaveLength(0);

  act(() => registry.install(plugin()));

  expect(result.current).toHaveLength(1);
  expect(result.current[0]?.entry.qualifiedId).toBe("acme.strava:send");
});

test("a hundred mounted consumers cost one re-render each on an install, and none otherwise", () => {
  // The snapshot is the SLOT'S ARRAY, so an install into this slot renders each consumer
  // once. What this pins is the other half: the registry rebuilds only the slots a plugin
  // touched, so a mutation in a DIFFERENT slot hands back the identical array and React bails
  // out of the re-render entirely.
  const registry = new StudioPluginEngine<ReactNode>();
  const renders = { count: 0 };

  const Consumer = () => {
    renders.count += 1;
    usePluginSlot("segment.menu", target);

    return null;
  };

  const Wrapper = wrapperFor(registry);
  render(
    <Wrapper>
      {Array.from({ length: 100 }, (_, index) => (
        <Consumer key={index} />
      ))}
    </Wrapper>,
  );

  renders.count = 0;
  act(() => registry.install(plugin()));

  expect(renders.count).toBe(100);

  // The other half: a plugin that contributes to another slot leaves this slot's array the one
  // it was, so not one of the hundred renders.
  renders.count = 0;
  act(() =>
    registry.install({
      contributions: [{ id: "locate", label: "Locate", run: () => {}, slot: "map.controls" }],
      id: "acme.locate",
    }),
  );

  expect(renders.count).toBe(0);
});

test("a gate over the store is asked again when the store changes", () => {
  // A plugin's `when` is its predicate over the live tool context, and its first use is an
  // item shown only while something is selected. Asked once, inside a memo no write to the
  // store re-runs, it keeps its first answer for as long as the row stays mounted.
  const store = createUiStore();
  const registry = new StudioPluginEngine<ReactNode>({
    install: [
      {
        contributions: [
          {
            gate: { when: (context) => context.ui.getState().locating },
            id: "send",
            label: "Send",
            run: () => {},
            slot: "segment.menu",
          },
        ],
        id: "acme.strava",
      },
    ],
  });
  const { result } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: wrapperFor(registry, store),
  });

  expect(result.current).toHaveLength(0);

  act(() => store.setState({ locating: true }));
  expect(result.current.map((item) => item.entry.qualifiedId)).toEqual(["acme.strava:send"]);

  act(() => store.setState({ locating: false }));
  expect(result.current).toHaveLength(0);
});

test("a gate on an entitlement opens when the viewer is granted it after the mount", () => {
  // A viewer's membership resolves after the studio mounts, and the tool context keeps its
  // identity while it does, so the gate has to be asked again once the viewer says it changed.
  const granted = new Set<string>();
  const listeners = new Set<() => void>();
  const viewer = createStaticViewer({
    hasEntitlement: (entitlement) => granted.has(entitlement),
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => {
        listeners.delete(onChange);
      };
    },
  });
  const registry = new StudioPluginEngine<ReactNode>({
    install: [
      {
        contributions: [
          {
            gate: { entitlements: ["video-export"] },
            id: "record",
            label: "Record",
            run: () => {},
            slot: "segment.menu",
          },
        ],
        id: "acme.recorder",
      },
    ],
  });
  const { result, unmount } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: wrapperFor(registry, createUiStore(), () => {}, viewer),
  });

  expect(result.current).toHaveLength(0);

  act(() => {
    granted.add("video-export");
    for (const listener of listeners) {
      listener();
    }
  });
  expect(result.current.map((item) => item.entry.qualifiedId)).toEqual(["acme.recorder:record"]);

  // And the subscription is released with the surface.
  unmount();
  expect(listeners.size).toBe(0);
});

test("a write to the store that moves no gate hands back the same items", () => {
  const store = createUiStore();
  const registry = new StudioPluginEngine<ReactNode>({ install: [plugin()] });
  const { result } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: wrapperFor(registry, store),
  });
  const first = result.current;

  act(() => store.setState({ openPanel: "layers" }));

  expect(result.current).toBe(first);
});

test("dims rather than hides while an agent run drives", () => {
  // The package's two-state posture: a capability or entitlement refusal HIDES, and the run
  // lock DIMS with a reason. Anything else would teach a reader that a plugin's item comes and
  // goes for two different reasons they cannot tell apart.
  const store = createUiStore();
  const registry = new StudioPluginEngine<ReactNode>({ install: [plugin()] });
  const { result } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: wrapperFor(registry, store),
  });

  expect(result.current[0]?.disabled).toBe(false);

  act(() => store.getState().setAgentDriving(true));

  expect(result.current).toHaveLength(1);
  expect(result.current[0]?.disabled).toBe(true);
});

test("run reaches the plugin with the host's context and the LATEST target", async () => {
  // The target is read at click time rather than at render time, which is both more correct and
  // what the identity assertions above buy: a row whose segment changed under an open menu runs
  // against the segment the menu is now for.
  const run = vi.fn();
  const registry = new StudioPluginEngine<ReactNode>({
    install: [
      {
        contributions: [{ id: "send", label: "Send", run, slot: "segment.menu" }],
        id: "acme.strava",
      },
    ],
  });
  const store = createUiStore();
  const Wrapper = wrapperFor(registry, store);

  let setSegment: ((id: string) => void) | undefined;
  const Consumer = () => {
    const [segmentId, set] = useState("seg-1");
    setSegment = set;
    const items = usePluginSlot("segment.menu", { itineraryId: "itin-1", segmentId });

    return (
      <button onClick={items[0]?.run} type="button">
        go
      </button>
    );
  };

  const { getByRole } = render(
    <Wrapper>
      <Consumer />
    </Wrapper>,
  );

  act(() => setSegment?.("seg-2"));
  await act(async () => {
    getByRole("button").click();
  });

  expect(run).toHaveBeenCalledTimes(1);
  const call = run.mock.calls[0] ?? [];
  expect(call[1]).toEqual({ itineraryId: "itin-1", segmentId: "seg-2" });
  expect((call[0] as StudioToolContext | undefined)?.ui).toBe(store);
});

test("reports a throwing run to the host, once, beside the contribution", async () => {
  const onError = vi.fn();
  const failure = new Error("the plugin's own failure");
  const registry = new StudioPluginEngine<ReactNode>({
    install: [
      {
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
        id: "acme.strava",
      },
    ],
  });
  const store = createUiStore();
  const binding = { engine: registry, onError };
  const context = contextWith(store);
  const { result } = renderHook(() => usePluginSlot("segment.menu", target), {
    wrapper: ({ children }) => (
      <StudioProvider data={{ context, store }}>
        <StudioPluginsProvider plugins={binding}>{children}</StudioPluginsProvider>
      </StudioProvider>
    ),
  });

  await act(async () => {
    result.current[0]?.run();
  });

  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError.mock.calls[0]?.[0]).toMatchObject({
    contribution: { qualifiedId: "acme.strava:send" },
    error: failure,
    kind: "run",
  });
});

test("useStudioPlugins throws outside a host, naming what to mount", () => {
  // The opposite refusal from the hook above, and the reason is the symptom: a register call
  // that goes nowhere succeeds, installs nothing, and leaves a missing menu item that reads as
  // the studio being broken.
  expect(() => renderHook(() => useStudioPlugins())).toThrow(/MountayaStudioHost/);
});

test("useStudioPlugins hands back the host's own registry", () => {
  const registry = new StudioPluginEngine<ReactNode>();
  const { result } = renderHook(() => useStudioPlugins(), { wrapper: wrapperFor(registry) });

  expect(result.current).toBe(registry);
});
