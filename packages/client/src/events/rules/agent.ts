import { MountayaApiError, MountayaConfigurationError } from "../../core/rules/errors.js";
import type { MountayaTransport } from "../../core/rules/transport.js";
import { postAgentRun, postAgentRunInput } from "../../rest/operations.gen.js";
import type {
  AgentRunCreateParams,
  AgentRunEvent,
  AgentRunEventType,
  AgentRunInputParams,
} from "../../rest/schema.gen.js";
import { openDeclaredSseStream } from "./openSseStream.js";
import type { SseFrame } from "./sse.js";

/**
 * An agent run's event stream: starting a run, feeding input into it, and reading what it
 * emits.
 *
 * The collaboration streams beside this one do the same job for a different protocol, and
 * the two are deliberately not one. What they share (opening the stream, framing
 * it, stamping the credential) is {@link openSseStream} and `MountayaTransport.streamSeam`. What
 * is written twice is the lifecycle: a run starts, ends and can be resumed, where a change feed
 * has none of those.
 */

/**
 * agentRunEventTypes is every event type a run can emit, and the assertion that this
 * module knows exactly the set the contract declares.
 *
 * Both `satisfies` clauses matter and they fail in opposite directions: keyed on
 * `AgentRunEventType` it fails when the contract gains a type this file has not listed (the
 * frame would otherwise be dropped with nothing said), and keyed on the union's own
 * discriminant it fails when this file lists one the contract does not declare, a frame
 * shape nothing can ever send.
 */
const agentRunEventTypes = {
  "awaiting-input": "awaiting-input",
  "budget-exhausted": "budget-exhausted",
  "checks-unmet": "checks-unmet",
  "confirm-required": "confirm-required",
  done: "done",
  error: "error",
  message: "message",
  "message-delta": "message-delta",
  reconnect: "reconnect",
  "tool-abandoned": "tool-abandoned",
  "tool-call": "tool-call",
  "tool-result": "tool-result",
} satisfies Record<AgentRunEventType, AgentRunEvent["type"]> satisfies Record<
  AgentRunEvent["type"],
  AgentRunEventType
>;

/** AgentEvent is one decoded frame off a run's event stream. */
export type AgentEvent = AgentRunEvent;

/** AgentInput is one input signal sent into a running run. */
export type AgentInput = AgentRunInputParams;

/**
 * agentTerminalEventTypes are the event types that end a run: once one is seen the
 * stream is finished and the read stops rather than waiting on the server to hang up.
 * `done` is the sole terminal: an ended run always finishes with one.
 */
export const agentTerminalEventTypes: ReadonlySet<AgentEvent["type"]> = new Set([
  agentRunEventTypes.done,
]);

/**
 * AgentStreamFrame is one decoded frame paired with its stream position id. A reader
 * records the id of the last frame it consumed, so a reconnect passes it back as
 * `Last-Event-ID` and resumes after it. `id` is the record's own `id:` field, and absent where
 * the record names none: on the API's stream a `message-delta` carries none, since a delta
 * is live and never replayed, and every other frame is numbered. A reader that holds no id
 * resumes as a full replay.
 */
export interface AgentStreamFrame {
  /** The decoded event, discriminated on `type`. */
  event: AgentEvent;
  /** The record's own `id:`, the position a resume passes back; absent where it names none. */
  id?: string | undefined;
}

/**
 * AgentStreamCloseReason distinguishes how a run's stream finished without an error:
 * `terminal` means a terminal event was seen, so the run is over; `reconnect` means the API ended
 * the stream and asks for a reopen at once. It says so with a `reconnect` event, when the
 * credential the stream was opened with ends (the session token expires or the key is revoked)
 * and when it cannot keep delivering the stream (`interrupted`: the reader fell behind or the
 * subscription was lost), and a close at or after the token's expiry says the same. None is a
 * failure: the reopen goes at once with the token the client holds then, a new one where the
 * credential ended and the one already held where the stream was interrupted, and the last event
 * id. `ended` means the body closed with no terminal, which mid-run is the server hanging up
 * between turns: a candidate for a resume rather than the end of the run.
 */
export type AgentStreamCloseReason = "terminal" | "reconnect" | "ended";

/**
 * AgentStreamHandlers are the callbacks a subscriber wires into a run's event stream. The
 * transport drives them as it reads: `onFrame` per decoded frame, `onSkippedFrame` per frame it
 * skips, `onLastEventId` when the run's position moves without a frame to carry it, then exactly
 * one of `onClose` (finished cleanly) or `onError` (it failed). An abort is the subscriber's own
 * teardown and fires neither.
 */
