import { createStore } from "zustand/vanilla";

import type { AgentEngineState, ToolActivityOutcome } from "@mountaya/elements/agent";
import {
  accumulateAssistant,
  answerQuestionEntry,
  appendActivityEntry,
  appendErrorEntry,
  appendQuestionEntry,
  appendSuggestionsEntry,
  appendUserEntry,
  appendWarningEntry,
  type ConversationState,
  chooseSuggestionEntry,
  type PendingConfirmation,
  type QuestionOption,
  replaceAssistant,
  type SuggestionCardCandidate,
  settleActivityEntry,
  settleOpenQuestionEntries,
  settleOpenSuggestionEntries,
  type TranscriptEntry,
} from "@mountaya/elements/agent";

import { SEARCH_TAB_ID } from "../../chrome/rules/tabs.js";

// The role-structured entry shapes live in the shared agentChat conversation core
// (the director store carries the identical turns), re-exported here so the
// store's consumers keep one import site.
export type {
  MessageEntry,
  TranscriptEntry,
} from "@mountaya/elements/agent";

export { SEARCH_TAB_ID };

/**
 * WITHHELD_TAB_ID is the reserved id of the co-pilot tab a viewer without the `copilot`
 * entitlement lands on. It is never a conversation's id (those come from the ids seam) and never
 * in the threads map, so the panel branches on it by value: while it is the active tab, the panel
 * renders whatever the host's co-pilot seam answers in place of a conversation. An entitled viewer
 * never lands on it: a URL that names it restores Search for them, and the tab verbs answer
 * `not-found` for it.
 *
 * The id says WHERE, never WHAT. Nothing in this package draws what stands there: the node
 * rendered there is the host's, read off their seam, so the studio puts no commercial terms in
 * front of a licensee's users. It is a URL value too (a reload restores the tab it names), which
 * is why it is published rather than private.
 */
export const WITHHELD_TAB_ID = "withheld";

/**
 * ThreadState is one chat's reactive state: its run id (null until a run opens),
 * the run lifecycle the panel renders against, the role-structured transcript
 * (errors AND tool actions live in the transcript as their own turns, not separate
 * fields), and the destructive-tool confirmation the run is currently waiting on
 * (null unless a card is showing). One studio workspace hosts many of these:
 * switching tabs switches which thread's state the panel shows, never the shared
 * map/itinerary.
 */
export interface ThreadState extends ConversationState<TranscriptEntry> {
  pendingConfirmation: PendingConfirmation | null;
}

/**
 * AgentThreadsState is the studio's whole set of chats: the ordered thread ids
 * (tab order), the active AI thread, the active TAB (which may be the search
 * pseudo-tab or an AI thread), and each thread's state keyed by id. The order
 * array drives the tab strip; the map holds the per-thread reactive state read
 * with narrow selectors so a streaming token re-renders only the active panel.
 *
 * activeTabId is the SINGLE source of truth for which tab the panel shows. It
 * is SEARCH_TAB_ID when the search pseudo-tab is active, an AI thread id when
 * one of the AI tabs is active, or null only when no AI tabs exist AND search
 * is also not selected (a transient state `AgentThreadsEngine` does not produce).
 * activeId mirrors the active AI thread (so the agent surface keeps writing to
 * the right thread when search is selected); switching back to an AI tab
 * re-points activeTabId to activeId.
 */
export interface AgentThreadsState {
  activeId: string | null;
  activeTabId: string | null;
  order: string[];
  threads: Record<string, ThreadState>;
}

