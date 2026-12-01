import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { type Clock, manualClock } from "../../seams/rules/clock.js";
import type { ReadyMessage } from "../rules/bridgeMessages.js";
import { EMBED_COVER_MAX_MS } from "../rules/readyProtocol.js";
import {
  type EmbedReadyConfig,
  EmbedReadyEngine,
  type EmbedReadyEngineOptions,
} from "./embedReady.js";

/**
 * The machine behind an embed's cold-load cover and its ready handshake: when the cover lifts,
 * what the host is told, and what a park, a resume and a dispose leave behind. Every case runs on
 * a manual clock, so the deadline moves only when a case moves it.
 */

/** A configuration for an embed of `itin-1` whose detail loaded and whose seed has landed. */
const embedConfig: EmbedReadyConfig = {
  activeItineraryId: "itin-1",
  activeTerrain: "satellite",
  configTerrain: "topo",
  configuredItineraryId: "itin-1",
  itineraryFailed: false,
};

/**
 * A case's engine, the clock it waits on, the configuration it was built with (the recording
 * `onReady` included, for a case that replaces it), and the events the host received.
 */
interface Rig {
  readonly clock: ReturnType<typeof manualClock>;
  readonly config: EmbedReadyConfig;
  readonly engine: EmbedReadyEngine;
  readonly posted: Omit<ReadyMessage, "type">[];
}

/** rig builds an engine over a manual clock, recording every event it posts. */
const rig = (options: Partial<EmbedReadyEngineOptions> = {}): Rig => {
  const clock = manualClock();
  const posted: Omit<ReadyMessage, "type">[] = [];
  const { clock: _clock, timeoutMs: _timeoutMs, ...overrides } = options;
  const config: EmbedReadyConfig = {
    ...embedConfig,
    onReady: (payload) => {
      posted.push(payload);
    },
    ...overrides,
  };
  const engine = new EmbedReadyEngine({ ...options, ...config, clock: options.clock ?? clock });

  return { clock, config, engine, posted };
};

/** live builds a rig and subscribes to it, the state every surface meets the engine in. */
const live = (options: Partial<EmbedReadyEngineOptions> = {}) => {
  const built = rig(options);
  const release = built.engine.subscribe(() => undefined);

  return { ...built, release };
};

