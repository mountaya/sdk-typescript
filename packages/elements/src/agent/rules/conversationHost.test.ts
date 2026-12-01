import { describe, expect, test, vi } from "vite-plus/test";

import type { AgentInput, AgentStreamHandlers, AgentTransport } from "@mountaya/client/events";

import { eventually } from "../../../test/eventually.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { AgentEngine } from "../engines/session.js";
import { type ConversationHostConfig, createConversationHost } from "./conversationHost.js";
import { createAgentScriptedTransport } from "./scriptedTransport.js";

/** SessionSpy is the set of session methods a host drives, each a spy. */
interface SessionSpy {
  close: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  routeTools: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  streamPosition: ReturnType<typeof vi.fn>;
}

/**
 * runOpen is what a session's start and resume answer while their run is being read: a
 * promise that settles only when the run is over, as the engine's do. It stays pending here,
 * so a double's run is open for the whole case unless the case ends it.
 */
const runOpen = (): Promise<void> => new Promise<void>(() => {});

/** makeSession builds a session double whose run stays open and whose other methods resolve. */
const makeSession = (): SessionSpy => ({
  close: vi.fn(async () => undefined),
  dispose: vi.fn(),
  resume: vi.fn(runOpen),
  routeTools: vi.fn(async () => undefined),
  send: vi.fn(async () => undefined),
  start: vi.fn(runOpen),
  streamPosition: vi.fn(() => null),
});

/**
 * runEnds builds a promise a case settles to end a run: the value a session's start or
 * resume answers once the run it reads is over.
 */
const runEnds = (): { end: () => void; promise: Promise<void> } => {
  let end: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    end = resolve;
  });

  return { end, promise };
};

/**
 * asEngine passes a session double off as the engine a host is handed. `AgentEngine` is a class
 * with private members, so no object literal is one: the double holds the six methods a host
 * calls, each a spy or a plain function, and this is the one place the difference is cast over.
 */
const asEngine = (session: Record<keyof SessionSpy, unknown>): AgentEngine =>
  session as unknown as AgentEngine;

/** runGone builds the answer a gateway gives a message into a run it no longer holds. */
const runGone = (): Error =>
  Object.assign(new Error("The run was not found."), {
    name: "MountayaNotFoundError",
    status: 404,
  });

/** afterPendingWork waits until every continuation already queued has run. */
const afterPendingWork = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * harness builds a host over spy seams. Every buildSession call pushes the session
 * it minted onto `sessions`, so a test can read the run lifecycle the host drove.
 * Pass overrides to swap a seam: a custom buildSession for a session whose start
 * or resume rejects, or a resolveOrganizationId that finds no org.
 */
const harness = (overrides?: Partial<ConversationHostConfig>) => {
  const sessions: SessionSpy[] = [];
  const config: ConversationHostConfig = {
    appendUserMessage: vi.fn(),
    buildContext: vi.fn(async (): Promise<Record<string, unknown>> => ({ snapshot: true })),
    buildSession: vi.fn(() => {
      const session = makeSession();
      sessions.push(session);

      return asEngine(session);
    }),
    onMissingOrganization: vi.fn(),
    onSendFault: vi.fn(),
    onStartError: vi.fn(),
    resolveOrganizationId: vi.fn(() => "org-1"),
    ...overrides,
  };
  const host = createConversationHost(config);

  return { config, host, sessions };
};

