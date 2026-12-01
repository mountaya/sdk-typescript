import type { Map as MapLibreMap, StyleSpecification, TransformStyleFunction } from "maplibre-gl";
import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { BaseMapSwitchEngine, type BaseMapSwitchHost, type LostContext } from "./baseMapSwitch.js";
import { MapEventEngine } from "./events.js";

/**
 * The slice of a renderer the switch drives: its listeners, its style and the one source a switch
 * marks the style it leaves with. A document asked for loads when the case says so.
 */
class Renderer {
  readonly handlers = new Map<string, ((payload?: unknown) => void)[]>();
  readonly asked: unknown[] = [];
  readonly sources = new Set<string>();
  loaded = true;
  /** Whether the WebGL context is lost, which drops the style on the map with it. */
  contextLost = false;

  on(event: string, handler: (payload?: unknown) => void): void {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }

  off(event: string, handler: (payload?: unknown) => void): void {
    this.handlers.set(
      event,
      (this.handlers.get(event) ?? []).filter((entry) => entry !== handler),
    );
  }

  fire(event: string, payload?: unknown): void {
    for (const handler of [...(this.handlers.get(event) ?? [])]) {
      handler(payload);
    }
  }

  isStyleLoaded(): boolean | undefined {
    return this.contextLost ? undefined : this.loaded;
  }

  /** The hook of the document last asked for, which MapLibre calls as that document lands. */
  private transformStyle: TransformStyleFunction | undefined;

  setStyle(style: unknown, options?: { transformStyle?: TransformStyleFunction }): void {
    this.asked.push(style);
    this.transformStyle = options?.transformStyle;
  }

  getSource(id: string): unknown {
    return this.sources.has(id) ? {} : undefined;
  }

  addSource(id: string): void {
    this.sources.add(id);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  getLayer(): undefined {
    return undefined;
  }

  setMissingStyleImageResolver(): void {}

  /**
   * Brings in the document last asked for: its hook reads the style on the map, the style before
   * it goes, and the style loads.
   */
  deliver(): void {
    const sources = Object.fromEntries([...this.sources].map((id) => [id, { type: "geojson" }]));
    this.transformStyle?.(
      { layers: [], sources, version: 8 } as StyleSpecification,
      { layers: [], sources: {}, version: 8 } as StyleSpecification,
    );
    this.transformStyle = undefined;
    this.sources.clear();
    this.loaded = true;
    this.fire("style.load");
  }

  loseContext(): void {
    this.contextLost = true;
    this.fire("webglcontextlost", { originalEvent: new Event("webglcontextlost") });
  }

  /** Gives the context back and sets the style it kept aside again, which loads on `finish`. */
  restoreContext(): void {
    this.contextLost = false;
    this.loaded = false;
    this.fire("styledataloading");
    this.fire("webglcontextrestored");
  }
}

/** What the registry is asked to do, in order, with a live state the case can read back. */
const hostOver = (renderer: Renderer, events: MapEventEngine) => {
  const calls: string[] = [];
  let destroyed = false;
  // The hook the map carries the caller's layers over with, none until a case hands one.
  let carry: TransformStyleFunction | undefined;
  const live = { drawn: ["held"] };
  const host: BaseMapSwitchHost<typeof live> = {
    applyLanguage: () => calls.push("applyLanguage"),
    carryOwnLayers: () => carry,
    emptyLive: () => calls.push("emptyLive"),
    events,
    forgetLive: () => calls.push("forgetLive"),
    hiddenLayers: () => new Set(),
    isDestroyed: () => destroyed,
    keepLive: (held) => calls.push(`keepLive ${held.drawn.join(",")}`),
    liveState: () => live,
    placePendingLayers: () => calls.push("placePendingLayers"),
    raw: renderer as unknown as MapLibreMap,
    replay: async () => {
      calls.push("replay");
    },
    replayUnawaited: () => calls.push("replayUnawaited"),
    reportError: (error) => calls.push(`error ${error.message.slice(0, 32)}`),
    reportStyleLoad: () => calls.push("styleload"),
    returnFromLostContext: (lost: LostContext<typeof live>) =>
      calls.push(`returnFromLostContext ${lost.live.drawn.join(",")}`),
    showCoverage: () => calls.push("showCoverage"),
  };

  return {
    calls,
    carryWith: (hook: TransformStyleFunction) => {
      carry = hook;
    },
    destroy: () => {
      destroyed = true;
    },
    host,
  };
};

/** An engine over a loaded renderer, bound as a map binds it. */
const engineOver = () => {
  const renderer = new Renderer();
  const events = new MapEventEngine(renderer as unknown as MapLibreMap);
  const { calls, carryWith, destroy, host } = hostOver(renderer, events);
  const engine = new BaseMapSwitchEngine(host, null);
  engine.bindStyleEvents();
  engine.bindContextEvents();

  return { calls, carryWith, destroy, engine, events, renderer };
};

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
};

