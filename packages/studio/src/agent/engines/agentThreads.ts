import type { AgentErrorCode } from "@mountaya/client";
import type { AgentTransport } from "@mountaya/client/events";
import {
  AgentEngine,
  type AgentEngineState,
  type AgentErrorCopy,
  type AgentObserver,
  type ConversationFaults,
  type ConversationHost,
  createConversationFaults,
  createConversationHost,
} from "@mountaya/elements/agent";
import { boundsOf } from "@mountaya/elements/geo";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { ToolBus } from "../../bus/rules/bus.js";
import { isConfirmationWithheld } from "../../bus/rules/confirmation.js";
import { failureFromThrown } from "../../bus/rules/errors.js";
import type { TabSurface, ToolResult } from "../../bus/rules/types.js";
import { questionToolContracts } from "../../chrome/contracts/question.js";
import { buildStudioSnapshot } from "../../chrome/handlers/snapshot.js";
import { captureStudioState } from "../../chrome/handlers/stateDelta.js";
import { MAX_OPEN_COPILOT_TABS } from "../../chrome/handlers/tabs.js";
import { agentHandoffTarget, selectSuggestionSession } from "../../chrome/rules/agentSelectors.js";
import type { UiStoreApi } from "../../chrome/stores/uiStore.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import type { StudioIds } from "../../seams/rules/ids.js";
import { defaultSegmentName } from "../../segments/rules/naming.js";
import { confirmSentence } from "../../strings/rules/confirmCopy.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { layerToolContext, type StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioViewer } from "../../viewer/rules/viewer.js";
import { agentEditLockTarget, agentTakesEntityBack } from "../rules/agentEditLock.js";
import { copilotOrganizationId } from "../rules/copilotOrganization.js";
import { routerStateFrom } from "../rules/router.js";
import { studioStateDelta } from "../rules/stateDelta.js";
import {
  type RecoveryAddendum,
  selectSurfaces,
  studioRecoveryFor,
  surfaceTools,
} from "../rules/studioRouter.js";
import type { AgentThreadMirror, AgentThreadsUrlSeam } from "../rules/threadsUrl.js";
import { transcriptObserver } from "../rules/transcriptObserver.js";
import {
  type AgentThreadsState,
  type AgentThreadsStoreApi,
  createAgentThreadsStore,
  SEARCH_TAB_ID,
  selectAgentDriving,
  WITHHELD_TAB_ID,
} from "../stores/agentThreads.js";

/** The tool whose call renders as a question card rather than as an activity row. */
const QUESTION_TOOL = "studio.question.ask";

/** The tool whose settle renders the live suggest session as a suggestions card. */
const GENERATE_TOOL = "studio.itinerary.suggest.generate";

/**
 * The code of a run the gateway stopped because its member may not run it there any more: no
 * write role in its organization, or an agreement that does not include Map Studio.
 */
const ACCESS_REVOKED: AgentErrorCode = "access-revoked";

/**
 * AgentThreadsTabsSeam is where an {@link AgentThreadsEngine} publishes its tab strip, so a
 * studio verb dispatched from outside the co-pilot (`studio.tabs.create` from an editor's
 * "ask the co-pilot" entry) reaches the engine's threads through `ctx.tabs`.
 *
 * The engine registers its surface when the first subscriber resumes it and unregisters it
 * when the last one parks it, so a tab verb dispatched while nothing watches the co-pilot
 * answers the structured failure an absent `ctx.tabs` defines. A host whose tool context reads
 * `tabs` through a late-bound getter answers both members with the slot that getter reads.
 */
export interface AgentThreadsTabsSeam {
  /** Publishes the engine's tab surface. */
  readonly register: (surface: TabSurface) => void;
  /** Withdraws it, after which a tab verb answers a structured failure. */
  readonly unregister: () => void;
}

/**
 * AgentThreadsConfig is what the co-pilot's conversations run against, all of it replaceable
 * mid-life through {@link AgentThreadsEngine.configure}.
 *
 * Every member is read when it is used rather than when the engine is built: a session built
 * after a change runs on the new transport and bus, and an error or a confirmation card raised
 * after a locale change reads the new words.
 */
export interface AgentThreadsConfig {
  /**
   * The studio's bus, whole. A run reads the manifest it advertises for the context's
   * capabilities and dispatches with the model as its origin, and the engine dispatches the tab,
   * framing and suggestion verbs through it.
   */
  readonly bus: ToolBus<StudioToolContext, StudioToolInputs>;
  /**
   * The studio's tool context, which every conversation drives. A run's dispatches layer the
   * in-chat confirmation and the agent origin over it with `layerToolContext`, so its late-bound
   * getters (the map, the tabs, the collaboration session) stay live.
   */
  readonly context: StudioToolContext;
  /**
   * The localized copy a terminal run error resolves onto, the same object the video director
   * reads, so the two surfaces phrase a budget ceiling or a rate limit identically.
   */
  readonly errorCopy: AgentErrorCopy;
  /**
   * Marks an organization's AI configuration stale after a start the gateway refused for want
   * of one. Omitted, the refusal still surfaces its words and the configuration is re-read on
   * the next natural fetch, the defined answer for a host with no cache of its own.
   */
  readonly invalidateAiConfig?: ((organizationId: string) => void) | undefined;
  /**
   * Marks the viewer's memberships stale after the gateway refused or ended a run for want of
   * access: a start or its stream answered 402, 403 or 404, a follow-up found its run gone, or a
   * run ended `access-revoked` because its member may not run it there any more (no write role in
   * its organization, or an agreement that does not include Map Studio). The co-pilot's gate reads
   * the memberships, so the notice that follows the refresh says why the co-pilot is withheld.
   * Omitted, the refusal still surfaces its words and the memberships are re-read on the next
   * natural fetch.
   */
  readonly invalidateMemberships?: (() => void) | undefined;
  /**
   * Tells the host the API refused the credential a run rides on: its start, its stream (a
   * restored run's included) or a message into it answered 401. Under the browser's own session
   * that is a sign-in the API no longer accepts, after a sign-out or a revoked session, so the
   * host asks whether the person is still signed in and, when nobody is, sends them to sign in.
   * Called once per refusal, once the fault is written. A 401 says nothing of the viewer's
   * access, so the memberships are not read again for it.
   *
   * Pass it where the runs ride the browser's own session. Under a publishable key a 401 refuses
   * the key or the session token beside it, which is no sign-in a host can ask about. Omitted, a
   * refusal still surfaces its words.
   */
  readonly onSignInRefused?: (() => void) | undefined;
  /**
   * The host's own remedy for a failed call, appended to the playbook's recovery the model reads
   * with it. Omitted, the model reads the playbook's recovery alone.
   */
  readonly recoveryAddendum?: RecoveryAddendum | undefined;
  /**
   * Whether a run names the server tools its model sees, from the tools the conversation's
   * surfaces route to: a run's start and each routing update then carry the routed set.
   *
   * Off by default, and to stay off under a publishable key, the credential a studio embedded in
   * a product runs under: a run under a key calls no server tool, and the API refuses a start or
   * an update that names any. Off, a run names none and keeps every server tool its credential
   * reaches. A host on the browser's own session turns it on to narrow them.
   *
   * @default false
   */
  readonly routesServerTools?: boolean | undefined;
  /** The words the conversations write: fault lines, confirmation cards, the staging error. */
  readonly strings: Pick<
    StudioStrings,
    "confirm" | "copilot" | "editing" | "editor" | "prompt" | "share"
  >;
  /**
   * How the open conversations survive a reload. Its `readOnce` is read by the constructor
   * alone, from the options; replacing the seam later changes where `write` mirrors to.
   * Omitted, nothing is restored and nothing is mirrored.
   */
  readonly threadsUrl?: AgentThreadsUrlSeam | undefined;
  /** The event transport every run is started, sent into and read over. */
  readonly transport: AgentTransport;
}

