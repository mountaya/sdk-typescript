import { describe, expect, expectTypeOf, test, vi } from "vite-plus/test";

import type { MountayaMap } from "../../compose/engines/mountayaMap.js";
import type { GeolocationPermission } from "../rules/geolocation.js";
import { GeolocateControlEngine, type GeolocateControlTarget } from "./geolocateControl.js";

/**
 * The locate control's state as a machine: one engine, no framework, driven by hand.
 *
 * `GeolocateControl` in `@mountaya/elements-react` binds this engine, and its suite asks what a
 * reader sees. This one asks whether the state is right at all: busy until every fix settles, live
 * after a refusal, blocked only on the latest read of the map the control stands over, and the
 * lifecycle a binding leans on.
 */

/** A promise the test settles, so an answer lands exactly when a case says it does. */
const held = <T>() => {
  let settle: (value: T) => void = () => undefined;
  let fail: (cause: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });

  return { fail, promise, settle };
};

/** Lets every settled promise run its handlers. */
const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/** A map double whose permission reads and fixes are held until a case settles them. */
const targetOf = () => {
  const reads: ReturnType<typeof held<GeolocationPermission>>[] = [];
  const fixes: ReturnType<typeof held<[number, number]>>[] = [];
  const target: GeolocateControlTarget = {
    geolocation: {
      locate: async () => ({ ok: false, reason: "no_api" }),
      permission: () => {
        const read = held<GeolocationPermission>();
        reads.push(read);

        return read.promise;
      },
    },
    locate: () => {
      const fix = held<[number, number]>();
      fixes.push(fix);

      return fix.promise;
    },
  };

  return { fixes, reads, target };
};

describe("GeolocateControlTarget", () => {
  test("is satisfied by the map this package draws", () => {
    // Structural, so `./seams` names no renderer. This keeps it honest: a member of `MountayaMap`
    // that drifts fails here rather than at a binding's call site.
    expectTypeOf<MountayaMap>().toExtend<GeolocateControlTarget>();
  });
});