describe("BaseMapSwitchEngine", () => {
  test("empties the registry, asks the renderer, and replays once the style arrives", async () => {
    const { calls, engine, events, renderer } = engineOver();

    engine.ask({ style: "a.json", terrain: "outdoors", transformStyle: undefined });
    const switching = engine.swap("a.json", undefined, "outdoors");
    expect(renderer.asked).toEqual(["a.json"]);
    expect(events.isStyleReloading()).toBe(true);
    // The style it leaves is marked, so a document equal to it is answered all the same.
    expect(renderer.sources.has("mountaya-swap")).toBe(true);

    renderer.deliver();
    await switching;

    expect(calls).toEqual([
      "emptyLive",
      "forgetLive",
      "applyLanguage",
      "placePendingLayers",
      "styleload",
      "replay",
    ]);
    expect(engine.askedTerrain()).toBe("outdoors");
    expect(engine.isAsking("outdoors", "a.json")).toBe(true);
    expect(events.isStyleReloading()).toBe(false);
  });

  test("gives the registry back to the style that stayed when the document fails, and watches for it late", async () => {
    const { calls, engine, renderer } = engineOver();

    engine.ask({ style: "a.json", terrain: "outdoors", transformStyle: undefined });
    const switching = engine.swap("a.json", undefined, "outdoors");
    renderer.fire("error", { error: new Error("style document: 503") });
    renderer.fire("idle");
    await switching;

    expect(calls).toEqual(["emptyLive", "keepLive held", "replay"]);
    // The terrain asked for goes back to the base map still shown, and the switch may land late.
    expect(engine.askedTerrain()).toBeNull();
    expect(renderer.sources.has("mountaya-swap")).toBe(false);
  });

  test("waits for a lost context, and is made once the style it brings back has loaded", async () => {
    const { calls, engine, renderer } = engineOver();
    renderer.loseContext();

    const switching = engine.swap("b.json", undefined, null);
    await flush();
    expect(renderer.asked).toEqual([]);

    renderer.restoreContext();
    renderer.deliver();
    await flush();
    expect(calls).toContain("returnFromLostContext held");
    expect(renderer.asked).toEqual(["b.json"]);

    renderer.deliver();
    await switching;
    expect(calls.at(-1)).toBe("replay");
  });

  test("refuses a switch that waits for the context when the map is destroyed, and settles every wait", async () => {
    const { destroy, engine, renderer } = engineOver();
    renderer.loseContext();

    const switching = engine.swap("b.json", undefined, null);
    await flush();
    destroy();
    engine.destroy();

    await expect(switching).rejects.toThrow(MountayaElementsError);
    await expect(switching).rejects.toThrow("destroyed while a base-map switch waited");
  });

  test("takes a document that lands after the switch gave up on it as the base map", async () => {
    const { calls, engine, renderer } = engineOver();
    engine.ask({ style: "a.json", terrain: "outdoors", transformStyle: undefined });
    const switching = engine.swap("a.json", undefined, "outdoors");
    renderer.fire("error", { error: new Error("style document: slow") });
    renderer.fire("idle");
    await switching;
    expect(engine.isAsking("outdoors", "a.json")).toBe(false);

    renderer.deliver();
    await flush();

    // After the switch that gave up: the registry is forgotten and the style taken as it lands.
    expect(calls.slice(3)).toEqual([
      "forgetLive",
      "applyLanguage",
      "placePendingLayers",
      "replayUnawaited",
      "styleload",
    ]);
    expect(engine.askedTerrain()).toBe("outdoors");
    expect(engine.isAsking("outdoors", "a.json")).toBe(true);
  });

  test("of two switches asked for back to back, makes the later one and replays once", async () => {
    const { calls, engine, renderer } = engineOver();

    const first = engine.swap("a.json", undefined, "outdoors");
    engine.ask({ style: "b.json", terrain: "satellite", transformStyle: undefined });
    const second = engine.swap("b.json", undefined, "satellite");
    renderer.deliver();
    await Promise.all([first, second]);

    expect(renderer.asked).toEqual(["a.json", "b.json"]);
    expect(calls.filter((call) => call === "replay")).toHaveLength(1);
    expect(engine.askedTerrain()).toBe("satellite");
  });

  test("rejects with what a transformStyle threw, and keeps the style on the map", async () => {
    const { calls, engine, renderer } = engineOver();
    const refused = new Error("not this style");

    const switching = engine.swap(
      "own.json",
      () => {
        throw refused;
      },
      null,
    );
    renderer.deliver();

    await expect(switching).rejects.toBe(refused);
    expect(calls).toContain("keepLive held");
    expect(calls.at(-1)).toBe("replay");
    expect(calls).not.toContain("styleload");
  });

  test("hands a transformStyle the style on the map without the source a switch marks it with", async () => {
    const { engine, renderer } = engineOver();
    renderer.sources.add("own");
    const previous: string[][] = [];

    const switching = engine.swap(
      "own.json",
      (before, next) => {
        previous.push(Object.keys(before?.sources ?? {}));

        return next;
      },
      null,
    );
    renderer.deliver();
    await switching;

    expect(previous).toEqual([["own"]]);
  });

  test("hands MapLibre the map's hook that carries the caller's layers, after the caller's own", async () => {
    // The map's hook reads what the caller's answered as the style that lands, so a source the
    // caller writes into the document is the document's.
    const { carryWith, engine, renderer } = engineOver();
    const read: string[] = [];
    carryWith((_previous, next) => {
      read.push(`carry ${Object.keys(next.sources).join(",")}`);

      return next;
    });

    const switching = engine.swap(
      "own.json",
      (_before, next) => {
        read.push("caller");

        return { ...next, sources: { dem: { type: "raster-dem" } } };
      },
      null,
    );
    renderer.deliver();
    await switching;

    expect(read).toEqual(["caller", "carry dem"]);
  });

  test("hands MapLibre the map's hook alone where the caller hands none", async () => {
    const { carryWith, engine, renderer } = engineOver();
    let carried = 0;
    carryWith((_previous, next) => {
      carried += 1;

      return next;
    });

    const switching = engine.swap("a.json", undefined, "outdoors");
    renderer.deliver();
    await switching;

    expect(carried).toBe(1);
  });

  test("carries nothing over a style the caller's hook hands back", async () => {
    // The caller's hook throws, so the style before is handed back as it stands: the caller's
    // layers are on it still.
    const { carryWith, engine, renderer } = engineOver();
    let carried = 0;
    carryWith((_previous, next) => {
      carried += 1;

      return next;
    });

    const switching = engine.swap(
      "own.json",
      () => {
        throw new Error("not this style");
      },
      null,
    );
    renderer.deliver();

    await expect(switching).rejects.toThrow("not this style");
    expect(carried).toBe(0);
  });

  test("waits for the style the map was built with, then makes the latest switch asked for meanwhile", async () => {
    const renderer = new Renderer();
    renderer.loaded = false;
    const events = new MapEventEngine(renderer as unknown as MapLibreMap);
    const { host } = hostOver(renderer, events);
    const engine = new BaseMapSwitchEngine(host, null);
    engine.bindStyleEvents();

    const first = engine.swap("a.json", undefined, "outdoors");
    const second = engine.swap("b.json", undefined, "satellite");
    await flush();
    expect(renderer.asked).toEqual([]);

    renderer.deliver();
    await first;
    await flush();
    expect(renderer.asked).toEqual(["b.json"]);

    renderer.deliver();
    await second;
  });

  test("tells a style of the host's own apart from a terrain and from no request", () => {
    const { engine } = engineOver();
    expect(engine.asksOwnStyle()).toBe(false);

    engine.ask({ style: "own.json", terrain: null, transformStyle: undefined });
    expect(engine.asksOwnStyle()).toBe(true);

    engine.ask({ style: "a.json", terrain: "outdoors", transformStyle: undefined });
    expect(engine.asksOwnStyle()).toBe(false);
  });

  test("reads an error before the first style as that style failing, so a switch waits on nothing", async () => {
    const renderer = new Renderer();
    renderer.loaded = false;
    const events = new MapEventEngine(renderer as unknown as MapLibreMap);
    const { host } = hostOver(renderer, events);
    const engine = new BaseMapSwitchEngine(host, {
      style: "own.json",
      terrain: null,
      transformStyle: undefined,
    });
    engine.bindStyleEvents();

    engine.noteError();
    void engine.swap("a.json", undefined, "outdoors");

    expect(renderer.asked).toEqual(["a.json"]);
  });
});
