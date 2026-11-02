import type { AgentRunCreateParams } from "@mountaya/client";
import type {
  AgentEvent,
  AgentInput,
  AgentStreamHandlers,
  AgentSubscribeOptions,
  AgentTransport,
} from "@mountaya/client/events";

import { localId } from "../../rules/uuid.js";

/**
 * AgentScriptedTransport is an {@link AgentTransport} that reaches no server, with the two
 * controls a test or an offline demo drives a run's stream by. It is what
 * {@link createAgentScriptedTransport} answers, and it drops into an `AgentEngine` wherever the
 * live transport does.
 *
 * A run's stream keeps every event pushed into it, in order, and numbers each: a frame carries
 * an id of its own, the same on every delivery. A subscriber that names no position is handed
 * the history from its first event and then each event as it is pushed, so a second read of a
 * run replays it, as the gateway replays a run to such a reader. A subscriber that names one
 * (`lastEventId`, the id of a frame it holds) is handed what stands after that frame and then
 * the live feed, so a reader that kept its transcript reads on and is handed nothing a second
 * time. A position the run never named is read as none. A read that begins past the run's
 * terminal event has nothing left to read and closes with `onClose("ended")`.
 *
 * A replayed `tool-call` or `confirm-required` the run was answered for carries `settled: true`,
 * as the gateway marks one whose outcome its stream holds. The answer to a client tool call is
 * written to the stream as the `tool-result` the gateway echoes it as, so a reader with no
 * memory of the run is replayed the call and its outcome. The echo is written at the end of
 * the stream, or before the terminal `done` when the run ended in the turn that called, since
 * a read closes on that event. A call the stream already holds an outcome for takes no second
 * one. A confirmation's outcome is the tool's own, which a server
 * runs: it is in the replay only when the script pushed one.
 *
 * @example
 * ```ts
 * import { createAgentScriptedTransport, type AgentScriptedTransport } from "@mountaya/elements/agent";
 *
 * const transport: AgentScriptedTransport = createAgentScriptedTransport((message) => [
 *   { text: `You said: ${message}`, type: "message-delta" },
 *   { type: "awaiting-input" },
 * ]);
 * const { runId } = await transport.startRun({
 *   client_tools: [],
 *   message: "hello",
 *   organization_id: "9b2f6c1e-5d7a-4e0b-8c3f-1a2b3c4d5e6f",
 * });
 *
 * transport.pushEvents(runId, [{ text: "One more thing.", type: "message-delta" }]);
 * transport.endRun(runId);
 * ```
 */
export interface AgentScriptedTransport extends AgentTransport {
  /**
   * endRun pushes the terminal `done`, with the reason `completed`, into the run's stream. Every
   * read of the run ends on it with `onClose("terminal")`. A run that was never started is
   * ignored.
   */
  endRun: (runId: string) => void;
  /**
   * pushEvents appends events to the run's stream, in order, as they would arrive off the wire.
   * A subscriber waiting on the stream receives them at once, and one that subscribes later
   * receives them in the replay. A run that was never started is ignored.
   */
  pushEvents: (runId: string, events: readonly AgentEvent[]) => void;
}

/**
 * RunStream is the controllable backing of one run's single persistent event stream: the
 * history of every event pushed into it, read by any number of subscribers. `subscribe`
 * delivers the history in order through onFrame, then waits for the next push, and fires
 * `onClose("terminal")` once it delivers a terminal event. It is the offline stand-in for the
 * gateway holding one SSE connection open across a multi-turn run, and for the gateway
 * replaying the run to a reader that reopens it.
 */
interface RunStream {
  /**
   * answer records that the run received its answer for the call `toolCallId` names, and writes
   * `outcome` to the stream when the answer states one the stream does not hold yet.
   */
  answer: (toolCallId: string, outcome?: AgentEvent) => void;
  push: (events: readonly AgentEvent[]) => void;
  subscribe: (handlers: AgentStreamHandlers, options?: AgentSubscribeOptions) => () => void;
}

/** RecordedEvent is one event of a run's history, with the id every delivery of it carries. */
interface RecordedEvent {
  readonly event: AgentEvent;
  readonly id: string;
}

/**
 * terminalTypes are the event types that close a scripted run's stream once
 * pushed, matching the session's own terminal set so a scripted run ends exactly
 * where a live one would.
 */
const terminalTypes: ReadonlySet<AgentEvent["type"]> = new Set(["done"]);

/** RunRecord is what the readers of one run share: its history, and who waits at its end. */
interface RunRecord {
  /** Answers an event as a subscriber reads it, with the marker of a call the run answered. */
  readonly delivered: (event: AgentEvent) => AgentEvent;
  readonly history: readonly RecordedEvent[];
  /** One entry per subscriber waiting at the end of the history, each the call that resumes it. */
  readonly waiting: Set<() => void>;
}