/**
 * AgentThreadsEngineOptions is the {@link AgentThreadsConfig} an engine starts with, plus the
 * settings fixed for its life.
 */
export interface AgentThreadsEngineOptions extends AgentThreadsConfig {
  /**
   * Where a new conversation's id comes from. Pass the host's `ids` seam, or
   * `sequentialStudioIds()` where the ids must be a function of the input.
   */
  readonly ids: StudioIds;
  /**
   * The store the conversations are written into, for a host that reads it with narrow
   * selectors of its own. It is seeded by the constructor, so it starts empty.
   *
   * @default a new `createAgentThreadsStore()`
   */
  readonly store?: AgentThreadsStoreApi | undefined;
  /**
   * Where the tab strip is published while the engine runs. Omitted, a tab verb dispatched
   * from outside the co-pilot answers a structured failure, and the engine's own tab commands
   * still work.
   */
  readonly tabs?: AgentThreadsTabsSeam | undefined;
}

/**
 * holdRejection keeps the rejection of a dispatch the engine does not await.
 *
 * A tool bus's dispatch never rejects, and a host's own may. Left unhandled, the rejection would
 * end a Node process and reach a page's error tracker as a fault of the studio's. The call made
 * no answer and the engine reads none of a dispatch it does not await, so nothing follows it.
 *
 * What the dispatch answered is read as a promise whatever it is. A bus that answers none, as a
 * double written over a bare spy does, is held the same way, so no command throws over it.
 */
const holdRejection = (dispatched: Promise<unknown>): void => {
  Promise.resolve(dispatched).then(undefined, () => undefined);
};

/**
 * isOutcome reports whether a dispatch's answer states how the verb ended, as a tool bus's always
 * does: an object whose `ok` is a boolean.
 */
const isOutcome = (answered: unknown): answered is ToolResult =>
  typeof answered === "object" &&
  answered !== null &&
  "ok" in answered &&
  typeof answered.ok === "boolean";

/**
 * restorableThreads keeps the conversations of a URL the engine restores: at most
 * `MAX_OPEN_COPILOT_TABS` of them, in the order written.
 *
 * A URL is the visitor's to write, and every conversation restored with a run id is a session
 * and a reconnecting event stream, so the list is bounded here, by the limit the create gate
 * holds an open tab to, whatever the host's route let through.
 *
 * The seam types the list, and the value behind it is whatever the URL spelled, so `named` is
 * read as `unknown` and nothing here throws on it: anything but a list restores nothing. An
 * entry is dropped when it is not an object, when its id is not a non-empty string, when it is a
 * pseudo-tab's id (Search's or the withheld tab's: a thread under either could never be closed
 * and would count against the limit for good), or when an earlier entry carries the same id. A
 * run id that is not a non-empty string reads as no run.
 */
const restorableThreads = (named: unknown): readonly AgentThreadMirror[] => {
  const kept = new Map<string, AgentThreadMirror>();
  const entries: readonly unknown[] = Array.isArray(named) ? named : [];

  for (const entry of entries) {
    if (kept.size >= MAX_OPEN_COPILOT_TABS) {
      break;
    }

    if (typeof entry !== "object" || entry === null) {
      continue;
    }

    const id: unknown = "id" in entry ? entry.id : undefined;
    const runId: unknown = "runId" in entry ? entry.runId : undefined;
    if (
      typeof id !== "string" ||
      id === "" ||
      id === SEARCH_TAB_ID ||
      id === WITHHELD_TAB_ID ||
      kept.has(id)
    ) {
      continue;
    }

    kept.set(id, { id, runId: typeof runId === "string" && runId !== "" ? runId : null });
  }

  return [...kept.values()];
};

/** One {@link AgentThreadsEngine.subscribe} call, held by identity so each one parks once. */
interface Subscription {
  readonly listener: () => void;
}

/**
 * AgentThreadsEngine runs the studio co-pilot's concurrent conversations: one `AgentEngine`
 * session per thread, each driving the same studio through the same bus and tool context, so
 * switching tabs switches the conversation and never the workspace.
 *
 * The snapshot is the threads store's state (`AgentThreadsState`): the tab order, the active
 * tab, and each thread's run id, lifecycle state, transcript and pending confirmation. A
 * surface reads it with narrow selectors over the store rather than re-rendering on every
 * streamed token. No member of {@link AgentThreadsConfig} keys it, so there is no previous
 * question whose answer a configuration change could show.
 *
 * What the conversations do, in the order a run meets it:
 *
 * - **Seeding.** The constructor restores the threads the URL names, with their run ids, and
 *   the tab it names when that tab still exists; otherwise it lands on Search, with one fresh
 *   thread for a viewer entitled to the co-pilot and none for one who is not. It restores at
 *   most `MAX_OPEN_COPILOT_TABS` threads, never one under a pseudo-tab's id, and none at all for a
 *   viewer withheld the co-pilot: the URL is the visitor's to write, so the engine bounds it
 *   and a host's route need not. What the URL names is kept for a viewer withheld at
 *   construction, and restored once that viewer is entitled: when the viewer seam tells the
 *   change, at the next resume, or ahead of the next command, whichever comes first, and once,
 *   and the URL is written with the conversations that restore holds. The entitlement is read
 *   from the viewer seam wherever the engine acts on it, so a reveal or a close made after the
 *   change follows the viewer as it stands then.
 * - **Routing.** Every message picks the surfaces its turn offers, keeping the thread's
 *   previous pick as the stickiness input, and a tool settle re-picks from live state with the
 *   thread's last message, so a surface the run unlocks reaches the manifest before its next
 *   turn.
 * - **Turns.** A conversation reads `running` from the moment its message is sent, so the
 *   workspace locks before the run's context is captured and its start is made. It returns to
 *   `awaiting_input` when the turn settles, which its session reports, and at once when the
 *   message opens no run.
 * - **Confirmations.** A destructive tool, server or client, raises an in-chat card instead of a
 *   modal. The user's decision, a stop, a tab close or a park settles it, so a run never waits
 *   on a decision that can no longer arrive.
 * - **Tool calls.** An editor verb locks the entity it names for the run, a verb that takes an
 *   entity back lowers the hand-off, a question renders as a card, and a settled generate
 *   renders the live suggest session as a suggestions card, framed once while its thread is on
 *   screen. The suggest session is one workspace-wide slot, so only the generate that still
 *   owns it may render or discard it.
 * - **Faults.** A start refused for access or configuration, a submit with no organization to
 *   scope a run to, and a stream that faults each land as an error turn and re-enable input.
 *
 * Every listener is told of a change, and one that throws stops neither the engine nor the
 * listeners after it: its fault reaches the program as an uncaught error on a microtask, never
 * as the outcome of a command or of a session's callback. A URL seam or a tab seam that throws
 * is answered the same way.
 *
 * The lifecycle is the listeners, the way `SearchEngine`'s is. The first subscriber builds a
 * host per thread, reconnects every thread that has a run id, mirrors the driving flag into
 * `ctx.ui`, subscribes to the viewer seam and publishes the tab strip; the last unsubscribe
 * disposes every host, denies every parked confirmation, resets the driving flag, the edit locks
 * and the hand-off, releases the viewer seam and withdraws the tab strip. A configuration that
 * carries another UI store or another viewer moves the mirror or the subscription to it. A park
 * ends no conversation: each keeps its run id, so the next resume reconnects it, and reads the
 * state it read, except one that read `running`, which settles on `awaiting_input`. React's
 * StrictMode mounts, unmounts and mounts again, which parks and resumes with one live session per
 * thread at the end. A command does nothing while the engine is parked or disposed: a run opened
 * with nobody watching could be neither seen nor stopped. {@link AgentThreadsEngine.dispose} is
 * the latch, for an owner that is not a component.
 *
 * A reconnect is read by a new session, which its thread's host hands the position the parked
 * session had reached in the run's stream. The stream resumes after it, so the transcript the
 * park kept is written to by the frames it has not read and by no frame a second time. A thread
 * restored from the URL has no such position and an empty transcript: its run's history is read
 * from the first event and writes each entry once.
 *
 * No clock and no timer: nothing here waits on product time. Ids come from the `ids` option,
 * so a thread id is as deterministic as the host's seam.
 *
 * @example
 * ```ts
 * import type { AgentTransport } from "@mountaya/client/events";
 * import type { StudioToolContext, StudioToolInputs, ToolBus } from "@mountaya/studio";
 * import {
 *   AgentThreadsEngine,
 *   type AgentThreadsState,
 *   agentErrorCopy,
 * } from "@mountaya/studio/agent";
 * import { sequentialStudioIds } from "@mountaya/studio/seams";
 * import { studioStrings } from "@mountaya/studio/strings";
 *
 * declare const bus: ToolBus<StudioToolContext, StudioToolInputs>;
 * declare const context: StudioToolContext;
 * declare const transport: AgentTransport;
 * declare function render(state: AgentThreadsState): void;
 *
 * const threads = new AgentThreadsEngine({
 *   bus,
 *   context,
 *   errorCopy: agentErrorCopy(studioStrings.en),
 *   ids: sequentialStudioIds("thread"),
 *   strings: studioStrings.en,
 *   transport,
 * });
 * const release = threads.subscribe(() => render(threads.getSnapshot()));
 *
 * threads.submit("Plan a loop from here");
 * release();
 * ```
 */
