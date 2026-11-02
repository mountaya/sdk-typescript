import { type ReactNode, useCallback, useLayoutEffect, useMemo, useRef } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import type {
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs,
  ToolBus,
} from "@mountaya/studio";
import { StudioPluginEngine, type StudioPluginRefusalReporter } from "@mountaya/studio/plugins";

import type {
  StudioPluginErrorReporter,
  StudioPluginsBinding,
  StudioReactPlugin,
} from "../../headless/providers/plugins.js";

/**
 * The list a host that named no plugins reconciles against.
 *
 * One shared identity rather than `plugins ?? []` at the call site: the reconciliation runs in an
 * effect keyed on the array, and a fresh literal per render would re-run it, and re-notify every
 * menu beneath, on every render of the host, for a studio with no plugins at all.
 */
const EMPTY_PLUGINS: readonly StudioReactPlugin[] = [];

/** StudioPluginBindingOptions are what a host states about its plugins, and the bus they join. */
interface StudioPluginBindingOptions {
  /** The host's bus: the sink a plugin's tools are registered on, for as long as it stands. */
  readonly bus: ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>;
  /** Where the host hears a failed plugin. Read when a failure is reported. */
  readonly onError: StudioPluginErrorReporter | undefined;
  /** A plugin engine of the host's own, in place of the one this hook builds. */
  readonly pluginEngine: StudioPluginEngine<ReactNode> | undefined;
  /** The plugins the host declares, reconciled into the engine at every commit that moves them. */
  readonly plugins: readonly StudioReactPlugin[] | undefined;
}

/**
 * useStudioPluginBinding answers the binding `MountayaStudioHost` hands its plugin provider: the
 * engine every slot reads, seeded with the declared plugins and kept reconciled with them, and
 * the one function every plugin failure goes to.
 *
 * The engine is the host's own unless the host hands one over. Its tools sink is the bus, which
 * is attached for the bus's life and never at construction.
 *
 * @returns The binding, one object for as long as the engine stands.
 */
export const useStudioPluginBinding = ({
  bus,
  onError,
  pluginEngine,
  plugins,
}: StudioPluginBindingOptions): StudioPluginsBinding => {
  // Where every plugin failure goes, as ONE stable function for the life of the mount.
  //
  // The host's `onError` is read through a latest-ref rather than depended on, for the reason
  // `target` is one level down: `plugins={{ install: PLUGINS, onError: (e) => log(e) }}` is the
  // natural spelling and rebuilds the callback on every host render. Depending on it would
  // change the context value every time, which propagates through every `memo` boundary beneath
  // and rebuilds every slot memo, every bound `run` closure and every boundary's reporter.
  //
  // It is also why the binding's member is REQUIRED rather than optional: "the host supplied
  // none" is the no-op inside this dispatcher, not an absent member, so the identity below never
  // changes and `onError` leaves every dependency array downstream.
  const onErrorRef = useLatestRef(onError);
  const reportPluginError = useCallback<StudioPluginErrorReporter>(
    (failure) => onErrorRef.current?.(failure),
    [onErrorRef],
  );

  // The registry's refusal reporter is framework-free and hands back the DECLARATION it would not
  // take, which is this adapter's whole job: turn it into the `install` arm of the one failure
  // shape a host handles. Stable for the same reason the dispatcher above is.
  //
  // What is handed here is handed on, and nothing of it is kept. The registry holds the whole
  // rule of what a declared list is told: it hands its reporter a declaration and nothing else,
  // tells of one refusal once for as long as the list goes on stating it, a list written inline
  // included, and surfaces a member that is no object itself, on a microtask and from no
  // construction. A memory kept beside it would answer for the same list by a second rule.
  const reportPluginRefusal = useCallback<StudioPluginRefusalReporter<ReactNode>>(
    (error, plugin) => reportPluginError({ error, kind: "install", plugin }),
    [reportPluginError],
  );

  // The plugin registry, built once per mount the way the host's own store is, and SEEDED at
  // construction, which is what puts a contribution on the first paint of a surface that was
  // already open when the studio mounted rather than after the reconciliation effect below.
  //
  // A host-supplied registry wins, exactly as a host-supplied store does; `plugins` is then
  // reconciled into theirs, so a settings screen installing from outside and a prop declaring
  // three compose rather than competing.
  //
  // No `tools` here, deliberately. Registering onto the bus is a MUTATION of something outside
  // this hook, and this line runs during render, where a discarded or aborted concurrent
  // render would leave a plugin's verbs on the bus with no cleanup to take them off. The sink is
  // attached in the layout effect below instead. `onRefused` is what keeps the seeding from
  // throwing out of render for a malformed declaration.
  const ownPluginEngine = useRef<StudioPluginEngine<ReactNode> | null>(null);
  ownPluginEngine.current ??=
    pluginEngine ??
    new StudioPluginEngine<ReactNode>({ install: plugins, onRefused: reportPluginRefusal });
  const activePluginEngine = pluginEngine ?? ownPluginEngine.current;

  // The bus is the tool sink, and it is a LIFETIME rather than a construction fact: the host
  // builds another when the set of verbs changes, and a registry holding the one it was
  // built with would keep registering onto a dead bus while `scope()` read its tool names for
  // collision checks. This is also the only way a registry the HOST constructed (the
  // marketplace case) ever receives a bus at all.
  //
  // Before the reconciliation below, so a newly-adopted plugin's tools land on the live one.
  useLayoutEffect(() => {
    activePluginEngine.attachTools(bus, reportPluginRefusal);

    return () => activePluginEngine.attachTools(null);
  }, [activePluginEngine, bus, reportPluginRefusal]);

  // Reconciliation, and it is a LAYOUT effect: a plugin installed by a prop change has to be on
  // screen in the same commit the prop landed in, or a host that swaps declarations to
  // re-localize them paints the old labels for a frame.
  //
  // The reporter is what keeps ONE malformed declaration from unmounting the studio: a throw
  // here takes the whole subtree with it, and a plugin the host got wrong is a missing item
  // rather than a broken editor.
  useLayoutEffect(() => {
    activePluginEngine.sync(plugins ?? EMPTY_PLUGINS, reportPluginRefusal);
  }, [activePluginEngine, plugins, reportPluginRefusal]);

  return useMemo<StudioPluginsBinding>(
    () => ({ engine: activePluginEngine, onError: reportPluginError }),
    [activePluginEngine, reportPluginError],
  );
};
