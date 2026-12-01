import { describe, expect, it } from "vite-plus/test";

import { MapLockGuard } from "./mapLockGuard.js";

describe("MapLockGuard", () => {
  it("is unlocked until an edit acquires it", () => {
    const guard = new MapLockGuard();

    expect(guard.isLocked()).toBe(false);

    guard.acquire("segment");

    expect(guard.isLocked()).toBe(true);
  });

  it("is unlocked again once the edit that held it releases it", () => {
    const guard = new MapLockGuard();
    guard.acquire("segment");

    guard.release("segment");

    expect(guard.isLocked()).toBe(false);
  });

  it("takes a release with nothing held, and locks for the edit that follows", () => {
    const guard = new MapLockGuard();

    guard.release("segment");
    expect(guard.isLocked()).toBe(false);

    guard.acquire("segment");
    expect(guard.isLocked()).toBe(true);
  });

  it("stays locked for a second holder when the first lets go", () => {
    const guard = new MapLockGuard();
    guard.acquire("segment");
    guard.acquire("point-pick");

    guard.release("point-pick");

    expect(guard.isLocked()).toBe(true);

    guard.release("segment");

    expect(guard.isLocked()).toBe(false);
  });

  it("counts a holder once, however often it acquires", () => {
    const guard = new MapLockGuard();
    guard.acquire("zone");
    guard.acquire("zone");

    guard.release("zone");

    expect(guard.isLocked()).toBe(false);
  });

  it("takes the release of a holder that holds nothing, and leaves the others their hold", () => {
    const guard = new MapLockGuard();
    guard.acquire("waypoint");

    guard.release("boundary");

    expect(guard.isLocked()).toBe(true);
  });

  it("keeps each guard's block to itself", () => {
    const held = new MapLockGuard();
    const free = new MapLockGuard();

    held.acquire("segment");

    expect(free.isLocked()).toBe(false);
  });
});