export class AgentThreadsEngine {
  private config: AgentThreadsConfig;
  private readonly ids: StudioIds;
  private readonly store: AgentThreadsStoreApi;
  private readonly tabs: AgentThreadsTabsSeam | undefined;

  private readonly subscriptions = new Set<Subscription>();
  /** The store subscription the listeners are notified through, while the engine runs. */
  private releaseStore: (() => void) | null = null;
  /** The UI store the driving flag is mirrored into, while the engine runs. */
  private mirrored: UiStoreApi | null = null;
  /**
   * What the URL named at construction, kept while the viewer the seed read is withheld the
   * co-pilot and restored for that viewer once entitled. Null for a seed that read an entitled
   * viewer, and once restored.
   */
  private unrestored: ReturnType<AgentThreadsUrlSeam["readOnce"]> | null = null;
  /** The viewer seam the engine hears a change of the entitlement from, while it runs. */
  private heard: { readonly release: () => void; readonly viewer: StudioViewer } | null = null;

  /** One host per thread: its session and its started guard. */
  private readonly hosts = new Map<string, ConversationHost>();
  /** The resolver of each thread's parked confirmation. */
  private readonly confirmations = new Map<string, (approved: boolean) => void>();
  /** The surfaces each thread's run is routed to; a thread with none offers every tool. */
  private readonly surfaces = new Map<string, readonly string[]>();
  /** The last message each thread routed on, replayed by a re-route from state. */
  private readonly lastRouted = new Map<string, string>();
  /** The generate call that owns the workspace's one suggest session, and its thread. */
  private suggestBatchOwner: { threadId: string; toolCallId: string } | null = null;
  /** The suggestions cards whose pick is still applying, by entry id. */
  private readonly stagingPicks = new Set<string>();
  /**
   * The threads whose last message is out and whose turn the session has not picked up. While
   * a thread is here, its session's `awaiting_input` is the run being readied and never the
   * turn settling.
   */
  private readonly awaitingTurn = new Set<string>();
  /**
   * The state each thread's session last reported, and no entry for one that has reported none,
   * which reads `awaiting_input`. It says whether a message is sent into a turn under way, which
   * the session answers with no report of `running`.
   */
  private readonly sessionStates = new Map<string, AgentEngineState>();

  /** Whether nobody is watching. A parked engine opens nothing and answers no command. */
  private parked = true;
  private disposed = false;

  /**
   * The tab strip the studio's tab verbs mutate through. Every member but the two reads,
   * `countOpen` and `hasTab`, does nothing while the engine is parked, and an opening member
   * then answers the tab already shown.
   */
  private readonly tabSurface: TabSurface = {
    addCopilotTab: () => (this.live() ? this.openTab() : this.shownTab()),
    closeCopilotTab: (tabId) => {
      if (this.live()) {
        this.closeTab(tabId);
      }
    },
    // The Search and withheld pseudo-tabs are not in `order`, so its length is exactly the
    // number of conversations the create gate compares against the limit.
    countOpen: () => this.store.getState().order.length,
    // The strip holds Search, each open conversation and, for a viewer withheld the co-pilot,
    // the withheld tab, and no other id.
    hasTab: (tabId) =>
      tabId === SEARCH_TAB_ID ||
      (tabId === WITHHELD_TAB_ID && this.withheld()) ||
      this.store.getState().order.includes(tabId),
    openCopilot: () => (this.live() ? this.openOrReveal() : this.shownTab()),
    reset: () => {
      if (this.live()) {
        this.resetThreads();
      }
    },
    setActiveTab: (tabId) => {
      if (this.live()) {
        this.showTab(tabId);
      }
    },
  };

  /**
   * Constructing one seeds the store and does nothing else: it reads the URL seam once and the
   * viewer's entitlement as it stands, builds no host, opens no run and writes no URL. A React
   * binding constructs during a render React is free to throw away, and a constructor with a side
   * effect outside its own store would leave the discarded copy acting.
   */
  constructor(options: AgentThreadsEngineOptions) {
    const { ids, store, tabs, ...config } = options;
    this.config = config;
    this.ids = ids;
    this.tabs = tabs;
    this.store = store ?? createAgentThreadsStore();
    this.seed(config.threadsUrl?.readOnce() ?? {});
  }

