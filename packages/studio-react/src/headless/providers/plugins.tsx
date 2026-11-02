import type { ErrorInfo, ReactNode } from "react";
import { createContext, use } from "react";

import { MountayaElementsError } from "@mountaya/elements/errors";
import type {
  StudioPlugin,
  StudioPluginContribution,
  StudioPluginEngine,
  StudioPluginEntry,
  StudioPluginSubject,
} from "@mountaya/studio/plugins";

/**
 * The React delivery of the plugin engine.
 *
 * The contract and the machine are `@mountaya/studio/plugins`', framework-free, so a Dart or
 * Swift studio reimplements one vocabulary rather than inventing three. What is here is the
 * binding: the view type bound to `ReactNode`, and the context that carries the engine down to
 * the menus and rails that render out of it.
 */

/**
 * StudioReactPlugin is a plugin whose views are React nodes.
 *
 * One alias rather than a generic argument at every call site, which is the same treatment
 * `StudioTool` gets one package down. `StudioPlugin` (with its `never` default) is exactly the
 * tools-only plugin and stays assignable to this, because `TView` appears only in output
 * position, so a render-free plugin written against the base type installs here unchanged.
 */
export type StudioReactPlugin = StudioPlugin<ReactNode>;

/** StudioReactPluginContribution is one contribution to one slot, with React as the view type. */
export type StudioReactPluginContribution = StudioPluginContribution<ReactNode>;

/** StudioReactPluginEntry is a contribution as the registry holds it: plus its plugin and rank. */
export type StudioReactPluginEntry = StudioPluginEntry<ReactNode>;

/**
 * StudioReactPluginSubject is WHICH contribution a report is about: everything that identifies
 * one, with the verb left off. See {@link StudioPluginSubject} for why the verb is not here.
 */
export type StudioReactPluginSubject = StudioPluginSubject<ReactNode>;

/**
 * StudioPluginFailure is one way a plugin failed, with everything that failure has to say about
 * itself and nothing it does not.
 *
 * A DISCRIMINATED UNION on `kind`, and one object rather than a list of positional arguments:
 * the shape `StudioPluginRunEvent` already uses one package down, for the same reason. The
 * kinds carry genuinely different things, and the alternative spellings both leak: a union in
 * an argument position makes a host write `"qualifiedId" in subject`, and a flat object with
 * optional members makes them check for a value that is always there for the kind they are
 * handling.
 *
 * - `install`: the registry REFUSED a declaration. There is no resolved contribution to name,
 *   because producing one is exactly what the refusal prevented, so the declaration comes instead.
 *   `isStudioPluginError(failure.error)` narrows it and gives you every `defect`.
 * - `run`: a contribution's verb threw or rejected. The registry caught it; the outcome was
 *   reported to any observer as `threw`.
 * - `view`: a contribution's `view` threw during render, and its boundary drew nothing in its
 *   place. `info` is React's own, and its component stack says where INSIDE the plugin's view it
 *   broke, the one question `contribution` cannot answer.
 *
 * `error` is always the value the plugin actually threw. Nothing here wraps it, so whatever a host
 * narrows on still works.
 */
export type StudioPluginFailure =
  | { readonly error: unknown; readonly kind: "install"; readonly plugin: StudioReactPlugin }
  | {
      /** The contribution whose verb failed. */
      readonly contribution: StudioReactPluginSubject;
      /** What the verb threw or rejected with. */
      readonly error: unknown;
      readonly kind: "run";
    }
  | {
      /** The contribution whose view failed. */
      readonly contribution: StudioReactPluginSubject;
      /** What the view threw. */
      readonly error: unknown;
      /** React's own report, whose component stack says where inside the view it broke. */
      readonly info: ErrorInfo;
      readonly kind: "view";
    };

