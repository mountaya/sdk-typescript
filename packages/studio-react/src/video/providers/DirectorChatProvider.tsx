import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { StudioToolContext } from "@mountaya/studio";
import {
  createVideoDirectorStore,
  selectDirecting,
  type VideoDirectorStore,
  type VideoDirectorStoreApi,
} from "@mountaya/studio";
import {
  type DirectorChatConfig,
  DirectorChatEngine,
  type RecoveryAddendum,
} from "@mountaya/studio/agent";
import { createVideoDirectorBus } from "@mountaya/studio/handlers";

import { useAgentChatTransport } from "../../agent/hooks/useAgentChatTransport.js";
import { useAgentErrorCopy } from "../../agent/hooks/useAgentErrorCopy.js";
import { useStoreSlice } from "../../headless/hooks/useStoreSlice.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { missingSeam } from "../../internal/rules/missingSeam.js";
import { useVideoOrganizationId } from "../hooks/useVideoOrganizationId.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["confirm", "copilot", "director", "prompt"] as const;

/**
 * DirectorChatValue is the in-wizard director surface the chat reads through
 * useDirectorChat: the per-mount director store (read with narrow selectors),
 * the submit and stop controls, and the live `directing` flag (true while the
 * director's run streams a turn). The session and its lifecycle live behind
 * submit and stop; the store is the reactive source of truth the chat renders.
 */
interface DirectorChatValue {
  directing: boolean;
  stop: () => void;
  store: VideoDirectorStoreApi;
  submit: (message: string) => void;
}

const DirectorChatContext = createContext<DirectorChatValue | null>(null);

/**
 * useDirectorChat reads the in-wizard director surface. It throws when called
 * outside a DirectorChatProvider so a chat sub-component can never silently
 * render against a missing session.
 */
export const useDirectorChat = (): DirectorChatValue => {
  const value = use(DirectorChatContext);
  if (!value) {
    throw missingSeam("useDirectorChat", { component: "DirectorChatProvider" });
  }

  return value;
};

/**
 * useDirectorChatSurface reads the in-wizard director surface, or null where no director runs:
 * outside a DirectorChatProvider, under one that is not enabled, and for the commit in which an
 * enabled one starts its session.
 *
 * It is the wizard's own reader, which draws with a director or without one. A sub-component
 * that exists only beside a director reads {@link useDirectorChat}.
 */
export const useDirectorChatSurface = (): DirectorChatValue | null => use(DirectorChatContext);

/**
 * useDirectorStore selects from the per-mount director store with a narrow
 * selector (pass useShallowSelector for multi-field reads), so a streaming token
 * re-renders only the components that select the changing field.
 */
export const useDirectorStore = <T,>(selector: (state: VideoDirectorStore) => T): T => {
  const { store } = useDirectorChat();

  return useStoreSlice(store, selector);
};

/** DirectorChatSessionProps are what a director session runs on. */
interface DirectorChatSessionProps {
  ctx: StudioToolContext;
  /**
   * invalidateAiConfig marks the organization's AI configuration stale after a fault that
   * turns on it: a run refused as not-configured, or one refused for access.
   *
   * A callback rather than a query key read here, because the key belongs to whatever cache
   * the host binds and this provider has no business naming one: the conversation faults it
   * feeds already take the invalidation as a function. Absent, the fault still surfaces its
   * message and the config is re-read on the next natural refetch.
   */
  invalidateAiConfig?: ((organizationId: string) => void) | undefined;
  /**
   * recoveryAddendum is the host's own remedy for a failed camera verb, appended to the
   * playbook's recovery the model reads with it. Absent, the model reads the playbook's alone.
   */
  recoveryAddendum?: RecoveryAddendum | undefined;
}

/**
 * DirectorChatProviderProps are a session's inputs, the tree that reads the session, and whether
 * one runs at all.
 */
interface DirectorChatProviderProps extends DirectorChatSessionProps {
  children: ReactNode;
  /**
   * Whether a director session runs. While false no engine is built and the surface reads
   * null, and the children stay mounted as they are across a change of it.
   *
   * @default true
   */
  enabled?: boolean | undefined;
}

/**
 * DirectorChatSessionSinkProps add where a running session hands the surface it makes: null
 * once the session is gone.
 */
interface DirectorChatSessionSinkProps extends DirectorChatSessionProps {
  publish: (surface: DirectorChatValue | null) => void;
}

/**
 * hold is the subscription the provider keeps the engine running with. The one value it
 * renders, `directing`, is read through its own narrow selector.
 */
const hold = (): void => {};

/**
 * directorPair makes a director store and the engine over it, together: a render React throws
 * away then leaves a discarded pair behind, and never a second engine over the kept store.
 */
const directorPair = (config: DirectorChatConfig) => {
  const store = createVideoDirectorStore();

  return { engine: new DirectorChatEngine({ ...config, store }), store };
};

