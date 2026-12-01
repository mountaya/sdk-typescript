import { describe, expect, test, vi } from "vite-plus/test";

import type { ElevationPoint } from "@mountaya/elements/profile";

import { createProfileCursorStore } from "./profileCursor.js";

const sample = (index: number): ElevationPoint => ({
  distance: index * 100,
  elevation: 1000 + index * 10,
  index,
  lngLat: [6, 45 + index / 1000],
});

const SERIES: readonly ElevationPoint[] = [sample(0), sample(1), sample(2)];

describe("createProfileCursorStore", () => {
  test("starts with no cursor", () => {
    expect(createProfileCursorStore().get()).toBeNull();
  });

  test("moves the cursor to a sample, and answers it with its series", () => {
    const store = createProfileCursorStore();

    const cursor = store.set(SERIES, 1);

    expect(cursor).toEqual({ index: 1, point: SERIES[1], points: SERIES });
    expect(cursor?.points).toBe(SERIES);
    expect(store.get()).toBe(cursor);
  });

  test("tells its listeners once per move, and never for a call that moves nothing", () => {
    const store = createProfileCursorStore();
    const listener = vi.fn();
    store.subscribe(listener);

    store.set(SERIES, 1);
    const standing = store.get();
    store.set(SERIES, 1);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe(standing);

    store.set(SERIES, 2);
    store.set(SERIES, null);
    store.set(SERIES, null);

    expect(listener).toHaveBeenCalledTimes(3);
    expect(store.get()).toBeNull();
  });

  test("reads the same index on another series as a move", () => {
    const store = createProfileCursorStore();
    const listener = vi.fn();
    const other = [...SERIES];
    store.subscribe(listener);

    store.set(SERIES, 1);
    store.set(other, 1);

    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.get()?.points).toBe(other);
  });

  test.each([-1, 3, 1.5, Number.NaN])(
    "clears the cursor for index %s, which the series does not hold",
    (index) => {
      const store = createProfileCursorStore();
      store.set(SERIES, 1);

      expect(store.set(SERIES, index)).toBeNull();
      expect(store.get()).toBeNull();
    },
  );

  test("stops telling a listener that released its subscription", () => {
    const store = createProfileCursorStore();
    const listener = vi.fn();
    const release = store.subscribe(listener);

    release();
    store.set(SERIES, 1);

    expect(listener).not.toHaveBeenCalled();
  });

  test("tells every listener of a move in which one of them leaves", () => {
    const store = createProfileCursorStore();
    const later = vi.fn();
    const release = store.subscribe(() => release());
    store.subscribe(later);

    store.set(SERIES, 1);

    expect(later).toHaveBeenCalledTimes(1);
  });
});