/**
 * AgentThreadsActions mutate the chat set. The engine (the only writer)
 * calls these as the sessions it owns report run ids, state transitions, and
 * streamed/settled text; the UI only reads.
 *
 * - createThread seeds an idle thread; closeThread drops it and re-points the active
 *   thread.
 * - The transcript mutators append a user turn, append/accumulate an assistant turn,
 *   append an error turn, and reset on a fresh run. appendToolActivity records one tool
 *   action as a permanent row keyed by its call id, and settleToolActivity settles that
 *   row in place once the tool returns.
 * - setActiveTab points the panel at either the search pseudo-tab or an AI thread id;
 *   addCopilotTab and closeCopilotTab are the tab-level wrappers the tool bus dispatches
 *   through (Search is implicit and never created or closed).
 * - setPendingConfirmation and clearPendingConfirmation raise and drop the in-chat
 *   confirmation card a destructive tool blocks on; a fresh user message does NOT clear
 *   it: only the user's decision, a stop, or session teardown does.
 * - appendQuestion records a structured question as an open card keyed by its call id;
 *   answerQuestion settles that card with the picked label; a typed user message settles
 *   every still-open card with no pick, since the reply supersedes the buttons.
 * - appendSuggestions records a generated route-candidate batch as an open card
 *   (superseding any prior open batch); chooseSuggestion settles that card with the
 *   picked candidate's seed; a typed user message settles every still-open suggestions
 *   card too, since the run may be about to regenerate.
 */
export interface AgentThreadsActions {
  addCopilotTab: (threadId: string) => void;
  answerQuestion: (threadId: string, entryId: string, label: string) => void;
  appendAssistantDelta: (threadId: string, delta: string) => void;
  appendChecksUnmet: (threadId: string, unmet: readonly string[]) => void;
  appendError: (threadId: string, message: string) => void;
  appendQuestion: (
    threadId: string,
    question: { options: readonly QuestionOption[]; question: string; toolCallId: string },
  ) => void;
  appendSuggestions: (
    threadId: string,
    suggestions: { candidates: readonly SuggestionCardCandidate[]; entryId: string },
  ) => void;
  appendToolActivity: (
    threadId: string,
    activity: { input: string | null; name: string; toolCallId: string },
  ) => void;
  appendUserMessage: (threadId: string, content: string) => void;
  chooseSuggestion: (threadId: string, entryId: string, seed: number) => void;
  clearPendingConfirmation: (threadId: string) => void;
  closeCopilotTab: (threadId: string) => void;
  closeThread: (threadId: string) => void;
  createThread: (threadId: string, runId?: string | null) => void;
  setActive: (threadId: string) => void;
  setActiveTab: (tabId: string) => void;
  setAssistantMessage: (threadId: string, content: string, messageIndex?: number) => void;
  setPendingConfirmation: (threadId: string, confirmation: PendingConfirmation) => void;
  setRunId: (threadId: string, runId: string | null) => void;
  setSessionState: (threadId: string, state: AgentEngineState) => void;
  settleToolActivity: (threadId: string, toolCallId: string, outcome: ToolActivityOutcome) => void;
}

/** AgentThreadsStore is the store's whole value: the {@link AgentThreadsState} and its actions. */
export type AgentThreadsStore = AgentThreadsActions & AgentThreadsState;

/**
 * AgentThreadsStoreApi is the vanilla store {@link createAgentThreadsStore} builds, the
 * object an `AgentThreadsEngine` writes and a surface reads with narrow selectors.
 */
export type AgentThreadsStoreApi = ReturnType<typeof createAgentThreadsStore>;

/** idleThread is a freshly-created chat: no run, awaiting input, empty transcript. */
const idleThread = (runId: string | null): ThreadState => ({
  pendingConfirmation: null,
  runId,
  state: "awaiting_input",
  transcript: [],
});

/**
 * heldThread reads the thread `threads` holds under `threadId` as an entry of its own, or
 * undefined. A thread id is a string a URL or a caller spells, and every object answers
 * `constructor`, `toString` and their kin through its prototype, so a plain read would take an
 * inherited member for a thread that exists.
 */
const heldThread = (
  threads: Record<string, ThreadState>,
  threadId: string,
): ThreadState | undefined => (Object.hasOwn(threads, threadId) ? threads[threadId] : undefined);

/**
 * updateThread returns a new threads map with transform applied to one thread,
 * leaving the rest untouched. A missing thread is returned unchanged so a late
 * session callback after a tab closed is a no-op rather than a crash.
 */