/**
 * DirectorChatSession binds the video wizard's AI director to React. The machine is
 * {@link DirectorChatEngine} in `@mountaya/studio/agent`: one conversation over the
 * camera-scoped bus, the co-pilot's fault and error rules, and the reasons it mirrors no
 * driving flag and confirms through the context's own gate. This binding does only what React
 * must: hold the engine for the component's life, hand it its inputs on every render, keep
 * it running while the wizard is mounted, and end its run once the wizard is gone for good.
 *
 * An unmount parks the engine, which keeps the run for a subscriber to come. React tears an
 * effect down and sets it up again in one task (StrictMode's remount), so the binding waits a
 * microtask: an engine nobody has subscribed to by then belongs to a wizard that is gone, and
 * it is disposed, which asks the gateway to close the run. A surface React hides and shows
 * again later finds its engine ended, and takes a fresh one over a fresh conversation.
 *
 * The run is scoped to the organization that owns the WIZARD's itinerary, read off its cached
 * detail by `useVideoOrganizationId`, and never the studio's open itinerary, which may be
 * another or none. The wizard reads `directing` to disable its own controls while the director
 * drives, leaving the chat and its Stop live.
 *
 * The session mounts while the provider is `enabled`, which the wizard holds to a viewer granted
 * `video-organization-modes` over an itinerary an organization owns, so any other viewer never
 * builds this engine. Whether the organization has an AI provider configured gates the chat,
 * in the wizard's director slot, not the session.
 *
 * It renders nothing. The surface it makes is handed to `publish`, in a layout effect so that
 * the provider above states it before the commit paints, and withdrawn as the session leaves.
 */
const DirectorChatSession = ({
  ctx,
  invalidateAiConfig,
  publish,
  recoveryAddendum,
}: DirectorChatSessionSinkProps) => {
  const strings = useStudioScopedStrings(SECTIONS);
  // The camera-scoped bus: building the session over it limits the manifest the model is
  // offered to the camera verbs, while dispatch still flows through the shared context.
  const [bus] = useState(createVideoDirectorBus);
  // The engine scopes a run to an organization or to none: a personal itinerary and one still
  // loading are both no organization to run for, and the wizard's slot tells them apart.
  const organizationId = useVideoOrganizationId() ?? null;
  const transport = useAgentChatTransport();
  const errorCopy = useAgentErrorCopy();

  const config: DirectorChatConfig = {
    bus,
    context: ctx,
    errorCopy,
    invalidateAiConfig,
    organizationId,
    recoveryAddendum,
    strings,
    transport,
  };

  const [{ engine, store }, setHeld] = useState(() => directorPair(config));
  const latestConfig = useRef(config);

  useEffect(() => {
    latestConfig.current = config;
    engine.configure(config);
  });

  // How many times the subscription below was set up, and the engine this binding ended. A
  // teardown reads the first a microtask later to learn whether a setup followed it.
  const setups = useRef(0);
  const ended = useRef<DirectorChatEngine | null>(null);

  useEffect(() => {
    if (ended.current === engine) {
      // The engine was ended by a teardown no setup followed in time, and the surface is back:
      // React hid it and shows it again. An ended engine runs nothing, so a fresh pair takes
      // over, and this effect runs again for it.
      setHeld(directorPair(latestConfig.current));

      return;
    }

    setups.current += 1;
    const setup = setups.current;
    const release = engine.subscribe(hold);

    return () => {
      release();
      queueMicrotask(() => {
        if (setups.current === setup) {
          // No setup followed the teardown, so the wizard is gone for good: the run is closed
          // now, where a parked engine would leave it spending until the gateway's timeout.
          ended.current = engine;
          engine.dispose();
        }
      });
    };
  }, [engine]);

  const stop = useCallback(() => engine.stop(), [engine]);
  const submit = useCallback((message: string) => engine.submit(message), [engine]);
  const directing = useStoreSlice(store, selectDirecting);

  const value = useMemo<DirectorChatValue>(
    () => ({ directing, stop, store, submit }),
    [directing, stop, store, submit],
  );

  useLayoutEffect(() => {
    publish(value);
  }, [publish, value]);
  useLayoutEffect(() => () => publish(null), [publish]);

  return null;
};

/**
 * DirectorChatProvider states the director surface to the tree beneath it, and runs the session
 * that makes it while `enabled` holds.
 *
 * The session is a sibling of the children, never an ancestor of theirs: it comes and goes with
 * `enabled`, and the children keep their place in the tree, so a wizard whose viewer gains or
 * loses the director keeps its shell, its preview map and every state it holds. The surface
 * reads null while no session runs, and for the one commit in which a session starts, so a
 * child that draws with or without a director reads {@link useDirectorChatSurface}.
 */
export const DirectorChatProvider = ({
  children,
  ctx,
  enabled = true,
  invalidateAiConfig,
  recoveryAddendum,
}: DirectorChatProviderProps) => {
  const [surface, setSurface] = useState<DirectorChatValue | null>(null);
  // A session that left may leave its surface in the state for a commit: a provider that is
  // not enabled states none whatever it holds.
  const stated = useMemo(() => (enabled ? surface : null), [enabled, surface]);

  return (
    <DirectorChatContext value={stated}>
      {enabled ? (
        <DirectorChatSession
          ctx={ctx}
          invalidateAiConfig={invalidateAiConfig}
          publish={setSurface}
          recoveryAddendum={recoveryAddendum}
        />
      ) : null}
      {children}
    </DirectorChatContext>
  );
};
