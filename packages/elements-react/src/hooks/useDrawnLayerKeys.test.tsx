// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { LayerRank, type MountayaMap } from "@mountaya/elements";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { useDrawnLayerKeys } from "./useDrawnLayerKeys.js";

afterEach(cleanup);

/**
 * A map that keeps the contract the hook reads: one frozen list per rank from a change to the
 * next, and `displaychange` at each change.
 */
const fakeMap = (initial: Readonly<Record<string, readonly string[]>>) => {
  const listeners = new Set<() => void>();
  const asked: (LayerRank | undefined)[] = [];
  let drawn = initial;
  let held = new Map<string, readonly string[]>();

  const map = {
    drawnLayerKeys: (rank?: LayerRank) => {
      asked.push(rank);
      const slot = rank === undefined ? "" : String(rank);
      const answer = held.get(slot) ?? Object.freeze([...(drawn[slot] ?? [])]);
      held.set(slot, answer);

      return answer;
    },
    on: (event: string, listener: () => void) => {
      if (event !== "displaychange") {
        return () => undefined;
      }

      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    asked,
    change: (next: Readonly<Record<string, readonly string[]>> = drawn) => {
      drawn = next;
      held = new Map();
      act(() => {
        for (const listener of [...listeners]) {
          listener();
        }
      });
    },
    listeners: () => listeners.size,
    map: map as unknown as MountayaMap,
  };
};

const under =
  (map: MountayaMap | null) =>
  ({ children }: { readonly children: ReactNode }) => (
    <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
  );

describe("useDrawnLayerKeys", () => {
  test("answers the keys the map draws at the rank asked for", () => {
    const { asked, map } = fakeMap({ "": ["hillshade", "parking"], [LayerRank.POI]: ["parking"] });

    const ranked = renderHook(() => useDrawnLayerKeys(LayerRank.POI), { wrapper: under(map) });
    const every = renderHook(() => useDrawnLayerKeys(), { wrapper: under(map) });

    expect(ranked.result.current).toEqual(["parking"]);
    expect(every.result.current).toEqual(["hillshade", "parking"]);
    expect(asked).toContain(LayerRank.POI);
    expect(asked).toContain(undefined);
  });

  test("renders its caller again at a displaychange, with the list read anew", () => {
    const { change, map } = fakeMap({ [LayerRank.POI]: [] });
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useDrawnLayerKeys(LayerRank.POI);
      },
      { wrapper: under(map) },
    );
    const mounted = renders;

    change({ [LayerRank.POI]: ["parking"] });

    expect(result.current).toEqual(["parking"]);
    expect(renders - mounted).toBe(1);
  });

  test("renders its caller again for a change that leaves the list as it was", () => {
    // A key hidden or shown changes no list and is still a change a caller reads the map for.
    const { change, map } = fakeMap({ [LayerRank.POI]: ["parking"] });
    let renders = 0;
    renderHook(
      () => {
        renders += 1;

        return useDrawnLayerKeys(LayerRank.POI);
      },
      { wrapper: under(map) },
    );
    const mounted = renders;

    change();

    expect(renders - mounted).toBe(1);
  });

  test("keeps one list between two changes", () => {
    const { map } = fakeMap({ [LayerRank.POI]: ["parking"] });
    const { rerender, result } = renderHook(() => useDrawnLayerKeys(LayerRank.POI), {
      wrapper: under(map),
    });
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });

  test("answers an empty list with no map, one array across renders", () => {
    const { rerender, result } = renderHook(() => useDrawnLayerKeys(LayerRank.POI), {
      wrapper: under(null),
    });
    const first = result.current;

    rerender();

    expect(first).toEqual([]);
    expect(result.current).toBe(first);
  });

  test("releases its subscription when it unmounts", () => {
    const { listeners, map } = fakeMap({ [LayerRank.POI]: ["parking"] });
    const { unmount } = renderHook(() => useDrawnLayerKeys(LayerRank.POI), {
      wrapper: under(map),
    });

    expect(listeners()).toBe(1);

    unmount();

    expect(listeners()).toBe(0);
  });

  test("renders on a server, where no map is built", () => {
    const Reader = () => <output>{useDrawnLayerKeys(LayerRank.POI).length}</output>;

    expect(
      renderToString(
        <MountayaElementsProvider>
          <Reader />
        </MountayaElementsProvider>,
      ),
    ).toContain("0");
  });
});
