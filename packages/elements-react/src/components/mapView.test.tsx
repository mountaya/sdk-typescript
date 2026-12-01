// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { lucideIconProvider } from "@mountaya/elements/icons";

import {
  MountayaElementsProvider,
  useMountayaClient,
  useMountayaMap,
} from "../headless/providers/MountayaElementsProvider.js";
import { MapView, type MapViewProps } from "./MapView.js";

/**
 * One map's lifecycle, and the one thing it must never do.
 *
 * A WebGL context is expensive to build and catastrophic to rebuild: a map that tore itself down on
 * a prop change would flash white on every parent render, lose its camera, and drop every layer the
 * application had put on it. So the component constructs once and reads its callbacks through a
 * ref, and the tests below are mostly about what does NOT happen.
 *
 * The façade is mocked rather than driven, because the members this component touches are the whole
 * of its contract with the map: construct, listen, wait for the style, follow the options a mounted
 * map takes through its setters, destroy.
 */

const facade = vi.hoisted(() => {
  /** Every map ever constructed, in order, with the options it was handed. */
  const built: Record<string, unknown>[] = [];
  /** What the component and the façade did, in the order they did it. */
  const log: string[] = [];
  /** One resolver per map, so a test decides when its style has loaded. */
  const loaders: (() => void)[] = [];
  /** What the next construction throws, for the map that cannot be built. */
  const failure: { error: Error | null } = { error: null };

  class FakeMountayaMap {
    readonly index: number;

    /** The handlers attached through `on`, by event, as the façade keeps them. */
    readonly handlers = new Map<string, Set<(payload: unknown) => void>>();

    constructor(options: Record<string, unknown>) {
      if (failure.error !== null) {
        throw failure.error;
      }

      this.index = built.length;
      built.push(options);
      maps.push(this);
      log.push(`construct:${this.index}`);
    }

    on(event: string, handler: (payload: unknown) => void): () => void {
      const set = this.handlers.get(event) ?? new Set();
      set.add(handler);
      this.handlers.set(event, set);

      return () => {
        set.delete(handler);
      };
    }

    /** Reports an event to whoever is attached now, and to nobody otherwise, as the façade does. */
    emit(event: string, payload: unknown): void {
      for (const handler of [...(this.handlers.get(event) ?? [])]) {
        handler(payload);
      }
    }

    destroy(): void {
      this.handlers.clear();
      log.push(`destroy:${this.index}`);
    }

    whenReady(): Promise<void> {
      return new Promise<void>((resolve) => {
        loaders.push(resolve);
      });
    }

    setConstraints(constraints: unknown): void {
      log.push(`setConstraints:${this.index}:${JSON.stringify(constraints)}`);
    }

    setLanguage(language: string): void {
      log.push(`setLanguage:${this.index}:${language}`);
    }

    setTerrain(slug: string | null): Promise<void> {
      log.push(`setTerrain:${this.index}:${slug}`);

      return setterAnswer.next;
    }

    setTerrainVariant(variant: string): Promise<void> {
      log.push(`setTerrainVariant:${this.index}:${variant}`);

      return setterAnswer.next;
    }

    loadOrganization(): Promise<unknown> {
      // A client holding no publishable key reads none, and the map refuses the load.
      const held = built[this.index]?.client as
        | { transport?: { mapCredential?: { publishableKey?: string } } }
        | undefined;

      return held?.transport?.mapCredential?.publishableKey === undefined
        ? Promise.reject(new Error("The map's client holds no publishable key."))
        : organizationAnswer.next;
    }

    getOrganization(): null {
      return null;
    }

    /** The container the readout is placed inside, sized as a map is. */
    readonly raw = {
      getContainer: () => ({ clientHeight: 400, clientWidth: 600 }),
    };

    getCamera(): { zoom: number } {
      return { zoom: readout.zoom };
    }

    getInstant(): null {
      return null;
    }

    project(lngLat: [number, number]): [number, number] {
      return [lngLat[0] * 10, lngLat[1] * 10];
    }

    featuresAt(): unknown[] {
      return [];
    }

    poisAt(): unknown[] {
      return readout.pois;
    }

    zonesAt(): unknown[] {
      return readout.zones;
    }
  }

  /** What a readout reads at the point pressed: the camera's zoom and the features drawn there. */
  const readout: { zoom: number; pois: unknown[]; zones: unknown[] } = {
    pois: [],
    zones: [],
    zoom: 10,
  };

  /** What the next asynchronous setter answers, for the setter that fails. */
  const setterAnswer: { next: Promise<void> } = { next: Promise.resolve() };

  /** What a load of the map's organization answers: by default, one that never settles. */
  const organizationAnswer: { next: Promise<unknown> } = { next: new Promise(() => {}) };

  /** Every map ever constructed, in order, as the object the component holds. */
  const maps: FakeMountayaMap[] = [];

  return {
    built,
    FakeMountayaMap,
    failure,
    loaders,
    log,
    maps,
    organizationAnswer,
    readout,
    setterAnswer,
  };
});

