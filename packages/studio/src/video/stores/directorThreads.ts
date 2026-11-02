import { createStore, type StoreApi } from "zustand/vanilla";

import type { AgentEngineState, ToolActivityOutcome } from "@mountaya/elements/agent";
import {
  accumulateAssistant,
  appendActivityEntry,
  appendErrorEntry,
  appendUserEntry,
  type ConversationState,
  replaceAssistant,
  settleActivityEntry,
  type TranscriptEntry,
} from "@mountaya/elements/agent";

/**
 * VideoDirectorState is the in-wizard director's single conversation: its run id
 * (null until a run opens), the run lifecycle the chat renders against, the
 * role-structured transcript (the SAME entry grammar the studio co-pilot carries:
 * spoken turns, error turns, and permanent tool-activity rows, so the shared
 * ChatTranscript renders both surfaces), and the latest tool action summary (null
 * between tool calls) that feeds the directing indicator's live line. Unlike the
 * studio's multi-chat surface this holds exactly one conversation (the wizard
 * hosts a single director session), so there is no tab order, active id, or
 * pseudo-tab here. Errors are transcript turns, not a separate field, so a
 * failure stays in the history as the reply to the turn that failed.
 */
export interface VideoDirectorState extends ConversationState<TranscriptEntry> {
  activeTool: string | null;
}

/**
 * VideoDirectorActions mutate the single director conversation. `DirectorChatEngine`
 * (the only writer) calls these as the session it owns reports run ids, state
 * transitions, streamed/settled text, tool calls, and failures; the chat only
 * reads. appendUserMessage appends an instruction and clears the prior turn's
 * tool summary; appendAssistantDelta accumulates streamed tokens under one entry;
 * setAssistantMessage settles the running turn's full text; appendError appends a
 * localized failure as its own turn; appendToolActivity / settleToolActivity
 * record and settle the permanent per-action rows (the shared helpers, so the
 * semantics match the co-pilot's exactly); setActiveTool labels the directing
 * indicator; setSessionState mirrors the session lifecycle (clearing the tool
 * summary when the turn yields the camera back); setRunId persists the opened
 * run; stopRun parks the conversation back on awaiting_input WITHOUT touching the
 * transcript (a Stop is the user's deliberate choice: nothing the run did may
 * flash and vanish); reset returns the store to idle for a fresh mount only.
 */
export interface VideoDirectorActions {
  appendAssistantDelta: (delta: string) => void;
  appendError: (message: string) => void;
  appendToolActivity: (activity: {
    input: string | null;
    name: string;
    toolCallId: string;
  }) => void;
  appendUserMessage: (content: string) => void;
  reset: () => void;
  setActiveTool: (summary: string | null) => void;
  setAssistantMessage: (content: string) => void;
  setRunId: (runId: string | null) => void;
  setSessionState: (state: AgentEngineState) => void;
  settleToolActivity: (toolCallId: string, outcome: ToolActivityOutcome) => void;
  stopRun: () => void;
}

/**
 * VideoDirectorStore is the in-wizard director's conversation: its state and the actions
 * `DirectorChatEngine` writes it through.
 */
export type VideoDirectorStore = VideoDirectorActions & VideoDirectorState;

/** VideoDirectorStoreApi is the vanilla store {@link createVideoDirectorStore} builds. */
export type VideoDirectorStoreApi = StoreApi<VideoDirectorStore>;

/** initialState is the idle director: no run, awaiting input, empty transcript. */
const initialState: VideoDirectorState = {
  activeTool: null,
  runId: null,
  state: "awaiting_input",
  transcript: [],
};

/**
 * createVideoDirectorStore builds the per-mount vanilla store for the in-wizard
 * director's single conversation. `DirectorChatEngine` writes it, and builds one when
 * its host passes none; the chat and the directing indicator read it with narrow
 * selectors, so a high-frequency token update re-renders only the components that
 * select the changing field.
 */
export const createVideoDirectorStore = (): VideoDirectorStoreApi =>
  createStore<VideoDirectorStore>((set) => ({
    ...initialState,

    appendAssistantDelta: (delta) =>
      set((current) => ({ transcript: accumulateAssistant(current.transcript, delta) })),

    appendError: (message) =>
      set((current) => ({
        // The failure is a turn in the conversation, not a transient banner:
        // appended as its own error entry so it renders in the assistant's lane
        // and survives in the history as the reply to the turn that failed.
        transcript: appendErrorEntry(current.transcript, message),
      })),

    appendToolActivity: (activity) =>
      set((current) => ({
        // The shared helper is idempotent by call id, so a replayed frame emitting
        // the same call twice appends no duplicate row.
        transcript: appendActivityEntry(current.transcript, activity),
      })),

    appendUserMessage: (content) =>
      set((current) => ({
        // A fresh instruction clears the prior turn's tool summary so the activity
        // line starts the new run from the generic "directing" copy rather than
        // echoing the last camera verb the previous turn ran.
        activeTool: null,
        transcript: appendUserEntry(current.transcript, content),
      })),

    reset: () => set(initialState),

    setActiveTool: (summary) => set({ activeTool: summary }),

    setAssistantMessage: (content) =>
      set((current) => ({ transcript: replaceAssistant(current.transcript, content) })),

    setRunId: (runId) => set({ runId }),

    setSessionState: (state) =>
      set((current) => ({
        // A run that leaves `running` has yielded the camera back to the user, so
        // the activity line's tool summary applies to nothing: clear it here so the
        // line clears in the same transition the directing flag falls. A run that
        // enters `running` keeps the current summary.
        activeTool: state === "running" ? current.activeTool : null,
        state,
      })),

    settleToolActivity: (toolCallId, outcome) =>
      set((current) => ({
        // The shared helper settles the latest running row for the id, appends an
        // already-settled row for a server tool the host saw no call for, and
        // never re-settles a terminal row.
        transcript: settleActivityEntry(current.transcript, toolCallId, outcome),
      })),

    stopRun: () =>
      set({
        // A Stop parks the conversation for the next instruction; the transcript
        // stays: nothing the run did may flash and vanish.
        activeTool: null,
        runId: null,
        state: "awaiting_input",
      }),
  }));

/**
 * selectDirecting is true while the director's run is streaming a turn (`state`
 * is `running`). It is the single derived flag the wizard reads to disable the
 * mode cards, the preview scrubber, and the footer Next, and to show the
 * wizard-scoped directing indicator. The director and a clicking human share one
 * Camera Plan, so the lock cannot be a bus-capability gate (that would block the
 * director too) and lives at the wizard UI layer keyed off this run state. Unlike
 * the studio's global agent-driving flag it never reaches ctx.ui, so it never
 * trips the app-shell inert lock that would freeze the wizard itself.
 */
export const selectDirecting = (state: VideoDirectorState): boolean => state.state === "running";
