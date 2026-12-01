// @vitest-environment happy-dom

import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { Layers, MountayaMap } from "@mountaya/elements";
import { MountayaElementsRejectionError } from "@mountaya/elements/errors";
import { LayersSelectionEngine } from "@mountaya/elements/layers";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { type LayersState, useMountayaLayers } from "./useMountayaLayers.js";

/**
 * The composition rules, which are the reason this hook exists at all.
 *
 * Classic overlays replace one another and enrichments stack: properties of the catalogue,
 * not choices a caller makes. Every failure here is silent: two overlays painting the same
 * ground reads as a rendering bug, and an overlay that cannot be turned off reads as a
 * missing feature. Nothing throws, so each rule is asserted.
 */

afterEach(cleanup);

/** Takes `true` alone, so a type probe that stops holding stops compiling. */
const typedAs = <T extends true>(_probe: T): void => {};

/** Whether each of two types is assignable to the other. */
type Alike<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** A catalogue with two classic overlays in one category and two enrichments in another. */
const manifest = (): Layers =>
  ({
    overlays: [
      {
        children: [
          { locales: { en: { name: "Slope" } }, slug: "slopes" },
          { locales: { en: { name: "Snow depth" } }, slug: "snow-depth" },
        ],
        id: "conditions",
        locales: { en: { name: "Conditions" } },
        slug: "conditions",
      },
      {
        children: [
          { locales: { en: { name: "Hillshade" } }, slug: "hillshade" },
          { locales: { en: { name: "Points of interest" } }, slug: "pois" },
        ],
        id: "enrichment",
        locales: { en: { name: "Enrichment" } },
        slug: "enrichment",
      },
    ],
    terrains: [
      { locales: { en: { name: "Topo" } }, slug: "topo" },
      { locales: { en: { name: "Satellite" } }, slug: "satellite" },
    ],
  }) as unknown as Layers;

/** The members of the map a layers picker reads and drives. */
type LayersPickerSlice = Pick<
  MountayaMap,
  | "addEnrichment"
  | "getTerrain"
  | "loadLayers"
  | "removeEnrichment"
  | "setInstant"
  | "setOverlay"
  | "setTerrain"
>;

/**
 * A facade stand-in recording the slot calls, and able to fail one of them on demand.
 *
 * `shows` is the terrain it reports it shows: the catalogue's first unless a case says another,
 * which is what a map built with no `terrain` option draws, and null for a map under a style of
 * the host's own.
 */
const fakeMap = (
  options: { layersFails?: unknown; overlayFails?: unknown; shows?: string | null } = {},
) => {
  const calls: Array<[string, unknown]> = [];
  let reads = 0;

  const map = {
    addEnrichment: async (slug: string) => {
      calls.push(["addEnrichment", slug]);
    },
    getTerrain: () => (options.shows === undefined ? "topo" : options.shows),
    loadLayers: async () => {
      reads += 1;

      if (options.layersFails !== undefined) {
        throw options.layersFails;
      }

      return manifest();
    },
    removeEnrichment: (slug: string) => {
      calls.push(["removeEnrichment", slug]);
    },
    setInstant: async (instant: Date | null) => {
      calls.push(["setInstant", instant]);
    },
    setOverlay: async (slug: string | null) => {
      calls.push(["setOverlay", slug]);
      if (options.overlayFails !== undefined) {
        throw options.overlayFails;
      }
    },
    setTerrain: async (slug: string) => {
      calls.push(["setTerrain", slug]);
    },
    // Held to the map's own members, `getTerrain` among them: a picker over this stand-in reads
    // what a picker over the map reads, by the same signatures.
  } satisfies LayersPickerSlice;

  return { calls, map: map as unknown as MountayaMap, reads: (): number => reads };
};

/**
 * Mounts the hook under a provider holding `map`, under Strict Mode when `strict` says so.
 *
 * Strict Mode is the testing library's root option rather than an element inside the wrapper.
 * React replays a mount's effects only for a Strict Mode at or above the root it mounts, so one
 * placed inside the wrapper doubles the render and never the effect.
 */
const mount = (map: MountayaMap, strict = false) =>
  renderHook(() => useMountayaLayers(), {
    reactStrictMode: strict,
    wrapper: ({ children }: { children: ReactNode }) => (
      <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
    ),
  });