/**
 * readRun is one subscriber's read of a run: the history through `onFrame`, from its first event
 * or from after the frame `options.lastEventId` names, then each event as it is pushed.
 *
 * It is the read {@link createRunStream} describes, held apart from the stream's own state. It
 * answers the teardown, which the subscriber's unsubscribe and the abort of `options.signal`
 * both run.
 */
const readRun = (
  run: RunRecord,
  handlers: AgentStreamHandlers,
  options?: AgentSubscribeOptions,
): (() => void) => {
  const signal = options?.signal;
  // Torn down before the read began: read nothing and fire nothing. A deliberate abort
  // delivers no callback, on this transport as on the live one.
  if (signal?.aborted) {
    return () => {};
  }

  let active = true;
  // This subscriber's place in the history: the index of the next event it reads. A reader
  // that names a frame begins after it, and an id the run never gave finds no frame, which
  // is the first event.
  const named = options?.lastEventId;
  let position = named === undefined ? 0 : run.history.findIndex((entry) => entry.id === named) + 1;
  // A read that begins past the terminal event reads nothing: the echo of a late answer is
  // written before that event, so nothing is ever recorded behind it.
  const beginsPastTheEnd = run.history
    .slice(0, position)
    .some(({ event }) => terminalTypes.has(event.type));
  let wake: (() => void) | null = null;

  // release drops the abort hook. It runs when the read ends for any reason, because the
  // caller's signal can outlive this stream by far (one signal a host opens every stream
  // under), and a hook left on it holds the read and its handlers for as long as the
  // signal lives.
  const release = (): void => {
    signal?.removeEventListener("abort", teardown);
  };

  const teardown = (): void => {
    active = false;
    release();
    // Resume a waiting read so its loop sees `active` is false and exits without firing a
    // callback: the subscriber asked for the teardown.
    const resume = wake;
    wake = null;
    if (resume !== null) {
      run.waiting.delete(resume);
      resume();
    }
  };

  signal?.addEventListener("abort", teardown, { once: true });

  void (async () => {
    if (beginsPastTheEnd) {
      // On a microtask, so the caller holds its unsubscribe before the callback fires.
      await Promise.resolve();
      if (active) {
        active = false;
        release();
        handlers.onClose("ended");
      }

      return;
    }

    while (active) {
      const entry = run.history[position];
      if (entry === undefined) {
        // Read to the end: wait until the next push, or a teardown, resumes this read.
        await new Promise<void>((resolve) => {
          wake = resolve;
          run.waiting.add(resolve);
        });
        wake = null;

        continue;
      }

      position += 1;
      try {
        // Awaiting onFrame is the backpressure: the next event waits on it.
        await handlers.onFrame({ event: run.delivered(entry.event), id: entry.id });
      } catch (error) {
        // The subscriber's own fault ends the read and is reported once, as thrown. After a
        // teardown nothing is reported: the subscriber has left.
        if (active) {
          active = false;
          release();
          handlers.onError(error);
        }

        return;
      }

      if (active && terminalTypes.has(entry.event.type)) {
        active = false;
        release();
        handlers.onClose("terminal");

        return;
      }
    }
  })();

  return teardown;
};

/**
 * createRunStream builds one run's controllable stream. push appends events to the history,
 * each under the next id of the run, and wakes every waiting subscriber. subscribe reads the
 * history through onFrame, from its first event or from after the frame `lastEventId` names,
 * awaiting each call so it backpressures as the live read does, then waits for the
 * next push, and fires `onClose("terminal")` once it delivers a terminal event so the session's
 * consumer settles. A frame handler that throws or rejects ends the read through onError with
 * the fault as it was thrown, which is what the live reader does with one. The returned
 * unsubscribe stops the read and fires no callback from then on, mirroring the live
 * transport's abort teardown.
 *
 * A `signal` tears the read down on abort exactly as the unsubscribe does, so a caller that
 * aborts without unsubscribing still leaves nothing waiting: the live transport forwards its
 * signal to the fetch, and this stand-in must not be the one place a torn-down session keeps
 * an async loop alive.
 */