/**
 * StudioPluginErrorReporter is how a host hears that a plugin failed.
 *
 * One parameter, so the simplest useful handler is `({ error }) => log(error)` and the complete
 * one is a `switch` on `kind` that the compiler checks for exhaustiveness. See
 * {@link StudioPluginFailure} for what each kind carries.
 */
export type StudioPluginErrorReporter = (failure: StudioPluginFailure) => void;

/**
 * StudioPluginsBinding is what the context carries: the plugin engine, and where a failure goes.
 *
 * One object rather than two contexts, because the two are always supplied together and always
 * read together: a renderer that resolves a slot is the same renderer that reports a throw out
 * of it.
 *
 * Both members are REQUIRED and both are stable for the life of the mount, which is what lets
 * every renderer beneath take `onError` out of its dependency arrays. "The host supplied none" is
 * a no-op inside the dispatcher rather than an absent member: the difference between the two is
 * a context value whose identity changes on every host render and one that never changes at all.
 */
export interface StudioPluginsBinding {
  /** Where a failed plugin is reported. A host that supplied none gets a dispatcher that does nothing. */
  readonly onError: StudioPluginErrorReporter;
  /** The registry the host installs plugins into. */
  readonly engine: StudioPluginEngine<ReactNode>;
}

const StudioPluginsContext = createContext<StudioPluginsBinding | null>(null);

/** The props of {@link StudioPluginsProvider}. */
export interface StudioPluginsProviderProps {
  /** The surfaces that read the registry. */
  readonly children: ReactNode;
  /** The registry the host installs plugins into, and how it reports a refused one. */
  readonly plugins: StudioPluginsBinding;
}

/**
 * StudioPluginsProvider supplies the registry to everything beneath it.
 *
 * `MountayaStudioHost` mounts this UNCONDITIONALLY, which is the deliberate difference from the
 * seam providers beside it. Those mount only when given a value so a nested host inherits an
 * enclosing ANSWER (a notifier, a router), and that is right for an answer and wrong for a
 * REGISTER TARGET: inheriting one would make `plugins={{ install: [] }}` indistinguishable from
 * omitting it, and would let an install under a nested host escape into the enclosing one. It is
 * the same argument `StudioHostContext` already makes for the bus.
 */
export const StudioPluginsProvider = ({ children, plugins }: StudioPluginsProviderProps) => (
  <StudioPluginsContext value={plugins}>{children}</StudioPluginsContext>
);

/**
 * useStudioPluginsBinding reads the binding, or null outside a host.
 *
 * Internal, because the two questions a consumer actually has are "give me the registry" and
 * "what is in this slot", and both have a published hook with the right refusal for the
 * question. This is the shared read underneath them.
 */
export const useStudioPluginsBinding = (): StudioPluginsBinding | null => use(StudioPluginsContext);

/**
 * useStudioPlugins reads the host's plugin engine, for installing and uninstalling at runtime.
 *
 * It THROWS outside a host, which is the rule the other host-shaped hooks here follow and the
 * opposite of {@link usePluginSlot}'s, and names both remedies: `MountayaStudioHost`, which mounts
 * the registry, and a {@link StudioPluginsProvider} handed one. A register call that goes nowhere
 * has NO SYMPTOM: it succeeds, nothing is installed, and the menu item the consumer was adding is
 * simply missing, which reads as the studio being broken rather than as a provider being absent. A
 * menu, by contrast, still has to render inside a story or a test, so the read is inert and this
 * one is not.
 *
 * @returns The engine the host installs plugins into.
 * @throws {MountayaElementsError} When no host or {@link StudioPluginsProvider} is mounted above
 * the caller.
 */
export const useStudioPlugins = (): StudioPluginEngine<ReactNode> => {
  const binding = use(StudioPluginsContext);

  if (binding === null) {
    throw new MountayaElementsError(
      "useStudioPlugins was called outside a studio. Mount <MountayaStudioHost> above it, or " +
        "<StudioPluginsProvider> carrying `plugins`.",
    );
  }

  return binding.engine;
};
