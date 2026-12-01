// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useStoreSlice } from "./useStoreSlice.js";
import type { ReadableStore } from "./useStudioStore.js";

/**
 * The subscription under every store hook of the headless entry: one slice of one store, and a
 * render when that slice changes.
 */

afterEach(cleanup);

/** The smallest store the hook asks for, with the setter a case drives and its listener count. */
const storeOf = <TState extends object>(initial: TState) => {
  let state = initial;
  const listeners = new Set<() => void>();
  const store: ReadableStore<TState> = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    listeners,
    set: (patch: Partial<TState>): void => {
      state = { ...state, ...patch };
      for (const listener of listeners) {
        listener();
      }
    },
    store,
  };
};

interface Counters {
  readonly left: number;
  readonly right: number;
}

/** Module scope, so its identity holds across renders as a selector's should. */
const selectLeft = (state: Counters): number => state.left;

describe("useStoreSlice", () => {
  it("answers the slice the selector reads", () => {
    const { store } = storeOf<Counters>({ left: 1, right: 10 });

    expect(renderHook(() => useStoreSlice(store, selectLeft)).result.current).toBe(1);
  });

  it("renders again on a write to its slice, and not on a write beside it", () => {
    const held = storeOf<Counters>({ left: 1, right: 10 });
    let renders = 0;
    const hook = renderHook(() => {
      renders += 1;

      return useStoreSlice(held.store, selectLeft);
    });
    const mounted = renders;

    act(() => held.set({ right: 11 }));
    expect(renders).toBe(mounted);

    act(() => held.set({ left: 2 }));
    expect(renders).toBe(mounted + 1);
    expect(hook.result.current).toBe(2);
  });

  it("takes an inline selector across renders without subscribing again", () => {
    const held = storeOf<Counters>({ left: 1, right: 10 });
    let subscriptions = 0;
    const counted: ReadableStore<Counters> = {
      getState: held.store.getState,
      subscribe: (listener) => {
        subscriptions += 1;

        return held.store.subscribe(listener);
      },
    };
    const hook = renderHook(
      (scale: number) => useStoreSlice(counted, (state: Counters) => state.left * scale),
      { initialProps: 1 },
    );

    hook.rerender(1);
    hook.rerender(3);

    expect(subscriptions).toBe(1);
    // The selector of the latest render is the one a snapshot is read through.
    expect(hook.result.current).toBe(3);
    act(() => held.set({ left: 2 }));
    expect(hook.result.current).toBe(6);
  });

  it("follows a store swapped for another: it leaves the first and reads the second", () => {
    const first = storeOf<Counters>({ left: 1, right: 0 });
    const second = storeOf<Counters>({ left: 50, right: 0 });
    const hook = renderHook((store: ReadableStore<Counters>) => useStoreSlice(store, selectLeft), {
      initialProps: first.store,
    });
    expect(first.listeners.size).toBe(1);

    hook.rerender(second.store);

    expect(hook.result.current).toBe(50);
    expect(first.listeners.size).toBe(0);
    expect(second.listeners.size).toBe(1);

    // A write to the store it left reaches nothing.
    act(() => first.set({ left: 2 }));
    expect(hook.result.current).toBe(50);
    act(() => second.set({ left: 51 }));
    expect(hook.result.current).toBe(51);
  });

  it("leaves the store when it unmounts", () => {
    const held = storeOf<Counters>({ left: 1, right: 0 });
    const hook = renderHook(() => useStoreSlice(held.store, selectLeft));

    hook.unmount();

    expect(held.listeners.size).toBe(0);
  });
});
