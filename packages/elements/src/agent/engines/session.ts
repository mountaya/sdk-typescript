/**
 * Driving one co-pilot run from open to settled.
 *
 * The engine owns the stream and nothing else owns any of it: it opens the run's event stream,
 * folds every frame into the conversation, dispatches the client tools that arrive on it,
 * resumes after a drop from the last event id, backs off when an open is unproductive, and
 * tears down exactly what it stood up.
 *
 * **It is not the collaboration session wearing a different name, and the two are deliberately
 * not one engine.** They look alike from a distance (both open a stream, resume it, back off
 * and dispose), and the halves that genuinely ARE shared already are: `@mountaya/client/events`
 * publishes the reader, the frame decoding and the event types, which both sides import rather
 * than restate, and both draw the wait before a reopen through `reconnectDelayMs`
 * (`stream/rules/reconnectSchedule.ts`), full jitter below a ceiling that doubles. What is left is
 * POLICY, and the policies disagree on every number and on the rule behind each one, because one
 * has a person waiting on it and the other does not.
 *
 * Here: a ceiling that doubles to 8 seconds, and six attempts, because someone is sitting in
 * front of the run: it must never spend a minute asleep, and it must stop rather than re-open a
 * stream nothing can revive for as long as the tab is open. A reconnect is judged by whether the
 * open was PRODUCTIVE, since a gateway that says one thing and hangs up delivers a frame every
 * time. A read that fails reopens only when the next open can outlive the failure: a dropped
 * connection, a 429, a 503 or a 504. A run the provider's rate limit already ended is answered
 * 409, which every reopen would meet again, and a 502 is never reopened either. The 503 is the
 * one failure the six attempts do not count: it says the run's events cannot be reached for a
 * moment while the run goes on, so its opens are held to two minutes, which is still a bound.
 *
 * There: a ceiling that doubles from half a second to 15 seconds, and no attempt limit, because a
 * collaboration feed is background and a persistently-unreachable endpoint should keep trying at
 * a steady rate; and a stream that delivered more than the frames every open begins with
 * reconnects with NO delay, so a healthy feed the API cycles between windows resumes promptly.
 *
 * A shared core beyond the draw would have to be parameterised by the ceiling, the growth seed,
 * the attempt limit, the productivity rule and the resume key, which is every line that differs,
 * and would leave behind two configuration objects and one indirection for the few lines of a read
 * loop the two files have in common.
 */

import type {
  AgentClientToolManifest,
  AgentRunCreateParams,
  AgentRunProfile,
  AgentRunReason,
} from "@mountaya/client";
import type {
  AgentEvent,
  AgentInput,
  AgentStreamHandlers,
  AgentTransport,
} from "@mountaya/client/events";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { surfaceFault } from "../../rules/listeners.js";
import { randomUuid } from "../../rules/uuid.js";
import {
  type ReconnectSchedule,
  reconnectDelayMs,
  retryAfterDelayMs,
} from "../../stream/rules/reconnectSchedule.js";
import type {
  AgentToolContext,
  RecoveryLookup,
  StateDelta,
  ToolDispatcher,
  ToolManifestEntry,
} from "../rules/dispatcher.js";
import { toWireErrorCode } from "../rules/errorCodes.js";
import { retryAfterMsOf, statusOf } from "../rules/errorStatus.js";
import { buildToolResultPayload } from "../rules/toolResultPayload.js";

/**
 * ServerToolConfirmation describes a destructive SERVER tool the gateway asks to
 * run: the run identifies it by name alone (a server tool has no client-side
 * schema, so there is no input to show, and the event carries no prose of its
 * own). The host gate turns the name into its own localized approval prompt, which
 * is why this stays decoupled from the bus's client-tool ConfirmationRequest.
 */
export interface ServerToolConfirmation {
  name: string;
}

/**
 * ToolActivityOutcome is how a tool call settled, delivered through
 * {@link AgentObserver.onToolResult} so the host can settle the activity row it
 * appended for the call: `ok` with an optional human `summary` of what the tool
 * did, `error` with the failure text, or `abandoned` when the call was given up on
 * (the user declined a client tool's confirmation, or the run moved on without an
 * answer to the call). It mirrors both the bus result of a client tool and the
 * stream's `tool-result` / `tool-abandoned` event, so one settle path covers a call
 * the host recorded and one it never saw a call for.
 */
export interface ToolActivityOutcome {
  error?: string | undefined;
  /**
   * Why an abandoned call was given up on: `timeout` when nothing came back within
   * the await window, `closed` when the run was asked to finish while the call was
   * still outstanding. Absent on any other status, and on a gateway that does not
   * send one.
   */
  abandonedReason?: "timeout" | "closed" | undefined;
  /**
   * What the run will try about this failure, from the tool's playbook entry.
   * Present only on a failure the playbook has guidance for. The run already sends
   * this to the model; surfacing it to the host too is what stops a silent retry
   * reading as a stall.
   */
  recovery?: string | undefined;
  status: "abandoned" | "error" | "ok";
  summary?: string | undefined;
}

/**
 * AgentObserver is the host's window onto a running session. The engine pushes
 * streamed text and lifecycle signals out through it; the host renders them,
 * deferring the non-urgent text so input stays responsive. The engine itself
 * renders nothing and touches no store: every UI effect goes through the bus.
 *
 * A callback answers nothing the run waits on, so one that throws stops neither the
 * read nor the frame it was handed: its fault reaches the program as an uncaught error
 * on a microtask. A throw from a seam that answers (the tool layer, the confirm gate,
 * the tool surface, the state delta) ends the read instead.
 */
export interface AgentObserver {
  /**
   * onError surfaces an error or budget-exhausted event so the host can show it.
   * `code` is the machine-readable reason every run error carries (e.g.
   * `rate-limited`), or the literal `budget-exhausted` for a budget ceiling, in
   * which case `message` carries the exhausted dimension (`turns` / `cost`) rather
   * than a human string. It is absent only for a fault the engine raises itself,
   * such as a tool result it could not post, whose message is empty. This lets the
   * host map a known code to specific copy (a budget code to per-dimension
   * usage-limit copy) and fall back to a generic message otherwise.
   *
   * It never ends the run. The gateway publishes an `error` or a `budget-exhausted` only
   * as the run ends and always follows it with the terminal `done`, which is what ends the
   * run and reaches {@link onRunEnd}.
   */
  onError?: ((message: string, code?: string) => void) | undefined;
  /**
   * onRunEnd reports how a run ended, read off its terminal `done` frame: `completed`,
   * `closed`, `failed`, `budget-exhausted`, `rate-limited` or `looping`. It fires at most
   * once per read of a run, which one {@link AgentEngine.start} or {@link AgentEngine.resume}
   * makes, before `onStateChange("ended")`. A resume that reads the `done` of a run already
   * read to its end reports it again: one by an engine that holds no position for the run,
   * which is answered with the run's history, or one given a position before the `done`.
   *
   * Only `done` knows the reason, so a read that ends any other way reports none: a
   * {@link AgentEngine.close} or {@link AgentEngine.dispose}, a start or a resume that
   * replaces the run, and a stream the engine stopped reconnecting to without a `done`.
   * Optional: a host that needs only the `ended`
   * state omits it.
   */
  onRunEnd?: ((reason: AgentRunReason) => void) | undefined;
  /**
   * onChecksUnmet reports the success criteria a run's retrieved skills promised
   * that the workspace does not back, published by the run right before it settles
   * into awaiting_input. Informational, never terminal: the answer stands and the
   * user decides. The sentences are the authored criteria, written for the user.
   * Optional: a host that does not render the warning omits it.
   */
  onChecksUnmet?: ((unmet: readonly string[]) => void) | undefined;
  /**
   * onMessage delivers a complete assistant message (the turn's settled text) with
   * the message's zero-based position among the run's assistant messages.
   *
   * The index is the number a rating on this message has to carry back, and it comes
   * from the run because a host cannot work it out. A host counts the replies it is
   * showing, and a reload mid-run leaves it showing none (the URL carries the thread
   * and run ids, not the conversation), so a locally counted index restarts at zero
   * while the run's is already higher, and every rating from then on names an earlier
   * answer than the one that was rated.
   *
   * It is undefined for a message from a gateway that sends no index, in which case
   * the host falls back to its own count for that message alone.
   */
  onMessage?: ((content: string, messageIndex?: number) => void) | undefined;
  /** onMessageDelta delivers one streamed assistant token as it arrives. */
  onMessageDelta?: ((text: string) => void) | undefined;
  /**
   * onRunId reports the run's id the moment start/resume sets it, so the host can
   * persist it (e.g. into the URL) for a reload to reconnect.
   */
  onRunId?: ((runId: string) => void) | undefined;
  /** onStateChange reports the session's lifecycle transitions to the host. */
  onStateChange?: ((state: AgentEngineState) => void) | undefined;
  /**
   * onToolActivity surfaces what the run is doing right now so the host can show
   * a live activity line. The session emits the dispatched CLIENT tool's name as
   * it begins, then the tool's result summary (when the bus returns one) as it
   * settles, so the line tracks the action from start to finish. Optional: a host
   * that does not render activity omits it.
   */
  onToolActivity?: ((summary: string) => void) | undefined;
  /**
   * onToolCall delivers a client tool call's name, its raw unvalidated input, and
   * the call's id the moment the run emits it: the structured twin of
   * {@link onToolActivity}, which carries only the human display string. A host reads
   * this to react to WHAT the tool will touch (deriving the workspace target an edit is
   * about to lock from the input) and to record the call as a durable activity row
   * keyed by its id, which {@link onToolResult} later settles. The display line
   * cannot carry the structured input or the id. Fires before the bus dispatch,
   * alongside onToolActivity. Optional: a host that renders only the activity line
   * omits it.
   */
  onToolCall?: ((name: string, input: unknown, toolCallId: string) => void) | undefined;
  /**
   * onToolResult reports how a tool call settled, keyed by its call id, so a host
   * that recorded the call through onToolCall can settle that activity row. A CLIENT
   * tool call the engine ran is reported once, from the bus result as the dispatch
   * returns. Every other call is reported from the `tool-result` or `tool-abandoned`
   * event the stream carries for it: a SERVER tool's outcome, a call the run gave up
   * on, and the outcome replayed behind a call the stream marks `settled`. Optional:
   * a host that renders only the activity line omits it.
   *
   * The stream names a call the engine ran a second time: the gateway echoes the
   * answer the engine posted as a `tool-result`, and a `tool-abandoned` can cross an
   * answer that came late. For a call it reported, the engine drops both whole, in the
   * read that ran the call and in every later read of the run, so the bus result is the
   * one report. An echo says less than the bus did: it carries no summary, and it words
   * a confirmation the user declined as an error. A call whose handling threw before the
   * report (the tool layer, or one of the host's seams) has no report of the engine's,
   * so what the stream says about it is delivered. What the stream says of a call while its
   * tool still runs, in a read a {@link AgentEngine.resume} opened beside it, is held until
   * the tool settles: the bus result is then the one report, and the first thing the stream
   * said is delivered only when the handling throws.
   *
   * The id may be one the host never saw a call for, which the host settles by
   * appending an already-settled row: a server tool's, which emits no call event, or
   * a call the stream marks settled, whose `tool-call` frame the engine drops before
   * it reports the outcome replayed behind it. The id may also be one already reported: a failed
   * `tool-result` follows the `tool-abandoned` of a confirmation nobody decided, and
   * a resumed stream replays an outcome. The first report is the one to keep, which
   * is what `settleActivityEntry` does.
   */
  onToolResult?: ((toolCallId: string, outcome: ToolActivityOutcome) => void) | undefined;
}

