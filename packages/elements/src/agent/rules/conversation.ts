import { localId } from "../../rules/uuid.js";
import type { AgentEngineState, ToolActivityOutcome } from "../engines/session.js";

/**
 * ConversationState is the reactive core an AI conversation renders against: its
 * run id (null until a run opens), the run lifecycle the surface renders against,
 * and the role-structured transcript. The transcript entry type is a parameter so
 * a surface can carry its own turn shape (a chat that records tool actions as
 * their own rows, or one that holds only spoken turns) while sharing the run id,
 * lifecycle and transcript spine and the streaming helpers that grow it.
 */
export interface ConversationState<E> {
  runId: string | null;
  state: AgentEngineState;
  transcript: E[];
}

/**
 * TranscriptRole tags a transcript entry as the user's message, the assistant's
 * reply, an assistant-side error, an agent tool action, or an assistant-side
 * warning, so a chat surface renders each turn with its own role styling rather
 * than one concatenated string. An error turn renders as an inline alert in the
 * assistant's lane: the failure reads as the reply to that turn and stays in the
 * conversation's history rather than a transient banner. An activity turn is a
 * permanent, collapsible row for one tool action, so nothing the run did flashes
 * and vanishes. A warning turn is informational and non-terminal: the run is
 * still healthy, but something about the reply above it deserves the user's
 * scepticism, and rendering it as an error would claim a failure that did not
 * happen. A question turn is the assistant asking the user to pick between
 * options, rendered as buttons instead of prose the user must answer by typing.
 * A suggestions turn is a generated route-candidate batch rendered as an
 * interactive list (the conversation's own suggestions panel), where hovering a
 * row previews its route on the map and picking one stages it for editing.
 */
export type TranscriptRole =
  | "activity"
  | "assistant"
  | "error"
  | "question"
  | "suggestions"
  | "user"
  | "warning";

/**
 * ActivityStatus is the lifecycle of a tool-action row: `running` from the moment
 * the call is emitted, then one of `ok` / `error` / `abandoned` once it settles.
 * The row's status icon reads off this.
 */
export type ActivityStatus = "abandoned" | "error" | "ok" | "running";

/**
 * MessageEntry is a spoken turn (the user's message, the assistant's reply, or an
 * assistant-side error), carrying a stable id (a render key that survives token
 * accumulation, since the running assistant entry is rebuilt as tokens arrive) and
 * the text said in that turn. Assistant entries accumulate streamed tokens under
 * one id; user and error entries are appended whole.
 */
export interface MessageEntry {
  content: string;
  id: string;
  /**
   * The reply's zero-based position among the run's assistant messages, as the run
   * itself reported it, so a rating on this turn names the message the API will
   * see.
   *
   * Present on assistant turns the run numbered, absent on every other role and on a
   * reply from a gateway that sends no index: a reader falls back to counting the
   * replies it holds for those. That fallback is why the field is worth carrying at
   * all: counting locally is right until a reload mid-run, which rebuilds no
   * transcript, so the count restarts at zero while the conversation is already
   * several answers in.
   */
  messageIndex?: number | undefined;
  role: "assistant" | "error" | "user";
}

/**
 * ActivityEntry is a permanent transcript row for one agent tool action, keyed by
 * the tool call id (the stable render key), sitting at the action's chronological
 * position. It starts `running` and settles in place: `name` is the tool called,
 * `input` the bounded pretty-printed JSON captured at append (null when it could
 * not be serialized), `label` the settled human summary, and `error` the failure
 * text. A server tool the host saw no call for is appended already-settled, so its
 * `name`/`input` are null.
 */
