import type { AgentTransport } from "@mountaya/client/events";
import {
  AgentEngine,
  type AgentEngineState,
  type AgentErrorCopy,
  type ConversationFaults,
  type ConversationHost,
  createConversationFaults,
  createConversationHost,
  type ToolDispatcher,
} from "@mountaya/elements/agent";

import { notifyListeners } from "../../rules/listeners.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { buildVideoSnapshot } from "../../video/rules/videoSnapshot.js";
import {
  createVideoDirectorStore,
  type VideoDirectorState,
  type VideoDirectorStoreApi,
} from "../../video/stores/directorThreads.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { type RecoveryAddendum, studioRecoveryFor } from "../rules/studioRouter.js";
import { transcriptObserver } from "../rules/transcriptObserver.js";

/**
 * DirectorChatConfig is what the video director's conversation runs against, all of it
 * replaceable mid-life through {@link DirectorChatEngine.configure}. Every member is read when
 * it is used, so a session built after a change runs on the new values.
 */
export interface DirectorChatConfig {
  /**
   * The bus the run advertises and dispatches through: the camera-scoped one
   * `createVideoDirectorBus` builds, so the model is offered the camera verbs and nothing that
   * edits an itinerary or the map.
   */
  readonly bus: ToolDispatcher<StudioToolContext>;
  /**
   * The studio's tool context. The camera verbs dispatch through it unscoped, so they edit the
   * same camera plan a slider does and keep each handler's own entitlement gate; only the manifest
   * is narrowed, by the bus.
   */
  readonly context: StudioToolContext;
  /** The localized copy a terminal run error resolves onto, the co-pilot's own object. */
  readonly errorCopy: AgentErrorCopy;
  /**
   * Marks an organization's AI configuration stale after a start the gateway refused for want
   * of one, which turns the wizard's director slot into its setup card. Omitted, the refusal
   * still surfaces its words.
   */
  readonly invalidateAiConfig?: ((organizationId: string) => void) | undefined;
  /**
   * The organization that owns the wizard's itinerary, or null while its detail loads. It is
   * the wizard's own itinerary rather than the studio's open one, which may be another or none,
   * so a run is never scoped to the wrong organization; a submit before it loads writes the
   * still-loading line instead of opening a run.
   */
  readonly organizationId: string | null;
  /**
   * The host's own remedy for a failed camera verb, appended to the playbook's recovery the model
   * reads with it. Omitted, the model reads the playbook's recovery alone.
   */
  readonly recoveryAddendum?: RecoveryAddendum | undefined;
  /** The words the conversation writes: fault lines and the server-tool confirmation prompt. */
  readonly strings: Pick<StudioStrings, "confirm" | "copilot" | "director" | "prompt">;
  /** The event transport the run is started, sent into and read over. */
  readonly transport: AgentTransport;
}

/**
 * DirectorChatEngineOptions is the {@link DirectorChatConfig} an engine starts with, plus the
 * store it writes, which is fixed for its life.
 */
export interface DirectorChatEngineOptions extends DirectorChatConfig {
  /**
   * The store the conversation is written into, for a host that reads it with narrow selectors
   * of its own.
   *
   * @default a new `createVideoDirectorStore()`
   */
  readonly store?: VideoDirectorStoreApi | undefined;
}

/** One {@link DirectorChatEngine.subscribe} call, held by identity so each one parks once. */
interface Subscription {
  readonly listener: () => void;
}