/**
 * AgentEngineState is the session lifecycle the host renders against: it is
 * `running` from the message that opens a turn (a start or a send, at the call)
 * until the turn settles, `awaiting_input` once the turn settles and the
 * run is ready for the next user message (multi-turn), and `ended` after a
 * terminal event. A message that does not reach its run (a start that fails, a send
 * whose post fails with no other message on its way and no frame since) returns the
 * engine to `awaiting_input`. Held as a string union (Zod is unnecessary: this value never
 * crosses a runtime boundary). It is the engine's own vocabulary rather than the
 * contract's, so `awaiting_input` keeps its spelling where the event that leads to it
 * is `awaiting-input`.
 */
export type AgentEngineState = "running" | "awaiting_input" | "ended";

/**
 * AgentStreamPosition is where an engine stands in the event stream of a run: the run, and the
 * last position its stream named.
 *
 * {@link AgentEngine.streamPosition} answers it and {@link AgentEngine.resume} takes its two
 * members, so a host that replaces an engine hands the run to the next one where the last one
 * left it, and the gateway replays nothing the host already holds.
 */
export interface AgentStreamPosition {
  /** The position, as the stream spelled it: what a reopen sends back as `Last-Event-ID`. */
  readonly lastEventId: string;
  /** The run the position belongs to. A position names nothing in another run. */
  readonly runId: string;
}

/**
 * AgentEngineConfig wires a session to the tool bus and its execution context, the
 * injectable transport, and the host observer. `confirmServerTool` is the gate the
 * session calls when the gateway asks to run a destructive SERVER tool
 * ({@link ServerToolConfirmation}); the host wires it to the same confirm modal the
 * bus uses for client tools. The engine changes no UI state of its own: it dispatches
 * every UI-affecting client tool through the bus, the sole executor.
 *
 * `toolSurface` is the routing seam: it returns the tool names the model should be
 * offered right now, or undefined for the whole permitted set. The session only
 * reads it (which tools belong to a task is policy the host owns), and it is
 * consulted both when a run opens and on every {@link AgentEngine.routeTools} call,
 * so the run's opening turn is routed exactly like the ones after it. It shapes only
 * what the model can SEE; the capability gate remains the sole authorization boundary.
 */
export interface AgentEngineConfig<TContext extends AgentToolContext = AgentToolContext> {
  bus: ToolDispatcher<TContext>;
  confirmServerTool: (confirmation: ServerToolConfirmation) => Promise<boolean>;
  ctx: TContext;
  observer: AgentObserver;
  /**
   * How the host reports what its own state did while a tool ran, and what to try after a
   * failure. Both are OPTIONAL and both are the host's policy rather than the loop's:
   * `@mountaya/studio` passes its store fingerprint and its routing tables, a host wiring their
   * own tools passes neither and a run reports the tool result bare.
   */
  recoveryFor?: RecoveryLookup | undefined;
  stateDelta?: StateDelta<TContext> | undefined;
  /**
   * Prompt profile the run opens with. Omitted means the full studio co-pilot.
   * It belongs on the session rather than on start() because it is a property of
   * the SURFACE, not of a message: a Video Director session is a director for its
   * whole life.
   */
  profile?: AgentRunProfile | undefined;
  /**
   * Whether a run names the server tools the model sees, from the selection `toolSurface`
   * answers: the routed set rides a start's `server_tools` and every routing update's.
   *
   * Off by default, and off under a publishable key, the credential a run is started with: a
   * run under a key calls no server tool, and the API refuses a start or an update that names
   * any. The engine then sends no `server_tools` at all, and routes the client tools alone.
   * Turn it on only for a credential the API lets a run's model reach the server tools under:
   * on under a publishable key, the transport `createAgentTransport` builds refuses the start
   * before it is sent, with a `MountayaConfigurationError` naming this option, which the start
   * rejects with.
   *
   * @default false
   */
  routesServerTools?: boolean | undefined;
  toolSurface?: (() => ReadonlySet<string> | undefined) | undefined;
  /**
   * The run's reader and writer: usually `createAgentTransport` from `@mountaya/client/events`,
   * which gives up an open that never answers and a stream gone silent as connection errors. A
   * transport of your own bounds both waits the same way, since the engine waits as long as
   * `subscribe` says nothing, and reports `onClose("terminal")` only after it has handed over a
   * `done`.
   */
  transport: AgentTransport;
}

/**
 * toClientToolManifest maps the bus's capability-scoped manifest onto the wire
 * shape the gateway expects: a tool's JSON-Schema `inputSchema` becomes the
 * manifest entry's `parameters` object. The gateway merges these client tools
 * with its server tools into the schema list handed to the model.
 *
 * `confirms` rides along for the tools that interrupt the user, so the model can
 * sequence them last instead of stalling a multi-step run on a modal it did not
 * know was coming. It is sent only when true: an explicit `false` on every other
 * tool would cost bytes on the run-start upload for no signal.
 */
const toClientToolManifest = (entries: ToolManifestEntry[]): AgentClientToolManifest[] =>
  entries.map((entry) => ({
    ...(entry.requiresConfirmation ? { confirms: true } : {}),
    ...(entry.readOnly ? { read_only: true } : {}),
    description: entry.description,
    name: entry.name,
    parameters: entry.inputSchema,
  }));

/**
 * manifestKey reduces a manifest to the identity routing cares about: which tools
 * are in it. Descriptions and schemas come from the registry, so two manifests
 * over the same names are the same offer, and comparing names alone is what lets
 * an unchanged selection skip the wire.
 */
const manifestKey = (manifest: AgentClientToolManifest[]): string =>
  manifest
    .map((entry) => entry.name)
    .sort()
    .join("\n");

/**
 * routedKey is the change key for a whole routed selection, its client tools and its
 * server tools alike.
 *
 * It spans client AND server tools because a selection that moves only its server ops
 * (same client members, different surface) must still signal, or the model keeps
 * yesterday's server list. Held in one function because the run start and the mid-run
 * re-route both compute it, and a key computed two ways is a key that eventually
 * disagrees with itself: the two sides would then either signal on every turn (busting
 * the cached prompt prefix each time) or never.
 *
 * The separator is NUL because it cannot occur in a tool name, so no combination of
 * names can be read as a different split. It is written as an escape rather than as a
 * literal byte: a raw NUL in the source makes the file binary to grep and diff, and is
 * invisible in an editor, which is a poor property for a character load-bearing enough
 * to be chosen on purpose.
 */
const routedKey = (
  manifest: AgentClientToolManifest[],
  serverTools: string[] | undefined,
): string => `${manifestKey(manifest)}\0${serverTools?.join(",") ?? ""}`;

/**
 * AGENT_RECONNECT_BASE_MS is the ceiling of the wait before the first reconnect after an
 * unproductive hangup, doubling from there. Half a second keeps a gateway blipping
 * between turns invisible to the user, and the doubling keeps a stream that fails
 * the instant it opens from being re-opened in a tight loop.
 */
const AGENT_RECONNECT_BASE_MS = 500;

/**
 * RECONNECT_MAX_MS caps the doubling ceiling. Someone is sitting in front of the
 * run, so it must never spend a minute asleep between tries: the ceiling stops
 * growing well before the attempt ceiling is reached.
 */
const RECONNECT_MAX_MS = 8_000;

/**
 * reconnectSchedule is the run's numbers for {@link reconnectDelayMs}: a wait drawn
 * from zero to a ceiling that starts at {@link AGENT_RECONNECT_BASE_MS} and doubles to
 * {@link RECONNECT_MAX_MS}. The draw rather than the ceiling, so runs one gateway
 * restart dropped together do not reopen in step and meet each other again.
 */
const reconnectSchedule: ReconnectSchedule = {
  baseMs: AGENT_RECONNECT_BASE_MS,
  maxMs: RECONNECT_MAX_MS,
};

/**
 * RECONNECT_MAX_ATTEMPTS is how many consecutive unproductive reconnects a run
 * gets before it settles. Six waits add up to a little over twenty seconds at
 * most, and about half that on average: enough to ride out a proxy recycling a
 * connection, and short enough that a run nothing can revive stops re-opening a
 * stream for as long as the tab is open. An open answered 503 is not one of them:
 * {@link RECONNECT_UNAVAILABLE_MAX_MS} bounds those.
 */
const RECONNECT_MAX_ATTEMPTS = 6;

/**
 * RECONNECT_UNAVAILABLE_MAX_MS is how long a run keeps reopening a stream whose opens are
 * answered 503 before it settles with the last of them: two minutes from the first, with no
 * progress in between.
 *
 * It is sized for a failover of the store behind the stream. A 503 says the run's events cannot
 * be reached for a moment, and the run goes on being published while they cannot: a read that
 * gave up shows nothing of it until the page is loaded again. A failover can outlast the
 * twenty-odd seconds {@link RECONNECT_MAX_ATTEMPTS} allows, and the API names a wait of one
 * second on each answer, which six attempts would spend in about ten. So these opens are held to
 * a time and to no count: two minutes gives a failover room to finish, and is still short of
 * leaving a person in front of a stream nothing will revive.
 */
const RECONNECT_UNAVAILABLE_MAX_MS = 120_000;

/**
 * UNAVAILABLE_STATUS is the answer to a stream open that says the run's events cannot be reached
 * for a moment, the one {@link RECONNECT_UNAVAILABLE_MAX_MS} bounds.
 */
const UNAVAILABLE_STATUS = 503;

/**
 * PRODUCTIVE_FRAME_COUNT is the frame count one open has to BEAT to count as
 * progress. A gateway that opens, says one thing, and hangs up delivers exactly
 * one frame on every try, and a rule of "delivered a frame" would count that as
 * progress forever, so only a stream that carried more than that clears the
 * attempt counter.
 */
const PRODUCTIVE_FRAME_COUNT = 1;

/**
 * REOPEN_STATUSES are the answers to a stream open that the next open can outlive: 429
 * (the gateway is shedding load), 503 and 504 (the gateway or a proxy in front of it failed
 * for a moment). The run behind each is intact, so the engine reopens on its reconnect
 * schedule. 502 is absent: the stream's contract declares none, so one comes from a proxy in
 * front of the gateway, and it is not assumed to be a moment's failure. 500 is absent because
 * a failed request is not assumed safe to repeat, and every 4xx but the 429 is absent because
 * the same request meets the same refusal, the 409 of a run the provider's rate limit already
 * ended included.
 */
const REOPEN_STATUSES: readonly number[] = [429, 503, 504];

/**
 * isConnectionFault reports whether an error is a connection that dropped or never opened:
 * a `TypeError`, which is what fetch and a response body read reject with when the network
 * fails in every runtime, or the client's own `MountayaConnectionError`, which wraps one.
 * Read by `name`, for the reason {@link statusOf} gives.
 */
const isConnectionFault = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }

  return error.name === "TypeError" || error.name === "MountayaConnectionError";
};

/**
 * isTransientStreamFault reports whether a failed read of the run's stream is worth another
 * open: a connection fault, or an answer in {@link REOPEN_STATUSES}. Everything else is
 * final, the client's local refusal of a credential included, because nothing about the next
 * open would be different.
 */
const isTransientStreamFault = (error: unknown): boolean => {
  const status = statusOf(error);

  return status === undefined ? isConnectionFault(error) : REOPEN_STATUSES.includes(status);
};

/**
 * StreamFailure is a read of the run's stream that failed rather than closed: the `error` it
 * failed with, and whether the next open can outlive it (`transient`). A fault in the
 * engine's own handling of a frame is never transient, whatever it looks like: the engine
 * reopens nothing by itself after one, since the same frame would fail the same way. The
 * position goes back before that frame, so a resume the host asks for reads it again.
 */
