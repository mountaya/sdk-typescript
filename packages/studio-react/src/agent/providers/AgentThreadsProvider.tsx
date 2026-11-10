import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";

import type { Mountaya } from "@mountaya/client";
import { useMountayaOrNull } from "@mountaya/client-react";
import type { StudioToolContext } from "@mountaya/studio";
import {
  type AgentThreadsConfig,
  AgentThreadsEngine,
  type AgentThreadsStore,
  type AgentThreadsStoreApi,
  type AgentThreadsUrlSeam,
  createAgentThreadsStore,
  type RecoveryAddendum,
  SEARCH_TAB_ID,
} from "@mountaya/studio/agent";

import { useStoreSlice } from "../../headless/hooks/useStoreSlice.js";
import { useStudioMapSeams, useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { missingSeam } from "../../internal/rules/missingSeam.js";
import { useAgentChatTransportWhile } from "../hooks/useAgentChatTransport.js";
import { useAgentErrorCopy } from "../hooks/useAgentErrorCopy.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["confirm", "copilot", "editing", "editor", "prompt", "share"] as const;

/**
 * AgentThreadsValue is the studio's multi-chat surface, read through {@link useAgentThreads}:
 * the per-mount threads store (read with narrow selectors) and the commands a chat surface
 * invokes, each one {@link AgentThreadsEngine}'s own.
 *
 * `switchTab`, `newAiTab` and `closeAiTab` route through the tool bus, so a clicking human and
 * the agent share one mutation surface. `submit` opens or continues the active conversation's
 * run, `stopActive` aborts it (the one control left live while the agent drives), and
 * `resolveConfirmation` settles the in-chat approval card with the user's decision.
 * `answerQuestion` settles a question card and sends its label, `previewCandidate` paints one
 * staged route on the map, and `chooseSuggestion` applies a suggested route and sends the pick.
 */
export interface AgentThreadsValue {
  /** Settles a question card with the answer picked, and sends its label as the next turn. */
  readonly answerQuestion: (entryId: string, label: string) => void;
  /** Applies one suggested route of a suggestions card, and sends the pick as the next turn. */
  readonly chooseSuggestion: (entryId: string, seed: number, label: string) => void;
  /** Paints one staged route on the map, by its seed. */
  readonly previewCandidate: (seed: number) => void;
  /** Closes a conversation's tab, through the tool bus. */
  readonly closeAiTab: (tabId: string) => void;
  /** Opens a new conversation in a tab of its own, through the tool bus. */
  readonly newAiTab: () => void;
  /** Settles the in-chat approval card with the reader's decision. */
  readonly resolveConfirmation: (approved: boolean) => void;
  /** Aborts the active conversation's run. The one control left live while the agent drives. */
  readonly stopActive: () => void;
  /** The per-mount threads store, read with narrow selectors. */
  readonly store: AgentThreadsStoreApi;
  /** Opens the active conversation's run with a message, or continues it. */
  readonly submit: (message: string) => void;
  /** Makes a tab the active one, through the tool bus. */
  readonly switchTab: (tabId: string) => void;
}

const AgentThreadsContext = createContext<AgentThreadsValue | null>(null);

/**
 * useAgentThreads reads the studio's multi-chat surface.
 *
 * @returns The value the nearest {@link AgentThreadsProvider} hands down.
 * @throws {MountayaElementsError} Outside an `<AgentThreadsProvider>`, so a consumer can never
 *   silently drive a missing session set.
 */
export const useAgentThreads = (): AgentThreadsValue => {
  const value = use(AgentThreadsContext);
  if (!value) {
    throw missingSeam("useAgentThreads", { component: "AgentThreadsProvider" });
  }

  return value;
};

/**
 * useAgentThreadsStore selects from the per-mount threads store with a narrow
 * selector (pass useShallowSelector for multi-field reads), so a streaming token
 * re-renders only the components that select the changing thread.
 *
 * @param selector Picks the slice the component renders from the threads store.
 * @returns The slice, read again whenever the store changes.
 * @throws {MountayaElementsError} Outside an `<AgentThreadsProvider>`.
 */
export const useAgentThreadsStore = <T,>(selector: (state: AgentThreadsStore) => T): T => {
  const { store } = useAgentThreads();

  return useStoreSlice(store, selector);
};

/** AgentThreadsProviderProps are what a host hands the provider of the co-pilot's threads. */
export interface AgentThreadsProviderProps {
  /** The tree that reads the threads: every surface that shows or drives a conversation. */
  readonly children: ReactNode;
  /**
   * Whether the co-pilot runs here. A provider that is not enabled builds no engine, opens no
   * transport and registers no tab strip: its readers see a conversation set that stays empty on
   * the Search tab, and its commands do nothing, so the co-pilot's panel never opens. The tree
   * beneath keeps its place across a change of it.
   *
   * @default true
   */
  readonly enabled?: boolean | undefined;
  /**
   * invalidateAiConfig marks the organization's AI configuration stale after a fault that
   * turns on it: a run refused as not-configured, or one refused for access.
   *
   * A callback rather than a query key read here, because the key belongs to whatever cache
   * the host binds and this provider has no business naming one: the conversation faults it
   * feeds already take the invalidation as a function. Absent, the fault still surfaces its
   * message and the config is re-read on the next natural refetch, which is the correct defined
   * absence for a host with no cache of its own.
   */
  readonly invalidateAiConfig?: ((organizationId: string) => void) | undefined;
  /**
   * invalidateMemberships marks the reader's memberships stale after a run is refused or ended
   * for want of access: its start or its stream answered 402, 403 or 404, a message that found
   * its run gone, or a run ended because its member may not run it there any more (no write role
   * in its organization, or an agreement that does not include Map Studio).
   *
   * A callback for the reason {@link AgentThreadsProviderProps.invalidateAiConfig} is one: the
   * memberships are whatever the host's cache holds. The co-pilot's availability is read off
   * them, so the notice that follows the refresh says why the co-pilot is withheld. Absent, the
   * refusal still surfaces its message and the memberships are re-read on their next refetch.
   */
  readonly invalidateMemberships?: (() => void) | undefined;
  /**
   * onSignInRefused asks the host whether the reader is still signed in after the API refused the
   * browser's own session under a run: its start, its stream or a message into it answered 401,
   * as it is once the reader signs out or their session is revoked. Called once per refusal.
   *
   * A callback for the reason {@link AgentThreadsProviderProps.invalidateAiConfig} is one: how a
   * person signs in is the host's. It is handed to the engine only where the client above rides
   * the browser's own session: under a publishable key a 401 refuses the key or the session token
   * beside it, which is no sign-in a host can ask about. Absent, the refusal still surfaces its
   * message.
   */
  readonly onSignInRefused?: (() => void) | undefined;
  /**
   * The host's own remedy for a failed call, appended to the playbook's recovery the model reads
   * with it; see {@link RecoveryAddendum}. Omitted, the model reads the playbook's recovery
   * alone.
   */
  readonly recoveryAddendum?: RecoveryAddendum | undefined;
  /**
   * Whether a run names the server tools its model sees, from the tools the conversation's
   * surfaces route to. Leave it off under a publishable key, whose runs call no server tool and
   * are refused a list naming any; turn it on under the browser's own session to narrow the
   * server tools a run offers its model.
   *
   * @default false
   */
  readonly routesServerTools?: boolean | undefined;
  /** How the co-pilot's open conversations survive a reload; see {@link AgentThreadsUrlSeam}. */
  readonly threadsUrl?: AgentThreadsUrlSeam | undefined;
}

/** EngineHold is the engine the provider holds, with the store it writes. */
interface EngineHold {
  readonly engine: AgentThreadsEngine;
  readonly store: AgentThreadsStoreApi;
}

/**
 * hold is the subscription the provider keeps the engine running with. Nothing reads through
 * it: every reader selects its own slice of the store, so a streamed token re-renders only the
 * components that select the changing thread and never this provider.
 */
const hold = (): void => {};

/** ignore is every command of a provider that is not enabled. */
const ignore = (): void => {};

/**
 * ridesBrowserSession reports whether a client's credential is the browser's own session: it
 * asks for the page's cookies and carries no share token, so no key and no token of its own.
 *
 * Read off the map's projection of the credential, the public answer that names what the
 * credential carries.
 */
const ridesBrowserSession = (client: Mountaya): boolean => {
  const { cookie, shareToken } = client.transport.mapCredential;

  return cookie === true && shareToken === undefined;
};

/**
 * inertThreads is the value a provider that is not enabled hands down: a store no engine
 * writes, on the Search tab, and commands that do nothing.
 */
const inertThreads = (): AgentThreadsValue => {
  const store = createAgentThreadsStore();
  store.getState().setActiveTab(SEARCH_TAB_ID);

  return {
    answerQuestion: ignore,
    chooseSuggestion: ignore,
    closeAiTab: ignore,
    newAiTab: ignore,
    previewCandidate: ignore,
    resolveConfirmation: ignore,
    stopActive: ignore,
    store,
    submit: ignore,
    switchTab: ignore,
  };
};

/** threadsOf is the value a running engine hands down: its store and its commands. */
const threadsOf = ({ engine, store }: EngineHold): AgentThreadsValue => ({
  answerQuestion: (entryId, label) => engine.answerQuestion(entryId, label),
  chooseSuggestion: (entryId, seed, label) => engine.chooseSuggestion(entryId, seed, label),
  closeAiTab: (tabId) => engine.closeAiTab(tabId),
  newAiTab: () => engine.newAiTab(),
  previewCandidate: (seed) => engine.previewCandidate(seed),
  resolveConfirmation: (approved) => engine.resolveConfirmation(approved),
  stopActive: () => engine.stopActive(),
  store,
  submit: (message) => engine.submit(message),
  switchTab: (tabId) => engine.switchTab(tabId),
});

/**
 * useAgentThreadsValue holds the engine while `enabled` holds and answers the value the provider
 * hands down: the engine's while it runs, the inert one (see `inertThreads`) otherwise. Its reads
 * are the same whether or not it is enabled, so the provider that calls it keeps its place in the
 * tree across a change of `enabled`.
 *
 * The engine is built the first time `enabled` holds and kept for the mount: a provider turned
 * off parks it, and one turned on again resumes it with the conversations it held. A viewer
 * entitled after it was built is the engine's to follow: it restores the conversations the URL
 * names for them.
 */
const useAgentThreadsValue = (
  enabled: boolean,
  invalidateAiConfig: AgentThreadsProviderProps["invalidateAiConfig"],
  invalidateMemberships: AgentThreadsProviderProps["invalidateMemberships"],
  onSignInRefused: AgentThreadsProviderProps["onSignInRefused"],
  recoveryAddendum: AgentThreadsProviderProps["recoveryAddendum"],
  routesServerTools: AgentThreadsProviderProps["routesServerTools"],
  threadsUrl: AgentThreadsProviderProps["threadsUrl"],
): AgentThreadsValue => {
  const strings = useStudioScopedStrings(SECTIONS);
  const context = useStudioToolContext<StudioToolContext>();
  const { bus, registerTabs, unregisterTabs } = useStudioHostRegistry();
  const seams = useStudioMapSeams();
  const client = useMountayaOrNull();
  const transport = useAgentChatTransportWhile(enabled);
  const errorCopy = useAgentErrorCopy();

  const config: AgentThreadsConfig | null =
    transport === null
      ? null
      : {
          bus,
          context,
          errorCopy,
          invalidateAiConfig,
          invalidateMemberships,
          // The sign-in is the host's to ask about only where the runs ride the browser's own
          // session. The credential is read only for a host that states the seam, and the
          // transport above means a client holds one.
          onSignInRefused:
            onSignInRefused !== undefined && client !== null && ridesBrowserSession(client)
              ? onSignInRefused
              : undefined,
          recoveryAddendum,
          routesServerTools,
          strings,
          threadsUrl,
          transport,
        };

  // The store and the engine are made in ONE call, so a render React throws away
  // leaves a discarded pair behind rather than a second engine seeding the kept store.
  const build = (running: AgentThreadsConfig): EngineHold => {
    const created = createAgentThreadsStore();

    return {
      engine: new AgentThreadsEngine({
        ...running,
        ids: context.ids ?? seams.ids,
        store: created,
        tabs: { register: registerTabs, unregister: unregisterTabs },
      }),
      store: created,
    };
  };
  const [held, setHeld] = useState(() => (config === null ? null : build(config)));

  if (config !== null && held === null) {
    setHeld(build(config));
  }

  const running = config === null ? null : held;
  const engine = running?.engine ?? null;

  useEffect(() => {
    if (engine !== null && config !== null) {
      engine.configure(config);
    }
  });

  useEffect(() => (engine === null ? undefined : engine.subscribe(hold)), [engine]);

  const [inert] = useState(inertThreads);

  return useMemo(() => (running === null ? inert : threadsOf(running)), [inert, running]);
};

/**
 * AgentThreadsProvider binds the studio's concurrent chats to React. The machine is
 * {@link AgentThreadsEngine} in `@mountaya/studio/agent`, which holds the sessions, the
 * confirmations, the routing, the tab strip and the URL mirror; its docblock says what each
 * does. This binding does only what React must: hold the engine, hand it the host's answers on
 * every render, and keep it running while the provider is mounted and enabled. A provider whose
 * `enabled` is false binds no engine (see {@link AgentThreadsProviderProps.enabled}), and the
 * tree beneath it keeps its place as `enabled` changes.
 *
 * It reads its seams from the studio rather than from props: the tool context and the whole
 * bus (a run reads the manifest the bus advertises and dispatches with the model as its
 * origin, which no per-call dispatch seam expresses), the tab strip registration off the host
 * registry, the ids seam (the tool context's when it names one, the host's otherwise), the
 * transport the nearest client builds and the localized words. A provider mounted inside the
 * studio has the same access to them a leaf does, and props for these would be several things
 * a consumer could wire wrongly with nothing to say so.
 *
 * `configure` runs after every render with no dependency list, because the engine reads every
 * member when it uses it and a render that changed nothing costs an assignment. The lifecycle
 * is one subscription held while the engine runs: mounting or enabling resumes it, unmounting or
 * disabling parks it, and StrictMode's remount parks and resumes it again with one live session
 * per thread.
 */
export const AgentThreadsProvider = ({
  children,
  enabled = true,
  invalidateAiConfig,
  invalidateMemberships,
  onSignInRefused,
  recoveryAddendum,
  routesServerTools,
  threadsUrl,
}: AgentThreadsProviderProps) => {
  const value = useAgentThreadsValue(
    enabled,
    invalidateAiConfig,
    invalidateMemberships,
    onSignInRefused,
    recoveryAddendum,
    routesServerTools,
    threadsUrl,
  );

  return <AgentThreadsContext value={value}>{children}</AgentThreadsContext>;
};