/**
 * DirectorChatEngine runs the video wizard's AI director: one conversation, one `AgentEngine`
 * session over the camera-scoped bus, with the camera plan as the run's context.
 *
 * The snapshot is the director store's state (`VideoDirectorState`): the run id, the lifecycle
 * state, the transcript and the live tool summary the directing indicator reads. No member of
 * {@link DirectorChatConfig} keys it, so there is no previous question whose answer a
 * configuration change could show.
 *
 * Its failures are the co-pilot's, handled by the same fault rules and phrased by the same
 * copy, so a refused start, a lost credential and a budget ceiling read identically on both
 * surfaces. It differs from {@link AgentThreadsEngine} in three deliberate ways: it mirrors no
 * driving flag into `ctx.ui`, whose studio-wide lock would freeze the wizard it lives in; it
 * confirms a destructive server tool through the context's own `confirm` rather than an in-chat
 * card, since its camera verbs are all non-destructive client tools and the path is a backstop;
 * and it persists no run id, so a reload opens a fresh conversation.
 *
 * A conversation reads `running` from the moment an instruction is sent, before its run has
 * started, and returns to `awaiting_input` when the turn settles, which its session reports,
 * and at once when the instruction opens no run.
 *
 * Every listener is told of a change, and one that throws stops neither the engine nor the
 * listeners after it: its fault reaches the program as an uncaught error on a microtask, never
 * as the outcome of a command.
 *
 * The lifecycle is the listeners. The first subscriber starts it, and the last unsubscribe
 * parks it: the session is disposed, which aborts an open run's stream and asks the gateway
 * nothing, and the conversation keeps its run id and its transcript, so the next subscriber
 * reconnects the run, as {@link AgentThreadsEngine} does. A park ends no conversation: one that
 * read `running` settles on `awaiting_input`, and any other reads the state it read.
 * React's StrictMode mounts, unmounts and mounts again, which parks and resumes with the run
 * still going. A command does nothing while the engine is parked or disposed.
 *
 * The reconnect is read by a new session, which the conversation's host hands the position the
 * parked session had reached in the run's stream. The stream resumes after it, so the transcript
 * the park kept is written to by the frames it has not read and by no frame a second time.
 *
 * {@link DirectorChatEngine.dispose} is the latch, for an owner that is not a component, and
 * the one teardown that ends the run: the gateway is asked to close it, since nothing reads it
 * again. A binding whose surface goes away for good calls it, or {@link DirectorChatEngine.stop}
 * first, so the run stops spending model budget then and not at the gateway's own timeout.
 *
 * @example
 * ```ts
 * import type { AgentTransport } from "@mountaya/client/events";
 * import type { StudioToolContext } from "@mountaya/studio";
 * import { agentErrorCopy, DirectorChatEngine } from "@mountaya/studio/agent";
 * import { createVideoDirectorBus } from "@mountaya/studio/handlers";
 * import { studioStrings } from "@mountaya/studio/strings";
 *
 * declare const context: StudioToolContext;
 * declare const transport: AgentTransport;
 * declare function render(state: ReturnType<DirectorChatEngine["getSnapshot"]>): void;
 *
 * const director = new DirectorChatEngine({
 *   bus: createVideoDirectorBus(),
 *   context,
 *   errorCopy: agentErrorCopy(studioStrings.en),
 *   organizationId: "org-1",
 *   strings: studioStrings.en,
 *   transport,
 * });
 * const release = director.subscribe(() => render(director.getSnapshot()));
 *
 * director.submit("Orbit the summit, then pull back");
 * release();
 * ```
 */
export class DirectorChatEngine {
  private config: DirectorChatConfig;
  private readonly store: VideoDirectorStoreApi;

  private readonly subscriptions = new Set<Subscription>();
  /** The store subscription the listeners are notified through, while the engine runs. */
  private releaseStore: (() => void) | null = null;
  /** The conversation's host: its one session and its started guard, built on first use. */
  private host: ConversationHost | null = null;

  /**
   * Whether the last instruction is out and the session has not picked its turn up. While it
   * is, the session's `awaiting_input` is the run being readied and never the turn settling.
   */
  private awaitingTurn = false;
  /**
   * The state the conversation's session last reported, `awaiting_input` for one that has
   * reported none. It says whether an instruction is sent into a turn under way, which the
   * session answers with no report of `running`.
   */
  private sessionState: AgentEngineState = "awaiting_input";

  /** Whether nobody is watching. A parked engine opens nothing and answers no command. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the options and does nothing else: no host, no session, no run. A
   * React binding constructs during a render React is free to throw away.
   */
  constructor(options: DirectorChatEngineOptions) {
    const { store, ...config } = options;
    this.config = config;
    this.store = store ?? createVideoDirectorStore();
  }

  /** getSnapshot returns the conversation's state, by reference and stable between changes. */
  getSnapshot(): VideoDirectorState {
    return this.store.getState();
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent. The first listener starts the engine, reconnecting the
   * run a park left behind, and the last one leaving parks it; each call is its own
   * subscription.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => {};
    }

    const subscription: Subscription = { listener };
    this.subscriptions.add(subscription);

    if (this.parked) {
      this.resume();
    }

