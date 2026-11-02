import {
  type FailureDeclaration,
  isMountayaError,
  MountayaConfigurationError,
  MountayaConnectionError,
  refuseOption,
} from "../../core/rules/errors.js";
import { isHeaderValue } from "../../core/rules/headerValue.js";
import { readFailure } from "../../core/rules/responseBody.js";
import { MAX_TIMER_DELAY_MS } from "../../core/rules/retry.js";
import { type EventStreamOutcome, readEventStream } from "./eventStream.js";
import { SseBufferOverflowError, type SseFrame } from "./sse.js";

/**
 * STALL_WINDOW_MS is how long a stream may deliver nothing before the read gives it up, in
 * milliseconds: three of the 15-second intervals at which the API writes to every live event
 * stream, a comment when it has no event to send.
 *
 * A connection a proxy or a sleeping network left half-open delivers nothing and never closes, so
 * a read with no bound on its silence waits on it for as long as the page is open. The heartbeat
 * is what tells that connection from a quiet one: a run waiting on its reader's next message, or
 * a feed nobody is editing, still carries a comment every interval. Three missed ones is a
 * connection that is gone rather than a heartbeat running late. The contract states no heartbeat
 * interval, so this bound is the reader's own rather than one read off a declaration.
 */
const STALL_WINDOW_MS = 45_000;

/** SILENCE marks the wait for a chunk that {@link STALL_WINDOW_MS} ended before a chunk came. */
const SILENCE = Symbol("silence");

/** LET_GO marks the wait for a chunk that the request's own abort ended. */
const LET_GO = Symbol("let go");

/**
 * boundSilence hands the frame reader a view of `body` that pulls one chunk per read, on demand,
 * and fails the read still waiting on a chunk once {@link STALL_WINDOW_MS} passes with nothing
 * arriving, with the `MountayaConnectionError` that says so. Every chunk counts, a heartbeat
 * comment included, since a comment is what a live connection sends when it has no event.
 *
 * On demand, because only a read the reader is waiting on measures the network. Between two
 * reads the caller's frame handler holds the stream (a person approving a tool, say), and that
 * wait is the caller's: a view that read ahead would time the caller rather than the connection.
 *
 * `signal` is the request's own. Its abort (the caller's close, or the end of the read) ends a
 * wait still pending and lets go of the body's lock, so the body reads as unlocked once the read
 * is over, as a body read directly does. The body is released, never cancelled: aborting the
 * request is what lets a fetch's connection go, and a body is its opener's to cancel.
 */