describe("the conversation host", () => {
  test("the first submit builds a session, records the message, then opens the run", async () => {
    const { config, host, sessions } = harness();
    host.submit("draft a loop");

    expect(config.buildSession).toHaveBeenCalledTimes(1);
    expect(config.appendUserMessage).toHaveBeenCalledWith("draft a loop");
    expect(config.resolveOrganizationId).toHaveBeenCalled();
    // start opens the run after buildContext resolves, carrying the message, the
    // resolved org id, and the snapshot as the run context.
    await eventually(() =>
      expect(sessions[0]?.start).toHaveBeenCalledWith("draft a loop", "org-1", { snapshot: true }),
    );
    expect(sessions[0]?.send).not.toHaveBeenCalled();
  });

  test("a submit while the run is open sends the follow-up and does not start again", async () => {
    const { host, sessions } = harness();
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    host.submit("second");

    // The follow-up trails the manifest update rather than racing it, so it lands a
    // microtask later than the submit call.
    await eventually(() => expect(sessions[0]?.send).toHaveBeenCalledWith("second"));
    expect(sessions[0]?.start).toHaveBeenCalledTimes(1);
  });

  test("a submit made while the context is still being captured reaches the session after the start", async () => {
    // The guard is set as the first submit returns, so the second takes the follow-up path at
    // once, while the start it follows has not been made: the session would be handed a
    // message for a run it has not been asked to open.
    let captured: (context: Record<string, unknown>) => void = () => {};
    const order: string[] = [];
    const { host, sessions } = harness({
      buildContext: vi.fn(
        () =>
          new Promise<Record<string, unknown>>((resolve) => {
            captured = resolve;
          }),
      ),
    });

    host.submit("first");
    host.submit("second");
    await afterPendingWork();
    expect(sessions[0]?.send).not.toHaveBeenCalled();
    expect(sessions[0]?.routeTools).not.toHaveBeenCalled();

    sessions[0]?.start.mockImplementationOnce(() => {
      order.push("start");

      return runOpen();
    });
    sessions[0]?.routeTools.mockImplementationOnce(async () => {
      order.push("manifest");
    });
    sessions[0]?.send.mockImplementationOnce(async () => {
      order.push("message");
    });
    captured({ snapshot: true });

    await eventually(() => expect(order).toEqual(["start", "manifest", "message"]));
    expect(sessions[0]?.start).toHaveBeenCalledTimes(1);
  });

  test("the routed manifest is delivered before the message it applies to", async () => {
    // Both are signals into the same run, and the run applies whatever it holds at
    // the next turn boundary. Firing them concurrently would let the message win
    // and spend the turn on the tool set the router already moved away from.
    const order: string[] = [];
    const { config, host, sessions } = harness({
      routeForMessage: vi.fn(() => {
        order.push("route");
      }),
    });
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    sessions[0]?.routeTools.mockImplementationOnce(async () => {
      order.push("manifest");
    });
    sessions[0]?.send.mockImplementationOnce(async () => {
      order.push("message");
    });
    host.submit("second");

    await eventually(() => expect(order).toEqual(["route", "route", "manifest", "message"]));
    expect(config.routeForMessage).toHaveBeenCalledWith("second");
  });

  test("a failed manifest update still lets the message through", async () => {
    // Routing is advisory: a run that keeps its previous tool set is a worse answer,
    // a message that never arrives is a broken conversation.
    const { host, sessions } = harness();
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    sessions[0]?.routeTools.mockRejectedValueOnce(new Error("signal failed"));
    host.submit("second");

    await eventually(() => expect(sessions[0]?.send).toHaveBeenCalledWith("second"));
  });

  test("a re-route re-decides from live state and carries the manifest into the open run", async () => {
    // What a run unlocks on its own has to reach the manifest before its next
    // turn. Routing keyed only on the user's words cannot see that the model just
    // opened the suggest session, so the tools it enabled would otherwise stay
    // invisible until the user typed again, and the run would spend its turns
    // guessing parameter names for tools it had never been shown.
    const { config, host, sessions } = harness({ routeForState: vi.fn() });
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    host.reroute();

    expect(config.routeForState).toHaveBeenCalledTimes(1);
    await eventually(() => expect(sessions[0]?.routeTools).toHaveBeenCalledTimes(1));
  });

  test("a re-route before a run is open does nothing", async () => {
    // There is no run to carry a manifest into, and deciding now would record a
    // selection the next submit is about to make properly anyway.
    const { config, host, sessions } = harness({ routeForState: vi.fn() });

    host.reroute();

    expect(config.routeForState).not.toHaveBeenCalled();
    expect(sessions).toHaveLength(0);
  });

  test("a failed re-route is swallowed", async () => {
    // It fires on a tool result, so a rejected update must not surface a routing
    // error on the settle path: the run keeps the tool set it already had.
    const { host, sessions } = harness({ routeForState: vi.fn() });
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    sessions[0]?.routeTools.mockRejectedValueOnce(new Error("signal failed"));

    expect(() => host.reroute()).not.toThrow();
    await eventually(() => expect(sessions[0]?.routeTools).toHaveBeenCalledTimes(1));
  });

  test("a follow-up whose post drops keeps the run, and the next message is sent into it", async () => {
    // The run is where the gateway keeps the model's conversation: a blip on one message must
    // not cost the turns before it.
    const { config, host, sessions } = harness();
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    const dropped = new TypeError("Failed to fetch");
    sessions[0]?.send.mockRejectedValueOnce(dropped);
    host.submit("second");
    await eventually(() => expect(config.onSendFault).toHaveBeenCalledTimes(1));
    expect(config.onSendFault).toHaveBeenCalledWith(dropped, false);

    host.submit("third");
    await eventually(() => expect(sessions[0]?.send).toHaveBeenLastCalledWith("third"));
    expect(sessions[0]?.start).toHaveBeenCalledTimes(1);
    expect(config.onSendFault).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["a 404", runGone],
    [
      "the engine's own refusal",
      (): Error => new MountayaElementsError("send: the run has ended, and a run that ended..."),
    ],
  ])(
    "a follow-up refused with %s clears the guard, and the next message opens a fresh run",
    async (_label, refusal) => {
      const { config, host, sessions } = harness();
      host.submit("first");
      await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

      const gone = refusal();
      sessions[0]?.send.mockRejectedValueOnce(gone);
      host.submit("second");
      await eventually(() => expect(config.onSendFault).toHaveBeenCalledTimes(1));
      expect(config.onSendFault).toHaveBeenCalledWith(gone, true);

      host.submit("third");
      await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(2));
      expect(config.onSendFault).toHaveBeenCalledTimes(1);
    },
  );

  test("a start rejection clears the guard and reports the organization id and error", async () => {
    const error = new Error("forbidden");
    const rejectingSession = makeSession();
    rejectingSession.start.mockRejectedValue(error);
    const { config, host } = harness({
      buildSession: vi.fn(() => asEngine(rejectingSession)),
    });

    host.submit("go");
    await eventually(() => expect(config.onStartError).toHaveBeenCalledWith("org-1", error));

    // The guard cleared: a retry opens another run rather than sending into the
    // run that never opened.
    host.submit("retry");
    await eventually(() => expect(rejectingSession.start).toHaveBeenCalledTimes(2));
    expect(rejectingSession.send).not.toHaveBeenCalled();
  });

  test("a submit with no resolvable organization prompts for a resource and opens no run", async () => {
    const { config, host, sessions } = harness({ resolveOrganizationId: vi.fn(() => null) });
    host.submit("go");

    // The message is still recorded, but no run opens without a scope.
    expect(config.appendUserMessage).toHaveBeenCalledWith("go");
    expect(config.onMissingOrganization).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(sessions[0]?.start).not.toHaveBeenCalled();
  });

  test("restart disposes the live session, rebuilds eagerly, and the next submit runs on the new session", async () => {
    const { config, host, sessions } = harness();
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalled());

    host.restart();
    // Eager rebuild: the fresh session exists immediately and the old one was disposed.
    expect(config.buildSession).toHaveBeenCalledTimes(2);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]?.dispose).toHaveBeenCalledTimes(1);

    // The guard reset, so the next submit opens a run on the rebuilt session.
    host.submit("second");
    await eventually(() =>
      expect(sessions[1]?.start).toHaveBeenCalledWith("second", "org-1", { snapshot: true }),
    );
    expect(sessions[1]?.send).not.toHaveBeenCalled();
  });

  test("restart asks the run to close before it tears the session down", async () => {
    // A Stop is the user ending the run, and a run the gateway is never told about runs on,
    // spending the organization's model budget, until the gateway's own timeout.
    const { host, sessions } = harness();
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalled());

    host.restart();

    const close = sessions[0]?.close;
    const dispose = sessions[0]?.dispose;
    expect(close).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    // Asked before the teardown aborts the stream, as finish asks.
    expect(close?.mock.invocationCallOrder[0]).toBeLessThan(
      dispose?.mock.invocationCallOrder[0] ?? 0,
    );
    expect(sessions[1]?.close).not.toHaveBeenCalled();
  });

  test("resume builds the session, reconnects a persisted run once, and holds the guard", async () => {
    const onFault = vi.fn();
    const { config, host, sessions } = harness();
    host.resume("run-1", onFault);

    expect(config.buildSession).toHaveBeenCalledTimes(1);
    await eventually(() => expect(sessions[0]?.resume).toHaveBeenCalledWith("run-1"));

    // A second resume is a no-op: the started guard keeps a re-render from
    // reconnecting the same run twice.
    host.resume("run-1", onFault);
    expect(sessions[0]?.resume).toHaveBeenCalledTimes(1);
    expect(onFault).not.toHaveBeenCalled();
  });

  test("resume with no run id primes the session but reconnects nothing", () => {
    const { config, host, sessions } = harness();
    host.resume(null, vi.fn());

    expect(config.buildSession).toHaveBeenCalledTimes(1);
    expect(sessions[0]?.resume).not.toHaveBeenCalled();
  });

  test("a resume fault clears the guard and reports what the reconnect failed with", async () => {
    const onFault = vi.fn();
    const rejectingSession = makeSession();
    // The surface reads the failure: a reconnect refused 401 is a credential the API no longer
    // accepts, which the host is told about, where any other failure only settles the thread.
    const refused = Object.assign(new Error("not signed in"), {
      name: "MountayaAuthenticationError",
      status: 401,
    });
    rejectingSession.resume.mockRejectedValueOnce(refused);
    const { host } = harness({
      buildSession: vi.fn(() => asEngine(rejectingSession)),
    });

    host.resume("run-1", onFault);
    await eventually(() => expect(onFault).toHaveBeenCalledTimes(1));
    expect(onFault).toHaveBeenCalledWith(refused);

    // The guard cleared: a later submit opens a fresh run rather than sending.
    host.submit("after");
    await eventually(() => expect(rejectingSession.start).toHaveBeenCalledTimes(1));
    expect(rejectingSession.send).not.toHaveBeenCalled();
  });

  test("a run that ends lets the next message open a new run rather than post into the ended one", async () => {
    // The session's start settles when the run is over: on its `done`, or when the session
    // stops reading it. A run that ended takes no more messages (the gateway answers 409 and
    // says to start a new run), so the next message opens one.
    const run = runEnds();
    const session = makeSession();
    session.start.mockImplementationOnce(() => run.promise);
    const { host } = harness({ buildSession: vi.fn(() => asEngine(session)) });

    host.submit("first");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    run.end();
    await afterPendingWork();

    host.submit("second");
    await eventually(() =>
      expect(session.start).toHaveBeenLastCalledWith("second", "org-1", { snapshot: true }),
    );
    expect(session.send).not.toHaveBeenCalled();
  });

  test("a resumed run that ends lets the next message open a new run", async () => {
    const run = runEnds();
    const session = makeSession();
    session.resume.mockImplementationOnce(() => run.promise);
    const onFault = vi.fn();
    const { host } = harness({ buildSession: vi.fn(() => asEngine(session)) });

    host.resume("run-1", onFault);
    run.end();
    await afterPendingWork();

    host.submit("next");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    expect(session.send).not.toHaveBeenCalled();
    expect(onFault).not.toHaveBeenCalled();
  });

  test("a replaced session's run ending leaves the current session's run alone", async () => {
    // Stop swaps in a fresh session while the old one's start is still settling. When it
    // does settle, the run it speaks for is gone already, and the open run is the new one.
    const oldRun = runEnds();
    const sessions: SessionSpy[] = [];
    const { host } = harness({
      buildSession: vi.fn(() => {
        const session = makeSession();
        if (sessions.length === 0) {
          session.start.mockImplementationOnce(() => oldRun.promise);
        }
        sessions.push(session);

        return asEngine(session);
      }),
    });
    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));

    host.restart();
    host.submit("second");
    await eventually(() => expect(sessions[1]?.start).toHaveBeenCalledTimes(1));
    oldRun.end();
    await afterPendingWork();

    host.submit("third");
    await eventually(() => expect(sessions[1]?.send).toHaveBeenCalledWith("third"));
    expect(sessions[1]?.start).toHaveBeenCalledTimes(1);
  });

  test("a run replaced on the same session settling leaves the run that replaced it open", async () => {
    // A send refused as gone clears the guard while the session still reads the first run, so
    // the next message opens a second run on the same session. When the first run's start
    // settles, it speaks for a run the conversation already left.
    const firstRun = runEnds();
    const session = makeSession();
    session.start.mockImplementationOnce(() => firstRun.promise);
    session.send.mockRejectedValueOnce(runGone());
    const { config, host } = harness({
      buildSession: vi.fn(() => asEngine(session)),
    });

    host.submit("first");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    host.submit("second");
    await eventually(() => expect(config.onSendFault).toHaveBeenCalledTimes(1));
    host.submit("third");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(2));

    firstRun.end();
    await afterPendingWork();

    host.submit("fourth");
    await eventually(() => expect(session.send).toHaveBeenLastCalledWith("fourth"));
    expect(session.start).toHaveBeenCalledTimes(2);
  });

  test("a run replaced on the same session failing reports nothing", async () => {
    // The failure belongs to a run the conversation left: reported, it would drop the run id
    // and the state of the run that replaced it.
    let failFirstRun: (error: Error) => void = () => {};
    const session = makeSession();
    session.start.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failFirstRun = reject;
        }),
    );
    session.send.mockRejectedValueOnce(runGone());
    const { config, host } = harness({
      buildSession: vi.fn(() => asEngine(session)),
    });

    host.submit("first");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    host.submit("second");
    await eventually(() => expect(config.onSendFault).toHaveBeenCalledTimes(1));
    host.submit("third");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(2));

    failFirstRun(new Error("stream refused"));
    await afterPendingWork();

    expect(config.onStartError).not.toHaveBeenCalled();
    host.submit("fourth");
    await eventually(() => expect(session.send).toHaveBeenLastCalledWith("fourth"));
  });

  test("a send that fails after its run ended and the next run opened reports nothing", async () => {
    // The first run ends while a message into it is still being posted, and the next message
    // opens the second run. When that first POST finally fails, it speaks for a run the
    // conversation already left: recovering on it would drop the open run's id, and the guard it
    // cleared would make the next message open a third run.
    const firstRun = runEnds();
    let failSend: (error: Error) => void = () => {};
    const session = makeSession();
    session.start.mockImplementationOnce(() => firstRun.promise);
    session.send.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failSend = reject;
        }),
    );
    const { config, host } = harness({
      buildSession: vi.fn(() => asEngine(session)),
    });

    host.submit("first");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    host.submit("second");
    await eventually(() => expect(session.send).toHaveBeenCalledTimes(1));
    firstRun.end();
    await afterPendingWork();
    host.submit("third");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(2));

    failSend(new TypeError("Failed to fetch"));
    await afterPendingWork();

    expect(config.onSendFault).not.toHaveBeenCalled();
    host.submit("fourth");
    await eventually(() => expect(session.send).toHaveBeenLastCalledWith("fourth"));
    expect(session.start).toHaveBeenCalledTimes(2);
  });

  test("a send that fails after a restart and a new run reports nothing", async () => {
    // The Stop swaps the session, and the message after it opens a run on the new one. A POST
    // from the replaced session that fails then belongs to a conversation the host already left.
    let failSend: (error: Error) => void = () => {};
    const sessions: SessionSpy[] = [];
    const { config, host } = harness({
      buildSession: vi.fn(() => {
        const session = makeSession();
        if (sessions.length === 0) {
          session.send.mockImplementationOnce(
            () =>
              new Promise<void>((_resolve, reject) => {
                failSend = reject;
              }),
          );
        }
        sessions.push(session);

        return asEngine(session);
      }),
    });

    host.submit("first");
    await eventually(() => expect(sessions[0]?.start).toHaveBeenCalledTimes(1));
    host.submit("second");
    await eventually(() => expect(sessions[0]?.send).toHaveBeenCalledTimes(1));
    host.restart();
    host.submit("third");
    await eventually(() => expect(sessions[1]?.start).toHaveBeenCalledTimes(1));

    failSend(new TypeError("Failed to fetch"));
    await afterPendingWork();

    expect(config.onSendFault).not.toHaveBeenCalled();
    host.submit("fourth");
    await eventually(() => expect(sessions[1]?.send).toHaveBeenLastCalledWith("fourth"));
    expect(sessions[1]?.start).toHaveBeenCalledTimes(1);
  });

  test("two sends that drop into one run each report their own message, and the run stays open", async () => {
    const session = makeSession();
    session.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    session.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { config, host } = harness({
      buildSession: vi.fn(() => asEngine(session)),
    });

    host.submit("first");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    host.submit("second");
    host.submit("third");
    await eventually(() => expect(session.send).toHaveBeenCalledTimes(2));
    await afterPendingWork();

    expect(config.onSendFault).toHaveBeenCalledTimes(2);
    host.submit("fourth");
    await eventually(() => expect(session.send).toHaveBeenLastCalledWith("fourth"));
    expect(session.start).toHaveBeenCalledTimes(1);
  });

  test("two sends refused as gone from one run recover the conversation once", async () => {
    // The first refusal recovers the conversation and hands the next message a new run. The
    // second speaks for the same run, and recovering again would report one fault twice.
    const session = makeSession();
    session.send.mockRejectedValueOnce(runGone());
    session.send.mockRejectedValueOnce(runGone());
    const { config, host } = harness({
      buildSession: vi.fn(() => asEngine(session)),
    });

    host.submit("first");
    await eventually(() => expect(session.start).toHaveBeenCalledTimes(1));
    host.submit("second");
    host.submit("third");
    await eventually(() => expect(session.send).toHaveBeenCalledTimes(2));
    await afterPendingWork();

    expect(config.onSendFault).toHaveBeenCalledTimes(1);
  });

  test("finish asks the run to close before tearing the session down", () => {
    const { host, sessions } = harness();
    host.resume(null, vi.fn());
    host.finish();

    expect(sessions[0]?.close).toHaveBeenCalledTimes(1);
    expect(sessions[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  test.each(["finish", "restart"] as const)(
    "a close whose POST rejects on %s still tears the session down and reports nothing",
    async (teardown) => {
      // Closing a tab offline, or stopping a run offline, rejects the close POST. There is
      // nothing to do about it: the stream is already gone locally, the run expires on the
      // gateway's own timeout, and the session it would be reported into is being disposed. But
      // it must not escape as an unhandled rejection, which is what a bare `void session.close()`
      // leaves on every call.
      //
      // The rejecting close is a plain function, not a vi.fn. A mock attaches handlers of its
      // own to every promise it returns, to record how it settled, so a rejection it handed
      // back would be handled before the host had the chance to leave it unhandled, and this
      // test would pass over the very defect it names.
      const rejectingSession = makeSession();
      let closes = 0;
      const session = {
        ...rejectingSession,
        close: (): Promise<void> => {
          closes += 1;

          return Promise.reject(new Error("offline"));
        },
      };
      const { host } = harness({
        buildSession: vi.fn(() => asEngine(session)),
      });

      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);

      try {
        host.resume(null, vi.fn());
        host[teardown]();

        expect(closes).toBe(1);
        expect(rejectingSession.dispose).toHaveBeenCalledTimes(1);

        // Node reports a rejection nobody handled once the turn that made it has run its
        // microtasks, so what the assertion waits for is the end of this turn, not time. An
        // immediate runs after that report: a rejection that escaped has reached the listener
        // by the time this resumes.
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });

        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    },
  );

  test("dispose tears the session down and is idempotent", () => {
    const { host, sessions } = harness();
    host.resume(null, vi.fn());
    host.dispose();
    expect(sessions[0]?.dispose).toHaveBeenCalledTimes(1);

    // A second dispose is a no-op: the session is already gone.
    host.dispose();
    expect(sessions[0]?.dispose).toHaveBeenCalledTimes(1);
  });
});