interface StreamFailure {
  error: unknown;
  transient: boolean;
}

/**
 * ConsumeResult reports the outcome of reading one open of the run's stream:
 * whether a terminal event `ended` the run, how many `frames` it delivered, whether the
 * stream ended with the credential it was opened with (`reconnect`), and the
 * `failure` when the read failed rather than closed. The count tells a turn that
 * actually moved from one that delivered just enough to look like it did. It counts every
 * record that carries data, one the transport skips included, since the stream delivered it, and
 * never a `reconnect`, which is the transport's own.
 */
interface ConsumeResult {
  ended: boolean;
  failure?: StreamFailure | undefined;
  frames: number;
  reconnect?: boolean | undefined;
}

/**
 * UnavailableOpens are the opens answered 503 among a run of consecutive opens without progress:
 * how many, which the attempt ceiling leaves out of its count, and when the first was answered,
 * which {@link RECONNECT_UNAVAILABLE_MAX_MS} is measured from.
 */
interface UnavailableOpens {
  count: number;
  readonly since: number;
}

/**
 * PendingStart is a start still waiting on its run id. close(), dispose(), and a later
 * start() or resume() withdraw it by aborting `withdrawal`, and the start then finishes the
 * run it opens instead of reading it: the host never learned that run's id, so nothing but
 * the engine can reach it.
 */
interface PendingStart {
  /**
   * Whether the start opened a run the engine reads: true once the engine adopts the run, false
   * when the start fails or is withdrawn. A message or a routing update made while the start
   * waits reads it to learn whether it has a run to go to.
   */
  readonly opened: Promise<boolean>;
  /** settle answers `opened`. The first call decides it, and a later one changes nothing. */
  readonly settle: (opened: boolean) => void;
  readonly withdrawal: AbortController;
}

/** createPendingStart builds the record of a start that is about to post. */
const createPendingStart = (): PendingStart => {
  let settle: (opened: boolean) => void = () => {};
  const opened = new Promise<boolean>((resolve) => {
    settle = resolve;
  });

  return { opened, settle, withdrawal: new AbortController() };
};

/**
 * SendHold is the claim the messages still being posted have on `running`: the state the first
 * of them found, and how many posts are out.
 *
 * A send reports `running` at the call. When its post fails the message reached no run and no
 * turn follows it, so the state goes back to what the hold found, once the last post of the
 * hold has failed. A post that lands empties `found`: its turn follows and the stream settles
 * it. The engine drops the hold at every other report of a state, so a frame that spoke, a
 * close or a new run leaves nothing to go back to.
 */
interface SendHold {
  found: AgentEngineState | null;
  posting: number;
}

/**
 * AgentEngine is a long-lived, multi-turn agent run over a single persistent
 * event stream. start() opens the run with the bus's contextual client-tool
 * manifest and then consumes the run's one events stream to completion; across
 * the run that consumer streams assistant text to the observer, dispatches each
 * CLIENT tool-call through the bus and posts the result back, drives a
 * destructive SERVER tool's confirmation through the host gate, and rides each
 * turn boundary (an `awaiting-input` event keeps the same stream open for the next
 * message). send() only posts the follow-up message; the already-open consumer
 * carries that turn's events. close() asks the run to finish. The bus is the
 * sole executor of UI-affecting tools: the model only emits tool calls.
 *
 * A resumed stream replays the run's history, and the engine leaves alone every call the
 * replay marks `settled`: it drops a `tool-call` or a `confirm-required` that carries the
 * marker, and any `tool_call_id` it has already handled in the run, so one engine runs a
 * call once and asks a confirmation once. A replayed frame with neither is handled as a
 * live one: a call still waiting on its answer, or a confirmation approved while its tool
 * is still running, which the stream holds no outcome for yet. For that confirmation an
 * engine built after a page reload asks the host again, and the gateway ignores the second
 * decision.
 *
 * One engine reads one run at a time. A start() or a resume() replaces whatever the
 * engine reads when it is called, so two runs never share its cursor, its stream or
 * its memory of handled calls.
 *
 * @example
 * ```ts
 * import type { Mountaya } from "@mountaya/client";
 * import { createAgentTransport } from "@mountaya/client/events";
 * import { AgentEngine, type ToolDispatcher } from "@mountaya/elements/agent";
 *
 * declare const mountaya: Mountaya;
 *
 * const tools: ToolDispatcher<{ capabilities: ReadonlySet<string> }> = {
 *   dispatchFromModel: async (_context, name) => ({ ok: true, summary: `Ran ${name}` }),
 *   manifest: () => [],
 * };
 *
 * const engine = new AgentEngine({
 *   bus: tools,
 *   confirmServerTool: async ({ name }) => window.confirm(`Run ${name}?`),
 *   ctx: { capabilities: new Set<string>() },
 *   observer: {
 *     onMessage: (content) => console.log(content),
 *     onStateChange: (state) => console.log(state),
 *   },
 *   transport: createAgentTransport(mountaya.transport),
 * });
 *
 * // A start rejects when the run fails for good, and a send when no run is open: both report.
 * const report = (error: unknown): void => console.error(error);
 *
 * engine.start("Plan a loop around the lake", "org_123").catch(report);
 * // Later, on the user's next message, and on the way out:
 * engine.send("Make it shorter").catch(report);
 * void engine.close().finally(() => engine.dispose());
 * ```
 */
export class AgentEngine {
  private currentRunId: string | null = null;
  // The run this engine adopted and has neither read to its `done` nor closed: the one run it
  // still owes a close. It outlives the read when the engine stops reading on its own (the
  // reconnect ceiling, two minutes of opens answered 503, an open refused for good), because
  // the gateway holds that run open until its own timeout and nobody else was reading it.
  // leaveRun and close pay it.
  private unfinishedRunId: string | null = null;
  private state: AgentEngineState = "awaiting_input";

  /**
   * The state the observer was told last. It is {@link state} but from the moment a start
   * readies its run until that start reports: the engine rests for those statements, and the
   * observer is told the state the start leaves it in, never the rest between two turns.
   */
  private reported: AgentEngineState = "awaiting_input";
  // The claim the sends still being posted have on `running`, or null when the state is not
  // theirs alone; see SendHold.
  private sendHold: SendHold | null = null;
  // True while the `running` report of a send is on the stack. A send made from inside it lets
  // the one that reports make its post first; see send.
  private sendReporting = false;
  // The last position the stream named, by a frame that reached the engine or by a record that
  // carries none, sent back as Last-Event-ID so a reconnect resumes after it rather than
  // replaying the whole durable history. A frame whose handling threw gives its position back.
  private lastEventId: string | undefined;
  // Aborts the open events stream when the host tears the run down or it ends, so
  // a parked consumer and its fetch are released rather than leaked. Replaced each
  // time a new stream is opened (a reconnect), and tripped by close(), dispose(), and
  // a start() or resume() that replaces the run.
  private streamAbort: AbortController | null = null;
  // Unsubscribes from the open events stream. The abort tears the live fetch down;
  // this stops the callback delivery (and the scripted drain, which has no fetch).
  // Whatever trips the abort trips both; a settle inside consume clears it while it is
  // still that read's.
  private unsubscribe: (() => void) | null = null;
  // Counts the reads beginRun readied, so a read can tell whether a start or a resume made
  // from one of the observer's callbacks replaced it while it handled a frame.
  private readGeneration = 0;
  // The tool names the run was last offered, so routeTools can skip a no-op
  // update rather than busting the provider's cached prompt prefix for nothing.
  private routedNames = "";
  // Counts the routing updates sent, so each one is numbered in the order the run was sent it.
  private routingUpdates = 0;
  // The number of the update whose selection is recorded, so an answer can tell whether the
  // run accepted a later one.
  private routedUpdate = 0;
  // The shutdown latch. dispose() sets it, and from then on start() and resume() open
  // nothing: a torn-down engine that started a run would start one nobody reads.
  private disposed = false;
  // The start still waiting on its run id, if one is; see PendingStart.
  private pendingStart: PendingStart | null = null;
  // The tool_call_ids of the client tool calls the engine ran, of the confirmations it
  // answered and of the calls the stream marked settled, in the run named by handledRunId, so
  // a frame the stream sends again runs nothing twice and asks nothing twice. A reopen that
  // sends no cursor is answered with the run's whole history, the calls already handled
  // included.
  private readonly handledCalls = new Set<string>();
  private handledRunId: string | null = null;
  // The tool_call_ids of the client tool calls the engine ran and reported itself in the run
  // named by handledRunId. Each is reported from the bus result, so what the stream says about
  // one afterwards (the gateway's echo of the answer, an abandonment that crossed it) is
  // dropped. A call whose handling threw before its report is not among them: what the stream
  // says about it is the one report it gets.
  private readonly dispatchedCalls = new Set<string>();
  // The client tool calls the engine is running in the run named by handledRunId: claimed, and
  // not reported yet. Each maps to the first thing the stream said of the call meanwhile, held
  // as the report it would have made, or to null while the stream has said nothing. A read a
  // resume opened beside the handling is the one that can say something. The entry goes at
  // the engine's own report, which drops the held word, and when the handling throws before
  // it, which releases the word.
  private readonly runningCalls = new Map<string, (() => void) | null>();

  constructor(private readonly config: AgentEngineConfig) {}