const boundSilence = (
  body: ReadableStream<Uint8Array>,
  operationId: string,
  signal: AbortSignal,
): ReadableStream<Uint8Array> => {
  const reader = body.getReader();

  // A runtime that refuses to release a lock while a read is pending keeps it until the read
  // settles, which the pending wait's own end below retries after.
  const letGo = (): void => {
    try {
      reader.releaseLock();
    } catch {
      // Released once the read still pending settles; see the finally below.
    }
  };

  // Ends the wait the pull in progress has pending, if one does. Each pull races a promise of its
  // own, which the pull lets go of as it ends: a race against one promise that outlives every
  // pull adds a reaction to it per chunk, kept for as long as the stream stays open.
  let endWait: ((end: typeof LET_GO) => void) | undefined;

  // The pending wait ends first and the lock goes after, since letting go of it rejects the read
  // still pending, and the wait's end is what the race has to see.
  if (signal.aborted) {
    letGo();
  } else {
    signal.addEventListener(
      "abort",
      () => {
        endWait?.(LET_GO);
        letGo();
      },
      { once: true },
    );
  }

  return new ReadableStream<Uint8Array>(
    {
      cancel: (reason) => reader.cancel(reason),
      pull: async (controller) => {
        // A read asked for once the request is over has nothing left to read.
        if (signal.aborted) {
          controller.close();

          return;
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const ended = new Promise<typeof SILENCE | typeof LET_GO>((resolve) => {
          endWait = resolve;
          timer = setTimeout(() => resolve(SILENCE), STALL_WINDOW_MS);
        });

        try {
          const next = await Promise.race([reader.read(), ended]);
          if (next === LET_GO) {
            controller.close();

            return;
          }

          if (next === SILENCE) {
            throw new MountayaConnectionError(
              `${operationId}: the stream went silent for ${STALL_WINDOW_MS} ms, past the heartbeat every live stream carries. Reopen it from the last position it named, and check the network path to the API if it keeps going silent.`,
            );
          }

          if (next.done) {
            controller.close();
          } else {
            controller.enqueue(next.value);
          }
        } finally {
          endWait = undefined;
          clearTimeout(timer);
          if (signal.aborted) {
            letGo();
          }
        }
      },
    },
    // A read-ahead queue of none: the next chunk is asked for only when the reader asks.
    { highWaterMark: 0 },
  );
};

/**
 * openTimeoutOf reads the bound on an open's wait for its response: `timeoutMs` when the caller
 * states one, and {@link STALL_WINDOW_MS} otherwise.
 *
 * @throws `MountayaConfigurationError` for a `timeoutMs` that is not a whole number of
 *   milliseconds from 1 to 2,147,483,647, the range a timer honours, naming the operation.
 */
const openTimeoutOf = (timeoutMs: number | undefined, operationId: string): number => {
  if (timeoutMs === undefined) {
    return STALL_WINDOW_MS;
  }

  if (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= MAX_TIMER_DELAY_MS) {
    return timeoutMs;
  }

  throw refuseOption(
    "timeoutMs",
    timeoutMs,
    `pass a whole number of milliseconds from 1 to ${MAX_TIMER_DELAY_MS}, or leave it out to wait at most ${STALL_WINDOW_MS}.`,
    operationId,
  );
};

/**
 * OpenSseStreamOptions configure one open of a resumable Server-Sent Events read
 * over fetch. The caller supplies the network seam (doFetch + applyAuth), the URL and
 * the operation it opens, an optional resume position and external abort, and the
 * feature-specific policy: how to decode a raw frame and what to do with each decoded
 * event. The vocabulary stays with the caller (decode returns the caller's own event
 * type), so this reader knows no feature's schema.
 */
export interface OpenSseStreamOptions<TEvent> {
  /**
   * applyAuth folds the host's credential into the request's RequestInit.
   *
   * `method` reaches it because the published seam takes one, for the wording of a refusal.
   *
   * What the stream's operation declares does not reach it, because this reader knows the
   * operation by name alone. An opener states it in the closure it passes, as the collaboration
   * and agent transports do over `MountayaTransport.streamSeam`: the session token every stream
   * requires, that it acts as the member that token names, and, by saying nothing, that no
   * stream accepts a share token. The seam refuses a credential that cannot meet them locally,
   * which for a share token is the only place the rule is named: the server answers one sent where
   * it is not accepted with a 401, as if no credential had been sent. A refusal thrown here
   * surfaces through onError like any other failed open.
   */
  applyAuth: (init: RequestInit, method: string) => RequestInit;
  /** decode turns one raw SSE frame into a typed event, or null to skip it. */
  decode: (frame: SseFrame) => TEvent | null;
  /** doFetch is the fetch implementation: the real one, or a test double. */
  doFetch: typeof fetch;
  /** lastEventId resumes the stream after a position via the Last-Event-ID header. */
  lastEventId?: string | undefined;
  /** onClose runs once when the body finishes, told why the read returned. */
  onClose?: ((outcome: EventStreamOutcome) => void) | undefined;
  /**
   * onResponse is told of the open's answer once it arrives, a refusal's as well as a stream's,
   * before the stream is read or the refusal classified. The openers of this entry point pass
   * `MountayaTransport.streamSeam`'s `report`, so the client's own `onResponse` hears of every
   * open. A fault it throws fails the open, as a fault of `applyAuth` does.
   */
  onResponse?: ((response: Response) => void) | undefined;
  /**
   * onError runs once on a failure that is not the caller's own abort (an abort is a silent
   * teardown and fires neither onClose nor onError).
   *
   * What it receives is an error of this package's family, except a fault the caller's own
   * `applyAuth`, `decode`, `onFrame` or `onLastEventId` threw, which arrives as it was thrown:
   * - an open the API refused raises what a request the API answered the same way raises (the
   *   class its status and first entry decide, carrying the entries, the `code` and the metadata),
   *   so a `402` is a `MountayaBillingError` and a `409` naming a held lock a `MountayaConflictError`. Its body
   *   is read under a bound on time and one on size, and past either the status alone decides the
   *   class;
   * - a request that failed before a response arrived and a body that broke off mid-read raise a
   *   `MountayaConnectionError` carrying the runtime's failure as its `cause`, and an ok answer
   *   with no body raises one with no `cause`, since no runtime failure lies behind it;
   * - an open with no response within {@link OpenSseStreamOptions.timeoutMs}, and a stream that
   *   delivered nothing for the stall window, raise a `MountayaConnectionError` that says which
   *   wait ran out, with no `cause`: the request is aborted and its body let go first;
   * - a `timeoutMs` out of range raises a `MountayaConfigurationError` naming it, and nothing is
   *   opened;
   * - a runtime whose fetch exposes no response body to stream raises a
   *   `MountayaConfigurationError`, since every reopen meets the same runtime;
   * - a producer past the frame parser's cap raises a `SseBufferOverflowError` naming the
   *   operation, with the parser's own error as its `cause`;
   * - a credential the transports' stream seam refuses in applyAuth, and a failure the fetch raised
   *   from inside the family, are already of the family and arrive as they were thrown.
   */
  onError?: ((error: unknown) => void) | undefined;
  /**
   * onFrame receives each decoded event with its stream position id and returns
   * whether to stop the read (a terminal event). Returning a promise backpressures
   * the read: the next frame is pulled only once it settles.
   */
  onFrame: (event: TEvent, id: string | undefined) => boolean | Promise<boolean>;
  /**
   * onLastEventId receives the stream's position when it moves to one no frame handed to
   * onFrame carries: a record that names an `id:` and no `data:`, which dispatches no frame, or
   * an empty `id:`, even one before the stream names any other position, which clears the
   * position and arrives as `undefined`. A caller keeping a resume cursor records it as it records
   * a frame's id, so a reopen from the cursor resumes from the last position the stream named. It
   * runs only once the frames before it are handled (see `readEventStream`).
   *
   * A frame decode skips is neither handed to onFrame nor reported, whatever id it carries, so its
   * position reaches a cursor only once a later frame or record names one. A reopen before then
   * replays it, and decode skips it again.
   */
  onLastEventId?: ((lastEventId: string | undefined) => void) | undefined;
  /**
   * operationId names the operation the stream opens, and every failure this open builds names it
   * too: a refusal, a connection failure, and an answer with no body to read
   * (`getAgentRunEvents: 403 FORBIDDEN …`), and so does the frame parser's overflow, which is
   * handed on as a `SseBufferOverflowError` naming it. A failure handed on as it was thrown keeps
   * its own message.
   */
  operationId: string;
  /** signal is an external abort that tears the open stream down like the returned close. */
  signal?: AbortSignal | undefined;
  /**
   * timeoutMs bounds the open's wait for its response, in milliseconds: past it the request is
   * aborted and onError receives a `MountayaConnectionError` naming the wait. A whole number from
   * 1 to 2,147,483,647; anything else fails the open with a `MountayaConfigurationError` before a
   * request is made. The agent and collaboration transports pass the client's own per-attempt
   * `timeoutMs`, which `MountayaTransport.streamSeam` carries, so their opens wait what a request
   * of the same client waits.
   *
   * Once the response arrives the wait that follows is the stream's silence, which is bounded on
   * its own: a stream that delivers nothing, not even the heartbeat comment the API writes to
   * every live stream, for the stall window is given up the same way.
   *
   * @default the stall window, 45,000 ms, so no wait on the network is unbounded.
   */
  timeoutMs?: number | undefined;
  /**
   * waitForSession is called before each open's credential is applied, with the open's own
   * signal, and the promise it answers is awaited, so a session token on its way is the one the
   * open carries; `undefined` is nothing to wait for, and the open is made at once. The openers of
   * this entry point pass `MountayaTransport.streamSeam`'s, which waits for a token the
   * credential's source reports on its way, as a request does. What it rejects with reaches
   * onError like any other failed open, and a close during the wait ends it silently.
   */
  waitForSession?: ((signal: AbortSignal) => Promise<void> | undefined) | undefined;
  /**
   * url is the fully-qualified stream endpoint, or a function answering it. A function is called
   * once, when the open is made, and what it throws reaches onError as a failed open: an opener
   * whose resolver refuses a path (`StreamSeam.url` does, for one that leaves the API) passes the
   * call rather than its answer.
   */
  url: string | (() => string);
}

/** What one open knows of its own teardown, shared by the request and the read that follows it. */
interface OpenState {
  /**
   * Set once the caller tears the stream down, through the returned close or their signal. It
   * is what tells that teardown from the abort that closes the connection when a read is over.
   */
  closedByCaller: boolean;
  /** Aborts the request: on the caller's teardown, at the open's bound, and once the read ends. */
  readonly controller: AbortController;
}

/**
 * requestStream makes one open's request and answers the body the stream is read from. It sets
 * the resume position, resolves the URL and the credential, bounds the wait for the response,
 * and reads a refusal as the error a request answered the same way raises, its message sharpened
 * by what the opener's `declaration` states.
 *
 * @throws `MountayaConfigurationError` for a `timeoutMs` out of range, a `lastEventId` no request
 *   header carries, a path or a credential the seam refuses, and a runtime whose fetch exposes
 *   no body to stream; `MountayaConnectionError` for a wait that ran out, a fetch that failed and
 *   an ok answer that carries no body; the error of the API's own refusal; and what the fetch
 *   rejected with where the caller tore the stream down.
 */
const requestStream = async <TEvent>(
  options: OpenSseStreamOptions<TEvent>,
  state: OpenState,
  declaration: FailureDeclaration | undefined,
): Promise<ReadableStream<Uint8Array>> => {
  const { operationId } = options;

  // Refused before anything is sent: a bound no timer can honour is the caller's mistake, and
  // every open would meet it again.
  const openTimeout = openTimeoutOf(options.timeoutMs, operationId);

  // Resume after the caller's last seen id: the server replays the durable history
  // past it before resuming the live feed, so a reconnect misses nothing. A position no
  // request header carries is refused here, inside the read and by the rule every header's
  // value is held to, so it reaches onError like any other failed open: it neither escapes the
  // call before its close exists nor reads as the connection failing once the request is
  // refused for it.
  const headers = new Headers({ Accept: "text/event-stream" });
  if (options.lastEventId) {
    // Typed as a string, and still whatever a caller outside the compiler passed: a position
    // kept as a number is read as the text a header carries it as.
    const position = String(options.lastEventId);
    if (!isHeaderValue(position)) {
      throw new MountayaConfigurationError(
        `${operationId}: lastEventId holds a character no request header carries, so the stream cannot be resumed from it. Pass the position the stream named, as it named it, or leave it out to read from the start.`,
      );
    }

    headers.set("Last-Event-ID", position);
  }

  // A token on its way is waited for before the credential is read, so the open carries it
  // rather than going out under the key alone. A close during the wait aborts it, and the abort
  // is the caller's own teardown.
  const waiting = options.waitForSession?.(state.controller.signal);
  if (waiting !== undefined) {
    await waiting;
  }

  // Outside the request's own failure handling: what the URL's resolver and applyAuth throw (a
  // path or a credential the seam refuses) is the caller's answer, never the connection's.
  const url = typeof options.url === "function" ? options.url() : options.url;
  const init = options.applyAuth({ headers, signal: state.controller.signal }, "GET");

  // The wait for the response is bounded, and the bound ends it the way the caller's close
  // does, through the request's own signal. `timedOut` tells the two apart afterwards.
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    state.controller.abort();
  }, openTimeout);

  let response: Response;
  try {
    response = await options.doFetch(url, init);
  } catch (cause) {
    // The caller's abort is theirs. The bound's abort is this reader's, and says which wait ran
    // out, with the budget and, where the caller set it, the option that sets it. A failure
    // already in the family (an error a fetch wrapped by this package raised) says what it is.
    // What else rejects a fetch is the connection.
    if (state.closedByCaller) {
      throw cause;
    }

    if (timedOut) {
      throw new MountayaConnectionError(
        options.timeoutMs === undefined
          ? `${operationId}: no response within ${openTimeout} ms. Check the network path to the API.`
          : `${operationId}: no response within ${openTimeout} ms. Raise timeoutMs for a stream that is slow to answer, or check the network path to the API.`,
      );
    }

    if (isMountayaError(cause)) {
      throw cause;
    }

    throw new MountayaConnectionError(
      `${operationId}: the stream failed before a response arrived. Check the network, and that the stream's URL names a host that answers.`,
      cause,
    );
  } finally {
    clearTimeout(deadline);
  }

  options.onResponse?.(response);

  if (!response.ok) {
    // The error a request the API answered the same way raises, read from the refusal's body
    // under the bounds every refusal's body is read under: past either one the status alone
    // classifies it, so a refusal stays a failure the caller hears of. The caller's close ends
    // the read as it ends the open.
    throw await readFailure(response, {
      ...declaration,
      operationId,
      signal: state.controller.signal,
    });
  }

  // Read against a widened type: lib.dom declares a body on every Response, and a runtime
  // whose fetch buffers every body before answering leaves it undefined.
  const body: ReadableStream<Uint8Array> | null | undefined = response.body;
  if (body === undefined) {
    throw new MountayaConfigurationError(
      `${operationId}: this runtime's fetch exposes no response body to read the stream from. Pass a fetch that streams response bodies.`,
    );
  }

  if (body === null) {
    throw new MountayaConnectionError(
      `${operationId}: the ${response.status} answer carries no body, so something on the network path answered in the API's place. Check the network path to the API.`,
    );
  }

  return body;
};

