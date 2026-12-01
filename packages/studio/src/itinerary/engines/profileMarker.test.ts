import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ElevationPoint } from "@mountaya/elements/profile";

import { PROFILE_MARKER_THROTTLE_MS } from "../rules/profileReadout.js";
import { ProfileMarkerEngine } from "./profileMarker.js";

/**
 * The follow-marker's throttle as a machine, with no chart and no map.
 *
 * `PROFILE_MARKER_THROTTLE_MS` states the contract a surface keeps with the marker. These cases
 * hold the engine to each clause of it, on a clock the suite moves by hand.
 */

/** A sample of the profile at `distance` meters, which is all a case tells two samples by. */
const sampleAt = (distance: number): ElevationPoint => ({
  distance,
  elevation: 1000,
  index: distance,
  lngLat: [6 + distance / 100_000, 45],
});

/** An engine with one listener, and every sample the marker was told to rest on, in order. */
const followed = (options?: ConstructorParameters<typeof ProfileMarkerEngine>[0]) => {
  const engine = new ProfileMarkerEngine(options);
  const written: (ElevationPoint | null)[] = [];
  const release = engine.subscribe(() => {
    written.push(engine.getSnapshot());
  });

  return { engine, release, written };
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("the first hover of a burst is written at once", () => {
  const { engine, written } = followed();
  const first = sampleAt(100);

  engine.hover(first);

  expect(written).toEqual([first]);
  expect(engine.getSnapshot()).toBe(first);
});

test("a hover inside the window is held, a later one replaces it, and the window's end writes the last", () => {
  const { engine, written } = followed();
  const [first, second, third] = [sampleAt(100), sampleAt(200), sampleAt(300)];

  engine.hover(first);
  engine.hover(second);
  engine.hover(third);
  expect(written).toEqual([first]);

  vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS - 1);
  expect(written).toEqual([first]);

  vi.advanceTimersByTime(1);
  // The marker comes to rest where the pointer did, and the sample between is never written.
  expect(written).toEqual([first, third]);
});

test("a scrub that keeps moving writes once per window", () => {
  const { engine, written } = followed();

  // Ten hovers a window, for three windows.
  for (let step = 0; step < 30; step += 1) {
    engine.hover(sampleAt(step));
    vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS / 10);
  }

  // The first at once, then the last one held at each window's end.
  expect(written.map((sample) => sample?.distance)).toEqual([0, 9, 19, 29]);
});

test("a window that ends with nothing held closes, so the next hover is written at once", () => {
  const { engine, written } = followed();
  const [first, later] = [sampleAt(100), sampleAt(200)];

  engine.hover(first);
  vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS);
  expect(vi.getTimerCount()).toBe(0);

  engine.hover(later);

  expect(written).toEqual([first, later]);
});

test("leaving the chart clears the marker at once, drops the held hover and ends the window", () => {
  const { engine, written } = followed();
  const [first, held, back] = [sampleAt(100), sampleAt(200), sampleAt(300)];

  engine.hover(first);
  engine.hover(held);
  engine.hover(null);

  expect(written).toEqual([first, null]);
  expect(vi.getTimerCount()).toBe(0);

  // The held hover would put the marker back with no pointer over the chart.
  vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS * 2);
  expect(written).toEqual([first, null]);

  // A leave ends the window, so the hover that follows is the first of a new burst.
  engine.hover(back);
  expect(written).toEqual([first, null, back]);
});

test("a leave with no marker placed tells nobody", () => {
  const { engine, written } = followed();

  engine.hover(null);

  expect(written).toEqual([]);
  expect(engine.getSnapshot()).toBeNull();
});

test("the last listener to leave ends the window and drops the held hover, and a listener that returns starts a new burst", () => {
  const { engine, release, written } = followed();
  const [first, held, back] = [sampleAt(100), sampleAt(200), sampleAt(300)];
  engine.hover(first);
  engine.hover(held);

  // A surface that unmounts and mounts again in one tick, as a framework's strict mode does.
  release();
  expect(vi.getTimerCount()).toBe(0);
  const again: (ElevationPoint | null)[] = [];
  engine.subscribe(() => {
    again.push(engine.getSnapshot());
  });
  vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS * 2);

  expect(written).toEqual([first]);
  expect(again).toEqual([]);

  engine.hover(back);
  expect(again).toEqual([back]);
});