describe("GeolocateControlEngine", () => {
  test("reads nothing at construction, and the permission once the first listener arrives", async () => {
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });

    expect(map.reads).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual({ blocked: false, busy: false, live: true });

    engine.subscribe(() => undefined);
    map.reads[0]?.settle("denied");
    await flush();

    expect(map.reads).toHaveLength(1);
    expect(engine.getSnapshot()).toEqual({ blocked: true, busy: false, live: true });
  });

  test("is busy until every fix it asked for settles, and reads the permission after each", async () => {
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });
    engine.subscribe(() => undefined);

    engine.locate();
    engine.locate();
    expect(engine.getSnapshot().busy).toBe(true);

    map.fixes[0]?.settle([6.86, 45.83]);
    await flush();
    expect(engine.getSnapshot().busy).toBe(true);

    map.fixes[1]?.fail(new Error("Geolocation is unavailable: unavailable."));
    await flush();
    expect(engine.getSnapshot().busy).toBe(false);
    expect(map.reads).toHaveLength(3);
  });

  test("hands a failed fix's cause to the press, and stays live after it", async () => {
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });
    const failures: unknown[] = [];
    engine.subscribe(() => undefined);
    const thrown = new Error("Geolocation is unavailable: denied.");

    engine.locate((cause) => failures.push(cause));
    map.fixes[0]?.fail(thrown);
    await flush();

    expect(failures).toEqual([thrown]);
    expect(engine.getSnapshot().live).toBe(true);
  });

  test("reads a map that throws rather than rejects as a fix that failed", async () => {
    const thrown = new Error("the map was removed");
    const target: GeolocateControlTarget = {
      ...targetOf().target,
      locate: () => {
        throw thrown;
      },
    };
    const engine = new GeolocateControlEngine({ map: target });
    const failures: unknown[] = [];
    engine.subscribe(() => undefined);

    expect(() => engine.locate((cause) => failures.push(cause))).not.toThrow();
    await flush();

    expect(failures).toEqual([thrown]);
    expect(engine.getSnapshot().busy).toBe(false);
  });

  test("reads a permission read that throws or rejects as one that cannot say", async () => {
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });
    engine.subscribe(() => undefined);
    map.reads[0]?.settle("denied");
    await flush();
    expect(engine.getSnapshot().blocked).toBe(true);

    engine.locate();
    map.fixes[0]?.settle([6.86, 45.83]);
    await flush();
    map.reads[1]?.fail(new Error("the bridge is gone"));
    await flush();

    expect(engine.getSnapshot().blocked).toBe(false);
  });

  test("drops an answer from an earlier read, and one from a map it no longer stands over", async () => {
    const first = targetOf();
    const second = targetOf();
    const engine = new GeolocateControlEngine({ map: first.target });
    engine.subscribe(() => undefined);

    engine.configure({ map: second.target });
    first.reads[0]?.settle("denied");
    await flush();
    expect(engine.getSnapshot().blocked).toBe(false);

    engine.locate();
    second.fixes[0]?.settle([6.86, 45.83]);
    await flush();
    second.reads[1]?.settle("denied");
    await flush();
    second.reads[0]?.settle("granted");
    await flush();

    expect(engine.getSnapshot().blocked).toBe(true);
  });

  test("says nothing is blocked over a map that stands in for another until it is read", async () => {
    const first = targetOf();
    const second = targetOf();
    const engine = new GeolocateControlEngine({ map: first.target });
    engine.subscribe(() => undefined);
    first.reads[0]?.settle("denied");
    await flush();

    engine.configure({ map: second.target });
    expect(engine.getSnapshot().blocked).toBe(false);

    engine.configure({ map: null });
    expect(engine.getSnapshot()).toEqual({ blocked: false, busy: false, live: false });
    engine.locate();
    expect(second.fixes).toHaveLength(0);
  });

  test("reads nothing through a map replaced while its fix was out", async () => {
    const first = targetOf();
    const second = targetOf();
    const engine = new GeolocateControlEngine({ map: first.target });
    engine.subscribe(() => undefined);

    engine.locate();
    engine.configure({ map: second.target });
    expect(engine.getSnapshot().busy).toBe(true);

    first.fixes[0]?.settle([6.86, 45.83]);
    await flush();

    expect(engine.getSnapshot().busy).toBe(false);
    expect(first.reads).toHaveLength(1);
    expect(second.reads).toHaveLength(1);
  });

  test("parks on the last unsubscribe: an answer or a failure that lands then reaches nobody", async () => {
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });
    const listener = vi.fn();
    const failures: unknown[] = [];
    const stop = engine.subscribe(listener);

    engine.locate((cause) => failures.push(cause));
    listener.mockClear();
    stop();
    map.reads[0]?.settle("denied");
    map.fixes[0]?.fail(new Error("Geolocation is unavailable: denied."));
    await flush();

    expect(failures).toEqual([]);
    expect(engine.getSnapshot().blocked).toBe(false);
    expect(map.reads).toHaveLength(1);
    expect(listener).not.toHaveBeenCalled();
  });

  test("surfaces a fault the press's handler throws apart, and goes on", async () => {
    const surfaced: (() => void)[] = [];
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });
    const fault = new Error("the handler broke");
    engine.subscribe(() => undefined);
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    engine.locate(() => {
      throw fault;
    });
    map.fixes[0]?.fail(new Error("Geolocation is unavailable: unavailable."));
    await flush();

    expect(engine.getSnapshot().busy).toBe(false);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
    vi.unstubAllGlobals();
  });

  test("goes inert on dispose: no command, no answer and no listener reaches it", async () => {
    const map = targetOf();
    const engine = new GeolocateControlEngine({ map: map.target });
    const listener = vi.fn();
    engine.subscribe(listener);
    const before = engine.getSnapshot();

    engine.dispose();
    engine.dispose();
    map.reads[0]?.settle("denied");
    engine.locate();
    engine.subscribe(listener);
    await flush();

    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(map.fixes).toHaveLength(0);
  });
});