    return () => {
      if (!this.subscriptions.delete(subscription) || this.subscriptions.size > 0) {
        return;
      }

      if (!this.parked) {
        this.park();
      }
    };
  }

  /**
   * configure replaces the configuration. Nothing is asked and no session is rebuilt, since
   * every member is read when it is used, so a binding may call this on every render.
   */
  configure(config: DirectorChatConfig): void {
    this.config = config;
  }

  /**
   * dispose parks the engine and drops every listener, for good, and asks the gateway to close
   * the conversation's run: nothing reads it again, and a run left open spends model budget
   * until the gateway's own timeout. The conversation is left on `awaiting_input` with no run
   * id and its transcript intact. Idempotent, and every call after it is a no-op rather than an
   * error.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    // Latched first, so nothing the teardown reports is written as the conversation's state.
    this.disposed = true;
    this.closeRun();

    if (!this.parked) {
      this.park();
    }

    this.subscriptions.clear();

    // The run is closed and nothing can resume it, so its id goes. A conversation already at
    // rest is left as it is.
    const { runId, state } = this.store.getState();
    if (runId !== null || state !== "awaiting_input") {
      this.store.getState().stopRun();
    }
  }

  /**
   * stop ends the run: the gateway is asked to close it (a run the session gave up reading
   * included), a fresh session is swapped in so the next instruction opens a clean run, and the
   * conversation is parked on `awaiting_input`. The close is what stops the run spending model
   * budget: a session torn down without it leaves the run going until the gateway's own timeout.
   * The transcript stays, since a stop is the user's choice and nothing the run did may vanish.
   */
  stop(): void {
    if (!this.live()) {
      return;
    }

    this.ensureHost().restart();
    this.awaitingTurn = false;
    this.store.getState().stopRun();
  }

  /**
   * submit sends an instruction: the first one opens a run scoped to the wizard itinerary's
   * organization, with the camera plan as its context, and a later one is delivered into the
   * open run.
   *
   * The conversation reads `running` from the submit, so a surface offers its Stop before the
   * run has started. It returns to `awaiting_input` when the turn settles, and at once when the
   * itinerary's organization is not known yet or the gateway refuses the start.
   */
  submit(message: string): void {
    if (!this.live()) {
      return;
    }

    // Written before the host is called, so a submit it answers at once returns the
    // conversation to `awaiting_input` through its fault.
    //
    // A session that reads `running` takes the instruction into the turn under way and reports
    // nothing for it, so there is no turn to wait for: its next report is that turn settling.
    this.awaitingTurn = this.sessionState !== "running";
    this.writeSessionState("running");
    this.ensureHost().submit(message);
  }

  /** live reports whether something watches the engine, which is when it acts. */
  private live(): boolean {
    return !this.parked && !this.disposed;
  }

  /**
   * resume starts the engine for its first subscriber, and reconnects the run a park left
   * behind. A reconnect that faults drops the stale run id and leaves the conversation usable.
   * With no run to reconnect it builds nothing: the session is built by the first instruction.
   */
  private resume(): void {
    this.parked = false;
    this.releaseStore = this.store.subscribe(() => {
      // The store is written from the session's callbacks and from the commands, so a
      // listener's fault thrown from here would leave through whichever made the change.
      notifyListeners(Array.from(this.subscriptions, ({ listener }) => listener));
    });

    const { runId } = this.store.getState();
    if (runId !== null) {
      this.ensureHost().resume(runId, () => {
        this.store.getState().setRunId(null);
        this.settle();
      });
    }
  }

  /**
   * park stops the engine when its last subscriber leaves: the session is disposed with no
   * close, so the run goes on at the gateway and the conversation keeps its id for the next
   * subscriber to reconnect.
   *
   * A conversation that read `running` settles on `awaiting_input`: no session streams it any
   * more, and the session the next resume builds starts on `awaiting_input` and reports a
   * change only. A conversation at rest is left as it is, so a remount writes nothing.
   */
  private park(): void {
    this.parked = true;
    this.releaseStore?.();
    this.releaseStore = null;
    this.host?.dispose();
    this.awaitingTurn = false;

    if (this.store.getState().state === "running") {
      this.store.getState().setSessionState("awaiting_input");
    }
  }

  /**
   * closeRun asks the gateway to close the conversation's run, for {@link dispose}.
   *
   * While the engine runs, the session holds the run and knows whether a close is still owed,
   * so the host finishes it. After a park no session holds it: the close is posted through the
   * transport for the run id the park kept, unless that run had already ended. A close the
   * gateway refuses is dropped, since the run it names is gone or expires on the gateway's own
   * timeout, and nothing is left to report it to.
   */
  private closeRun(): void {
    if (!this.parked) {
      this.host?.finish();

      return;
    }

    const { runId, state } = this.store.getState();
    if (runId !== null && state !== "ended") {
      void this.config.transport.sendInput(runId, { type: "close" }).catch(() => undefined);
    }
  }

  /**
   * settle returns the conversation to `awaiting_input`: its turn settled or its run faulted.
   * It ends the wait for a turn, so the next report of its session is read as it is.
   */
  private settle(): void {
    this.awaitingTurn = false;
    this.writeSessionState("awaiting_input");
  }

  /**
   * reportSessionState writes the lifecycle state the session reports, while the engine is
   * live: a session reports `ended` as the park disposes it, and the park ends no conversation.
   * While the conversation waits on its turn, the session's `awaiting_input` is not written
   * either: it is the run being readied. The wait ends when the session reports `running`,
   * which it does from the message it takes, and its reports are the conversation's from
   * there: the turn's settle is one of them, whether or not the turn carried a frame of its own.
   */
  private reportSessionState(state: AgentEngineState): void {
    this.sessionState = state;

    if (!this.live() || (state === "awaiting_input" && this.awaitingTurn)) {
      return;
    }

    this.awaitingTurn = false;
    this.writeSessionState(state);
  }

  /** writeSessionState writes the conversation's state when it differs from the one it reads. */
  private writeSessionState(state: AgentEngineState): void {
    if (this.store.getState().state !== state) {
      this.store.getState().setSessionState(state);
    }
  }

  /** ensureHost returns the conversation's host, building it on first use. */
  private ensureHost(): ConversationHost {
    this.host ??= createConversationHost({
      appendUserMessage: (message) => this.store.getState().appendUserMessage(message),
      buildContext: () => Promise.resolve(buildVideoSnapshot(this.config.context) ?? undefined),
      buildSession: () => this.session(),
      onMissingOrganization: () => this.faults().missingOrganization(),
      onSendFault: (error, runGone) => this.faults().recover(runGone, error),
      onStartError: (organizationId, error, runId) =>
        this.faults().handleStartError(organizationId, error, runId),
      resolveOrganizationId: () => this.config.organizationId,
    });

    return this.host;
  }

  /** session builds the conversation's session over the camera-scoped bus. */
  private session(): AgentEngine {
    const store = this.store;
    // A session starts on `awaiting_input` and reports a change only.
    this.sessionState = "awaiting_input";

    return new AgentEngine({
      bus: this.config.bus,
      // A destructive server tool gets the studio's own prompt, built from its name. The camera
      // verbs never take this path; the contract of a session requires a gate regardless.
      confirmServerTool: (confirmation) =>
        this.config.context.confirm?.({
          description: this.config.strings.confirm.serverToolFallback(confirmation.name),
          input: undefined,
          name: confirmation.name,
        }) ?? Promise.resolve(false),
      ctx: this.config.context,
      // No draft warning: the camera verbs arm no edit session, so a budget ceiling has no
      // draft to lose.
      observer: transcriptObserver({
        errorCopy: () => this.config.errorCopy,
        writer: {
          appendAssistantDelta: (delta) => store.getState().appendAssistantDelta(delta),
          appendError: (message) => store.getState().appendError(message),
          appendToolActivity: (activity) => store.getState().appendToolActivity(activity),
          setActiveTool: (summary) => store.getState().setActiveTool(summary),
          setAssistantMessage: (content) => store.getState().setAssistantMessage(content),
          setRunId: (runId) => store.getState().setRunId(runId),
          setSessionState: (state) => this.reportSessionState(state),
          settleToolActivity: (toolCallId, outcome) =>
            store.getState().settleToolActivity(toolCallId, outcome),
        },
      }),
      // The director's own prompt: the co-pilot's would teach itineraries, zones and overlays to
      // a run whose whole manifest is the camera verbs.
      profile: "video-director",
      // A failed camera verb carries the playbook's recovery, and the host's addendum read at the
      // failure. No state delta: the camera verbs move no part of the studio one reports.
      recoveryFor: (tool, code) => studioRecoveryFor(tool, code, this.config.recoveryAddendum),
      transport: this.config.transport,
    });
  }

  /**
   * faults binds the shared fault handling to the conversation. No URL is mirrored, so nothing
   * follows a fault that dropped the run id.
   */
  private faults(): ConversationFaults {
    const { invalidateAiConfig, strings } = this.config;
    const store = this.store;

    return createConversationFaults({
      copy: {
        generic: strings.prompt.errorGeneric,
        missingOrganization: strings.director.errorNoOrganization,
        noAccess: strings.copilot.errorNoAccess,
        notConfigured: strings.copilot.errorNotConfigured,
        notEntitled: strings.copilot.withheld,
        rateLimited: strings.prompt.errorRateLimited,
        tooLarge: strings.prompt.errorTooLarge,
      },
      invalidateAiConfig,
      writer: {
        appendError: (message) => store.getState().appendError(message),
        setRunId: (runId) => store.getState().setRunId(runId),
        // A fault ends the wait for a turn that will not come, so the state it writes lands as
        // it is.
        setSessionState: (state) => {
          this.awaitingTurn = false;
          this.writeSessionState(state);
        },
      },
    });
  }
}
