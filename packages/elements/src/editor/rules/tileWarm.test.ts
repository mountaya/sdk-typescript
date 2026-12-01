import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { RecordingCamera } from "./camera.js";
import {
  FRAME_RENDER_TIMEOUT_MS,
  PER_FRAME_IDLE_TIMEOUT_MS,
  PREFLIGHT_WARM_MAX_STOPS,
  PREFLIGHT_WARM_STRIDE_FRAMES,
  TILE_SETTLE_TIMEOUT_MS,
  waitForTilesSettled,
  warmPosesThrough,
} from "./tileWarm.js";

/**
 * A map and its event engine as the two waits read them: whether every tile is painted, the
 * idle listeners attached, and the poses jumped to.
 */
const warmScene = (loaded: boolean) => {
  const idleListeners = new Set<() => void>();
  const jumps: RecordingCamera[] = [];

  return {
    events: {
      on: (_type: "idle", handler: () => void) => {
        idleListeners.add(handler);

        return () => {
          idleListeners.delete(handler);
        };
      },
    },
    /** Fires `idle` to every listener attached. */
    idle: () => {
      for (const listener of [...idleListeners]) {
        listener();
      }
    },
    idleListeners,
    jumps,
    map: {
      jumpTo: (pose: RecordingCamera) => {
        jumps.push(pose);
      },
      loaded: () => loaded,
    },
  };
};

/** Whether a promise has settled by the time the microtasks queued so far have run. */
const hasSettled = async (promise: Promise<void>): Promise<boolean> => {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await Promise.resolve();
  await Promise.resolve();

  return settled;
};

/**
 * Counts the abort listeners a wait attached to a signal and has not taken back.
 *
 * @param signal The signal the wait is handed, spied on from here on.
 * @returns A reader of the count as it stands when called.
 */
const abortListenersLeftOn = (signal: AbortSignal): (() => number) => {
  const added = vi.spyOn(signal, "addEventListener");
  const removed = vi.spyOn(signal, "removeEventListener");

  return () => {
    const taken = new Set(removed.mock.calls.map(([, listener]) => listener));

    return added.mock.calls.filter(([type, listener]) => type === "abort" && !taken.has(listener))
      .length;
  };
};

/** A flight of poses, each told from the others by its bearing. */
const posesOf = (count: number): RecordingCamera[] =>
  Array.from({ length: count }, (_, index) => ({
    bearing: index,
    center: [6.86, 45.83],
    pitch: 0,
    zoom: 12,
  }));

describe("tile wait ceilings", () => {
  it("keeps the per-frame idle ceiling equal to the render ceiling", () => {
    // A frame's worst-case idle wait matches the render-event ceiling, so gating on
    // tile-idle rather than on a single render event does not lengthen the per-frame
    // bound.
    expect(PER_FRAME_IDLE_TIMEOUT_MS).toBe(FRAME_RENDER_TIMEOUT_MS);
  });

  it("makes a warm stop wait longer than a single record frame", () => {
    // A warm stop loads a whole fresh viewport from a cold cache, where a record
    // frame typically needs only deltas, so the per-stop ceiling is more generous.
    expect(TILE_SETTLE_TIMEOUT_MS).toBeGreaterThan(PER_FRAME_IDLE_TIMEOUT_MS);
  });

  it("bounds every wait so a stalled tile fetch cannot hang a run", () => {
    // Each ceiling is finite and positive: the whole point of the module is that no
    // wait here is open-ended.
    expect(FRAME_RENDER_TIMEOUT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(TILE_SETTLE_TIMEOUT_MS)).toBe(true);
  });
});

describe("pre-flight warm pass bounds", () => {
  it("bounds the warm pass with a positive stride floor and stop cap", () => {
    expect(PREFLIGHT_WARM_STRIDE_FRAMES).toBeGreaterThan(0);
    expect(PREFLIGHT_WARM_MAX_STOPS).toBeGreaterThan(0);
  });

  it("caps the warm pass well above its own stride so a short route still warms", () => {
    // The stride is the floor and the cap widens it on a long route. A cap at or
    // below the stride would collapse every route to a single warm stop, which reads
    // as "warming is on" while warming nothing but the first viewport.
    expect(PREFLIGHT_WARM_MAX_STOPS).toBeGreaterThan(PREFLIGHT_WARM_STRIDE_FRAMES);
  });
});

