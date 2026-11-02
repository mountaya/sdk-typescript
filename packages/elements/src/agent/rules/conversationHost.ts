import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { AgentEngine, AgentStreamPosition } from "../engines/session.js";
import { statusOf } from "./errorStatus.js";

/**
 * ConversationHostConfig wires a host to one conversation's world: how it records
 * the user's turn, resolves the run's organization and point-in-time context,
 * builds the session it drives, and where each failure mode is surfaced. The host
 * owns the session and the started guard, and calls back into these seams so the
 * store writes, error mapping, and org resolution stay with the surface that knows
 * them: the host itself knows only the start/send/resume lifecycle.
 */
export interface ConversationHostConfig {
  /** appendUserMessage records the user's outgoing turn before the run is touched. */
  appendUserMessage(message: string): void;
  /**
   * buildContext resolves the point-in-time snapshot the run opens with, or
   * undefined for a contextless start. It must not reject (a snapshot failure
   * resolves undefined), so only a start rejection routes to onStartError.
   */
  buildContext(): Promise<Record<string, unknown> | undefined>;
  /** buildSession builds a fresh session wired to the surface's observer. */
  buildSession(): AgentEngine;
  /** onMissingOrganization surfaces that there is no resource to scope a run to. */
  onMissingOrganization(): void;
  /**
   * onSendFault reports a follow-up message that did not reach its run.
   *
   * @param error What the send rejected with.
   * @param runGone Whether the failure says the run is gone: the engine refused the message
   *   (the run ended, or the engine was disposed) or the gateway answered 404. The host then
   *   clears its guard and the next message opens a new run. Otherwise the run is kept, and
   *   the next message is posted into it.
   */
  onSendFault(error: unknown, runGone: boolean): void;
  /**
   * onStartError maps a rejection of the run's start or of its read onto the surface's copy.
   *
   * @param organizationId The organization the run was started in.
   * @param error What the start rejected with.
   * @param runId The run the start opened, when its post answered and its stream then failed for
   *   good. Absent when the start opened no run: the gateway refused it, or it never reached the
   *   gateway. A status means something else on each: a 404 refusing the start is an
   *   organization the reader does not reach, and a 404 refusing the stream of an opened run is
   *   a run the gateway no longer holds.
   */
  onStartError(organizationId: string, error: unknown, runId?: string | undefined): void;
  /**
   * routeForMessage lets the surface pick the tool set this turn should offer
   * before the message reaches the run. It is called for every message, first
   * one included, so the run OPENS on the routed set rather than being narrowed
   * only from the second turn on. Optional: a surface with no router omits it and
   * the session offers every permitted tool.
   */
  routeForMessage?(message: string): void;
  /**
   * routeForState lets the surface re-pick the tool set from LIVE state, with no
   * new message. It is what makes a surface the run itself unlocks reachable: a
   * router keyed only on the user's words cannot know that the run just opened a
   * suggest session, so without this the tools it unlocked stay invisible until
   * the user happens to type again. Optional, exactly as routeForMessage.
   */
  routeForState?(): void;
  /** resolveOrganizationId reads the org that owns the resource the run acts on. */
  resolveOrganizationId(): string | null | undefined;
}

/**
 * ConversationHost is one AI conversation's session lifecycle: it opens a run on
 * the first message, sends follow-ups into the open run, reconnects a persisted
 * run, and tears down on stop/close/unmount. A single started guard distinguishes
 * "open a run" from "send into it". A run that ends (its `done`, or the session giving up
 * on it) clears that guard, and so does a follow-up refused because its run is gone, so the
 * next message opens a fresh run rather than posting into a run that takes no more input. A
 * follow-up that fails any other way (a dropped connection) keeps the run, and the next
 * message is posted into it. Only the open run speaks for the conversation: a start, a
 * resume or a send that settles after a later call or a restart replaced its run clears
 * nothing and reports nothing, and of several sends refused as gone from one run, the first
 * alone recovers the conversation.
 */