/**
 * openDeclaredSseStream is {@link openSseStream} for an opener that states what its operation
 * declares about the credentials it takes, as a request descriptor states it: a refusal of the
 * open then names the step that declaration calls for, as the same refusal of a request does. The
 * openers of this entry point state it; a caller of {@link openSseStream} states none, and its
 * refusals name the step every call shares.
 */
export const openDeclaredSseStream = <TEvent>(
  options: OpenSseStreamOptions<TEvent>,
  declaration: FailureDeclaration | undefined,
): (() => void) => {
  const { operationId, signal } = options;

  // The returned close aborts this controller, which closes the in-flight fetch and
  // the body read so a caller tearing the stream down never leaks a parked read. An
  // external options.signal is an equivalent teardown path: its abort runs the same
  // close. `state.closedByCaller` is what tells that teardown apart from the abort that closes
  // the connection once a read is over.
  const state: OpenState = { closedByCaller: false, controller: new AbortController() };
  const close = (): void => {
    state.closedByCaller = true;
    state.controller.abort();
  };

  if (signal?.aborted) {
    close();
  } else {
    signal?.addEventListener("abort", close, { once: true });
  }

  // Set when the caller's decode, onFrame or onLastEventId throws, so the fault is handed on
  // as the caller's own rather than read as the connection failing under the read.
  let callerFault = false;
  const handle = async (frame: SseFrame): Promise<boolean> => {
    if (state.closedByCaller) {
      return true;
    }

    try {
      const event = options.decode(frame);
      if (event === null) {
        return false;
      }

      // The frame id is the stream position; hand it to onFrame so a caller can
      // record it as the resume cursor. An empty id means an unnumbered frame.
      return await options.onFrame(event, frame.id || undefined);
    } catch (error) {
      callerFault = true;

      throw error;
    }
  };
  const report = (lastEventId: string): void => {
    if (state.closedByCaller) {
      return;
    }

    try {
      options.onLastEventId?.(lastEventId || undefined);
    } catch (error) {
      callerFault = true;

      throw error;
    }
  };

  const read = async (): Promise<EventStreamOutcome> => {
    const body = await requestStream(options, state, declaration);

    // Read under the stall window. The request's abort, the caller's close and the end of the
    // read alike, ends a wait still pending on the body, even one whose fetch does not tie the
    // body to the request's signal.
    try {
      return await readEventStream(
        boundSilence(body, operationId, state.controller.signal),
        handle,
        report,
      );
    } catch (cause) {
      if (state.closedByCaller || callerFault) {
        throw cause;
      }

      // The frame parser knows no operation, so its overflow is handed on naming this one, as
      // the class it is and carrying the limit it enforced.
      if (cause instanceof SseBufferOverflowError) {
        throw new SseBufferOverflowError(cause.limit, operationId, { cause });
      }

      if (isMountayaError(cause)) {
        throw cause;
      }

      throw new MountayaConnectionError(
        `${operationId}: the stream broke off before it ended. Reopen it from the last position it named, and check the network path to the API if it keeps breaking off.`,
        cause,
      );
    }
  };

  // The read settles on a microtask at the earliest, so onFrame, onLastEventId, onClose and
  // onError run after this call has returned the close. The request is made inside the call: the
  // url resolver, applyAuth and doFetch are each called before it returns.
  void (async () => {
    // Torn down before it began, by a signal already aborted: nothing is read, authenticated
    // or requested, and the teardown is the caller's own, which fires neither callback.
    if (state.closedByCaller) {
      return;
    }

    let settled: { readonly outcome: EventStreamOutcome } | { readonly error: unknown };
    try {
      settled = { outcome: await read() };
    } catch (error) {
      settled = { error };
    }

    // The read is over, so the connection goes with it and the caller's signal is let go.
    signal?.removeEventListener("abort", close);
    state.controller.abort();

    if (state.closedByCaller) {
      return;
    }

    if ("outcome" in settled) {
      options.onClose?.(settled.outcome);
    } else {
      options.onError?.(settled.error);
    }
  })();

  return close;
};

