import { describe, expect, test, vi } from "vite-plus/test";

import type { PointPickChange } from "../rules/contract.js";
import { MapLockGuard } from "./mapLockGuard.js";
import { PointPickEngine } from "./pointPick.js";

/**
 * The point-pick engine renders nothing of its own: it subscribes to the
 * client's unscoped map-click seam, emits the clicked coordinate, and holds the
 * base-map-switch block through the shared MapLockGuard for the duration of the
 * pick. terra-draw / the directions SDK / any marker are not involved, so this
 * suite fakes only the click seam and drives a real MapLockGuard over a minimal
 * map, with no GL context and no DOM (the engine touches neither). The cursor +
 * tooltip a user sees are mounted app-side by the shared edit-engine driver and
 * are out of this engine's scope.
 */

/**
 * FakeClickSeam stands in for the client's map-click seam. It captures the
 * click callback so a test can fire it and tracks the live subscription count
 * (subscribed minus unsubscribed) so a teardown test can prove a begin→dispose
 * cycle nets zero subscriptions: the engine's only external listener surface.
 */
class FakeClickSeam {
  clickHandler: ((lngLat: [number, number]) => void) | null = null;
  // The live number of click seams the engine currently holds open: incremented
  // on subscribe, decremented when the returned unsubscribe runs.
  liveSubscriptions = 0;

  onMapClick(cb: (lngLat: [number, number]) => void): () => void {
    this.clickHandler = cb;
    this.liveSubscriptions += 1;

    return () => {
      this.clickHandler = null;
      this.liveSubscriptions -= 1;
    };
  }

  /** fireClick dispatches a synthetic map click the way the client's seam would. */
  fireClick(lngLat: [number, number]): void {
    this.clickHandler?.(lngLat);
  }
}

/**
 * buildLock returns a real MapLockGuard. The guard holds only the base-map-switch
 * block (it never touches drag-pan) so the pick needs no map double for it.
 */
const buildLock = (): MapLockGuard => new MapLockGuard();

/**
 * harness builds a PointPickEngine over a fresh click seam + lock, returning
 * the engine, the seam (so a test can fire a click and read the live
 * subscription count), the lock (so a test can assert the base-map-switch
 * block), and the recorded changes.
 */
const harness = (): {
  changes: PointPickChange[];
  engine: PointPickEngine;
  lock: MapLockGuard;
  seam: FakeClickSeam;
} => {
  const seam = new FakeClickSeam();
  const lock = buildLock();
  const changes: PointPickChange[] = [];
  const engine = new PointPickEngine((change) => changes.push(change), seam, lock);

  return { changes, engine, lock, seam };
};

test("a click emits the clicked coordinate to the change subscriber", () => {
  const { changes, seam } = harness();

  seam.fireClick([6.5, 45.2]);

  expect(changes).toHaveLength(1);
  expect(changes[0]?.lngLat).toEqual([6.5, 45.2]);
});

test("multiple clicks emit one change each, in order", () => {
  const { changes, seam } = harness();

  seam.fireClick([6.5, 45.2]);
  seam.fireClick([7.1, 45.9]);
  seam.fireClick([5.4, 44.8]);

  expect(changes.map((change) => change.lngLat)).toEqual([
    [6.5, 45.2],
    [7.1, 45.9],
    [5.4, 44.8],
  ]);
});

test("dispose detaches the click subscription so a click after teardown emits nothing", () => {
  const { changes, engine, seam } = harness();

  engine.dispose();

  // The seam is released, so a stray click after dispose reaches nothing.
  expect(seam.clickHandler).toBeNull();

  seam.fireClick([6.5, 45.2]);
  expect(changes).toEqual([]);
});

test("the engine leaves zero net subscriptions across a begin to dispose cycle", () => {
  const seam = new FakeClickSeam();
  // No subscription is held before the engine is built.
  expect(seam.liveSubscriptions).toBe(0);

  const engine = new PointPickEngine(() => {}, seam, buildLock());
  // The engine opened the click seam.
  expect(seam.liveSubscriptions).toBe(1);

  engine.dispose();
  // dispose released the seam, so the cycle nets zero open subscriptions.
  expect(seam.liveSubscriptions).toBe(0);
});

test("an armed pick holds the base-map-switch block and releases it on dispose", () => {
  const { engine, lock } = harness();

  // While armed the block is raised, so setBaseTerrain refuses a switch: a
  // terrain swap cannot interrupt the capture.
  expect(lock.isLocked()).toBe(true);

  engine.dispose();

  // After the pick ends the block is lowered, so a base-map switch is allowed
  // again.
  expect(lock.isLocked()).toBe(false);
});

test("a pick that ends beside an edit lets go of its own hold and leaves the edit's", () => {
  const { engine, lock } = harness();
  lock.acquire("segment");

  engine.dispose();

  expect(lock.isLocked()).toBe(true);
});

describe("a sink of the point pick's host that throws", () => {
  const fault = new Error("the host's sink failed");

  /** Runs `act` with the runtime's microtasks held, and answers what each one threw. */
  const surfacedBy = (act: () => void): unknown[] => {
    const tasks: Array<() => void> = [];
    const runtime = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (task) => {
      tasks.push(task);
    };
    try {
      act();
    } finally {
      globalThis.queueMicrotask = runtime;
    }

    return tasks.map((task) => {
      try {
        task();
      } catch (thrown) {
        return thrown;
      }

      return undefined;
    });
  };

  test("a change sink that throws leaves the pick armed, and its fault leaves through no click", () => {
    const { changes, lock, seam } = harness();
    vi.spyOn(changes, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => seam.fireClick([6.5, 45.2])).not.toThrow();
      expect(() => seam.fireClick([6.6, 45.3])).not.toThrow();
    });

    expect(lock.isLocked()).toBe(true);
    expect(surfaced).toEqual([fault, fault]);
  });
});
