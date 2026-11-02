import {
  type AgentDraftWarning,
  type AgentEngineState,
  type AgentErrorCopy,
  type AgentObserver,
  boundedInputJson,
  resolveAgentError,
  type ToolActivityOutcome,
} from "@mountaya/elements/agent";

/**
 * TranscriptWriter is the store surface one conversation's session writes through: the
 * streamed and settled assistant text, the run id, the lifecycle state, the tool activity rows
 * and the error turns.
 *
 * Unkeyed, the way `ConversationWriter` is: a multi-chat surface binds one writer per thread
 * and a single-conversation surface binds its store directly, so which conversation is written
 * stays with the caller and never enters this module. The two optional members are the writes
 * only one surface renders: the co-pilot draws a checks-unmet warning row, and the video
 * director draws a live activity line.
 */
interface TranscriptWriter {
  readonly appendAssistantDelta: (delta: string) => void;
  readonly appendChecksUnmet?: ((unmet: readonly string[]) => void) | undefined;
  readonly appendError: (message: string) => void;
  readonly appendToolActivity: (activity: {
    input: string | null;
    name: string;
    toolCallId: string;
  }) => void;
  readonly setActiveTool?: ((summary: string | null) => void) | undefined;
  readonly setAssistantMessage: (content: string, messageIndex?: number) => void;
  readonly setRunId: (runId: string | null) => void;
  readonly setSessionState: (state: AgentEngineState) => void;
  readonly settleToolActivity: (toolCallId: string, outcome: ToolActivityOutcome) => void;
}

/**
 * TranscriptObserverConfig is what {@link transcriptObserver} maps a session onto: the writer,
 * and the two reads a run error is resolved with.
 *
 * Both reads are functions, called when an error arrives rather than when the observer is
 * built, so a locale change reaches a run that is already streaming and the draft warning
 * describes the workspace as it is when the run ends.
 */
interface TranscriptObserverConfig {
  /**
   * The unsaved-work annexe a budget line carries, or omitted by a surface that can never arm
   * an edit, which then warns about nothing.
   */
  readonly draftWarning?: (() => AgentDraftWarning) | undefined;
  /** The localized copy a terminal run error resolves onto, through `resolveAgentError`. */
  readonly errorCopy: () => AgentErrorCopy;
  readonly writer: TranscriptWriter;
}

/**
 * transcriptObserver maps a session's observer onto a conversation's transcript: every streamed
 * token, settled message, run id, lifecycle state, tool call and tool settle lands through the
 * writer, and a run error lands as the localized turn `resolveAgentError` chooses.
 *
 * It is the half both of the studio's conversations share, and held apart the two drift: the
 * co-pilot and the video director render one transcript component, so a tool row recorded with a
 * different input bound, or an error phrased by a different rule, reads as two products. What
 * differs between them (the edit locks, the question and suggestion cards, the URL mirror) is
 * each engine's own, and it layers those over the observer this returns rather than threading
 * them through here.
 *
 * A tool call records its input through `boundedInputJson`, so a pathological input costs the
 * row a truncated preview rather than the transcript its responsiveness. The optional writer
 * members map to the optional observer callbacks one for one: a writer without
 * `appendChecksUnmet` leaves `onChecksUnmet` unset, and the session then reports nothing there.
 */
export const transcriptObserver = (config: TranscriptObserverConfig): AgentObserver => {
  const { draftWarning, errorCopy, writer } = config;

  return {
    onChecksUnmet: writer.appendChecksUnmet,
    onError: (message, code) =>
      writer.appendError(resolveAgentError(message, code, errorCopy(), draftWarning?.())),
    onMessage: writer.setAssistantMessage,
    onMessageDelta: writer.appendAssistantDelta,
    onRunId: writer.setRunId,
    onStateChange: writer.setSessionState,
    onToolActivity: writer.setActiveTool,
    onToolCall: (name, input, toolCallId) =>
      writer.appendToolActivity({ input: boundedInputJson(input), name, toolCallId }),
    onToolResult: writer.settleToolActivity,
  };
};