describe("useMountayaLayers", () => {
  test("reads the manifest and partitions it into classic and enrichment categories", async () => {
    const { map } = fakeMap();
    const view = mount(map);

    await waitFor(() => {
      expect(view.result.current.manifest).not.toBeNull();
    });

    expect(view.result.current.classicCategories.map((c) => c.slug)).toEqual(["conditions"]);
    expect(view.result.current.enrichmentCategories.map((c) => c.slug)).toEqual(["enrichment"]);
    expect(view.result.current.terrains.map((t) => t.slug)).toEqual(["topo", "satellite"]);
  });

  test("states the terrain the map reports it shows, without asking the map to switch to it", async () => {
    // A map is built on the terrain its options name, which need not be the catalogue's first.
    // Calling setTerrain here would swap the style for the one already loaded, which wipes and
    // replays every mounted layer for no visible change.
    const { calls, map } = fakeMap({ shows: "satellite" });
    const view = mount(map);

    await waitFor(() => {
      expect(view.result.current.terrain).toBe("satellite");
    });

    expect(calls).toEqual([]);
  });

  test("states no terrain over a map that reports none, rather than the catalogue's first", async () => {
    // A map under a style of the host's own draws no terrain of the catalogue, so a marked row
    // would name a base map nobody is looking at.
    const { calls, map } = fakeMap({ shows: null });
    const view = mount(map);

    await waitFor(() => {
      expect(view.result.current.manifest).not.toBeNull();
    });

    expect(view.result.current.terrain).toBeNull();
    expect(calls).toEqual([]);
  });

  test("a classic overlay replaces the one before it", async () => {
    const { calls, map } = fakeMap();
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));
    expect(view.result.current.overlay).toBe("slopes");

    act(() => view.result.current.setOverlay("snow-depth"));
    expect(view.result.current.overlay).toBe("snow-depth");

    // One slot, set twice: never two overlays over the same ground.
    expect(calls).toEqual([
      ["setOverlay", "slopes"],
      ["setOverlay", "snow-depth"],
    ]);
  });

  test("pressing the selected overlay again clears it", async () => {
    // Without this a classic overlay could never be turned off, only exchanged: the picker
    // is a radio group, and a radio has no off.
    const { calls, map } = fakeMap();
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));
    act(() => view.result.current.setOverlay("slopes"));

    expect(view.result.current.overlay).toBeNull();
    expect(calls).toEqual([
      ["setOverlay", "slopes"],
      ["setOverlay", null],
    ]);
  });

  test("enrichments stack, and toggle off one at a time", async () => {
    const { calls, map } = fakeMap();
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.toggleEnrichment("hillshade"));
    act(() => view.result.current.toggleEnrichment("pois"));

    expect(view.result.current.enrichments).toEqual(["hillshade", "pois"]);

    act(() => view.result.current.toggleEnrichment("hillshade"));

    expect(view.result.current.enrichments).toEqual(["pois"]);
    expect(calls).toEqual([
      ["addEnrichment", "hillshade"],
      ["addEnrichment", "pois"],
      ["removeEnrichment", "hillshade"],
    ]);
  });

  test("pins an instant, held by the selection and asked of the map, and pins none again", async () => {
    const { calls, map } = fakeMap();
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());
    const noon = new Date("2026-03-15T12:00:00Z");

    act(() => view.result.current.setInstant(noon));
    expect(view.result.current.instant).toEqual(noon);

    act(() => view.result.current.setInstant(null));
    expect(view.result.current.instant).toBeNull();
    expect(calls).toEqual([
      ["setInstant", noon],
      ["setInstant", null],
    ]);
  });

  test("an enrichment does not disturb the classic overlay, and vice versa", async () => {
    const { map } = fakeMap();
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));
    act(() => view.result.current.toggleEnrichment("hillshade"));

    expect(view.result.current.overlay).toBe("slopes");
    expect(view.result.current.enrichments).toEqual(["hillshade"]);
  });

  test("drives the map exactly once per press under Strict Mode", async () => {
    // React invokes a state updater twice in development to surface impure ones. A map call
    // written inside an updater therefore fires twice per press (an exclusive overlay set
    // and then cleared by its own second invocation, an enrichment added twice), and only in
    // development, so it never reaches a test that runs the built app.
    //
    // Strict Mode also tears a mount's effects down and sets them up again, and the lifecycle
    // below is how this case knows it ran under that and not only under the doubled render.
    const lifecycle: string[] = [];
    const subscribe = LayersSelectionEngine.prototype.subscribe;
    const spy = vi.spyOn(LayersSelectionEngine.prototype, "subscribe").mockImplementation(function (
      this: LayersSelectionEngine,
      listener: () => void,
    ) {
      lifecycle.push("subscribe");
      const release = subscribe.call(this, listener);

      return () => {
        lifecycle.push("unsubscribe");
        release();
      };
    });
    const { calls, map } = fakeMap();
    const view = mount(map, true);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    expect(spy).toHaveBeenCalled();
    expect(lifecycle).toEqual(["subscribe", "unsubscribe", "subscribe"]);

    act(() => view.result.current.setOverlay("slopes"));
    act(() => view.result.current.toggleEnrichment("hillshade"));

    expect(calls).toEqual([
      ["setOverlay", "slopes"],
      ["addEnrichment", "hillshade"],
    ]);
    expect(view.result.current.overlay).toBe("slopes");
    expect(view.result.current.enrichments).toEqual(["hillshade"]);
  });

  test("keeps the selection when the map refuses it, rather than silently reverting", async () => {
    // The map is the source of truth for what is DRAWN; this hook is the source of truth for
    // what was ASKED FOR. A failed request leaves the two honestly disagreeing, with the
    // error exposed, which is better than a picker that snaps back with no explanation.
    const failure = new Error("tiles unreachable");
    const { map } = fakeMap({ overlayFails: failure });
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));

    await waitFor(() => expect(view.result.current.error).toBe(failure));
    expect(view.result.current.overlay).toBe("slopes");
  });

  test("reports a manifest that could not be read, and stays usable", async () => {
    const failure = new Error("offline");
    const { map } = fakeMap({ layersFails: failure });
    const view = mount(map);

    await waitFor(() => expect(view.result.current.error).toBe(failure));

    expect(view.result.current.manifest).toBeNull();
    expect(view.result.current.terrains).toEqual([]);
    expect(view.result.current.classicCategories).toEqual([]);
  });

  test("states its failure as an Error, whatever the map rejected with", async () => {
    // The engine's answer, read through the binding as it stands: one type for every `error`
    // and every `onError` of the family, and the value a seam rejected with kept as the cause.
    typedAs<Alike<LayersState["error"], Error | null>>(true);
    const { map } = fakeMap({ overlayFails: "the tile host said no" });
    const view = mount(map);
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));

    await waitFor(() => expect(view.result.current.error).not.toBeNull());
    expect(view.result.current.error).toBeInstanceOf(MountayaElementsRejectionError);
    expect(view.result.current.error?.cause).toBe("the tile host said no");
  });

  test("reads the manifest once under Strict Mode", async () => {
    // StrictMode mounts, unmounts and mounts again. The engine behind the hook outlives that, and
    // the second mount joins the read the first one made rather than asking the map again.
    //
    // StrictMode is the testing library's root option, for the reason `mount` gives: React replays
    // a mount's effects only under a StrictMode at or above the root.
    const { map, reads } = fakeMap();
    const seen: LayersState[] = [];
    const Probe = () => {
      seen.push(useMountayaLayers());

      return null;
    };

    render(
      <MountayaElementsProvider map={map}>
        <Probe />
      </MountayaElementsProvider>,
      { reactStrictMode: true },
    );

    await waitFor(() => expect(seen.at(-1)?.manifest).not.toBeNull());

    expect(reads()).toBe(1);
  });

  test("starts a fresh selection when the map is replaced, read from the new map", async () => {
    // A new map draws nothing the previous one did. A selection carried across would mark an
    // overlay as on while nothing draws it, and the next press on it would clear rather than
    // draw.
    const first = fakeMap();
    const second = fakeMap({ shows: "topo" });
    let current = first.map;
    const view = renderHook(() => useMountayaLayers(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MountayaElementsProvider map={current}>{children}</MountayaElementsProvider>
      ),
    });
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));
    act(() => view.result.current.toggleEnrichment("hillshade"));
    act(() => view.result.current.setTerrain("satellite"));

    current = second.map;
    view.rerender();

    // The terrain is the one the new map reports it shows, never the one selected on the old.
    await waitFor(() => expect(view.result.current.terrain).toBe("topo"));
    expect(view.result.current.overlay).toBeNull();
    expect(view.result.current.enrichments).toEqual([]);
    expect(second.reads()).toBe(1);
    expect(second.calls).toEqual([]);

    // And the first press on the new map draws, rather than clearing a selection it never drew.
    act(() => view.result.current.setOverlay("slopes"));
    expect(second.calls).toEqual([["setOverlay", "slopes"]]);
  });

  test("the render that carries a replaced map reads as a fresh selection, never the previous map's", async () => {
    // The engine hears of the new map in an effect, a commit after the render that carries it,
    // and until then its snapshot is the previous map's selection: an overlay marked on that
    // nothing draws on the new map, and a manifest the new map never answered.
    const first = fakeMap();
    const second = fakeMap();
    let current = first.map;
    const seen: LayersState[] = [];
    const view = renderHook(
      () => {
        const state = useMountayaLayers();
        seen.push(state);

        return state;
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <MountayaElementsProvider map={current}>{children}</MountayaElementsProvider>
        ),
      },
    );
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    act(() => view.result.current.setOverlay("slopes"));
    act(() => view.result.current.toggleEnrichment("hillshade"));
    const previous = view.result.current.manifest;

    const before = seen.length;
    current = second.map;
    view.rerender();
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());

    const after = seen.slice(before);
    expect(after.length).toBeGreaterThan(0);
    for (const frame of after) {
      expect(frame.manifest).not.toBe(previous);
      expect(frame.overlay).toBeNull();
      expect(frame.enrichments).toEqual([]);
    }
    expect(seen[before]?.manifest).toBeNull();
    expect(seen[before]?.error).toBeNull();
  });

  test("a picker mounted again over the same map reads what that map was asked to draw", async () => {
    // The built-in panel mounts while it is open and unmounts when it closes, and the map goes
    // on drawing what was chosen. A selection that left with the component would mark the
    // overlay as off, and the next press on it would draw it again where it should clear it.
    const { calls, map } = fakeMap();
    const first = mount(map);
    await waitFor(() => expect(first.result.current.manifest).not.toBeNull());

    act(() => first.result.current.setTerrain("satellite"));
    act(() => first.result.current.setOverlay("slopes"));
    act(() => first.result.current.toggleEnrichment("hillshade"));
    first.unmount();

    const second = mount(map);

    expect(second.result.current.terrain).toBe("satellite");
    expect(second.result.current.overlay).toBe("slopes");
    expect(second.result.current.enrichments).toEqual(["hillshade"]);
    // And the manifest is the one already read, in the first render.
    expect(second.result.current.manifest).not.toBeNull();

    calls.length = 0;
    act(() => second.result.current.setOverlay("slopes"));

    expect(second.result.current.overlay).toBeNull();
    expect(calls).toEqual([["setOverlay", null]]);
  });

  test("two pickers over one map read one selection", async () => {
    const { map } = fakeMap();
    const both = renderHook(() => [useMountayaLayers(), useMountayaLayers()] as const, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
      ),
    });
    await waitFor(() => expect(both.result.current[0].manifest).not.toBeNull());

    act(() => both.result.current[0].setOverlay("slopes"));

    expect(both.result.current[1].overlay).toBe("slopes");
  });

  test("a map that comes back reads the selection it was left with", async () => {
    const first = fakeMap();
    const second = fakeMap();
    let current = first.map;
    const view = renderHook(() => useMountayaLayers(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MountayaElementsProvider map={current}>{children}</MountayaElementsProvider>
      ),
    });
    await waitFor(() => expect(view.result.current.manifest).not.toBeNull());
    act(() => view.result.current.setOverlay("slopes"));

    current = second.map;
    view.rerender();

    expect(view.result.current.overlay).toBeNull();

    current = first.map;
    view.rerender();

    expect(view.result.current.overlay).toBe("slopes");
  });

  test("renders on the server, where nothing subscribes", () => {
    // `"use client"` components still render on the server first. The hook reads its snapshot
    // there without subscribing, and a picker that threw would fail the whole page's render.
    const { map } = fakeMap();
    const Probe = () => {
      const { manifest, terrains } = useMountayaLayers();

      return <output>{manifest === null ? terrains.length : "read"}</output>;
    };

    const html = renderToString(
      <MountayaElementsProvider map={map}>
        <Probe />
      </MountayaElementsProvider>,
    );

    expect(html).toContain("<output>0</output>");
  });

  test("does nothing at all without a map, rather than throwing", async () => {
    // Every element in this package renders before the map exists. A picker that threw here
    // would take the whole control stack down for the first frame of every page load.
    const view = renderHook(() => useMountayaLayers(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MountayaElementsProvider>{children}</MountayaElementsProvider>
      ),
    });

    expect(view.result.current.manifest).toBeNull();
    expect(() => {
      act(() => view.result.current.setOverlay("slopes"));
    }).not.toThrow();
    expect(view.result.current.overlay).toBe("slopes");
  });
});