const updateThread = (
  threads: Record<string, ThreadState>,
  threadId: string,
  transform: (thread: ThreadState) => ThreadState,
): Record<string, ThreadState> => {
  const thread = heldThread(threads, threadId);
  if (!thread) {
    return threads;
  }

  return { ...threads, [threadId]: transform(thread) };
};

const initialState: AgentThreadsState = {
  activeId: null,
  activeTabId: null,
  order: [],
  threads: {},
};

/**
 * createAgentThreadsStore builds the per-mount vanilla store for the studio's
 * chats. `AgentThreadsEngine` writes it, and builds one when its host passes none;
 * the tab strip and the prompt panel read it with narrow selectors, so a
 * high-frequency token update re-renders only the components that select the
 * changing thread.
 *
 * It is one literal on purpose: every action is a transition over the one `set`
 * this closure holds, each a few lines that name a transcript rule, so a split
 * by concern would pass `set` between modules and move no decision out.
 */
export const createAgentThreadsStore = () =>
  createStore<AgentThreadsStore>((set) => ({
    ...initialState,

    addCopilotTab: (threadId) =>
      set((current) => {
        if (heldThread(current.threads, threadId)) {
          return current;
        }

        return {
          activeId: threadId,
          activeTabId: threadId,
          order: [...current.order, threadId],
          threads: { ...current.threads, [threadId]: idleThread(null) },
        };
      }),

    answerQuestion: (threadId, entryId, label) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The shared helper never re-settles: a double click races the send,
          // and the first answer is the one that was sent.
          transcript: answerQuestionEntry(thread.transcript, entryId, label),
        })),
      })),

    appendAssistantDelta: (threadId, delta) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          transcript: accumulateAssistant(thread.transcript, delta),
        })),
      })),

    appendChecksUnmet: (threadId, unmet) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // A warning, not an error: the run answered and is still healthy, but
          // the workspace does not back part of what the answer claims. The
          // shared helper drops an empty list, so a stray empty event renders
          // nothing rather than an empty orange box.
          transcript: appendWarningEntry(thread.transcript, unmet),
        })),
      })),

    appendError: (threadId, message) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The failure is a turn in the conversation, not a transient banner:
          // appended as its own error entry so it renders in the assistant's lane
          // and survives in the history as the reply to the turn that failed.
          transcript: appendErrorEntry(thread.transcript, message),
        })),
      })),

    appendQuestion: (threadId, question) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The shared helper is idempotent by call id, so a replayed frame
          // emitting the same asking call twice appends no duplicate card.
          transcript: appendQuestionEntry(thread.transcript, question),
        })),
      })),

    appendSuggestions: (threadId, suggestions) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The shared helper is idempotent by entry id (a replayed settle
          // appends no duplicate card), drops an empty batch, and settles any
          // prior open batch, whose candidates a regenerate replaced.
          transcript: appendSuggestionsEntry(thread.transcript, suggestions),
        })),
      })),

    appendToolActivity: (threadId, activity) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The shared helper is idempotent by call id, so a re-render or a
          // replayed frame emitting the same call twice appends no duplicate row.
          transcript: appendActivityEntry(thread.transcript, activity),
        })),
      })),

    appendUserMessage: (threadId, content) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // Any user message settles the open question AND suggestions cards
          // first: whether the user tapped an option/row (already settled, a
          // no-op here) or typed their own words, the reply supersedes the
          // buttons and they go inert.
          transcript: appendUserEntry(
            settleOpenSuggestionEntries(settleOpenQuestionEntries(thread.transcript)),
            content,
          ),
        })),
      })),

    chooseSuggestion: (threadId, entryId, seed) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The shared helper never re-settles: a double click races the staging
          // chain, and the first pick is the one that ran.
          transcript: chooseSuggestionEntry(thread.transcript, entryId, seed),
        })),
      })),

    clearPendingConfirmation: (threadId) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          pendingConfirmation: null,
        })),
      })),

    closeCopilotTab: (threadId) =>
      set((current) => {
        // Refuse to close either sticky pseudo-tab: search is always on the strip, and the
        // withheld tab is the landing surface for a viewer without the entitlement. Neither
        // lives in the threads map and neither has a close affordance, so a stray dispatch is
        // a no-op rather than a state mutation.
        if (threadId === SEARCH_TAB_ID || threadId === WITHHELD_TAB_ID) {
          return current;
        }

        const order = current.order.filter((id) => id !== threadId);
        const { [threadId]: _closed, ...threads } = current.threads;
        // Re-point the active AI thread to a neighbour when the active one closed.
        const activeId = current.activeId === threadId ? (order.at(-1) ?? null) : current.activeId;
        // Re-point the active tab too: closing the AI tab the panel was showing
        // falls back to the neighbour, then to the search pseudo-tab when no AI
        // tabs remain.
        const activeTabId =
          current.activeTabId === threadId ? (activeId ?? SEARCH_TAB_ID) : current.activeTabId;

        return { activeId, activeTabId, order, threads };
      }),

    closeThread: (threadId) =>
      set((current) => {
        const order = current.order.filter((id) => id !== threadId);
        const { [threadId]: _closed, ...threads } = current.threads;
        // Re-point the active thread to a neighbour when the active one closed.
        const activeId = current.activeId === threadId ? (order.at(-1) ?? null) : current.activeId;
        const activeTabId =
          current.activeTabId === threadId ? (activeId ?? SEARCH_TAB_ID) : current.activeTabId;

        return { activeId, activeTabId, order, threads };
      }),

    createThread: (threadId, runId = null) =>
      set((current) => {
        if (heldThread(current.threads, threadId)) {
          return current;
        }

        return {
          activeId: threadId,
          order: [...current.order, threadId],
          threads: { ...current.threads, [threadId]: idleThread(runId) },
        };
      }),

    setActive: (threadId) =>
      set((current) => (heldThread(current.threads, threadId) ? { activeId: threadId } : current)),

    setActiveTab: (tabId) =>
      set((current) => {
        if (tabId === SEARCH_TAB_ID) {
          return { activeTabId: SEARCH_TAB_ID };
        }

        if (tabId === WITHHELD_TAB_ID) {
          return { activeTabId: WITHHELD_TAB_ID };
        }

        // An unknown AI thread id is rejected so a stale URL or a race cannot
        // point the panel at a missing thread.
        if (!heldThread(current.threads, tabId)) {
          return current;
        }

        return { activeId: tabId, activeTabId: tabId };
      }),

    // The run's own index rides onto the settled turn, so a rating on it names the
    // message the backend will see rather than the position it happens to occupy in
    // this browser's transcript, which a reload mid-run resets to zero.
    setAssistantMessage: (threadId, content, messageIndex) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          transcript: replaceAssistant(thread.transcript, content, messageIndex),
        })),
      })),

    setPendingConfirmation: (threadId, confirmation) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          pendingConfirmation: confirmation,
        })),
      })),

    setRunId: (threadId, runId) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({ ...thread, runId })),
      })),

    setSessionState: (threadId, state) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({ ...thread, state })),
      })),

    settleToolActivity: (threadId, toolCallId, outcome) =>
      set((current) => ({
        threads: updateThread(current.threads, threadId, (thread) => ({
          ...thread,
          // The shared helper settles the latest running row for the id, appends
          // an already-settled row for a server tool the host saw no call for,
          // and never re-settles a terminal row.
          transcript: settleActivityEntry(thread.transcript, toolCallId, outcome),
        })),
      })),
  }));

/**
 * selectAgentDriving is true while any conversation reads `running`: from the
 * moment its message is sent, which is before a first message's run exists,
 * until its turn settles. It is the single derived flag the studio reads to
 * lock every human interaction surface and dim the workspace: the agent and a
 * clicking human share one bus + tool context, so the lock cannot be a
 * bus-capability gate (that would block the agent too) and must live at the UI
 * layer keyed off this run state. Reads the order array once and
 * short-circuits on the first running thread.
 */
export const selectAgentDriving = (state: AgentThreadsState): boolean =>
  state.order.some((id) => state.threads[id]?.state === "running");