export interface ConversationHost {
  /**
   * dispose aborts the session's open stream and parked consumer; idempotent.
   *
   * It asks the gateway nothing, so the run goes on there, and the host keeps where the session
   * stood in it: a {@link ConversationHost.resume} of that run is read on from that position by
   * the session it builds, and hands the conversation nothing a second time.
   */
  dispose(): void;
  /** finish asks the run to close (POST close), then disposes the session. */
  finish(): void;
  /**
   * reroute re-reads the router from live state and carries the resulting tool
   * set into the open run. A no-op when no run is open, and free when the
   * selection has not moved: the session drops an unchanged manifest itself.
   */
  reroute(): void;
  /**
   * restart ends the conversation's run and eagerly swaps in a fresh session: it asks the run to
   * close (POST close), as {@link ConversationHost.finish} does, then disposes the live session
   * and builds the next one. The close covers a run the session gave up reading and still owes
   * one, so a stopped run spends no more of the gateway's model budget.
   */
  restart(): void;
  /**
   * resume builds the session so its observer is wired the moment the conversation
   * mounts, and reconnects a persisted run exactly once. A null run id primes the
   * session without reconnecting; a resume fault clears the guard then calls
   * onFault with what the reconnect failed with, and a resumed run that ends clears the
   * guard without calling it. A resume that a later start or a restart replaced does
   * neither.
   *
   * The run is read on from where the session a {@link ConversationHost.dispose} tore down
   * stood in it, when that session read this run and its stream named a position. With no such
   * position (a host built after a reload, another run, a run that a finish or a restart
   * closed) the gateway answers with the run's history from its first event.
   */
  resume(runId: string | null | undefined, onFault: (error: unknown) => void): void;
  /**
   * submit opens a run on the first message, and on the first message after a run ended,
   * or sends the follow-up into the open run.
   *
   * A follow-up submitted before that run has its id (while its context is captured, or while
   * its start is still being posted) is held and delivered once the run opens, the routed
   * tool set ahead of it. When the start fails, the held follow-up is dropped and
   * `onStartError` is the one report: `onSendFault` is for a message that failed on its way
   * into a run that was open. A follow-up that fails keeps the run unless the failure says the
   * run is gone (see {@link ConversationHostConfig.onSendFault}).
   */
  submit(message: string): void;
}

/**
 * isRunGone reports whether a failed follow-up says its run takes no more messages: the
 * engine's own refusal (a run that ended, an engine disposed) or the gateway's 404. Every other
 * failure, a dropped connection first, leaves the run where it was.
 */
const isRunGone = (error: unknown): boolean =>
  error instanceof MountayaElementsError || statusOf(error) === 404;

/**
 * createConversationHost builds the session lifecycle for one AI conversation over
 * the supplied seams. The session and the started guard live in this closure:
 * they survive across the surface's re-renders without being reactive state, and
 * the surface reads its conversation off the store the observer drives, never off
 * the session directly.
 *
 * It is one long closure on purpose. Each function in it is a few lines over the same
 * variables (the session, the guard, the open call, its hand-over to the session and the
 * position a teardown parked), and a split would pass that state between modules for no
 * reader's benefit.
 */