export interface ActivityEntry {
  /**
   * Why an abandoned action was given up on. `timeout` means nothing came back
   * within the run's window, which usually means this browser went away or the tool
   * hung; `closed` means the run was stopped while the action was still outstanding,
   * which is the user's own doing and not a fault. Null on every other status.
   */
  abandonedReason: "timeout" | "closed" | null;
  error: string | null;
  id: string;
  /**
   * What the run will try about this failure, from the tool's playbook entry.
   * Null when the tool succeeded, or when the playbook has nothing for that
   * (tool, code) pair. It turns a silent retry into something the user can see the
   * shape of, which is the difference between the co-pilot looking stuck and
   * looking like it is working.
   */
  recovery: string | null;
  input: string | null;
  label: string | null;
  name: string | null;
  role: "activity";
  status: ActivityStatus;
}

/**
 * WarningEntry is an informational transcript row: the run answered, and the
 * workspace does not back part of what the answer claims. It carries the authored
 * criterion sentences verbatim: they were written for the user, and the row's
 * job is to hand them over, not to summarize them. Appended whole, never settled
 * or amended: the settle machinery is for tool actions, and a shortfall the run
 * publishes once is a fact about that moment.
 */
export interface WarningEntry {
  id: string;
  lines: readonly string[];
  role: "warning";
}

/**
 * QuestionOption is one selectable answer on a question card: the label the
 * user taps (which becomes their reply verbatim) and an optional one-line
 * description of what picking it means.
 *
 * A question answer is text, so an option stands for nothing the app can act on
 * beyond the words. Route candidates therefore belong to SuggestionsEntry, whose
 * options are real staged candidates the host reads off the live session: they
 * carry metrics that are true rather than retyped, and picking one stages the
 * route instead of only saying its name.
 */
export interface QuestionOption {
  description: string | null;
  label: string;
}

/**
 * QuestionEntry is a structured question the assistant asked: the question with
 * its options rendered as buttons, keyed by the asking tool call's id (the
 * stable render key, and what dedups a replayed frame). `selected` is null
 * while the question is open; it settles to the picked label when the user taps
 * an option, or stays null when they answer in their own words instead. Either
 * way the card goes inert, because an already-answered question that still
 * offers buttons invites a second answer the run is not waiting for.
 */
export interface QuestionEntry {
  id: string;
  options: readonly QuestionOption[];
  question: string;
  role: "question";
  selected: string | null;
  settled: boolean;
}

/**
 * SuggestionCardCandidate is one generated route option on a suggestions card:
 * the seed that names it in the live suggest session (the handle every dispatch,
 * preview and pick, uses), the distinct color its map line and row swatch share,
 * and the raw metrics the row renders in the reader's units. Snapshotted from the
 * session at append so the card keeps rendering after the session moves on; raw
 * meters/seconds, never formatted strings, because unit formatting is the
 * reader's preference.
 */
export interface SuggestionCardCandidate {
  ascentMeters: number;
  color: string;
  distanceMeters: number;
  durationSeconds: number;
  seed: number;
}

/**
 * SuggestionsEntry is a generated route-candidate batch rendered as an
 * interactive list in the conversation: the chat's own suggestions panel. It is
 * appended by the host when the run's generate settles (host-owned chat state,
 * like the message bubbles), keyed off the generating tool call's id so a
 * replayed frame dedups. `chosenSeed` is null while the card is open; it settles
 * to the picked candidate's seed when the user taps a row, or stays null when
 * the batch is superseded (a typed reply, a regenerate). Either way the card
 * goes inert, because an already-decided batch that still offers rows invites a
 * pick nothing is waiting for.
 */
export interface SuggestionsEntry {
  candidates: readonly SuggestionCardCandidate[];
  chosenSeed: number | null;
  id: string;
  role: "suggestions";
  settled: boolean;
}

/**
 * TranscriptEntry is one turn in a chat's conversation: a spoken message
 * ({@link MessageEntry}), an agent tool action ({@link ActivityEntry}), an
 * informational warning ({@link WarningEntry}), a structured question
 * ({@link QuestionEntry}), or a route-candidate batch
 * ({@link SuggestionsEntry}), discriminated on `role` so a surface renders each
 * in its own lane. The studio co-pilot's threads and the video wizard's director
 * both carry exactly this shape, so the shared transcript renders either
 * surface's turns.
 */