  /** getSnapshot returns the conversations' state, by reference and stable between changes. */
  getSnapshot(): AgentThreadsState {
    return this.store.getState();
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent.
   *
   * The first listener resumes the engine and the last one leaving parks it, which is the whole
   * lifecycle a component can express correctly: React tears an effect down and sets it up
   * again with the same object under StrictMode, so a latch here would leave a live surface
   * bound to a dead engine. Each call is its own subscription, so two owners subscribing one
   * shared function each hold the engine until they release it.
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
   * configure replaces the configuration. Nothing is asked and no session is rebuilt: every
   * member is read when it is used, so a binding may call this on every render and an unchanged
   * configuration costs an assignment. Two things move with the context: the driving flag's
   * mirror, when it carries a different UI store (the store it leaves is reset, and the new one is
   * brought in line with the conversations), and the subscription to the viewer, when it carries
   * a different viewer.
   */
  configure(config: AgentThreadsConfig): void {
    this.config = config;

    if (this.mirrored !== null && this.mirrored !== config.context.ui) {
      this.releaseMirror();
      this.mirrorInto(config.context.ui);
    }

    if (this.heard !== null && this.heard.viewer !== config.context.viewer) {
      this.hearViewer(config.context.viewer);
      this.restoreForEntitled();
    }
  }

  /**
   * dispose parks the engine and drops every listener, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error, a subscription
   * included: an owner torn down mid-run should not have to guard the calls it already queued.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    if (!this.parked) {
      this.park();
    }

    this.disposed = true;
    this.subscriptions.clear();
  }

  /**
   * answerQuestion settles the active conversation's question card with the picked option, then
   * sends its label as the next message. Settling first is what makes the send's sweep of open
   * cards leave the pick marked.
   *
   * It does nothing unless `entryId` names a question card of the conversation that is still
   * open: a second answer to one card, and an answer to a card a typed reply already settled,
   * send no message, since the run is waiting on neither.
   */
  answerQuestion(entryId: string, label: string): void {
    const threadId = this.activeThread();
    if (threadId === null || !this.hasOpenQuestion(threadId, entryId)) {
      return;
    }

    this.store.getState().answerQuestion(threadId, entryId, label);
    this.send(threadId, label);
  }

  /**
   * chooseSuggestion applies one suggested route from a suggestions card, settles the card, and
   * sends the pick's label as the next message.
   *
   * The pick is applied client-side through `studio.itinerary.suggest.applyCandidate`, which
   * reshapes the segment the batch was generated for or appends the route as a new one, so the
   * route is on the map before the model reads the reply. It applies to the open itinerary and
   * never creates one. A second pick on a card whose apply is still out does nothing, since two
   * appends would put the route in the itinerary twice. A failed apply leaves the card open and
   * writes the staging error, so the user can pick again; an apply a host's bus rejects, or
   * answers with no result, is a failed one. A pick whose confirmation was withheld (the user
   * kept a staged draft the apply would drop, or left the prompt to expire) leaves the card open
   * and writes nothing. A pick whose apply lands after the engine parked, or after its
   * conversation closed, writes nothing and opens no run.
   */
  chooseSuggestion(entryId: string, seed: number, label: string): void {
    const threadId = this.activeThread();
    if (threadId === null || this.stagingPicks.has(entryId)) {
      return;
    }

    this.stagingPicks.add(entryId);
    void this.applyPick(threadId, entryId, seed, label);
  }

  /** closeAiTab closes one conversation through `studio.tabs.close`. */
  closeAiTab(tabId: string): void {
    if (this.live()) {
      holdRejection(this.config.bus.dispatch(this.tabsContext(), "studio.tabs.close", { tabId }));
    }
  }

  /** newAiTab opens a conversation through `studio.tabs.create`. */
  newAiTab(): void {
    if (this.live()) {
      holdRejection(
        this.config.bus.dispatch(this.tabsContext(), "studio.tabs.create", {
          kind: "copilot",
        }),
      );
    }
  }

  /**
   * previewCandidate paints one staged suggestion on the map through
   * `studio.itinerary.suggest.select`, the call the suggestions panel's own rows make, so
   * hovering a card option and hovering a panel row cannot diverge.
   */
  previewCandidate(seed: number): void {
    if (this.live()) {
      holdRejection(
        this.config.bus.dispatch(this.config.context, "studio.itinerary.suggest.select", {
          seed,
        }),
      );
    }
  }

  /**
   * resolveConfirmation settles the active conversation's confirmation card with the user's
   * decision and clears the card. With nothing pending (a stale click after a stop already
   * settled it) it does nothing.
   */
  resolveConfirmation(approved: boolean): void {
    const threadId = this.activeThread();
    if (threadId === null) {
      return;
    }

    const resolve = this.confirmations.get(threadId);
    if (resolve === undefined) {
      return;
    }

    this.confirmations.delete(threadId);
    this.store.getState().clearPendingConfirmation(threadId);
    resolve(approved);
  }

  /**
   * stopActive ends the active conversation's run: it denies a pending confirmation, asks the
   * gateway to close the run (a run the session gave up reading included), swaps a fresh session
   * in under the same thread so the next message opens a clean run, drops the run id and parks
   * the thread on `awaiting_input`. The close is what stops the run spending model budget: a
   * session torn down without it leaves the run going until the gateway's own timeout. The
   * transcript stays, since a stop is the user's choice rather than a failure.
   */
  stopActive(): void {
    const threadId = this.activeThread();
    if (threadId === null) {
      return;
    }

    this.denyPendingConfirmation(threadId);
    this.ensureHost(threadId).restart();
    this.store.getState().setRunId(threadId, null);
    this.settle(threadId);
    this.syncUrl();
  }

  /**
   * submit sends a message into the active conversation: the first one opens a run scoped to
   * the organization of the resource the co-pilot is open on, with the studio snapshot as its
   * context, and a later one is delivered into the open run.
   *
   * The conversation reads `running` from the submit, so the workspace locks and a surface
   * offers its Stop before the run's context is captured and its start is made. It returns to
   * `awaiting_input` when the turn settles, and at once when there is no organization to scope
   * a run to or the gateway refuses the start.
   */
  submit(message: string): void {
    const threadId = this.activeThread();
    if (threadId !== null) {
      this.send(threadId, message);
    }
  }

  /** switchTab shows another tab, a conversation or a pseudo-tab, through `studio.tabs.switch`. */
  switchTab(tabId: string): void {
    if (this.live()) {
      holdRejection(this.config.bus.dispatch(this.tabsContext(), "studio.tabs.switch", { tabId }));
    }
  }

  /**
   * live reports whether something watches the engine, which is when it acts. Every command asks
   * it first, so a live engine restores the URL's conversations for a viewer entitled since the
   * seed (see {@link restoreForEntitled}) ahead of the act: a host whose viewer tells no change
   * still meets them there.
   */
  private live(): boolean {
    if (this.parked || this.disposed) {
      return false;
    }

    this.restoreForEntitled();

    return true;
  }

  /**
   * isOpen reports whether an answer for a conversation still has somewhere to land: the engine
   * is live and the conversation has not closed. An answer that arrives after either belongs to
   * nobody.
   */
  private isOpen(threadId: string): boolean {
    return this.live() && this.store.getState().threads[threadId] !== undefined;
  }

  /** activeThread is the conversation a command acts on, or null while the engine is not live. */
  private activeThread(): string | null {
    return this.live() ? this.store.getState().activeId : null;
  }

  /** shownTab is the tab the strip shows, what an opening tab verb answers while parked. */
  private shownTab(): string {
    return this.store.getState().activeTabId ?? SEARCH_TAB_ID;
  }

  /**
   * withheld reads whether the viewer is withheld the co-pilot, from the viewer seam as it
   * answers now. A membership resolves after a host has mounted and an entitlement can lapse
   * mid-session, so the answer is never held: each decision that turns on it asks again.
   */
  private withheld(): boolean {
    return !this.config.context.viewer.hasEntitlement("copilot");
  }

  /**
   * seed writes the conversations a mount opens with, from the URL and the entitlement.
   *
   * A viewer withheld the co-pilot is restored none, whatever the URL names: their one way into
   * the co-pilot is the withheld tab. What the URL named is kept for them, and
   * {@link restoreForEntitled} restores it once they are entitled.
   */
  private seed(mirrored: ReturnType<AgentThreadsUrlSeam["readOnce"]>): void {
    if (this.withheld()) {
      this.unrestored = mirrored;
      this.store
        .getState()
        .setActiveTab(
          mirrored.activeThreadId === WITHHELD_TAB_ID ? WITHHELD_TAB_ID : SEARCH_TAB_ID,
        );

      return;
    }

    this.restore(mirrored);
  }

  /**
   * restore writes the conversations of an entitled viewer, from what the URL names, and answers
   * the ids it created.
   *
   * The URL's list passes through {@link restorableThreads} first, and a conversation already
   * open keeps its place. With none to restore, a viewer holding no conversation is opened a
   * fresh one, and the panel lands on Search. Otherwise it lands on the tab the URL names when
   * that tab is now open, and on Search when it is not: the withheld tab is never an entitled
   * viewer's.
   */
  private restore(mirrored: ReturnType<AgentThreadsUrlSeam["readOnce"]>): readonly string[] {
    const state = this.store.getState();
    const named = restorableThreads(mirrored.threads).filter(
      ({ id }) => !Object.hasOwn(state.threads, id),
    );
    const initial = mirrored.activeThreadId;

    if (named.length === 0) {
      const created = state.order.length === 0 ? [this.ids.next()] : [];
      for (const id of created) {
        state.createThread(id);
      }
      state.setActiveTab(SEARCH_TAB_ID);

      return created;
    }

    for (const { id, runId } of named) {
      state.createThread(id, runId);
    }

    const open = this.store.getState().order;
    state.setActiveTab(
      initial !== undefined && (initial === SEARCH_TAB_ID || open.includes(initial))
        ? initial
        : SEARCH_TAB_ID,
    );

    return named.map(({ id }) => id);
  }

  /**
   * restoreForEntitled restores what the URL named at construction for a viewer the seed read as
   * withheld and the viewer seam now answers as entitled. It runs once: a viewer who loses the
   * entitlement afterwards and regains it is not restored a second time. A live engine connects
   * each conversation it restores, so one carrying a run id reconnects to its run; a parked one
   * leaves that to the next resume. The URL is written with what the restore holds: a withheld
   * viewer's reveal may have mirrored the withheld tab over the conversations it named.
   */
  private restoreForEntitled(): void {
    const mirrored = this.unrestored;
    if (mirrored === null || this.withheld()) {
      return;
    }

    this.unrestored = null;
    const created = this.restore(mirrored);
    this.syncUrl();

    if (!this.parked && !this.disposed) {
      for (const id of created) {
        this.connect(id);
      }
    }
  }

  /**
   * hearViewer subscribes to a viewer seam's changes, releasing the one heard before, so a
   * viewer entitled while the engine runs is restored the URL's conversations as the seam tells.
   */
  private hearViewer(viewer: StudioViewer): void {
    this.heard?.release();
    this.heard = null;

    let release: () => void = () => undefined;
    this.tellSeam(() => {
      release = viewer.subscribe(() => this.restoreForEntitled());
    });
    this.heard = { release, viewer };
  }

  /**
   * connect builds a thread's host and resumes its session, reconnecting to the run the thread
   * carries. A resume that faults drops the stale run id, mirrors the drop and leaves the
   * conversation usable, through the thread's faults, which also tell the host a reconnect
   * refused 401.
   */
  private connect(threadId: string): void {
    this.ensureHost(threadId).resume(
      this.store.getState().threads[threadId]?.runId ?? null,
      (error) => this.faultsFor(threadId).resumeFailed(error),
    );
  }

  /** resume starts the engine for its first subscriber. */
  private resume(): void {
    // A viewer entitled while the engine was parked is restored first, so the loop below
    // connects what it restores with everything else.
    this.restoreForEntitled();
    this.parked = false;
    this.releaseStore = this.store.subscribe((state) => {
      this.syncDriving(state);
      // The store is written from a session's callbacks and from the commands, so a listener's
      // fault thrown from here would leave through whichever of them made the change.
      notifyListeners(Array.from(this.subscriptions, ({ listener }) => listener));
    });
    this.mirrorInto(this.config.context.ui);

    // Every thread gets its host now, so its observer is wired before the first message, and a
    // thread that mounted with a run id reconnects to it.
    for (const id of [...this.store.getState().order]) {
      this.connect(id);
    }

    this.hearViewer(this.config.context.viewer);
    this.tellSeam(() => this.tabs?.register(this.tabSurface));
  }

  /** park stops the engine when its last subscriber leaves. */
  private park(): void {
    this.parked = true;
    this.releaseStore?.();
    this.releaseStore = null;

    // A disposed host's session is ended, and an ended session opens no stream. The host itself
    // is kept: it holds the position its session had reached in the run's stream, and the
    // session the next resume has it build is handed that position.
    for (const host of this.hosts.values()) {
      host.dispose();
    }
    this.awaitingTurn.clear();
    this.sessionStates.clear();
    this.settleStreamingThreads();

    for (const threadId of [...this.confirmations.keys()]) {
      this.denyPendingConfirmation(threadId);
    }

    this.releaseMirror();
    const heard = this.heard;
    this.heard = null;
    if (heard !== null) {
      this.tellSeam(heard.release);
    }
    this.tellSeam(() => this.tabs?.unregister());
  }

  /**
   * tellSeam calls one of the host's seams the engine writes to on its own paths: the URL
   * mirror and the tab strip's slot. A seam that throws stops neither the resume, the park nor
   * the command that reached it, and its fault is surfaced apart, as a listener's is.
   */
  private tellSeam(tell: () => void): void {
    try {
      tell();
    } catch (fault) {
      surfaceFault(fault);
    }
  }

  /**
   * send hands a message to a thread's host, with the conversation on `running` from this
   * moment: the workspace is the model's from the submit, across the capture of the run's
   * context, its start and the opening of its stream.
   *
   * Written before the host is called, so a submit the host answers at once (no organization
   * to scope a run to) returns the conversation to `awaiting_input` through its fault.
   */
  private send(threadId: string, message: string): void {
    // A session that reads `running` takes the message into the turn under way and reports
    // nothing for it, so there is no turn to wait for: its next report is that turn settling.
    if (this.sessionStates.get(threadId) !== "running") {
      this.awaitingTurn.add(threadId);
    }
    this.writeSessionState(threadId, "running");
    this.ensureHost(threadId).submit(message);
  }

  /**
   * settle returns a conversation to `awaiting_input`: its turn settled, its run faulted or was
   * stopped. It ends the wait for a turn, so the next report of its session is read as it is.
   */
  private settle(threadId: string): void {
    this.awaitingTurn.delete(threadId);
    this.writeSessionState(threadId, "awaiting_input");
  }

  /**
   * reportSessionState writes the lifecycle state a thread's session reports, while the engine
   * is live.
   *
   * A session reports `ended` as it is disposed, and the park disposes every one of them. The
   * park ends no conversation, so what its teardown reports is not written: a conversation that
   * never ran keeps reading `awaiting_input`, and a host reading the store sees no state the
   * park passed through.
   *
   * While a thread waits on its turn, its session's `awaiting_input` is not written either: a
   * session that read a run before reports it as it readies the next one, which would lower the
   * lock between the submit and the turn. The wait ends when the session reports `running`,
   * which it does from the message it takes, and its reports are the conversation's from
   * there: the turn's settle is one of them, whether or not the turn carried a frame of its own.
   */
  private reportSessionState(threadId: string, state: AgentEngineState): void {
    this.sessionStates.set(threadId, state);

    if (!this.live() || (state === "awaiting_input" && this.awaitingTurn.has(threadId))) {
      return;
    }

    this.awaitingTurn.delete(threadId);
    this.writeSessionState(threadId, state);
  }

  /** writeSessionState writes a thread's state when it differs from the one it reads. */
  private writeSessionState(threadId: string, state: AgentEngineState): void {
    const thread = this.store.getState().threads[threadId];
    if (thread !== undefined && thread.state !== state) {
      this.store.getState().setSessionState(threadId, state);
    }
  }

  /** hasOpenQuestion reports whether `entryId` is a question card the thread has not settled. */
  private hasOpenQuestion(threadId: string, entryId: string): boolean {
    return (
      this.store
        .getState()
        .threads[threadId]?.transcript.some(
          (entry) => entry.role === "question" && entry.id === entryId && !entry.settled,
        ) ?? false
    );
  }

  /**
   * settleStreamingThreads returns every conversation that reads `running` to `awaiting_input`
   * once the park has disposed its session.
   *
   * No session streams the turn any more, and the session the next resume builds starts on
   * `awaiting_input` and reports a change only. A conversation left on `running` would raise
   * the driving lock at that resume with nothing to lower it. Its run id stays, so the resume
   * reconnects the run and the turn's frames report `running` again.
   */
  private settleStreamingThreads(): void {
    const { order, threads } = this.store.getState();
    for (const id of order) {
      if (threads[id]?.state === "running") {
        this.store.getState().setSessionState(id, "awaiting_input");
      }
    }
  }

  /** mirrorInto starts mirroring the driving flag into `ui`, brought in line at once. */
  private mirrorInto(ui: UiStoreApi): void {
    this.mirrored = ui;
    this.syncDriving(this.store.getState());
  }

  /**
   * releaseMirror stops mirroring, leaving the UI store with no driving flag, no edit lock and
   * no hand-off: a studio the co-pilot left is never stranded inert.
   */
  private releaseMirror(): void {
    const ui = this.mirrored;
    if (ui === null) {
      return;
    }

    this.mirrored = null;
    ui.getState().setAgentDriving(false);
    ui.getState().agentClearEditLocks();
    ui.getState().setAgentHandoff(null);
  }

  /**
   * syncDriving writes the driving flag through to the UI store on a real flip only, so a token
   * stream does not churn it.
   *
   * When the runs yield the workspace, the entities they locked are released, except the one a
   * run left in an open edit session for the user to adjust and save: that draft outlives the
   * run, and so does the co-pilot's authorship of it.
   */
  private syncDriving(state: AgentThreadsState): void {
    const ui = this.mirrored;
    if (ui === null) {
      return;
    }

    const driving = selectAgentDriving(state);
    if (ui.getState().agentDriving === driving) {
      return;
    }

    ui.getState().setAgentDriving(driving);
    if (!driving) {
      ui.getState().agentClearEditLocks(agentHandoffTarget(ui.getState()));
    }
  }

  /** syncUrl mirrors the thread ids, their run ids and the active tab through the URL seam. */
  private syncUrl(): void {
    const state = this.store.getState();
    const threads = state.order.map((id) => ({ id, runId: state.threads[id]?.runId ?? null }));
    this.tellSeam(() =>
      this.config.threadsUrl?.write({ activeThreadId: state.activeTabId ?? null, threads }),
    );
  }

  /**
   * tabsContext is the tool context a tab verb is dispatched with: the studio's own, with this
   * engine's tab strip layered over it and every other seam left live.
   */
  private tabsContext(): StudioToolContext {
    return layerToolContext(this.config.context, { tabs: this.tabSurface });
  }

  /** ensureHost returns a thread's host, building it on first use. */
  private ensureHost(threadId: string): ConversationHost {
    let host = this.hosts.get(threadId);
    if (host === undefined) {
      host = this.hostFor(threadId);
      this.hosts.set(threadId, host);
    }

    return host;
  }

  /**
   * hostFor builds one thread's host. The run is scoped to the organization of the resource the
   * co-pilot is open on, read through the rule the panel's gate reads, so a run opens for the
   * organization whose card the panel shows and a personal resource opens none. A snapshot that
   * fails to build opens the run without a context rather than blocking the message.
   */
  private hostFor(threadId: string): ConversationHost {
    return createConversationHost({
      appendUserMessage: (message) => this.store.getState().appendUserMessage(threadId, message),
      buildContext: () => buildStudioSnapshot(this.config.context).catch(() => undefined),
      buildSession: () => this.sessionFor(threadId),
      onMissingOrganization: () => this.faultsFor(threadId).missingOrganization(),
      onSendFault: (error, runGone) => this.faultsFor(threadId).recover(runGone, error),
      onStartError: (organizationId, error, runId) =>
        this.faultsFor(threadId).handleStartError(organizationId, error, runId),
      resolveOrganizationId: () => copilotOrganizationId(this.config.context.ui.getState()),
      routeForMessage: (message) => this.routeForMessage(threadId, message),
      routeForState: () => this.routeForState(threadId),
    });
  }

  /**
   * sessionFor builds one thread's session. Both confirmation gates, the server tool's and the
   * client tool's the bus raises through `ctx.confirm`, park on that thread's in-chat card, and
   * a client tool's card reads its localized body with the request's values, so a merge names
   * the rows it is about to join.
   */
  private sessionFor(threadId: string): AgentEngine {
    // A session starts on `awaiting_input` and reports a change only.
    this.sessionStates.delete(threadId);

    return new AgentEngine({
      bus: this.config.bus,
      confirmServerTool: (confirmation) =>
        this.requestConfirmation(
          threadId,
          confirmation.name,
          this.config.strings.confirm.serverToolFallback(confirmation.name),
        ),
      // Layered rather than spread: a spread would evaluate the context's late-bound getters once,
      // and a session built before the map mounts would carry no map for its whole life.
      ctx: layerToolContext(this.config.context, {
        confirm: (request) =>
          this.requestConfirmation(
            threadId,
            request.name,
            confirmSentence(this.config.strings, request.descriptionLabel, request.values) ??
              request.description,
          ),
        origin: "agent",
      }),
      observer: this.observerFor(threadId),
      // What a tool moved rides its result, and a failure carries the playbook's recovery: the
      // playbook tells the model both, so a session without them would answer every call bare.
      // The host's addendum is read at the failure, so a host that changes it reaches the
      // sessions it already built.
      recoveryFor: (tool, code) => studioRecoveryFor(tool, code, this.config.recoveryAddendum),
      routesServerTools: this.config.routesServerTools,
      stateDelta: studioStateDelta,
      toolSurface: () => {
        const surfaces = this.surfaces.get(threadId);

        return surfaces === undefined ? undefined : surfaceTools(surfaces);
      },
      transport: this.config.transport,
    });
  }

  /**
   * observerFor maps one thread's session onto its transcript, then layers the co-pilot's own
   * side effects over it: the URL mirror of a new run id, the question card, the suggest
   * session's owner, the edit lock and the hand-off, the suggestions card and the re-route.
   */
  private observerFor(threadId: string): AgentObserver {
    const store = this.store;
    const transcript = transcriptObserver({
      draftWarning: () => ({
        note: this.config.strings.prompt.budgetDraftOpen,
        // Whether a draft sits unsaved is a fact about the moment the run ends. `editingKind`
        // counts a create armed with no id yet, which is just as losable.
        open: captureStudioState(this.config.context).editingKind !== null,
      }),
      errorCopy: () => this.config.errorCopy,
      writer: {
        appendAssistantDelta: (delta) => store.getState().appendAssistantDelta(threadId, delta),
        appendChecksUnmet: (unmet) => store.getState().appendChecksUnmet(threadId, unmet),
        appendError: (message) => store.getState().appendError(threadId, message),
        appendToolActivity: (activity) => store.getState().appendToolActivity(threadId, activity),
        setAssistantMessage: (content, messageIndex) =>
          store.getState().setAssistantMessage(threadId, content, messageIndex),
        setRunId: (runId) => store.getState().setRunId(threadId, runId),
        setSessionState: (state) => this.reportSessionState(threadId, state),
        settleToolActivity: (toolCallId, outcome) =>
          store.getState().settleToolActivity(threadId, toolCallId, outcome),
      },
    });

    return {
      ...transcript,
      onError: (message, code) => {
        transcript.onError?.(message, code);
        // The gateway stopped the run because its member may not run it there any more (no
        // write role, or an agreement without Map Studio), so the memberships the panel's gate
        // reads, which carry both, are stale.
        if (code === ACCESS_REVOKED) {
          this.tellSeam(() => this.config.invalidateMemberships?.());
        }
      },
      onRunId: (runId) => {
        transcript.onRunId?.(runId);
        this.syncUrl();
      },
      onToolCall: (name, input, toolCallId) => {
        if (this.appendQuestionCard(threadId, name, input, toolCallId)) {
          return;
        }

        // The generate claims the suggest session before it runs, so its settle can tell its
        // own batch from one a concurrent thread staged after it.
        if (name === GENERATE_TOOL) {
          this.suggestBatchOwner = { threadId, toolCallId };
        }

        const ui = this.config.context.ui;
        const target = agentEditLockTarget(name, input);
        if (target !== null) {
          ui.getState().agentLockEntity(target.kind, target.id);
        }

        // An editor call that is not a hand-off takes the entity back, so the user's Save is inert
        // again. Lowered before the dispatch, so a hand-off verb's own handler raises it after.
        if (agentTakesEntityBack(name, input)) {
          ui.getState().setAgentHandoff(null);
        }

        transcript.onToolCall?.(name, input, toolCallId);
      },
      onToolResult: (toolCallId, outcome) => {
        const settledGenerate = outcome.status === "ok" && this.isGenerate(threadId, toolCallId);
        transcript.onToolResult?.(toolCallId, outcome);

        if (settledGenerate) {
          this.appendSuggestionsCard(threadId, toolCallId);
        }

        // A tool can move the state the router reads, so the thread re-picks now that it
        // landed. An unchanged pick sends nothing, which is almost every settle.
        this.hosts.get(threadId)?.reroute();
      },
    };
  }

  /**
   * appendQuestionCard renders a question call as its own card, parsed with the tool's own
   * schema, and reports whether it did. A malformed input falls through to the ordinary
   * activity row, whose dispatch then settles red, which is the honest rendering of that call.
   */
  private appendQuestionCard(
    threadId: string,
    name: string,
    input: unknown,
    toolCallId: string,
  ): boolean {
    if (name !== QUESTION_TOOL) {
      return false;
    }

    const parsed = questionToolContracts[QUESTION_TOOL].input.safeParse(input);
    if (!parsed.success) {
      return false;
    }

    this.store.getState().appendQuestion(threadId, {
      options: parsed.data.options.map((option) => ({
        description: option.description ?? null,
        label: option.label,
      })),
      question: parsed.data.question,
      toolCallId,
    });

    return true;
  }

  /** isGenerate reports whether a thread recorded `toolCallId` as a generate's activity row. */
  private isGenerate(threadId: string, toolCallId: string): boolean {
    return (
      this.store
        .getState()
        .threads[threadId]?.transcript.some(
          (entry) =>
            entry.role === "activity" && entry.id === toolCallId && entry.name === GENERATE_TOOL,
        ) ?? false
    );
  }

  /**
   * appendSuggestionsCard renders the live suggest session's candidates as the thread's
   * suggestions card, keyed off the generating call so a replayed settle appends no duplicate,
   * and frames the batch once while the thread is the tab on screen.
   *
   * It snapshots the SESSION, never the model's echo, so every candidate shows its true colour
   * and metrics. A settle whose call no longer owns the session renders nothing: another thread
   * re-pointed the session, and its candidates belong to that conversation.
   */
  private appendSuggestionsCard(threadId: string, toolCallId: string): void {
    const owner = this.suggestBatchOwner;
    if (owner?.threadId !== threadId || owner.toolCallId !== toolCallId) {
      return;
    }

    const context = this.config.context;
    const candidates = selectSuggestionSession(context.ui.getState())?.candidates ?? [];
    if (candidates.length === 0) {
      return;
    }

    const entryId = `${toolCallId}:card`;
    const transcript = this.store.getState().threads[threadId]?.transcript ?? [];
    if (transcript.some((entry) => entry.id === entryId)) {
      return;
    }

    this.store.getState().appendSuggestions(threadId, {
      candidates: candidates.map((candidate) => ({
        ascentMeters: candidate.ascentMeters,
        color: candidate.color,
        distanceMeters: candidate.distanceMeters,
        durationSeconds: candidate.durationSeconds,
        seed: candidate.seed,
      })),
      entryId,
    });

    if (this.store.getState().activeTabId !== threadId) {
      return;
    }

    // A camera move, so it goes through the bus like every other one.
    const bounds = boundsOf(candidates.map((candidate) => candidate.geometry));
    if (bounds) {
      holdRejection(this.config.bus.dispatch(context, "studio.map.fitBounds", { bounds }));
    }
  }

  /**
   * stagePick applies one suggested route through the bus, and answers how it ended.
   *
   * A tool bus's dispatch never rejects and always answers a result, and a host's own may do
   * neither: an apply that rejects answers the refusal the bus would have made of the throw, and
   * one whose answer states no outcome is refused as `internal`.
   */
  private async stagePick(seed: number): Promise<ToolResult> {
    const context = this.config.context;

    try {
      // The name matters on the append branch only, and names the segment by its place in the
      // chain; an itinerary still loading carries no segments array.
      // Read as `unknown` and narrowed at once: a host's bus is held to the result here.
      const applied: unknown = await this.config.bus.dispatch(
        context,
        "studio.itinerary.suggest.applyCandidate",
        {
          seed,
          segmentName: defaultSegmentName(
            context.ui.getState().activeItinerary?.segments?.length ?? 0,
          ),
        },
      );

      if (isOutcome(applied)) {
        return applied;
      }

      return {
        code: "internal",
        error: "the apply of a suggested route answered no result",
        ok: false,
      };
    } catch (err) {
      return failureFromThrown(err);
    }
  }

  /**
   * applyPick runs one suggestions-card pick, releasing the card's guard however it ends.
   *
   * The apply asks before it drops a staged draft. A reader who keeps theirs (a confirmation
   * denied or left to expire) refused nothing: the card stays pickable and nothing is written.
   */
  private async applyPick(
    threadId: string,
    entryId: string,
    seed: number,
    label: string,
  ): Promise<void> {
    try {
      const applied = await this.stagePick(seed);
      // The engine may have parked, or the conversation closed, while the apply was out.
      if (!this.isOpen(threadId)) {
        return;
      }

      if (!applied.ok) {
        if (isConfirmationWithheld(applied)) {
          return;
        }

        this.store
          .getState()
          .appendError(threadId, this.config.strings.prompt.suggestionsStageError);

        return;
      }

      this.store.getState().chooseSuggestion(threadId, entryId, seed);
      this.send(threadId, label);
    } finally {
      this.stagingPicks.delete(entryId);
    }
  }

  /**
   * requestConfirmation parks a thread's decision on its in-chat card. A decision already parked
   * on the thread is denied first, so no resolver is stranded, and one requested while the
   * engine is parked, or for a conversation that has closed, is denied at once: no card could
   * show it.
   */
  private requestConfirmation(
    threadId: string,
    name: string,
    summary: string | null,
  ): Promise<boolean> {
    if (!this.isOpen(threadId)) {
      return Promise.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      this.confirmations.get(threadId)?.(false);
      this.confirmations.set(threadId, resolve);
      this.store.getState().setPendingConfirmation(threadId, { name, summary });
    });
  }

