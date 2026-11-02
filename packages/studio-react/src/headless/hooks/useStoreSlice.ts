/**
 * Subscribing to a store that is always there.
 *
 * The twin of `useStudioStore` next door, minus its one accommodation. That hook takes a
 * NULLABLE store, because the seams it reads are provider-shaped: a surface rendered outside a
 * `StudioProvider` has no store and needs an answer rather than an exception. A store held on a
 * value a component already has (one handed down by a provider that threw if it was missing,
 * one created by the component itself) is never null, and passing a fallback for a branch that
 * cannot be taken is a value invented to satisfy the type checker.
 *
 * Not `zustand/react`'s `useStore`, for the reason `useStudioStore` gives and one more: this
 * package declares no dependency on zustand, so reaching for that entry would inline its React
 * half into this package's bundle beside whatever copy the consumer's own tree has. Two copies
 * of a store library is not a size problem: it is two subscriber lists, and a component
 * subscribed through the second one never renders for a write made through the first.
 *
 * `useSyncExternalStore` is nearly all of it: React ships the correct implementation,
 * including the tearing guarantees a hand-written subscribe and setState pair gets wrong under
 * concurrent rendering.
 */

import { useCallback, useDebugValue, useSyncExternalStore } from "react";

import type { ReadableStore } from "./useStudioStore.js";

/**
 * useStoreSlice subscribes to a slice of a store.
 *
 * The selector runs on every notification, so it must be CHEAP and it must return a stable
 * reference for unchanged state: a selector that derives a new object per call renders its
 * component again on every write anywhere in the store. That is `Object.is` doing what it
 * says, and no memoisation inside here can fix a selector that is a fresh allocation. Wrap one
 * in {@link useShallowSelector} when the slice spans several slots.
 *
 * @returns The slice the selector reads, read again at each notification of the store.
 */
export const useStoreSlice = <TState, TSlice>(
  store: ReadableStore<TState>,
  selector: (state: TState) => TSlice,
): TSlice => {
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);

  // The same function serves both snapshots. These stores are created on mount and have no
  // server-rendered state, so returning a DIFFERENT value from the two would be a hydration
  // mismatch by construction.
  const snapshot = useCallback(() => selector(store.getState()), [selector, store]);

  const slice = useSyncExternalStore(subscribe, snapshot, snapshot);
  useDebugValue(slice);

  return slice;
};
