/**
 * `@mountaya/elements/agent`: driving a co-pilot run, and the conversation it produces.
 *
 * A run is a LIVE CONNECTION: the engine opens a stream, keeps it open, resumes it after a
 * drop, folds every frame into a conversation, dispatches the tool calls that arrive on it, and
 * tears the whole thing down. What this entry publishes is that lifecycle plus the shapes it
 * speaks in: the transcript model, the fault taxonomy, the tool-result payload, the error
 * codes a refusal carries, and a scripted transport for driving one without a server.
 *
 * **Opt-in, and the root barrel does not mirror it.** A consumer drawing a map opens no
 * stream, and an entry that holds a reconnection loop and a run lifecycle is not something an
 * elevation chart should carry. Like `./collab`, its seam is a TRANSPORT rather than a value,
 * so a consumer who never installs `@mountaya/client` has nothing to hand it: the root staying
 * clear of this is what keeps that a choice.
 *
 * **Renderer-free.** Nothing here draws: a conversation is a value, a run is a state machine
 * over frames, and the surfaces that show either are a binding's. `stickToBottom` is the one
 * that looks like an exception and is not: it decides whether a transcript should follow its
 * tail from three numbers, and a binding supplies the numbers from whatever it is scrolling.
 *
 * It names no framework, which is what makes it the entry a Dart, Swift or Kotlin port
 * reimplements rather than binds to.
 */

export type {
  AgentEngineConfig,
  AgentEngineState,
  AgentObserver,
  AgentStreamPosition,
  ServerToolConfirmation,
  ToolActivityOutcome,
} from "./engines/session.js";
export { AgentEngine } from "./engines/session.js";
export {
  type AgentBudgetCopy,
  type AgentDraftWarning,
  type AgentErrorCopy,
  resolveAgentError,
} from "./rules/agentError.js";
export { boundedInputJson, MAX_TOOL_INPUT_CHARS } from "./rules/boundedInputJson.js";
export {
  type ActivityEntry,
  type ActivityStatus,
  type AssistantTurn,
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
  type MessageEntry,
  mintEntryId,
  type PendingConfirmation,
  type QuestionEntry,
  type QuestionOption,
  replaceAssistant,
  type SuggestionCardCandidate,
  type SuggestionsEntry,
  settleActivityEntry,
  settleOpenQuestionEntries,
  settleOpenSuggestionEntries,
  type TranscriptEntry,
  type TranscriptRole,
  type WarningEntry,
} from "./rules/conversation.js";
export {
  type ConversationFaultCopy,
  type ConversationFaults,
  type ConversationFaultsConfig,
  type ConversationWriter,
  createConversationFaults,
} from "./rules/conversationFaults.js";
export {
  type ConversationHost,
  type ConversationHostConfig,
  createConversationHost,
} from "./rules/conversationHost.js";
/**
 * The seams the loop is driven through.
 *
 * A host implements these and gets the run lifecycle, the confirmation gate and the
 * transcript without this package ever naming their tools. `@mountaya/studio` satisfies them
 * structurally (its bus IS a `ToolDispatcher` by having the right shape, not by importing
 * one), which is what lets the studio depend on the elements rather than the reverse.
 */
export type {
  AgentToolContext,
  RecoveryLookup,
  StateDelta,
  ToolDispatcher,
  ToolDispatchResult,
  ToolManifestEntry,
} from "./rules/dispatcher.js";
export { toWireErrorCode } from "./rules/errorCodes.js";
export {
  type AgentScriptedTransport,
  createAgentScriptedTransport,
} from "./rules/scriptedTransport.js";
export {
  isPinnedToBottom,
  type ScrollViewportGeometry,
  STICK_TO_BOTTOM_THRESHOLD_PX,
} from "./rules/stickToBottom.js";
export type { ToolResultPayload } from "./rules/toolResultPayload.js";
export { buildToolResultPayload, MAX_TOOL_RESULT_DATA_BYTES } from "./rules/toolResultPayload.js";
