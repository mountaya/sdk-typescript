/**
 * Subscribing to the studio's store from React, without taking React's store library.
 *
 * `@mountaya/studio` builds its store on `zustand/vanilla`: a subscribable object and nothing
 * more, which is what lets the rules run in a worker or a React Native runtime. Turning one
 * into a hook is this package's job, and `useSyncExternalStore` is the whole of it: React
 * ships the correct implementation, including the tearing guarantees a hand-written
 * subscribe/setState pair gets wrong under concurrent rendering.
 *
 * Not `zustand/react`'s `useStore`, on purpose. It would work, and it would put a second copy
 * of zustand's React entry in a consumer's bundle beside whatever their own state library
 * already is, for a hook this short.
 */

import { useCallback, useDebugValue, useSyncExternalStore } from "react";

/**
 * ReadableStore is the shape this hook needs and nothing more: subscribe, and read.
 *
 * Structural rather than zustand's `StoreApi`, so a consumer driving these hooks from their
 * own store (a Redux slice, a signal, a hand-rolled emitter) satisfies it by having the two
 * methods rather than by adopting a dependency.
 */
export interface ReadableStore<TState> {
  /** Reads the store's state as it stands. */
  readonly getState: () => TState;
  /** Tells `listener` of every change, until the function it returns is called. */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * useStudioStore subscribes to a slice of a studio store.
 *
 * The selector is applied on every notification, so it must be CHEAP and it must return a
 * stable reference for unchanged state: the studio's own selectors are written that way (they
 * read a slot off the state rather than building a fresh object) precisely so a subscriber
 * renders on the change it cares about and not on every write.
 *
 * A selector that derives a new object per call renders its component again on every store
 * write anywhere in the tree. That is not a limitation of this hook; it is `Object.is` doing
 * what it says, and no amount of memoisation inside here can fix a selector that is a fresh
 * allocation. Wrap one in {@link useShallowSelector} when the slice spans several slots.
 *
 * @param store - The store to read, or null where none is mounted.
 * @param selector - Reads the slice off the state.
 * @param fallback - What the hook answers while `store` is null.
 * @returns The slice, or `fallback` with no store.
 */
export const useStudioStore = <TState, TSlice>(
  store: ReadableStore<TState> | null,
  selector: (state: TState) => TSlice,
  fallback: TSlice,
): TSlice => {
  const subscribe = useCallback(
    (listener: () => void) => (store === null ? () => {} : store.subscribe(listener)),
    [store],
  );

  // The same function serves both snapshots. There is no server-rendered store here: a studio
  // has no state until it is mounted, so the server snapshot is the same absent-store fallback
  // the client starts from, and returning a DIFFERENT value from the two would be a hydration
  // mismatch by construction.
  const snapshot = useCallback(
    () => (store === null ? fallback : selector(store.getState())),
    [fallback, selector, store],
  );

  const slice = useSyncExternalStore(subscribe, snapshot, snapshot);
  useDebugValue(slice);

  return slice;
};
