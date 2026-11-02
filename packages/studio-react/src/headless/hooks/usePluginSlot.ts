import type { ReactNode } from "react";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import { inertViewer, type StudioToolContext, type UiStore } from "@mountaya/studio";
import type {
  StudioPluginSlot,
  StudioPluginTarget,
  StudioSlotEntry,
} from "@mountaya/studio/plugins";
import { availableStudioContributions, StudioPluginEngine } from "@mountaya/studio/plugins";

import type { StudioPluginErrorReporter } from "../providers/plugins.js";
import { useStudioPluginsBinding } from "../providers/plugins.js";
import { useStudioDispatchSlice, useStudioStoreSeam } from "../providers/studio.js";
import { useStudioStore } from "./useStudioStore.js";

/**
 * Reading one slot's contributions, at the place they are about to be drawn.
 *
 * Every surface that renders plugin items calls this and nothing else: it resolves the registry
 * from context, filters on the live gates, applies the agent lock, and hands back items that
 * already know how to run themselves. The call sites then have no plugin vocabulary in them
 * beyond a slot name and a target.
 */

/**
 * The array a slot with nothing in it answers with, shared and frozen.
 *
 * The same argument the registry's own empty array makes, one level up: this hook is called once
 * per segment row and once per waypoint row, so a fresh `[]` per render would churn every
 * memoised row in a list of forty for a slot nobody has contributed to.
 */
const NO_ITEMS: readonly never[] = Object.freeze([]);

/**
 * The registry a call outside a host resolves to: empty, and nothing can reach it to install.
 *
 * A module-level instance rather than a branch, so every hook below runs unconditionally. It
 * stays empty forever, because the only way to install is through the provider that is absent.
 */
const inertEngine = new StudioPluginEngine<ReactNode>();

/**
 * The reporter a call outside a host resolves to.
 *
 * Module-level rather than `binding?.onError` left undefined, so the memo below depends on ONE
 * identity whether or not there is a host above it, and a call site does not pay for the branch
 * with a rebuilt item array on every render.
 */
const inertReport: StudioPluginErrorReporter = () => {};

/**
 * The entries a slot answers before a gate is asked: none, as one shared and frozen array, for a
 * slot with no contribution, a surface outside a host and a surface with no target.
 */
const NO_ENTRIES: readonly never[] = Object.freeze([]);

/** sameEntries tells whether two lists hold the same entries in the same order. */
const sameEntries = (held: readonly unknown[], next: readonly unknown[]): boolean =>
  held.length === next.length && held.every((entry, index) => Object.is(entry, next[index]));

/** Stable, so `useStudioStore`'s snapshot callback does not rebuild on every render. */
const selectAgentDriving = (state: UiStore): boolean => state.agentDriving;

/**
 * StudioPluginItem is one contribution, ready to draw: what it is, whether it is dimmed, and how
 * to run it.
 *
 * `run` is bound to the live tool context and reads the target at CLICK time rather than at
 * render time, which is both more correct and what keeps the returned array stable across a
 * target rebuilt as a fresh literal every render.
 */
export interface StudioPluginItem<TSlot extends StudioPluginSlot> {
  /**
   * True while an agent run drives the studio.
   *
   * The lock DIMS rather than hides, which is the two-state posture this package already keeps:
   * a capability, entitlement or predicate refusal hides (as the video-export item does, because
   * a viewer who cannot have it should not be told about it), and a run in progress dims with a
   * reason (as every row-level control does, because it is coming back in a moment).
   */
  readonly disabled: boolean;
  /** The contribution as the registry holds it: what it draws, its plugin and its rank. */
  readonly entry: StudioSlotEntry<TSlot, ReactNode>;
  /**
   * What the action says, resolved: never empty.
   *
   * `entry.label` is optional in the CONTRACT, because the component form owes no label, while
   * validation refuses the action form at install without a non-empty label. Resolved once here
   * rather than at each render site, so no renderer keeps a fallback of its own (a fallback of
   * `""` gives a control-rail chip an empty accessible name). The qualified id is the
   * unreachable case's answer, because a name that identifies the plugin beats a name that is
   * not there.
   */
  readonly label: string;
  /** Runs the contribution's verb. Never throws; a failure reaches the host's `onError`. */
  readonly run: () => void;
}

