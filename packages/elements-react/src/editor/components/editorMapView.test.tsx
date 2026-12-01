// @vitest-environment happy-dom

import { act, type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { IconProvider, MountayaMap } from "@mountaya/elements";
import type { VideoSeam } from "@mountaya/elements/editor";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { BASEMAP_ATTRIBUTION } from "@mountaya/elements/style";

import elementsManifest from "../../../../elements/package.json" with { type: "json" };
import type { MapViewProps } from "../../components/MapView.js";
import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import type { EditorMapViewProps } from "./EditorMapView.js";

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/**
 * The header every request the map's derived transform claims names the SDK in, beside the
 * credential: the version every `@mountaya/*` package is published at.
 */
const sdkHeader = { "X-Mountaya-Client": `mountaya-typescript/${elementsManifest.version}` };

/** Whether two types are assignable to one another, each way. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// The map constructor touches a WebGL canvas happy-dom cannot provide, so stub
// maplibre-gl down to the slice MountayaMap and the map surfaces call at construction: a Map
// class that records its constructor options and resize calls, answers whether the
// style has loaded, keeps the one-shot listeners the facade registers, and accepts
// the persistent registrations the map binds for itself. MapLibreClient and
// MapLibreViewClient are stubbed so no real client wiring runs; a surface only needs its
// client to construct + dispose, and the options it was constructed with are captured so the
// video seam can be asserted.
//
// Readiness is modelled rather than stubbed to a boolean, because a surface waits on
// the facade's `whenReady()` and that resolves out of exactly these two answers: an
// already-loaded style resolves immediately, and an unloaded one waits for the first of
// `idle` or a `styledata` after which the style reports loaded. A double that resolved
// unconditionally would pass the "nothing resolves early" assertion by never having been
// asked.
const { mapInstances } = vi.hoisted(() => ({
  mapInstances: [] as Array<{
    finishLoading: () => void;
    fire: (event: string, payload: unknown) => void;
    options: Record<string, unknown>;
    removed: boolean;
    resizeCount: number;
    styleLoaded: boolean;
  }>,
}));

vi.mock("maplibre-gl", () => {
  /** A number an option states, or what MapLibre holds when the option is left out. */
  const statedOr = (stated: unknown, otherwise: number): number =>
    typeof stated === "number" ? stated : otherwise;

  class FakeMap {
    onceHandlers = new Map<string, Array<() => void>>();
    options: Record<string, unknown>;
    removed = false;
    resizeCount = 0;
    styleLoaded = false;
    // The camera and the zoom window MapLibre holds. Each is seeded from the option the map is
    // built with and falls back to MapLibre's own default, the window to the one MapLibre
    // builds every map with. `remove` leaves them as they stand, as MapLibre's does, which is
    // what lets the facade answer a camera for a map that is gone.
    bearing: number;
    center: { lat: number; lng: number };
    maxZoom: number;
    minZoom: number;
    pitch: number;
    zoom: number;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      const [lng, lat]: readonly unknown[] = Array.isArray(options.center) ? options.center : [];
      this.bearing = statedOr(options.bearing, 0);
      this.center = { lat: statedOr(lat, 0), lng: statedOr(lng, 0) };
      this.maxZoom = statedOr(options.maxZoom, 22);
      this.minZoom = statedOr(options.minZoom, -2);
      this.pitch = statedOr(options.pitch, 0);
      this.zoom = statedOr(options.zoom, 0);
      mapInstances.push(this);
    }
    getBearing(): number {
      return this.bearing;
    }
    getCenter(): { lat: number; lng: number } {
      return { ...this.center };
    }
    // The element the map was built into, where MapLibre draws its controls.
    getContainer(): HTMLElement {
      return this.options.container as HTMLElement;
    }
    getMaxZoom(): number {
      return this.maxZoom;
    }
    getMinZoom(): number {
      return this.minZoom;
    }
    getPitch(): number {
      return this.pitch;
    }
    getZoom(): number {
      return this.zoom;
    }
    // A limit set to null or left out goes back to MapLibre's own, and the camera is brought
    // inside the window that results, as MapLibre brings it.
    setMaxZoom(next?: number | null): this {
      this.maxZoom = next ?? 22;
      this.zoom = Math.min(this.zoom, this.maxZoom);

      return this;
    }
    setMinZoom(next?: number | null): this {
      this.minZoom = next ?? -2;
      this.zoom = Math.max(this.zoom, this.minZoom);

      return this;
    }
    // A move with no animation: each member the pose states lands at once, the zoom held to
    // the window.
    jumpTo(pose: {
      bearing?: number;
      center?: readonly [number, number];
      pitch?: number;
      zoom?: number;
    }): this {
      this.bearing = pose.bearing ?? this.bearing;
      this.center =
        pose.center === undefined ? this.center : { lat: pose.center[1], lng: pose.center[0] };
      this.pitch = pose.pitch ?? this.pitch;
      this.zoom =
        pose.zoom === undefined
          ? this.zoom
          : Math.min(this.maxZoom, Math.max(this.minZoom, pose.zoom));

      return this;
    }
    // Persistent listeners are kept in a live registry, not dropped. The readiness wait
    // attaches through `on` and detaches itself when it fires, so a double that swallowed
    // `on` would report a map that never becomes ready however the style behaved.
    // MapLibre's `on`/`off` take the handler last, with an optional layer id in the middle.
    listeners = new Map<string, Set<(payload?: unknown) => void>>();
    on(event: string, second: unknown, third?: unknown): this {
      const handler = (third ?? second) as (payload?: unknown) => void;
      const handlers = this.listeners.get(event) ?? new Set<(payload?: unknown) => void>();
      handlers.add(handler);
      this.listeners.set(event, handlers);

      return this;
    }
    off(event: string, second: unknown, third?: unknown): this {
      this.listeners.get(event)?.delete((third ?? second) as (payload?: unknown) => void);

      return this;
    }
    // MapLibre reports to every persistent listener of an event, with the event it built. The
    // facade hears its failures this way: a refused style, a tile the server failed on.
    fire(event: string, payload: unknown): void {
      for (const handler of [...(this.listeners.get(event) ?? [])]) {
        handler(payload);
      }
    }
    once(event: string, fn: () => void): this {
      const handlers = this.onceHandlers.get(event) ?? [];
      handlers.push(fn);
      this.onceHandlers.set(event, handlers);

      return this;
    }
    isStyleLoaded(): boolean {
      return this.styleLoaded;
    }
    resize(): void {
      this.resizeCount += 1;
    }
    remove(): void {
      this.removed = true;
    }
    // MapLibre 6 holds the missing-sprite resolver on the map rather than taking it as a
    // `styleimagemissing` listener. The editor client installs one as it builds, so a
    // double without it throws before the view has mounted.
    setMissingStyleImageResolver(): void {}
    // The style settles: MapLibre reports it loaded and fires `idle`, which is the
    // pair the facade's readiness wait is written against. One-shot handlers clear
    // as they fire, exactly as MapLibre's do; the persistent ones are snapshotted
    // because the readiness wait detaches both halves of itself as it releases.
    finishLoading(): void {
      this.styleLoaded = true;
      const once = this.onceHandlers.get("idle") ?? [];
      this.onceHandlers.delete("idle");
      for (const handler of [...(this.listeners.get("idle") ?? []), ...once]) {
        handler();
      }
    }
  }

  // Named exports only. MapLibre 6 is ESM-only and publishes no default, so a `default` here
  // would model a shape the real package does not have.
  //
  // The worker seam is part of that shape: `MountayaMap` settles the tile worker before it
  // constructs a map. `getWorkerUrl` answers truthy so the facade takes its "somebody already
  // chose" path; the real path resolves a package specifier that only exists once the package
  // is built, which is the examples' build to prove and not this suite's.
  return {
    getVersion: () => "6.10.0",
    getWorkerUrl: () => "https://example.test/maplibre-gl-worker.mjs",
    setWorkerUrl: () => {},
    Map: FakeMap,
  };
});

