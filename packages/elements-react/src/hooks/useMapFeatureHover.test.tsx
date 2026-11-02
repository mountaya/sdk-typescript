// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test } from "vitest";

import type { MountayaMap } from "@mountaya/elements";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { useMapFeatureHover } from "./useMapFeatureHover.js";

afterEach(cleanup);

/** A map whose `featurehover` a case fires by hand, with the properties each feature carries. */
const fakeMap = () => {
  const listeners = new Set<(event: { features: GeoJSON.Feature[] }) => void>();

  const map = {
    on: (event: string, listener: (event: { features: GeoJSON.Feature[] }) => void) => {
      if (event !== "featurehover") {
        return () => undefined;
      }

      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  /** Reports `features` as under the pointer, topmost first, as the map does. */
  const report = (features: GeoJSON.Feature[]): void => {
    act(() => {
      for (const listener of [...listeners]) {
        listener({ features });
      }
    });
  };

  return {
    hover: (...properties: Record<string, unknown>[]) => {
      report(
        properties.map(
          (entry): GeoJSON.Feature => ({
            geometry: { coordinates: [0, 0], type: "Point" },
            properties: entry,
            type: "Feature",
          }),
        ),
      );
    },
    report,
    listeners: () => listeners.size,
    // The hook reads `on` and nothing else of the facade.
    map: map as unknown as MountayaMap,
  };
};

/** Mounts the hook under a provider whose map and switch a case replaces. */
const mountOver = (initial: MountayaMap | null, enabled = true) => {
  const current = { enabled, map: initial };
  const view = renderHook(() => useMapFeatureHover(current.enabled), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <MountayaElementsProvider map={current.map}>{children}</MountayaElementsProvider>
    ),
  });

  return {
    ...view,
    set: (next: Partial<typeof current>) => {
      Object.assign(current, next);
      view.rerender();
    },
  };
};

describe("useMapFeatureHover", () => {
  test("reports the leg and the place under the pointer, the topmost of each", () => {
    const { hover, map } = fakeMap();
    const view = mountOver(map);

    hover({ waypoint_id: "hut" }, { segment_id: "climb" }, { segment_id: "descent" });

    expect(view.result.current).toEqual({ segmentId: "climb", waypointId: "hut" });
  });

  test("reads the property and never the feature's own id", () => {
    const { hover, map } = fakeMap();
    const view = mountOver(map);

    hover({ segment_id: "" }, { segment_id: 7 });

    expect(view.result.current).toEqual({ segmentId: null, waypointId: null });
  });

  test("clears when the pointer leaves, and keeps one answer while nothing changes", () => {
    const { hover, map } = fakeMap();
    const view = mountOver(map);

    hover({ segment_id: "climb" });
    const lit = view.result.current;
    hover({ segment_id: "climb" });

    expect(view.result.current).toBe(lit);

    hover();

    expect(view.result.current).toEqual({ segmentId: null, waypointId: null });
  });

  test("a replaced map reads as nothing hovered, from the render that carries it", () => {
    // The leg lit on the first map is under no pointer on the second.
    const first = fakeMap();
    const second = fakeMap();
    const seen: (string | null)[] = [];
    const current = { map: first.map };
    const view = renderHook(
      () => {
        const hovered = useMapFeatureHover();
        seen.push(hovered.segmentId);

        return hovered;
      },
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <MountayaElementsProvider map={current.map}>{children}</MountayaElementsProvider>
        ),
      },
    );
    first.hover({ segment_id: "climb" });

    const before = seen.length;
    current.map = second.map;
    view.rerender();

    expect(seen.slice(before)).not.toContain("climb");
    expect(view.result.current.segmentId).toBeNull();
    expect(first.listeners()).toBe(0);
    expect(second.listeners()).toBe(1);
  });

  test("reads as nothing hovered once it is switched off, and again when it is switched back on", () => {
    const { hover, listeners, map } = fakeMap();
    const view = mountOver(map);
    hover({ segment_id: "climb" });

    view.set({ enabled: false });

    expect(view.result.current.segmentId).toBeNull();
    expect(listeners()).toBe(0);

    view.set({ enabled: true });

    expect(view.result.current.segmentId).toBeNull();
    expect(listeners()).toBe(1);
  });

  test("a hook switched off reads as nothing hovered, from the render that carries the switch", () => {
    // The effect lets go of the last answer one render later, so the render that carries the
    // switch answers for itself.
    const { hover, map } = fakeMap();
    const seen: (string | null)[] = [];
    const current = { enabled: true };
    const view = renderHook(
      () => {
        const hovered = useMapFeatureHover(current.enabled);
        seen.push(hovered.segmentId);

        return hovered;
      },
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
        ),
      },
    );
    hover({ segment_id: "climb" });
    expect(view.result.current.segmentId).toBe("climb");

    const before = seen.length;
    current.enabled = false;
    view.rerender();

    expect(seen.length).toBeGreaterThan(before);
    expect(seen.slice(before)).not.toContain("climb");
  });

  test("reads as nothing hovered once the map goes", () => {
    const { hover, map } = fakeMap();
    const view = mountOver(map);
    hover({ waypoint_id: "hut" });

    view.set({ map: null });

    expect(view.result.current).toEqual({ segmentId: null, waypointId: null });
  });

  test("reports what is hovered on the map that replaced the first", () => {
    const first = fakeMap();
    const second = fakeMap();
    const view = mountOver(first.map);
    first.hover({ segment_id: "climb" });

    view.set({ map: second.map });
    second.hover({ segment_id: "descent" }, { waypoint_id: "col" });

    expect(view.result.current).toEqual({ segmentId: "descent", waypointId: "col" });
  });

  test("answers one object for nothing hovered, across renders and across a clear", () => {
    // What a memoised child compares: a new object for the same absence would render it for
    // every pointer move over the bare map.
    const { hover, map } = fakeMap();
    const view = mountOver(map);
    const idle = view.result.current;

    view.rerender();
    hover({ kind: "poi" });
    hover();

    expect(view.result.current).toBe(idle);
    expect(view.result.current).toEqual({ segmentId: null, waypointId: null });
  });

  test("reads a feature that carries no properties as carrying neither id", () => {
    const { map, report } = fakeMap();
    const view = mountOver(map);

    report([
      { geometry: { coordinates: [0, 0], type: "Point" }, properties: null, type: "Feature" },
      {
        geometry: { coordinates: [0, 0], type: "Point" },
        properties: { waypoint_id: "hut" },
        type: "Feature",
      },
    ]);

    expect(view.result.current).toEqual({ segmentId: null, waypointId: "hut" });
  });

  test("with no map it reads as nothing hovered, and stops listening when it unmounts over one", () => {
    const { listeners, map } = fakeMap();
    const idle = mountOver(null);
    expect(idle.result.current).toEqual({ segmentId: null, waypointId: null });

    const view = mountOver(map);
    expect(listeners()).toBe(1);

    view.unmount();

    expect(listeners()).toBe(0);
  });

  test("mounted switched off it listens to nothing", () => {
    const { hover, listeners, map } = fakeMap();
    const view = mountOver(map, false);

    hover({ segment_id: "climb" });

    expect(listeners()).toBe(0);
    expect(view.result.current.segmentId).toBeNull();
  });
});