/**
 * surfacedFaults holds every task queued on a microtask, where the runtime would raise what a
 * callback threw. A case runs one to read the fault it carries.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the cover", () => {
  test("is up from the start", () => {
    expect(rig().engine.getSnapshot()).toEqual({ covered: true });
  });

  test("lifts on a settle and tells the host what settled", () => {
    const { engine, posted } = live();

    engine.settle([1, 2, 3, 4]);

    expect(engine.getSnapshot()).toEqual({ covered: false });
    expect(posted).toEqual([
      { bounds: [1, 2, 3, 4], error: null, itineraryId: "itin-1", terrain: "satellite" },
    ]);
  });

  test("lifts at timeoutMs with no ready signal, and tells the host it timed out", () => {
    const { clock, engine, posted } = live({ timeoutMs: 5_000 });

    clock.advance(4_999);
    expect(engine.getSnapshot().covered).toBe(true);
    expect(posted).toEqual([]);

    clock.advance(1);
    expect(engine.getSnapshot().covered).toBe(false);
    expect(posted).toEqual([
      { bounds: null, error: "timeout", itineraryId: "itin-1", terrain: "satellite" },
    ]);
  });

  test("waits EMBED_COVER_MAX_MS by default", () => {
    const { clock, engine } = live({ timeoutMs: undefined });

    clock.advance(EMBED_COVER_MAX_MS - 1);
    expect(engine.getSnapshot().covered).toBe(true);
    clock.advance(1);
    expect(engine.getSnapshot().covered).toBe(false);
  });

  test("stays down once lifted, whatever settles after", () => {
    const { engine } = live();
    const listener = vi.fn();
    engine.subscribe(listener);

    engine.settle([1, 2, 3, 4]);
    engine.settle([5, 6, 7, 8]);

    expect(engine.getSnapshot()).toEqual({ covered: false });
    // The snapshot changed once, so a listener re-renders once.
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("keeps its deadline where it was when the configuration is replaced", () => {
    // The deadline is counted from the first subscriber: a surface re-rendering as its store
    // fills in (the seed landing, the itinerary activating) must not push the ceiling back.
    const { clock, config, engine, posted } = live();

    clock.advance(5_000);
    engine.configure({ ...config, activeTerrain: "topo" });
    engine.configure({ ...config, activeItineraryId: "itin-2", activeTerrain: "topo" });
    clock.advance(3_000);

    expect(engine.getSnapshot().covered).toBe(false);
    expect(posted).toEqual([
      { bounds: null, error: "timeout", itineraryId: "itin-2", terrain: "topo" },
    ]);
  });
});

describe("the ready events", () => {
  test("are posted on every settle, the cold load's and each content switch's", () => {
    const { config, engine, posted } = live();

    engine.settle([1, 2, 3, 4]);
    engine.configure({ ...config, activeItineraryId: "itin-2", configuredItineraryId: "itin-2" });
    engine.settle([5, 6, 7, 8]);

    expect(posted).toEqual([
      { bounds: [1, 2, 3, 4], error: null, itineraryId: "itin-1", terrain: "satellite" },
      { bounds: [5, 6, 7, 8], error: null, itineraryId: "itin-2", terrain: "satellite" },
    ]);
  });

  test("report not_found when the configured itinerary failed to load", () => {
    const { engine, posted } = live({ activeItineraryId: null, itineraryFailed: true });

    engine.settle(null);

    expect(posted).toEqual([
      { bounds: null, error: "not_found", itineraryId: null, terrain: "satellite" },
    ]);
  });

  test("carry the configured terrain while the store's is still empty", () => {
    const { engine, posted } = live({ activeTerrain: "" });

    engine.settle(null);

    expect(posted[0]?.terrain).toBe("topo");
  });

  test("read the configuration as it stands when they are posted", () => {
    const onReady = vi.fn();
    const { engine } = live({ onReady: undefined });

    engine.configure({ ...embedConfig, activeTerrain: "winter", onReady });
    engine.settle(null);

    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ terrain: "winter" }));
  });

  test("lift the cover even with nobody to tell", () => {
    const { engine } = live({ onReady: undefined });

    engine.settle(null);

    expect(engine.getSnapshot().covered).toBe(false);
  });

  test("are not contradicted by the deadline once one settled", () => {
    // A stale answer: the deadline passing after the view settled says nothing.
    const { clock, engine, posted } = live();

    engine.settle([1, 2, 3, 4]);
    clock.advance(EMBED_COVER_MAX_MS);

    expect(posted).toHaveLength(1);
  });

  test("still follow a late settle after the deadline, with the bounds that settled", () => {
    const { clock, engine, posted } = live();

    clock.advance(EMBED_COVER_MAX_MS);
    engine.settle([1, 2, 3, 4]);

    expect(posted.map((payload) => payload.error)).toEqual(["timeout", null]);
    expect(posted[1]?.bounds).toEqual([1, 2, 3, 4]);
  });
});

describe("a host's onReady that throws", () => {
  const fault = new Error("the host's own handler failed");

  /** throwing is a host callback that fails, counting its calls. */
  const throwing = () =>
    vi.fn((_payload: Omit<ReadyMessage, "type">) => {
      throw fault;
    });

  test("is kept from the settle: the cover lifts, the caller hears nothing, and the fault is raised apart", () => {
    const surfaced = surfacedFaults();
    const onReady = throwing();
    const { engine } = live({ onReady });
    const listener = vi.fn();
    engine.subscribe(listener);

    // The caller is the framing engine's settle, at the end of the promise a paint resolved: a
    // throw from here would surface there as an unhandled rejection.
    expect(() => engine.settle([1, 2, 3, 4])).not.toThrow();

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toEqual({ covered: false });
    expect(listener).toHaveBeenCalledTimes(1);
    // A defect of the host's own program reaches the program, where dropping it would hide it.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("is kept from the clock at the deadline, the cover lifts, and the fault is raised apart", () => {
    const surfaced = surfacedFaults();
    const onReady = throwing();
    const { clock, engine } = live({ onReady, timeoutMs: 5_000 });

    // The caller is the clock's own timer: a throw from here is an uncaught error in the host.
    expect(() => clock.advance(5_000)).not.toThrow();

    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ error: "timeout" }));
    expect(engine.getSnapshot()).toEqual({ covered: false });
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("leaves the next settle posted as any other", () => {
    surfacedFaults();
    const onReady = throwing();
    const { config, engine, posted } = live({ onReady });

    engine.settle([1, 2, 3, 4]);
    engine.configure({
      ...config,
      onReady: (payload) => {
        posted.push(payload);
      },
    });
    engine.settle([5, 6, 7, 8]);

    expect(posted).toEqual([
      { bounds: [5, 6, 7, 8], error: null, itineraryId: "itin-1", terrain: "satellite" },
    ]);
  });
});