vi.mock("@mountaya/elements", () => ({
  // A development build, as the suites run: the seed warning is said.
  inDevelopment: () => true,
  MountayaMap: facade.FakeMountayaMap,
}));

/**
 * A client stand-in, typed through the prop it fills.
 *
 * The map never reads it (the mocked façade is what would), and naming it through the prop keeps
 * the data family out of a package whose whole rule is that it does not fetch.
 */
const client = {} as unknown as MapViewProps["client"];

/** The credential a map was handed, typed through the prop that fills it. */
type MapCredential = NonNullable<MapViewProps["credential"]>;

/** The session token a credential answers now, a function called as the map calls it. */
const tokenOf = ({ sessionToken }: MapCredential): string | undefined =>
  typeof sessionToken === "function" ? sessionToken() : sessionToken;

/** Lets the readiness promise resolve, so `onReady` runs inside act. */
const load = async (index = 0) => {
  await act(async () => {
    facade.loaders[index]?.();
    await Promise.resolve();
  });
};

/** Requires `true`, so a prop the component stopped taking fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** A tile request's transform stamping one session token, as one rebuilt per token does. */
const stampingToken =
  (token: string) =>
  (url: string): { headers: Record<string, string>; url: string } => ({
    headers: { "X-Session-Token": token },
    url,
  });

/** What the transform a map was handed answers for one URL, or `undefined` if it was handed none. */
const transformed = (index: number, url: string): unknown => {
  const transform = facade.built[index]?.transformRequest as
    | ((target: string, type?: string) => unknown)
    | undefined;

  return transform?.(url, "Tile");
};

/** Catches what a child throws while it mounts, the way an application's own boundary does. */
class Boundary extends Component<{ readonly children: ReactNode }, { caught: Error | null }> {
  override state: { caught: Error | null } = { caught: null };

  static getDerivedStateFromError(caught: Error): { caught: Error } {
    return { caught };
  }

  override render(): ReactNode {
    return this.state.caught === null
      ? this.props.children
      : `caught: ${this.state.caught.message}`;
  }
}

afterEach(() => {
  cleanup();
  facade.built.length = 0;
  facade.failure.error = null;
  facade.loaders.length = 0;
  facade.log.length = 0;
  facade.maps.length = 0;
  facade.setterAnswer.next = Promise.resolve();
  facade.organizationAnswer.next = new Promise(() => {});
});

/** What a setter of the façade was asked, in order, without the constructions around it. */
const setterCalls = (): string[] => facade.log.filter((entry) => entry.startsWith("set"));