const createRunStream = (): RunStream => {
  const history: RecordedEvent[] = [];
  // How many events the run has recorded: the next one's id. An id is the event's own, so the
  // echo written before a terminal event takes the next id and not its neighbour's.
  let recorded = 0;
  const record = (event: AgentEvent): RecordedEvent => {
    recorded += 1;

    return { event, id: String(recorded) };
  };
  // The ids of the calls and the confirmations the run was answered for.
  const answered = new Set<string>();
  // One entry per subscriber waiting at the end of the history, each the call that resumes it.
  const waiting = new Set<() => void>();

  // delivered answers the event as a subscriber reads it: a call or a confirmation the run
  // was answered for carries the marker the gateway puts on one whose outcome its stream holds.
  // A first delivery never carries it, because the answer follows the delivery.
  const delivered = (event: AgentEvent): AgentEvent =>
    (event.type === "tool-call" || event.type === "confirm-required") &&
    answered.has(event.tool_call_id)
      ? { ...event, settled: true }
      : event;

  const stream: RunStream = {
    answer: (toolCallId, outcome) => {
      answered.add(toolCallId);

      const isSettled = history.some(
        ({ event }) =>
          (event.type === "tool-result" || event.type === "tool-abandoned") &&
          event.tool_call_id === toolCallId,
      );
      if (outcome === undefined || isSettled) {
        return;
      }

      // A run that ended in the turn that called holds its terminal event already, and a read
      // closes on it. The echo goes before it: a read still short of that event reads the
      // echo and then the end, and no read is waiting past it.
      const terminal = history.findIndex(({ event }) => terminalTypes.has(event.type));
      if (terminal === -1) {
        stream.push([outcome]);
      } else {
        history.splice(terminal, 0, record(outcome));
      }
    },
    push: (events) => {
      history.push(...events.map(record));
      // Wake every waiting subscriber so each reads the events just pushed.
      const resumes = [...waiting];
      waiting.clear();
      for (const resume of resumes) {
        resume();
      }
    },
    subscribe: (handlers, options) => readRun({ delivered, history, waiting }, handlers, options),
  };

  return stream;
};

/**
 * echoOf answers the `tool-result` event a run's stream holds for the answer to a client tool
 * call: whether it succeeded, its payload as `data`, and its failure message. It is what the
 * gateway mirrors back for an answer, so a scripted replay settles a call as a live one does.
 */
const echoOf = (answer: Extract<AgentInput, { type: "tool-result" }>): AgentEvent => ({
  ok: answer.ok,
  tool_call_id: answer.tool_call_id,
  type: "tool-result",
  ...(answer.result === undefined ? {} : { data: answer.result }),
  ...(answer.error === undefined ? {} : { error: answer.error }),
});

/**
 * createAgentScriptedTransport is the transport that reaches no server: each run owns a single
 * persistent stream, and a user message is resolved to that turn's AgentEvent[]
 * and pushed into the open stream, exercising the exact AgentEngine → bus path a
 * live SSE run drives. It is generic: the caller injects the message → events
 * resolver, so this package keeps no domain knowledge of any surface's tool set.
 *
 * Multi-turn rides one stream: the start message seeds turn one; each follow-up
 * `user-message` input pushes the next turn's events into the same open stream.
 * tool-result and confirm inputs are the session answering the run: the run remembers the call
 * each one answers, a later read replays that call as settled, and a tool-result is written to
 * the stream as its echo (see {@link AgentScriptedTransport}). A `close` input pushes a terminal
 * `done`. A turn that ends in `awaiting-input` keeps the stream open for the next message, and
 * the run ends when a terminal event is pushed, by a `close` input or by `endRun`.
 *
 * Each run's id is a version 4 UUID, minted on a page outside a secure context too.
 *
 * @param resolve Answers the events of the turn a user message opens, the start's message
 *   included.
 */
export const createAgentScriptedTransport = (
  resolve: (message: string) => AgentEvent[],
): AgentScriptedTransport => {
  const streams = new Map<string, RunStream>();

  const streamFor = (runId: string): RunStream | undefined => streams.get(runId);

  const startRun = async (params: AgentRunCreateParams): Promise<{ runId: string }> => {
    const runId = localId();
    const stream = createRunStream();
    streams.set(runId, stream);
    stream.push(resolve(params.message));

    return { runId };
  };

  const sendInput = async (runId: string, input: AgentInput): Promise<void> => {
    const stream = streamFor(runId);
    if (!stream) {
      return;
    }

    if (input.type === "user-message") {
      stream.push(resolve(input.content));
    } else if (input.type === "close") {
      stream.push([{ reason: "completed", type: "done" }]);
    } else if (input.type === "tool-result") {
      stream.answer(input.tool_call_id, echoOf(input));
    } else if (input.type === "confirm") {
      stream.answer(input.tool_call_id);
    }
  };

  const subscribe = (
    runId: string,
    handlers: AgentStreamHandlers,
    options?: AgentSubscribeOptions,
  ): (() => void) => {
    const stream = streamFor(runId);
    if (!stream) {
      // No run was started for this id: close immediately with no terminal, on a
      // microtask so the caller has its unsubscribe before any callback fires.
      queueMicrotask(() => handlers.onClose("ended"));

      return () => {};
    }

    return stream.subscribe(handlers, options);
  };

  const pushEvents = (runId: string, turnEvents: readonly AgentEvent[]): void => {
    streamFor(runId)?.push(turnEvents);
  };

  const endRun = (runId: string): void => {
    streamFor(runId)?.push([{ reason: "completed", type: "done" }]);
  };

  return { endRun, pushEvents, sendInput, startRun, subscribe };
};