export type TranscriptEntry =
  | ActivityEntry
  | MessageEntry
  | QuestionEntry
  | SuggestionsEntry
  | WarningEntry;

/**
 * appendQuestionEntry appends one structured question as an open card keyed by
 * its tool call id. A re-render or a replayed frame can emit the same call
 * twice; the id keys the card, so a second append for a known id returns the
 * transcript unchanged. A question with no options appends nothing: it would
 * render a card the user cannot answer.
 */
export const appendQuestionEntry = <T extends readonly TranscriptEntry[]>(
  transcript: T,
  question: {
    options: readonly QuestionOption[];
    question: string;
    toolCallId: string;
  },
): T | TranscriptEntry[] => {
  if (question.options.length === 0) {
    return transcript;
  }
  if (transcript.some((entry) => entry.id === question.toolCallId)) {
    return transcript;
  }

  return [
    ...transcript,
    {
      id: question.toolCallId,
      options: question.options,
      question: question.question,
      role: "question",
      selected: null,
      settled: false,
    },
  ];
};

/**
 * answerQuestionEntry settles the question card carrying the entry id with the
 * label the user picked. A card that already settled is never re-settled: a
 * double click races the send, and the first answer is the one that was sent.
 */
export const answerQuestionEntry = (
  transcript: readonly TranscriptEntry[],
  entryId: string,
  label: string,
): TranscriptEntry[] =>
  transcript.map((entry) =>
    entry.role === "question" && entry.id === entryId && !entry.settled
      ? { ...entry, selected: label, settled: true }
      : entry,
  );

/**
 * settleOpenQuestionEntries settles every still-open question card with no
 * pick. Called when the user answers in their own words: the reply supersedes
 * the buttons, so they go inert without any option marked as chosen.
 */
export const settleOpenQuestionEntries = <T extends readonly TranscriptEntry[]>(
  transcript: T,
): T | TranscriptEntry[] => {
  if (!transcript.some((entry) => entry.role === "question" && !entry.settled)) {
    return transcript;
  }

  return transcript.map((entry) =>
    entry.role === "question" && !entry.settled ? { ...entry, settled: true } : entry,
  );
};

/**
 * appendSuggestionsEntry appends one route-candidate batch as an open card keyed
 * off the generating tool call's id. A re-render or a replayed frame can emit
 * the same settle twice; the id keys the card, so a second append for a known id
 * returns the transcript unchanged. A batch with no candidates appends nothing:
 * it would render a card with nothing to pick. A fresh batch supersedes any
 * still-open one (a regenerate replaced those candidates in the live session),
 * so prior open suggestions cards settle inert in the same write.
 */
export const appendSuggestionsEntry = <T extends readonly TranscriptEntry[]>(
  transcript: T,
  suggestions: {
    candidates: readonly SuggestionCardCandidate[];
    entryId: string;
  },
): T | TranscriptEntry[] => {
  if (suggestions.candidates.length === 0) {
    return transcript;
  }
  if (transcript.some((entry) => entry.id === suggestions.entryId)) {
    return transcript;
  }

  return [
    ...settleOpenSuggestionEntries(transcript),
    {
      candidates: suggestions.candidates,
      chosenSeed: null,
      id: suggestions.entryId,
      role: "suggestions",
      settled: false,
    },
  ];
};

/**
 * chooseSuggestionEntry settles the suggestions card carrying the entry id with
 * the seed the user picked. A card that already settled is never re-settled: a
 * double click races the staging chain, and the first pick is the one that ran.
 */
export const chooseSuggestionEntry = (
  transcript: readonly TranscriptEntry[],
  entryId: string,
  seed: number,
): TranscriptEntry[] =>
  transcript.map((entry) =>
    entry.role === "suggestions" && entry.id === entryId && !entry.settled
      ? { ...entry, chosenSeed: seed, settled: true }
      : entry,
  );