const { builtClients, clientOptions } = vi.hoisted(() => ({
  builtClients: [] as string[],
  clientOptions: [] as Array<{ initialViewHash?: boolean; video?: VideoSeam }>,
}));

vi.mock("@mountaya/elements/editor", async () => ({
  ...(await vi.importActual<typeof import("@mountaya/elements/editor")>(
    "@mountaya/elements/editor",
  )),
  MapLibreClient: class {
    constructor(_map: unknown, options: { initialViewHash?: boolean; video?: VideoSeam }) {
      clientOptions.push(options);
      builtClients.push("MapLibreClient");
    }
    dispose(): void {}
  },
}));

vi.mock("@mountaya/elements/view", async () => ({
  ...(await vi.importActual<typeof import("@mountaya/elements/view")>("@mountaya/elements/view")),
  MapLibreViewClient: class {
    constructor(_map: unknown, options: { initialViewHash?: boolean; video?: VideoSeam }) {
      clientOptions.push(options);
      builtClients.push("MapLibreViewClient");
    }
    dispose(): void {}
  },
}));

const { EditorMapView } = await import("./EditorMapView.js");
const { ViewerMapView } = await import("./ViewerMapView.js");

/**
 * The two map surfaces, each with the client class it builds. They are one lifecycle over two
 * clients, so every case below holds both.
 */
const surfaces = [
  { client: "MapLibreClient", name: "EditorMapView", Surface: EditorMapView },
  { client: "MapLibreViewClient", name: "ViewerMapView", Surface: ViewerMapView },
] as const;

// The SDK client MountayaMap holds. Nothing in these tests fetches, so only the
// transport projection the map reads at construction to build its own request
// transform is modelled: the caller's transformRequest is what MapLibre ends up with.
const client = {
  transport: { mapCredential: { cookie: true }, tilesBaseUrl: "https://tiles.test" },
} as unknown as EditorMapViewProps["client"];

// FakeResizeObserver records each observer constructed and fires its callback on demand, so a
// case can hold that a map surface observes no container of its own: happy-dom ships no
// ResizeObserver, and the fake map constructs none.
const { resizeObservers } = vi.hoisted(() => ({
  resizeObservers: [] as Array<{ changed: () => void }>,
}));

class FakeResizeObserver {
  constructor(private readonly callback: () => void) {
    resizeObservers.push(this);
  }
  /** Reports a change of the observed size, as the browser would. */
  changed(): void {
    this.callback();
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

let container: HTMLDivElement;
let root: Root;

const renderMapView = (node: ReactNode): void => {
  flushSync(() => root.render(node));
};

beforeEach(() => {
  mapInstances.length = 0;
  resizeObservers.length = 0;
  builtClients.length = 0;
  clientOptions.length = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);

  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  flushSync(() => root.unmount());
  vi.unstubAllGlobals();
});

/** How many microtask turns {@link settle} runs: more than any path through the view takes. */
const SETTLE_TURNS = 32;

/**
 * Lets every queued microtask run, on no timer and no task.
 *
 * The readiness announcement crosses several awaits: the facade's wait resolves, then the
 * promise EditorMapView chained onto it. A count of turns fitted to that path would pin the
 * shape of an implementation, so the drain runs many more turns than the path takes.
 *
 * A drain and no condition to wait for, because some of the checks that follow it are absences
 * (nothing announced before the style is ready, nothing handed to a surface already gone), and
 * an absence has no moment to wait for. The announcements ride microtasks alone, so the drain
 * reaches every one that does arrive, and it bounds them as well: a poll would pass two
 * announcements a task apart, which is the gap the test expecting both together refuses.
 */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
    await Promise.resolve();
  }
};