describe("MapView", () => {
  test("constructs one map into its own container, with the options it was given", () => {
    const { container } = render(
      <MapView center={[6.86, 45.83]} client={client} terrain="outdoor" zoom={12} />,
    );

    expect(facade.built).toHaveLength(1);
    expect(facade.built[0]).toEqual({
      center: [6.86, 45.83],
      client,
      container: container.firstChild,
      icons: lucideIconProvider,
      style: undefined,
      terrain: "outdoor",
      zoom: 12,
    });
  });

  test("`mapStyle` is the map's style, and `style` is the container's CSS", () => {
    // The two share a name in their own worlds and cannot share one here. React's meaning wins
    // because this is a React component, so a `style` prop that quietly expected a MapLibre
    // style document would be a trap on every first use.
    const { container } = render(
      <MapView
        client={client}
        mapStyle="https://tiles.example/style.json"
        style={{ height: 320 }}
      />,
    );

    expect(facade.built[0]?.style).toBe("https://tiles.example/style.json");
    expect((container.firstChild as HTMLElement).style.height).toBe("320px");
  });

  test("the container fills whatever it is put in when it is given no size of its own", () => {
    // A map in a box with no height is a canvas of zero pixels: it constructs, it loads, and
    // it renders nothing at all.
    const { container } = render(<MapView client={client} />);

    const element = container.firstChild as HTMLElement;
    expect(element.style.height).toBe("100%");
    expect(element.style.width).toBe("100%");
  });

  test("a className alone sizes the container, with no inline size over it", () => {
    // An inline declaration outranks every rule a class carries, so a fill written inline
    // would leave a host's `.map { height: 320px }` with nothing to say.
    const { container } = render(<MapView className="map" client={client} />);

    const element = container.firstChild as HTMLElement;
    expect(element.className).toBe("map");
    expect(element.style.height).toBe("");
    expect(element.style.width).toBe("");
    expect(element.getAttribute("style")).toBeNull();
  });

  test.each([
    ["an empty string", ""],
    ["blank space", "  "],
  ])("a className of %s names no class, so the container fills its parent", (_name, className) => {
    // What `className={tall ? "map-tall" : ""}` hands over on its second branch. No rule sizes
    // the container there, and one left without the fill has no height to draw a map in.
    const { container } = render(<MapView className={className} client={client} />);

    const element = container.firstChild as HTMLElement;
    expect(element.style.height).toBe("100%");
    expect(element.style.width).toBe("100%");
  });

  test("a style beside a className is written as given, with no fill added", () => {
    const { container } = render(
      <MapView className="map" client={client} style={{ height: 320 }} />,
    );

    const element = container.firstChild as HTMLElement;
    expect(element.style.height).toBe("320px");
    expect(element.style.width).toBe("");
  });

  test("onReady hands over the map once its style has loaded", async () => {
    const onReady = vi.fn();
    render(<MapView client={client} onReady={onReady} />);

    // Not before: a map handed over mid-construction has no style to add layers to, and the
    // additions are silently dropped rather than queued.
    expect(onReady).not.toHaveBeenCalled();

    await load();

    expect(onReady).toHaveBeenCalledOnce();
  });

  test("a style that loads after the component has gone hands over nothing", async () => {
    // The promise outlives the component, so without the guard `onReady` runs against a
    // destroyed map and the application stores a handle to it.
    const onReady = vi.fn();
    const view = render(<MapView client={client} onReady={onReady} />);

    view.unmount();
    await load();

    expect(onReady).not.toHaveBeenCalled();
  });

  test("onDestroy runs before the map is destroyed, not after", async () => {
    // The whole point of the callback is to release what is attached to the map (markers, layers,
    // subscriptions), and every one of those needs a map that still exists.
    render(<MapView client={client} onDestroy={() => facade.log.push("onDestroy")} />);
    await load();

    cleanup();

    expect(facade.log).toEqual(["construct:0", "onDestroy", "destroy:0"]);
  });

  test("a prop change re-renders the container and rebuilds nothing", () => {
    // The failure this prevents is not subtle: a new inline arrow on every parent render would
    // tear down a WebGL context and build another, per render.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { rerender } = render(
      <MapView center={[6.86, 45.83]} client={client} onReady={() => undefined} zoom={12} />,
    );

    rerender(
      <MapView center={[7.01, 45.92]} client={client} onReady={() => undefined} zoom={15} />,
    );
    rerender(<MapView center={[7.01, 45.92]} client={client} onReady={vi.fn()} zoom={15} />);

    expect(facade.built).toHaveLength(1);
    expect(facade.log).toEqual(["construct:0"]);
    expect(warn).toHaveBeenCalledOnce();
  });

  test("the map keeps the options it was born with, whatever the props say later", () => {
    // Because there is no setter for most of them. A camera prop that appeared to work on
    // mount and silently stopped mattering afterwards is worse than one that never worked.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { rerender } = render(<MapView center={[6.86, 45.83]} client={client} zoom={12} />);

    rerender(<MapView center={[7.01, 45.92]} client={client} zoom={15} />);

    expect(facade.built[0]?.center).toEqual([6.86, 45.83]);
    expect(facade.built[0]?.zoom).toBe(12);
    // Said once, in development, naming the first seed that moved and the remedy.
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain("`center`");
    expect(warn.mock.calls[0]?.[0]).toContain("`key`");
  });

  test("a seed written inline with the same members says nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { rerender } = render(
      <MapView
        center={[6.86, 45.83]}
        client={client}
        paint={{ itinerary: { casingColor: "#f8f9fa" } }}
      />,
    );

    rerender(
      <MapView
        center={[6.86, 45.83]}
        client={client}
        paint={{ itinerary: { casingColor: "#f8f9fa" } }}
      />,
    );

    expect(warn).not.toHaveBeenCalled();
  });

  test("a seed written inline that carries a function says nothing", () => {
    // A seam or a MapLibre option holding a callback is a new function at every host render,
    // with nothing in it a map would read differently.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const seam = () => ({
      locate: () => Promise.reject(new Error("no fix")),
      permission: () => Promise.resolve("denied" as const),
    });
    const { rerender } = render(<MapView client={client} geolocation={seam()} />);

    rerender(<MapView client={client} geolocation={seam()} />);

    expect(warn).not.toHaveBeenCalled();
  });

  test("a new key, share token or cookie flag is a seed that moved, and a new session token is not", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { rerender } = render(
      <MapView client={client} credential={{ publishableKey: "pk_1", sessionToken: "sess_1" }} />,
    );

    rerender(
      <MapView client={client} credential={{ publishableKey: "pk_1", sessionToken: "sess_2" }} />,
    );
    expect(warn).not.toHaveBeenCalled();

    rerender(
      <MapView client={client} credential={{ publishableKey: "pk_2", sessionToken: "sess_2" }} />,
    );
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain("`credential`");
  });

  test("hands the map no credential of its own when none is given, so it reads its client's", () => {
    render(<MapView client={client} />);

    expect(facade.built[0]?.credential).toBeUndefined();
  });

  test("reads the credential override's session token at each request, not at mount", () => {
    // The override authenticates MapLibre's own requests and nothing else, so following it
    // splits nothing: a token rotated through the prop reaches the next tile, where the seed
    // would send the first token for the map's whole life.
    const { rerender } = render(
      <MapView client={client} credential={{ publishableKey: "pk_1", sessionToken: "sess_1" }} />,
    );

    rerender(
      <MapView client={client} credential={{ publishableKey: "pk_1", sessionToken: "sess_2" }} />,
    );

    const handed = facade.built[0]?.credential as MapCredential;
    expect(facade.built).toHaveLength(1);
    expect(handed.publishableKey).toBe("pk_1");
    expect(tokenOf(handed)).toBe("sess_2");
  });

  test("calls through an override whose session token is itself a function", () => {
    let current = "sess_1";
    render(
      <MapView
        client={client}
        credential={{ publishableKey: "pk_1", sessionToken: () => current }}
      />,
    );
    const handed = facade.built[0]?.credential as MapCredential;

    current = "sess_2";

    expect(tokenOf(handed)).toBe("sess_2");
  });

  test("keeps the mount's session token once the credential override is gone", () => {
    // An absent optional prop removes nothing: the key, the share token and the token are the
    // mount's again, where a read of the prop alone would find no credential to read.
    const { rerender } = render(
      <MapView client={client} credential={{ publishableKey: "pk_1", sessionToken: "sess_1" }} />,
    );
    rerender(
      <MapView client={client} credential={{ publishableKey: "pk_1", sessionToken: "sess_2" }} />,
    );

    rerender(<MapView client={client} />);

    const handed = facade.built[0]?.credential as MapCredential;
    expect(facade.built).toHaveLength(1);
    expect(tokenOf(handed)).toBe("sess_1");
  });

  test("the callbacks are read at the moment they fire, not at the moment they were set", async () => {
    // The half of the ref that is easy to get wrong: reading them through a ref must not mean
    // pinning the FIRST ones for the life of the map, or an application that swaps a handler
    // finds the old one still running.
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<MapView client={client} onReady={first} />);

    rerender(<MapView client={client} onReady={second} />);
    await load();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  test("a refusal the map reports before its style has loaded reaches onAccessRequired", () => {
    // The map reads its layers manifest as it is built, and a 401, 402 or 403 on that read lands
    // before the style has loaded. A listener attached at `onReady` is attached too late, and an
    // event nothing listens for is not kept.
    const onAccessRequired = vi.fn();
    const onReady = vi.fn();
    render(<MapView client={client} onAccessRequired={onAccessRequired} onReady={onReady} />);
    const refusal = { status: 401, url: "https://tiles.test/v1/tile-layers" };

    facade.maps[0]?.emit("accessrequired", refusal);

    expect(onReady).not.toHaveBeenCalled();
    expect(onAccessRequired).toHaveBeenCalledExactlyOnceWith(refusal);
  });

  test("a failure the map reports before its style has loaded reaches onError, as the error", () => {
    const onError = vi.fn();
    render(<MapView client={client} onError={onError} />);
    const error = new Error("layers manifest: 503");

    facade.maps[0]?.emit("error", { error });

    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  });

  test("the two report for the map's whole life, through the handlers held at each report", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<MapView client={client} onAccessRequired={first} />);
    await load();

    rerender(<MapView client={client} onAccessRequired={second} />);
    facade.maps[0]?.emit("accessrequired", { status: 402, url: "https://tiles.test/v1/x" });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(facade.built).toHaveLength(1);
  });

  test("a map that cannot be built throws to the nearest error boundary, and onError hears nothing", () => {
    // A failure while the component mounts is React's to route: an error boundary is its
    // contract for one, and `onError` reports what a built map says afterwards.
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();
    facade.failure.error = new Error("Failed to initialize WebGL");

    const { container } = render(
      <Boundary>
        <MapView client={client} onError={onError} />
      </Boundary>,
    );

    expect(container.textContent).toBe("caught: Failed to initialize WebGL");
    expect(onError).not.toHaveBeenCalled();
    expect(reported).toHaveBeenCalled();
  });

  test("a map torn down before its style loaded reports no onDestroy", () => {
    // `onDestroy` releases what `onReady` attached, so a map that was never handed out has
    // nothing to release, and a handler written against a map it holds would be handed one it
    // never saw.
    const onDestroy = vi.fn();
    const view = render(<MapView client={client} onDestroy={onDestroy} />);

    view.unmount();

    expect(onDestroy).not.toHaveBeenCalled();
    expect(facade.log).toEqual(["construct:0", "destroy:0"]);
  });

  test("StrictMode's double mount destroys the first map without reporting it", async () => {
    // React mounts, unmounts and mounts again in development. The first map is built and torn
    // down before its style can load, so the application hears of one map: the one it keeps.
    const onDestroy = vi.fn();
    const onReady = vi.fn();
    const view = render(<MapView client={client} onDestroy={onDestroy} onReady={onReady} />, {
      reactStrictMode: true,
    });

    expect(facade.log).toEqual(["construct:0", "destroy:0", "construct:1"]);
    expect(onDestroy).not.toHaveBeenCalled();

    await load(1);
    view.unmount();

    expect(onReady).toHaveBeenCalledExactlyOnceWith(facade.maps[1]);
    expect(onDestroy).toHaveBeenCalledExactlyOnceWith(facade.maps[1]);
  });

  test("hands MapLibre's own options to the map", () => {
    render(<MapView client={client} maplibre={{ maxPitch: 70 }} />);

    expect(facade.built[0]?.maplibre).toEqual({ maxPitch: 70 });
    held<"maplibre" extends keyof MapViewProps ? true : false>(true);
    held<"transformRequest" extends keyof MapViewProps ? true : false>(true);
  });

  test("hands the map no transform of its own when none is given, so it derives one from its client", () => {
    render(<MapView client={client} />);

    expect(facade.built[0]?.transformRequest).toBeUndefined();
  });

  test("reads the transformRequest prop at each request, not at mount", () => {
    // MapLibre reads its transform once, as the map is built. A caller rebuilds its transform
    // when its credential rotates, so a seeded one sends the first token for the map's life.
    const { rerender } = render(
      <MapView client={client} transformRequest={stampingToken("sess_1")} />,
    );

    rerender(<MapView client={client} transformRequest={stampingToken("sess_2")} />);

    expect(facade.built).toHaveLength(1);
    expect(transformed(0, "https://tiles.test/v1/zones/1/2/3")).toEqual({
      headers: { "X-Session-Token": "sess_2" },
      url: "https://tiles.test/v1/zones/1/2/3",
    });
  });

  test("hands the caller's transform both of MapLibre's arguments, and answers what it answers", () => {
    // MapLibre calls a transform with the address and the kind of resource, and reads an
    // answer of `undefined` as the request left as it is.
    const seen: [string, string | undefined][] = [];
    render(
      <MapView
        client={client}
        transformRequest={(url, resourceType) => {
          seen.push([url, resourceType]);

          return resourceType === "Glyphs" ? undefined : { url: `${url}?signed` };
        }}
      />,
    );
    const transform = facade.built[0]?.transformRequest as (
      url: string,
      resourceType?: string,
    ) => unknown;

    expect(transform("https://tiles.example/1/2/3.pbf", "Tile")).toEqual({
      url: "https://tiles.example/1/2/3.pbf?signed",
    });
    expect(transform("https://tiles.example/fonts/0-255.pbf", "Glyphs")).toBeUndefined();
    expect(seen).toEqual([
      ["https://tiles.example/1/2/3.pbf", "Tile"],
      ["https://tiles.example/fonts/0-255.pbf", "Glyphs"],
    ]);
  });

  test("keeps the last transformRequest when a later render omits it", () => {
    // Whether a transform replaces the derived one is the mount's to decide, and an absent
    // optional prop removes nothing.
    const { rerender } = render(
      <MapView client={client} transformRequest={stampingToken("sess_1")} />,
    );

    rerender(<MapView client={client} />);

    expect(transformed(0, "https://tiles.test/v1/zones/1/2/3")).toEqual({
      headers: { "X-Session-Token": "sess_1" },
      url: "https://tiles.test/v1/zones/1/2/3",
    });
  });

  test("ignores a transformRequest first supplied on a later render", () => {
    // The other half of the mount's decision, as the prop's own documentation states it: a map
    // built with no transform keeps the one it derives from its client for its whole life.
    const { rerender } = render(<MapView client={client} />);

    rerender(<MapView client={client} transformRequest={stampingToken("sess_1")} />);

    expect(facade.built).toHaveLength(1);
    expect(facade.built[0]?.transformRequest).toBeUndefined();
  });
});