/**
 * settleOpenSuggestionEntries settles every still-open suggestions card with no
 * pick. Called when the user replies in their own words (the reply supersedes
 * the rows, and the run may be about to regenerate) and by a fresh batch's append:
 * both leave the old card inert without any candidate marked as chosen.
 */
export const settleOpenSuggestionEntries = <T extends readonly TranscriptEntry[]>(
  transcript: T,
): T | TranscriptEntry[] => {
  if (!transcript.some((entry) => entry.role === "suggestions" && !entry.settled)) {
    return transcript;
  }

  return transcript.map((entry) =>
    entry.role === "suggestions" && !entry.settled ? { ...entry, settled: true } : entry,
  );
};

/**
 * appendWarningEntry appends one informational warning row. Empty lines append
 * nothing: a warning with nothing to say would render an empty orange box, which
 * reads as a rendering bug rather than information.
 */
export const appendWarningEntry = <T extends readonly TranscriptEntry[]>(
  transcript: T,
  lines: readonly string[],
): T | TranscriptEntry[] => {
  if (lines.length === 0) {
    return transcript;
  }

  return [...transcript, { id: mintEntryId(), lines, role: "warning" }];
};

/**
 * appendErrorEntry appends one error row carrying a message already resolved for
 * display. Resolving the copy is the caller's job (the same fault reads
 * differently depending on which surface it landed on), so this only owns the
 * entry's shape.
 *
 * It exists so every entry kind is minted in this module. The two spoken kinds
 * would otherwise be hand-rolled at each call site, which is how an entry ends up
 * with a subtly different shape depending on where it was built.
 */
export const appendErrorEntry = <E extends { id: string; role: string }>(
  transcript: readonly E[],
  message: string,
): (E | { content: string; id: string; role: "error" })[] => [
  ...transcript,
  { content: message, id: mintEntryId(), role: "error" },
];

/**
 * appendUserEntry appends one turn the user spoke. It is the counterpart to
 * {@link appendErrorEntry} and exists for the same reason: the entry's shape is
 * minted in one place.
 *
 * Note it does NOT settle open question or suggestion cards. Whether a new user
 * turn closes what the run was still asking about is a per-surface product rule
 * (the co-pilot settles them, the video director has none), so it stays with the
 * caller rather than being buried in an append.
 */
export const appendUserEntry = <E extends { id: string; role: string }>(
  transcript: readonly E[],
  content: string,
): (E | { content: string; id: string; role: "user" })[] => [
  ...transcript,
  { content, id: mintEntryId(), role: "user" },
];

/**
 * PendingConfirmation is a destructive tool a run is waiting on the user to
 * approve or deny, surfaced as an in-chat confirmation card instead of a modal so
 * a chat surface never raises a fullscreen dialog while it works. `name` is the
 * tool the gateway (a server tool) or the bus (a client tool) named; `summary` is
 * the human description of what it does when one was supplied, else null (the
 * card shows the title alone).
 */
export interface PendingConfirmation {
  name: string;
  summary: string | null;
}

/**
 * appendActivityEntry appends one tool action as a permanent running row keyed by
 * its call id. A re-render or a replayed frame can emit the same call twice; the
 * call id keys the row, so a second append for a known id returns the transcript
 * unchanged rather than a duplicate row. Shared by the co-pilot threads store and
 * the director store so both record actions with identical semantics.
 */
export const appendActivityEntry = <T extends readonly TranscriptEntry[]>(
  transcript: T,
  activity: { input: string | null; name: string; toolCallId: string },
): T | TranscriptEntry[] => {
  if (transcript.some((entry) => entry.id === activity.toolCallId)) {
    return transcript;
  }

  return [
    ...transcript,
    {
      abandonedReason: null,
      error: null,
      id: activity.toolCallId,
      input: activity.input,
      label: null,
      name: activity.name,
      recovery: null,
      role: "activity",
      status: "running",
    },
  ];
};

