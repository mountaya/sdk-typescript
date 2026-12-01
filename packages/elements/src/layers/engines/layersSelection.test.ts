import { describe, expect, expectTypeOf, test, vi } from "vite-plus/test";

import type { MountayaMap } from "../../compose/engines/mountayaMap.js";
import type { Layers } from "../../compose/rules/types.js";
import { MountayaElementsRejectionError } from "../../errors/rules/errors.js";
import {
  LayersSelectionEngine,
  type LayersSelectionSnapshot,
  type LayersSelectionTarget,
} from "./layersSelection.js";

/**
 * The layers selection as a machine: one engine, no framework, driven by hand.
 *
 * `useMountayaLayers` in `@mountaya/elements-react` is a binding over this engine, and its suite
 * asks what a component sees. This one asks whether the selection is right at all: the classic
 * overlay a second press clears, the enrichments that stack, the terrain seeded from the manifest
 * without redrawing it, and the lifecycle a binding leans on (nothing at construction, one read
 * for a subscribe that StrictMode repeats, no answer from a replaced map).
 */

/** A promise the test settles, so an answer lands exactly when a case says it does. */
interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly reject: (cause: unknown) => void;
  readonly resolve: (value: T) => void;
}

const deferred = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (cause: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, reject, resolve };
};

/** Lets every settled promise run its handlers. */
const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/**
 * A manifest with two classic overlays in one category, two enrichments in another, and the
 * terrains named. The engine reads `terrains` and `overlays` alone, so the rest of the wire shape
 * is left out and the fixture is cast once, here.
 */
const layersOf = (terrains: readonly string[] = ["topo", "satellite"]): Layers =>
  ({
    overlays: [
      {
        children: [{ slug: "slopes" }, { slug: "snow-depth" }],
        id: "conditions",
        locales: { en: { name: "Conditions" } },
        slug: "conditions",
      },
      {
        children: [{ slug: "hillshade" }, { slug: "pois" }],
        id: "enrichment",
        locales: { en: { name: "Enrichment" } },
        slug: "enrichment",
      },
    ],
    terrains: terrains.map((slug) => ({ locales: { en: { name: slug } }, slug })),
  }) as unknown as Layers;

/**
 * A map double: records every slot call, and settles each manifest read when a case says so.
 * `shown` is how it reports the terrain it shows; a double given none has no way to report one.
 */
const targetOf = (shown?: () => string | null) => {
  const calls: Array<readonly [string, string | null]> = [];
  const reads: Deferred<Layers>[] = [];
  const refusals = new Map<string, unknown>();

  const refuseIfAsked = (slot: string): void => {
    if (refusals.has(slot)) {
      throw refusals.get(slot);
    }
  };

  const target: LayersSelectionTarget = {
    addEnrichment: async (slug) => {
      calls.push(["addEnrichment", slug]);
      refuseIfAsked("addEnrichment");
    },
    loadLayers: () => {
      const read = deferred<Layers>();
      reads.push(read);

      return read.promise;
    },
    removeEnrichment: (slug) => {
      calls.push(["removeEnrichment", slug]);
      refuseIfAsked("removeEnrichment");
    },
    setInstant: async (instant) => {
      calls.push(["setInstant", instant === null ? null : instant.toISOString()]);
      refuseIfAsked("setInstant");
    },
    setOverlay: async (slug) => {
      calls.push(["setOverlay", slug]);
      refuseIfAsked("setOverlay");
    },
    setTerrain: async (slug) => {
      calls.push(["setTerrain", slug]);
      refuseIfAsked("setTerrain");
    },
    ...(shown === undefined ? {} : { getTerrain: shown }),
  };

  /** The nth manifest read the engine made, which a case settles. */
  const read = (index: number): Deferred<Layers> => {
    const found = reads[index];

    if (found === undefined) {
      throw new Error(`the engine made ${reads.length} manifest read(s), not ${index + 1}`);
    }

    return found;
  };

  return {
    accept: (slot: string): void => {
      refusals.delete(slot);
    },
    calls,
    read,
    reads: (): number => reads.length,
    refuse: (slot: string, cause: unknown): void => {
      refusals.set(slot, cause);
    },
    target,
  };
};

