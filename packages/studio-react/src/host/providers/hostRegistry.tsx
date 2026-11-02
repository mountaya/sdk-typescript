import { createContext, type ReactNode, use } from "react";

import type { MapClient } from "@mountaya/elements/editor";
import type {
  CollabSeam,
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs,
  TabSurface,
  ToolBus,
} from "@mountaya/studio";

import { missingSeam } from "../../internal/rules/missingSeam.js";

/**
 * StudioHostRegistry is the map-lifecycle half of the studio's shared state: the live
 * {@link MapClient} and the register/unregister pairs a surface calls to publish one.
 *
 * It is separate from the tool context on purpose. Everything on `StudioToolContext` is read at
 * DISPATCH time through a late-bound getter, so registering a map must not re-render the studio:
 * the host keeps each of these in a ref and this registry is how a surface reaches the
 * setter. `client` is the one member that IS state, because chrome around the map (an elevation
 * profile, a control strip) has to re-render when a map arrives.
 *
 * Two maps, the collaboration session and the tab strip register here, and the distinction is
 * not cosmetic:
 *
 *  - the studio's own map, through `onClientReady` / `onClientDestroy`, which is what
 *    `ctx.map` resolves to and what every edit verb acts on;
 *  - the video wizard's SECOND map, through `registerVideoMap`, which records and previews
 *    while the first one keeps drawing the editor: a verb aimed at one must never move the
 *    other;
 *  - the collaboration session, through `registerCollab`, so a lock-aware verb can ask whether
 *    a peer holds the entity it is about to change. Absent, every verb takes the single-editor
 *    path;
 *  - the tab surface, through `registerTabs`, which is what lets a surface OUTSIDE the tab strip
 *    open the co-pilot by dispatching `studio.tabs.create` on the shared bus.
 *
 * Each register call has an unregister twin, and a surface that mounts one owns calling the
 * other on teardown: a stale client left registered is a verb acting on a map that is no longer
 * on screen.
 */
export interface StudioHostRegistry {
  /**
   * The studio's bus, whole.
   *
   * Almost nothing should reach for this. A person's click dispatches through
   * `useStudioDispatch`, which is typed, non-nullable and counts what is in flight; a report of
   * what was dispatched arrives through `useStudioObserve`; a verb of your own is registered
   * through the host's `handlers` prop. Each of those is the same power in a form that cannot
   * be used wrongly.
   *
   * What they do not cover is a MODEL-driven runner, and that is what this is for: an agent
   * session has to read the manifest the bus advertises for a given capability set (the
   * catalogue it hands the model) and dispatch with the model as the origin, which gates
   * differently from a person doing the same thing. Both are properties of the bus rather than
   * of a dispatch, so no per-call seam expresses them.
   *
   * It is typed by the studio's inputs and by its outputs, so `bus.dispatch(ctx, name, input)`
   * takes the named verb's input and answers the verb's own `data`.
   */
  readonly bus: ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>;
  /** The studio's live map, or null before one mounts and after it tears down. */
  readonly client: MapClient | null;
  /** Clears the studio's map. A map surface calls this from its own `onClientDestroy`. */
  readonly onClientDestroy: () => void;
  /** Publishes the studio's map. A map surface calls this from its own `onClientReady`. */
  readonly onClientReady: (client: MapClient) => void;
  /** Publishes the live collaboration session, so lock-aware verbs can consult it. */
  readonly registerCollab: (seam: CollabSeam) => void;
  /** Publishes the tab surface, so a verb dispatched from outside it can open a tab. */
  readonly registerTabs: (surface: TabSurface) => void;
  /** Publishes the video wizard's recording map, distinct from the studio's own. */
  readonly registerVideoMap: (client: MapClient) => void;
  /** Clears the collaboration session; lock-aware verbs fall back to the single-editor path. */
  readonly unregisterCollab: () => void;
  /** Clears the tab surface; a tabs verb then answers a structured failure. */
  readonly unregisterTabs: () => void;
  /** Clears the video wizard's map; a video verb then answers a structured failure. */
  readonly unregisterVideoMap: () => void;
}

/**
 * StudioHostContext carries the registry down from `MountayaStudioHost`.
 *
 * Null rather than an inert default, so {@link useStudioHostRegistry} can tell "no host" from
 * "a host with nothing registered yet"; the hook says why that distinction is worth a throw.
 */
export const StudioHostContext = createContext<StudioHostRegistry | null>(null);

/** StudioHostRegistryProviderProps are the registry a test or an arrangement hands its tree. */
export interface StudioHostRegistryProviderProps {
  /** The surfaces that register into the registry. */
  readonly children: ReactNode;
  /** The registry the surfaces beneath read and register into, in place of a host's. */
  readonly registry: StudioHostRegistry;
}

/**
 * StudioHostRegistryProvider publishes a registry to everything beneath it.
 *
 * {@link MountayaStudioHost} mounts one itself, so a consumer taking the assembled studio never
 * writes this. It is here for the consumer who does NOT (one wiring their own map lifecycle,
 * their own video surface or their own collaboration session) and who still wants the
 * published surfaces that read this seam to work. It is the symmetric companion of
 * `StudioProvider`: that one publishes the bus, the store and the grants; this one publishes
 * what a child registers back INTO.
 *
 * Mounting one inside a host REPLACES the host's, which is a context behaving like a context,
 * and is what makes it usable in a test that drives one surface without assembling a studio
 * around it.
 */
export const StudioHostRegistryProvider = ({
  children,
  registry,
}: StudioHostRegistryProviderProps) => (
  <StudioHostContext value={registry}>{children}</StudioHostContext>
);

/**
 * useStudioHostRegistry reads the map-lifecycle registry the studio host owns.
 *
 * It THROWS outside a host, which is the one place in this package that does rather than
 * answering an inert default. The reason is the failure it would otherwise produce: every other
 * seam here degrades into something a reader can see (a dispatch answers a structured refusal,
 * a capability reads false, a copy override falls back to English). A register call that goes
 * nowhere produces nothing at all. The map mounts, publishes itself into the void, and every
 * map verb from then on acts on a null client and returns a no-op, which reads as a studio that
 * has quietly stopped responding rather than as a wiring mistake.
 *
 * A component only calls this when it is deliberately wiring itself INTO a host, so the throw
 * lands on the developer who asked for one, at mount, with the name of the thing to add.
 *
 * @throws {MountayaElementsError} When neither a {@link MountayaStudioHost} nor a
 * {@link StudioHostRegistryProvider} stands above the caller.
 */
export const useStudioHostRegistry = (): StudioHostRegistry => {
  const registry = use(StudioHostContext);
  if (!registry) {
    throw missingSeam("useStudioHostRegistry", { component: "MountayaStudioHost" });
  }

  return registry;
};