  /**
   * start opens a fresh run with the user's first message, then consumes the
   * run's single event stream to completion. The returned promise settles only
   * when the engine stops reading the run, so the caller fire-and-forgets it and
   * reacts to turns through the observer instead. It resolves on the terminal
   * `done`, on {@link close} or {@link dispose}, when a later start or
   * {@link resume} replaces the run, and when its reconnects stop being productive.
   *
   * It rejects when the start or the stream fails for good: a start whose post is
   * refused, at once for most answers and, for a 429, a 502, a 503, a 504 or a dropped
   * connection, once the transport has repeated it under the start's idempotency key
   * as far as its retry policy goes, a stream open answered with anything but a 429,
   * 503 or 504, a fault in one of the host's own seams, and a stream that is still
   * failing when the reconnect ceiling is reached, whether its connection stays down
   * or every open is answered 429 or 504; that one rejects with the last
   * failure. A stream that fails leaves the state `ended`, reported through
   * `onStateChange("ended")`, before the promise rejects; a start that fails leaves
   * it `awaiting_input`.
   *
   * A stream open answered 503 is not counted against the reconnect ceiling. It says the
   * run's events cannot be reached for a moment while the run goes on, so the engine opens
   * the stream again, after the wait the answer names, for as long as two minutes of such
   * answers with no turn read in between, and then rejects with the last of them.
   *
   * The state is `running` from the call, reported through `onStateChange("running")` before
   * the run has an id, so a host shows the turn as under way from the message. A start that
   * fails reports `awaiting_input` again before its promise rejects. The report is the last
   * step ahead of the post: a start that fails before it, on a fault in the tool surface,
   * never reports `running`.
   *
   * A start that replaces a run reports that one change and no rest ahead of it: `running`
   * from an engine at rest or whose last run ended, and nothing from an engine whose run is
   * under way, which reads `running` through the replacement. Where such a start fails, the
   * one report is `awaiting_input`.
   *
   * One engine reads one run. A start while the engine still reads a run tears that
   * run's stream down and posts a close for it before it opens its own, so none of
   * that run's frames, its resume cursor or its `done` reach the run that replaces
   * it. A start while another start still waits on its run id withdraws that start,
   * as {@link close} does. A start on an engine whose last run ended opens the next
   * run and reads it from its beginning, and posts a close for that last run first when
   * the engine stopped reading it short of its `done` (see {@link close}). A start after
   * {@link dispose} opens nothing and resolves at once.
   *
   * Every start carries an `Idempotency-Key` of its own, drawn once per call where the runtime
   * has a cryptographic random source, and is posted once: the transport repeats a start whose
   * answer was lost under that same key, and the API answers the repeat with the run the key
   * already started, so a lost answer never opens a second run. A start the transport gives up
   * on rejects with the transport's failure, which carries the key. A custom
   * {@link AgentTransport} receives the key as the `idempotencyKey` of the options its `startRun`
   * is handed, and none where the runtime offers no source to draw it from.
   *
   * A {@link close}, a {@link dispose} or a later start or {@link resume} while the start
   * still waits on its run id withdraws it: no stream is opened, no run id and no frame of
   * the run reaches the observer, and the returned promise resolves even when the start
   * itself fails. The run it opens is closed as soon as its id arrives. A withdrawal made from
   * inside a state report of the start itself, or from inside the tool surface it reads (the
   * bus's `manifest`), comes ahead of the post: nothing is posted, no run is opened and no
   * `running` follows the `ended` the withdrawal reported.
   *
   * @param message The user's first message, which opens the run's first turn.
   * @param organizationId The organization that owns the resource the co-pilot is opened on
   *   (the itinerary or zone being edited). The run is scoped and access-gated to it, and the
   *   API resolves the AI provider credential through it. It is captured per start because it
   *   reflects the resource open at the moment the run opens, and the API requires it.
   * @param context The caller's point-in-time studio snapshot, forwarded verbatim to the
   *   gateway's create body so the run starts knowing the current UI state. It is captured per
   *   start (not held on the session config) because it is a snapshot of the moment the run
   *   opens. It stays an opaque `Record<string, unknown>` here because its typed shape is the
   *   host's, which this package does not import: the host builds it and passes it through.
   */
  async start(
    message: string,
    organizationId: string,
    context?: Record<string, unknown>,
  ): Promise<void> {
    if (this.disposed) {
      return;
    }

    this.leaveRun();
    // The start is on record ahead of every state it reports. A report hands control to the
    // observer, and a close, a dispose, a start or a resume made from inside one withdraws this
    // start as it does one that waits on its run id.
    const pending = createPendingStart();
    this.pendingStart = pending;
    let runId: string;
    try {
      // Unreported: the observer hears `running` next, or the rest once the start fails.
      this.beginRun();
      const manifest = this.routedManifest();
      const serverTools = this.routedServerTools();
      if (pending.withdrawal.signal.aborted) {
        // Withdrawn from inside the tool surface: the call that withdrew it reported its state,
        // and nothing is posted, so no run is owed a close.
        return;
      }

      const params: AgentRunCreateParams = {
        client_tools: manifest,
        context,
        message,
        organization_id: organizationId,
        profile: this.config.profile,
        // Left out rather than sent empty where the session routes no server tool: a key's run
        // calls none, and the API refuses a start that names any.
        ...(serverTools === undefined ? {} : { server_tools: serverTools }),
      };
      // Drawn once for this start and sent on every attempt of its post, so the transport's
      // repeat after a lost answer resolves to the run the first attempt started. A runtime with
      // no cryptographic source draws none, and the transport then sends none.
      const idempotencyKey = randomUuid();
      // The message opens a turn: the engine is running from here, whatever the stream says
      // first. The report is the last step ahead of the post, so a fault in the host's tool
      // surface is a start that never left rest.
      this.setState("running");
      if (pending.withdrawal.signal.aborted) {
        // Withdrawn from inside the report. Nothing is posted, so no run is owed a close.
        return;
      }

      this.routedNames = routedKey(manifest, serverTools);
      ({ runId } = await this.config.transport.startRun(params, { idempotencyKey }));
    } catch (error) {
      pending.settle(false);
      if (!pending.withdrawal.signal.aborted) {
        // No run opened, so no turn follows the message. A withdrawn start leaves the state to
        // whatever withdrew it.
        this.setState("awaiting_input");

        throw error;
      }

      // A withdrawn start has nobody to report to: the host tore the conversation down, or
      // moved on to another run, while it waited.
      return;
    } finally {
      if (this.pendingStart === pending) {
        this.pendingStart = null;
      }
    }

    if (pending.withdrawal.signal.aborted) {
      await this.closeQuietly(runId);

      return;
    }

    this.adoptRun(runId);
    // What waited on this start resumes after the read below has opened the run's stream, so a
    // held message is posted into a run already being read.
    pending.settle(true);
    this.tell((observer) => observer.onRunId?.(runId));

    await this.run(runId);
  }

  /**
   * resume re-attaches to an already-started run (e.g. after a page reload) and consumes the
   * run's single event stream to completion. It lets a reload reconnect to an
   * in-flight conversation rather than starting over. Its promise settles as the
   * read of a {@link start} does: it resolves when the engine stops reading the run,
   * and rejects when the stream fails for good, the state already `ended`.
   *
   * `lastEventId` is the stream position to read on from: the gateway replays what follows
   * it, then the live feed. Without one the read starts where the engine left the run when
   * `runId` is the run it holds (the one it read last, still open or not), so a host that
   * kept its transcript re-attaches and is handed nothing a second time. That place is after
   * the last frame that reached the engine, the one an observer callback is being handed
   * included: a resume made from inside the callback reads on after that frame. A frame whose
   * handling threw (a seam that answers: the tool layer, the confirm gate, the tool surface or
   * the state delta) is the exception. It is read again, and
   * a call the run already claimed is dropped. For any other run the engine holds no position,
   * and the gateway answers with the run's whole history: that is the read an engine built
   * after a reload makes, and its host starts from an empty transcript. To read the held run
   * from its first event again, resume it on a new engine.
   *
   * Like {@link start}, it reads the run on an engine whose last run ended, opens
   * nothing after {@link dispose}, and replaces what the engine reads when it is
   * called: another run is torn down and closed, and a start still waiting on its run
   * id is withdrawn. A resume of the run the engine is reading tears that read down
   * and reads the run again from `lastEventId`, or from where that read was when none is
   * passed, and posts no close for it.
   *
   * The engine is at rest as the read begins, reported through `onStateChange("awaiting_input")`
   * from an engine that was `running` or `ended`, and the stream says the rest. A call made
   * from inside that report is read before the run is adopted, as one made from a report of a
   * {@link start} is: a {@link dispose} ends the resume with no stream opened and no run to
   * close, and a start or another resume is the one read the engine makes, so this resume
   * resolves at once. A {@link close} made there finds no run held and posts nothing, and the
   * resume reads its run.
   */
  async resume(runId: string, lastEventId?: string): Promise<void> {
    if (this.disposed) {
      return;
    }

    // Read before beginRun clears it: the position belongs to the run read last, so it is
    // kept for a resume of that run and for no other.
    const held = this.currentRunId === runId ? this.lastEventId : undefined;

    this.leaveRun(runId);
    const generation = this.beginRun();
    // The rest the engine is readied in is reported, and the report hands control to the
    // observer. A dispose made from inside it ends this resume, and a start or a resume made
    // there has the engine from here: each readies a read of its own.
    this.setState("awaiting_input");
    if (this.disposed || generation !== this.readGeneration) {
      return;
    }

    this.adoptRun(runId);
    this.lastEventId = lastEventId ?? held;

    await this.run(runId);
  }

  /**
   * streamPosition reads where the engine stands in the run it read last, for a host that
   * replaces the engine and has the next one read the run on.
   *
   * It is the position a {@link resume} of that run on this engine reads on from: after the last
   * frame that reached the engine, or the position a resume was handed while no frame has
   * followed it. It is kept through {@link dispose}, which is when a host reads it.
   *
   * @returns The run and the position, or `null` while the engine has read no run or the run's
   * stream has named no position, which is the whole of a run whose frames carry no id.
   *
   * @example
   * ```ts
   * import type { AgentEngine } from "@mountaya/elements/agent";
   *
   * declare const parked: AgentEngine;
   * declare const next: AgentEngine;
   *
   * const position = parked.streamPosition();
   * parked.dispose();
   * if (position !== null) {
   *   next.resume(position.runId, position.lastEventId).catch((error: unknown) => {
   *     console.error(error);
   *   });
   * }
   * ```
   */
  streamPosition(): AgentStreamPosition | null {
    return this.currentRunId === null || this.lastEventId === undefined
      ? null
      : { lastEventId: this.lastEventId, runId: this.currentRunId };
  }

  /**
   * runId reads the id of the run the engine holds: the one a {@link start} opened, from the
   * moment its post answers, or the one a {@link resume} reads, from the moment it begins. It is
   * kept once the engine stops reading that run, whether the run ended, its stream failed, or the
   * engine was disposed.
   *
   * It is what tells the two failures a start rejects with apart. A start whose post the gateway
   * refused opened no run, and this reads null; a start whose run opened and whose stream was
   * then refused reads that run. The same status says different things on each: a 404 on the post
   * is an organization the reader does not reach, and a 404 on the stream is a run the gateway no
   * longer holds.
   *
   * @returns The run's id, or null while the engine holds none: before its first run, and from
   * the moment a start replaces a run until the post of that start answers, which a start that
   * fails never does.
   *
   * @example
   * ```ts
   * import type { AgentEngine } from "@mountaya/elements/agent";
   *
   * declare const engine: AgentEngine;
   * declare const report: (failure: unknown, openedRun: string | null) => void;
   *
   * engine.start("Plan a loop", "organization-id").catch((failure: unknown) => {
   *   report(failure, engine.runId());
   * });
   * ```
   */
  runId(): string | null {
    return this.currentRunId;
  }