/** RunOpen is one open of a run's event stream, as an engine made it. */
interface RunOpen {
  handlers: AgentStreamHandlers;
  /** The stream position the open named, or undefined for an open that named none. */
  lastEventId: string | undefined;
  runId: string;
  signal: AbortSignal | undefined;
  unsubscribed: boolean;
}

/**
 * gatewayDouble records every input and stream open an engine makes, answers each start with
 * the next run id in turn (or as `startRun` answers, for a case that decides when a start gets
 * its run id), and refuses the next user message once a case arms it, the way a
 * POST that loses its connection is refused, or holds it until the case fails it, the way a
 * POST whose connection stalls is refused only when it finally drops. Nothing it does is
 * scheduled: a frame arrives when the case delivers one.
 */
const gatewayDouble = (options: { startRun?: () => Promise<{ runId: string }> } = {}) => {
  const inputs: { input: AgentInput; runId: string }[] = [];
  const opens: RunOpen[] = [];
  let runs = 0;
  let refusal: Error | null = null;
  let holding = false;
  let failHeld: (error: Error) => void = () => {};

  const transport: AgentTransport = {
    sendInput: async (runId, input) => {
      if (input.type === "user-message" && refusal !== null) {
        const refused = refusal;
        refusal = null;

        throw refused;
      }

      if (input.type === "user-message" && holding) {
        holding = false;

        return new Promise<void>((_resolve, reject) => {
          failHeld = reject;
        });
      }

      inputs.push({ input, runId });
    },
    startRun: async () => {
      if (options.startRun !== undefined) {
        return options.startRun();
      }

      runs += 1;

      return { runId: `run_${runs}` };
    },
    subscribe: (runId, handlers, subscribeOptions) => {
      const open: RunOpen = {
        handlers,
        lastEventId: subscribeOptions?.lastEventId,
        runId,
        signal: subscribeOptions?.signal,
        unsubscribed: false,
      };
      opens.push(open);

      return () => {
        open.unsubscribed = true;
      };
    },
  };

  const refuseNextMessage = (error: Error): void => {
    refusal = error;
  };

  // holdNextMessage arms the hold, and answers what fails the held POST once the case decides.
  const holdNextMessage = (): ((error: Error) => void) => {
    holding = true;

    return (error) => {
      failHeld(error);
    };
  };

  return { holdNextMessage, inputs, opens, refuseNextMessage, transport };
};

