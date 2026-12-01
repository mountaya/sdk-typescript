// @vitest-environment happy-dom

import { runInNewContext } from "node:vm";

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { Layers, MountayaMap } from "@mountaya/elements";
import { MountayaElementsRejectionError } from "@mountaya/elements/errors";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { useMountayaLayersManifest } from "./useMountayaLayersManifest.js";

/**
 * The catalogue read, held to the one property that makes it worth having: it comes off the
 * MAP, so a surface reading the manifest and the map drawing the tiles cannot disagree.
 */

afterEach(cleanup);

const manifest = (): Layers =>
  ({
    overlays: [{ children: [{ slug: "slopes" }], id: "conditions", slug: "conditions" }],
    terrains: [{ slug: "topo" }],
  }) as unknown as Layers;

/**
 * A facade stand-in that counts catalogue reads, and can fail one on demand.
 *
 * It models BOTH of the facade's reads, because the hook uses both: `loadLayers()` resolves once
 * and stores what it resolved, and `getLayers()` answers that store synchronously. A double
 * that offered only the promise would make the warm path untestable, and passing, since a
 * hook that never called the synchronous read would look identical.
 */
const fakeMap = (options: { fails?: unknown } = {}) => {
  let reads = 0;
  let resolved: Layers | undefined;
  let layers = manifest();
  const changes = new Set<() => void>();

  const map = {
    getLayers: () => resolved,
    loadLayers: async () => {
      reads += 1;
      // A read answers a turn later, as the map's does over its client.
      await Promise.resolve();
      if (options.fails !== undefined) {
        throw options.fails;
      }
      resolved = layers;
      for (const listener of changes) {
        listener();
      }

      return layers;
    },
    on: (event: string, listener: () => void) => {
      if (event !== "layerschange") {
        return () => {};
      }
      changes.add(listener);

      return () => {
        changes.delete(listener);
      };
    },
  } as unknown as MountayaMap;

  return {
    get layers() {
      return layers;
    },
    listeners: () => changes.size,
    map,
    reads: () => reads,
    /** Moves the scope as `setLayersOrganization` does: the catalogue held is dropped and told. */
    switchScope: (): Layers => {
      layers = manifest();
      resolved = undefined;
      for (const listener of changes) {
        listener();
      }

      return layers;
    },
  };
};

const wrap = (map: MountayaMap) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
  );

  return Wrapper;
};

test("answers the catalogue the map holds", async () => {
  const { layers, map } = fakeMap();

  const { result } = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(map) });

  // Null until the read lands, rather than an empty catalogue: a caller rendering a picker off
  // an empty list would draw "no terrains available" for the length of one round trip, which is
  // a different statement from "not yet".
  expect(result.current.manifest).toBeNull();

  await waitFor(() => {
    expect(result.current.manifest).toBe(layers);
  });

  // The same object the map resolved, not a copy. Identity is the assertion because it is what
  // proves there is one catalogue: a hook that fetched its own would satisfy a deep-equality
  // check on the same wire response and still be a second cache.
  expect(result.current.error).toBeNull();
});

test("reports what the read rejected with", async () => {
  const failure = new Error("the credential may not read the catalogue");
  const { map } = fakeMap({ fails: failure });

  const { result } = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(map) });

  // A refusal is a real answer (an agreement that reaches no overlays, a key whose quota is spent),
  // so it is reported rather than swallowed into a manifest that stays null forever, which a
  // caller cannot tell from a slow network.
  await waitFor(() => {
    expect(result.current.error).toBe(failure);
  });
  expect(result.current.manifest).toBeNull();
});

test("reports a rejection that is no Error as one, with the value as its cause", async () => {
  // A map built over a seam of the host's own can reject with anything. The reader of `error`
  // is handed an Error either way, as every `onError` is, and the value is kept on it.
  const { map } = fakeMap({ fails: "quota spent" });

  const { result } = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(map) });

  // The family's one wrap, so a reader tells a value of the host's own from an error thrown.
  await waitFor(() => {
    expect(result.current.error).toBeInstanceOf(MountayaElementsRejectionError);
  });
  expect(result.current.error?.cause).toBe("quota spent");
  expect(result.current.error?.message).toContain("layers catalogue");
  expect(result.current.manifest).toBeNull();
});

test("reports an Error of another realm as it was thrown", async () => {
  // An error made in a frame or a worker is no instance of this realm's `Error`.
  const foreign: unknown = runInNewContext("new Error('the frame said no')");
  const { map } = fakeMap({ fails: foreign });

  const { result } = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(map) });

  await waitFor(() => {
    expect(result.current.error).not.toBeNull();
  });
  expect(foreign instanceof Error).toBe(false);
  expect(result.current.error).toBe(foreign);
});

test("stays inert with no map in context", () => {
  const { result } = renderHook(() => useMountayaLayersManifest());

  // The catalogue belongs to the map, so with no map there is nothing to read YET rather than
  // an error to raise: an element mounted before its map has loaded is the ordinary case, and a
  // throw there would make every caller guard a lifecycle they do not own.
  expect(result.current.manifest).toBeNull();
  expect(result.current.error).toBeNull();
});