  /**
   * send delivers a follow-up user message into the open run. It only posts the
   * input (the persistent consumer opened by start/resume carries this turn's
   * events), so it does NOT open a second stream.
   *
   * A message sent while a {@link start} still waits on its run id is held until the id
   * arrives, then posted into that run, behind the opening of its stream and in the order the
   * messages were sent. A start settles only when its run is over, so a caller has no promise
   * to wait on before the next message. When that start opens no run (it fails, or a
   * {@link close}, a {@link dispose} or a later start or {@link resume} withdraws it), the
   * held message is dropped and the promise resolves: the start's rejection, or the call that
   * withdrew it, already says the conversation did not open, and a second report of one
   * failure is one too many.
   *
   * The state is `running` from the call the engine takes, reported through
   * `onStateChange("running")` when the run was at rest, so the turn's settle is a change the
   * observer hears even when the turn sends no frame of its own. A message the engine refuses
   * changes nothing. When the post fails, the engine reports `awaiting_input` again before the
   * promise rejects, unless another message is still being posted, one of them landed, or the
   * stream has reported a state since: the turn is then the stream's to settle.
   *
   * The report is made ahead of the post, and the message goes into the run it found at the
   * call. A {@link close}, a {@link dispose}, a {@link start} or a {@link resume} of another run
   * made from inside that report takes the run from the message: nothing is posted and the
   * promise resolves, as it does for a message held behind a start that opens no run. A
   * {@link resume} of the same run keeps the message, and its turn is the stream's to settle.
   * A send made from inside that report is posted after the message that reported, so two
   * messages reach the run in the order they were sent.
   *
   * @throws {MountayaElementsError} when no run is being read and none is on its way: on an
   * engine that never opened one, and once the run has ended, been closed or been disposed.
   * A run that ended takes no more messages, and one the engine has stopped reading would
   * answer to nobody, so the refusal is local rather than a request the gateway refuses. It
   * is the package's own error and no stream fault, because it is a misuse of this package,
   * which is what a consumer catching {@link MountayaElementsError} is catching. The next
   * message goes into a run a new {@link start} opens, except on a disposed engine, which
   * opens no more runs: the conversation continues on a new engine.
   */
  async send(message: string): Promise<void> {
    // Made from inside the `running` report of another send: that send goes on to its post, or
    // drops its message, in the turn its report returns to. One turn later this message is
    // behind it, and is checked against the engine as that call left it.
    if (this.sendReporting) {
      await Promise.resolve();
    }

    const pending = this.pendingStart;
    if (pending !== null && !(await pending.opened)) {
      return;
    }

    if (this.disposed) {
      throw new MountayaElementsError(
        "send: the engine is disposed and opens no more runs. Build a new engine to continue the conversation.",
      );
    }

    if (this.state === "ended") {
      throw new MountayaElementsError(
        "send: the run has ended, and a run that ended takes no more messages. Open the next run with start().",
      );
    }

    // Read once: the message goes into the run it was checked against, whatever the observer
    // does from inside the report below.
    const runId = this.currentRunId;
    if (runId === null) {
      throw new MountayaElementsError(
        "send: no run is open. Open one with start(), or re-attach to one with resume(), before sending into it.",
      );
    }

    // The message opens a turn. A send that finds no other post out takes the state as it
    // stands, and one made beside another joins that one's hold.
    const hold = this.sendHold ?? { found: this.state, posting: 0 };
    hold.posting += 1;
    this.sendHold = hold;

    try {
      // The one report that keeps the hold. It hands control to the observer, and any state the
      // engine reports from inside it (a close, a dispose, a start, a resume) drops the hold as
      // it does at any other time.
      this.sendReporting = true;
      try {
        this.reportState("running");
      } finally {
        this.sendReporting = false;
      }

      if (!this.reads(runId)) {
        // The call made from inside the report took the run from the message, as a withdrawal
        // takes it from a message held behind a start. That call has said so already.
        return;
      }

      await this.config.transport.sendInput(runId, { content: message, type: "user-message" });
      // The message is in the run: its turn follows, and the stream settles it.
      hold.found = null;
    } catch (error) {
      // The message reached no run. The last post of a hold nothing else has spoken over gives
      // the state back. A hold stands only while the state is `running`, so what is given back
      // is the message's own report.
      if (this.sendHold === hold && hold.posting === 1 && hold.found === "awaiting_input") {
        this.setState("awaiting_input");
      }

      throw error;
    } finally {
      hold.posting -= 1;
      if (this.sendHold === hold && hold.posting === 0) {
        this.sendHold = null;
      }
    }
  }

  /**
   * reads reports whether `runId` is still the run this engine reads: the engine is neither
   * disposed nor ended, and no start or resume has put another run in its place.
   */
  private reads(runId: string): boolean {
    return !this.disposed && this.state !== "ended" && this.currentRunId === runId;
  }

  /**
   * routedManifest renders the wire manifest for whatever the toolSurface seam
   * currently selects, or the whole permitted set when no router is wired.
   */
  private routedManifest(): AgentClientToolManifest[] {
    const { bus, ctx, toolSurface } = this.config;

    return toClientToolManifest(bus.manifest(ctx.capabilities, toolSurface?.()));
  }

  /**
   * routedServerTools renders the server-tool allowlist for whatever the
   * toolSurface seam currently selects: the routed name set verbatim, sorted so
   * the wire body and the change key are stable across identical selections.
   * The gateway ignores the client-tool names in it, so no registry knowledge
   * is needed here. Undefined when no router is wired: the run then keeps
   * every server tool. Undefined as well unless the session routes server tools
   * ({@link AgentEngineConfig.routesServerTools}): under a publishable key a run
   * calls none, and a list naming any is refused, so none is sent.
   */
  private routedServerTools(): string[] | undefined {
    if (this.config.routesServerTools !== true) {
      return undefined;
    }

    const surface = this.config.toolSurface?.();

    return surface ? [...surface].sort() : undefined;
  }

  /**
   * routeTools re-reads the toolSurface seam and, when it has moved, replaces the
   * tool set the run offers the model from its next turn on. The model then
   * chooses among a coherent handful for the task at hand instead of the whole
   * registry.
   *
   * It narrows only what the model can SEE. Every tool stays registered on the
   * bus and dispatchable by a human click or an internal tool chain, and the
   * capability gate remains the sole authorization boundary, exactly as
   * `agentHidden` behaves.
   *
   * An unchanged selection sends nothing. That is not just a saved request: the
   * tool array is the outermost part of the provider's cached prompt prefix, so a
   * manifest re-sent on every turn would invalidate the cache every turn and cost
   * far more than routing saves. "Unchanged" means changed since the run last
   * ACCEPTED a set, so a selection whose POST failed is retried on the next call
   * rather than treated as delivered.
   *
   * It is a no-op before a run exists, rather than a throw: routing is advisory,
   * and a surface change while the panel is idle should cost nothing, since the
   * next start() sends the current selection as the run's seed anyway.
   *
   * While a {@link start} still waits on its run id, the seed is already on its way, so the
   * call waits for the run as {@link send} does and then routes it with the selection the
   * surface holds by then. A routing update and a message held behind one start are released
   * in the order they were called, neither waiting on the other's answer, so a caller that
   * needs the selection in the run ahead of its message awaits routeTools() before it calls
   * {@link send}. When that start opens no run, nothing is sent.
   */
  async routeTools(): Promise<void> {
    const pending = this.pendingStart;
    if (pending !== null && !(await pending.opened)) {
      return;
    }

    if (!this.currentRunId || this.state === "ended") {
      return;
    }

    const manifest = this.routedManifest();
    const serverTools = this.routedServerTools();
    // The change key spans BOTH halves of the routed set: a selection that
    // moves only its server tools (same client members, different surface
    // ops) must still signal, or the model keeps yesterday's server list.
    const key = routedKey(manifest, serverTools);
    if (key === this.routedNames) {
      return;
    }

    const runId = this.currentRunId;
    this.routingUpdates += 1;
    const update = this.routingUpdates;

    await this.config.transport.sendInput(runId, {
      client_tools: manifest,
      ...(serverTools === undefined ? {} : { server_tools: serverTools }),
      type: "manifest-update",
    });
    // Recorded only once the run actually HOLDS this set. Recording it before the
    // POST would pin the run to the PREVIOUS tool set whenever the update fails: the
    // caller treats routing as advisory and swallows the rejection, so every later
    // identical selection would short-circuit above and the model would keep reaching
    // tools this selection withdrew until the surface happened to move again.
    //
    // And only while it is still the answer to believe: a start or a resume that replaced
    // the run has recorded the new run's own seed, and of the updates the run accepted the one
    // sent last is the set it holds, whichever answers first. An update sent later that the
    // run refused changes nothing it holds.
    if (this.currentRunId === runId && update > this.routedUpdate) {
      this.routedNames = key;
      this.routedUpdate = update;
    }
  }

  /**
   * close asks the run to finish. It POSTs a close so the gateway finishes the
   * run successfully (a terminal `done` event), AND aborts the open stream so a
   * consumer parked between turns unwinds promptly rather than waiting on the
   * gateway to close the connection. The terminal `done`, when it arrives first,
   * ends the session.
   *
   * It closes a run the engine stopped reading on its own just the same: one it gave
   * up on at the reconnect ceiling, after two minutes of opens answered 503 or on an
   * open refused for good, which the gateway would otherwise hold open until its own
   * timeout. A run is closed at most once, and a run that read its `done` is closed
   * never: a second call, and a call after `done`, post nothing. So does a call after
   * {@link dispose}, which leaves the run it was reading to the host.
   *
   * During a start that still waits on its run id, close withdraws the start and
   * resolves at once, and the start finishes the run it opens (see {@link start}).
   */
  async close(): Promise<void> {
    if (this.pendingStart !== null) {
      this.withdrawStart();
      this.setState("ended");

      return;
    }

    const runId = this.unfinishedRunId;
    if (runId === null) {
      return;
    }

    this.unfinishedRunId = null;
    this.setState("ended");
    this.teardownStream();
    await this.config.transport.sendInput(runId, { type: "close" });
  }

  /**
   * dispose tears the session down without signalling the gateway: it aborts the
   * open stream and marks the run ended, releasing the parked consumer. The host
   * calls it on unmount AFTER close() has POSTed (a closed tab finishes the run),
   * with the abort as the backstop when the consumer would otherwise leak.
   *
   * It is the engine's shutdown latch: {@link start} and {@link resume} open nothing
   * afterwards. What it can still cause is what a start sends to finish the run whose id the
   * host never received, when it was withdrawn or gave up at its ceiling: that run's close,
   * and, when the start's answer was lost, the one last post of the start that names the run
   * (see {@link start}).
   *
   * The run the engine was reading, or stopped reading on its own, is the host's from here:
   * the host holds its id, so it can resume it or close it, and a later {@link close} on
   * this engine posts nothing for it.
   */
  dispose(): void {
    this.disposed = true;
    this.unfinishedRunId = null;
    this.withdrawStart();
    this.setState("ended");
    this.teardownStream();
  }

  /**
   * leaveRun stops the engine reading what it reads, before a {@link start} or a
   * {@link resume} reads a run: one engine reads one run. A start still waiting on its run
   * id is withdrawn. A run still being read has its stream torn down, so none of its frames,
   * its resume cursor or its `done` reach the run read next. A close is posted for the run the
   * engine still owes one (see `unfinishedRunId`): the run it was reading, and the run it
   * stopped reading on its own, because in both cases the engine was the one party reading
   * it. `next` names the run about to be read, and that run is spared the close when it is
   * the one owed it: a resume of it reads it again.
   */
  private leaveRun(next?: string): void {
    this.withdrawStart();

    if (this.currentRunId !== null && this.state !== "ended") {
      this.teardownStream();
    }

    const owed = this.unfinishedRunId;
    this.unfinishedRunId = null;
    if (owed !== null && owed !== next) {
      void this.closeQuietly(owed);
    }
  }

  /**
   * withdrawStart withdraws the start still waiting on its run id, if one is: that start then
   * finishes the run it opens instead of reading it (see {@link start}), and every message
   * and routing update held behind it is dropped (see {@link send}).
   */
  private withdrawStart(): void {
    const pending = this.pendingStart;
    this.pendingStart = null;
    // Settled here and not when the start's post answers: what waited on the start learns at
    // once that it has no run to go to, however long the answer takes.
    pending?.settle(false);
    pending?.withdrawal.abort();
  }

  /**
   * beginRun readies the engine to read a new run once {@link leaveRun} has stopped it
   * reading the last one. The run id, the resume cursor and the stream handle belong to that
   * run, so all three go, and the state returns to `awaiting_input`: `ended` would stop the
   * read loop before it opened anything.
   *
   * The rest is the engine's own and is reported to nobody here. A {@link resume} reports it,
   * since its run may rest for good. A {@link start} reports `running` next, or the rest once
   * it fails, so a start that replaces a run under way is one turn after another to the
   * observer and no rest between them ({@link reportState}).
   *
   * @returns The generation of the read being readied, which a later start or resume replaces.
   */
  private beginRun(): number {
    this.readGeneration += 1;
    this.currentRunId = null;
    this.lastEventId = undefined;
    this.streamAbort = null;
    this.sendHold = null;
    this.state = "awaiting_input";

    return this.readGeneration;
  }