/**
 * settleActivityEntry settles the running activity row carrying the call id in
 * place with the tool's outcome. It searches from the end (the settling row is
 * the most recently appended one, so a run reusing an id across turns settles the
 * latest first); an id with no running row (a server tool's, which emits no call
 * event, or a call the stream marks settled, whose `tool-call` frame the engine
 * drops) is appended already settled carrying just the outcome; and a terminal row is
 * never re-settled: a stray second settle (a double result/close race, or a
 * replayed frame) returns the transcript unchanged rather than flipping an
 * already-settled row. Shared by both chat stores so the settle semantics never
 * drift.
 */
export const settleActivityEntry = <T extends readonly TranscriptEntry[]>(
  transcript: T,
  toolCallId: string,
  outcome: ToolActivityOutcome,
): T | TranscriptEntry[] => {
  // A call id carried by a QUESTION card settles nothing and appends nothing:
  // the card is that call's whole representation, and the fallback below would
  // otherwise append a stray settled row beside it.
  if (transcript.some((entry) => entry.role === "question" && entry.id === toolCallId)) {
    return transcript;
  }

  const index = transcript.findLastIndex(
    (entry) => entry.role === "activity" && entry.id === toolCallId,
  );
  if (index === -1) {
    return [
      ...transcript,
      {
        abandonedReason: outcome.abandonedReason ?? null,
        error: outcome.error ?? null,
        id: toolCallId,
        input: null,
        label: outcome.summary ?? null,
        name: null,
        recovery: outcome.recovery ?? null,
        role: "activity",
        status: outcome.status,
      },
    ];
  }

  const found = transcript[index];
  if (found?.role === "activity" && found.status !== "running") {
    return transcript;
  }

  return transcript.map((entry, i) =>
    i === index && entry.role === "activity"
      ? {
          ...entry,
          abandonedReason: outcome.abandonedReason ?? null,
          error: outcome.error ?? null,
          label: outcome.summary ?? null,
          recovery: outcome.recovery ?? null,
          status: outcome.status,
        }
      : entry,
  );
};

/**
 * AssistantTurn is a freshly-minted assistant reply: a stable render key (which
 * survives token accumulation, since the running reply is rebuilt as tokens
 * arrive) and the text said so far. It is the turn {@link accumulateAssistant}
 * and {@link replaceAssistant} append when the last transcript entry was NOT the
 * assistant's, so both helpers return it alongside the caller's own entry type.
 */
export interface AssistantTurn {
  content: string;
  id: string;
  /**
   * The reply's zero-based position among the run's assistant messages, set from the
   * settled `message` event. Absent while the turn is still accumulating tokens (the
   * run numbers a message when it completes one, not per token), and absent for a
   * reply from a gateway that sends no index.
   */
  messageIndex?: number | undefined;
  role: "assistant";
}

/**
 * mintEntryId mints a stable render key for a new transcript entry, as {@link localId} mints
 * one: a version 4 UUID where the runtime draws one, outside a secure context too, and an id
 * counted in the page where it has no cryptographic source.
 */
export const mintEntryId = (): string => localId();

/**
 * isAssistantTurn is the guard that recognizes an assistant reply among a
 * transcript's turns. It narrows an entry (whatever extra shape the caller's turn
 * type carries) to {@link AssistantTurn} so the accumulation helpers can read its
 * running text, and it is the single point at which the assistant-chain check is
 * expressed: an entry of any other role (a user turn, an interleaved error, a
 * tool action) is not an assistant turn, which is what breaks the accumulation
 * chain after such a turn.
 */
const isAssistantTurn = (entry: { role: string }): entry is AssistantTurn =>
  entry.role === "assistant";