export interface AgentStreamHandlers {
  /** onClose is told once the stream finished with no error, and why. */
  onClose: (reason: AgentStreamCloseReason) => void;
  /**
   * onError receives the failure once. It is an error of the client's family, except a fault the
   * subscriber's own `onFrame`, `onSkippedFrame` or `onLastEventId` threw, which arrives as it was
   * thrown: an open the API refused raises the class a request answered the same way raises, and
   * a connection that failed or broke off raises a `MountayaConnectionError` naming
   * `getAgentRunEvents`.
   */
  onError: (error: unknown) => void;
  /**
   * onFrame receives one decoded frame. It is awaited, so returning a promise backpressures
   * the read: the next frame is pulled only once the current one is handled, which throttles
   * the stream to tool dispatch rather than letting frames pile up ahead of their effects.
   */
  onFrame: (frame: AgentStreamFrame) => void | Promise<void>;
  /**
   * onLastEventId receives the run's stream position when it moves to one no frame carries: a
   * record that names an `id:` and no event, or an empty `id:`, which clears the position and
   * arrives as `undefined`. A subscriber keeping a resume cursor records it as it records a
   * frame's id, so a reopen resumes from the last position the stream named.
   *
   * A frame {@link decodeAgentFrame} skips (a kind this build does not know, or a payload that is
   * not an object) is neither handed to onFrame nor reported here, whatever id it carries, so its
   * position reaches a cursor only once a later frame or record names one. A reopen before then
   * replays it, and it is skipped again.
   */
  onLastEventId?: ((lastEventId: string | undefined) => void) | undefined;
  /**
   * onSkippedFrame is told of each frame the stream delivers that {@link decodeAgentFrame} skips:
   * one naming an event this build does not know, or carrying data it cannot read. Nothing of it
   * is handed over, and it moves no position, but it is a frame the stream delivered, so a reader
   * counting what an open delivered, as a reconnect policy does to tell an open that made progress
   * from one that did not, counts it. A `reconnect`, which is the transport's own, is not one.
   */
  onSkippedFrame?: (() => void) | undefined;
}

/**
 * AgentWriteOptions tune one write into a run: starting it, or delivering input into it.
 */
export interface AgentWriteOptions {
  /**
   * The `Idempotency-Key` the write sends on every attempt. Left out, the client draws one for
   * the call. A caller that asks again itself after a failure passes the key it drew for the first
   * ask, so a start whose answer was lost is answered with the run it started rather than a second
   * run.
   */
  readonly idempotencyKey?: string | undefined;
}

/**
 * AgentSubscribeOptions tune one open. `lastEventId` resumes the durable history after a
 * position (the server replays past it before resuming the live feed); `signal` tears the
 * open stream down from outside, exactly as the returned unsubscribe does.
 */
export interface AgentSubscribeOptions {
  /** The position to resume after, sent as `Last-Event-ID`; left out, the run replays whole. */
  lastEventId?: string | undefined;
  /** Closes the stream once it aborts, as the unsubscribe `subscribe` returns does. */
  signal?: AbortSignal | undefined;
}

/**
 * AgentTransport is the seam an agent session drives: start a run, deliver input into it,
 * and read its events frame by frame.
 *
 * A session takes this interface rather than a client, so an offline or scripted
 * implementation is a plain object. {@link createAgentTransport} is the live one, which gives up
 * an open that never answers and a stream gone silent as connection errors. A transport of your
 * own bounds both waits the same way: the engine waits as long as `subscribe` says nothing. It
 * reports `onClose("terminal")` only after it has handed over a `done`.
 */
export interface AgentTransport {
  /**
   * sendInput delivers one input signal into a running run, resolving once the API took it.
   *
   * @throws the `MountayaApiError` class the API's refusal maps to, or a
   *   `MountayaConnectionError` when no answer arrived; in the live transport, a
   *   `MountayaConfigurationError` before anything is sent for a routing update naming a server
   *   tool under a publishable key.
   */
  sendInput: (runId: string, input: AgentInput, options?: AgentWriteOptions) => Promise<void>;
  /**
   * startRun starts a run and answers its id, which `sendInput` and `subscribe` take.
   *
   * @throws the `MountayaApiError` class the API's refusal maps to, including a 202 that names no
   *   run, or a `MountayaConnectionError` when no answer arrived; in the live transport, a
   *   `MountayaConfigurationError` before anything is sent for a start naming a server tool under
   *   a publishable key.
   */
  startRun: (
    params: AgentRunCreateParams,
    options?: AgentWriteOptions,
  ) => Promise<{ runId: string }>;
  /**
   * subscribe opens a run's event stream and returns the function that closes it. Every failure
   * reaches `handlers.onError`; the call itself never throws.
   */
  subscribe: (
    runId: string,
    handlers: AgentStreamHandlers,
    options?: AgentSubscribeOptions,
  ) => () => void;
}