  /**
   * adoptRun makes `runId` the run this engine reads, and the run it owes a close until the
   * run's `done` arrives or a close is posted. The memory of handled calls, and of the calls
   * the engine reported among them, belongs to one run, because call ids are the run's own: it
   * is kept when the run is the one already read (a resume of it) and emptied for any other.
   */
  private adoptRun(runId: string): void {
    this.currentRunId = runId;
    this.unfinishedRunId = runId;
    if (this.handledRunId !== runId) {
      this.handledRunId = runId;
      this.handledCalls.clear();
      this.dispatchedCalls.clear();
      this.runningCalls.clear();
    }
  }

  /**
   * claimCall records a call id as handled and reports whether the frame that names it is
   * the engine's to act on. Two frames are not, and each is dropped whole:
   *
   * - one whose id the run already sighted, a replay of a call the engine ran or answered
   *   itself, whose result is already posted;
   * - one the stream marks `settled`, a replay of a call whose outcome the stream already
   *   holds. An engine built after a page reload has no memory of the run, so the marker is
   *   all that tells it the call was answered.
   *
   * A settled id is recorded like any other, so a later frame that names it without the
   * marker runs nothing either. A replayed frame with no marker and an id never sighted is
   * one the stream holds no outcome for, and is the engine's.
   */
  private claimCall(toolCallId: string, settled: boolean | undefined): boolean {
    const sighted = this.handledCalls.has(toolCallId);
    this.handledCalls.add(toolCallId);

    return !sighted && settled !== true;
  }

  /**
   * closeQuietly posts a close for a live run the engine leaves behind: one a withdrawn start
   * opened and never read, whose id the host never received, and one a later start or resume
   * replaced. A failed post is dropped: nobody is
   * left to tell, and the gateway completes a run that goes quiet on its own.
   */
  private async closeQuietly(runId: string): Promise<void> {
    try {
      await this.config.transport.sendInput(runId, { type: "close" });
    } catch {
      // Dropped on purpose; see above.
    }
  }

  /**
   * releaseSubscription stops callback delivery from the open stream, exactly
   * once. It reads the handle out and clears it BEFORE invoking it, so a
   * re-entrant settle (the abort listener firing synchronously inside
   * teardownStream, or a transport calling back into onClose) finds nothing
   * left to release rather than calling the same handle twice.
   */
  private releaseSubscription(): void {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = null;
    unsubscribe?.();
  }

  /**
   * teardownStream releases the open events stream from both sides: the
   * unsubscribe stops callback delivery (covering the scripted drain, which has
   * no fetch to abort), and the abort closes the live fetch (and trips the resume
   * detection in run()). Idempotent, so close() followed by dispose() is harmless.
   *
   * The unsubscribe runs FIRST because abort() dispatches its listener
   * synchronously: that listener settles the read and clears the handle, so
   * aborting first would leave nothing to unsubscribe and the scripted drain
   * would stay parked for the life of the process.
   */
  private teardownStream(): void {
    this.releaseSubscription();
    this.streamAbort?.abort();
  }

  /**
   * run consumes the run's event stream to completion, reconnecting when the
   * stream closes before a terminal event. The gateway may close an SSE
   * connection between turns (e.g. after `awaiting-input`); rather than leave the
   * run silently stuck, run re-opens the stream from the tracked Last-Event-ID so
   * the conversation continues. It returns once a terminal event ends the run, an
   * abort tears the stream down, or the reconnects stop being productive: an open that
   * closes having said nothing or one frame waits on the reconnect schedule, and the
   * attempt ceiling below bounds how many of them in a row the run is given.
   *
   * A read that FAILS is judged by {@link isTransientStreamFault}. A transient one (a
   * dropped connection, a 429, 503 or 504 at open) reopens from the last id on the same
   * schedule and under the same ceiling as a hangup, and when the ceiling is reached on a
   * read that failed, that failure (the drop, or the 429 or 504) is what the caller
   * receives. The client's own reader reports an open that never answers and a stream gone
   * silent as dropped connections, so both reopen. Any other failure ends the read at once and
   * rejects with it. Either way the state is `ended` before the rejection, because the engine
   * has stopped reading the run, and the run is owed a close (see {@link close}).
   *
   * An open answered 503 reopens on that schedule and outside that ceiling: it is left out of
   * the count, neither adding to it nor clearing it, and such opens are bounded by
   * {@link RECONNECT_UNAVAILABLE_MAX_MS} from the first of them, past which the caller receives
   * the 503. A turn that moves starts the count and that time again.
   *
   * A stream that ends with the credential it was opened with, or that the API could not keep
   * delivering (`interrupted`), reopens at once from the last id, and clears the count of
   * fruitless opens: the transport closes either as `reconnect`, and the reopen carries the
   * session token the client holds by then. A 401 on that reopen is a failure like any other
   * refusal, and ends the read.
   *
   * A teardown ends the read wherever it finds it, the backoff between two opens included:
   * a close or a dispose, and a start or a resume that replaced this run (see
   * {@link leaveRun}).
   */
  private async run(runId: string): Promise<void> {
    // Consecutive unproductive reconnects, counting the one about to be made. A
    // turn that actually moved clears it, so this only ever grows while the same
    // fruitless open is being repeated.
    let attempts = 0;
    // The opens answered 503 among them, or null while none was. It is cleared where the count
    // is and nowhere else: a drop between two 503s belongs to the same outage.
    let unavailable: UnavailableOpens | null = null;

    while (this.state !== "ended") {
      const abort = new AbortController();
      this.streamAbort = abort;

      const result = await this.consume(runId, abort.signal);

      // An abort (a close, a dispose, a start or resume that replaced this run, or a
      // terminal the session decided) tears the stream down deliberately, so the read's
      // outcome, a failure included, is moot.
      if (result.ended || abort.signal.aborted) {
        return;
      }

      const { failure } = result;
      if (failure !== undefined && !failure.transient) {
        this.setState("ended");

        throw failure.error;
      }

      // The stream ended with the credential it was opened with (the session token it carried
      // expired, or the key was revoked), or the API could not keep delivering it
      // (`interrupted`). That is no failure and no end of the run, so the read reopens at once,
      // with the token the client holds now and the last event id, and the count of fruitless
      // opens starts again, as a turn that moved starts it. A 401 on that reopen fails the read
      // for good above, as every refusal but a 429, 503 or 504 does.
      if (result.reconnect === true) {
        attempts = 0;
        unavailable = null;

        continue;
      }

      // The stream closed or dropped mid-run: the gateway hung up, or the connection
      // went. Reconnect from the last seen id to resume the live feed, but count the
      // fruitless ones, because "delivered a frame" is not the same as "made
      // progress". A stream that closes having delivered nothing is an open without
      // progress like any other: a proxy that cycles an idle conversation's stream
      // says nothing before it hangs up, and the run behind it is intact. A gateway
      // that opens, emits one frame and hangs up counts too, so a run nothing can
      // revive stops re-opening the stream at the ceiling. A failed open delivered
      // nothing at all, so it always counts.
      //
      // A turn that carried more than that one frame is a conversation that is
      // working: it clears the counter and reconnects with no wait at all, which
      // is the ordinary between-turns hangup. That is what makes this incapable
      // of throttling a healthy run: the delay only ever accrues across
      // CONSECUTIVE unproductive opens.
      if (result.frames > PRODUCTIVE_FRAME_COUNT) {
        attempts = 0;
        unavailable = null;

        continue;
      }

      attempts += 1;
      if (failure !== undefined && statusOf(failure.error) === UNAVAILABLE_STATUS) {
        // The run's events cannot be reached for a moment, and the run behind them is intact
        // and still being published. Such an open is left out of the ceiling's count and held
        // to a time, measured from the first of them: the outage a 503 reports can outlast the
        // ceiling's six attempts, and a read that stopped there would show nothing of the run
        // until the page is loaded again. Past that time the read settles as it does at the
        // ceiling, and reports the 503.
        unavailable ??= { count: 0, since: Date.now() };
        unavailable.count += 1;
        if (Date.now() - unavailable.since >= RECONNECT_UNAVAILABLE_MAX_MS) {
          this.setState("ended");

          throw failure.error;
        }
      } else if (attempts - (unavailable?.count ?? 0) > RECONNECT_MAX_ATTEMPTS) {
        // A stream that keeps closing with a token of progress or none is not
        // recoverable by trying again: whatever ends it (a proxy idle timeout, a
        // run the gateway has already given up on) ends the next open exactly the
        // same way. Settle so the host re-enables input rather than leaving the
        // tab reconnecting behind a conversation nobody can continue. A connection
        // that never came back is reported, so the host can say so; a stream that
        // kept closing has no reason to report.
        this.setState("ended");

        if (failure !== undefined) {
          throw failure.error;
        }

        return;
      }

      // The wait is abort-aware, so a teardown during it unwinds now rather than eight
      // seconds from now: it trips this same signal. The state is no guard here, because a
      // start or a resume that replaced this run leaves it anything but `ended`, so the
      // signal is what ends the read.
      // A 429 or a 503 that names its wait in `Retry-After` has the reopen wait it out in place
      // of the draw: one sooner meets the same answer, and a 429's is counted against the same
      // bound. The draw is on every open without progress, the 503s among them, so a 503 that
      // names no wait is still reopened at a cadence that slows.
      await this.backoff(attempts, abort.signal, retryAfterMsOf(failure?.error));
      if (abort.signal.aborted) {
        return;
      }
    }
  }

