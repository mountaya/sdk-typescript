/**
 * Reading the studio's own state from React.
 *
 * `@mountaya/studio` composes the studio's state into one `zustand/vanilla` store and
 * `createUiStore()` builds an instance. `useStudioStore` turns ANY subscribable object into a
 * hook; these two bind the specific instance a `StudioProvider` carries, so a surface writes
 * `useUiStore(selector)` and has nothing threaded down to it.
 *
 * **Both require their seam.** Most of this entry is inert without a provider (no capabilities,
 * a dispatch that returns a structured refusal), because for PERMISSION there is a meaningful
 * empty answer. For STATE there is not: a segment list rendered against no store is not a
 * read-only segment list, it is a confident claim that the itinerary is empty. Falling back to
 * a pristine store would also put the whole slice composition in the bundle of a consumer who
 * imported nothing but `useStudioDispatchUnsafe`.
 *
 * A consumer who wants the inert case has `useStudioStore(store, selector, fallback)`: it
 * takes a nullable store and the slice to answer with when there is none. That is the
 * primitive; these are the bound convenience over the seam.
 */

import { MountayaElementsError } from "@mountaya/elements/errors";
import type { UiStore, UiStoreApi } from "@mountaya/studio";

import { useStudioStoreSeam } from "../providers/studio.js";
import { useStudioStore } from "./useStudioStore.js";

/**
 * MISSING marks "the provider carried no store" as a value, so the subscription hook can run
 * unconditionally and the throw can happen after it.
 *
 * A guard before the hook would be a conditional hook call: a tree that mounts the provider one
 * render later would change React's hook order rather than report a missing seam. A symbol
 * rather than `null` or `undefined` because a selector is entitled to return either.
 */
const MISSING = Symbol("mountaya.uiStore.missing");

/** What `useUiStore` and `useUiStoreApi` throw where no provider carries a store. */
const missingStore = (hook: string): MountayaElementsError =>
  new MountayaElementsError(
    `${hook} needs the studio's store. Mount <MountayaStudioHost>, which creates one, or ` +
      "<StudioProvider> carrying `data.store`; useStudioStore(store, selector, fallback) reads " +
      "a store you hold yourself.",
  );

/**
 * useUiStore selects a slice of the studio's state and re-renders when that slice changes.
 *
 * Change is `Object.is`, which makes the selector the whole performance contract: reading a slot
 * off the state re-renders on the write that touched it, and building a fresh object re-renders
 * on every write anywhere in the studio. The published `select*` helpers are written the first
 * way; a multi-field read wants {@link useUiStoreShallow}, which memoises the last result and
 * returns it unchanged when the members match.
 *
 * @param selector - Reads the slice off the studio's state.
 * @returns The slice.
 * @throws {MountayaElementsError} When no provider above the caller carries a store.
 */
export const useUiStore = <T>(selector: (state: UiStore) => T): T => {
  const store = useStudioStoreSeam();
  const slice = useStudioStore<UiStore, T | typeof MISSING>(store, selector, MISSING);

  if (slice === MISSING) {
    throw missingStore("useUiStore");
  }

  return slice;
};

/**
 * useUiStoreApi returns the store handle itself: the same instance the tool bus mutates.
 *
 * The read-side seam for a surface that must follow a high-frequency slice without re-rendering:
 * subscribe imperatively, write to a canvas or a ref, and let React sit still. A video preview
 * advancing frame by frame repaints its overlay this way, where `useUiStore` would re-render the
 * tree once per frame to move one line.
 *
 * It is a READ seam. Writes go through the bus, which is what makes one dispatch surface serve
 * the user and the agent alike; a component calling `setState` on this handle has stepped
 * outside that and the bus will not know it happened.
 *
 * @throws {MountayaElementsError} When no provider above the caller carries a store.
 */
export const useUiStoreApi = (): UiStoreApi => {
  const store = useStudioStoreSeam();

  if (store === null) {
    throw missingStore("useUiStoreApi");
  }

  return store;
};
