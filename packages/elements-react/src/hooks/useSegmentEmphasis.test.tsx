// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test } from "vite-plus/test";

import type { MountayaMap } from "@mountaya/elements";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { useSegmentEmphasis } from "./useSegmentEmphasis.js";

afterEach(cleanup);

const climb: GeoJSON.Geometry = {
  coordinates: [
    [6.86, 45.92],
    [6.87, 45.93],
  ],
  type: "LineString",
};

const descent: GeoJSON.Geometry = {
  coordinates: [
    [6.87, 45.93],
    [6.89, 45.91],
  ],
  type: "LineString",
};

/** A map that keeps every write to its emphasis slot, in the order they were made. */
const emphasisMap = () => {
  const writes: (
    | {
        readonly feature: GeoJSON.Feature | null;
        readonly options: unknown;
        readonly write: "set";
      }
    | { readonly write: "clear" }
  )[] = [];
  const map: Pick<MountayaMap, "clearEmphasis" | "setEmphasis"> = {
    clearEmphasis: () => {
      writes.push({ write: "clear" });
    },
    setEmphasis: (feature, options) => {
      writes.push({ feature, options, write: "set" });
    },
  };

  return {
    /** The writes in order, each as the word for what it did. */
    kinds: (): string[] => writes.map((entry) => entry.write),
    // The hook reads the two members above and nothing else of the facade.
    map: map as MountayaMap,
    writes,
  };
};

interface Lit {
  color?: string | undefined;
  geometry: GeoJSON.Geometry | null;
  map: MountayaMap | null;
}

/** Mounts the hook under a provider whose map, and whose lit leg, a case replaces. */
const mountEmphasis = (initial: Lit, strict = false) => {
  const current: Lit = { ...initial };
  const view = renderHook(
    () => useSegmentEmphasis(current.geometry, current.color === undefined ? undefined : current),
    {
      reactStrictMode: strict,
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <MountayaElementsProvider map={current.map}>{children}</MountayaElementsProvider>
      ),
    },
  );

  return {
    ...view,
    set: (next: Partial<Lit>) => {
      Object.assign(current, next);
      view.rerender();
    },
  };
};

describe("useSegmentEmphasis", () => {
  test("lights the leg it is handed, as a feature of that geometry alone", () => {
    const { map, writes } = emphasisMap();

    mountEmphasis({ geometry: climb, map });

    expect(writes).toEqual([
      {
        feature: { geometry: climb, properties: {}, type: "Feature" },
        options: { color: undefined },
        write: "set",
      },
    ]);
  });

  test("draws the lit stretch in the colour it is given", () => {
    const { map, writes } = emphasisMap();

    mountEmphasis({ color: "#c2410c", geometry: climb, map });

    expect(writes[0]).toMatchObject({ options: { color: "#c2410c" }, write: "set" });
  });

  test("draws the lit leg again when its colour changes under it", () => {
    const { kinds, map, writes } = emphasisMap();
    const view = mountEmphasis({ color: "#c2410c", geometry: climb, map });

    view.set({ color: "#1d4ed8" });

    expect(kinds()).toEqual(["set", "set"]);
    expect(writes[1]).toMatchObject({
      feature: { geometry: climb },
      options: { color: "#1d4ed8" },
    });
  });

  test("never clears a slot it did not write: mounted over no leg, and unmounted", () => {
    // Two tables over one map each mount this hook. One that cleared on principle would wipe
    // the stretch the other had just lit.
    const { map, writes } = emphasisMap();
    const view = mountEmphasis({ geometry: null, map });

    view.set({ color: "#c2410c" });
    view.unmount();

    expect(writes).toEqual([]);
  });

  test("clears once when the pointer leaves the leg, and not again while no leg is lit", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map });

    view.set({ geometry: null });
    view.rerender();
    view.set({ color: "#c2410c" });

    expect(kinds()).toEqual(["set", "clear"]);
  });

  test("replaces the lit leg with the next one, with no clear in between", () => {
    const { kinds, map, writes } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map });

    view.set({ geometry: descent });

    expect(kinds()).toEqual(["set", "set"]);
    expect(writes[1]).toMatchObject({ feature: { geometry: descent } });
  });

  test("writes nothing for a render that changes neither the leg, the colour nor the map", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map });

    view.rerender();
    view.rerender();

    expect(kinds()).toEqual(["set"]);
  });

  test("clears the stretch when it unmounts", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map });

    view.unmount();

    expect(kinds()).toEqual(["set", "clear"]);
  });

  test("clears nothing at the unmount once the pointer has left", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map });

    view.set({ geometry: null });
    view.unmount();

    expect(kinds()).toEqual(["set", "clear"]);
  });

  test("a map that replaces the first has the leg lit on it, and the first is cleared", () => {
    // Left alone, the line would be stranded on a map nothing points at any more.
    const first = emphasisMap();
    const second = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map: first.map });

    view.set({ map: second.map });

    expect(first.kinds()).toEqual(["set", "clear"]);
    expect(second.kinds()).toEqual(["set"]);

    view.unmount();

    expect(first.kinds()).toEqual(["set", "clear"]);
    expect(second.kinds()).toEqual(["set", "clear"]);
  });

  test("a map that goes is cleared, and nothing is written with no map", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map });

    view.set({ map: null });
    view.set({ geometry: descent });
    view.unmount();

    expect(kinds()).toEqual(["set", "clear"]);
  });

  test("a map that replaces the first while no leg is lit writes to neither", () => {
    const first = emphasisMap();
    const second = emphasisMap();
    const view = mountEmphasis({ geometry: null, map: first.map });

    view.set({ map: second.map });
    view.unmount();

    expect(first.writes).toEqual([]);
    expect(second.writes).toEqual([]);
  });

  test("with no map it does nothing, and lights the leg once a map arrives", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map: null });

    view.set({ map });

    expect(kinds()).toEqual(["set"]);
  });

  test("leaves the leg lit under a development double mount, and clears it once at the end", () => {
    const { kinds, map } = emphasisMap();
    const view = mountEmphasis({ geometry: climb, map }, true);

    // Mounted, torn down and mounted again: what stands is a lit leg.
    expect(kinds()).toEqual(["set", "clear", "set"]);

    view.unmount();

    expect(kinds()).toEqual(["set", "clear", "set", "clear"]);
  });
});