describe.each(surfaces)("$name", ({ client: builds, Surface }) => {
  test("leaves the canvas to the renderer, which follows its container itself", () => {
    // MapLibre observes its container and resizes the canvas to it. A second observer here
    // would resize the canvas twice for every change of the container.
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);
    const map = mapInstances[0];

    expect(resizeObservers).toHaveLength(0);
    expect(map?.options.trackResize).not.toBe(false);
    expect(map?.resizeCount).toBe(0);
  });

  test("writes nothing to the page's address unless it is asked to", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} />);

    const maplibre = mapInstances[0]?.options;

    expect(maplibre?.hash).toBe(false);
  });

  test("builds the client of its kind", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} />);

    expect(builtClients).toEqual([builds]);
  });

  test("forwards maxTileCacheSize into the map constructor options", () => {
    renderMapView(
      <Surface
        client={client}
        maxTileCacheSize={2_048}
        onClientReady={() => {}}
        withUrlHash={false}
      />,
    );

    // A recording/preview map passes a large resident tile cache so the tiles its
    // pre-flight warm pass loads at the flight zoom are not evicted mid-flight;
    // MapLibre reads the option once at construction.
    const map = mapInstances[0];
    expect(map?.options.maxTileCacheSize).toBe(2_048);
  });

  test("leaves maxTileCacheSize undefined by default so an always-on map is unchanged", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);

    // An always-on map passes no cache size: MapLibre's adaptive default applies, so
    // the enlarged cache is scoped to the surface that asked for it.
    const map = mapInstances[0];
    expect(map?.options.maxTileCacheSize).toBeUndefined();
  });

  test("preserves the drawing buffer when the surface asks to be read back", () => {
    renderMapView(
      <Surface
        client={client}
        onClientReady={() => {}}
        preserveDrawingBuffer
        withUrlHash={false}
      />,
    );

    // Anything that reads the canvas after the browser's present step (a recorder's
    // readPixels, a session recorder's out-of-band sampling) reads a discarded buffer
    // without this. MapLibre nests it under canvasContextAttributes and reads it once
    // at construction, so the assertion is on the constructor options rather than on any
    // later call: there is no later call that could set it.
    const map = mapInstances[0];
    expect(map?.options.canvasContextAttributes).toEqual({ preserveDrawingBuffer: true });
  });

  test("leaves the drawing buffer unpreserved by default", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);

    // Preserving the buffer costs a framebuffer copy per frame, so a surface nothing
    // samples must not pay it. This is what keeps an embed, a headless browser run, and
    // every opted-out device on the cheap path.
    const map = mapInstances[0];
    expect(map?.options.canvasContextAttributes).toEqual({ preserveDrawingBuffer: false });
  });

  test("hands back the facade beside the client, once the map is ready", async () => {
    const ready: string[] = [];
    const facades: MountayaMap[] = [];

    renderMapView(
      <Surface
        client={client}
        onClientReady={() => ready.push("client")}
        onMapReady={(next) => {
          ready.push("map");
          facades.push(next);
        }}
        withUrlHash={false}
      />,
    );

    // Nothing has resolved before the style is ready to take sources and layers: a control
    // handed a half-built map would drive a camera the style is about to replace, and a layer
    // added to it would be wiped by the style that arrives.
    await settle();
    expect(ready).toEqual([]);

    mapInstances[0]?.finishLoading();
    await settle();

    // Both, together. The elements read the facade and a host's own surfaces read
    // the client, so a surface mounting both would otherwise have one half live and the
    // other still null for however long the two announcements were apart.
    expect(ready).toEqual(["client", "map"]);
    // And it is the facade over THIS map, not a second one built to answer the callback.
    expect(facades[0]?.raw).toBe(mapInstances[0]);
  });

  /** Mounts the view, lets its style settle, and answers the facade it hands back. */
  const mountedFacade = async (props: Partial<EditorMapViewProps> = {}): Promise<MountayaMap> => {
    const facades: MountayaMap[] = [];

    renderMapView(
      <Surface
        client={client}
        onClientReady={() => {}}
        onMapReady={(next) => facades.push(next)}
        withUrlHash={false}
        {...props}
      />,
    );
    mapInstances[0]?.finishLoading();
    await settle();

    const [facade] = facades;
    if (facade === undefined) {
      throw new Error("The view handed back no facade once its style had settled.");
    }

    return facade;
  };

  test("opens on the viewport it is seeded with, level and facing north", async () => {
    const facade = await mountedFacade({ initialViewport: { center: [7.65, 45.97], zoom: 9 } });

    expect(facade.getCamera()).toEqual({ bearing: 0, center: [7.65, 45.97], pitch: 0, zoom: 9 });
  });

  test("with no viewport opens on the Mont Blanc massif at zoom 11", async () => {
    const facade = await mountedFacade();

    expect(facade.getCamera()).toEqual({ bearing: 0, center: [6.88, 45.85], pitch: 0, zoom: 11 });
  });

  test("reads its viewport once, so a later one moves no camera", async () => {
    const facade = await mountedFacade({ initialViewport: { center: [7.65, 45.97], zoom: 9 } });

    renderMapView(
      <Surface
        client={client}
        initialViewport={{ center: [8.2, 46.6], zoom: 13 }}
        onClientReady={() => {}}
        withUrlHash={false}
      />,
    );

    expect(mapInstances).toHaveLength(1);
    expect(facade.getCamera()).toEqual({ bearing: 0, center: [7.65, 45.97], pitch: 0, zoom: 9 });
  });

  test("states no zoom window of its own, so the map is built with MapLibre's", async () => {
    const facade = await mountedFacade();

    // Neither limit is named in what MapLibre is built with, and the window the map holds is the
    // one a constraint is read against: a floor stated alone keeps the ceiling it finds there.
    expect(mapInstances[0]?.options.minZoom).toBeUndefined();
    expect(mapInstances[0]?.options.maxZoom).toBeUndefined();
    expect([facade.raw.getMinZoom(), facade.raw.getMaxZoom()]).toEqual([-2, 22]);

    facade.setConstraints({ zoom: { min: 4 } });

    expect([facade.raw.getMinZoom(), facade.raw.getMaxZoom()]).toEqual([4, 22]);
  });

  test("its facade holds the camera inside a zoom window it is given, and refuses one the map cannot hold", async () => {
    const facade = await mountedFacade();

    facade.setConstraints({ zoom: { max: 14, min: 4 } });
    facade.jumpTo({ zoom: 18 });

    expect(facade.getCamera().zoom).toBe(14);

    // A floor above the ceiling the map holds names no window: refused, with nothing applied.
    expect(() => facade.setConstraints({ zoom: { min: 16 } })).toThrow(MountayaElementsError);
    expect([facade.raw.getMinZoom(), facade.raw.getMaxZoom()]).toEqual([4, 14]);
  });

  test("its facade answers the camera its map ended on once the surface is gone", async () => {
    const facade = await mountedFacade({ initialViewport: { center: [7.65, 45.97], zoom: 9 } });
    const ended: ReturnType<MountayaMap["getCamera"]> = {
      bearing: 30,
      center: [7.7, 46.02],
      pitch: 45,
      zoom: 12,
    };
    facade.jumpTo(ended);

    flushSync(() => root.unmount());

    expect(mapInstances[0]?.removed).toBe(true);
    expect(facade.getCamera()).toEqual(ended);

    // A move asked of a map that is gone moves nothing.
    facade.jumpTo({ zoom: 3 });

    expect(facade.getCamera()).toEqual(ended);
  });

  test("needs no facade listener", async () => {
    // onMapReady is optional: a video preview and a Street View mini-map mount no
    // element and take the client alone. A required callback would make every one
    // of those surfaces carry a handler for something it never reads.
    const ready: string[] = [];
    renderMapView(
      <Surface client={client} onClientReady={() => ready.push("client")} withUrlHash={false} />,
    );

    mapInstances[0]?.finishLoading();
    await settle();

    expect(ready).toEqual(["client"]);
  });

  test("drops a readiness that lands after the surface is gone", async () => {
    const ready: string[] = [];

    renderMapView(
      <Surface
        client={client}
        onClientReady={() => ready.push("client")}
        onMapReady={() => ready.push("map")}
        withUrlHash={false}
      />,
    );

    // Readiness resolves a microtask after the map settles, so a surface torn down inside that
    // window would otherwise be handed a client it has already released, and its dispose has
    // run, so whatever it does with it lands on a torn-down map.
    mapInstances[0]?.finishLoading();
    flushSync(() => root.unmount());
    await settle();

    expect(ready).toEqual([]);
  });

  test("calls no onClientDestroy for a client it never handed out", () => {
    // `onClientDestroy` releases the reference `onClientReady` handed over. A surface torn down
    // before its style loaded, which React StrictMode does on every development mount, was handed
    // nothing, so it is told of nothing.
    const destroyed = vi.fn();

    renderMapView(
      <Surface
        client={client}
        onClientDestroy={destroyed}
        onClientReady={() => {}}
        withUrlHash={false}
      />,
    );
    flushSync(() => root.unmount());

    expect(destroyed).not.toHaveBeenCalled();
    expect(mapInstances[0]?.removed).toBe(true);
  });

  test("pairs onClientDestroy with the client it handed out", async () => {
    const lifecycle: string[] = [];

    renderMapView(
      <Surface
        client={client}
        onClientDestroy={() => lifecycle.push("destroy")}
        onClientReady={() => lifecycle.push("ready")}
        withUrlHash={false}
      />,
    );
    mapInstances[0]?.finishLoading();
    await settle();
    flushSync(() => root.unmount());

    expect(lifecycle).toEqual(["ready", "destroy"]);
  });

  test("keeps its map when a lifecycle handler is written inline", async () => {
    // An arrow written in the JSX is a new function at every render, which is ordinary React. A
    // map rebuilt for one loses its WebGL context, its tiles and every layer a host added.
    const mount = (label: string) => (
      <Surface
        client={client}
        onClientDestroy={() => label}
        onClientReady={() => label}
        onMapReady={() => label}
        withUrlHash={false}
      />
    );

    renderMapView(mount("first"));
    mapInstances[0]?.finishLoading();
    await settle();

    renderMapView(mount("second"));
    renderMapView(mount("third"));
    await settle();

    expect(mapInstances).toHaveLength(1);
    expect(mapInstances[0]?.removed).toBe(false);
  });

  test("settles for a host that sets state from an inline onClientReady", async () => {
    const renders: number[] = [];

    /** A host that keeps the client it is handed in state, through a handler written inline. */
    const Host = () => {
      const [handed, setHanded] = useState(0);
      renders.push(handed);

      return (
        <Surface
          client={client}
          onClientReady={() => setHanded((count) => count + 1)}
          withUrlHash={false}
        />
      );
    };

    // React renders a state set outside its own events on a task of its scheduler, which a drain
    // of microtasks never reaches. An act scope runs that render as it closes, so this one case
    // mounts, announces and unmounts inside act.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act(() => root.render(<Host />));
    await act(async () => {
      mapInstances[0]?.finishLoading();
    });
    // A second map would report ready in its turn and set the state again, with no end.
    await act(async () => {
      mapInstances[1]?.finishLoading();
    });

    expect(mapInstances).toHaveLength(1);
    expect(renders).toEqual([0, 1]);

    act(() => root.unmount());
  });

  test("calls the lifecycle handlers of the render that stands when each fires", async () => {
    const lifecycle: string[] = [];
    const mount = (label: string) => (
      <Surface
        client={client}
        onClientDestroy={() => lifecycle.push(`destroy ${label}`)}
        onClientReady={() => lifecycle.push(`client ${label}`)}
        onMapReady={() => lifecycle.push(`map ${label}`)}
        withUrlHash={false}
      />
    );

    renderMapView(mount("first"));
    renderMapView(mount("second"));
    mapInstances[0]?.finishLoading();
    await settle();

    expect(lifecycle).toEqual(["client second", "map second"]);

    renderMapView(mount("third"));
    flushSync(() => root.unmount());

    expect(lifecycle).toEqual(["client second", "map second", "destroy third"]);
  });

  test("keeps the map's credit line unless the host says it draws its own", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);

    // The facade's own default: MapLibre's attribution control, holding the Mountaya credit beside
    // whatever each tile source declares. A map showing tiles with no credit breaks their licence.
    expect(mapInstances[0]?.options.attributionControl).toEqual({
      customAttribution: BASEMAP_ATTRIBUTION,
    });
  });

  test("mounts no attribution control for a host that draws the credit itself", () => {
    renderMapView(
      <Surface
        client={client}
        onClientReady={() => {}}
        withAttribution={false}
        withUrlHash={false}
      />,
    );

    expect(mapInstances[0]?.options.attributionControl).toBe(false);
  });

  test("reads withAttribution once, as the map is built", () => {
    const mount = (withAttribution: boolean) => (
      <Surface
        client={client}
        onClientReady={() => {}}
        withAttribution={withAttribution}
        withUrlHash={false}
      />
    );

    renderMapView(mount(true));
    renderMapView(mount(false));

    expect(mapInstances).toHaveLength(1);
    expect(mapInstances[0]?.options.attributionControl).toEqual({
      customAttribution: BASEMAP_ATTRIBUTION,
    });
  });

  test("draws the credit line in the form the host states, read once as the map is built", () => {
    // Two maps of different widths show their credits alike only when the form is stated; the
    // Mountaya credit stays beside it, and a later render changes nothing.
    const mount = (compactAttribution: boolean) => (
      <Surface
        client={client}
        compactAttribution={compactAttribution}
        onClientReady={() => {}}
        withUrlHash={false}
      />
    );

    renderMapView(mount(true));
    renderMapView(mount(false));

    expect(mapInstances).toHaveLength(1);
    expect(mapInstances[0]?.options.attributionControl).toEqual({
      compact: true,
      customAttribution: BASEMAP_ATTRIBUTION,
    });
  });

  test("hands a credit line collapsed from the start to the map, compact", () => {
    renderMapView(
      <Surface
        client={client}
        compactAttribution="collapsed"
        onClientReady={() => {}}
        withUrlHash={false}
      />,
    );

    expect(mapInstances[0]?.options.attributionControl).toEqual({
      compact: true,
      customAttribution: BASEMAP_ATTRIBUTION,
    });
  });

  test("states no form of the credit line for a host that states none", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);

    expect(mapInstances[0]?.options.attributionControl).not.toHaveProperty("compact");
  });

  /** A failure as MapLibre reports one of its own requests the API refused. */
  const refusedRequest = (status: number, url: string): { error: Error } => ({
    error: Object.assign(new Error(`AJAXError: (${status}): ${url}`), { status, url }),
  });

  test("reports a refusal that lands before the client is handed out", async () => {
    // A base style the API refuses at construction never loads, so the map may never report
    // ready: with no client handed out, nothing a host holds could say why its map stays blank.
    const onAccessRequired = vi.fn();
    const onClientReady = vi.fn();
    const onError = vi.fn();

    renderMapView(
      <Surface
        client={client}
        initialBaseTerrain={{ styleUrl: "https://tiles.test/v1/styles/outdoor.json" }}
        onAccessRequired={onAccessRequired}
        onClientReady={onClientReady}
        onError={onError}
        withUrlHash={false}
      />,
    );
    mapInstances[0]?.fire(
      "error",
      refusedRequest(401, "https://tiles.test/v1/styles/outdoor.json"),
    );
    await settle();

    expect(onAccessRequired).toHaveBeenCalledExactlyOnceWith({
      status: 401,
      url: "https://tiles.test/v1/styles/outdoor.json",
    });
    // A refusal is never also reported as a failure, and the style it refused never loaded.
    expect(onError).not.toHaveBeenCalled();
    expect(onClientReady).not.toHaveBeenCalled();
  });

  test("reports a startup failure that lands before the client is handed out", async () => {
    const onAccessRequired = vi.fn();
    const onClientReady = vi.fn();
    const onError = vi.fn();
    const failure = new Error(
      "The style at https://tiles.test/v1/styles/outdoor.json is not valid.",
    );

    renderMapView(
      <Surface
        client={client}
        onAccessRequired={onAccessRequired}
        onClientReady={onClientReady}
        onError={onError}
        withUrlHash={false}
      />,
    );
    mapInstances[0]?.fire("error", { error: failure });
    await settle();

    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(onAccessRequired).not.toHaveBeenCalled();
    expect(onClientReady).not.toHaveBeenCalled();
  });

  test("keeps reporting once the client is handed out", async () => {
    // The two handlers follow the map for its whole life: a tile refused after a session token
    // expired, hours into a session, is the same report as a style refused at construction.
    const onAccessRequired = vi.fn();
    const onError = vi.fn();
    const failure = new Error("A tile failed to decode.");

    renderMapView(
      <Surface
        client={client}
        onAccessRequired={onAccessRequired}
        onClientReady={() => {}}
        onError={onError}
        withUrlHash={false}
      />,
    );
    mapInstances[0]?.finishLoading();
    await settle();
    mapInstances[0]?.fire("error", refusedRequest(402, "https://tiles.test/v1/tiles/12/2125/1458"));
    mapInstances[0]?.fire("error", { error: failure });

    expect(onAccessRequired).toHaveBeenCalledExactlyOnceWith({
      status: 402,
      url: "https://tiles.test/v1/tiles/12/2125/1458",
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  test("calls the failure handlers of its latest render, on the map it already built", () => {
    // Read at each report, so a host passing inline arrows gets the one it rendered last, and a
    // new identity never rebuilds the map and loses its WebGL context.
    const first = { onAccessRequired: vi.fn(), onError: vi.fn() };
    const second = { onAccessRequired: vi.fn(), onError: vi.fn() };
    const onClientReady = (): void => {};
    const failure = new Error("A tile failed to decode.");

    renderMapView(
      <Surface client={client} onClientReady={onClientReady} withUrlHash={false} {...first} />,
    );
    renderMapView(
      <Surface client={client} onClientReady={onClientReady} withUrlHash={false} {...second} />,
    );
    mapInstances[0]?.fire("error", refusedRequest(403, "https://tiles.test/v1/tiles/12/2125/1458"));
    mapInstances[0]?.fire("error", { error: failure });

    expect(mapInstances).toHaveLength(1);
    expect(first.onAccessRequired).not.toHaveBeenCalled();
    expect(first.onError).not.toHaveBeenCalled();
    expect(second.onAccessRequired).toHaveBeenCalledExactlyOnceWith({
      status: 403,
      url: "https://tiles.test/v1/tiles/12/2125/1458",
    });
    expect(second.onError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  test("takes the failure handlers `<MapView>` takes, type for type", () => {
    // One pair of handlers for both maps, so a host that reports a refusal from its viewer and
    // from its editor passes one function to both.
    held<Same<EditorMapViewProps["onError"], MapViewProps["onError"]>>(true);
    held<Same<EditorMapViewProps["onAccessRequired"], MapViewProps["onAccessRequired"]>>(true);
    // The control: the probe tells two handlers apart, so it cannot hold for any pair of props.
    held<
      Same<EditorMapViewProps["onError"], EditorMapViewProps["onAccessRequired"]> extends false
        ? true
        : false
    >(true);
  });

  test("reports nothing for a surface that is gone", () => {
    const onAccessRequired = vi.fn();
    const onError = vi.fn();

    renderMapView(
      <Surface
        client={client}
        onAccessRequired={onAccessRequired}
        onClientReady={() => {}}
        onError={onError}
        withUrlHash={false}
      />,
    );
    const map = mapInstances[0];
    flushSync(() => root.unmount());
    map?.fire("error", refusedRequest(401, "https://tiles.test/v1/tiles/12/2125/1458"));
    map?.fire("error", { error: new Error("A tile failed to decode.") });

    expect(onAccessRequired).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    // The surface was unmounted here, so the suite's own teardown has a root to unmount.
    root = createRoot(container);
  });

  test("builds no recording subsystem unless a surface asks for one", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);

    // The absence is the default, and it is what keeps a video encoder out of the bundle of
    // every map that only draws a route. The facade answers that recording is unsupported
    // rather than throwing, so a surface that asks anyway gets a refusal it can render.
    expect(clientOptions[0]?.video).toBeUndefined();
  });

  test("builds the recording subsystem from the facade it just constructed", () => {
    const built: MountayaMap[] = [];
    // The view hands the seam to the client it builds and reads no member of it.
    const seam = {} as VideoSeam;

    renderMapView(
      <Surface
        client={client}
        onClientReady={() => {}}
        video={(map) => {
          built.push(map);

          return seam;
        }}
        withUrlHash={false}
      />,
    );

    // A factory rather than a value, because the subsystem attaches to one map: a recorder built
    // before this component ran would be wired to a map that no longer exists. It is handed the
    // facade, which publishes both the raw map and the shared event engine a recorder needs, so the
    // seam is buildable from the surface a consumer already has.
    expect(built[0]?.raw).toBe(mapInstances[0]);
    expect(clientOptions[0]?.video).toBe(seam);
  });

  /** A glyph set distinguishable from the provider's, so a test can tell which one arrived. */
  const namedIconProvider = (name: string): IconProvider => ({
    has: () => false,
    markup: () => undefined,
    name,
    names: () => [],
    paint: "fill",
    strokeWidth: 0,
    viewBox: 24,
  });

  test("draws its markers from the provider's glyph set by default", async () => {
    const facades: MountayaMap[] = [];

    renderMapView(
      <MountayaElementsProvider markerIcons={namedIconProvider("from-the-provider")}>
        <Surface
          client={client}
          onClientReady={() => {}}
          onMapReady={(map) => facades.push(map)}
          withUrlHash={false}
        />
      </MountayaElementsProvider>,
    );

    mapInstances[0]?.finishLoading();
    await settle();

    // A map mounted inside `MountayaElementsProvider` inherits whatever glyphs the application
    // supplied there, so a licensed family is named once (at the provider, beside the set the
    // controls draw from) rather than at every map.
    expect(facades[0]?.icons.name).toBe("from-the-provider");
  });

  test("lets a surface name a glyph set of its own", async () => {
    const facades: MountayaMap[] = [];

    renderMapView(
      <MountayaElementsProvider markerIcons={namedIconProvider("from-the-provider")}>
        <Surface
          client={client}
          markerIcons={namedIconProvider("from-the-prop")}
          onClientReady={() => {}}
          onMapReady={(map) => facades.push(map)}
          withUrlHash={false}
        />
      </MountayaElementsProvider>,
    );

    mapInstances[0]?.finishLoading();
    await settle();

    // The override exists for an application running two families at once: a licensed set on
    // its own chrome, a plain one on an embedded map whose styling it does not own. The map is
    // constructed with it, and everything that bakes a sprite or paints a cursor reads it from
    // there rather than from a second seam.
    expect(facades[0]?.icons.name).toBe("from-the-prop");
  });

  /**
   * A client whose credential projection is VISIBLE in the transform the map derives from it.
   *
   * The `client` above models only as much as construction touches, which is not enough to
   * catch the regression below: a transform that attached nothing would satisfy a "the option
   * is a function" assertion while authenticating no tile at all. These three fields are
   * exactly what `MountayaMap` reads to build the hook (the credential, the one origin allowed
   * to receive it, and the language the labels are rendered in), so a request to this client's
   * tile origin carries a header naming each of them and a request anywhere else carries none.
   */
  const keyedClient = {
    transport: {
      mapCredential: { publishableKey: "pk_from_the_client" },
      requestLanguage: "fr",
      tilesBaseUrl: "https://tiles.example",
    },
  } as unknown as EditorMapViewProps["client"];

  /** What the transform MapLibre was constructed with attaches to one URL, if anything. */
  const headersFor = (url: string): Record<string, string> | undefined =>
    (
      mapInstances[0]?.options.transformRequest as
        | ((target: string) => { headers?: Record<string, string> })
        | undefined
    )?.(url).headers;

  test("leaves the map's derived transform intact when no transformRequest is given", () => {
    renderMapView(<Surface client={keyedClient} onClientReady={() => {}} withUrlHash={false} />);

    // The regression the conditional spread around `transformRequest` exists for, and the only
    // reason the prop can be optional on every surface above this one. What the map is handed
    // is a function calling the prop, so one named unconditionally stands in for the derived
    // transform with nothing behind it, and every tile leaves unauthenticated. That paints as an
    // itinerary with no geometry and not as an error, so it is the one failure here that no
    // consumer would report as a defect of this package.
    //
    // An absent optional prop must fail to ADD something. It must never remove something.
    expect(headersFor("https://tiles.example/v1/itineraries/abc/tiles/11/1080/740.pbf")).toEqual({
      ...sdkHeader,
      "Accept-Language": "fr",
      "X-API-Key": "pk_from_the_client",
    });
  });

  test("its derived transform credentials the client's tile origin and nothing else", () => {
    renderMapView(<Surface client={keyedClient} onClientReady={() => {}} withUrlHash={false} />);

    // The other half of the derivation, and the half a hand-written transform gets wrong: the
    // allowlist is the CLIENT's tile base, so a client repointed at a local stack or a proxy
    // takes its map with it. A basemap font from somewhere else is left exactly as MapLibre
    // asked for it, because the assertion above would otherwise be satisfied by a transform
    // that stamped every host in the style.
    expect(headersFor("https://fonts.example/glyphs/Noto%20Sans/0-255.pbf")).toBeUndefined();
  });

  test("lets a supplied transformRequest replace the derived one", () => {
    const supplied = (url: string) => ({ headers: { "X-From": "the-caller" }, url });

    renderMapView(
      <Surface
        client={keyedClient}
        onClientReady={() => {}}
        transformRequest={supplied}
        withUrlHash={false}
      />,
    );

    // The override still wins, which is what keeps the prop worth having: a share token scoped
    // to one path prefix, a `surface=published` opt-in and an origin the client does not speak
    // to are all things the credential projection cannot know. The client's own key reaches no
    // request: what MapLibre is handed answers exactly what the caller's function answers.
    expect(headersFor("https://tiles.example/v1/itineraries/abc/tiles/11/1080/740.pbf")).toEqual({
      "X-From": "the-caller",
    });
  });

  test("hands the caller's transform both of MapLibre's arguments, and answers what it answers", () => {
    // MapLibre calls a transform with the address and the kind of resource it is for, and reads
    // `undefined` as "leave this request as it is". The function it is handed stands between the
    // two for the map's whole life, so it passes the pair on and answers the caller's answer.
    const asked: [string, string | undefined][] = [];
    const supplied = (url: string, resourceType?: string) => {
      asked.push([url, resourceType]);

      return url.startsWith("https://tiles.example/") ? { url: `${url}?signed` } : undefined;
    };

    renderMapView(
      <Surface
        client={keyedClient}
        onClientReady={() => {}}
        transformRequest={supplied}
        withUrlHash={false}
      />,
    );

    const handed = mapInstances[0]?.options.transformRequest as
      | ((url: string, resourceType?: string) => unknown)
      | undefined;

    expect(handed?.("https://tiles.example/v1/tiles/1/2/3.pbf", "Tile")).toEqual({
      url: "https://tiles.example/v1/tiles/1/2/3.pbf?signed",
    });
    expect(handed?.("https://fonts.example/glyphs/0-255.pbf", "Glyphs")).toBeUndefined();
    expect(asked).toEqual([
      ["https://tiles.example/v1/tiles/1/2/3.pbf", "Tile"],
      ["https://fonts.example/glyphs/0-255.pbf", "Glyphs"],
    ]);
  });

  /** One callback for every render, so a re-render is not read as a new lifecycle. */
  const stableReady = (): void => {};

  /** A caller's transform stamping one session token, as a transform rebuilt per token does. */
  const stampingToken =
    (token: string) =>
    (url: string): { headers: Record<string, string>; url: string } => ({
      headers: { "X-Session-Token": token },
      url,
    });

  test("reads the transformRequest it is handed at each request, so a rebuilt one reaches the next tile", () => {
    renderMapView(
      <Surface
        client={keyedClient}
        onClientReady={stableReady}
        transformRequest={stampingToken("sess_1")}
        withUrlHash={false}
      />,
    );
    renderMapView(
      <Surface
        client={keyedClient}
        onClientReady={stableReady}
        transformRequest={stampingToken("sess_2")}
        withUrlHash={false}
      />,
    );

    // A caller rebuilds its transform when its credential rotates. The map is built once, and
    // MapLibre reads its transform once, so a seeded transform sends the first token for the
    // map's whole life, which the Tile API refuses minutes in.
    expect(mapInstances).toHaveLength(1);
    expect(headersFor("https://tiles.example/v1/itineraries/abc/tiles/11/1080/741.pbf")).toEqual({
      "X-Session-Token": "sess_2",
    });
  });

  test("keeps the last transformRequest when a later render omits it", () => {
    renderMapView(
      <Surface
        client={keyedClient}
        onClientReady={stableReady}
        transformRequest={stampingToken("sess_1")}
        withUrlHash={false}
      />,
    );
    renderMapView(<Surface client={keyedClient} onClientReady={stableReady} withUrlHash={false} />);

    // Whether a transform replaces the derived one is the mount's to decide, as every seed is,
    // and an absent optional prop removes nothing: the requests keep the credential they had.
    expect(headersFor("https://tiles.example/v1/itineraries/abc/tiles/11/1080/742.pbf")).toEqual({
      "X-Session-Token": "sess_1",
    });
  });

  test("mounted before a rotation sends the new token with the next tile", () => {
    // The client holds its session token as a function, so its projection answers the token
    // current at each read, and the map reads it per request rather than at construction.
    let current = "sess_1";
    const rotatingClient = {
      transport: {
        get mapCredential() {
          return { publishableKey: "pk_from_the_client", sessionToken: current };
        },
        requestLanguage: undefined,
        tilesBaseUrl: "https://tiles.example",
      },
    } as unknown as EditorMapViewProps["client"];

    renderMapView(
      <Surface client={rotatingClient} onClientReady={stableReady} withUrlHash={false} />,
    );

    current = "sess_2";

    // A client stating no language asks for none in particular, as every request it makes does.
    expect(headersFor("https://tiles.example/v1/itineraries/abc/tiles/11/1080/743.pbf")).toEqual({
      ...sdkHeader,
      "Accept-Language": "*",
      "X-API-Key": "pk_from_the_client",
      "X-Session-Token": "sess_2",
    });
  });

  test("keeps the client it was built on when a later render hands it another", () => {
    // The map's own reads go through its client, so following a new one for the tiles alone
    // would split its requests between two credentials. A client whose session token is a
    // function is how a rotation reaches them all; a different client needs a new `key`.
    const otherClient = {
      transport: {
        mapCredential: { publishableKey: "pk_other" },
        tilesBaseUrl: "https://tiles.example",
      },
    } as unknown as EditorMapViewProps["client"];

    renderMapView(<Surface client={keyedClient} onClientReady={stableReady} withUrlHash={false} />);
    renderMapView(<Surface client={otherClient} onClientReady={stableReady} withUrlHash={false} />);

    expect(mapInstances).toHaveLength(1);
    expect(headersFor("https://tiles.example/v1/itineraries/abc/tiles/11/1080/744.pbf")).toEqual({
      ...sdkHeader,
      "Accept-Language": "fr",
      "X-API-Key": "pk_from_the_client",
    });
  });

  /** The element the map attaches its canvas to, as the surface under test mounted it. */
  const mountPoint = (): HTMLElement => {
    const element = container.firstElementChild;
    if (!(element instanceof HTMLElement)) {
      throw new Error("The surface mounted no container.");
    }

    return element;
  };

  test("fills whatever it is put in when it is given no size of its own", () => {
    renderMapView(<Surface client={client} onClientReady={() => {}} withUrlHash={false} />);

    expect(mountPoint().style.height).toBe("100%");
    expect(mountPoint().style.width).toBe("100%");
  });

  test("leaves a className alone to size the container, with no inline size over it", () => {
    // An inline declaration outranks every rule a class carries, so a fill written inline would
    // leave a host's `.map { height: 320px }` with nothing to say. The rule `<MapView>` keeps.
    renderMapView(
      <Surface className="map" client={client} onClientReady={() => {}} withUrlHash={false} />,
    );

    expect(mountPoint().className).toBe("map");
    expect(mountPoint().getAttribute("style")).toBeNull();
  });

  test.each([
    ["an empty string", ""],
    ["blank space", "  "],
  ])(
    "reads a className of %s as no class, so the container fills its parent",
    (_name, className) => {
      renderMapView(
        <Surface
          className={className}
          client={client}
          onClientReady={() => {}}
          withUrlHash={false}
        />,
      );

      expect(mountPoint().style.height).toBe("100%");
      expect(mountPoint().style.width).toBe("100%");
    },
  );

  test("writes a style as given, beside a className or alone, with no fill added", () => {
    renderMapView(
      <Surface
        className="map"
        client={client}
        onClientReady={() => {}}
        style={{ height: 320 }}
        withUrlHash={false}
      />,
    );

    expect(mountPoint().style.height).toBe("320px");
    expect(mountPoint().style.width).toBe("");
  });
});