/** engineOver builds the engine a host drives over `transport`, with no tool and no observer. */
const engineOver = (transport: AgentTransport): AgentEngine =>
  new AgentEngine({
    bus: { dispatchFromModel: async () => ({ ok: true, summary: "" }), manifest: () => [] },
    confirmServerTool: async () => true,
    ctx: { capabilities: new Set<string>() },
    observer: {},
    transport,
  });

/** StartAnswer is a run start a case answers by hand. */
interface StartAnswer {
  fail: (error: unknown) => void;
  promise: Promise<{ runId: string }>;
  succeed: (runId: string) => void;
}

/** startAnswer builds a {@link StartAnswer}: a start that waits until the case answers it. */
const startAnswer = (): StartAnswer => {
  let succeed: (runId: string) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const promise = new Promise<{ runId: string }>((resolve, reject) => {
    succeed = (runId) => resolve({ runId });
    fail = reject;
  });

  return { fail, promise, succeed };
};

describe("a message submitted before the first start has its run id", () => {
  // The composer is free to send again until the run reports itself running, which the first
  // frame does: through the context capture and the start's POST, repeats included, a person
  // can submit a second message into a conversation whose run has no id yet.

  test("is held, then posted once into the run, and reported as no fault", async () => {
    const answer = startAnswer();
    const { inputs, opens, transport } = gatewayDouble({ startRun: () => answer.promise });
    const { config, host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    host.submit("first");
    host.submit("second");
    await afterPendingWork();
    expect(config.onSendFault).not.toHaveBeenCalled();
    expect(inputs).toEqual([]);

    answer.succeed("run_1");
    await eventually(() =>
      expect(inputs).toEqual([
        { input: { content: "second", type: "user-message" }, runId: "run_1" },
      ]),
    );
    await afterPendingWork();

    expect(opens).toHaveLength(1);
    expect(config.onSendFault).not.toHaveBeenCalled();
    expect(config.onStartError).not.toHaveBeenCalled();
    host.dispose();
  });

  test("leaves the start to report its own failure, once", async () => {
    const answer = startAnswer();
    const { inputs, opens, transport } = gatewayDouble({ startRun: () => answer.promise });
    const { config, host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });
    const refused = Object.assign(new Error("postAgentRun: 403"), { status: 403 });

    host.submit("first");
    host.submit("second");
    await afterPendingWork();
    answer.fail(refused);
    await eventually(() => expect(config.onStartError).toHaveBeenCalledTimes(1));
    await afterPendingWork();

    expect(config.onStartError).toHaveBeenCalledWith("org-1", refused);
    expect(config.onSendFault).not.toHaveBeenCalled();
    expect(inputs).toEqual([]);
    expect(opens).toHaveLength(0);
    host.dispose();
  });

  test("keeps the guard, so the message after it follows into the same run", async () => {
    const answer = startAnswer();
    const { inputs, opens, transport } = gatewayDouble({ startRun: () => answer.promise });
    const { config, host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    host.submit("first");
    host.submit("second");
    await afterPendingWork();
    answer.succeed("run_1");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { type: "awaiting-input" }, id: "r1-1" });

    host.submit("third");
    await eventually(() =>
      expect(inputs).toContainEqual({
        input: { content: "third", type: "user-message" },
        runId: "run_1",
      }),
    );

    expect(opens).toHaveLength(1);
    expect(config.buildContext).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  test("is held through the context capture too", async () => {
    let captured: (context: Record<string, unknown>) => void = () => {};
    const { inputs, opens, transport } = gatewayDouble();
    const { config, host } = harness({
      buildContext: vi.fn(
        () =>
          new Promise<Record<string, unknown>>((resolve) => {
            captured = resolve;
          }),
      ),
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    host.submit("second");
    await afterPendingWork();
    expect(config.onSendFault).not.toHaveBeenCalled();

    captured({ snapshot: true });
    await eventually(() =>
      expect(inputs).toEqual([
        { input: { content: "second", type: "user-message" }, runId: "run_1" },
      ]),
    );
    await afterPendingWork();

    expect(opens).toHaveLength(1);
    expect(config.onSendFault).not.toHaveBeenCalled();
    host.dispose();
  });
});

describe("a context capture that rejects, against its contract", () => {
  test("reports the start's failure once, whatever was submitted behind it", async () => {
    // No start is made, so the follow-up meets the engine's own refusal: it lands after the
    // start's failure is reported, and reports nothing of its own.
    const failure = new Error("the snapshot failed");
    let reject: (error: Error) => void = () => {};
    const { inputs, opens, transport } = gatewayDouble();
    const { config, host } = harness({
      buildContext: vi.fn(
        () =>
          new Promise<Record<string, unknown>>((_resolve, rejectCapture) => {
            reject = rejectCapture;
          }),
      ),
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    host.submit("second");
    reject(failure);
    await eventually(() => expect(config.onStartError).toHaveBeenCalledWith("org-1", failure));
    await afterPendingWork();

    expect(config.onStartError).toHaveBeenCalledTimes(1);
    expect(config.onSendFault).not.toHaveBeenCalled();
    expect(inputs).toEqual([]);
    expect(opens).toHaveLength(0);
    host.dispose();
  });
});

describe("the conversation host over an engine", () => {
  test("a message after a follow-up that dropped is posted into the same run", async () => {
    const { inputs, opens, refuseNextMessage, transport } = gatewayDouble();
    const { config, host } = harness({
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { type: "awaiting-input" }, id: "r1-1" });

    refuseNextMessage(new TypeError("Failed to fetch"));
    host.submit("second");
    await eventually(() => expect(config.onSendFault).toHaveBeenCalledTimes(1));

    host.submit("third");
    await eventually(() =>
      expect(inputs).toContainEqual({
        input: { content: "third", type: "user-message" },
        runId: "run_1",
      }),
    );
    expect(opens).toHaveLength(1);
    expect(inputs.filter(({ input }) => input.type === "close")).toEqual([]);
    host.dispose();
  });

  test("a message after a follow-up refused as gone opens a new run and finishes the one it replaces", async () => {
    // A send the gateway answers 404 clears the guard while the session still reads run_1. The
    // next message opens run_2 on the same session, so run_1 is released and closed there, and
    // nothing run_1 sends afterwards, its `done` included, ends run_2 in the host's eyes.
    const { inputs, opens, refuseNextMessage, transport } = gatewayDouble();
    const { config, host } = harness({
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { type: "awaiting-input" }, id: "r1-1" });

    refuseNextMessage(runGone());
    host.submit("second");
    await eventually(() => expect(config.onSendFault).toHaveBeenCalledTimes(1));

    host.submit("third");
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.runId).toBe("run_2");
    expect(opens[0]?.unsubscribed).toBe(true);
    expect(opens[0]?.signal?.aborted).toBe(true);
    expect(inputs).toContainEqual({ input: { type: "close" }, runId: "run_1" });

    await opens[0]?.handlers.onFrame({ event: { reason: "completed", type: "done" }, id: "r1-2" });
    await afterPendingWork();

    host.submit("fourth");
    await eventually(() =>
      expect(inputs).toContainEqual({
        input: { content: "fourth", type: "user-message" },
        runId: "run_2",
      }),
    );
    expect(opens).toHaveLength(2);
    host.dispose();
  });

  test("a message POST that fails after its run ended and the next opened leaves the open run alone", async () => {
    // run_1 ends while a message into it is still being posted, and the next message opens run_2.
    // When the POST into run_1 finally fails, recovering on it would clear the guard, so the
    // message after it would open run_3 on the same session and close run_2 on the way.
    const { holdNextMessage, inputs, opens, transport } = gatewayDouble();
    const { config, host } = harness({
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { type: "awaiting-input" }, id: "r1-1" });

    const failSecond = holdNextMessage();
    host.submit("second");
    await afterPendingWork();
    await opens[0]?.handlers.onFrame({ event: { reason: "completed", type: "done" }, id: "r1-2" });
    await afterPendingWork();

    host.submit("third");
    await eventually(() => expect(opens).toHaveLength(2));
    await opens[1]?.handlers.onFrame({ event: { type: "awaiting-input" }, id: "r2-1" });

    failSecond(new TypeError("Failed to fetch"));
    await afterPendingWork();
    expect(config.onSendFault).not.toHaveBeenCalled();

    host.submit("fourth");
    await eventually(() =>
      expect(inputs).toContainEqual({
        input: { content: "fourth", type: "user-message" },
        runId: "run_2",
      }),
    );
    expect(opens.map((open) => open.runId)).toEqual(["run_1", "run_2"]);
    expect(inputs.filter(({ input }) => input.type === "close")).toEqual([]);
    host.dispose();
  });

  test("a stop closes the open run on the gateway, and the next message opens a new one", async () => {
    // Disposing tears the stream down locally and leaves the run to whoever holds its id. A
    // Stop is the user ending it, so the run is told: without the close it runs on, spending
    // the model budget, until the gateway's own timeout.
    const { inputs, opens, transport } = gatewayDouble();
    const { host } = harness({
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { type: "awaiting-input" }, id: "r1-1" });

    host.restart();
    await afterPendingWork();

    expect(inputs.filter(({ input }) => input.type === "close")).toEqual([
      { input: { type: "close" }, runId: "run_1" },
    ]);
    expect(opens[0]?.signal?.aborted).toBe(true);

    host.submit("second");
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.runId).toBe("run_2");
    expect(inputs.filter(({ input }) => input.type === "close")).toHaveLength(1);
    host.dispose();
  });

  test("a stop closes a run whose stream closed with nothing to say", async () => {
    // A stream that closes empty leaves the run open, to be read again on the reconnect
    // schedule, and a Stop is the host moving on from it, so the Stop pays its close.
    const { inputs, opens, transport } = gatewayDouble();
    const { host } = harness({
      buildSession: vi.fn(() => engineOver(transport)),
    });

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    opens[0]?.handlers.onClose("ended");
    await afterPendingWork();
    expect(inputs.filter(({ input }) => input.type === "close")).toEqual([]);

    host.restart();
    await afterPendingWork();

    expect(inputs.filter(({ input }) => input.type === "close")).toEqual([
      { input: { type: "close" }, runId: "run_1" },
    ]);
    host.dispose();
  });
});

describe("a session that answers no stream position", () => {
  test("is torn down as any other, and the next resume names no position", () => {
    // A stand-in that holds the lifecycle methods and nothing else: a host is handed one by
    // a suite that doubles the engine.
    const lifecycle = makeSession();
    const next = makeSession();
    let built = 0;
    const { host } = harness({
      buildSession: vi.fn(() => {
        built += 1;

        return asEngine({ ...(built === 1 ? lifecycle : next), streamPosition: undefined });
      }),
    });

    host.resume("run_1", vi.fn());
    expect(() => host.dispose()).not.toThrow();
    expect(lifecycle.dispose).toHaveBeenCalledTimes(1);

    host.resume("run_1", vi.fn());
    expect(next.resume).toHaveBeenCalledWith("run_1");
    host.dispose();
  });
});

describe("a run reconnected by a new session", () => {
  /** Opens run_1 through `host` and delivers one frame at the position `id`. */
  const openAndRead = async (
    host: ReturnType<typeof harness>["host"],
    opens: RunOpen[],
    id: string,
  ): Promise<void> => {
    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { text: "Hello", type: "message-delta" }, id });
  };

  test("is read on from where the session before it stood, so nothing is handed a second time", async () => {
    // A teardown with no close leaves the run going at the gateway, and the next resume builds
    // a session of its own. Handed no position, that session is answered with the run's whole
    // history, onto a transcript its host kept.
    const { opens, transport } = gatewayDouble();
    const { host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    await openAndRead(host, opens, "r1-7");
    host.dispose();
    host.resume("run_1", vi.fn());

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]).toMatchObject({ lastEventId: "r1-7", runId: "run_1" });
    host.dispose();
  });

  test("keeps the position through a second teardown that read no frame", async () => {
    const { opens, transport } = gatewayDouble();
    const { host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    await openAndRead(host, opens, "r1-7");
    host.dispose();
    host.resume("run_1", vi.fn());
    await eventually(() => expect(opens).toHaveLength(2));
    host.dispose();
    host.dispose();
    host.resume("run_1", vi.fn());

    await eventually(() => expect(opens).toHaveLength(3));
    expect(opens[2]?.lastEventId).toBe("r1-7");
    host.dispose();
  });

  test("names no position for another run", async () => {
    const { opens, transport } = gatewayDouble();
    const { host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    await openAndRead(host, opens, "r1-7");
    host.dispose();
    host.resume("run_9", vi.fn());

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]).toMatchObject({ lastEventId: undefined, runId: "run_9" });
    host.dispose();
  });

  test.each([
    ["a finish", (host: ReturnType<typeof harness>["host"]) => host.finish()],
    ["a restart", (host: ReturnType<typeof harness>["host"]) => host.restart()],
  ])("names no position after %s, which closed the run", async (_name, end) => {
    const { opens, transport } = gatewayDouble();
    const { host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    await openAndRead(host, opens, "r1-7");
    end(host);
    host.dispose();
    host.resume("run_1", vi.fn());

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBeUndefined();
    host.dispose();
  });

  test("replays nothing onto the transcript its host kept, over a scripted run", async () => {
    // The whole path: a run read by one session, a teardown with no close, and a second
    // session that reads the same run on. The observer stands for the host's transcript.
    const transport = createAgentScriptedTransport((message) => [
      { text: `re: ${message}`, type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    const heard: string[] = [];
    let runId: string | null = null;
    const { host } = harness({
      buildSession: vi.fn(
        () =>
          new AgentEngine({
            bus: { dispatchFromModel: async () => ({ ok: true, summary: "" }), manifest: () => [] },
            confirmServerTool: async () => true,
            ctx: { capabilities: new Set<string>() },
            observer: {
              onMessageDelta: (text) => heard.push(text),
              onRunId: (id) => {
                runId = id;
              },
            },
            transport,
          }),
      ),
    });

    host.submit("first");
    await eventually(() => expect(heard).toEqual(["re: first"]));
    await afterPendingWork();

    host.dispose();
    host.resume(runId, vi.fn());
    await afterPendingWork();
    expect(heard).toEqual(["re: first"]);

    // The reconnected run is live: the next turn is heard once.
    host.submit("second");
    await eventually(() => expect(heard).toEqual(["re: first", "re: second"]));
    host.dispose();
  });
});

describe("the run a start's failure names", () => {
  // A start rejects for two different failures, and the same status means something else on
  // each: the gateway refusing the start, or refusing the stream of the run the start opened.
  // The surface's copy tells them apart by the run, so the host names it when there is one.

  test("is the run the start opened, when the gateway refuses that run's stream for good", async () => {
    const { opens, transport } = gatewayDouble();
    const { config, host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });
    const gone = runGone();

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    opens[0]?.handlers.onError(gone);

    await eventually(() => expect(config.onStartError).toHaveBeenCalledTimes(1));
    expect(config.onStartError).toHaveBeenCalledWith("org-1", gone, "run_1");
    host.dispose();
  });

  test("is none for a start the gateway refused, which opened no run", async () => {
    const answer = startAnswer();
    const { opens, transport } = gatewayDouble({ startRun: () => answer.promise });
    const { config, host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });
    const notReached = runGone();

    host.submit("first");
    await afterPendingWork();
    answer.fail(notReached);

    await eventually(() => expect(config.onStartError).toHaveBeenCalledTimes(1));
    expect(config.onStartError).toHaveBeenCalledWith("org-1", notReached);
    expect(opens).toHaveLength(0);
    host.dispose();
  });

  test("is none for the start after a run that opened, when that start is refused", async () => {
    // The engine lets the last run go when the next start begins, so a refused start reports no
    // run even on an engine that read one before it.
    let starts = 0;
    const refused = runGone();
    const { opens, transport } = gatewayDouble({
      startRun: async () => {
        starts += 1;
        if (starts > 1) {
          throw refused;
        }

        return { runId: "run_1" };
      },
    });
    const { config, host } = harness({ buildSession: vi.fn(() => engineOver(transport)) });

    host.submit("first");
    await eventually(() => expect(opens).toHaveLength(1));
    await opens[0]?.handlers.onFrame({ event: { reason: "completed", type: "done" }, id: "r1-1" });
    await afterPendingWork();

    host.submit("second");
    await eventually(() => expect(config.onStartError).toHaveBeenCalledTimes(1));
    expect(config.onStartError).toHaveBeenCalledWith("org-1", refused);
    host.dispose();
  });
});