/**
 * usePluginSlot reads what is installed in one slot, gated and ordered, ready to render.
 *
 * **It is INERT outside a host and never throws**: the opposite of `useStudioPlugins`, and for
 * the opposite reason. A menu still has to render inside a story, a snapshot test or a surface a
 * consumer mounted on its own, and a dropdown that throws because nobody installed a plugin
 * would make this feature a cost every consumer pays.
 *
 * Its snapshot is read off the SLOT'S ARRAY and not off the registry's version, and that is the
 * line that decides what an install costs. The registry rebuilds only the slots a plugin
 * touched, so `at('map.controls')` is referentially identical across the install of a
 * `segment.menu` plugin, and a snapshot that reads it lets React skip the render entirely for
 * every untouched slot. Reading the scalar instead would render again and rebuild the item
 * array in EVERY `usePluginSlot` in the tree on any change: one per segment row, one per
 * waypoint row, plus the fixed sites.
 *
 * **The gates are asked live.** A contribution's gate reads the tool context, whose identity
 * holds while what it answers moves: a viewer's entitlement arrives after the mount, and a
 * plugin's `when` reads the store. So the gates are asked on every render of the surface, and
 * again whenever the registry, the store or the viewer says it changed. The surface renders for
 * it only when the set of contributions that pass is another set: the answer is compared entry
 * by entry, and the array a caller memoizes on is the one it held while the entries stand. A
 * gate is therefore cheap by contract, as the plugin's own documentation of `when` states.
 *
 * Everything else the memo depends on is stable by construction: the registry, the tool context
 * and the slot do not move, the reporter is one function for the life of the host, and the
 * target is absent from the list on purpose.
 *
 * `target` is read through a latest-ref for that last reason. It is the one thing that cannot
 * come from context (which segment, which coordinate is a per-instance fact), and it is also
 * the thing a call site most naturally rebuilds inline. Depending on its identity would re-run
 * this memo on every render of every row.
 *
 * **A NULL target draws nothing**, which is the same answer a null context gets and for the same
 * reason: a contribution acts ON something, and a surface that cannot say what has nothing it can
 * honestly render. It is what a component takes when the seam is optional (a menu published for
 * a consumer to mount directly, where the studio's own row supplies a target and a bare mount
 * does not), and it is cheaper than a sentinel, which would run every gate and bind every
 * closure against a target nobody was going to act on.
 *
 * @param slot - The slot to read, as a plugin names it.
 * @param target - What the contributions act on, or null to draw nothing.
 * @returns The contributions that pass their gates, in order, one array while they stand.
 */
export const usePluginSlot = <TSlot extends StudioPluginSlot>(
  slot: TSlot,
  target: StudioPluginTarget<TSlot> | null,
): readonly StudioPluginItem<TSlot>[] => {
  const binding = useStudioPluginsBinding();
  const registry = binding?.engine ?? inertEngine;
  const onError = binding?.onError ?? inertReport;
  const { context: ctx } = useStudioDispatchSlice<StudioToolContext>();
  const store = useStudioStoreSeam();
  const targetRef = useLatestRef(target);

  // Whether there is a target, as a BOOLEAN, because that is the half of it the answer depends
  // on. Its identity stays out, since a call site rebuilds the object every render, and a seam
  // that appears or disappears is read at the render that states it.
  const hasTarget = target !== null;

  // The store is read through the primitive rather than through `useAgentDriving`, which needs
  // one and throws without it. This hook has to answer inertly, so it takes the nullable-store
  // form and the "no run is driving" fallback.
  const agentDriving = useStudioStore(store, selectAgentDriving, false);

  // The three places a gate's answer can move from. One listener for all of them, so the
  // snapshot below is read again after an install, a write to the store or a word from the
  // viewer.
  const subscribe = useCallback(
    (listener: () => void): (() => void) => {
      const releases = [
        registry.subscribe(listener),
        store?.subscribe(listener),
        // The inert viewer where the context holds none, as `useStudioViewer` reads it: it tells
        // no listener, and a gate on an entitlement is refused by the gate itself.
        (ctx?.viewer ?? inertViewer).subscribe(listener),
      ];

      return () => {
        for (const release of releases) {
          release?.();
        }
      };
    },
    [ctx, registry, store],
  );

  // The entries whose gates pass, read at each render and at each notification. A context is
  // required to resolve a gate and to run a verb, and a target is what a verb acts ON, so with
  // either absent there is nothing that can honestly be drawn and no gate is asked. The context
  // case is the common one: this hook outside a host.
  //
  // The held list is handed back for as long as the next one holds the same entries, so the
  // snapshot settles and a notification that moved no gate renders nothing. One getter for both
  // arguments: there is nothing to hydrate differently.
  const held = useRef<readonly StudioSlotEntry<TSlot, ReactNode>[]>(NO_ENTRIES);
  const available = (): readonly StudioSlotEntry<TSlot, ReactNode>[] => {
    const entries = registry.at(slot);
    const next =
      entries.length === 0 || ctx === null || !hasTarget
        ? NO_ENTRIES
        : availableStudioContributions(entries, ctx);
    if (!sameEntries(held.current, next)) {
      held.current = next;
    }

    return held.current;
  };
  const entries = useSyncExternalStore(subscribe, available, available);

  return useMemo(() => {
    if (entries.length === 0 || ctx === null) {
      return NO_ITEMS;
    }

    return entries.map((entry) => ({
      disabled: agentDriving,
      entry,
      label: entry.label ?? entry.qualifiedId,
      run: () => {
        // Read at CLICK time, and re-checked here rather than closed over: a row whose seam went
        // away while its dropdown was open has nothing to act on, and a click on it is a no-op
        // rather than a verb handed a stale target.
        const current = targetRef.current;
        if (current === null) {
          return;
        }

        void registry.run(entry, ctx, current, (error) =>
          onError({ contribution: entry, error, kind: "run" }),
        );
      },
    }));
  }, [agentDriving, ctx, entries, onError, registry, targetRef]);
};