/** AgentRunAccepted is the 202 a run start answers with, as the contract declares it. */
type AgentRunAccepted = Awaited<ReturnType<typeof postAgentRun>>;

/**
 * runIdFrom reads the run id out of the 202 the start answers with. The contract answers the run
 * it started at `data`, and its `id` is the `run_id` the input, events and feedback operations
 * take.
 *
 * Typed off the generated operation, which reads the 202 like a 200 or a 201, so the path is
 * the contract's rather than a transcription of it: a transcribed path the contract does not
 * declare fails every start against the real API while a test encoding the same wrong shape
 * passes. It is still read defensively, because the transport asserts a body's type rather
 * than validating it: a start that answered something else would otherwise produce an
 * undefined run id that fails several frames later.
 */
const runIdFrom = (body: AgentRunAccepted | undefined): string | undefined => {
  const id: unknown = body?.data?.id;

  return typeof id === "string" && id !== "" ? id : undefined;
};

/**
 * decodeAgentFrame turns one raw SSE frame into a typed event, or null to skip it.
 *
 * The `event:` line is the discriminant and the `data:` line is the payload without it, so
 * the two are combined and the event line wins over any stray `type` in the body. A frame
 * naming a type this build does not know is skipped rather than fatal, which is what makes
 * a newer server emitting a new event a compatible change. The type is looked up among the
 * table's own keys, so a name every object inherits (`constructor`, `toString`) is one this
 * build does not know.
 *
 * No date mask here: nothing in this union carries a timestamp, so the contract generates no
 * event masks for it, unlike the collaboration stream's.
 *
 * The cast is the decision this module is built on: the contract generates the union, so a
 * frame is TYPED by it rather than re-validated against a hand-written transcription. What
 * is checked at runtime is the one field the wire and the type disagree about, the
 * discriminant, which arrives on its own line, and nothing below it. A `tool-call`'s input
 * is `unknown` either way and is validated by the tool bus against the tool's own schema.
 */
export const decodeAgentFrame = (frame: SseFrame): AgentEvent | null => {
  if (!Object.hasOwn(agentRunEventTypes, frame.event)) {
    return null;
  }

  let payload: unknown;
  try {
    payload = frame.data ? JSON.parse(frame.data) : {};
  } catch {
    return null;
  }

  if (typeof payload !== "object" || payload === null) {
    return null;
  }

  // The wire's boundary: a frame is typed by the event its `event:` line names, as the contract
  // declares it, and is not validated against that type here.
  return { ...payload, type: frame.event } as AgentEvent;
};

/**
 * AGENT_EVENTS_OPERATION_ID is the operation a run's event stream opens, as the credential it
 * declares names it, and as every failure the open builds names it (a refusal, a connection
 * failure, an answer with no body to read). A failure handed on as it was thrown keeps its own
 * message.
 */
const AGENT_EVENTS_OPERATION_ID = "getAgentRunEvents";

/**
 * refuseServerToolsUnderKey refuses a run start or a routing update whose `server_tools` names
 * anything, under a publishable key: a run under a key calls no server tool, and the API answers a
 * non-empty list there with a 400 naming `server_tools`. Read off the credential the transport
 * projects for a map, which carries a publishable key exactly where the transport holds one, so a
 * share token, a secret key and the browser's own session are never refused here.
 *
 * @throws `MountayaConfigurationError` naming the operation and the engine option that sends the
 *   list, before anything is sent.
 */
const refuseServerToolsUnderKey = (
  transport: MountayaTransport,
  operationId: string,
  serverTools: readonly string[] | undefined,
): void => {
  if (serverTools === undefined || serverTools.length === 0) {
    return;
  }

  if (transport.mapCredential.publishableKey === undefined) {
    return;
  }

  throw new MountayaConfigurationError(
    `${operationId}: a run under a publishable key calls no server tool, so server_tools must be empty. Turn routesServerTools off.`,
  );
};

/** isReconnect reports whether an event is the `reconnect` that ends a stream with its credential. */
const isReconnect = (event: AgentEvent): boolean => event.type === agentRunEventTypes.reconnect;