  /** denyPendingConfirmation denies a thread's parked decision, if any, and clears its card. */
  private denyPendingConfirmation(threadId: string): void {
    const resolve = this.confirmations.get(threadId);
    if (resolve !== undefined) {
      this.confirmations.delete(threadId);
      resolve(false);
    }

    this.store.getState().clearPendingConfirmation(threadId);
  }

  /**
   * faultsFor binds the shared fault handling to one thread. The missing-organization line
   * depends on why there is none, read when the fault happens: with nothing open it asks for an
   * itinerary or a zone, and with a personal one open it says the co-pilot works on an
   * organization's.
   */
  private faultsFor(threadId: string): ConversationFaults {
    const { context, invalidateAiConfig, invalidateMemberships, onSignInRefused, strings } =
      this.config;
    const store = this.store;

    return createConversationFaults({
      copy: {
        generic: strings.prompt.errorGeneric,
        missingOrganization:
          copilotOrganizationId(context.ui.getState()) === null
            ? strings.copilot.errorPersonalResource
            : strings.copilot.errorNoResource,
        noAccess: strings.copilot.errorNoAccess,
        notConfigured: strings.copilot.errorNotConfigured,
        notEntitled: strings.copilot.withheld,
        rateLimited: strings.prompt.errorRateLimited,
        tooLarge: strings.prompt.errorTooLarge,
      },
      invalidateAiConfig,
      invalidateMemberships,
      // A fault that dropped the run id has to reach the URL, or a reload would resume a run
      // that is gone.
      onSettled: () => this.syncUrl(),
      onSignInRefused,
      writer: {
        appendError: (message) => store.getState().appendError(threadId, message),
        setRunId: (runId) => store.getState().setRunId(threadId, runId),
        // A fault ends the wait for a turn that will not come, so the state it writes (every one
        // returns the conversation to `awaiting_input`) lands as it is.
        setSessionState: (state) => {
          this.awaitingTurn.delete(threadId);
          this.writeSessionState(threadId, state);
        },
      },
    });
  }