/** An engine over a double, already subscribed, with the manifest read and landed. */
const readyEngine = async (shown?: () => string | null) => {
  const map = targetOf(shown);
  const engine = new LayersSelectionEngine({ map: map.target });
  engine.subscribe(() => undefined);
  map.read(0).resolve(layersOf());
  await flush();

  return { engine, map };
};

describe("LayersSelectionTarget", () => {
  test("is satisfied by the map this package draws", () => {
    // The target is structural so `./layers` names no renderer. This is what keeps it honest: a
    // slot signature on `MountayaMap` that drifts fails here rather than at a binding's call site.
    expectTypeOf<MountayaMap>().toExtend<LayersSelectionTarget>();
  });

  test("is reported its terrain by the map this package draws", () => {
    // `getTerrain` is optional on the target, so a map without it would satisfy the target and
    // leave every picker over it marking no terrain. The map states the member, as the target
    // spells it.
    expectTypeOf<MountayaMap>().toExtend<Required<LayersSelectionTarget>>();
    expectTypeOf<MountayaMap["getTerrain"]>().toEqualTypeOf<() => string | null>();
  });
});

describe("LayersSelectionEngine", () => {
  test("reads nothing at construction, and the manifest once the first listener arrives", async () => {
    // A binding constructs during a render its framework may throw away, so the read belongs to
    // the subscription and never to the constructor.
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });

    expect(map.reads()).toBe(0);

    const listener = vi.fn();
    engine.subscribe(listener);
    expect(map.reads()).toBe(1);

    map.read(0).resolve(layersOf());
    await flush();

    const snapshot = engine.getSnapshot();
    expect(snapshot.manifest).not.toBeNull();
    expect(snapshot.terrains.map((terrain) => terrain.slug)).toEqual(["topo", "satellite"]);
    expect(snapshot.classicCategories.map((category) => category.slug)).toEqual(["conditions"]);
    expect(snapshot.enrichmentCategories.map((category) => category.slug)).toEqual(["enrichment"]);
    expect(listener).toHaveBeenCalledOnce();
  });

  test("states the terrain the map reports it shows, without asking the map to switch to it", async () => {
    // A map is built on the terrain its options name, which need not be the manifest's first. The
    // picker marks what the map draws, and asking for it would swap the style for the one already
    // loaded, which wipes and replays every mounted layer for no visible change.
    const { engine, map } = await readyEngine(() => "satellite");

    expect(engine.getSnapshot().terrain).toBe("satellite");
    expect(map.calls).toEqual([]);
  });

  test("states no terrain for a map that reports none, rather than guessing the first", async () => {
    // A map under a style of the host's own shows no terrain of the catalogue, and a target with
    // no way to report one says nothing either. The manifest's first terrain is a guess there, and
    // a marked row the map is not drawing reads as drawn.
    const underOwnStyle = await readyEngine(() => null);
    const silent = await readyEngine();

    expect(underOwnStyle.engine.getSnapshot().terrain).toBeNull();
    expect(silent.engine.getSnapshot().terrain).toBeNull();
    expect(silent.engine.getSnapshot().terrains.map((terrain) => terrain.slug)).toEqual([
      "topo",
      "satellite",
    ]);
  });

  test("reads the map's terrain as the manifest lands, and reports a map that throws on it", async () => {
    let shown = "topo";
    const map = targetOf(() => shown);
    const engine = new LayersSelectionEngine({ map: map.target });
    engine.subscribe(() => undefined);

    // The map moved on while the manifest was read: what it shows as the manifest lands is what
    // is stated.
    shown = "satellite";
    map.read(0).resolve(layersOf());
    await flush();
    expect(engine.getSnapshot().terrain).toBe("satellite");

    const replacement = targetOf(() => {
      throw new Error("the map was removed");
    });
    engine.configure({ map: replacement.target });
    replacement.read(0).resolve(layersOf());
    await flush();

    expect(engine.getSnapshot().terrain).toBeNull();
    expect(engine.getSnapshot().manifest).not.toBeNull();
    expect(engine.getSnapshot().error).toEqual(new Error("the map was removed"));
  });

  test("keeps a terrain selected before the manifest lands, rather than seeding over it", async () => {
    // The seed stands for what the map shows before anything selects another. A terrain selected
    // while the read is on its way is what the user asked for, and the manifest must not undo it.
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    engine.subscribe(() => undefined);

    engine.setTerrain("satellite");
    map.read(0).resolve(layersOf());
    await flush();

    expect(engine.getSnapshot().terrain).toBe("satellite");
    expect(map.calls).toEqual([["setTerrain", "satellite"]]);
  });

  test("a classic overlay replaces the one before it, and a second press clears it", async () => {
    const { engine, map } = await readyEngine();

    engine.setOverlay("slopes");
    engine.setOverlay("snow-depth");
    expect(engine.getSnapshot().overlay).toBe("snow-depth");

    // Without the clear a classic overlay could only be exchanged, never turned off: the picker
    // is a radio group, and a radio has no off.
    engine.setOverlay("snow-depth");
    expect(engine.getSnapshot().overlay).toBeNull();

    expect(map.calls).toEqual([
      ["setOverlay", "slopes"],
      ["setOverlay", "snow-depth"],
      ["setOverlay", null],
    ]);
  });

  test("enrichments stack, toggle off one at a time, and leave the classic overlay alone", async () => {
    const { engine, map } = await readyEngine();

    engine.setOverlay("slopes");
    engine.toggleEnrichment("hillshade");
    engine.toggleEnrichment("pois");
    expect(engine.getSnapshot().enrichments).toEqual(["hillshade", "pois"]);

    engine.toggleEnrichment("hillshade");
    expect(engine.getSnapshot().enrichments).toEqual(["pois"]);
    expect(engine.getSnapshot().overlay).toBe("slopes");

    expect(map.calls).toEqual([
      ["setOverlay", "slopes"],
      ["addEnrichment", "hillshade"],
      ["addEnrichment", "pois"],
      ["removeEnrichment", "hillshade"],
    ]);
  });

  test("switches the terrain it is told to, and says so in the snapshot", async () => {
    const { engine, map } = await readyEngine();

    engine.setTerrain("satellite");

    expect(engine.getSnapshot().terrain).toBe("satellite");
    expect(map.calls).toEqual([["setTerrain", "satellite"]]);
  });

  test("keeps the selection the map refused, with the refusal as its error", async () => {
    // The map is the source of truth for what is drawn and the selection for what was asked for.
    // A refused request leaves the two honestly disagreeing, with the reason on the snapshot.
    const { engine, map } = await readyEngine();
    const failure = new Error("tiles unreachable");
    map.refuse("setOverlay", failure);

    engine.setOverlay("slopes");
    await flush();

    expect(engine.getSnapshot().overlay).toBe("slopes");
    expect(engine.getSnapshot().error).toBe(failure);
  });

  test("a retry the map accepts clears the refusal before it", async () => {
    // The error is the outcome of the latest command to settle: a picker showing it must not
    // show a failure for a state that now holds.
    const { engine, map } = await readyEngine();
    map.refuse("setTerrain", new Error("style unreachable"));

    engine.setTerrain("satellite");
    await flush();
    expect(engine.getSnapshot().error?.message).toBe("style unreachable");

    map.accept("setTerrain");
    engine.setTerrain("satellite");
    await flush();

    expect(engine.getSnapshot().terrain).toBe("satellite");
    expect(engine.getSnapshot().error).toBeNull();
  });

  test("reports a map that throws rather than rejects, instead of throwing to the caller", async () => {
    const { engine, map } = await readyEngine();
    const failure = new Error("layer already gone");
    map.refuse("removeEnrichment", failure);
    engine.toggleEnrichment("hillshade");
    await flush();

    expect(() => engine.toggleEnrichment("hillshade")).not.toThrow();
    expect(engine.getSnapshot().enrichments).toEqual([]);
    expect(engine.getSnapshot().error).toBe(failure);
  });

  test("reports a failure that is no Error as an Error that names what failed, with the value as its cause", async () => {
    // A map may reject or throw with anything. A reader of the snapshot is handed an Error every
    // time, so it reads `message` and `cause` with no narrowing of its own.
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    engine.subscribe(() => undefined);
    map.read(0).reject("offline");
    await flush();

    const unread = engine.getSnapshot().error;
    expect(unread).toBeInstanceOf(MountayaElementsRejectionError);
    expect(unread?.message).toContain("The layers manifest read failed.");
    expect(unread?.cause).toBe("offline");

    const ready = await readyEngine();
    ready.map.refuse("setOverlay", { status: 503 });
    ready.engine.setOverlay("slopes");
    await flush();

    const refused = ready.engine.getSnapshot().error;
    expect(refused).toBeInstanceOf(MountayaElementsRejectionError);
    expect(refused?.message).toContain("A layers command failed on the map.");
    expect(refused?.cause).toEqual({ status: 503 });
  });

  test("the snapshot's error is an Error or null, by its type", () => {
    expectTypeOf<LayersSelectionSnapshot["error"]>().toEqualTypeOf<Error | null>();
  });

  test("reports a manifest that could not be read, asks again on the next resume, and clears the failure once one lands", async () => {
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    const failure = new Error("offline");

    const stop = engine.subscribe(() => undefined);
    map.read(0).reject(failure);
    await flush();

    expect(engine.getSnapshot().error).toBe(failure);
    expect(engine.getSnapshot().manifest).toBeNull();
    expect(engine.getSnapshot().terrains).toEqual([]);

    // A failed read is not kept: a resume that joined it would replay the failure forever.
    stop();
    engine.subscribe(() => undefined);
    expect(map.reads()).toBe(2);

    map.read(1).resolve(layersOf());
    await flush();
    expect(engine.getSnapshot().manifest).not.toBeNull();
    // The manifest that landed answers the failure before it, so a picker shows no stale refusal.
    expect(engine.getSnapshot().error).toBeNull();
  });

  test("reports a manifest read that throws rather than rejects, instead of throwing to the caller", async () => {
    // The target is structural, so nothing promises that a read fails by rejecting. A throw that
    // escaped `subscribe` would surface in a framework's subscription effect rather than `error`.
    const failure = new Error("no credential");
    let reads = 0;
    const throwing: LayersSelectionTarget = {
      ...targetOf().target,
      loadLayers: () => {
        reads += 1;
        throw failure;
      },
    };

    const engine = new LayersSelectionEngine({ map: throwing });
    let stop: () => void = () => undefined;
    expect(() => {
      stop = engine.subscribe(() => undefined);
    }).not.toThrow();
    await flush();

    expect(engine.getSnapshot().error).toBe(failure);
    expect(engine.getSnapshot().manifest).toBeNull();

    // Not kept either: the next resume asks again.
    stop();
    engine.subscribe(() => undefined);
    expect(reads).toBe(2);

    // configure reads a replacing map's manifest while anything subscribes, and reports the same.
    const { engine: live } = await readyEngine();
    expect(() => live.configure({ map: throwing })).not.toThrow();
    await flush();
    expect(live.getSnapshot().error).toBe(failure);
  });

  test("parks on the last unsubscribe and resumes on the next subscribe, joining the read it made", async () => {
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    const listener = vi.fn();

    const stop = engine.subscribe(listener);
    stop();

    // The answer lands while nobody watches, so it reaches no snapshot.
    map.read(0).resolve(layersOf());
    await flush();
    expect(engine.getSnapshot().manifest).toBeNull();
    expect(listener).not.toHaveBeenCalled();

    // Resuming joins the read already made rather than asking the map a second time.
    engine.subscribe(listener);
    await flush();

    expect(map.reads()).toBe(1);
    expect(engine.getSnapshot().manifest).not.toBeNull();
    expect(listener).toHaveBeenCalledOnce();
  });

  test("survives StrictMode's double subscribe with one read and one change", async () => {
    // React mounts, unmounts and mounts again under StrictMode, with the same engine. The second
    // subscribe joins the first one's read, and the answer lands once.
    const map = targetOf(() => "topo");
    const engine = new LayersSelectionEngine({ map: map.target });
    const listener = vi.fn();

    const first = engine.subscribe(listener);
    first();
    engine.subscribe(listener);

    map.read(0).resolve(layersOf());
    await flush();

    expect(map.reads()).toBe(1);
    expect(listener).toHaveBeenCalledOnce();
    expect(engine.getSnapshot().terrain).toBe("topo");
    expect(map.calls).toEqual([]);
  });

  test("drops a stale response: a manifest from a replaced map never lands", async () => {
    const first = targetOf(() => "topo");
    const second = targetOf(() => "alpine");
    const engine = new LayersSelectionEngine({ map: first.target });
    engine.subscribe(() => undefined);

    engine.configure({ map: second.target });
    second.read(0).resolve(layersOf(["alpine"]));
    await flush();

    first.read(0).resolve(layersOf(["topo"]));
    await flush();

    expect(engine.getSnapshot().terrains.map((terrain) => terrain.slug)).toEqual(["alpine"]);
    expect(engine.getSnapshot().terrain).toBe("alpine");
  });

  test("drops a refusal from a replaced map, the same map brought back included", async () => {
    const refusals: Deferred<void>[] = [];
    const slow: LayersSelectionTarget = {
      ...targetOf().target,
      setOverlay: () => {
        const refusal = deferred<void>();
        refusals.push(refusal);

        return refusal.promise;
      },
    };
    const other = targetOf().target;
    const engine = new LayersSelectionEngine({ map: slow });
    engine.subscribe(() => undefined);

    engine.setOverlay("slopes");
    engine.configure({ map: other });
    refusals[0]?.reject(new Error("the replaced map refused"));
    await flush();

    expect(engine.getSnapshot().error).toBeNull();

    // A round trip back to the same map starts a fresh selection as well, and a refusal for a
    // command issued before it describes a drawing that selection never asked for.
    engine.configure({ map: slow });
    engine.setOverlay("snow-depth");
    engine.configure({ map: other });
    engine.configure({ map: slow });
    refusals[1]?.reject(new Error("refused before the reset"));
    await flush();

    expect(refusals).toHaveLength(2);
    expect(engine.getSnapshot().overlay).toBeNull();
    expect(engine.getSnapshot().error).toBeNull();
  });

  test("starts a fresh selection on a replaced map, read from the new one", async () => {
    // A new map draws nothing the previous one did. Keeping that selection would show an overlay as
    // on while nothing draws it, and the next press on it would clear rather than draw.
    const { engine, map } = await readyEngine();
    engine.setTerrain("satellite");
    engine.setOverlay("slopes");
    engine.toggleEnrichment("hillshade");
    map.refuse("setOverlay", new Error("refused"));
    engine.setOverlay("snow-depth");
    await flush();

    const next = targetOf(() => "alpine");
    engine.configure({ map: next.target });

    const reset = engine.getSnapshot();
    expect(reset.manifest).toBeNull();
    expect(reset.terrain).toBeNull();
    expect(reset.overlay).toBeNull();
    expect(reset.enrichments).toEqual([]);
    expect(reset.error).toBeNull();

    next.read(0).resolve(layersOf(["alpine", "topo"]));
    await flush();

    expect(engine.getSnapshot().terrain).toBe("alpine");
    expect(next.calls).toEqual([]);
  });

  test("keeps the snapshot by reference when configured with the map it already drives", async () => {
    const { engine, map } = await readyEngine();
    const before = engine.getSnapshot();

    engine.configure({ map: map.target });

    expect(engine.getSnapshot()).toBe(before);
    expect(map.reads()).toBe(1);
  });

  test("asks the map it drives for its manifest again where its read failed, the failure standing until the next lands", async () => {
    // Handing the same map again is how a host retries a failed read, as the next resume does.
    const map = targetOf(() => "topo");
    const engine = new LayersSelectionEngine({ map: map.target });
    const failure = new Error("offline");
    engine.subscribe(() => undefined);

    // A read in flight is joined, not asked again.
    engine.configure({ map: map.target });
    expect(map.reads()).toBe(1);

    map.read(0).reject(failure);
    await flush();
    const failed = engine.getSnapshot();
    expect(failed.error).toBe(failure);

    engine.configure({ map: map.target });
    expect(map.reads()).toBe(2);
    // The same map changes nothing else: the selection stays, and the failure with it.
    expect(engine.getSnapshot()).toBe(failed);

    engine.configure({ map: map.target });
    expect(map.reads()).toBe(2);

    map.read(1).resolve(layersOf());
    await flush();

    const landed = engine.getSnapshot();
    expect(landed.manifest).not.toBeNull();
    expect(landed.terrain).toBe("topo");
    expect(landed.error).toBeNull();
  });

  test("reads nothing for the map handed again while nothing subscribes, and reads it on the next subscribe", async () => {
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    const stop = engine.subscribe(() => undefined);
    map.read(0).reject(new Error("offline"));
    await flush();
    stop();

    // A parked engine reads nothing, whatever it is handed.
    engine.configure({ map: map.target });
    expect(map.reads()).toBe(1);

    engine.subscribe(() => undefined);
    expect(map.reads()).toBe(2);
  });

  test("without a map, records the selection, drives nothing and reads nothing", () => {
    // Every element renders before the map exists. A picker that threw here would take the whole
    // control stack down for the first frame of every page load.
    const engine = new LayersSelectionEngine();
    engine.subscribe(() => undefined);

    expect(() => engine.setOverlay("slopes")).not.toThrow();
    expect(engine.getSnapshot().overlay).toBe("slopes");
    expect(engine.getSnapshot().manifest).toBeNull();
  });

  test("tells every listener when one of them throws, and surfaces its fault apart", async () => {
    const surfaced: (() => void)[] = [];
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    const fault = new Error("a listener broke");
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    // A command: the fault is the listener's own, so the selection is recorded, the listener
    // after it is told, and the map is driven all the same.
    expect(() => engine.setOverlay("slopes")).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().overlay).toBe("slopes");
    expect(map.calls).toEqual([["setOverlay", "slopes"]]);

    // An answer: the manifest lands in the snapshot whatever a listener does with the news.
    map.read(0).resolve(layersOf());
    await flush();
    expect(after).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot().manifest).not.toBeNull();

    // Each fault reaches the program as its own uncaught error, once per change, and never as
    // the outcome of a command or of the read.
    expect(engine.getSnapshot().error).toBeNull();
    expect(surfaced).toHaveLength(2);
    for (const task of surfaced) {
      expect(task).toThrow(fault);
    }
    vi.unstubAllGlobals();
  });

  describe("the pinned instant", () => {
    const NOON = "2026-03-15T12:00:00.000Z";

    test("is held and asked of the map at once, and none is pinned to start with", async () => {
      const { engine, map } = await readyEngine();

      expect(engine.getSnapshot().instant).toBeNull();

      engine.setInstant(new Date(NOON));

      expect(engine.getSnapshot().instant).toEqual(new Date(NOON));
      expect(map.calls).toEqual([["setInstant", NOON]]);

      engine.setInstant(null);

      expect(engine.getSnapshot().instant).toBeNull();
      expect(map.calls).toEqual([
        ["setInstant", NOON],
        ["setInstant", null],
      ]);
    });

    test("pins none for an Invalid Date, which names no instant", async () => {
      const { engine, map } = await readyEngine();

      engine.setInstant(new Date(NOON));
      engine.setInstant(new Date("tomorrow"));

      expect(engine.getSnapshot().instant).toBeNull();
      expect(map.calls.at(-1)).toEqual(["setInstant", null]);
    });

    test("asks the map again for the instant already pinned, keeping the snapshot", async () => {
      const { engine, map } = await readyEngine();
      engine.setInstant(new Date(NOON));
      const pinned = engine.getSnapshot();

      engine.setInstant(new Date(NOON));

      expect(engine.getSnapshot()).toBe(pinned);
      expect(map.calls).toEqual([
        ["setInstant", NOON],
        ["setInstant", NOON],
      ]);
    });

    test("keeps a pin the map refused and reports it, until a later command settles", async () => {
      const { engine, map } = await readyEngine();
      const refusal = new Error("the map refused the instant");
      map.refuse("setInstant", refusal);

      engine.setInstant(new Date(NOON));
      await flush();

      expect(engine.getSnapshot().instant).toEqual(new Date(NOON));
      expect(engine.getSnapshot().error).toBe(refusal);

      engine.setOverlay("snow-depth");
      await flush();

      expect(engine.getSnapshot().error).toBeNull();
      expect(engine.getSnapshot().instant).toEqual(new Date(NOON));
    });

    test("stands through the overlay commands", async () => {
      const { engine } = await readyEngine();

      engine.setInstant(new Date(NOON));
      engine.setOverlay("snow-depth");
      engine.setOverlay("snow-depth");
      engine.toggleEnrichment("hillshade");

      expect(engine.getSnapshot().instant).toEqual(new Date(NOON));
    });

    test("is cleared by a replaced map, telling neither map", async () => {
      const { engine, map } = await readyEngine();
      const other = targetOf();

      engine.setInstant(new Date(NOON));
      engine.configure({ map: other.target });

      expect(engine.getSnapshot().instant).toBeNull();
      expect(map.calls).toEqual([["setInstant", NOON]]);
      expect(other.calls).toEqual([]);
    });

    test("is held with no map, and drives nothing", () => {
      const engine = new LayersSelectionEngine();

      engine.setInstant(new Date(NOON));

      expect(engine.getSnapshot().instant).toEqual(new Date(NOON));
    });

    test("is the selection's own date, and the map is handed a date of its own", async () => {
      const handed: Array<Date | null> = [];
      const map = targetOf();
      const engine = new LayersSelectionEngine({
        map: {
          ...map.target,
          setInstant: async (instant) => {
            handed.push(instant);
          },
        },
      });
      const asked = new Date(NOON);

      engine.setInstant(asked);
      asked.setTime(0);
      handed[0]?.setTime(0);

      expect(engine.getSnapshot().instant).toEqual(new Date(NOON));
    });
  });

  test("goes inert on dispose: no command, no answer and no listener reaches it", async () => {
    const map = targetOf();
    const engine = new LayersSelectionEngine({ map: map.target });
    const listener = vi.fn();
    engine.subscribe(listener);
    const before: LayersSelectionSnapshot = engine.getSnapshot();

    engine.dispose();
    engine.dispose();
    map.read(0).resolve(layersOf());
    engine.setOverlay("slopes");
    engine.setInstant(new Date(0));
    engine.subscribe(listener);
    await flush();

    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(map.calls).toEqual([]);
    expect(map.reads()).toBe(1);
  });
});