describe("a listener that throws", () => {
  test("stops neither the settle nor the listeners after it, and its fault is raised apart", () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the listener broke");
    const { engine, posted } = rig();
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);

    expect(() => engine.settle([1, 2, 3, 4])).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toEqual({ covered: false });
    expect(posted).toHaveLength(1);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("stops nothing at the deadline either", () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the listener broke");
    const { clock, engine, posted } = rig({ timeoutMs: 5_000 });
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);

    expect(() => clock.advance(5_000)).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(posted.map((payload) => payload.error)).toEqual(["timeout"]);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

describe("the lifecycle", () => {
  test("constructing one arms nothing and posts nothing", () => {
    const clock = manualClock();
    const after = vi.spyOn(clock, "after");
    const onReady = vi.fn();

    new EmbedReadyEngine({ ...embedConfig, clock, onReady });
    clock.advance(EMBED_COVER_MAX_MS * 2);

    expect(after).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });

  test("subscribe, unsubscribe and subscribe again leave one deadline armed", () => {
    // React's StrictMode plays exactly this: one timeout event, not two.
    const { clock, engine, posted } = rig();

    engine.subscribe(() => undefined)();
    engine.subscribe(() => undefined);
    clock.advance(EMBED_COVER_MAX_MS);

    expect(posted).toHaveLength(1);
    expect(engine.getSnapshot().covered).toBe(false);
  });

  test("the last unsubscribe parks: the deadline is dropped and a settle lifts nothing", () => {
    const { clock, engine, posted, release } = live();

    release();
    clock.advance(EMBED_COVER_MAX_MS * 2);
    engine.settle([1, 2, 3, 4]);

    expect(posted).toEqual([]);
    expect(engine.getSnapshot().covered).toBe(true);
  });

  test("the next subscriber arms a fresh deadline, and the one dropped at the park never fires", () => {
    const { clock, engine, posted, release } = live();

    clock.advance(5_000);
    release();
    engine.subscribe(() => undefined);
    clock.advance(3_000);
    expect(posted).toEqual([]);

    clock.advance(5_000);
    expect(posted).toHaveLength(1);
  });

  test("parks only when the last of two subscribers leaves", () => {
    const { clock, engine, posted } = rig();
    const first = engine.subscribe(() => undefined);
    engine.subscribe(() => undefined);

    first();
    clock.advance(EMBED_COVER_MAX_MS);

    expect(posted).toHaveLength(1);
  });

  test("ignores a deadline its clock runs after it was dropped", () => {
    // A stale answer from a clock that still runs a cancelled callback: the engine judges the
    // deadline by its own token, not by the clock's promise.
    const runs: (() => void)[] = [];
    const leaky: Clock = {
      after: (_delayMs, run) => {
        runs.push(run);

        return () => undefined;
      },
      now: () => 0,
    };
    const { engine, posted, release } = live({ clock: leaky });

    release();
    engine.subscribe(() => undefined);
    runs[0]?.();

    expect(posted).toEqual([]);
    expect(engine.getSnapshot().covered).toBe(true);

    runs[1]?.();
    expect(posted).toHaveLength(1);
  });

  test("expires inside subscribe on a clock that runs a zero delay at once", () => {
    // A clock a host steps by hand may run a delay of zero inside `after` itself, before `after`
    // has returned its cancel: the deadline is held before the clock is asked, so it expires as
    // any other does.
    const eager: Clock = {
      after: (delayMs, run) => {
        if (delayMs === 0) {
          run();
        }

        return () => undefined;
      },
      now: () => 0,
    };
    const { engine, posted } = rig({ clock: eager, timeoutMs: 0 });
    const listener = vi.fn();

    engine.subscribe(listener);

    expect(engine.getSnapshot().covered).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([
      { bounds: null, error: "timeout", itineraryId: "itin-1", terrain: "satellite" },
    ]);
  });

  test("is inert after dispose, and a second dispose is a no-op", () => {
    const { clock, engine, posted } = live();
    const after = vi.spyOn(clock, "after");
    const listener = vi.fn();

    engine.dispose();
    engine.dispose();
    // Held rather than released: a subscriber that stays is the one that would arm a deadline.
    engine.subscribe(listener);
    engine.configure({ ...embedConfig, activeTerrain: "winter" });
    engine.settle([1, 2, 3, 4]);
    clock.advance(EMBED_COVER_MAX_MS * 2);

    expect(after).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
    expect(engine.getSnapshot().covered).toBe(true);
  });
});

describe("the deadline it is built with", () => {
  test.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
    "refuses %s, naming the option and its range",
    (timeoutMs) => {
      const build = () => new EmbedReadyEngine({ ...embedConfig, clock: manualClock(), timeoutMs });

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(/timeoutMs is .*from 0 to 2147483647, or omit it for 8000/);
    },
  );

  test("takes zero, which lifts the cover on the clock's next turn", () => {
    const { clock, engine } = live({ timeoutMs: 0 });

    expect(engine.getSnapshot().covered).toBe(true);
    clock.advance(0);
    expect(engine.getSnapshot().covered).toBe(false);
  });

  test("takes the longest delay a timer honours", () => {
    expect(() => rig({ timeoutMs: 2 ** 31 - 1 })).not.toThrow();
  });
});