  /** routeForMessage picks the surfaces a thread's next turn offers, from its message. */
  private routeForMessage(threadId: string, message: string): void {
    this.lastRouted.set(threadId, message);
    this.route(threadId, message);
  }

  /**
   * routeForState re-picks from live state, replaying the thread's last message: its words
   * carry the keyword and skill matches, and dropping them would narrow the manifest at the
   * moment the run needs it wider.
   */
  private routeForState(threadId: string): void {
    this.route(threadId, this.lastRouted.get(threadId) ?? "");
  }

  /** route records a thread's pick, with its previous one as the stickiness input. */
  private route(threadId: string, message: string): void {
    const decision = selectSurfaces(
      message,
      routerStateFrom(this.config.context),
      this.surfaces.get(threadId) ?? [],
    );
    this.surfaces.set(threadId, decision.surfaces);
  }

  /** openTab opens a conversation, with its host built so the tools and a submit find it. */
  private openTab(): string {
    const id = this.ids.next();
    this.store.getState().addCopilotTab(id);
    this.ensureHost(id);
    this.syncUrl();

    return id;
  }

  /**
   * closeTab finishes one conversation's run and disposes its session, and the others run on.
   *
   * A pending confirmation is denied, and the suggest session is discarded when it is headless
   * (no draft, no open panel) and this thread staged it or nobody did: a session the human is
   * using stays, and so does one another conversation owns. Closing the last conversation of an
   * entitled viewer opens a fresh one, so the strip always carries one.
   */
  private closeTab(tabId: string): void {
    this.hosts.get(tabId)?.finish();
    this.hosts.delete(tabId);
    this.surfaces.delete(tabId);
    this.lastRouted.delete(tabId);
    this.awaitingTurn.delete(tabId);
    this.sessionStates.delete(tabId);
    this.denyPendingConfirmation(tabId);

    const context = this.config.context;
    const owner = this.suggestBatchOwner;
    const session = selectSuggestionSession(context.ui.getState());
    if (
      session !== null &&
      !session.draft &&
      context.ui.getState().openContent !== "suggest" &&
      (owner === null || owner.threadId === tabId)
    ) {
      this.suggestBatchOwner = null;
      holdRejection(this.config.bus.dispatch(context, "studio.itinerary.suggest.discard", {}));
    }

    this.store.getState().closeCopilotTab(tabId);

    if (!this.withheld() && this.store.getState().order.length === 0) {
      this.openTab();

      return;
    }

    this.syncUrl();
  }