/**
 * openSseStream opens one resumable `text/event-stream` read over fetch and returns
 * a close function that aborts it. It is the scaffolding every SSE consumer repeats:
 * it forwards an external abort into its own controller, sets Accept and an optional
 * Last-Event-ID, makes the request, decodes each frame through the caller's decode,
 * hands each decoded event to onFrame (whose return stops the read on a terminal), and
 * settles through onClose or, on a failure, onError. The reader stays vocabulary-free:
 * every feature keeps its own decode and schema and shares only this transport shell.
 *
 * The call itself never throws and always returns the close. Whatever fails, a `timeoutMs` out
 * of range, a `lastEventId` no request header carries, a credential or a path its seam refuses,
 * reaches onError. `onFrame`, `onLastEventId`, `onClose` and `onError` run after the close has
 * been returned; `url`, where it is a function, `applyAuth` and `doFetch` are each called once
 * inside the call. An open under a `signal` that has already aborted reads no credential and
 * makes no request.
 *
 * The connection lives exactly as long as the read. Once the read ends for any reason (a
 * terminal frame, the body closing, a failure) the request is aborted and its body let go, so a
 * stopped read leaves no socket open behind it, and then onClose or onError runs, once. A caller's
 * abort, through the returned close or `signal`, is the caller's own teardown: it fires neither,
 * and no frame is handed over after it. The returned close is inert once the stream has settled,
 * and the listener on `signal` is removed then, so a signal that outlives many streams holds none
 * of them.
 *
 * No wait on the network is unbounded. The wait for the response ends at `timeoutMs`, and each
 * wait for the next chunk of the body ends once the stream has delivered nothing, not even a
 * heartbeat comment, for the stall window. Either ends the read as a `MountayaConnectionError`,
 * the failure a caller reopens on, rather than as a read that never settles. The time a frame
 * handler holds the read is the caller's, and never counts as the stream's silence.
 */
export const openSseStream = <TEvent>(options: OpenSseStreamOptions<TEvent>): (() => void) =>
  openDeclaredSseStream(options, undefined);