/**
 * accumulateAssistant appends a streamed delta to the last assistant entry,
 * keeping its id so the running turn's render key is stable across tokens, or
 * starts a new assistant entry when the last turn was NOT the assistant's (a user
 * turn or an interleaved error/action). Keying on the last entry's role means a
 * non-assistant turn breaks the accumulation chain: a delta from a retry after an
 * error starts a fresh assistant entry rather than growing the reply that
 * preceded the error. This rebuilds the running assistant turn as tokens arrive
 * without concatenating across turns.
 *
 * A SETTLED assistant turn also breaks the chain. A turn carries a `messageIndex`
 * only once its `message` event has completed it, so an index on the last entry
 * means the next delta belongs to a different reply. Without that check, two
 * assistant turns with nothing between them (which the run produces when it
 * continues itself, e.g. after a response cut at the provider's length ceiling)
 * would grow the finished reply with the next one's tokens.
 */
export const accumulateAssistant = <E extends { id: string; role: string }>(
  transcript: readonly E[],
  delta: string,
): (E | AssistantTurn)[] => {
  const last = transcript.at(-1);
  if (last && isAssistantTurn(last) && last.messageIndex === undefined) {
    return [...transcript.slice(0, -1), { ...last, content: last.content + delta }];
  }

  return [...transcript, { content: delta, id: mintEntryId(), role: "assistant" }];
};

/**
 * settlesLastTurn decides whether a settled `message` belongs to the assistant turn
 * already sitting at the end of the transcript (the live case, where the message
 * settles the very tokens that just streamed into it) or is a DIFFERENT reply that
 * has to open its own turn.
 *
 * The run's own index is the only thing that can tell them apart, so the check is
 * skipped whenever either side lacks one and the message settles in place: a
 * still-streaming turn carries no index (the run numbers a message when it completes
 * one, not per token), and a gateway that sends no index leaves every turn without one.
 */
const settlesLastTurn = (last: AssistantTurn, messageIndex: number | undefined): boolean =>
  messageIndex === undefined ||
  last.messageIndex === undefined ||
  last.messageIndex === messageIndex;

/**
 * replaceAssistant sets the last assistant turn's full text (a settled `message`
 * event), keeping its id, or starts a new assistant entry when the last turn was
 * NOT the assistant's (a user turn or an interleaved error/action), or was the
 * assistant's but is a different reply than the one arriving.
 *
 * `messageIndex` is the reply's position among the run's assistant messages, carried
 * onto the turn so a rating on it names the message the API will see. It is
 * omitted by a caller whose gateway sends no index, which leaves the field absent and
 * the reader counting its own replies for that turn.
 *
 * That same index is what keeps a REPLAY readable. Reconnecting to a run after a reload
 * replays its whole event history: the new session holds no stream position and the host
 * passes it none, deliberately so, because a position expires, bloats the per-thread URL
 * that carries the run, and even a valid one would deliver only the tail, leaving the
 * reader with a conversation that starts mid-sentence. (A session that re-attaches to the
 * run it was already reading keeps its own position and is handed nothing twice.) So a
 * reload hands this helper N settled messages back to back,
 * with nothing between them to break the chain, and replacing in place would collapse
 * every one of the run's replies into a single bubble showing only the last.
 *
 * What a replay still cannot rebuild is the USER's turns: they are appended by the
 * host as the message is submitted, not carried as stream frames, so a replayed
 * conversation reads as the assistant's side alone. Restoring both sides needs the
 * run's transcript read back from the API rather than reconstructed from its events.
 */
export const replaceAssistant = <E extends { id: string; role: string }>(
  transcript: readonly E[],
  content: string,
  messageIndex?: number,
): (E | AssistantTurn)[] => {
  const last = transcript.at(-1);
  if (last && isAssistantTurn(last) && settlesLastTurn(last, messageIndex)) {
    return [...transcript.slice(0, -1), { ...last, content, messageIndex }];
  }

  return [...transcript, { content, id: mintEntryId(), messageIndex, role: "assistant" }];
};