test("reads a resolved catalogue in its first render, so a remount never flashes empty", async () => {
  const { layers, map } = fakeMap();

  // The first mount is COLD: nothing has read the catalogue, so one render with no manifest is
  // unavoidable and correct, since something has to do the reading.
  const first = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(map) });
  expect(first.result.current.manifest).toBeNull();
  await waitFor(() => {
    expect(first.result.current.manifest).toBe(layers);
  });
  first.unmount();

  // The second is WARM, and this is the regression. A hook that only awaited `loadLayers()` would
  // render null here too (the promise resolves a microtask later however long its value has
  // been in memory), so a studio opening and closing a panel would flash an empty overlay list
  // every single time. The very first observed value must already be the catalogue.
  const observed: Array<Layers | null> = [];
  const second = renderHook(
    () => {
      const state = useMountayaLayersManifest();
      observed.push(state.manifest);

      return state;
    },
    { wrapper: wrap(map) },
  );

  expect(observed[0]).toBe(layers);
  expect(observed).not.toContain(null);
  expect(second.result.current.manifest).toBe(layers);
});

test("does not re-read the catalogue when the caller re-renders", async () => {
  const { map, reads } = fakeMap();

  const { rerender, result } = renderHook(() => useMountayaLayersManifest(), {
    wrapper: wrap(map),
  });

  await waitFor(() => {
    expect(result.current.manifest).not.toBeNull();
  });

  rerender();
  rerender();

  // The effect is keyed on the map alone. `MountayaMap.loadLayers()` memoizes, so a re-read would
  // cost nothing on the wire, but it would still set state on every render that asked, and a
  // hook several surfaces mount at once is exactly where that becomes a render loop.
  expect(reads()).toBe(1);
});

test("follows a scope switch: the dropped catalogue goes at once, and the new scope's arrives", async () => {
  // A scope's catalogue names that scope in every overlay URL, so a picker that kept showing the
  // previous scope's overlays would offer tiles the new scope may not draw.
  const held = fakeMap();
  const { result } = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(held.map) });
  await waitFor(() => expect(result.current.manifest).toBe(held.layers));
  const before = held.layers;

  let next: Layers | undefined;
  act(() => {
    next = held.switchScope();
  });

  expect(result.current.manifest).toBeNull();
  await waitFor(() => expect(result.current.manifest).toBe(next));
  expect(result.current.manifest).not.toBe(before);
  expect(held.reads()).toBe(2);
});

test("lets go of the map's layerschange as it unmounts", async () => {
  const held = fakeMap();
  const view = renderHook(() => useMountayaLayersManifest(), { wrapper: wrap(held.map) });
  await waitFor(() => expect(view.result.current.manifest).toBe(held.layers));
  expect(held.listeners()).toBe(1);

  view.unmount();

  expect(held.listeners()).toBe(0);
});

/** Mounts the hook under a provider whose map a case replaces. */
const mountOver = (initial: MountayaMap | null) => {
  let current = initial;
  const seen: (Layers | null)[] = [];
  const view = renderHook(
    () => {
      const answer = useMountayaLayersManifest();
      seen.push(answer.manifest);

      return answer;
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MountayaElementsProvider map={current}>{children}</MountayaElementsProvider>
      ),
    },
  );

  return {
    ...view,
    replace: (next: MountayaMap | null) => {
      current = next;
      view.rerender();
    },
    seen,
  };
};

test("a replaced map answers nothing of the previous map's, from the render that carries it", async () => {
  // A surface that mounts this catalogue's sources would mount the old credential's on the new
  // map for as long as the new read took.
  const first = fakeMap();
  const second = fakeMap();
  const view = mountOver(first.map);
  await waitFor(() => expect(view.result.current.manifest).toBe(first.layers));

  const before = view.seen.length;
  view.replace(second.map);

  expect(view.seen.slice(before)).not.toContain(first.layers);
  expect(view.result.current.manifest).toBeNull();

  await waitFor(() => expect(view.result.current.manifest).toBe(second.layers));
});

test("a replaced map that already holds its catalogue answers it in the render that carries it", async () => {
  const first = fakeMap();
  const second = fakeMap();
  await second.map.loadLayers();
  const view = mountOver(first.map);
  await waitFor(() => expect(view.result.current.manifest).toBe(first.layers));

  const before = view.seen.length;
  view.replace(second.map);

  expect(view.seen.slice(before).every((manifest) => manifest === second.layers)).toBe(true);
});

test("a map that goes away takes its catalogue and its failure with it", async () => {
  const held = fakeMap();
  const view = mountOver(held.map);
  await waitFor(() => expect(view.result.current.manifest).toBe(held.layers));

  view.replace(null);

  expect(view.result.current).toEqual({ error: null, manifest: null });

  const failing = fakeMap({ fails: new Error("401") });
  view.replace(failing.map);
  await waitFor(() => expect(view.result.current.error).toBeInstanceOf(Error));

  view.replace(null);

  expect(view.result.current).toEqual({ error: null, manifest: null });
});

test("a failed read on one map is not reported for the next", async () => {
  const failing = fakeMap({ fails: new Error("401") });
  const working = fakeMap();
  const view = mountOver(failing.map);
  await waitFor(() => expect(view.result.current.error).toBeInstanceOf(Error));

  view.replace(working.map);

  expect(view.result.current.error).toBeNull();

  await waitFor(() => expect(view.result.current.manifest).toBe(working.layers));
  expect(view.result.current.error).toBeNull();
});

test("an answer owed to a replaced map never lands", async () => {
  // The first map's read resolves after the provider moved on: it is that map's catalogue and
  // not the answer to the question now asked.
  let settle: (layers: Layers) => void = () => undefined;
  const slow = {
    getLayers: () => undefined,
    loadLayers: () =>
      new Promise<Layers>((resolve) => {
        settle = resolve;
      }),
    on: () => () => {},
  } as unknown as MountayaMap;
  const view = mountOver(slow);

  view.replace(null);
  await act(async () => {
    settle(manifest());
    await Promise.resolve();
  });

  expect(view.result.current).toEqual({ error: null, manifest: null });
});