test("a hover with no listener opens no window", () => {
  const engine = new ProfileMarkerEngine();

  engine.hover(sampleAt(100));

  // Nobody is told, so there is no rate to keep.
  expect(vi.getTimerCount()).toBe(0);
  expect(engine.getSnapshot()?.distance).toBe(100);
});

test("a listener that throws stops neither the engine nor the listener after it", async () => {
  const engine = new ProfileMarkerEngine();
  const told: number[] = [];
  const fault = new Error("the listener's own fault");
  engine.subscribe(() => {
    throw fault;
  });
  engine.subscribe(() => {
    told.push(engine.getSnapshot()?.distance ?? -1);
  });
  const surfaced: unknown[] = [];
  const record = (thrown: unknown): void => {
    surfaced.push(thrown);
  };
  process.on("uncaughtException", record);

  try {
    engine.hover(sampleAt(100));
    engine.hover(sampleAt(200));
    vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS);
    await vi.runAllTicks();
    vi.useRealTimers();
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    // Both writes reached the second listener, and each fault reached the program on its own.
    expect(told).toEqual([100, 200]);
    expect(surfaced).toEqual([fault, fault]);
  } finally {
    process.off("uncaughtException", record);
  }
});

test("a throttle of zero writes every hover at once", () => {
  const { engine, written } = followed({ throttleMs: 0 });
  const [first, second] = [sampleAt(100), sampleAt(200)];

  engine.hover(first);
  engine.hover(second);

  expect(written).toEqual([first, second]);
  expect(vi.getTimerCount()).toBe(0);
});

test.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
  "a throttle of %s is refused, since no timer keeps it",
  (throttleMs) => {
    expect(() => new ProfileMarkerEngine({ throttleMs })).toThrow(
      `ProfileMarkerEngine: throttleMs is ${String(throttleMs)}; pass a number of milliseconds from 0 to 2147483647, or omit it for ${PROFILE_MARKER_THROTTLE_MS}.`,
    );
  },
);

test("a disposed engine keeps what it showed and takes no hover and no listener", () => {
  const { engine, written } = followed();
  const first = sampleAt(100);
  engine.hover(first);
  engine.hover(sampleAt(200));

  engine.dispose();
  engine.dispose();
  vi.advanceTimersByTime(PROFILE_MARKER_THROTTLE_MS * 2);
  engine.hover(sampleAt(300));
  engine.hover(null);
  const late = vi.fn();
  const release = engine.subscribe(late);
  release();

  expect(vi.getTimerCount()).toBe(0);
  expect(written).toEqual([first]);
  expect(engine.getSnapshot()).toBe(first);
  expect(late).not.toHaveBeenCalled();
});

test("a leave made from inside a listener ends the window, so the next hover is the first of a new burst", () => {
  const engine = new ProfileMarkerEngine();
  let leaveOnce = true;
  engine.subscribe(() => {
    // The surface the listener writes to answers the first placement with a leave: the pointer
    // left as the marker landed.
    if (leaveOnce && engine.getSnapshot() !== null) {
      leaveOnce = false;
      engine.hover(null);
    }
  });
  const [first, second] = [sampleAt(100), sampleAt(200)];

  engine.hover(first);
  expect(engine.getSnapshot()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);

  engine.hover(second);
  expect(engine.getSnapshot()).toBe(second);
  expect(vi.getTimerCount()).toBe(1);
});

test("a hover made from inside a listener leaves no timer the engine cannot end", () => {
  const engine = new ProfileMarkerEngine();
  const [first, second] = [sampleAt(100), sampleAt(200)];
  let again = true;
  engine.subscribe(() => {
    if (again) {
      again = false;
      // A placement the listener answers with another, a snap to a neighbouring sample.
      engine.hover(second);
    }
  });

  engine.hover(first);
  expect(engine.getSnapshot()).toBe(second);
  expect(vi.getTimerCount()).toBe(1);

  engine.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

test("a dispose made from inside a listener opens no window", () => {
  const engine = new ProfileMarkerEngine();
  engine.subscribe(() => {
    engine.dispose();
  });

  engine.hover(sampleAt(100));

  expect(vi.getTimerCount()).toBe(0);
});