/**
 * createAgentTransport binds an agent run's endpoints to one client's transport.
 *
 * The two writes go through the generated operations, so the path, the method and the
 * error taxonomy are the contract's. The read cannot: a run's event stream is open for as
 * long as the run lasts, and every generated reader either buffers the whole body or arms a
 * per-request timeout across it (see `MountayaTransport.streamSeam` for why). It uses `fetch`
 * rather than `EventSource` because the stream must carry the transport's credential and set
 * `Last-Event-ID` on a reconnect, and `EventSource` supports neither. An open the API refuses
 * raises the class a request answered the same way raises, read off the refusal's body.
 *
 * A start or a routing update whose `server_tools` names anything is refused before it is sent
 * under a publishable key, under which a run calls no server tool. An open waits for a session
 * token the credential's source reports on its way, as a request does. The `reconnect` event the
 * API ends a stream with, when its credential ends or when it cannot keep delivering it
 * (`interrupted`), is never handed to `onFrame`: it ends the read and closes it as `reconnect`,
 * whatever reason it names, and so does a close at or after the expiry of the token the open
 * carried, where the credential's source reports one. A frame it skips is told to
 * `onSkippedFrame`.
 */
export const createAgentTransport = (transport: MountayaTransport): AgentTransport => ({
  sendInput: async (runId, input, options) => {
    if (input.type === "manifest-update") {
      refuseServerToolsUnderKey(transport, "postAgentRunInput", input.server_tools);
    }

    await postAgentRunInput(transport, {
      body: input,
      idempotencyKey: options?.idempotencyKey,
      run_id: runId,
    });
  },
  startRun: async (params, options) => {
    refuseServerToolsUnderKey(transport, "postAgentRun", params.server_tools);

    const body = await postAgentRun(transport, {
      body: params,
      idempotencyKey: options?.idempotencyKey,
    });
    const runId = runIdFrom(body);
    if (runId === undefined) {
      throw new MountayaApiError("postAgentRun: 202 named no run", 202, []);
    }

    return { runId };
  },
  subscribe: (runId, handlers, options) => {
    const seam = transport.streamSeam;
    // When the token this open carries expires, read as the open applies it, and whether the
    // stream ended on a `reconnect`: either makes a close a prompt reopen rather than a resume.
    let expiresAt: Date | undefined;
    let reconnected = false;

    // The shared opener owns the abort, resume, read and error scaffolding; what this supplies
    // is the run's own policy: how a read outcome maps to a close reason, and a per-frame
    // handler that backpressures on the caller and stops on a terminal event.
    return openDeclaredSseStream<AgentEvent>(
      {
        // What `getAgentRunEvents` declares, stated as its generated operation states it: its
        // only security requirement pairs the key with a session token, and the stream acts as
        // the member that token names. Stating both here is what refuses a credential carrying no
        // session token, or one a source reports as minted without `user_id`, before the open;
        // the refusal reaches onError like any other failed open. No share token reaches it, which
        // the absence of `acceptsShareToken` says.
        applyAuth: (init, method) => {
          const applied = seam.applyAuth(init, method, {
            actsAsMember: true,
            operationId: AGENT_EVENTS_OPERATION_ID,
            requiresSession: true,
          });
          expiresAt = seam.sessionExpiresAt();

          return applied;
        },
        // A frame skipped is still one the stream delivered, which the subscriber is told of as it
        // is read, in order with the frames handed over.
        decode: (frame) => {
          const event = decodeAgentFrame(frame);
          if (event === null) {
            handlers.onSkippedFrame?.();
          }

          return event;
        },
        doFetch: seam.doFetch,
        lastEventId: options?.lastEventId,
        onClose: (outcome) => {
          if (outcome === "stopped") {
            handlers.onClose(reconnected ? "reconnect" : "terminal");

            return;
          }

          // The last record before a close can be lost on its way, so a close once the token
          // has expired is read as the `reconnect` the API would have written.
          const expired = expiresAt !== undefined && Date.now() >= expiresAt.getTime();
          handlers.onClose(expired ? "reconnect" : "ended");
        },
        onError: (error) => handlers.onError(error),
        onFrame: async (event, id) => {
          if (isReconnect(event)) {
            reconnected = true;

            return true;
          }

          await handlers.onFrame({ event, id });

          return agentTerminalEventTypes.has(event.type);
        },
        onLastEventId: (lastEventId) => handlers.onLastEventId?.(lastEventId),
        onResponse: (response) => {
          seam.report(response, AGENT_EVENTS_OPERATION_ID);
        },
        operationId: AGENT_EVENTS_OPERATION_ID,
        signal: options?.signal,
        // The wait for the stream's response is the client's own per-attempt budget.
        timeoutMs: seam.timeoutMs,
        // Resolved when the open is made, so a run id the path cannot carry (an empty one, or a
        // dot segment) is refused through onError like any other failed open.
        url: () =>
          seam.url(`/v1/agent/runs/${encodeURIComponent(runId)}/events`, AGENT_EVENTS_OPERATION_ID),
        waitForSession: (signal) => seam.waitForSession(AGENT_EVENTS_OPERATION_ID, signal),
      },
      // The same declaration the credential is stamped by, so a refused open names the step a
      // member reading their own run takes.
      { actsAsMember: true },
    );
  },
});