  /**
   * backoff waits out one reconnect delay, drawn by {@link reconnectDelayMs} on the run's
   * {@link reconnectSchedule}: below a ceiling that doubles from AGENT_RECONNECT_BASE_MS to
   * RECONNECT_MAX_MS, so the wait stays inside a person's patience and runs dropped together
   * do not reopen together. Where the failure was a 429 or a 503 that named its wait (`namedMs`),
   * that wait replaces the draw, with up to a second drawn above it and the timer's ceiling over
   * it ({@link retryAfterDelayMs}), as SPEC §2 has `Retry-After` replace the schedule. It settles
   * on whichever comes first, the timer or the stream teardown's abort, and drops both hooks
   * either way: a run that reconnects many times must not accumulate listeners on the signal, nor
   * leave a timer holding the loop after the session is gone.
   */
  private backoff(attempts: number, signal: AbortSignal, namedMs?: number): Promise<void> {
    const delay =
      namedMs === undefined
        ? reconnectDelayMs(attempts, reconnectSchedule)
        : retryAfterDelayMs(namedMs);

    return new Promise<void>((resolve) => {
      const settle = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", settle);
        resolve();
      };

      const timer = setTimeout(settle, delay);
      signal.addEventListener("abort", settle, { once: true });
    });
  }

  /**
   * consume opens one read of the run's events stream and settles when it
   * finishes, bridging the transport's AgentStreamHandlers callbacks to a single
   * promise run() can await. It reacts to each decoded frame and records its id as
   * the resume position when the frame arrives, taking it back when the frame's handling
   * throws; the transport has already validated every frame, so it trusts the typed
   * event. Unlike a per-turn drive it does NOT stop on
   * `awaiting-input` (the stream stays open for the next message). It resolves
   * with whether a terminal event ended the run and how many frames the stream
   * delivered, so the caller can decide between reconnecting and settling and
   * tell a productive open from a fruitless one, and with the failure when the
   * read failed. It never rejects, a transport that throws from the open included:
   * whether a failure ends the run is run()'s call.
   * A terminal the SESSION decides (handle returning true on `done`) tears the
   * subscription down here so no further frame is processed after the run is
   * over. A teardown's abort (a close, a dispose, or a start or resume that replaced
   * the run) settles the promise on its own (the transport fires no callback on a
   * deliberate abort), so run() unwinds without waiting on a dead stream.
   *
   * It is one closure on purpose. Every handler reads and writes this read's own settle
   * latch and frame count, and held as fields they would be the next read's to reach.
   */
  private consume(runId: string, signal: AbortSignal): Promise<ConsumeResult> {
    return new Promise<ConsumeResult>((resolve) => {
      let frames = 0;
      // The handlers (and the abort) can fire after a settle (a body close racing a
      // session terminal, a queued onFrame): this guard makes the first outcome win
      // and drops the rest, so the promise settles exactly once.
      let settled = false;

      // This read's own hold on its subscription, released at most once whoever releases it:
      // its settle, or a teardown of the engine's stream while it is the read open. It is the
      // handle the engine holds as `unsubscribe` while the read is open.
      let unsubscribe: (() => void) | undefined;
      let released = false;
      const release = (): void => {
        if (released) {
          return;
        }

        released = true;
        unsubscribe?.();
      };

      // settle claims the one outcome this read gets, and reports whether it won. It drops
      // the abort hook on every path, not only the abort's own: an open that ends on its
      // own never fires it, and the signal outlives the open (the engine holds the last one
      // until the next open replaces it), so a hook left behind keeps this read's closure
      // alive for as long as the engine is. It releases this read's subscription and no
      // other: a start or a resume made from an observer callback may already have opened
      // the next read, whose handle the engine holds by then.
      const settle = (): boolean => {
        if (settled) {
          return false;
        }

        settled = true;
        signal.removeEventListener("abort", onAbort);
        if (this.unsubscribe === release) {
          this.unsubscribe = null;
        }
        release();

        return true;
      };

      const finish = (ended: boolean, reconnect = false): void => {
        if (!settle()) {
          return;
        }

        resolve({ ended, frames, reconnect });
      };

      const fail = (error: unknown, transient: boolean): void => {
        if (!settle()) {
          return;
        }

        resolve({ ended: false, failure: { error, transient }, frames });
      };

      // A deliberate abort (a teardown; see above) fires no transport callback, so settle
      // here. run() reads abort.signal.aborted and returns, so the outcome is moot.
      const onAbort = (): void => finish(false);

      if (signal.aborted) {
        finish(false);

        return;
      }

      signal.addEventListener("abort", onAbort, { once: true });

      const handlers: AgentStreamHandlers = {
        onClose: (reason) => finish(reason === "terminal", reason === "reconnect"),
        onError: (error) => fail(error, isTransientStreamFault(error)),
        onFrame: async (frame) => {
          if (settled) {
            return;
          }

          frames += 1;
          // The position moves when the frame arrives, ahead of its handling: a resume of the
          // run made from inside an observer callback reopens after the frame the host is being
          // handed, and is handed it once.
          const before = this.lastEventId;
          if (frame.id !== undefined) {
            this.lastEventId = frame.id;
          }

          let ended: boolean;
          try {
            ended = await this.handle(runId, frame.event);
          } catch (error) {
            // A frame whose handling threw was not delivered, and a reopen past it would lose
            // it: the position goes back to where it was when the frame arrived. A read that
            // settled while the frame was handled is stale and the position is the newer read's,
            // and a position something else moved since (a later frame, a record that carries
            // none) is past this frame already.
            if (frame.id !== undefined && !settled && this.lastEventId === frame.id) {
              this.lastEventId = before;
            }

            // The engine's own fault (a host seam that threw), never the connection's,
            // so it is final whatever it looks like. Settled here rather than rethrown:
            // settling releases the subscription, which stops the read, and a transport
            // that surfaces a throwing onFrame would only report the same fault twice.
            fail(error, false);

            return;
          }

          if (ended) {
            // A session-decided terminal: settle FIRST so the intended outcome wins
            // the settle race, THEN tear the read down. teardownStream() aborts
            // synchronously, which trips the abort listener's finish({ ended: false });
            // settling first makes that a no-op and keeps run()'s ended branch honest
            // rather than resting on the abort.signal.aborted backstop. Tearing the
            // subscription down here (not waiting for the transport's own close)
            // guarantees no further frame reaches handle after the run ends. The stream
            // torn down is this read's alone: a start or a resume made while the frame was
            // handled owns the one the engine holds now.
            finish(true);
            if (this.streamAbort?.signal === signal) {
              this.teardownStream();
            }
          }
        },
        // A record that names a position and carries no frame moves the cursor too, so a
        // reopen resumes from the last position the stream named. A settled read's report is
        // stale, like its frames.
        onLastEventId: (lastEventId) => {
          if (!settled) {
            this.lastEventId = lastEventId;
          }
        },
        // A frame the transport skips, an event this build does not know or data it cannot read,
        // hands the run nothing and moves no position, and it is still a frame the stream
        // delivered: a stream saying one thing and then one this build skips has said two.
        onSkippedFrame: () => {
          if (!settled) {
            frames += 1;
          }
        },
      };

      try {
        unsubscribe = this.config.transport.subscribe(runId, handlers, {
          lastEventId: this.lastEventId,
          signal,
        });
      } catch (error) {
        // A transport that throws from the open, where it should report through onError,
        // opened nothing. The same open throws the same way, so the failure is final, and
        // settling it here is what ends the read by run()'s rules: the state `ended` before
        // the rejection, and the abort hook dropped.
        fail(error, false);

        return;
      }
      // A transport may settle the read from inside subscribe (a failure it reports at once),
      // before it has handed back the handle to release: the release it asked for runs here.
      if (released) {
        unsubscribe();
      } else {
        this.unsubscribe = release;
      }
    });
  }

  /**
   * handle reacts to one event of the run `runId` names and reports whether the run
   * ended (so consume can stop). An active-turn event (streamed text, a tool call, a
   * confirm request) flips the lifecycle to `running`; a client tool-call is dispatched
   * through the bus and its result posted back; a confirm-required is routed through
   * the host gate and the decision posted back. Both answers go to `runId`, the run that
   * asked, even when a later start or resume replaced it while the tool ran or the host
   * decided. A tool-call or a confirm-required that {@link claimCall} refuses, one the
   * stream marks `settled` or one the run already handled, is dropped whole: it reaches
   * neither the bus, the gate nor the observer, and leaves the lifecycle as it is. An
   * `awaiting-input` event settles the turn to the `awaiting_input` state but
   * keeps the stream open (returns false); only a terminal `done` ends the run (returns
   * true).
   */
  private async handle(runId: string, event: AgentEvent): Promise<boolean> {
    switch (event.type) {
      case "message-delta":
        this.setState("running");
        this.tell((observer) => observer.onMessageDelta?.(event.text));

        return false;

      case "message":
        this.setState("running");
        this.tell((observer) => observer.onMessage?.(event.content, event.message_index));

        return false;

      case "tool-call":
        return this.handleToolCall(runId, event);

      case "confirm-required":
        return this.handleConfirmRequired(runId, event);

      case "budget-exhausted":
        // A budget ceiling is the run ending: surface the exhausted dimension tagged
        // with the `budget-exhausted` code so the host maps it to per-dimension
        // usage-limit copy rather than showing the raw reason. The run itself ends on
        // the `done` the gateway always sends next, which carries how it ended, so the
        // read goes on until that frame.
        this.tell((observer) => observer.onError?.(event.reason, "budget-exhausted"));

        return false;

      case "error":
        // A run error likewise: surface it and read on to the `done` behind it. The
        // host renders a localized message, not this raw string from the API: the `code`
        // (e.g. `rate-limited`) lets it pick specific copy, and a code it does not
        // know falls back to a generic message.
        this.tell((observer) => observer.onError?.(event.message, event.code));

        return false;

      case "checks-unmet":
        // The run answered while success criteria its retrieved skills promised
        // are not backed by the workspace. Published right before `awaiting-input`,
        // and the stream's awaited frame handling means the host's warning row
        // lands before the state flips. Informational, never terminal.
        this.tell((observer) => observer.onChecksUnmet?.(event.unmet));

        return false;

      case "awaiting-input":
        // The turn settled, but the run's stream stays open for the next
        // message: keep consuming rather than ending the run.
        this.setState("awaiting_input");

        return false;

      case "done":
        return this.handleDone(runId, event);

      case "tool-result":
        return this.handleToolResult(event);

      case "tool-abandoned":
        return this.handleToolAbandoned(event);

      case "reconnect":
        // The end of the stream's credential is the read's to act on: the client's transport
        // closes the read on it as `reconnect` and hands it on to no one, and the run reads on
        // past the reopen. A transport of the host's own that hands it on has it dropped here.
        return false;
    }
  }

  /**
   * handleToolCall runs one client tool call through the bus, reports it to the observer and
   * posts its result back into the run that asked. It answers false: a tool call never ends
   * the run.
   *
   * The call is running from its claim to its report. What the stream says of it meanwhile is
   * held ({@link holdWhileRunning}), and released when the handling throws before the report:
   * the engine has no report of its own then, and the stream's word settles the host's row.
   */
  private async handleToolCall(
    runId: string,
    event: Extract<AgentEvent, { type: "tool-call" }>,
  ): Promise<boolean> {
    // A call the stream marks settled, or one this run already dispatched, sent again:
    // see claimCall.
    if (!this.claimCall(event.tool_call_id, event.settled)) {
      return false;
    }

    this.runningCalls.set(event.tool_call_id, null);
    try {
      return await this.runToolCall(runId, event);
    } catch (error) {
      this.releaseHeldWord(runId, event.tool_call_id);

      throw error;
    }
  }

  /**
   * releaseHeldWord takes a call out of the running set and delivers what the stream said of it
   * while it ran, when it said anything. A call the engine reported is out of the set already,
   * and so is every call of a run the engine no longer holds the memory of: both release
   * nothing.
   */
  private releaseHeldWord(runId: string, toolCallId: string): void {
    if (this.handledRunId !== runId) {
      return;
    }

    const held = this.runningCalls.get(toolCallId);
    this.runningCalls.delete(toolCallId);
    held?.();
  }

  /**
   * holdWhileRunning keeps what the stream says of a call the engine is still running, as the
   * report it would have made, and answers whether it did. The first word is the one kept: a
   * failed `tool-result` follows the `tool-abandoned` of a call the run gave up on.
   */
  private holdWhileRunning(toolCallId: string, report: () => void): boolean {
    if (!this.runningCalls.has(toolCallId)) {
      return false;
    }

    if (this.runningCalls.get(toolCallId) === null) {
      this.runningCalls.set(toolCallId, report);
    }

    return true;
  }

  /** runToolCall is the handling of a claimed client tool call: see {@link handleToolCall}. */
  private async runToolCall(
    runId: string,
    event: Extract<AgentEvent, { type: "tool-call" }>,
  ): Promise<boolean> {
    const { bus, ctx, recoveryFor, stateDelta } = this.config;

    this.setState("running");
    // Surface the tool by name as the dispatch begins so the host's activity
    // line reflects the action while it runs, not only once it settles.
    this.tell((observer) => observer.onToolActivity?.(event.name));
    // The structured twin: the host reads the call's name, raw input and id to
    // derive the workspace target it is about to touch (e.g. the segment an
    // edit will lock) and to record the call as a durable activity row keyed by
    // its id, which the display summary cannot carry. Fired before the bus
    // dispatch so the host can arm ahead of the mutation.
    this.tell((observer) => observer.onToolCall?.(event.name, event.input, event.tool_call_id));
    // The model only emits tool calls; the bus is the sole executor and
    // re-validates the unknown input against the tool's own schema before
    // running it. The name and input arrive as a runtime string/unknown off the
    // wire, so this goes through dispatchFromModel, the type-unchecked entry
    // whose runtime gate (unknown-tool, capability, Zod) matches the typed
    // dispatch, plus the one gate only a model-issued call needs: a tool
    // withheld from the manifest is refused rather than run. The outcome is
    // posted straight back so the run can react.
    // Read the workspace immediately either side of the dispatch, so the
    // result can carry what the call MOVED rather than leaving the model to
    // infer it from a prose summary. Both reads are synchronous: an await
    // between them would let an unrelated update land in the gap and be
    // reported as this tool's doing.
    const before = stateDelta?.capture(ctx);
    const result = await bus.dispatchFromModel(ctx, event.name, event.input);
    const moved =
      stateDelta && before !== undefined
        ? stateDelta.diff(before, stateDelta.capture(ctx))
        : undefined;
    // A successful dispatch with a human summary refines the activity line to
    // what the tool actually did; a failure or summary-less success leaves the
    // tool name in place rather than blanking the line mid-run.
    if (result.ok && result.summary) {
      this.tell((observer) => observer.onToolActivity?.(result.summary));
    }

    // Settle the activity row the host recorded for this call from the bus
    // result: the summary on success, an `abandoned` marker when the USER declined
    // the in-chat confirmation, and the failure text for every other rejection. A
    // decline is a choice, not a failure: it settles dimmed like a dropped server
    // tool rather than the red error a genuine rejection shows. The bus tags a
    // denied confirmation with the stable `confirmation-denied` code (ctx.confirm
    // returned false), which is what distinguishes it from a handler error. The
    // gateway post below makes no such distinction: a decline is posted as a
    // failing tool-result.
    // Resolved once and used twice: the host renders it beside the failure, and
    // the gateway post below carries it to the model. Two lookups could not
    // disagree today, but they would be free to later.
    const recovery = result.ok ? undefined : recoveryFor?.(event.name, result.code);

    // The engine makes this call's report here, so from this line on whatever the stream says
    // about the call is dropped. The id is recorded at the report and no earlier: a call whose
    // handling threw before it (the bus or the state delta) was reported by nobody,
    // and the stream's `tool-abandoned` or `tool-result` is then what settles the host's row.
    // A read hands over its next frame only once this one is handled, so the read that carried
    // the call states nothing about it ahead of the report.
    //
    // And only while the memory is still this run's: a start, or a resume of another run, made
    // while the tool ran has emptied it for the run the engine reads now, in which the same id
    // is another call's.
    if (this.handledRunId === runId) {
      this.dispatchedCalls.add(event.tool_call_id);
      // The call stops running here, and what the stream said of it while it ran goes with it.
      this.runningCalls.delete(event.tool_call_id);
    }

    this.tell((observer) =>
      observer.onToolResult?.(
        event.tool_call_id,
        result.ok
          ? { status: "ok", summary: result.summary }
          : result.code === "confirmation-denied"
            ? { status: "abandoned" }
            : { error: result.error, recovery, status: "error" },
      ),
    );

    // On success forward the tool's STRUCTURED data alongside the summary,
    // trimmed to a cap by collection rather than by bytes. A read tool's
    // whole purpose is the payload (a terrain grid, the studio snapshot,
    // the overlay catalog), and a model that receives only "sampled 144
    // cells" cannot reason about the ground it just measured, nor choose the
    // next tool from what it found. The summary stays as the display line.
    //
    // On failure forward the bus's machine-readable `code` alongside the
    // error so the run branches on the KIND of failure (a never-retry
    // invalid-input vs a retryable conflict) rather than parsing the human
    // string; an unclassified failure omits it, and success omits it entirely.
    // The code is narrowed to the wire's vocabulary first: the bus classifies a
    // few human-only pointer failures the stream has no member for.
    await this.postInput(runId, {
      ok: result.ok,
      tool_call_id: event.tool_call_id,
      type: "tool-result",
      ...(result.ok
        ? { result: buildToolResultPayload(result.summary, result.data, moved) }
        : {
            code: toWireErrorCode(result.code),
            error: result.error,
            // What to do about THIS failure of THIS tool, when the playbook
            // says. It rides the failing result rather than the prompt so it
            // costs nothing for the codes that never fire.
            ...(recovery ? { recovery } : {}),
          }),
    });

    return false;
  }

  /**
   * handleConfirmRequired puts a server tool's confirmation to the host gate and posts the
   * decision back into the run that asked. It answers false: a confirmation never ends the
   * run.
   */
  private async handleConfirmRequired(
    runId: string,
    event: Extract<AgentEvent, { type: "confirm-required" }>,
  ): Promise<boolean> {
    // A confirmation the stream marks settled, or one this run already answered, sent
    // again: see claimCall.
    if (!this.claimCall(event.tool_call_id, event.settled)) {
      return false;
    }

    this.setState("running");
    // A destructive SERVER tool runs on the gateway, so the bus cannot gate
    // it; the host confirm modal does, and the decision is signalled back. The
    // host composes the prompt from the tool's name, which is all that crosses
    // this seam.
    const approved = await this.config.confirmServerTool({ name: event.name });
    await this.postInput(runId, {
      approved,
      tool_call_id: event.tool_call_id,
      type: "confirm",
    });

    return false;
  }

  /**
   * handleDone reports how the run ended and ends the read, unless a start or a resume made
   * from the callback has already replaced it. It answers true: `done` is the one terminal.
   */
  private handleDone(runId: string, event: Extract<AgentEvent, { type: "done" }>): boolean {
    // The one terminal: it is the last frame on the stream, and the only one that
    // knows how the run ended. The run is finished, so it is owed no close, and that is
    // settled before onRunEnd: a start the host makes from the callback leaves this run
    // behind without posting one. That start or resume has replaced this read by the time
    // the callback returns: the state is then the new run's, and ending it here would stop
    // that read before it opened.
    if (this.unfinishedRunId === runId) {
      this.unfinishedRunId = null;
    }

    const generation = this.readGeneration;
    this.tell((observer) => observer.onRunEnd?.(event.reason));
    if (generation === this.readGeneration) {
      this.setState("ended");
    }

    return true;
  }

  /**
   * handleToolResult reports a call's outcome as the stream states it, unless the call is one
   * the engine ran and reported itself. It answers false.
   */
  private handleToolResult(event: Extract<AgentEvent, { type: "tool-result" }>): boolean {
    // The gateway's echo of the answer the engine posted for a call it ran: the bus
    // result already reported that call, so the echo is dropped whole.
    if (this.dispatchedCalls.has(event.tool_call_id)) {
      return false;
    }

    // A call's outcome as the run recorded it, with nothing to dispatch and nothing
    // to post back. It is a server tool's (the gateway runs it), or the outcome
    // replayed behind a call the stream marks settled (the engine drops that call's
    // frame). A summary is live activity, so it goes to the host's activity line when
    // present, and the host settles the activity row keyed by the call id. A server
    // tool and a settled call report no call, so the host may hold no running row for
    // the id and appends an already-settled one instead.
    const report = (): void => {
      const { summary } = event;
      if (summary) {
        this.tell((observer) => observer.onToolActivity?.(summary));
      }

      this.tell((observer) =>
        observer.onToolResult?.(
          event.tool_call_id,
          event.ok
            ? { status: "ok", summary: event.summary }
            : { error: event.error, status: "error" },
        ),
      );
    };

    // A call the engine is still running is reported from the bus result when the tool
    // settles, so the stream's word waits for that: see holdWhileRunning.
    if (!this.holdWhileRunning(event.tool_call_id, report)) {
      report();
    }

    return false;
  }

  /**
   * handleToolAbandoned reports a call the run gave up on, unless the call is one the engine
   * ran and reported itself. It answers false.
   */
  private handleToolAbandoned(event: Extract<AgentEvent, { type: "tool-abandoned" }>): boolean {
    // The run gave up on a call the engine ran and reported: the abandonment crossed
    // the engine's answer, and the bus result stays the one report.
    if (this.dispatchedCalls.has(event.tool_call_id)) {
      return false;
    }

    // A call the run gave up on: a client call nobody answered or a server tool's
    // confirmation nobody decided, in this read or in the replay behind a call the
    // stream marks settled. There is nothing to dispatch and nothing to post back,
    // and the host settles the activity row for the call id so a recorded call never
    // hangs as still running.
    //
    // The reason rides along because a timeout and a closed run are
    // indistinguishable to someone watching and completely different in meaning: a
    // timeout means nothing came back, while a closed run is the user's own doing
    // and is not a fault. A gateway that sends no reason leaves it absent, and the
    // row settles with none.
    const report = (): void => {
      this.tell((observer) =>
        observer.onToolResult?.(event.tool_call_id, {
          abandonedReason: event.reason,
          status: "abandoned",
        }),
      );
    };

    // A call the engine is still running is reported from the bus result when the tool
    // settles, so the stream's word waits for that: see holdWhileRunning.
    if (!this.holdWhileRunning(event.tool_call_id, report)) {
      report();
    }

    return false;
  }

  /**
   * setState records the lifecycle transition and notifies the observer only on
   * an actual change, so the host does not re-render on a no-op.
   *
   * Every report, a no-op included, drops the hold the sends being posted have on `running`:
   * whatever speaks here (a frame, a close, a new run) owns the state from then on. A send
   * reports its own `running` through {@link reportState}, which keeps the hold.
   */
  private setState(next: AgentEngineState): void {
    this.sendHold = null;
    this.reportState(next);
  }

  /**
   * reportState is {@link setState} without the drop of the hold, for the one report that is
   * the hold's own: the `running` of a send.
   *
   * The observer is told a state that differs from the one it was told last, which is the
   * engine's own state but while a start readies its run ({@link beginRun}).
   */
  private reportState(next: AgentEngineState): void {
    this.state = next;
    if (this.reported === next) {
      return;
    }

    this.reported = next;
    this.tell((observer) => observer.onStateChange?.(next));
  }

  /**
   * tell hands the observer one report. The observer answers nothing the run waits on, so a
   * callback that throws is a defect of the host's own rendering and never the run's: its fault
   * reaches the program through {@link surfaceFault}, and the read goes on.
   */
  private tell(report: (observer: AgentObserver) => void): void {
    try {
      report(this.config.observer);
    } catch (fault) {
      surfaceFault(fault);
    }
  }

  /**
   * postInput sends one input frame back into the run `runId` names, the run that asked
   * for it, and reports a failure as a fault in the conversation instead of throwing.
   *
   * The catch is the point. `start()` ends with `await this.run(runId)`, so the whole
   * consume loop lives inside the start promise, and an unguarded rejection here would
   * leave `handle()` as a fault of the engine's own: the read would end for good, and
   * `start()` would reject into the host's START error path. A network blip on turn
   * twelve would then render "could not start", clear the started guard and drop the run
   * id, so the still-alive gateway run could never be resumed and the model's call would
   * expire as `tool-abandoned` with the user told nothing true about why.
   *
   * Reporting and continuing is the right shape: the run is still open, the stream is
   * still readable, and the gateway abandons the unanswered call on its own timeout so
   * the model can replan. What is lost is one tool result, which is a turn-level fault,
   * not a session-level one. A run a later start or resume replaced has nobody reading
   * it, so a failure to answer it is dropped rather than reported into the run that
   * replaced it. So is a failure to answer a run the engine has stopped reading, after a
   * {@link close} or a {@link dispose}: the host ended that conversation, and an error line
   * under it would report a fault in a run nobody is in.
   *
   * The message is deliberately empty. A fetch rejection carries an English,
   * internal string, and the host resolves an empty message to its own localized
   * generic line, the same rule the run's other self-raised terminals follow.
   */
  private async postInput(runId: string, input: AgentInput): Promise<void> {
    try {
      await this.config.transport.sendInput(runId, input);
    } catch {
      if (this.currentRunId === runId && this.state !== "ended") {
        this.tell((observer) => observer.onError?.(""));
      }
    }
  }
}