describe("the props a mounted map follows", () => {
  test("a new terrainVariant switches the terrain's rendition once, and the same one switches nothing", () => {
    const matchMedia = vi.spyOn(globalThis, "matchMedia");
    const { container, rerender } = render(<MapView client={client} terrainVariant="light" />);
    expect(facade.built[0]?.terrainVariant).toBe("light");

    rerender(<MapView client={client} terrainVariant="dark" />);
    rerender(<MapView client={client} terrainVariant="dark" />);

    expect(facade.built).toHaveLength(1);
    expect(setterCalls()).toEqual(["setTerrainVariant:0:dark"]);
    // The host's word, never the page's colour scheme.
    expect(matchMedia).not.toHaveBeenCalled();
    expect(container.querySelector("[data-mtya-color-scheme]")).toBeNull();
  });

  test("a new language, terrain or set of constraints reaches the map through its setter", () => {
    const { rerender } = render(
      <MapView
        client={client}
        constraints={{ zoom: { max: 14, min: 4 } }}
        language="en"
        terrain="outdoor"
      />,
    );

    rerender(
      <MapView
        client={client}
        constraints={{ zoom: { max: 14, min: 4 } }}
        language="fr"
        terrain="winter"
      />,
    );
    rerender(
      <MapView
        client={client}
        constraints={{ maxBounds: [5, 44, 8, 47], zoom: { max: 14, min: 4 } }}
        language="fr"
        terrain="winter"
      />,
    );

    expect(facade.built).toHaveLength(1);
    expect(setterCalls()).toEqual([
      "setLanguage:0:fr",
      "setTerrain:0:winter",
      'setConstraints:0:{"maxBounds":[5,44,8,47],"zoom":{"max":14,"min":4}}',
    ]);
  });

  test("a render that omits a followed prop changes nothing", () => {
    const { rerender } = render(<MapView client={client} language="fr" terrainVariant="dark" />);

    rerender(<MapView client={client} />);

    expect(setterCalls()).toEqual([]);
  });

  test("a switch the map refuses reaches onError", async () => {
    const onError = vi.fn();
    const refusal = new Error("no such terrain");
    const { rerender } = render(<MapView client={client} onError={onError} terrain="outdoor" />);

    facade.setterAnswer.next = Promise.reject(refusal);
    rerender(<MapView client={client} onError={onError} terrain="nowhere" />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(onError).toHaveBeenCalledWith(refusal);
  });
});

describe("what a map takes from the provider around it", () => {
  test("the provider's paint and marker glyphs, unless the map states its own", () => {
    const paint = { itinerary: { casingColor: "#212529" } };
    const markerIcons = { ...lucideIconProvider };
    render(
      <MountayaElementsProvider markerIcons={markerIcons} paint={paint}>
        <MapView client={client} />
      </MountayaElementsProvider>,
    );

    expect(facade.built[0]?.paint).toEqual(paint);
    expect(facade.built[0]?.icons).toBe(markerIcons);

    cleanup();
    const ownPaint = { itinerary: { casingColor: "#495057" } };
    const ownIcons = { ...lucideIconProvider };
    render(
      <MountayaElementsProvider markerIcons={markerIcons} paint={paint}>
        <MapView client={client} markerIcons={ownIcons} paint={ownPaint} />
      </MountayaElementsProvider>,
    );

    expect(facade.built[1]?.paint).toEqual(ownPaint);
    expect(facade.built[1]?.icons).toBe(ownIcons);
  });
});

describe("the Mountaya watermark", () => {
  /** A client holding a publishable key, whose map reads its organization. */
  const keyed = {
    transport: { mapCredential: { publishableKey: "pk_test" } },
  } as unknown as MapViewProps["client"];

  /** Settles the map's organization read with `answer`, or fails it. */
  const answering = (answer: { white_label: boolean } | Error) => {
    facade.organizationAnswer.next =
      answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };

  test("is drawn once the organization answers without white label, linking Mountaya's site", async () => {
    answering({ white_label: false });
    const { container } = render(<MapView client={keyed} terrain="topo" />);
    await load();
    await act(async () => {});

    const mark = container.querySelector<HTMLAnchorElement>(".mtya-watermark");
    expect(mark?.getAttribute("href")).toBe("https://www.mountaya.com/en/");
    expect(mark?.getAttribute("target")).toBe("_blank");
    expect(mark?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(mark?.textContent).toBe("Visit Mountaya");
    // The contract's frame: 180 wide, four pixels past the map's corner on both axes.
    expect([mark?.style.width, mark?.style.left, mark?.style.top]).toEqual([
      "180px",
      "-4px",
      "-4px",
    ]);
  });

  test("is not drawn while the read is waiting, nor for an organization holding white label", async () => {
    const { container } = render(<MapView client={keyed} terrain="topo" />);
    await load();
    await act(async () => {});
    expect(container.querySelector(".mtya-watermark")).toBeNull();

    cleanup();
    answering({ white_label: true });
    const whiteLabel = render(<MapView client={keyed} terrain="topo" />);
    await load(1);
    await act(async () => {});
    expect(whiteLabel.container.querySelector(".mtya-watermark")).toBeNull();
  });

  test("is drawn where the read fails, and at once for a client holding no publishable key", async () => {
    answering(new Error("The lookup failed."));
    const { container } = render(<MapView client={keyed} terrain="topo" />);
    await load();
    await act(async () => {});
    expect(container.querySelector(".mtya-watermark")).not.toBeNull();

    cleanup();
    const keyless = {
      transport: { mapCredential: { shareToken: "st_test" } },
    } as unknown as MapViewProps["client"];
    const shared = render(<MapView client={keyless} terrain="topo" />);
    await load(1);
    await act(async () => {});
    expect(shared.container.querySelector(".mtya-watermark")).not.toBeNull();
  });
});

describe("the readout a right-click opens", () => {
  afterEach(() => {
    facade.readout.zoom = 10;
    facade.readout.pois = [];
    facade.readout.zones = [];
  });

  /** Right-clicks the map built at `index` at a point. */
  const rightClick = (index = 0) =>
    act(() => {
      facade.maps[index]?.emit("contextmenu", { lngLat: [6.86, 45.83], point: [68.6, 458.3] });
    });

  test("states the coordinates below the detail zoom, asks to zoom in, and a move closes it", async () => {
    render(<MapView client={client} terrain="topo" />);
    await load();
    await rightClick();

    const card = screen.getByRole("region", { name: "Coordinates" });
    expect(card.textContent).toContain("Zoom in to see more details.");
    expect(screen.getByRole("button", { name: "Copy coordinates" })).toBeDefined();

    act(() => {
      facade.maps[0]?.emit("move", { zoom: 10 });
    });
    expect(screen.queryByRole("region", { name: "Coordinates" })).toBeNull();
  });

  test("names the point of interest and the zone there at the detail zoom", async () => {
    facade.readout.zoom = 14;
    facade.readout.pois = [{ properties: { class: "peak", name: "Mont Blanc" } }];
    facade.readout.zones = [
      {
        properties: { description: "Rockfall", end_at: null, level: "danger", name: "Couloir" },
      },
    ];
    render(<MapView client={client} terrain="topo" />);
    await load();
    await rightClick();

    const card = screen.getByRole("region", { name: "Coordinates" });
    expect(card.textContent).toContain("Mont Blanc");
    expect(card.textContent).toContain("Couloir");
    expect(card.textContent).toContain("Rockfall");
    expect(card.textContent).not.toContain("Zoom in to see more details.");
  });

  test("opens none where the host turns it off", async () => {
    render(<MapView client={client} readout={false} terrain="topo" />);
    await load();
    await rightClick();

    expect(screen.queryByRole("region", { name: "Coordinates" })).toBeNull();
  });
});

describe("children", () => {
  /** A control's stand-in: what it reads off the provider it is mounted under. */
  const Reader = () => {
    const map = useMountayaMap();
    const reading = useMountayaClient();

    return (
      <output data-testid="reader">{`${map === null ? "no map" : "map"}|${reading === client ? "client" : "other"}`}</output>
    );
  };

  test("render inside the container once the map is ready, under a provider that states it", async () => {
    const { container, queryByTestId } = render(
      <MapView client={client}>
        <Reader />
      </MapView>,
    );

    expect(queryByTestId("reader")).toBeNull();

    await load();

    const reader = queryByTestId("reader");
    expect(reader?.textContent).toBe("map|client");
    expect(reader?.parentElement).toBe(container.firstChild);
  });

  test("read the client of an enclosing provider where one states it", async () => {
    // A second stand-in, typed through the prop as `client` is, and told from it by identity.
    const enclosing = {} as unknown as MapViewProps["client"];
    const { queryByTestId } = render(
      <MountayaElementsProvider client={enclosing}>
        <MapView client={client}>
          <Reader />
        </MapView>
      </MountayaElementsProvider>,
    );

    await load();

    expect(queryByTestId("reader")?.textContent).toBe("map|other");
  });

  test("leave with the map they were handed", async () => {
    const { queryByTestId, unmount } = render(
      <MapView client={client}>
        <Reader />
      </MapView>,
    );
    await load();
    expect(queryByTestId("reader")).not.toBeNull();

    unmount();

    expect(facade.log.at(-1)).toBe("destroy:0");
  });
});