describe("waitForTilesSettled", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves at once over a map that reports every tile painted, and attaches nothing", async () => {
    const scene = warmScene(true);

    expect(await hasSettled(waitForTilesSettled(scene.map, scene.events))).toBe(true);
    expect(scene.idleListeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves on the next idle, and leaves no listener and no timer behind", async () => {
    const scene = warmScene(false);
    const wait = waitForTilesSettled(scene.map, scene.events);

    expect(await hasSettled(wait)).toBe(false);
    expect(scene.idleListeners.size).toBe(1);

    scene.idle();

    expect(await hasSettled(wait)).toBe(true);
    expect(scene.idleListeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves at the stop's ceiling where no idle arrives, and no sooner", async () => {
    const scene = warmScene(false);
    const wait = waitForTilesSettled(scene.map, scene.events);

    vi.advanceTimersByTime(TILE_SETTLE_TIMEOUT_MS - 1);
    expect(await hasSettled(wait)).toBe(false);

    vi.advanceTimersByTime(1);
    expect(await hasSettled(wait)).toBe(true);
    expect(scene.idleListeners.size).toBe(0);
  });

  it("resolves on an abort during the wait, and leaves no listener and no timer behind", async () => {
    const scene = warmScene(false);
    const controller = new AbortController();
    const wait = waitForTilesSettled(scene.map, scene.events, controller.signal);

    expect(await hasSettled(wait)).toBe(false);

    controller.abort();

    expect(await hasSettled(wait)).toBe(true);
    expect(scene.idleListeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("settles once: an idle and a ceiling that follow an abort find nothing to do", async () => {
    const scene = warmScene(false);
    const controller = new AbortController();
    const wait = waitForTilesSettled(scene.map, scene.events, controller.signal);

    controller.abort();
    scene.idle();
    vi.advanceTimersByTime(TILE_SETTLE_TIMEOUT_MS);

    expect(await hasSettled(wait)).toBe(true);
    expect(scene.idleListeners.size).toBe(0);
  });

  it("resolves at once for a signal aborted before the call, and attaches nothing", async () => {
    const scene = warmScene(false);
    const controller = new AbortController();
    controller.abort();
    const left = abortListenersLeftOn(controller.signal);

    expect(await hasSettled(waitForTilesSettled(scene.map, scene.events, controller.signal))).toBe(
      true,
    );
    expect(scene.idleListeners.size).toBe(0);
    expect(left()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("takes its abort listener back from the signal when it settles on an idle", async () => {
    const scene = warmScene(false);
    const { signal } = new AbortController();
    const left = abortListenersLeftOn(signal);
    const wait = waitForTilesSettled(scene.map, scene.events, signal);

    expect(left()).toBe(1);

    scene.idle();
    await wait;

    expect(left()).toBe(0);
  });

  it("takes its abort listener back from the signal when it settles at the stop's ceiling", async () => {
    const scene = warmScene(false);
    const { signal } = new AbortController();
    const left = abortListenersLeftOn(signal);
    const wait = waitForTilesSettled(scene.map, scene.events, signal);

    vi.advanceTimersByTime(TILE_SETTLE_TIMEOUT_MS);
    await wait;

    expect(left()).toBe(0);
  });
});

describe("warmPosesThrough", () => {
  it("jumps to the first pose and to every pose a stride apart, in flight order", async () => {
    const scene = warmScene(true);
    const poses = posesOf(PREFLIGHT_WARM_STRIDE_FRAMES * 3 + 1);

    await warmPosesThrough(scene.map, scene.events, poses);

    expect(scene.jumps.map((pose) => pose.bearing)).toEqual([
      0,
      PREFLIGHT_WARM_STRIDE_FRAMES,
      PREFLIGHT_WARM_STRIDE_FRAMES * 2,
      PREFLIGHT_WARM_STRIDE_FRAMES * 3,
    ]);
  });

  it("widens the stride on a long flight, so it stops no more often than the cap", async () => {
    const scene = warmScene(true);
    const poses = posesOf(PREFLIGHT_WARM_STRIDE_FRAMES * PREFLIGHT_WARM_MAX_STOPS * 2 + 1);

    await warmPosesThrough(scene.map, scene.events, poses);

    expect(scene.jumps.length).toBeLessThanOrEqual(PREFLIGHT_WARM_MAX_STOPS + 1);
    expect(scene.jumps.slice(0, 3).map((pose) => pose.bearing)).toEqual([
      0,
      PREFLIGHT_WARM_STRIDE_FRAMES * 2 + 1,
      (PREFLIGHT_WARM_STRIDE_FRAMES * 2 + 1) * 2,
    ]);
  });

  it("jumps nowhere for a flight of no pose, and for a signal aborted before it starts", async () => {
    const scene = warmScene(true);
    const controller = new AbortController();
    controller.abort();

    await warmPosesThrough(scene.map, scene.events, []);
    await warmPosesThrough(scene.map, scene.events, posesOf(40), controller.signal);

    expect(scene.jumps).toEqual([]);
  });

  it("stops at the stop an abort lands on, with the poses after it never jumped to", async () => {
    const scene = warmScene(false);
    const controller = new AbortController();
    const warm = warmPosesThrough(scene.map, scene.events, posesOf(40), controller.signal);

    // The first stop waits on its tiles.
    await Promise.resolve();
    expect(scene.jumps.map((pose) => pose.bearing)).toEqual([0]);

    controller.abort();
    await warm;

    expect(scene.jumps.map((pose) => pose.bearing)).toEqual([0]);
    expect(scene.idleListeners.size).toBe(0);
  });

  it("moves on to the next stop as each one's tiles settle", async () => {
    const scene = warmScene(false);
    const warm = warmPosesThrough(
      scene.map,
      scene.events,
      posesOf(PREFLIGHT_WARM_STRIDE_FRAMES + 1),
    );

    await Promise.resolve();
    expect(scene.jumps.map((pose) => pose.bearing)).toEqual([0]);

    scene.idle();
    await Promise.resolve();
    await Promise.resolve();
    expect(scene.jumps.map((pose) => pose.bearing)).toEqual([0, PREFLIGHT_WARM_STRIDE_FRAMES]);

    scene.idle();
    await warm;
  });
});