  /**
   * showTab points the panel at a tab and mirrors it. The withheld tab is Search for an entitled
   * viewer, so no caller shows them the host's own content over their conversations.
   */
  private showTab(tabId: string): void {
    this.store
      .getState()
      .setActiveTab(tabId === WITHHELD_TAB_ID && !this.withheld() ? SEARCH_TAB_ID : tabId);
    this.syncUrl();
  }

  /**
   * resetThreads clears the co-pilot for a switched-to resource: every conversation closes, so
   * the one about the resource being left cannot leak into the next, and the panel lands on
   * Search behind the fresh conversation the last close opens.
   */
  private resetThreads(): void {
    for (const id of [...this.store.getState().order]) {
      this.closeTab(id);
    }

    this.showTab(SEARCH_TAB_ID);
  }

  /**
   * openOrReveal reveals the co-pilot, focusing a conversation rather than opening a second one:
   * a withheld viewer lands on the withheld tab, an entitled one on their latest
   * conversation, and a new one opens only when there is none.
   */
  private openOrReveal(): string {
    if (this.withheld()) {
      this.showTab(WITHHELD_TAB_ID);

      return WITHHELD_TAB_ID;
    }

    const existing = this.store.getState().order.at(-1);
    if (existing !== undefined) {
      this.showTab(existing);

      return existing;
    }

    return this.openTab();
  }
}
