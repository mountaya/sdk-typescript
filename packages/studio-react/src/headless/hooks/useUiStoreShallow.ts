/**
 * Reading SEVERAL slots of the studio's state in one subscription.
 *
 * `useUiStore` compares with `Object.is`, which makes a selector that builds an object
 * re-render its component on every write anywhere in the studio. {@link useShallowSelector} is
 * the answer to that in general; this is its binding to the studio's own store, kept because
 * `useUiStoreShallow(selector)` is what a studio surface reads and neither half of
 * `useUiStore(useShallowSelector(selector))` is the part a caller cares about.
 *
 * The compare itself lives next door rather than here, because the same memo serves stores this
 * package does not own (the agent transcript and the video director each keep one), and a
 * second copy of a shallow comparison is a second place for a nested-value rule to drift.
 *
 * It needs the store, like `useUiStore` does, and throws without a `StudioProvider` for the
 * same reason: there is no meaningful empty answer for state.
 */

import type { UiStore } from "@mountaya/studio";

import { useShallowSelector } from "./useShallowSelector.js";
import { useUiStore } from "./useUiStore.js";

/**
 * useUiStoreShallow selects several slots of the studio's state at once and re-renders only
 * when one of their VALUES changes.
 *
 * The selector may build a fresh object per call: that is the point. It still runs on every
 * notification, so it must stay cheap: read slots, do not compute.
 *
 * @param selector - Reads the slots off the studio's state; it may be written inline.
 * @returns The selector's answer, the previous object while its members match.
 * @throws {MountayaElementsError} When no provider above the caller carries a store.
 *
 * @example
 * ```tsx
 * const { agentDriving, locating } = useUiStoreShallow((state) => ({
 *   agentDriving: state.agentDriving,
 *   locating: state.locating,
 * }));
 * ```
 */
export const useUiStoreShallow = <T>(selector: (state: UiStore) => T): T =>
  useUiStore(useShallowSelector(selector));