export const createConversationHost = (config: ConversationHostConfig): ConversationHost => {
  let session: AgentEngine | null = null;
  let started = false;
  // The start or resume whose settle speaks for the run the conversation has open. Each call
  // takes a token of its own, and a restart or a teardown drops it.
  let latestCall: symbol | null = null;
  // Settles once the open call has reached the session: at once for a resume, and for a start
  // when its context is captured and the start is made. A follow-up waits on it, so the session
  // is never handed a message for a run it has not yet been asked to open. It never rejects.
  let callMade: Promise<void> = Promise.resolve();
  // Where the session a dispose tore down stood in its run, for the session a resume builds:
  // a new session holds no position of its own, and without one it is answered with the run's
  // whole history. A finish, a restart and a start drop it, since each leaves that run.
  let parkedAt: AgentStreamPosition | null = null;

  const ensureSession = (): AgentEngine => {
    if (!session) {
      session = config.buildSession();
    }

    return session;
  };

  const dispose = (): void => {
    // A second dispose finds no session and keeps the position the first one read. The read is
    // optional at the call: a session that stands in for the engine with its lifecycle methods
    // alone answers no position, and the host keeps the one it held.
    parkedAt = session?.streamPosition?.() ?? parkedAt;
    session?.dispose();
    session = null;
    started = false;
    latestCall = null;
  };

  // beginCall hands a start or a resume the token its settle is judged by, and makes it the
  // call that speaks for the open run.
  const beginCall = (): symbol => {
    const call = Symbol("run");
    latestCall = call;

    return call;
  };

  // A session settles start() and resume() when the run it reads is over: on the run's
  // `done`, when it stops reading (the reconnect ceiling), and when the run fails. That run
  // takes no more messages, so the guard clears and the next message opens a new run. A call
  // that settles after another replaced it speaks for a run the conversation already left,
  // whether the replacement came on the same session (the message after a send refused as gone
  // opens a new run there) or on a new one (a Stop, a teardown),
  // so it clears nothing and reports nothing. callSettled reports whether `call` still
  // speaks for the open run, and clears the guard when it does.
  const callSettled = (call: symbol): boolean => {
    if (latestCall !== call) {
      return false;
    }

    latestCall = null;
    started = false;

    return true;
  };

  // closeRun asks the run to finish (POST close) before a teardown aborts the stream, so a
  // closed or stopped conversation ends its run rather than only dropping the connection.
  //
  // The rejection is swallowed HERE rather than inside close(), whose contract is "ask the
  // gateway to finish" and whose failure a caller that ends the conversation explicitly may
  // want to report. Nothing can be done with it on either path: the POST fails when the tab is
  // offline or the run is already gone, by which point the stream is torn down locally, the run
  // expires on the gateway's own timeout, and the session the error would be reported into is
  // disposed on the very next line. Optional chaining short-circuits the whole chain (`.catch`
  // included) when there is no session, so this stays safe with nothing to close.
  const closeRun = (): void => {
    void session?.close().catch(() => undefined);
  };

  const finish = (): void => {
    closeRun();
    dispose();
    parkedAt = null;
  };

  // A run that unlocks a surface mid-turn (opening the suggest session, for one)
  // must be told about it before its NEXT provider call, not when the user next
  // types. Routing is advisory and this fires on a tool result, so a rejected
  // update is swallowed: the run keeps the tool set it already had rather than
  // the settle path surfacing a routing error to the user.
  const reroute = (): void => {
    if (!started || !session) {
      return;
    }

    config.routeForState?.();
    void session.routeTools().catch(() => undefined);
  };

  const restart = (): void => {
    // A restart is a Stop: the user ending the run, so the run is told before its session goes.
    // Then the fresh session is swapped in eagerly (built now, not on the next submit), so a
    // caller reading the rebuilt session right after a restart sees it, and the next submit
    // opens a clean run rather than posting into the ended consumer.
    closeRun();
    session?.dispose();
    session = config.buildSession();
    started = false;
    latestCall = null;
    parkedAt = null;
  };

  const resume = (runId: string | null | undefined, onFault: (error: unknown) => void): void => {
    // Build the session even with nothing to reconnect, so the observer is wired
    // the moment the conversation mounts; only a real run id reconnects, and the
    // guard keeps a re-render from reconnecting the same run twice.
    const active = ensureSession();
    if (!runId || started) {
      return;
    }

    started = true;
    const call = beginCall();
    callMade = Promise.resolve();
    // The position belongs to one run. A session that was not torn down holds its own, and is
    // asked with no position, as a session with none to be handed is.
    const position = parkedAt?.runId === runId ? parkedAt.lastEventId : undefined;
    parkedAt = null;
    const reading = position === undefined ? active.resume(runId) : active.resume(runId, position);
    reading.then(
      () => {
        callSettled(call);
      },
      (error: unknown) => {
        if (callSettled(call)) {
          onFault(error);
        }
      },
    );
  };

  const submit = (message: string): void => {
    const active = ensureSession();
    config.appendUserMessage(message);
    // Route before the turn is dispatched, so start() seeds the run with the
    // routed set and a follow-up carries it in before the model reads it.
    config.routeForMessage?.(message);
    if (started) {
      // Deliver the routed manifest BEFORE the message rather than alongside it.
      // Both are signals into the same run and the run applies whatever it holds
      // at the next turn boundary, so firing them concurrently would let the
      // message win the race and spend the turn on the previous tool set.
      // Routing is advisory, so a failed update must not block the message: the
      // run simply keeps the tool set it already had.
      //
      // A send that fails raises no `error` event for the observer, so the host reports it
      // rather than wedge the conversation on running. A POST that lost its connection leaves
      // the run where it was, still read by the session, so the guard stays and the next
      // message goes into it. A send refused because the run is gone clears the guard: the
      // next message opens a new run on the session, which replaces that one (see
      // AgentEngine.start). The send speaks for the run open when it went out, as a start
      // or a resume speaks for its own: failing after that run ended, after a later start
      // replaced it, or after a restart, it clears nothing and reports nothing, and a
      // second send refused as gone from the run it recovered finds the conversation moved on.
      //
      // The guard is set before the start it follows has its run id, and before that start
      // is even made, so a follow-up can arrive in between. It waits for the start to reach
      // the session, and the session then holds the update and the message until the run id
      // lands (see AgentEngine.send). When that start opens no run, the session drops the held
      // update and refuses the message that follows it. The start's settle has cleared the call
      // by then, or a restart has replaced the session, so the catch below reports nothing: the
      // start's own settle is the one report and the guard stays the start's to clear.
      const call = latestCall;
      void callMade
        .then(() => active.routeTools())
        .catch(() => undefined)
        .then(() => active.send(message))
        .catch((error: unknown) => {
          if (session !== active || latestCall !== call) {
            return;
          }

          const runGone = isRunGone(error);
          if (runGone) {
            latestCall = null;
            started = false;
          }

          config.onSendFault(error, runGone);
        });

      return;
    }

    const organizationId = config.resolveOrganizationId();
    if (!organizationId) {
      config.onMissingOrganization();

      return;
    }

    started = true;
    parkedAt = null;
    const call = beginCall();
    // Capture the run's context, then open the run on it. A start rejection (a read
    // fault or a gating failure) clears the guard and routes to onStartError, which
    // maps it onto the surface's copy instead of wedging the run on running.
    const context = config.buildContext();
    const running = context.then((captured) => active.start(message, organizationId, captured));
    // Registered after the start above on the same promise, so it settles once the start has
    // been made, and it settles either way: a capture that rejects makes no start, and the
    // follow-up then meets the session's own refusal after the start's failure is reported.
    callMade = context.then(
      () => undefined,
      () => undefined,
    );
    running.then(
      () => {
        callSettled(call);
      },
      (error: unknown) => {
        if (!callSettled(call)) {
          return;
        }

        // The run this start opened, if its post answered: nothing replaced it on the session,
        // since the call still speaks for the open run. The read is optional at the call, as
        // the position's is, and a session that stands in for the engine with its lifecycle
        // methods alone answers no run.
        const openedRun = active.runId?.() ?? null;
        if (openedRun === null) {
          config.onStartError(organizationId, error);
        } else {
          config.onStartError(organizationId, error, openedRun);
        }
      },
    );
  };

  return { dispose, finish, reroute, restart, resume, submit };
};
