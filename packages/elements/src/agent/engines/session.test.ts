import { getEventListeners } from "node:events";

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import {
  type AgentRunCreateParams,
  MountayaAuthenticationError,
  MountayaConnectionError,
  MountayaTransport,
  SessionTokenEngine,
} from "@mountaya/client";
import {
  type AgentEvent,
  type AgentInput,
  type AgentStreamFrame,
  type AgentStreamHandlers,
  type AgentTransport,
  createAgentTransport,
} from "@mountaya/client/events";

import { eventually } from "../../../test/eventually.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { AgentToolContext, ToolDispatcher, ToolDispatchResult } from "../rules/dispatcher.js";
import { createAgentScriptedTransport } from "../rules/scriptedTransport.js";
import { AgentEngine, type AgentEngineConfig, type ToolActivityOutcome } from "./session.js";

/**
 * StreamOpen is one open of a run's event stream, as the engine made it: the handlers a case
 * drives it through, the cursor it resumed from, the signal it handed over, and whether the
 * engine released the subscription.
 */
interface StreamOpen {
  handlers: AgentStreamHandlers;
  lastEventId: string | undefined;
  signal: AbortSignal | undefined;
  unsubscribed: boolean;
}

/** PostedInput is one input the engine sent into a run, with the run it was addressed to. */
interface PostedInput {
  input: AgentInput;
  runId: string;
}

/** ControllableTransportOptions replace the parts of {@link controllableTransport} a case scripts. */
interface ControllableTransportOptions {
  /** onOpen runs after each open is recorded, with its zero-based position among the opens. */
  onOpen?: (open: StreamOpen, index: number) => void;
  /**
   * startRun answers each start, handed the body and the `Idempotency-Key` it was posted
   * under; the default answers `run_1` at once.
   */
  startRun?: (
    params: AgentRunCreateParams,
    idempotencyKey: string | undefined,
  ) => Promise<{ runId: string }>;
}

/**
 * controllableTransport records every start (its body in `starts`, the `Idempotency-Key` it was
 * posted under in `keys`), input and stream open the engine makes, and hands
 * each open back to the case to drive by hand. Nothing it does is scheduled: a frame arrives when
 * the case delivers one, and an open ends when the case closes or fails it.
 */
const controllableTransport = (options: ControllableTransportOptions = {}) => {
  const inputs: PostedInput[] = [];
  const keys: Array<string | undefined> = [];
  const opens: StreamOpen[] = [];
  const starts: AgentRunCreateParams[] = [];

  const transport: AgentTransport = {
    sendInput: async (runId, input) => {
      inputs.push({ input, runId });
    },
    startRun: (params, startOptions) => {
      starts.push(params);
      keys.push(startOptions?.idempotencyKey);

      return (
        options.startRun?.(params, startOptions?.idempotencyKey) ??
        Promise.resolve({ runId: "run_1" })
      );
    },
    subscribe: (_runId, handlers, subscribeOptions) => {
      const open: StreamOpen = {
        handlers,
        lastEventId: subscribeOptions?.lastEventId,
        signal: subscribeOptions?.signal,
        unsubscribed: false,
      };
      opens.push(open);
      options.onOpen?.(open, opens.length - 1);

      return () => {
        open.unsubscribed = true;
      };
    },
  };

  return { inputs, keys, opens, starts, transport };
};

/**
 * deliver hands one frame to an open and waits until the engine has handled it. A frame handler
 * that rejects is reported through `onError`, which is what the live reader does with one.
 */
const deliver = async (open: StreamOpen | undefined, frame: AgentStreamFrame): Promise<void> => {
  if (open === undefined) {
    throw new Error("no such open");
  }

  try {
    await open.handlers.onFrame(frame);
  } catch (error) {
    open.handlers.onError(error);
  }
};

/**
 * recordingBus is a tool layer that offers no tool and runs every call it is handed, recording
 * each dispatch by tool name so a case can count how often a call reached it.
 */
const recordingBus = (): { bus: ToolDispatcher<AgentToolContext>; dispatched: string[] } => {
  const dispatched: string[] = [];

  return {
    bus: {
      dispatchFromModel: async (_context, name) => {
        dispatched.push(name);

        return { ok: true, summary: `ran ${name}` };
      },
      manifest: () => [],
    },
    dispatched,
  };
};

/**
 * CEILING_OPENS is how many opens a read makes of a stream that never moves before it stops: the
 * first, then one per reconnect up to the ceiling.
 */
const CEILING_OPENS = 7;

/**
 * closesEmptyUntil closes every open before the `count`th at once with nothing delivered, as a
 * gateway with nothing to say hangs up, and leaves the opens after it to the case.
 */
const closesEmptyUntil =
  (count: number) =>
  (open: StreamOpen, index: number): void => {
    if (index < count) {
      open.handlers.onClose("ended");
    }
  };

/** closesEmptyAfterFirst leaves the first open to the case and closes every later one empty. */
const closesEmptyAfterFirst = (open: StreamOpen, index: number): void => {
  if (index > 0) {
    open.handlers.onClose("ended");
  }
};

/** engineOver builds an engine over a transport, with a recording bus and no observer. */
const engineOver = (
  transport: AgentTransport,
  overrides: Partial<AgentEngineConfig> = {},
): AgentEngine =>
  new AgentEngine({
    bus: recordingBus().bus,
    confirmServerTool: async () => true,
    ctx: { capabilities: new Set<string>() },
    observer: {},
    transport,
    ...overrides,
  });

/** Deferred is a promise a case settles by hand. */
interface Deferred<T> {
  promise: Promise<T>;
  reject: (error: unknown) => void;
  resolve: (value: T) => void;
}

/** deferred builds a {@link Deferred}, for a start whose answer a case decides when to give. */
const deferred = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((settleResolve, settleReject) => {
    resolve = settleResolve;
    reject = settleReject;
  });

  return { promise, reject, resolve };
};

/**
 * refusal builds the error a stream open or a start answered with `status` raises, as the
 * engine reads it: structurally, by the `status` every `MountayaApiError` carries.
 */
const refusal = (status: number): Error =>
  Object.assign(new Error(`agent events: ${status}`), { status });

/**
 * unavailable builds the 503 the API answers a stream open with while the run's events cannot be
 * reached for a moment, naming `seconds` in `Retry-After` where the case gives any, as the client
 * carries them.
 */
const unavailable = (seconds?: number): Error =>
  Object.assign(refusal(503), seconds === undefined ? {} : { retryAfter: seconds });

/**
 * connectionLost builds the error the client raises for a request that got no response at
 * all, read by its `name` as the engine reads it.
 */
const connectionLost = (): Error =>
  Object.assign(new Error("postAgentRun: request failed before a response was received"), {
    name: "MountayaConnectionError",
  });

/**
 * settlement turns a run's promise into the value it settles with, so a case can read a
 * rejection as a value, and a promise a defect leaves pending raises no unhandled rejection.
 */
const settlement = (running: Promise<void>): Promise<unknown> =>
  running.then(
    () => "resolved",
    (error: unknown) => error,
  );

/**
 * surfacedFaults collects what an engine hands the runtime as an uncaught error, in place of
 * throwing it: each entry is the microtask the engine queued, which throws the fault when run.
 * The stub goes with `vi.unstubAllGlobals()`.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

/** toolCall builds a client tool call frame for `id`, numbered at `position`. */
const toolCall = (id: string, position: string): AgentStreamFrame => ({
  event: { input: {}, name: "test.write", target: "client", tool_call_id: id, type: "tool-call" },
  id: position,
});

/** confirmRequired builds a server tool confirmation frame for `id`, numbered at `position`. */
const confirmRequired = (id: string, position: string): AgentStreamFrame => ({
  event: { name: "test.delete", tool_call_id: id, type: "confirm-required" },
  id: position,
});

/**
 * settledToolCall builds a replayed client tool call frame for `id` that the stream marks
 * settled, numbered at `position`.
 */
const settledToolCall = (id: string, position: string): AgentStreamFrame => ({
  event: {
    input: {},
    name: "test.write",
    settled: true,
    target: "client",
    tool_call_id: id,
    type: "tool-call",
  },
  id: position,
});

/**
 * settledConfirmRequired builds a replayed server tool confirmation frame for `id` that the
 * stream marks settled, numbered at `position`.
 */
const settledConfirmRequired = (id: string, position: string): AgentStreamFrame => ({
  event: { name: "test.delete", settled: true, tool_call_id: id, type: "confirm-required" },
  id: position,
});

/**
 * numberedRuns answers each start with the next run id in turn, `run_1` first, the way the
 * gateway answers starts that each open a run of their own.
 */
const numberedRuns = (): (() => Promise<{ runId: string }>) => {
  let runs = 0;

  return async () => {
    runs += 1;

    return { runId: `run_${runs}` };
  };
};

/**
 * abortListenersOn counts the `abort` listeners an open's signal still holds. A listener that
 * fired with `{ once: true }` is gone by then, so what remains is what nothing released.
 */
const abortListenersOn = (open: StreamOpen | undefined): number => {
  if (open?.signal === undefined) {
    throw new Error("the open carried no signal");
  }

  return getEventListeners(open.signal, "abort").length;
};

beforeEach(() => {
  // The wait before a reopen is a uniform draw from zero to a ceiling, rounded to a whole
  // millisecond, so a draw at the bottom of the range is no wait at all: the reopen then lands
  // in the turn of the failure, and a case that looks at the engine between the two finds it a
  // step ahead. The middle of the range is a wait every case here can state.
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

describe("the agent engine's hold on the signals it reads with", () => {
  test("an open that ends on its own leaves no abort listener on its signal", async () => {
    // Nothing aborts these signals: the first open ends as a gateway hangup between turns, every
    // reopen ends with nothing, and the read stops at the reconnect ceiling. A listener the
    // engine attached to settle the read on an abort is then held for as long as the signal is,
    // which for the last open is the life of the engine.
    vi.useFakeTimers();
    try {
      const { opens, transport } = controllableTransport({ onOpen: closesEmptyAfterFirst });
      const running = engineOver(transport).start("go", "org-1");

      await vi.advanceTimersByTimeAsync(0);
      await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
      await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });
      opens[0]?.handlers.onClose("ended");
      await vi.advanceTimersByTimeAsync(60_000);
      await running;

      expect(opens.length).toBeGreaterThan(2);
      expect(opens.map(abortListenersOn)).toEqual(opens.map(() => 0));
    } finally {
      vi.useRealTimers();
    }
  });

  test("an open that ends on a terminal frame leaves no abort listener on its signal", async () => {
    const { opens, transport } = controllableTransport();
    const running = engineOver(transport).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await running;

    expect(abortListenersOn(opens[0])).toBe(0);
  });
});

describe("the agent engine's hold on the subscriptions it opens", () => {
  test("an open the transport refuses from inside subscribe still has its subscription released", async () => {
    // A transport may report a refused open while subscribe is still running, before it has handed
    // back the handle that releases the subscription. Kept past its read, that handle is
    // overwritten by the next open's and never called, so the refused open is never let go.
    const { opens, transport } = controllableTransport({
      onOpen: (open) => {
        open.handlers.onError(refusal(403));
      },
    });

    const running = settlement(engineOver(transport).start("go", "org-1"));

    expect(await running).toMatchObject({ status: 403 });
    expect(opens).toHaveLength(1);
    expect(opens[0]?.unsubscribed).toBe(true);
  });
});

describe("an open the transport throws from", () => {
  test("is a failed read: final, the state ended before the rejection, and no listener left behind", async () => {
    // The client's own transport throws from the open for a position no header can carry, and
    // a host hands resume() that position. Left to escape, the throw rejects the read past
    // every place that ends it: the state never reaches `ended`, and the abort hook stays on a
    // signal the engine goes on holding.
    const fault = new TypeError("Invalid character in header content");
    const { inputs, transport } = controllableTransport();
    const signals: AbortSignal[] = [];
    const throwing: AgentTransport = {
      ...transport,
      subscribe: (_runId, _handlers, options) => {
        if (options?.signal !== undefined) {
          signals.push(options.signal);
        }

        throw fault;
      },
    };
    const states: string[] = [];
    const engine = engineOver(throwing, {
      observer: { onStateChange: (state) => states.push(state) },
    });

    const outcome = await settlement(engine.resume("run_1", "\u00e9"));

    expect(outcome).toBe(fault);
    expect(states).toEqual(["ended"]);
    // One open: a throw from the open is no dropped connection, so it is not tried again.
    expect(signals).toHaveLength(1);
    expect(getEventListeners(signals[0] ?? new AbortController().signal, "abort")).toHaveLength(0);

    // The run is one the engine stopped reading on its own, so it is still owed its close.
    await engine.close();
    expect(closesOf(inputs)).toEqual(["run_1"]);
  });
});

describe("a run nobody reads", () => {
  test("close() while the start waits on its run id finishes that run and opens no stream", async () => {
    // The host closes the conversation before the start answers. The run exists the moment
    // the start lands, and the host never learns its id, so only the engine can finish it.
    const answer = deferred<{ runId: string }>();
    const { inputs, opens, transport } = controllableTransport({ startRun: () => answer.promise });
    const runIds: string[] = [];
    const engine = engineOver(transport, { observer: { onRunId: (id) => runIds.push(id) } });

    const running = engine.start("go", "org-1");
    await engine.close();
    answer.resolve({ runId: "run_late" });

    await eventually(() =>
      expect(inputs).toContainEqual({ input: { type: "close" }, runId: "run_late" }),
    );
    await running;

    expect(opens).toHaveLength(0);
    expect(runIds).toEqual([]);
  });

  test("dispose() while the start waits on its run id finishes that run and opens no stream", async () => {
    // A teardown posts nothing for a run the host holds, because the host can still resume it
    // or close it by id. A run whose id never reached the host has no such owner.
    const answer = deferred<{ runId: string }>();
    const { inputs, opens, transport } = controllableTransport({ startRun: () => answer.promise });
    const runIds: string[] = [];
    const engine = engineOver(transport, { observer: { onRunId: (id) => runIds.push(id) } });

    const running = engine.start("go", "org-1");
    engine.dispose();
    answer.resolve({ runId: "run_late" });

    await eventually(() =>
      expect(inputs).toContainEqual({ input: { type: "close" }, runId: "run_late" }),
    );
    await running;

    expect(opens).toHaveLength(0);
    expect(runIds).toEqual([]);
  });

  test("a start withdrawn by close() settles quietly when the start itself fails", async () => {
    // The conversation is gone by the time the answer arrives, so a failure has nobody to
    // reach: reported, it would land in a thread the host already tore down. A refusal started
    // no run, so there is nothing to look up either.
    const answer = deferred<{ runId: string }>();
    const { inputs, opens, starts, transport } = controllableTransport({
      startRun: () => answer.promise,
    });
    const engine = engineOver(transport);

    const running = engine.start("go", "org-1");
    await engine.close();
    answer.reject(refusal(403));

    await expect(running).resolves.toBeUndefined();
    expect(starts).toHaveLength(1);
    expect(inputs).toEqual([]);
    expect(opens).toHaveLength(0);
  });

  test("a start after dispose() starts nothing", async () => {
    const { inputs, starts, transport } = controllableTransport();
    const engine = engineOver(transport);

    engine.dispose();
    await engine.start("go", "org-1");
    await engine.resume("run_1");

    expect(starts).toHaveLength(0);
    expect(inputs).toHaveLength(0);
  });

  test("a session whose run has ended reads the next run it starts", async () => {
    // A run ends on `done` and the conversation goes on: the next start opens a new run, and
    // the engine has to read it, or the run it just paid for streams to nobody.
    let next = 0;
    const { opens, transport } = controllableTransport({
      startRun: async () => {
        next += 1;

        return { runId: `run_${next}` };
      },
    });
    const engine = engineOver(transport);

    const first = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await first;

    const second = engine.start("and again", "org-1");
    await eventually(() => expect(opens).toHaveLength(2));
    // A fresh run's stream starts from its beginning, not from the last run's cursor.
    expect(opens[1]?.lastEventId).toBeUndefined();
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
    await second;
  });

  test("a session whose run has ended reads a run it resumes", async () => {
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const first = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await first;

    const resumed = engine.resume("run_other", "7");
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("7");
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "8" });
    await resumed;
  });
});

/** closesOf lists the runs the engine posted a close for, in the order it posted them. */
const closesOf = (inputs: PostedInput[]): string[] =>
  inputs.filter(({ input }) => input.type === "close").map(({ runId }) => runId);

describe("a run the engine stops reading on its own", () => {
  // The engine gives up on a run it cannot read on: at the reconnect ceiling, whether its stream
  // keeps failing or keeps closing empty, and on an open refused for good. The gateway holds that run open until its own
  // timeout, and nobody but the engine was reading it, so the engine owes it a close and posts it
  // when the host moves on: the next start, or close().

  afterEach(() => {
    vi.useRealTimers();
  });

  test("a stream that keeps closing empty leaves a run the next start closes, once", async () => {
    vi.useFakeTimers();
    const { inputs, opens, transport } = controllableTransport({
      onOpen: closesEmptyUntil(CEILING_OPENS),
      startRun: numberedRuns(),
    });
    const engine = engineOver(transport);

    const first = engine.start("go", "org-1");
    await vi.advanceTimersByTimeAsync(60_000);
    await first;
    expect(opens).toHaveLength(CEILING_OPENS);
    expect(closesOf(inputs)).toEqual([]);

    const second = engine.start("again", "org-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(opens).toHaveLength(CEILING_OPENS + 1);
    expect(closesOf(inputs)).toEqual(["run_1"]);

    await engine.close();
    await second;
    // The second run's own close, and nothing more for the first.
    expect(closesOf(inputs)).toEqual(["run_1", "run_2"]);
  });

  test.each([401, 403])(
    "an open refused with %i leaves a run close() closes, once",
    async (status) => {
      const answer = refusal(status);
      const { inputs, opens, transport } = controllableTransport({
        onOpen: (open) => open.handlers.onError(answer),
      });
      const engine = engineOver(transport);

      expect(await settlement(engine.start("go", "org-1"))).toBe(answer);
      expect(opens).toHaveLength(1);

      await engine.close();
      await engine.close();

      expect(closesOf(inputs)).toEqual(["run_1"]);
    },
  );

  test("a run given up at the reconnect ceiling is closed by close(), once", async () => {
    vi.useFakeTimers();
    const { inputs, opens, transport } = controllableTransport({
      onOpen: (open) => open.handlers.onError(new TypeError("network error")),
    });
    const engine = engineOver(transport);
    const outcome = settlement(engine.start("go", "org-1"));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(opens).toHaveLength(7);
    expect(await outcome).toBeInstanceOf(TypeError);
    expect(closesOf(inputs)).toEqual([]);

    await engine.close();
    await engine.close();

    expect(closesOf(inputs)).toEqual(["run_1"]);
  });

  test("a run that read its done is owed no close", async () => {
    const { inputs, opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const engine = engineOver(transport);

    const first = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await first;

    await engine.close();
    const second = engine.start("again", "org-1");
    await eventually(() => expect(opens).toHaveLength(2));

    expect(closesOf(inputs)).toEqual([]);

    engine.dispose();
    await second;
  });

  test("a start made from onRunEnd posts no close for the run whose done it follows", async () => {
    // The host opens the next run while the engine is still handling the last one's `done`; that
    // run is finished, and a close for it would be one the gateway refuses.
    const { inputs, opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const host: { engine?: AgentEngine; next?: Promise<unknown> } = {};
    const engine = engineOver(transport, {
      observer: {
        onRunEnd: () => {
          if (host.engine !== undefined && host.next === undefined) {
            host.next = settlement(host.engine.start("next", "org-1"));
          }
        },
      },
    });
    host.engine = engine;

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    expect(await first).toBe("resolved");
    await eventually(() => expect(opens).toHaveLength(2));

    expect(closesOf(inputs)).toEqual([]);

    engine.dispose();
    await host.next;
  });

  test("a resume of a run the engine gave up on reads it again and closes nothing", async () => {
    vi.useFakeTimers();
    const { inputs, opens, transport } = controllableTransport({
      onOpen: closesEmptyUntil(CEILING_OPENS),
    });
    const engine = engineOver(transport);

    const first = engine.resume("run_quiet");
    await vi.advanceTimersByTimeAsync(60_000);
    await first;

    const again = engine.resume("run_quiet");
    await vi.advanceTimersByTimeAsync(0);
    expect(opens).toHaveLength(CEILING_OPENS + 1);
    await deliver(opens.at(-1), { event: { reason: "completed", type: "done" }, id: "1" });
    await again;

    expect(closesOf(inputs)).toEqual([]);
  });

  test("a teardown leaves a run the engine gave up on to the host, as it leaves a live one", async () => {
    // dispose() signals nothing to the gateway for a run the host holds the id of: the host can
    // still resume it or close it. A run the engine stopped reading is such a run.
    vi.useFakeTimers();
    const { inputs, transport } = controllableTransport({
      onOpen: closesEmptyUntil(CEILING_OPENS),
    });
    const engine = engineOver(transport);

    const first = engine.resume("run_quiet");
    await vi.advanceTimersByTimeAsync(60_000);
    await first;

    engine.dispose();
    await engine.close();

    expect(closesOf(inputs)).toEqual([]);
  });
});

describe("a message into a run the engine has stopped reading", () => {
  test("send() after the run has ended is refused without a request", async () => {
    // A run that ended takes no more input (the gateway answers 409), and the conversation
    // host reads the refusal as its cue to open a new run for the next message.
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await running;

    const refused = await settlement(engine.send("one more thing"));
    expect(refused).toBeInstanceOf(MountayaElementsError);
    // The message names the call, the state it met and the next step.
    expect(String(refused)).toMatch(
      /^MountayaElementsError: send: the run has ended\b.*\bstart\(\)/,
    );
    expect(inputs.filter(({ input }) => input.type === "user-message")).toEqual([]);
  });

  test("send() after close() is refused without a request", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "1" });
    await engine.close();
    await running;

    const refused = await settlement(engine.send("one more thing"));
    expect(refused).toBeInstanceOf(MountayaElementsError);
    expect(String(refused)).toMatch(
      /^MountayaElementsError: send: the run has ended\b.*\bstart\(\)/,
    );
    expect(inputs.filter(({ input }) => input.type === "user-message")).toEqual([]);
  });

  test("send() on a disposed engine is refused, and names a new engine as the next step", async () => {
    // A disposed engine opens no more runs, so `start()` is no next step to name: it resolves
    // at once and opens nothing.
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    engine.dispose();
    await running;

    const refused = await settlement(engine.send("one more thing"));
    expect(refused).toBeInstanceOf(MountayaElementsError);
    expect(String(refused)).toBe(
      "MountayaElementsError: send: the engine is disposed and opens no more runs. Build a new engine to continue the conversation.",
    );
    expect(String(refused)).not.toMatch(/start\(\)/);
    expect(inputs.filter(({ input }) => input.type === "user-message")).toEqual([]);

    await engine.start("again", "org-1");
    expect(opens).toHaveLength(1);
  });

  test("send() on an engine that never opened a run is refused, and says how to open one", async () => {
    const { inputs, transport } = controllableTransport();

    const refused = await settlement(engineOver(transport).send("hello"));

    expect(refused).toBeInstanceOf(MountayaElementsError);
    expect(String(refused)).toMatch(
      /^MountayaElementsError: send: no run is open\b.*\bstart\(\).*\bresume\(\)/,
    );
    expect(inputs).toEqual([]);
  });
});

/** afterPendingWork waits until every continuation already queued has run. */
const afterPendingWork = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/** userMessagesOf lists the messages posted into runs, each with the run it went to. */
const userMessagesOf = (inputs: PostedInput[]): Array<{ content: string; runId: string }> =>
  inputs.flatMap(({ input, runId }) =>
    input.type === "user-message" ? [{ content: input.content, runId }] : [],
  );

describe("a message sent while the start waits on its run id", () => {
  // A start settles only when its run is over, so a caller cannot wait for it before the next
  // message, and the run id is minutes of reposts away on a bad connection. A message made in
  // that window has a run coming, so it waits for it.

  test("is held, then posted into the run once its id lands and its stream is open", async () => {
    const answer = deferred<{ runId: string }>();
    const { inputs, opens, transport } = controllableTransport({ startRun: () => answer.promise });
    const engine = engineOver(transport);

    const running = settlement(engine.start("first", "org-1"));
    const sent = settlement(engine.send("second"));
    await afterPendingWork();
    expect(inputs).toEqual([]);

    answer.resolve({ runId: "run_1" });

    expect(await sent).toBe("resolved");
    expect(userMessagesOf(inputs)).toEqual([{ content: "second", runId: "run_1" }]);
    expect(opens).toHaveLength(1);
    engine.dispose();
    expect(await running).toBe("resolved");
  });

  test("messages held behind one start are posted in the order they were sent", async () => {
    const answer = deferred<{ runId: string }>();
    const { inputs, transport } = controllableTransport({ startRun: () => answer.promise });
    const engine = engineOver(transport);

    const running = settlement(engine.start("first", "org-1"));
    const sent = [engine.send("second"), engine.send("third")];
    answer.resolve({ runId: "run_1" });
    await Promise.all(sent);

    expect(userMessagesOf(inputs).map(({ content }) => content)).toEqual(["second", "third"]);
    engine.dispose();
    await running;
  });

  test("is dropped without a second report when the start fails: the start's rejection is the report", async () => {
    const answer = deferred<{ runId: string }>();
    const { inputs, opens, transport } = controllableTransport({ startRun: () => answer.promise });
    const engine = engineOver(transport);
    const refusedStart = refusal(403);

    const running = settlement(engine.start("first", "org-1"));
    const sent = settlement(engine.send("second"));
    answer.reject(refusedStart);

    expect(await running).toBe(refusedStart);
    expect(await sent).toBe("resolved");
    expect(inputs).toEqual([]);
    expect(opens).toHaveLength(0);
  });

  test.each(["close", "dispose"] as const)(
    "is dropped when %s() withdraws the start, and never reaches the run that start opens",
    async (stop) => {
      const answer = deferred<{ runId: string }>();
      const { inputs, transport } = controllableTransport({ startRun: () => answer.promise });
      const engine = engineOver(transport);

      const running = settlement(engine.start("first", "org-1"));
      const sent = settlement(engine.send("second"));
      if (stop === "close") {
        await engine.close();
      } else {
        engine.dispose();
      }

      // The message settles with the withdrawal, not with the answer the start still waits on.
      expect(await sent).toBe("resolved");
      answer.resolve({ runId: "run_1" });
      expect(await running).toBe("resolved");
      expect(inputs).toEqual([{ input: { type: "close" }, runId: "run_1" }]);
    },
  );

  test("is dropped when a resume replaces the start, and is not posted into the resumed run", async () => {
    const answer = deferred<{ runId: string }>();
    const { inputs, opens, transport } = controllableTransport({ startRun: () => answer.promise });
    const engine = engineOver(transport);

    const running = settlement(engine.start("first", "org-1"));
    const sent = settlement(engine.send("second"));
    const resumed = settlement(engine.resume("run_other"));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(await sent).toBe("resolved");
    expect(userMessagesOf(inputs)).toEqual([]);
    engine.dispose();
    answer.reject(connectionLost());
    await running;
    await resumed;
  });
});

/** offering is a tool layer that offers one tool per name, narrowed to the routed selection. */
const offering = (names: string[]): ToolDispatcher<AgentToolContext> => ({
  dispatchFromModel: async () => ({ ok: true, summary: "" }),
  manifest: (_capabilities, selection) =>
    names
      .filter((name) => selection === undefined || selection.has(name))
      .map((name) => ({
        capability: "test:use",
        description: `the ${name} tool`,
        inputSchema: {},
        name,
        requiresConfirmation: false,
      })),
});

/** manifestUpdatesOf lists the tool names of each routing update posted, with its run. */
const manifestUpdatesOf = (inputs: PostedInput[]): Array<{ names: string[]; runId: string }> =>
  inputs.flatMap(({ input, runId }) =>
    input.type === "manifest-update"
      ? [{ names: (input.client_tools ?? []).map((tool) => tool.name), runId }]
      : [],
  );

describe("a routing update made while the start waits on its run id", () => {
  test("waits for the run, then delivers the selection the surface moved to, ahead of the message of a caller that awaits it", async () => {
    // The start seeds the run with the selection of its own message. A message made before the
    // run id lands is routed too, and the run has to hold that selection before it reads the
    // message: the caller awaits the routing update, then sends, as the conversation host does.
    const answer = deferred<{ runId: string }>();
    const { inputs, transport } = controllableTransport({ startRun: () => answer.promise });
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("first", "org-1"));
    surface = new Set(["route.draw"]);
    const delivered = engine.routeTools().then(() => engine.send("second"));
    await afterPendingWork();
    expect(inputs).toEqual([]);

    answer.resolve({ runId: "run_1" });
    await delivered;

    expect(inputs.map(({ input }) => input.type)).toEqual(["manifest-update", "user-message"]);
    expect(manifestUpdatesOf(inputs)).toEqual([{ names: ["route.draw"], runId: "run_1" }]);
    engine.dispose();
    await running;
  });

  test.each([
    { first: "send", order: ["user-message", "manifest-update"] },
    { first: "routeTools", order: ["manifest-update", "user-message"] },
  ] as const)(
    "a message and a routing update held behind one start are released in the order they were called, $first() first",
    async ({ first, order }) => {
      // Neither held call waits on the other's answer, so the order of the posts is the order
      // of the calls and nothing else.
      const answer = deferred<{ runId: string }>();
      const { inputs, transport } = controllableTransport({ startRun: () => answer.promise });
      let surface = new Set(["map.pan"]);
      const engine = engineOver(transport, {
        bus: offering(["map.pan", "route.draw"]),
        toolSurface: () => surface,
      });

      const running = settlement(engine.start("first", "org-1"));
      surface = new Set(["route.draw"]);
      const held =
        first === "send"
          ? [engine.send("second"), engine.routeTools()]
          : [engine.routeTools(), engine.send("second")];
      await afterPendingWork();
      expect(inputs).toEqual([]);

      answer.resolve({ runId: "run_1" });
      await Promise.all(held);

      expect(inputs.map(({ input }) => input.type)).toEqual(order);
      engine.dispose();
      await running;
    },
  );

  test("sends nothing when the start opens no run", async () => {
    const answer = deferred<{ runId: string }>();
    const { inputs, transport } = controllableTransport({ startRun: () => answer.promise });
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("first", "org-1"));
    surface = new Set(["route.draw"]);
    const routed = settlement(engine.routeTools());
    answer.reject(refusal(403));

    expect(await routed).toBe("resolved");
    await running;
    expect(inputs).toEqual([]);
  });
});

/**
 * heldRouting wraps a transport so each routing update waits until the case answers it, and
 * lists the answers in the order the updates were posted.
 */
const heldRouting = (
  transport: AgentTransport,
): { answers: Array<Deferred<void>>; transport: AgentTransport } => {
  const answers: Array<Deferred<void>> = [];

  return {
    answers,
    transport: {
      ...transport,
      sendInput: async (runId, input) => {
        await transport.sendInput(runId, input);
        if (input.type === "manifest-update") {
          const answer = deferred<void>();
          answers.push(answer);
          await answer.promise;
        }
      },
    },
  };
};

describe("the selection the engine believes its run holds", () => {
  // An unchanged selection is not sent, so what the engine records as delivered decides
  // whether the next one is. Recorded for the wrong run, or from an answer that landed out of
  // order, a selection the run does not hold reads as unchanged and the model keeps the tools
  // the surface moved away from.

  test("an update answered after a start replaced its run is not recorded for the new run", async () => {
    const recorded = controllableTransport({ startRun: numberedRuns() });
    const { answers, transport } = heldRouting(recorded.transport);
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => surface,
    });

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(recorded.opens).toHaveLength(1));
    surface = new Set(["route.draw"]);
    const routed = engine.routeTools();
    await eventually(() => expect(answers).toHaveLength(1));

    // The next run opens seeded with another selection while that update is still unanswered.
    surface = new Set(["map.pan"]);
    const second = settlement(engine.start("again", "org-1"));
    await eventually(() => expect(recorded.opens).toHaveLength(2));
    answers[0]?.resolve();
    await routed;

    // The surface returns to the selection the old run was sent: the new run never held it.
    surface = new Set(["route.draw"]);
    const rerouted = engine.routeTools();
    await eventually(() => expect(answers).toHaveLength(2));
    answers[1]?.resolve();
    await rerouted;

    expect(manifestUpdatesOf(recorded.inputs)).toEqual([
      { names: ["route.draw"], runId: "run_1" },
      { names: ["route.draw"], runId: "run_2" },
    ]);
    engine.dispose();
    await Promise.all([first, second]);
  });

  test("of two updates in flight, the one sent last is the one recorded, whichever answers last", async () => {
    const recorded = controllableTransport();
    const { answers, transport } = heldRouting(recorded.transport);
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw", "zone.draw"]),
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(recorded.opens).toHaveLength(1));
    surface = new Set(["route.draw"]);
    const earlier = engine.routeTools();
    surface = new Set(["zone.draw"]);
    const later = engine.routeTools();
    await eventually(() => expect(answers).toHaveLength(2));
    answers[1]?.resolve();
    await later;
    answers[0]?.resolve();
    await earlier;

    // The run was sent `zone.draw` last, so `route.draw` is a change and `zone.draw` is none.
    const unchanged = engine.routeTools();
    await afterPendingWork();
    expect(manifestUpdatesOf(recorded.inputs)).toHaveLength(2);
    await unchanged;

    surface = new Set(["route.draw"]);
    const back = engine.routeTools();
    await eventually(() => expect(answers).toHaveLength(3));
    answers[2]?.resolve();
    await back;

    expect(manifestUpdatesOf(recorded.inputs).map(({ names }) => names)).toEqual([
      ["route.draw"],
      ["zone.draw"],
      ["route.draw"],
    ]);
    engine.dispose();
    await running;
  });

  test("of two updates in flight, the earlier one is recorded when the later one fails", async () => {
    const recorded = controllableTransport();
    const { answers, transport } = heldRouting(recorded.transport);
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw", "zone.draw"]),
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(recorded.opens).toHaveLength(1));
    surface = new Set(["route.draw"]);
    const earlier = engine.routeTools();
    surface = new Set(["zone.draw"]);
    const later = settlement(engine.routeTools());
    await eventually(() => expect(answers).toHaveLength(2));
    const refused = refusal(503);
    answers[1]?.reject(refused);
    expect(await later).toBe(refused);
    answers[0]?.resolve();
    await earlier;

    // The run accepted `route.draw` and refused `zone.draw`, so it holds `route.draw`: the
    // seed the surface returns to is a change, and is sent.
    surface = new Set(["map.pan"]);
    const back = engine.routeTools();
    await eventually(() => expect(answers).toHaveLength(3));
    answers[2]?.resolve();
    await back;

    expect(manifestUpdatesOf(recorded.inputs).map(({ names }) => names)).toEqual([
      ["route.draw"],
      ["zone.draw"],
      ["map.pan"],
    ]);
    engine.dispose();
    await running;
  });
});

describe("one engine reads one run", () => {
  test("a start while a run is being read releases that run, closes it, and reads only the next", async () => {
    // A host opens a second run on the same engine after a send fault, while the engine still
    // reads the first. Two reads would share one cursor, one stream handle and one run id, so
    // the first run's frames, its reconnects and its `done` would land on the second.
    const { bus, dispatched } = recordingBus();
    const { inputs, opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const engine = engineOver(transport, { bus });

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "r1-1" });

    const second = settlement(engine.start("again", "org-1"));
    await eventually(() => expect(opens).toHaveLength(2));

    expect(opens[0]?.unsubscribed).toBe(true);
    expect(opens[0]?.signal?.aborted).toBe(true);
    expect(inputs).toEqual([{ input: { type: "close" }, runId: "run_1" }]);
    // The second run is read from its own beginning, not from the cursor the first one left.
    expect(opens[1]?.lastEventId).toBeUndefined();
    expect(await first).toBe("resolved");

    // Nothing the replaced run still sends reaches the engine: not a call, and not its `done`.
    await deliver(opens[0], toolCall("c1", "r1-2"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "r1-3" });
    expect(dispatched).toEqual([]);
    await engine.send("still there?");
    expect(inputs.at(-1)).toEqual({
      input: { content: "still there?", type: "user-message" },
      runId: "run_2",
    });

    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "r2-1" });
    expect(await second).toBe("resolved");
  });

  test("a start while another start waits on its run id withdraws that start", async () => {
    // The first run's id reaches nobody: the host moved on to the second message, so the engine
    // finishes that run the moment its id arrives, and reads only the second.
    const firstAnswer = deferred<{ runId: string }>();
    let posts = 0;
    const { inputs, opens, transport } = controllableTransport({
      startRun: () => {
        posts += 1;

        return posts === 1 ? firstAnswer.promise : Promise.resolve({ runId: "run_2" });
      },
    });
    const runIds: string[] = [];
    const engine = engineOver(transport, { observer: { onRunId: (id) => runIds.push(id) } });

    const first = settlement(engine.start("go", "org-1"));
    const second = settlement(engine.start("again", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));

    firstAnswer.resolve({ runId: "run_1" });
    await eventually(() => expect(inputs).toEqual([{ input: { type: "close" }, runId: "run_1" }]));
    expect(await first).toBe("resolved");
    expect(runIds).toEqual(["run_2"]);
    expect(opens).toHaveLength(1);

    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    expect(await second).toBe("resolved");
  });

  test("a resume of the run being read reads it again from the cursor and closes nothing", async () => {
    const { bus, dispatched } = recordingBus();
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport, { bus });

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });

    const again = settlement(engine.resume("run_1", "1"));
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[0]?.unsubscribed).toBe(true);
    expect(opens[1]?.lastEventId).toBe("1");
    expect(await first).toBe("resolved");

    // The call it already ran stays run: the memory of handled calls is the run's.
    await deliver(opens[1], toolCall("c1", "1"));
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "3" });
    expect(await again).toBe("resolved");
    expect(dispatched).toEqual(["test.write"]);
    expect(inputs.filter(({ input }) => input.type === "close")).toEqual([]);
  });

  test("a tool call still running when its run is replaced answers the run that asked for it", async () => {
    // The call ran, so its result is the truth, and it belongs to the run that issued it:
    // posted into the run that replaced it, it would answer a call that run never made.
    const dispatch = deferred<ToolDispatchResult>();
    const bus: ToolDispatcher<AgentToolContext> = {
      dispatchFromModel: () => dispatch.promise,
      manifest: () => [],
    };
    const errors: string[] = [];
    const { inputs, opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const engine = engineOver(transport, {
      bus,
      observer: { onError: (message) => errors.push(message) },
    });

    void settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    const running = deliver(opens[0], toolCall("c1", "1"));

    void settlement(engine.start("again", "org-1"));
    await eventually(() => expect(opens).toHaveLength(2));
    dispatch.resolve({ ok: true, summary: "wrote it" });
    await running;

    expect(inputs.filter(({ input }) => input.type === "tool-result")).toEqual([
      {
        input: expect.objectContaining({ tool_call_id: "c1", type: "tool-result" }),
        runId: "run_1",
      },
    ]);
    expect(errors).toEqual([]);
    engine.dispose();
  });

  test("a tool call whose run was replaced reports nothing when its answer fails", async () => {
    // Nobody reads the run the answer was for any more. Reported, the failure would put an error
    // line into the conversation of the run that replaced it, which made no such call.
    const dispatch = deferred<ToolDispatchResult>();
    const bus: ToolDispatcher<AgentToolContext> = {
      dispatchFromModel: () => dispatch.promise,
      manifest: () => [],
    };
    const errors: string[] = [];
    const { opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const refusing: AgentTransport = {
      ...transport,
      sendInput: async (runId, input) => {
        if (input.type === "tool-result" && runId === "run_1") {
          throw refusal(409);
        }

        await transport.sendInput(runId, input);
      },
    };
    const engine = engineOver(refusing, {
      bus,
      observer: { onError: (message) => errors.push(message) },
    });

    void settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    const running = deliver(opens[0], toolCall("c1", "1"));

    void settlement(engine.start("again", "org-1"));
    await eventually(() => expect(opens).toHaveLength(2));
    dispatch.resolve({ ok: true, summary: "wrote it" });
    await running;

    expect(errors).toEqual([]);
    engine.dispose();
  });

  test.each(["close", "dispose"] as const)(
    "a tool call still running at %s() reports nothing when its answer fails",
    async (stop) => {
      // The host stopped the run, so nobody reads it any more. Reported, a failure to answer it
      // (the tab went offline) would put an error line under a conversation the person ended.
      const dispatch = deferred<ToolDispatchResult>();
      const bus: ToolDispatcher<AgentToolContext> = {
        dispatchFromModel: () => dispatch.promise,
        manifest: () => [],
      };
      const errors: string[] = [];
      const { opens, transport } = controllableTransport();
      const refusing: AgentTransport = {
        ...transport,
        sendInput: async (runId, input) => {
          if (input.type === "tool-result") {
            throw new TypeError("Failed to fetch");
          }

          await transport.sendInput(runId, input);
        },
      };
      const engine = engineOver(refusing, {
        bus,
        observer: { onError: (message) => errors.push(message) },
      });

      const running = settlement(engine.start("go", "org-1"));
      await eventually(() => expect(opens).toHaveLength(1));
      const handled = deliver(opens[0], toolCall("c1", "1"));

      if (stop === "close") {
        await engine.close();
      } else {
        engine.dispose();
      }
      dispatch.resolve({ ok: true, summary: "wrote it" });
      await handled;
      await running;

      expect(errors).toEqual([]);
    },
  );

  test("a tool call whose answer fails while its run is still being read reports the fault", async () => {
    // The control for the cases around it: the run is open, so the failure is the reader's to
    // hear, with the empty message a host resolves to its own generic line.
    const errors: string[] = [];
    const { opens, transport } = controllableTransport();
    const refusing: AgentTransport = {
      ...transport,
      sendInput: async () => {
        throw new TypeError("Failed to fetch");
      },
    };
    const engine = engineOver(refusing, {
      observer: { onError: (message) => errors.push(message) },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));

    expect(errors).toEqual([""]);
    engine.dispose();
    await running;
  });

  describe("while the read waits to reconnect", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test("a start during the backoff opens nothing more for the run it replaces", async () => {
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          if (index === 0) {
            open.handlers.onError(refusal(503));
          }
        },
        startRun: numberedRuns(),
      });
      const engine = engineOver(transport);

      const first = settlement(engine.start("go", "org-1"));
      await vi.advanceTimersByTimeAsync(0);
      expect(opens).toHaveLength(1);

      const second = settlement(engine.start("again", "org-1"));
      await vi.advanceTimersByTimeAsync(60_000);

      // run_1's one open and run_2's: the wait run_1 was in ends with it, and reopens nothing.
      expect(opens).toHaveLength(2);
      expect(await first).toBe("resolved");

      await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await second).toBe("resolved");
    });
  });
});

describe("a start or a resume made from the observer", () => {
  test("a start made from onRunEnd reads the run it opens", async () => {
    // A host that opens the next run as the last one ends does it while the engine is still
    // handling that run's `done`. Ending the engine once the callback returns would stop the
    // new read before it opened: its run posted and reported, and read by nobody.
    const { opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const host: { engine?: AgentEngine; next?: Promise<unknown> } = {};
    const engine = engineOver(transport, {
      observer: {
        onRunEnd: () => {
          if (host.engine !== undefined && host.next === undefined) {
            host.next = settlement(host.engine.start("next", "org-1"));
          }
        },
      },
    });
    host.engine = engine;

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    expect(await first).toBe("resolved");

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBeUndefined();
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
    expect(await host.next).toBe("resolved");
  });

  test("a resume made once the state reads ended keeps its read", async () => {
    // A host reacting to `ended` in a promise chain resumes a run a microtask later, while the
    // finished read is still winding down. The finished read releases its own stream and no
    // other: releasing the engine's would tear down the read the resume just opened.
    const { opens, transport } = controllableTransport();
    const host: { engine?: AgentEngine; resumed?: Promise<unknown> } = {};
    const engine = engineOver(transport, {
      observer: {
        onStateChange: (state) => {
          if (state !== "ended" || host.resumed !== undefined) {
            return;
          }

          void Promise.resolve().then(() => {
            if (host.engine !== undefined) {
              host.resumed = settlement(host.engine.resume("run_x", "7"));
            }
          });
        },
      },
    });
    host.engine = engine;

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    expect(await first).toBe("resolved");

    expect(opens).toHaveLength(2);
    expect(opens[1]?.lastEventId).toBe("7");
    expect(opens[1]?.unsubscribed).toBe(false);
    expect(opens[1]?.signal?.aborted).toBe(false);
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "8" });
    expect(await host.resumed).toBe("resolved");
  });

  test("a resume made from onMessage reopens after the reply being handled", async () => {
    // The reply an observer is being handed has arrived. A resume of the held run made from
    // inside the callback reads on after it: a reopen before it has the gateway replay the
    // reply, and the host appends it a second time.
    const { opens, transport } = controllableTransport();
    const host: { engine?: AgentEngine; resumed?: Promise<unknown> } = {};
    const messages: Array<number | undefined> = [];
    const engine = engineOver(transport, {
      observer: {
        onMessage: (_content, index) => {
          messages.push(index);
          if (index === 1 && host.engine !== undefined && host.resumed === undefined) {
            host.resumed = settlement(host.engine.resume("run_1"));
          }
        },
      },
    });
    host.engine = engine;

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    await deliver(opens[0], reply(1, "8-0"));

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("8-0");
    await deliver(opens[1], reply(2, "9-0"));
    expect(messages).toEqual([0, 1, 2]);

    engine.dispose();
    await Promise.all([running, host.resumed]);
  });

  test("a resume made from onError reopens after the run's error being handled", async () => {
    // A host that re-attaches when the run reports an error does it from the callback. Read
    // from before the frame, every resume is handed the same error and resumes again.
    const { opens, transport } = controllableTransport();
    const host: { engine?: AgentEngine; resumed?: Promise<unknown> } = {};
    const errors: string[] = [];
    const engine = engineOver(transport, {
      observer: {
        onError: (message) => {
          errors.push(message);
          if (host.engine !== undefined && host.resumed === undefined) {
            host.resumed = settlement(host.engine.resume("run_1"));
          }
        },
      },
    });
    host.engine = engine;

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    await deliver(opens[0], {
      event: { code: "provider-failed", message: "the model is busy", type: "error" },
      id: "8-0",
    });

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("8-0");
    expect(errors).toEqual(["the model is busy"]);

    engine.dispose();
    await Promise.all([running, host.resumed]);
  });

  describe("from the awaiting_input report of a resume", () => {
    /**
     * An engine whose first run was read and closed, so a resume on it reports the rest it is
     * readied in, and whose observer runs `react` once from inside that report.
     */
    const closedThenReacting = async (
      react: (engine: AgentEngine) => void,
      startRun?: ControllableTransportOptions["startRun"],
    ) => {
      const { inputs, opens, transport } = controllableTransport(
        startRun === undefined ? {} : { startRun },
      );
      const host: { armed: boolean; engine?: AgentEngine } = { armed: false };
      const states: string[] = [];
      const engine = engineOver(transport, {
        observer: {
          onStateChange: (state) => {
            states.push(state);
            if (host.armed && state === "awaiting_input" && host.engine !== undefined) {
              host.armed = false;
              react(host.engine);
            }
          },
        },
      });
      host.engine = engine;
      const first = settlement(engine.start("go", "org-1"));
      await eventually(() => expect(opens).toHaveLength(1));
      await engine.close();
      await first;
      host.armed = true;

      return { engine, inputs, opens, states };
    };

    /** The opens whose stream the engine still reads. */
    const liveOpens = (opens: StreamOpen[]): StreamOpen[] =>
      opens.filter((open) => !open.unsubscribed && open.signal?.aborted !== true);

    test("a dispose ends the resume: no stream is opened, and a later close posts nothing for the run", async () => {
      const { engine, inputs, opens, states } = await closedThenReacting((held) => held.dispose());

      expect(await settlement(engine.resume("run_9"))).toBe("resolved");
      await engine.close();

      expect(opens).toHaveLength(1);
      expect(closesOf(inputs)).toEqual(["run_1"]);
      expect(states).toEqual(["running", "ended", "awaiting_input", "ended"]);
      expect(engine.streamPosition()).toBeNull();
    });

    test("a start is the one run the engine reads from there", async () => {
      const { engine, opens } = await closedThenReacting(
        (held) => void held.start("next", "org-1"),
        numberedRuns(),
      );

      const resumed = settlement(engine.resume("run_9"));
      await eventually(() => expect(opens.length).toBeGreaterThanOrEqual(2));
      // One more turn of the loop, past the answer of the start's post.
      await new Promise((resolve) => setTimeout(resolve, 0));

      // The start's run alone: the resume opens no stream over it, and has stopped already.
      expect(opens).toHaveLength(2);
      expect(liveOpens(opens)).toHaveLength(1);
      expect(await resumed).toBe("resolved");
      engine.dispose();
    });

    test("a resume of another run is the one run the engine reads from there", async () => {
      const { engine, inputs, opens } = await closedThenReacting(
        (held) => void held.resume("run_5", "3"),
      );

      const resumed = settlement(engine.resume("run_9"));
      await eventually(() => expect(opens.length).toBeGreaterThanOrEqual(2));

      expect(liveOpens(opens).map((open) => open.lastEventId)).toEqual(["3"]);
      expect(await resumed).toBe("resolved");
      // The run the outer resume named was never adopted, so the engine owes it no close.
      await engine.close();
      expect(closesOf(inputs)).toEqual(["run_1", "run_5"]);
    });

    test("a close finds no run held, posts nothing, and the resume reads its run", async () => {
      const { engine, inputs, opens } = await closedThenReacting((held) => void held.close());

      const resumed = settlement(engine.resume("run_9"));
      await eventually(() => expect(opens).toHaveLength(2));

      expect(closesOf(inputs)).toEqual(["run_1"]);
      expect(liveOpens(opens)).toHaveLength(1);
      engine.dispose();
      await resumed;
    });
  });
});

describe("a stream that fails", () => {
  test.each([
    ["a dropped connection", (): Error => new TypeError("network error")],
    ["a request that got no response", connectionLost],
  ])("%s reopens from the last id instead of ending the run", async (_label, drop) => {
    const { opens, transport } = controllableTransport();
    const outcome = settlement(engineOver(transport).start("go", "org-1"));

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });
    opens[0]?.handlers.onError(drop());

    // A turn moved before the drop, so the reopen is immediate, and it resumes after the
    // last frame the engine consumed rather than replaying the run from its start.
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("2");

    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "3" });
    expect(await outcome).toBe("resolved");
  });

  test("a credential the client refuses before the open ends the run and is not reopened", async () => {
    const refused = Object.assign(new Error("getAgentRunEvents requires a session token"), {
      name: "MountayaConfigurationError",
    });
    const { opens, transport } = controllableTransport({
      onOpen: (open) => open.handlers.onError(refused),
    });

    expect(await settlement(engineOver(transport).start("go", "org-1"))).toBe(refused);
    expect(opens).toHaveLength(1);
  });

  describe("on the reconnect schedule", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test("a reopen waits a draw below the ceiling, never the ceiling for every run", async () => {
      // Runs a restarted gateway dropped together would otherwise reopen in step and meet each
      // other again on every try. The draw at the middle of its range waits a quarter of a second
      // before the first reopen, below the half-second ceiling.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          if (index === 0) {
            open.handlers.onError(new TypeError("network error"));
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(249);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens).toHaveLength(2);

      await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test("a close as reconnect reopens at once from the cursor, and the count of fruitless opens starts again", async () => {
      // The API ends a run's stream when the session token it was opened with expires, and the
      // reopen carries the token the client holds now: no failure, no wait, and the drop after it
      // waits the first ceiling's draw again rather than the next one.
      vi.spyOn(Math, "random").mockReturnValue(1);
      const opened: number[] = [];
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          opened.push(Date.now());
          if (index === 0 || index === 1) {
            open.handlers.onError(new TypeError("network error"));
          }
          if (index === 2) {
            void (async () => {
              await open.handlers.onFrame({
                event: { content: "reply 0", message_index: 0, type: "message" },
                id: "7",
              });
              open.handlers.onClose("reconnect");
            })();
          }
          if (index === 3) {
            open.handlers.onError(new TypeError("network error"));
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(10_000);
      expect(opens).toHaveLength(5);

      const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
      expect(waits).toEqual([500, 1000, 0, 500]);
      expect(opens.map((open) => open.lastEventId)).toEqual([
        undefined,
        undefined,
        undefined,
        "7",
        "7",
      ]);

      await deliver(opens[4], { event: { reason: "completed", type: "done" }, id: "8" });
      expect(await outcome).toBe("resolved");
    });

    test("a 401 on the reopen after a reconnect ends the run with it", async () => {
      // The credential is gone: opening again would repeat the answer.
      const answer = refusal(401);
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          if (index === 0) {
            open.handlers.onClose("reconnect");
          } else {
            open.handlers.onError(answer);
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      expect(opens).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await outcome).toBe(answer);
      expect(opens).toHaveLength(2);
    });

    test.each([429, 503, 504])(
      "an open answered %i reopens after the first backoff",
      async (status) => {
        // A momentary refusal: the gateway is shedding load or a proxy timed out, and the run
        // behind it is intact.
        const { opens, transport } = controllableTransport({
          onOpen: (open, index) => {
            if (index === 0) {
              open.handlers.onError(refusal(status));
            }
          },
        });
        const outcome = settlement(engineOver(transport).start("go", "org-1"));

        await vi.advanceTimersByTimeAsync(0);
        expect(opens).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(500);
        expect(opens).toHaveLength(2);

        await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
        expect(await outcome).toBe("resolved");
      },
    );

    test("an open answered 429 naming a wait reopens once it is over, plus a draw below a second", async () => {
      // The bound on the streams a member holds open answers the same until one of them ends:
      // the first backoff's 500 ms would be refused again, and counted. The draw above the named
      // wait (pinned at half) keeps every run that window refused from reopening together.
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          if (index === 0) {
            open.handlers.onError(Object.assign(refusal(429), { retryAfter: 20 }));
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(20_499);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens).toHaveLength(2);

      await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test("a 429's named wait replaces the backoff, even where the backoff would draw longer", async () => {
      // SPEC §2: Retry-After replaces the schedule. Three failed opens raise the ceiling to four
      // seconds, whose draw at half is two; the 429 then names one, and one and a half is waited.
      const opened: number[] = [];
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          opened.push(Date.now());
          if (index < 3) {
            open.handlers.onError(new TypeError("network error"));
          } else if (index === 3) {
            open.handlers.onError(Object.assign(refusal(429), { retryAfter: 1 }));
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(10_000);
      expect(opens).toHaveLength(5);

      const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
      expect(waits).toEqual([250, 500, 1_000, 1_500]);

      await deliver(opens[4], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test("a 429 naming a wait of no seconds replaces the backoff too, leaving the draw above it alone", async () => {
      // SPEC §2: the wait is the seconds named plus a draw below a second, so `Retry-After: 0` is
      // a draw alone, pinned at half, and never the backoff's: three failed opens raised its
      // ceiling to four seconds, whose draw at half would be two.
      const opened: number[] = [];
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          opened.push(Date.now());
          if (index < 3) {
            open.handlers.onError(new TypeError("network error"));
          } else if (index === 3) {
            open.handlers.onError(Object.assign(refusal(429), { retryAfter: 0 }));
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(10_000);
      expect(opens).toHaveLength(5);

      const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
      expect(waits).toEqual([250, 500, 1_000, 500]);

      await deliver(opens[4], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test("a 429 naming a wait past the longest timer delay waits that delay, rather than none", async () => {
      // A runtime fires a longer timer at once, so an absurd Retry-After from a proxy would
      // otherwise reopen at once, into the same refusal, as fast as the loop can turn.
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          if (index === 0) {
            open.handlers.onError(Object.assign(refusal(429), { retryAfter: 2 ** 31 }));
          }
        },
      });
      const engine = engineOver(transport);
      const outcome = settlement(engine.start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(60_000);
      expect(opens).toHaveLength(1);

      engine.dispose();
      await outcome;
    });

    test("an open answered 503 naming a wait reopens once it is over, plus a draw below a second", async () => {
      // The API answers a run's stream it cannot open for a moment, as while the store behind it
      // fails over, with a 503 naming one second. The first backoff's 250 ms would meet the same
      // answer, so the wait it names replaces the draw, as a 429's does.
      const { opens, transport } = controllableTransport({
        onOpen: (open, index) => {
          if (index === 0) {
            open.handlers.onError(unavailable(1));
          }
        },
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1_499);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens).toHaveLength(2);

      await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test.each([
      [502, "the run already ended because the provider rate-limited it"],
      [500, "the platform failed, and a repeat is not safe to assume harmless"],
      [404, "the run does not exist for this member"],
      [401, "the credential was refused"],
    ])("an open answered %i ends the run and is not reopened (%s)", async (status) => {
      const answer = refusal(status);
      const { opens, transport } = controllableTransport({
        onOpen: (open) => open.handlers.onError(answer),
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(60_000);

      expect(await outcome).toBe(answer);
      expect(opens).toHaveLength(1);
    });

    test.each([
      ["an Error", (): Error => new Error("the confirmation modal is gone")],
      [
        "a TypeError",
        (): Error => new TypeError("Cannot read properties of undefined (reading 'open')"),
      ],
    ])(
      "a fault in the engine's own handling of a frame (%s) ends the run and is not reopened",
      async (_label, fault) => {
        // Reopening after the last id would skip the frame that failed, and reopening before it
        // would run it again; either way the fault is the host's, not the connection's. A
        // TypeError is the ordinary fault of a host seam that reads a property of undefined, and
        // it is also the name a dropped connection carries: only where it was raised tells the
        // two apart.
        const failure = fault();
        const { opens, transport } = controllableTransport();
        const outcome = settlement(
          engineOver(transport, {
            confirmServerTool: () => Promise.reject(failure),
          }).start("go", "org-1"),
        );

        await vi.advanceTimersByTimeAsync(0);
        expect(opens).toHaveLength(1);
        await deliver(opens[0], confirmRequired("k1", "1"));
        await vi.advanceTimersByTimeAsync(60_000);

        expect(opens).toHaveLength(1);
        expect(await outcome).toBe(failure);
      },
    );

    test("a stream that closes cleanly with no frame is opened again on the reconnect schedule", async () => {
      // A proxy that cycles an idle conversation's stream hangs up with nothing to say. The run
      // behind it is intact, so the engine reopens from the position it holds.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const { opens, transport } = controllableTransport();
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      await deliver(opens[0], { event: { type: "awaiting-input" }, id: "4" });
      await deliver(opens[0], { event: { text: "x", type: "message-delta" }, id: "5" });
      opens[0]?.handlers.onClose("ended");
      await vi.advanceTimersByTimeAsync(0);
      expect(opens).toHaveLength(2);

      opens[1]?.handlers.onClose("ended");
      await vi.advanceTimersByTimeAsync(249);
      expect(opens).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens).toHaveLength(3);
      expect(opens[2]?.lastEventId).toBe("5");

      await deliver(opens[2], { event: { reason: "completed", type: "done" }, id: "6" });
      expect(await outcome).toBe("resolved");
    });

    test("a stream that says one thing and one frame the transport skips made progress, and is opened again at once", async () => {
      // A frame naming an event this build does not know hands the run nothing and moves no
      // position, and it is still a frame the stream delivered: two frames are a stream that stayed
      // up, never the gateway that says one thing and hangs up on every try.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const { opens, transport } = controllableTransport();
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      await deliver(opens[0], { event: { text: "x", type: "message-delta" } });
      opens[0]?.handlers.onSkippedFrame?.();
      opens[0]?.handlers.onClose("ended");
      await vi.advanceTimersByTimeAsync(0);

      expect(opens).toHaveLength(2);

      await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test("a stream that says one thing and nothing more waits on the schedule", async () => {
      // The control: the one frame alone is no progress.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const { opens, transport } = controllableTransport();
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      await deliver(opens[0], { event: { text: "x", type: "message-delta" } });
      opens[0]?.handlers.onClose("ended");
      await vi.advanceTimersByTimeAsync(249);
      expect(opens).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(opens).toHaveLength(2);

      await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
      expect(await outcome).toBe("resolved");
    });

    test("an opening read and six reopens that all close empty end the read with no rejection, the run still owed a close", async () => {
      const { inputs, opens, transport } = controllableTransport({
        onOpen: (open) => open.handlers.onClose("ended"),
      });
      const states: string[] = [];
      const engine = engineOver(transport, {
        observer: { onStateChange: (state) => states.push(state) },
      });
      const outcome = settlement(engine.start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(60_000);

      expect(opens).toHaveLength(7);
      expect(await outcome).toBe("resolved");
      expect(states.at(-1)).toBe("ended");

      await engine.close();
      expect(closesOf(inputs)).toEqual(["run_1"]);
    });

    test("a connection that never comes back gives up at the ceiling and reports the drop", async () => {
      const drops: Error[] = [];
      const { opens, transport } = controllableTransport({
        onOpen: (open) => {
          const drop = new TypeError("network error");
          drops.push(drop);
          open.handlers.onError(drop);
        },
      });
      const states: string[] = [];
      const outcome = settlement(
        engineOver(transport, {
          observer: { onStateChange: (state) => states.push(state) },
        }).start("go", "org-1"),
      );

      await vi.advanceTimersByTimeAsync(60_000);

      // The opening read plus six reopens, the same ceiling a gateway that keeps hanging up
      // meets, and then the last drop reaches the caller.
      expect(opens).toHaveLength(7);
      expect(await outcome).toBe(drops.at(-1));
      expect(states.at(-1)).toBe("ended");
    });

    test.each([429, 504])(
      "an open answered %i on every reopen gives up at the ceiling and rejects with that answer",
      async (status) => {
        const answers: Error[] = [];
        const { opens, transport } = controllableTransport({
          onOpen: (open) => {
            const answer = refusal(status);
            answers.push(answer);
            open.handlers.onError(answer);
          },
        });
        // The state the observer holds at the moment the promise rejects, so a host that
        // reacts to the rejection finds the run already ended.
        let stateAtRejection: string | undefined;
        let state: string | undefined;
        const outcome = engineOver(transport, {
          observer: {
            onStateChange: (next) => {
              state = next;
            },
          },
        })
          .start("go", "org-1")
          .then(
            () => "resolved",
            (error: unknown) => {
              stateAtRejection = state;

              return error;
            },
          );

        await vi.advanceTimersByTimeAsync(60_000);

        expect(opens).toHaveLength(7);
        expect(await outcome).toBe(answers.at(-1));
        expect(stateAtRejection).toBe("ended");
      },
    );

    describe("across opens answered 503", () => {
      /**
       * readOf starts a run over `transport` and answers how its read settles, with the state the
       * observer holds (`now`) and the one it held as the read rejected (`atRejection`), so a
       * host that reacts to the rejection is shown to find the run already ended.
       */
      const readOf = (transport: AgentTransport) => {
        const states: { atRejection?: string | undefined; now?: string | undefined } = {};
        const engine = engineOver(transport, {
          observer: {
            onStateChange: (next) => {
              states.now = next;
            },
          },
        });
        const outcome = engine.start("go", "org-1").then(
          () => "resolved",
          (error: unknown) => {
            states.atRejection = states.now;

            return error;
          },
        );

        return { engine, outcome, states };
      };

      test("the opens are not counted against the reconnect ceiling", async () => {
        // A 503 says the run's events cannot be reached for a moment, while the run goes on being
        // published: a read that stopped at the ceiling would show nothing of it until the page
        // is loaded again. Seven such opens, where the ceiling ends a read at the seventh
        // fruitless one, and the read is there for the open that follows them. One that names no
        // wait is still drawn on the schedule, whose ceiling doubles to eight seconds.
        const opened: number[] = [];
        const { opens, transport } = controllableTransport({
          onOpen: (open, index) => {
            opened.push(Date.now());
            if (index < CEILING_OPENS) {
              open.handlers.onError(unavailable());
            }
          },
        });
        const { outcome } = readOf(transport);

        await vi.advanceTimersByTimeAsync(60_000);
        expect(opens).toHaveLength(CEILING_OPENS + 1);

        const waits = opened.slice(1).map((at, index) => at - (opened[index] ?? at));
        expect(waits).toEqual([250, 500, 1_000, 2_000, 4_000, 4_000, 4_000]);

        await deliver(opens[CEILING_OPENS], {
          event: { reason: "completed", type: "done" },
          id: "1",
        });
        expect(await outcome).toBe("resolved");
      });

      test("two minutes of them end the read, which rejects with the last, the run still owed a close", async () => {
        // The bound is a time, sized for a failover of the store behind the stream. Every answer
        // names one second, so with the draw at half a reopen leaves every second and a half, and
        // the one that leaves two minutes after the first answer is the last.
        const answers: Error[] = [];
        const { inputs, opens, transport } = controllableTransport({
          onOpen: (open) => {
            const answer = unavailable(1);
            answers.push(answer);
            open.handlers.onError(answer);
          },
        });
        const { engine, outcome, states } = readOf(transport);

        await vi.advanceTimersByTimeAsync(119_999);
        expect(states.now).toBe("running");
        expect(opens).toHaveLength(80);

        await vi.advanceTimersByTimeAsync(1);
        expect(await outcome).toBe(answers.at(-1));
        expect(opens).toHaveLength(81);
        expect(states.atRejection).toBe("ended");

        // Nothing more is opened, and the run the engine stopped reading is the host's to close.
        await vi.advanceTimersByTimeAsync(60_000);
        expect(opens).toHaveLength(81);

        await engine.close();
        expect(closesOf(inputs)).toEqual(["run_1"]);
      });

      test("a turn that moves starts the two minutes again", async () => {
        // Ninety seconds of 503s, then an open that carries a turn and drops, then 503s again:
        // the read is held to two minutes from the first 503 after the turn, not from the first
        // of all, which the second run of them outlasts.
        const answers: Error[] = [];
        const { transport } = controllableTransport({
          onOpen: (open, index) => {
            if (index !== 60) {
              const answer = unavailable(1);
              answers.push(answer);
              open.handlers.onError(answer);

              return;
            }

            void (async () => {
              await open.handlers.onFrame({
                event: { text: "working", type: "message-delta" },
                id: "1",
              });
              await open.handlers.onFrame({ event: { type: "awaiting-input" }, id: "2" });
              open.handlers.onError(new TypeError("network error"));
            })();
          },
        });
        const { outcome, states } = readOf(transport);

        // The turn arrives ninety seconds in, and the open after it is answered 503 at once.
        await vi.advanceTimersByTimeAsync(90_000 + 119_999);
        expect(states.now).not.toBe("ended");

        await vi.advanceTimersByTimeAsync(1);
        expect(await outcome).toBe(answers.at(-1));
        expect(states.atRejection).toBe("ended");
      });

      test("a drop between them does not start the two minutes again", async () => {
        // One outage: a connection that drops a minute into a run of 503s is no turn that moved,
        // so the time is still measured from the first 503. The reopen behind the drop leaves
        // four seconds later, the 503s resume a second and a half apart, and the first of them
        // past the two minutes, answered 121 seconds in, ends the read.
        const answers: Error[] = [];
        const { transport } = controllableTransport({
          onOpen: (open, index) => {
            if (index === 40) {
              open.handlers.onError(new TypeError("network error"));

              return;
            }

            const answer = unavailable(1);
            answers.push(answer);
            open.handlers.onError(answer);
          },
        });
        const { outcome, states } = readOf(transport);

        await vi.advanceTimersByTimeAsync(120_999);
        expect(states.now).toBe("running");

        await vi.advanceTimersByTimeAsync(1);
        expect(states.now).toBe("ended");
        expect(await outcome).toBe(answers.at(-1));
      });

      test("between other failures, they neither count against the ceiling nor clear its count", async () => {
        // A dropped connection and a 503 in turn. The ceiling counts the drops alone, so the read
        // ends on the seventh of them, with six 503s in between, and reports that drop.
        const drops: Error[] = [];
        const { opens, transport } = controllableTransport({
          onOpen: (open, index) => {
            if (index % 2 === 1) {
              open.handlers.onError(unavailable(1));

              return;
            }

            const drop = new TypeError("network error");
            drops.push(drop);
            open.handlers.onError(drop);
          },
        });
        const { outcome, states } = readOf(transport);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(opens).toHaveLength(13);
        expect(drops).toHaveLength(CEILING_OPENS);
        expect(await outcome).toBe(drops.at(-1));
        expect(states.atRejection).toBe("ended");
      });

      test("an open answered 500 after them ends the run at once", async () => {
        // The control: a run of 503s shelters no other answer. A 500 is not assumed safe to
        // repeat, behind three 503s as on a first open.
        const answer = refusal(500);
        const { opens, transport } = controllableTransport({
          onOpen: (open, index) => open.handlers.onError(index < 3 ? unavailable(1) : answer),
        });
        const { outcome, states } = readOf(transport);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(opens).toHaveLength(4);
        expect(await outcome).toBe(answer);
        expect(states.atRejection).toBe("ended");
      });
    });
  });
});

describe("how a run ends", () => {
  /**
   * lifecycleObserver records the observer calls that tell how a run is going and how it
   * ended, in the order the engine made them.
   */
  const lifecycleObserver = (calls: string[]) => ({
    onError: (message: string, code?: string) => calls.push(`error ${code ?? ""}: ${message}`),
    onRunEnd: (reason: string) => calls.push(`end ${reason}`),
    onStateChange: (state: string) => calls.push(`state ${state}`),
  });

  test("an error is surfaced, the run reads on, and done ends it with its reason", async () => {
    // The gateway publishes an `error` only as the run ends, and the terminal `done`
    // follows it carrying the reason. Ending at the error would drop that reason.
    const { opens, transport } = controllableTransport();
    const calls: string[] = [];
    const running = engineOver(transport, { observer: lifecycleObserver(calls) }).start(
      "go",
      "org-1",
    );

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], {
      event: { code: "rate-limited", message: "slow down", type: "error" },
      id: "1",
    });

    expect(calls).toEqual(["state running", "error rate-limited: slow down"]);
    expect(opens[0]?.unsubscribed).toBe(false);

    await deliver(opens[0], { event: { reason: "rate-limited", type: "done" }, id: "2" });
    await running;

    expect(calls).toEqual([
      "state running",
      "error rate-limited: slow down",
      "end rate-limited",
      "state ended",
    ]);
  });

  test("an exhausted budget is surfaced with its code, and done ends the run", async () => {
    const { opens, transport } = controllableTransport();
    const calls: string[] = [];
    const running = engineOver(transport, { observer: lifecycleObserver(calls) }).start(
      "go",
      "org-1",
    );

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "cost", type: "budget-exhausted" }, id: "1" });
    expect(calls).toEqual(["state running", "error budget-exhausted: cost"]);

    await deliver(opens[0], { event: { reason: "budget-exhausted", type: "done" }, id: "2" });
    await running;

    expect(calls).toEqual([
      "state running",
      "error budget-exhausted: cost",
      "end budget-exhausted",
      "state ended",
    ]);
  });

  test("a stream that drops between the error and its done reopens and reads the done", async () => {
    const { opens, transport } = controllableTransport();
    const calls: string[] = [];
    const running = engineOver(transport, { observer: lifecycleObserver(calls) }).start(
      "go",
      "org-1",
    );

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "partial", type: "message-delta" }, id: "1" });
    await deliver(opens[0], {
      event: { code: "run-failed", message: "it broke", type: "error" },
      id: "2",
    });
    opens[0]?.handlers.onClose("ended");

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("2");
    await deliver(opens[1], { event: { reason: "failed", type: "done" }, id: "3" });
    await running;

    expect(calls.filter((call) => call.startsWith("end"))).toEqual(["end failed"]);
  });

  test("close() and dispose() end a run without reporting a reason", async () => {
    // Only `done` knows how a run ended. A run the host closed or tore down has no such
    // frame read for it, so the host hears the state and nothing it could mistake for one.
    for (const stop of ["close", "dispose"] as const) {
      const { opens, transport } = controllableTransport();
      const calls: string[] = [];
      const engine = engineOver(transport, { observer: lifecycleObserver(calls) });
      const running = engine.start("go", "org-1");

      await eventually(() => expect(opens).toHaveLength(1));
      await deliver(opens[0], { event: { type: "awaiting-input" }, id: "1" });
      if (stop === "close") {
        await engine.close();
      } else {
        engine.dispose();
      }
      await running;

      // The start's `running`, the turn's settle, then the end: no `end <reason>` among them.
      expect(calls).toEqual(["state running", "state awaiting_input", "state ended"]);
    }
  });

  test("a resume that reads a run's done again reports it again", async () => {
    // onRunEnd fires once per read of a run, not once per run: a run the engine already read
    // to its end, resumed with no cursor, replays its whole history, `done` included.
    const { opens, transport } = controllableTransport();
    const calls: string[] = [];
    const engine = engineOver(transport, { observer: lifecycleObserver(calls) });

    const running = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await running;

    const resumed = engine.resume("run_1");
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "1" });
    await resumed;

    expect(calls.filter((call) => call.startsWith("end"))).toEqual([
      "end completed",
      "end completed",
    ]);
  });

  test("a stream that ends without a done ends the run without reporting a reason", async () => {
    vi.useFakeTimers();
    try {
      const { transport } = controllableTransport({ onOpen: closesEmptyUntil(CEILING_OPENS) });
      const calls: string[] = [];
      const running = engineOver(transport, { observer: lifecycleObserver(calls) }).resume(
        "run_quiet",
      );

      await vi.advanceTimersByTimeAsync(60_000);
      await running;

      expect(calls).toEqual(["state ended"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("starting a run", () => {
  test("every start carries an idempotency key, and each start its own", async () => {
    const { keys, opens, starts, transport } = controllableTransport();
    const engine = engineOver(transport);

    for (const message of ["first", "second"]) {
      const running = engine.start(message, "org-1");
      await eventually(() => expect(opens).toHaveLength(starts.length));
      await deliver(opens.at(-1), { event: { reason: "completed", type: "done" }, id: "1" });
      await running;
    }

    const [first, second] = keys;
    expect(first).toEqual(expect.any(String));
    expect(first).not.toBe("");
    expect(second).toEqual(expect.any(String));
    expect(second).not.toBe(first);
  });

  test("the key rides the start's options, and the body carries none", async () => {
    // The key is the `Idempotency-Key` header the transport sends, and a body member the API
    // does not declare is a 400: the start's body holds the run's parameters alone.
    const { keys, opens, starts, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = settlement(engine.start("hi", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(keys).toEqual([expect.any(String)]);
    expect(Object.keys(starts[0] ?? {}).sort()).toEqual([
      "client_tools",
      "context",
      "message",
      "organization_id",
      "profile",
    ]);
    engine.dispose();
    expect(await running).toBe("resolved");
  });

  test("a start on a page outside a secure context still carries a key", async () => {
    // `crypto.randomUUID` exists in a secure context only: a page served over plain HTTP from a
    // LAN address has `crypto.getRandomValues` and no generator, and a start there is posted
    // under a key all the same.
    const runtime = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: runtime.getRandomValues.bind(runtime),
    });
    const { keys, opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = settlement(engine.start("hi", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    engine.dispose();
    expect(await running).toBe("resolved");
  });

  test("a start on a runtime with no cryptographic source is posted with no key", async () => {
    // A key drawn from a weaker source could be another start's, so none is drawn: the
    // transport sends none either, and the run still opens.
    vi.stubGlobal("crypto", undefined);
    const { keys, opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = settlement(engine.start("hi", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(keys).toEqual([undefined]);
    engine.dispose();
    expect(await running).toBe("resolved");
  });

  describe("when the answer is lost", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test.each([
      ["a request that got no response", connectionLost],
      ["a 502", () => refusal(502)],
      ["a 503", () => refusal(503)],
      ["a 504", () => refusal(504)],
      ["a 500", () => refusal(500)],
      ["a 403", () => refusal(403)],
      ["a 409", () => refusal(409)],
      ["a 429", () => refusal(429)],
    ])("a start answered with %s is posted once and rejects with it", async (_label, lost) => {
      // The transport is what repeats a start whose answer was lost, under the same key, which
      // the API answers with the run that key already started. A second post of the engine's
      // own on top of it would only repeat what the transport gave up on.
      const answer = lost();
      const { inputs, opens, starts, transport } = controllableTransport({
        startRun: () => Promise.reject(answer),
      });
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(60_000);

      expect(await outcome).toBe(answer);
      expect(starts).toHaveLength(1);
      expect(inputs).toEqual([]);
      expect(opens).toHaveLength(0);
    });

    test("close() while the post is in flight closes the run its answer names", async () => {
      // The host never learns that run's id, so the engine is the one party that can finish it.
      const held = deferred<void>();
      const { inputs, opens, starts, transport } = controllableTransport({
        startRun: async () => {
          await held.promise;

          return { runId: "run_1" };
        },
      });
      const runIds: string[] = [];
      const engine = engineOver(transport, { observer: { onRunId: (id) => runIds.push(id) } });
      const outcome = settlement(engine.start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      await engine.close();
      held.resolve();
      await vi.advanceTimersByTimeAsync(0);

      expect(starts).toHaveLength(1);
      expect(inputs).toEqual([{ input: { type: "close" }, runId: "run_1" }]);
      expect(opens).toHaveLength(0);
      expect(runIds).toEqual([]);
      expect(await outcome).toBe("resolved");
    });

    test.each(["close", "dispose"] as const)(
      "%s() while a post is in flight that then fails posts nothing more",
      async (stop) => {
        const held = deferred<void>();
        const { inputs, starts, transport } = controllableTransport({
          startRun: async () => {
            await held.promise;

            throw refusal(503);
          },
        });
        const engine = engineOver(transport);
        const outcome = settlement(engine.start("go", "org-1"));

        await vi.advanceTimersByTimeAsync(0);
        if (stop === "close") {
          await engine.close();
        } else {
          engine.dispose();
        }
        held.resolve();
        await vi.advanceTimersByTimeAsync(60_000);

        expect(starts).toHaveLength(1);
        expect(inputs).toEqual([]);
        expect(await outcome).toBe("resolved");
      },
    );
  });
});

describe("a call the stream sends again", () => {
  test("a tool call id seen twice in one session is dispatched once", async () => {
    // A stream read again from its start replays every call it holds, and a replayed write
    // run a second time is a duplicate edit, or a delete of what is already gone.
    const { bus, dispatched } = recordingBus();
    const { inputs, opens, transport } = controllableTransport();
    const calls: string[] = [];
    const running = engineOver(transport, {
      bus,
      observer: { onToolCall: (_name, _input, id) => calls.push(id) },
    }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], toolCall("c1", "2"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await running;

    expect(dispatched).toEqual(["test.write"]);
    expect(calls).toEqual(["c1"]);
    expect(inputs.filter(({ input }) => input.type === "tool-result")).toHaveLength(1);
  });

  test("a confirmation already answered is not asked again", async () => {
    const asked: string[] = [];
    const { inputs, opens, transport } = controllableTransport();
    const running = engineOver(transport, {
      confirmServerTool: async ({ name }) => {
        asked.push(name);

        return true;
      },
    }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], confirmRequired("k1", "1"));
    await deliver(opens[0], confirmRequired("k1", "2"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await running;

    expect(asked).toEqual(["test.delete"]);
    expect(inputs.filter(({ input }) => input.type === "confirm")).toHaveLength(1);
  });

  test("the memory spans every open of the run", async () => {
    // A reopen that sends no cursor (none of the frames carried one) is answered with the
    // whole history, the calls already run included.
    const { bus, dispatched } = recordingBus();
    const { opens, transport } = controllableTransport();
    const running = engineOver(transport, { bus }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "on it", type: "message-delta" } });
    await deliver(opens[0], { event: toolCall("c1", "").event });
    opens[0]?.handlers.onClose("ended");

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBeUndefined();
    await deliver(opens[1], { event: { text: "on it", type: "message-delta" } });
    await deliver(opens[1], { event: toolCall("c1", "").event });
    await deliver(opens[1], { event: toolCall("c2", "").event });
    await deliver(opens[1], { event: { reason: "completed", type: "done" } });
    await running;

    expect(dispatched).toEqual(["test.write", "test.write"]);
  });

  test("a resume of the run the engine already read runs none of its calls again", async () => {
    const { bus, dispatched } = recordingBus();
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport, { bus });

    const running = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "2" });
    await running;

    const resumed = engine.resume("run_1");
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], toolCall("c1", "1"));
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "2" });
    await resumed;

    expect(dispatched).toEqual(["test.write"]);
  });

  test("a new run starts with no memory of the last run's calls", async () => {
    // Call ids are the run's own, so the memory is too: a later run that reuses one (a
    // scripted run numbers its calls from one each time) is a different call.
    let next = 0;
    const { bus, dispatched } = recordingBus();
    const { opens, transport } = controllableTransport({
      startRun: async () => {
        next += 1;

        return { runId: `run_${next}` };
      },
    });
    const engine = engineOver(transport, { bus });

    for (const position of [0, 1]) {
      const running = engine.start("go", "org-1");
      await eventually(() => expect(opens).toHaveLength(position + 1));
      await deliver(opens[position], toolCall("c1", "1"));
      await deliver(opens[position], { event: { reason: "completed", type: "done" }, id: "2" });
      await running;
    }

    expect(dispatched).toEqual(["test.write", "test.write"]);
  });
});

/**
 * ReplayOutcome is what one scripted run made the engine do: the ids of the calls that reached
 * the bus and of the confirmations that reached the host's gate, each in the order they did.
 */
interface ReplayOutcome {
  dispatched: string[];
  prompted: string[];
}

/** scriptedCall builds a client tool call event for `id`, whose tool is named for it. */
const scriptedCall = (id: string, mark?: "settled"): AgentEvent => ({
  input: {},
  name: id,
  target: "client",
  tool_call_id: id,
  type: "tool-call",
  ...(mark === "settled" ? { settled: true } : {}),
});

/** scriptedConfirm builds a server tool confirmation event for `id`, whose tool is named for it. */
const scriptedConfirm = (id: string, mark?: "settled"): AgentEvent => ({
  name: id,
  tool_call_id: id,
  type: "confirm-required",
  ...(mark === "settled" ? { settled: true } : {}),
});

/** scriptedResult builds the outcome event of the call `id`. */
const scriptedResult = (id: string, ok: boolean): AgentEvent => ({
  ok,
  tool_call_id: id,
  type: "tool-result",
});

/** scriptedAbandon builds the event of a call `id` nobody answered in time. */
const scriptedAbandon = (id: string): AgentEvent => ({
  reason: "timeout",
  tool_call_id: id,
  type: "tool-abandoned",
});

/**
 * replayOutcome reads `events` as one run's stream, through the scripted transport, and
 * reports what reached the bus and the gate. Neither seam is handed a call id, so each
 * scripted tool is named for its id and the name is what is recorded.
 */
const replayOutcome = async (events: AgentEvent[]): Promise<ReplayOutcome> => {
  const outcome: ReplayOutcome = { dispatched: [], prompted: [] };
  const transport = createAgentScriptedTransport(() => [
    ...events,
    { reason: "completed", type: "done" },
  ]);
  const engine = new AgentEngine({
    bus: {
      dispatchFromModel: async (_context, name) => {
        outcome.dispatched.push(name);

        return { ok: true, summary: `ran ${name}` };
      },
      manifest: () => [],
    },
    confirmServerTool: async ({ name }) => {
      outcome.prompted.push(name);

      return true;
    },
    ctx: { capabilities: new Set<string>() },
    observer: {},
    transport,
  });

  await engine.start("go", "org-1");

  return outcome;
};

describe("a replayed call the stream marks settled", () => {
  // Frames in, the ids that reached the bus and the gate out: the form a second
  // implementation can run case for case.
  test.each<{ events: AgentEvent[]; expected: ReplayOutcome; name: string }>([
    {
      events: [scriptedCall("c1", "settled"), scriptedResult("c1", true)],
      expected: { dispatched: [], prompted: [] },
      name: "a settled call followed by its result dispatches nothing",
    },
    {
      events: [scriptedCall("c1", "settled"), scriptedAbandon("c1")],
      expected: { dispatched: [], prompted: [] },
      name: "a settled call nobody answered in time dispatches nothing",
    },
    {
      events: [scriptedCall("c2")],
      expected: { dispatched: ["c2"], prompted: [] },
      name: "a call the stream does not mark is dispatched",
    },
    {
      events: [scriptedCall("c3"), scriptedCall("c3")],
      expected: { dispatched: ["c3"], prompted: [] },
      name: "a call sent twice is dispatched once",
    },
    {
      events: [scriptedCall("c4", "settled"), scriptedCall("c4")],
      expected: { dispatched: [], prompted: [] },
      name: "a settled call sent again without the marker dispatches nothing",
    },
    {
      events: [
        scriptedConfirm("k1", "settled"),
        scriptedAbandon("k1"),
        scriptedResult("k1", false),
      ],
      expected: { dispatched: [], prompted: [] },
      name: "a settled confirmation prompts nothing",
    },
    {
      events: [scriptedConfirm("k2")],
      expected: { dispatched: [], prompted: ["k2"] },
      name: "a confirmation the stream does not mark is prompted",
    },
    {
      events: [scriptedConfirm("k3", "settled"), scriptedConfirm("k3")],
      expected: { dispatched: [], prompted: [] },
      name: "a settled confirmation sent again without the marker prompts nothing",
    },
    {
      events: [
        scriptedCall("c1", "settled"),
        scriptedResult("c1", true),
        scriptedConfirm("k1", "settled"),
        scriptedResult("k1", true),
        scriptedCall("c2"),
        scriptedConfirm("k2"),
      ],
      expected: { dispatched: ["c2"], prompted: ["k2"] },
      name: "a whole replay runs and asks only what is still waiting",
    },
  ])("$name", async ({ events, expected }) => {
    expect(await replayOutcome(events)).toEqual(expected);
  });
});

describe("what a settled frame reaches", () => {
  test("an engine with no memory of the run reports no call and posts no answer", async () => {
    // A page reload builds a new engine and resumes with the run id alone, so the stream
    // replays the run from its oldest event and the engine's own memory of it is empty.
    const { bus, dispatched } = recordingBus();
    const { inputs, opens, transport } = controllableTransport();
    const calls: string[] = [];
    const activity: string[] = [];
    const resumed = engineOver(transport, {
      bus,
      observer: {
        onToolActivity: (summary) => activity.push(summary),
        onToolCall: (_name, _input, id) => calls.push(id),
      },
    }).resume("run_1");

    await eventually(() => expect(opens).toHaveLength(1));
    expect(opens[0]?.lastEventId).toBeUndefined();
    await deliver(opens[0], settledToolCall("c1", "1"));
    await deliver(opens[0], settledConfirmRequired("k1", "2"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await resumed;

    expect(dispatched).toEqual([]);
    expect(calls).toEqual([]);
    expect(activity).toEqual([]);
    expect(inputs).toEqual([]);
  });

  test("the outcome replayed behind a settled call still settles the host's row for it", async () => {
    const { opens, transport } = controllableTransport();
    const outcomes: Array<{ id: string; status: string }> = [];
    const resumed = engineOver(transport, {
      observer: { onToolResult: (id, outcome) => outcomes.push({ id, status: outcome.status }) },
    }).resume("run_1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], settledToolCall("c1", "1"));
    await deliver(opens[0], {
      event: { ok: true, summary: "ran test.write", tool_call_id: "c1", type: "tool-result" },
      id: "2",
    });
    await deliver(opens[0], settledToolCall("c2", "3"));
    await deliver(opens[0], {
      event: { reason: "timeout", tool_call_id: "c2", type: "tool-abandoned" },
      id: "4",
    });
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "5" });
    await resumed;

    expect(outcomes).toEqual([
      { id: "c1", status: "ok" },
      { id: "c2", status: "abandoned" },
    ]);
  });

  test("a replayed frame the stream does not mark is answered to the run as a live one", async () => {
    // The call was in flight when the page reloaded: nothing answered it, and the run waits
    // on it until its window closes.
    const { inputs, opens, transport } = controllableTransport();
    const calls: string[] = [];
    const resumed = engineOver(transport, {
      confirmServerTool: async () => false,
      observer: { onToolCall: (_name, _input, id) => calls.push(id) },
    }).resume("run_1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], settledToolCall("c1", "1"));
    await deliver(opens[0], toolCall("c2", "2"));
    await deliver(opens[0], settledConfirmRequired("k1", "3"));
    await deliver(opens[0], confirmRequired("k2", "4"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "5" });
    await resumed;

    expect(calls).toEqual(["c2"]);
    expect(inputs).toEqual([
      {
        input: expect.objectContaining({ ok: true, tool_call_id: "c2", type: "tool-result" }),
        runId: "run_1",
      },
      { input: { approved: false, tool_call_id: "k2", type: "confirm" }, runId: "run_1" },
    ]);
  });

  test("a settled frame leaves the lifecycle where the replay around it puts it", async () => {
    // A settled call is history, not a turn in progress: it does not report the run as
    // running to a host that has just reloaded into a run awaiting its next message.
    const states: string[] = [];
    const { opens, transport } = controllableTransport();
    const resumed = engineOver(transport, {
      observer: { onStateChange: (state) => states.push(state) },
    }).resume("run_1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], settledToolCall("c1", "1"));
    await deliver(opens[0], settledConfirmRequired("k1", "2"));
    expect(states).not.toContain("running");

    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await resumed;

    expect(states).toEqual(["ended"]);
  });
});

/** answeringBus is a tool layer that offers no tool and answers every call with `result`. */
const answeringBus = (result: ToolDispatchResult): ToolDispatcher<AgentToolContext> => ({
  dispatchFromModel: async () => result,
  manifest: () => [],
});

/** ReportedOutcome is one report of how a call settled, as the observer received it. */
interface ReportedOutcome {
  id: string;
  outcome: ToolActivityOutcome;
}

/** echoOf builds the gateway's echo of the answer the engine posted for the call `id`. */
const echoOf = (id: string, ok: boolean, position: string): AgentStreamFrame => ({
  event: ok
    ? { ok: true, tool_call_id: id, type: "tool-result" }
    : { error: "the user declined", ok: false, tool_call_id: id, type: "tool-result" },
  id: position,
});

describe("how a call the engine ran is reported", () => {
  // The engine reports a client call from the bus result, and the gateway then echoes the
  // answer the engine posted as a `tool-result` of its own. The two disagree: the echo of a
  // success carries no summary, and the echo of a declined confirmation is an error.

  test("a call that succeeds is reported once, with the bus's summary", async () => {
    const { opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const activity: string[] = [];
    const running = engineOver(transport, {
      observer: {
        onToolActivity: (summary) => activity.push(summary),
        onToolResult: (id, outcome) => reported.push({ id, outcome }),
      },
    }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], echoOf("c1", true, "2"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await running;

    expect(reported).toEqual([{ id: "c1", outcome: { status: "ok", summary: "ran test.write" } }]);
    expect(activity).toEqual(["test.write", "ran test.write"]);
  });

  test("a declined call is reported once, as abandoned, and never as the echo's error", async () => {
    const { opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const running = engineOver(transport, {
      bus: answeringBus({ code: "confirmation-denied", error: "the user declined", ok: false }),
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], echoOf("c1", false, "2"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await running;

    expect(reported).toEqual([{ id: "c1", outcome: { status: "abandoned" } }]);
  });

  test("an abandonment that crosses the engine's answer is dropped too", async () => {
    // The run gave up waiting while the tool was still running, and the engine's answer and
    // the run's `tool-abandoned` passed each other.
    const { opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const running = engineOver(transport, {
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], {
      event: { reason: "timeout", tool_call_id: "c1", type: "tool-abandoned" },
      id: "2",
    });
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    await running;

    expect(reported).toEqual([{ id: "c1", outcome: { status: "ok", summary: "ran test.write" } }]);
  });

  test("the echo replayed to the engine that ran the call is dropped on every later read", async () => {
    const { opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    });

    const running = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: toolCall("c1", "").event });
    opens[0]?.handlers.onClose("ended");

    // The reopen names no position, so the run's history comes back: the call, then its echo.
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], { event: toolCall("c1", "").event });
    await deliver(opens[1], { event: echoOf("c1", true, "").event });
    await deliver(opens[1], { event: { reason: "completed", type: "done" } });
    await running;

    expect(reported).toHaveLength(1);
  });

  test("a call whose handling threw before its report is settled by what the stream says next", async () => {
    // A tool layer that throws leaves the engine with no outcome to report and no answer to
    // post: the host holds a running row from onToolCall, and the run's `tool-abandoned` is all
    // that settles it.
    const { opens, transport } = controllableTransport();
    const fault = new Error("the tool layer threw");
    const called: string[] = [];
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      bus: {
        dispatchFromModel: async () => {
          throw fault;
        },
        manifest: () => [],
      },
      observer: {
        onToolCall: (_name, _input, id) => called.push(id),
        onToolResult: (id, outcome) => reported.push({ id, outcome }),
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    expect(await running).toBe(fault);
    expect(called).toEqual(["c1"]);
    expect(reported).toEqual([]);

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], {
      event: { reason: "timeout", tool_call_id: "c1", type: "tool-abandoned" },
      id: "2",
    });

    expect(reported).toEqual([
      { id: "c1", outcome: { abandonedReason: "timeout", status: "abandoned" } },
    ]);
    engine.dispose();
    await resumed;
  });

  test("a failed result the stream states for a call whose handling threw is reported", async () => {
    // The same call, answered by the stream with a result where it gave up with an abandonment.
    const { opens, transport } = controllableTransport();
    const fault = new Error("the tool layer threw");
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      bus: {
        dispatchFromModel: async () => {
          throw fault;
        },
        manifest: () => [],
      },
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    expect(await running).toBe(fault);

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], {
      event: { error: "nothing answered", ok: false, tool_call_id: "c1", type: "tool-result" },
      id: "2",
    });

    expect(reported).toEqual([
      { id: "c1", outcome: { error: "nothing answered", status: "error" } },
    ]);
    engine.dispose();
    await resumed;
  });

  test("what the stream says of a call while its tool still runs is held, and the bus result is the one report", async () => {
    // A resume of the run being read opens a second read beside the handling of the call. The
    // run may have given up on the call by then, and its word reaches that read before the
    // tool settles: reported at once, the row reads as abandoned although the tool ran.
    const { opens, transport } = controllableTransport();
    const answer = deferred<ToolDispatchResult>();
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      bus: { dispatchFromModel: () => answer.promise, manifest: () => [] },
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    const handled = deliver(opens[0], toolCall("c1", "1"));

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], {
      event: { reason: "timeout", tool_call_id: "c1", type: "tool-abandoned" },
      id: "2",
    });
    await deliver(opens[1], {
      event: { error: "nothing answered", ok: false, tool_call_id: "c1", type: "tool-result" },
      id: "3",
    });
    expect(reported).toEqual([]);

    answer.resolve({ ok: true, summary: "ran test.write" });
    await handled;

    expect(reported).toEqual([{ id: "c1", outcome: { status: "ok", summary: "ran test.write" } }]);
    // Whatever the stream says of the call from here on is dropped, as after any report.
    await deliver(opens[1], echoOf("c1", true, "4"));
    expect(reported).toHaveLength(1);
    engine.dispose();
    await Promise.all([running, resumed]);
  });

  test("the stream's word is released when the handling of the call it was held for throws", async () => {
    // The engine has no report of its own for such a call, so the first thing the stream said
    // of it is what settles the host's row, as it would have had it arrived after the throw.
    const { opens, transport } = controllableTransport();
    const fault = new Error("the tool layer threw");
    const answer = deferred<ToolDispatchResult>();
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      bus: { dispatchFromModel: () => answer.promise, manifest: () => [] },
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    const handled = deliver(opens[0], toolCall("c1", "1"));

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], {
      event: { reason: "timeout", tool_call_id: "c1", type: "tool-abandoned" },
      id: "2",
    });
    await deliver(opens[1], {
      event: { error: "nothing answered", ok: false, tool_call_id: "c1", type: "tool-result" },
      id: "3",
    });
    expect(reported).toEqual([]);

    answer.reject(fault);
    await handled;

    expect(reported).toEqual([
      { id: "c1", outcome: { abandonedReason: "timeout", status: "abandoned" } },
    ]);
    engine.dispose();
    await Promise.all([running, resumed]);
  });

  test("a tool whose data JSON cannot serialize is still answered, and the run reads on", async () => {
    // The payload is built outside the guarded post, so a payload that threw on a bigint would
    // be a fault of the engine's own: the read would end for good and the start would reject.
    const { inputs, opens, transport } = controllableTransport();
    const states: string[] = [];
    const engine = engineOver(transport, {
      bus: answeringBus({ data: { count: 10n }, ok: true, summary: "Counted the cells." }),
      observer: { onStateChange: (state) => states.push(state) },
    });
    let settled = false;
    const running = settlement(engine.start("go", "org-1")).then((outcome) => {
      settled = true;

      return outcome;
    });

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });
    await afterPendingWork();

    expect(inputs).toEqual([
      {
        input: {
          ok: true,
          result: { summary: "Counted the cells.", truncated: true },
          tool_call_id: "c1",
          type: "tool-result",
        },
        runId: "run_1",
      },
    ]);
    expect(states).toEqual(["running", "awaiting_input"]);
    expect(settled).toBe(false);
    engine.dispose();
    expect(await running).toBe("resolved");
  });

  test("a server tool's outcome is reported from the stream, a confirmed one included", async () => {
    // The engine answers a confirmation and runs nothing: the tool's outcome is the gateway's
    // to state, and the stream's `tool-result` is its one report.
    const { opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const running = engineOver(transport, {
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    }).start("go", "org-1");

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], confirmRequired("k1", "1"));
    await deliver(opens[0], {
      event: { ok: true, summary: "Deleted the zone", tool_call_id: "k1", type: "tool-result" },
      id: "2",
    });
    await deliver(opens[0], {
      event: { ok: false, error: "no such route", tool_call_id: "s1", type: "tool-result" },
      id: "3",
    });
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "4" });
    await running;

    expect(reported).toEqual([
      { id: "k1", outcome: { status: "ok", summary: "Deleted the zone" } },
      { id: "s1", outcome: { error: "no such route", status: "error" } },
    ]);
  });

  test("the next run remembers none of the last run's calls", async () => {
    // Call ids are the run's own: the id a client call carried in one run is a server tool's
    // in the next, and its outcome is reported.
    const { opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    });

    const first = engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "2" });
    await first;

    const second = engine.start("again", "org-1");
    await eventually(() => expect(opens).toHaveLength(2));
    await deliver(opens[1], {
      event: { ok: true, summary: "Computed a route", tool_call_id: "c1", type: "tool-result" },
      id: "1",
    });
    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "2" });
    await second;

    expect(reported).toEqual([
      { id: "c1", outcome: { status: "ok", summary: "ran test.write" } },
      { id: "c1", outcome: { status: "ok", summary: "Computed a route" } },
    ]);
  });

  test("a call that settles after its run was replaced is not remembered as the next run's", async () => {
    // The tool is still running when the next run begins, so its report lands while the engine
    // reads that run. The id belongs to the run that asked: the same id is a server tool's in
    // the next run, and its outcome is reported.
    const dispatch = deferred<ToolDispatchResult>();
    const { opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const reported: ReportedOutcome[] = [];
    const engine = engineOver(transport, {
      bus: { dispatchFromModel: () => dispatch.promise, manifest: () => [] },
      observer: { onToolResult: (id, outcome) => reported.push({ id, outcome }) },
    });

    void settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    const handled = deliver(opens[0], toolCall("c1", "1"));

    const second = settlement(engine.start("again", "org-1"));
    await eventually(() => expect(opens).toHaveLength(2));
    dispatch.resolve({ ok: true, summary: "wrote it" });
    await handled;
    await deliver(opens[1], {
      event: { ok: true, summary: "Computed a route", tool_call_id: "c1", type: "tool-result" },
      id: "1",
    });

    expect(reported).toEqual([
      { id: "c1", outcome: { status: "ok", summary: "wrote it" } },
      { id: "c1", outcome: { status: "ok", summary: "Computed a route" } },
    ]);
    engine.dispose();
    await second;
  });

  test("a call whose report the observer threw from is reported once, and the read goes on", async () => {
    // The engine made its report, and the observer's fault is the host's own. What the stream
    // says about the call afterwards would be a second report of a call the observer was handed.
    const surfaced = surfacedFaults();
    try {
      const { inputs, opens, transport } = controllableTransport();
      const fault = new Error("the observer threw");
      const reported: ReportedOutcome[] = [];
      const engine = engineOver(transport, {
        observer: {
          onToolResult: (id, outcome) => {
            reported.push({ id, outcome });
            if (reported.length === 1) {
              throw fault;
            }
          },
        },
      });

      const running = settlement(engine.start("go", "org-1"));
      await eventually(() => expect(opens).toHaveLength(1));
      await deliver(opens[0], toolCall("c1", "1"));
      await deliver(opens[0], {
        event: { reason: "timeout", tool_call_id: "c1", type: "tool-abandoned" },
        id: "2",
      });

      expect(reported).toEqual([
        { id: "c1", outcome: { status: "ok", summary: "ran test.write" } },
      ]);
      // The answer still went back to the run.
      expect(inputs.map(({ input }) => input.type)).toContain("tool-result");
      expect(surfaced).toHaveLength(1);
      expect(() => surfaced[0]?.()).toThrow(fault);

      await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
      expect(await running).toBe("resolved");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("what a start tells the gateway", () => {
  test("the routed tools with their flags, the sorted server tools, the profile and the context", async () => {
    const { opens, starts, transport } = controllableTransport();
    const bus: ToolDispatcher<AgentToolContext> = {
      dispatchFromModel: async () => ({ ok: true, summary: "" }),
      manifest: (_capabilities, selection) =>
        [
          {
            capability: "test:use",
            description: "Deletes the zone.",
            inputSchema: { type: "object" },
            name: "zone.delete",
            requiresConfirmation: true,
          },
          {
            capability: "test:use",
            description: "Reads the map.",
            inputSchema: { type: "object" },
            name: "map.read",
            readOnly: true,
            requiresConfirmation: false,
          },
          {
            capability: "test:use",
            description: "Draws a route.",
            inputSchema: { type: "object" },
            name: "route.draw",
            requiresConfirmation: false,
          },
        ].filter((entry) => selection === undefined || selection.has(entry.name)),
    };
    const engine = engineOver(transport, {
      bus,
      profile: "video-director",
      routesServerTools: true,
      toolSurface: () => new Set(["zone.delete", "terrain.sample", "map.read"]),
    });

    const running = settlement(engine.start("go", "org-1", { zoom: 12 }));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(starts[0]).toMatchObject({
      client_tools: [
        // `confirms` and `read_only` ride only when true: a false on every other tool is bytes
        // for no signal.
        {
          confirms: true,
          description: "Deletes the zone.",
          name: "zone.delete",
          parameters: { type: "object" },
        },
        {
          description: "Reads the map.",
          name: "map.read",
          parameters: { type: "object" },
          read_only: true,
        },
      ],
      context: { zoom: 12 },
      message: "go",
      organization_id: "org-1",
      profile: "video-director",
      // The selection verbatim and sorted, so two identical selections are one wire body.
      server_tools: ["map.read", "terrain.sample", "zone.delete"],
    });
    expect(starts[0]?.client_tools?.[1]).not.toHaveProperty("confirms");
    expect(starts[0]?.client_tools?.[0]).not.toHaveProperty("read_only");
    engine.dispose();
    await running;
  });

  test("no server allowlist from a session that routes no server tool, the default", async () => {
    // A run under a publishable key calls no server tool, and the API refuses a start that names
    // any: the body leaves the member out rather than sending the routed set or an empty one.
    const { opens, starts, transport } = controllableTransport();
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => new Set(["map.pan", "terrain.sample"]),
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(starts[0]?.client_tools?.map((tool) => tool.name)).toEqual(["map.pan"]);
    expect(starts[0]).not.toHaveProperty("server_tools");
    engine.dispose();
    await running;
  });

  test("every permitted tool, and no server allowlist, when no surface routes the run", async () => {
    const { opens, starts, transport } = controllableTransport();
    const engine = engineOver(transport, { bus: offering(["map.pan", "route.draw"]) });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));

    expect(starts[0]?.client_tools?.map((tool) => tool.name)).toEqual(["map.pan", "route.draw"]);
    expect(starts[0]?.server_tools).toBeUndefined();
    engine.dispose();
    await running;
  });
});

describe("routing an open run", () => {
  test("a selection that has not moved sends nothing, and one that has is sent once", async () => {
    const { inputs, opens, transport } = controllableTransport();
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      routesServerTools: true,
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    // The start seeded the run with this selection.
    await engine.routeTools();
    expect(inputs).toEqual([]);

    surface = new Set(["route.draw"]);
    await engine.routeTools();
    await engine.routeTools();

    expect(inputs).toEqual([
      {
        input: {
          client_tools: [
            { description: "the route.draw tool", name: "route.draw", parameters: {} },
          ],
          server_tools: ["route.draw"],
          type: "manifest-update",
        },
        runId: "run_1",
      },
    ]);
    engine.dispose();
    await running;
  });

  test("a selection that moves only its server tools is still sent", async () => {
    // The client members are the same and the surface is not, so the model's server list moves.
    const { inputs, opens, transport } = controllableTransport();
    let surface = new Set(["map.pan", "terrain.sample"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan"]),
      routesServerTools: true,
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    surface = new Set(["map.pan", "route.compute"]);
    await engine.routeTools();

    expect(inputs.map(({ input }) => input)).toEqual([
      expect.objectContaining({
        server_tools: ["map.pan", "route.compute"],
        type: "manifest-update",
      }),
    ]);
    engine.dispose();
    await running;
  });

  test("a session that routes no server tool sends updates without them, and only for client moves", async () => {
    // The default, and a publishable key's: an update naming a server tool is refused, so none
    // is named, and a selection that moves only its server tools changes nothing the run is sent.
    const { inputs, opens, transport } = controllableTransport();
    let surface = new Set(["map.pan", "terrain.sample"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    surface = new Set(["map.pan", "route.compute"]);
    await engine.routeTools();
    expect(inputs).toEqual([]);

    surface = new Set(["route.draw"]);
    await engine.routeTools();

    expect(inputs).toEqual([
      {
        input: {
          client_tools: [
            { description: "the route.draw tool", name: "route.draw", parameters: {} },
          ],
          type: "manifest-update",
        },
        runId: "run_1",
      },
    ]);
    engine.dispose();
    await running;
  });

  test("a selection whose post failed is sent again by the next call", async () => {
    // The caller treats routing as advisory and swallows the rejection, so a selection recorded
    // before its post lands would read as delivered for good.
    const recorded = controllableTransport();
    let failing = true;
    const flaky: AgentTransport = {
      ...recorded.transport,
      sendInput: async (runId, input) => {
        if (input.type === "manifest-update" && failing) {
          failing = false;

          throw new TypeError("Failed to fetch");
        }

        await recorded.transport.sendInput(runId, input);
      },
    };
    let surface = new Set(["map.pan"]);
    const engine = engineOver(flaky, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => surface,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(recorded.opens).toHaveLength(1));
    surface = new Set(["route.draw"]);

    expect(await settlement(engine.routeTools())).toBeInstanceOf(TypeError);
    await engine.routeTools();

    expect(manifestUpdatesOf(recorded.inputs)).toEqual([{ names: ["route.draw"], runId: "run_1" }]);
    engine.dispose();
    await running;
  });

  test("an engine with no run, or whose run has ended, sends nothing and refuses nothing", async () => {
    const { inputs, opens, transport } = controllableTransport();
    let surface = new Set(["map.pan"]);
    const engine = engineOver(transport, {
      bus: offering(["map.pan", "route.draw"]),
      toolSurface: () => surface,
    });

    await engine.routeTools();

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    await running;
    surface = new Set(["route.draw"]);
    await engine.routeTools();

    expect(inputs).toEqual([]);
  });
});

describe("what the engine does with each frame", () => {
  test("streamed text and a settled message reach the observer, the message with the run's index", async () => {
    const { opens, transport } = controllableTransport();
    const seen: unknown[] = [];
    const engine = engineOver(transport, {
      observer: {
        onMessage: (content, index) => seen.push({ content, index }),
        onMessageDelta: (text) => seen.push({ text }),
        onStateChange: (state) => seen.push(state),
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "Hel", type: "message-delta" }, id: "1" });
    await deliver(opens[0], { event: { text: "lo", type: "message-delta" }, id: "2" });
    await deliver(opens[0], {
      event: { content: "Hello", message_index: 4, type: "message" },
      id: "3",
    });
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "4" });

    expect(seen).toEqual([
      "running",
      { text: "Hel" },
      { text: "lo" },
      { content: "Hello", index: 4 },
      "awaiting_input",
    ]);
    engine.dispose();
    await running;
  });

  test("unmet checks reach the observer and leave the run reading", async () => {
    const { opens, transport } = controllableTransport();
    const unmet: Array<readonly string[]> = [];
    const states: string[] = [];
    const engine = engineOver(transport, {
      observer: {
        onChecksUnmet: (criteria) => unmet.push(criteria),
        onStateChange: (state) => states.push(state),
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], {
      event: { type: "checks-unmet", unmet: ["The route stays under 10 km."] },
      id: "1",
    });

    expect(unmet).toEqual([["The route stays under 10 km."]]);
    // The start's own report, and nothing from the frame.
    expect(states).toEqual(["running"]);
    engine.dispose();
    await running;
  });

  test("a client tool call is announced, run through the bus, and answered with what it moved", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const context = { capabilities: new Set<string>(), revision: 1 };
    const order: unknown[] = [];
    const engine = engineOver(transport, {
      bus: {
        dispatchFromModel: async (handed, name, input) => {
          order.push({ dispatched: name, input, sameContext: handed === context });
          context.revision = 2;

          return { data: { cells: [1, 2] }, ok: true, summary: "Sampled two cells." };
        },
        manifest: () => [],
      },
      ctx: context,
      observer: {
        onToolActivity: (summary) => order.push({ activity: summary }),
        onToolCall: (name, input, id) => order.push({ call: name, id, input }),
        onToolResult: (id, outcome) => order.push({ id, outcome }),
      },
      // The delta reads the host's own state either side of the dispatch.
      stateDelta: {
        capture: () => context.revision,
        diff: (before, after) => (before === after ? undefined : { revision: [before, after] }),
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], {
      event: {
        input: { zoom: 14 },
        name: "terrain.sample",
        target: "client",
        tool_call_id: "c1",
        type: "tool-call",
      },
      id: "1",
    });

    expect(order).toEqual([
      { activity: "terrain.sample" },
      { call: "terrain.sample", id: "c1", input: { zoom: 14 } },
      { dispatched: "terrain.sample", input: { zoom: 14 }, sameContext: true },
      { activity: "Sampled two cells." },
      { id: "c1", outcome: { status: "ok", summary: "Sampled two cells." } },
    ]);
    expect(inputs).toEqual([
      {
        input: {
          ok: true,
          result: {
            data: { cells: [1, 2] },
            state: { revision: [1, 2] },
            summary: "Sampled two cells.",
          },
          tool_call_id: "c1",
          type: "tool-result",
        },
        runId: "run_1",
      },
    ]);
    engine.dispose();
    await running;
  });

  test("a call that moves nothing, and a host with no delta, answer with no state", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport, {
      stateDelta: { capture: () => 1, diff: () => undefined },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));

    expect(inputs[0]?.input).toEqual({
      ok: true,
      result: { summary: "ran test.write" },
      tool_call_id: "c1",
      type: "tool-result",
    });
    engine.dispose();
    await running;
  });

  test.each([
    ["a code the wire carries", "not-found", "not-found"],
    ["a code only the tool layer knows", "no-map-mounted", "internal"],
    ["a declined confirmation", "confirmation-denied", "confirmation-denied"],
  ])("a failed call is answered with its error and %s", async (_label, code, wireCode) => {
    const { inputs, opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const activity: string[] = [];
    const engine = engineOver(transport, {
      bus: answeringBus({ code, error: "it did not work", ok: false }),
      observer: {
        onToolActivity: (summary) => activity.push(summary),
        onToolResult: (id, outcome) => reported.push({ id, outcome }),
      },
      recoveryFor: (tool, failed) =>
        failed === "not-found" ? `Look ${tool} up again by name.` : undefined,
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));

    const recovery = code === "not-found" ? "Look test.write up again by name." : undefined;
    expect(inputs[0]?.input).toEqual({
      code: wireCode,
      error: "it did not work",
      ok: false,
      ...(recovery === undefined ? {} : { recovery }),
      tool_call_id: "c1",
      type: "tool-result",
    });
    // A decline is the user's choice and settles dimmed. Every other failure settles as an
    // error, with the recovery line beside it when the host has one.
    expect(reported).toEqual([
      {
        id: "c1",
        outcome:
          code === "confirmation-denied"
            ? { status: "abandoned" }
            : { error: "it did not work", recovery, status: "error" },
      },
    ]);
    // A failure leaves the tool's name on the activity line.
    expect(activity).toEqual(["test.write"]);
    engine.dispose();
    await running;
  });

  test("a failure the tool layer did not classify is answered with no code", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport, {
      bus: answeringBus({ error: "it did not work", ok: false }),
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], toolCall("c1", "1"));

    expect(inputs[0]?.input).toEqual({
      code: undefined,
      error: "it did not work",
      ok: false,
      tool_call_id: "c1",
      type: "tool-result",
    });
    engine.dispose();
    await running;
  });

  test.each([true, false])(
    "a server tool's confirmation is put to the host by name, and its decision (%s) posted back",
    async (approved) => {
      const { inputs, opens, transport } = controllableTransport();
      const asked: unknown[] = [];
      const states: string[] = [];
      const engine = engineOver(transport, {
        confirmServerTool: async (confirmation) => {
          asked.push(confirmation);

          return approved;
        },
        observer: { onStateChange: (state) => states.push(state) },
      });

      const running = settlement(engine.start("go", "org-1"));
      await eventually(() => expect(opens).toHaveLength(1));
      await deliver(opens[0], confirmRequired("k1", "1"));

      expect(asked).toEqual([{ name: "test.delete" }]);
      expect(inputs).toEqual([
        { input: { approved, tool_call_id: "k1", type: "confirm" }, runId: "run_1" },
      ]);
      expect(states).toEqual(["running"]);
      engine.dispose();
      await running;
    },
  );

  test("a stream outcome is reported with its summary, its error and why it was given up on", async () => {
    const { opens, transport } = controllableTransport();
    const reported: ReportedOutcome[] = [];
    const activity: string[] = [];
    const engine = engineOver(transport, {
      observer: {
        onToolActivity: (summary) => activity.push(summary),
        onToolResult: (id, outcome) => reported.push({ id, outcome }),
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], {
      event: { ok: true, summary: "Computed a route", tool_call_id: "s1", type: "tool-result" },
      id: "1",
    });
    await deliver(opens[0], {
      event: { ok: true, tool_call_id: "s2", type: "tool-result" },
      id: "2",
    });
    await deliver(opens[0], {
      event: { reason: "closed", tool_call_id: "s3", type: "tool-abandoned" },
      id: "3",
    });
    await deliver(opens[0], { event: { tool_call_id: "s4", type: "tool-abandoned" }, id: "4" });

    expect(reported).toEqual([
      { id: "s1", outcome: { status: "ok", summary: "Computed a route" } },
      { id: "s2", outcome: { status: "ok", summary: undefined } },
      { id: "s3", outcome: { abandonedReason: "closed", status: "abandoned" } },
      { id: "s4", outcome: { abandonedReason: undefined, status: "abandoned" } },
    ]);
    // Only a summary is live activity.
    expect(activity).toEqual(["Computed a route"]);
    engine.dispose();
    await running;
  });
});

/**
 * scriptedFetch answers a run start with the 202 the contract declares, naming `run_1`, and
 * hands every open of the run's event stream to `openEvents` with the headers it carried and the
 * signal it was made under, in call order. What it is not scripted for, it answers 404.
 */
const scriptedFetch = (
  openEvents: (
    headers: Headers,
    index: number,
    signal: AbortSignal | undefined,
  ) => Promise<Response>,
): typeof fetch => {
  let opens = 0;

  return async (input, init) => {
    const url = String(input);
    if (init?.method === "POST" && url.endsWith("/v1/agent/runs")) {
      return new Response(
        JSON.stringify({
          data: {
            created_at: "2026-05-12T09:14:07Z",
            id: "run_1",
            organization_id: "org-1",
            profile: "studio",
          },
        }),
        { headers: { "Content-Type": "application/json" }, status: 202 },
      );
    }

    if (url.endsWith("/v1/agent/runs/run_1/events")) {
      opens += 1;

      return openEvents(new Headers(init?.headers), opens - 1, init?.signal ?? undefined);
    }

    return new Response(null, { status: 404 });
  };
};

/** eventStream answers `text` as one read of a `text/event-stream` body, then closes it. */
const eventStream = (text: string): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" }, status: 200 },
  );

/**
 * silentAfter answers `text` as one read of a `text/event-stream` body and then sends nothing,
 * neither a record nor a heartbeat, with the connection left open: a connection a proxy or a
 * sleeping network left half-open.
 */
const silentAfter = (text: string): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
      },
    }),
    { headers: { "Content-Type": "text/event-stream" }, status: 200 },
  );

/**
 * unanswered is an open whose headers never arrive: it settles only when its request is aborted,
 * with the real fetch's AbortError.
 */
const unanswered = (signal: AbortSignal | undefined): Promise<Response> =>
  new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });

/** liveTransport is the client's own agent transport, over `doFetch`. */
const liveTransport = (doFetch: typeof fetch): AgentTransport =>
  createAgentTransport(
    new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: doFetch,
    }),
  );

/** reply builds the settled assistant message numbered `index`, at the position `id`. */
const reply = (index: number, id: string): AgentStreamFrame => ({
  event: { content: `reply ${index}`, message_index: index, type: "message" },
  id,
});

describe("a resume of the run the engine holds", () => {
  // A host that kept its transcript re-attaches to the run it was reading. A reopen that names
  // no position is answered with the run's whole history, and a host that appends what it is
  // handed then shows every earlier reply twice.

  test("given no position, reopens from the last one the engine read and replays nothing", async () => {
    const { opens, transport } = controllableTransport();
    const messages: Array<number | undefined> = [];
    const engine = engineOver(transport, {
      observer: { onMessage: (_content, index) => messages.push(index) },
    });

    const refused = refusal(401);
    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    await deliver(opens[0], reply(1, "8-0"));
    await deliver(opens[0], reply(2, "9-0"));
    // The engine gives up on the read, and the run stays the one it holds.
    opens[0]?.handlers.onError(refused);
    expect(await running).toBe(refused);

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));

    expect(opens[1]?.lastEventId).toBe("9-0");
    await deliver(opens[1], reply(3, "10-0"));
    expect(messages).toEqual([0, 1, 2, 3]);
    engine.dispose();
    await resumed;
  });

  test("after a frame whose handling failed, reopens before that frame", async () => {
    // A frame a host seam threw on was read and not handled, so the position it named is given
    // back: a reopen past it would skip it for good.
    const { opens, transport } = controllableTransport();
    const fault = new Error("the confirmation modal is gone");
    const messages: Array<number | undefined> = [];
    const engine = engineOver(transport, {
      confirmServerTool: () => Promise.reject(fault),
      observer: { onMessage: (_content, index) => messages.push(index) },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    await deliver(opens[0], confirmRequired("k1", "8-0"));
    expect(await running).toBe(fault);

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));

    expect(opens[1]?.lastEventId).toBe("7-0");
    await deliver(opens[1], reply(1, "9-0"));
    expect(messages).toEqual([0, 1]);
    engine.dispose();
    await resumed;
  });

  test("a frame still being handled when its read is replaced moves no position", async () => {
    // A client tool runs while a resume replaces the read that carried its call. The frame is
    // handled in the end, by a read that is no longer the engine's: the position stays where
    // the newer read put it.
    const { opens, transport } = controllableTransport();
    let release: (() => void) | undefined;
    const engine = engineOver(transport, {
      bus: {
        dispatchFromModel: () =>
          new Promise((resolve) => {
            release = () => resolve({ ok: true, summary: "ran test.write" });
          }),
        manifest: () => [],
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    const handled = deliver(opens[0], toolCall("c1", "8-0"));
    await eventually(() => expect(release).toBeDefined());

    const resumed = settlement(engine.resume("run_1", "5-0"));
    await eventually(() => expect(opens).toHaveLength(2));
    release?.();
    await handled;

    const again = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(3));
    expect(opens[2]?.lastEventId).toBe("5-0");

    engine.dispose();
    await Promise.all([running, resumed, again]);
  });

  test("a frame whose handling throws once its read is replaced takes no position back", async () => {
    // A resume replaces the read that carried a call while its tool runs, and reads on after
    // the call. The tool then throws in a read that is no longer the engine's: the position is
    // the newer read's, and going back before the call would have the next resume read again
    // what the newer read was already handed.
    const { opens, transport } = controllableTransport();
    let fail: (() => void) | undefined;
    const engine = engineOver(transport, {
      bus: {
        dispatchFromModel: () =>
          new Promise((_resolve, reject) => {
            fail = () => reject(new Error("the tool layer's own fault"));
          }),
        manifest: () => [],
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    const handled = deliver(opens[0], toolCall("c1", "8-0"));
    await eventually(() => expect(fail).toBeDefined());

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("8-0");
    fail?.();
    await handled;

    const again = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(3));
    expect(opens[2]?.lastEventId).toBe("8-0");

    engine.dispose();
    await Promise.all([running, resumed, again]);
  });

  test("while the run is still being read, reads on from where the read was", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    opens[0]?.handlers.onLastEventId?.("8-0");

    const resumed = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(2));

    expect(opens[1]?.lastEventId).toBe("8-0");
    expect(closesOf(inputs)).toEqual([]);
    engine.dispose();
    await running;
    await resumed;
  });

  test("a position the caller passes wins over the one the engine holds", async () => {
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));
    await deliver(opens[0], reply(1, "8-0"));

    const resumed = settlement(engine.resume("run_1", "7-0"));
    await eventually(() => expect(opens).toHaveLength(2));

    expect(opens[1]?.lastEventId).toBe("7-0");
    engine.dispose();
    await running;
    await resumed;
  });

  test("the position belongs to its run: a resume of another run, and a start, begin with none", async () => {
    const { opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const engine = engineOver(transport);

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], reply(0, "7-0"));

    const other = settlement(engine.resume("run_other"));
    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBeUndefined();
    await deliver(opens[1], reply(0, "3-0"));

    const next = settlement(engine.start("again", "org-1"));
    await eventually(() => expect(opens).toHaveLength(3));
    expect(opens[2]?.lastEventId).toBeUndefined();

    // Back on the first run: what the engine read of it is two runs ago, so nothing is held.
    const back = settlement(engine.resume("run_1"));
    await eventually(() => expect(opens).toHaveLength(4));
    expect(opens[3]?.lastEventId).toBeUndefined();

    engine.dispose();
    await Promise.all([first, other, next, back]);
  });
});

describe("the state a message puts the engine in", () => {
  /** An engine over `transport` that records each state it reports. */
  const watched = (transport: AgentTransport): { engine: AgentEngine; states: string[] } => {
    const states: string[] = [];

    return {
      engine: engineOver(transport, {
        observer: { onStateChange: (state) => states.push(state) },
      }),
      states,
    };
  };

  test("a start reports running at the call, before the run has an id", async () => {
    let answer: (run: { runId: string }) => void = () => {};
    const { transport } = controllableTransport({
      startRun: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const { engine, states } = watched(transport);

    void engine.start("go", "org-1");

    expect(states).toEqual(["running"]);
    answer({ runId: "run_1" });
    engine.dispose();
  });

  test("a turn that settles with no frame of its own is reported as settled", async () => {
    // An answer with no text and no tool call is one `awaiting-input` frame. The engine left
    // `awaiting_input` at the start, so the settle is a change and the observer hears it.
    const { opens, transport } = controllableTransport();
    const { engine, states } = watched(transport);

    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "1" });
    expect(states).toEqual(["running", "awaiting_input"]);

    await engine.send("again");
    expect(states).toEqual(["running", "awaiting_input", "running"]);
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });
    expect(states).toEqual(["running", "awaiting_input", "running", "awaiting_input"]);
    engine.dispose();
  });

  test("a start that fails returns the engine to awaiting_input before it rejects", async () => {
    const { transport } = controllableTransport({
      startRun: () => Promise.reject(new Error("refused")),
    });
    const { engine, states } = watched(transport);

    expect(await settlement(engine.start("go", "org-1"))).toBeInstanceOf(Error);

    expect(states).toEqual(["running", "awaiting_input"]);
  });

  test("a start withdrawn while it waits reports the withdrawal's state alone", async () => {
    const { transport } = controllableTransport({ startRun: () => new Promise(() => {}) });
    const { engine, states } = watched(transport);

    void engine.start("go", "org-1");
    await engine.close();

    expect(states).toEqual(["running", "ended"]);
  });

  /** A transport whose message posts wait until the case answers each, in the order sent. */
  const heldPosts = () => {
    const base = controllableTransport();
    const posts: { fail: (error: Error) => void; succeed: () => void }[] = [];
    const transport: AgentTransport = {
      ...base.transport,
      sendInput: (runId, input) =>
        input.type === "user-message"
          ? new Promise<void>((resolve, reject) => {
              posts.push({ fail: reject, succeed: resolve });
            })
          : base.transport.sendInput(runId, input),
    };

    return { opens: base.opens, posts, transport };
  };

  /** Opens run_1 on `engine` and settles its first turn. */
  const settledRun = async (engine: AgentEngine, opens: StreamOpen[]): Promise<void> => {
    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "1" });
  };

  test("a message whose post fails returns the engine to awaiting_input", async () => {
    const { opens, posts, transport } = heldPosts();
    const { engine, states } = watched(transport);
    await settledRun(engine, opens);
    states.length = 0;

    const sent = settlement(engine.send("again"));
    await eventually(() => expect(posts).toHaveLength(1));
    expect(states).toEqual(["running"]);
    posts[0]?.fail(new TypeError("Failed to fetch"));

    expect(await sent).toBeInstanceOf(TypeError);
    expect(states).toEqual(["running", "awaiting_input"]);
    engine.dispose();
  });

  test("the last of several failed posts returns the engine, and one that lands keeps it running", async () => {
    const { opens, posts, transport } = heldPosts();
    const { engine, states } = watched(transport);
    await settledRun(engine, opens);
    states.length = 0;

    const first = settlement(engine.send("one"));
    const second = settlement(engine.send("two"));
    await eventually(() => expect(posts).toHaveLength(2));
    posts[0]?.fail(new TypeError("Failed to fetch"));
    await first;
    expect(states).toEqual(["running"]);
    posts[1]?.fail(new TypeError("Failed to fetch"));
    await second;
    expect(states).toEqual(["running", "awaiting_input"]);

    // One of two lands: its turn follows, so the engine stays running until the stream settles.
    const third = settlement(engine.send("three"));
    const fourth = settlement(engine.send("four"));
    await eventually(() => expect(posts).toHaveLength(4));
    posts[2]?.succeed();
    await third;
    posts[3]?.fail(new TypeError("Failed to fetch"));
    await fourth;
    expect(states).toEqual(["running", "awaiting_input", "running"]);
    engine.dispose();
  });

  test("a failed post leaves the state to the stream once a frame has spoken", async () => {
    // The post's answer was lost and the message arrived: the turn streams, and the state is the
    // stream's to settle.
    const { opens, posts, transport } = heldPosts();
    const { engine, states } = watched(transport);
    await settledRun(engine, opens);
    states.length = 0;

    const sent = settlement(engine.send("again"));
    await eventually(() => expect(posts).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "2" });
    posts[0]?.fail(new TypeError("Failed to fetch"));
    await sent;

    expect(states).toEqual(["running"]);
    engine.dispose();
  });

  test("a message the engine refuses changes no state", async () => {
    const { transport } = controllableTransport();
    const { engine, states } = watched(transport);

    expect(await settlement(engine.send("nobody is listening"))).toBeInstanceOf(
      MountayaElementsError,
    );

    expect(states).toEqual([]);
  });

  test("a start that fails ahead of its post never reports running", async () => {
    // The tool surface is the host's seam, read for the manifest ahead of the post. A fault in
    // it opens no turn, so the engine stays at rest and nothing is posted.
    const { opens, starts, transport } = controllableTransport();
    const states: string[] = [];
    let ready = false;
    const engine = engineOver(transport, {
      observer: { onStateChange: (state) => states.push(state) },
      toolSurface: () => {
        if (!ready) {
          throw new Error("the surface is not ready");
        }

        return undefined;
      },
    });

    expect(await settlement(engine.start("go", "org-1"))).toBeInstanceOf(Error);
    expect(states).toEqual([]);
    expect(starts).toHaveLength(0);

    // From an engine whose last run ended, the same fault leaves the engine at rest too.
    ready = true;
    const read = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await engine.close();
    await read;
    ready = false;
    states.length = 0;

    expect(await settlement(engine.start("again", "org-1"))).toBeInstanceOf(Error);
    expect(states).toEqual(["awaiting_input"]);
    expect(starts).toHaveLength(1);
  });

  /**
   * An engine whose observer runs `react` once, from inside the next report of `on` it is told:
   * `running` unless the case names another state.
   */
  const reacting = (
    transport: AgentTransport,
    react: (engine: AgentEngine) => void,
    on = "running",
  ) => {
    const states: string[] = [];
    const host: { armed: boolean; engine?: AgentEngine } = { armed: false };
    const engine = engineOver(transport, {
      observer: {
        onStateChange: (state) => {
          states.push(state);
          if (host.armed && state === on && host.engine !== undefined) {
            host.armed = false;
            react(host.engine);
          }
        },
      },
    });
    host.engine = engine;

    return { engine, host, states };
  };

  test("a dispose made from the running report of a start opens no run", async () => {
    // The start is withdrawn as one that waits on its run id is. Nothing was posted, so the
    // gateway holds no run that nobody reads and nobody closes.
    const { inputs, starts, transport } = controllableTransport();
    const { engine, host, states } = reacting(transport, (held) => held.dispose());
    host.armed = true;

    expect(await settlement(engine.start("go", "org-1"))).toBe("resolved");

    expect(starts).toHaveLength(0);
    expect(inputs).toEqual([]);
    expect(states).toEqual(["running", "ended"]);
  });

  test("a start on an engine that reads a run under way reports no rest between the two runs", async () => {
    // The observer reads `running` while the first run streams, and the start that replaces the
    // run opens a turn of its own. The state is `running` throughout, so nothing is reported: a
    // host that paints on every report draws no frame of rest.
    const { opens, starts, transport } = controllableTransport({ startRun: numberedRuns() });
    const { engine, states } = watched(transport);
    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
    states.length = 0;

    void engine.start("next", "org-1");
    await eventually(() => expect(opens).toHaveLength(2));

    expect(starts).toHaveLength(2);
    expect(states).toEqual([]);
    engine.dispose();
  });

  test("a start on an engine whose last run ended reports running alone", async () => {
    const { opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const { engine, states } = watched(transport);
    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await engine.close();
    await first;
    states.length = 0;

    void engine.start("next", "org-1");

    expect(states).toEqual(["running"]);
    engine.dispose();
  });

  test("a start that replaces a run under way and fails reports the rest it leaves the engine in, once", async () => {
    let starts = 0;
    const { opens, transport } = controllableTransport({
      startRun: () => {
        starts += 1;

        return starts === 1
          ? Promise.resolve({ runId: "run_1" })
          : Promise.reject(new Error("refused"));
      },
    });
    const { engine, states } = watched(transport);
    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
    states.length = 0;

    expect(await settlement(engine.start("next", "org-1"))).toBeInstanceOf(Error);

    expect(states).toEqual(["awaiting_input"]);
  });

  test("a dispose made from the running report of a start that leaves a run at rest posts no start, and nothing is reported after ended", async () => {
    // A start on an engine whose run rests between two turns reports `running` as one on a new
    // engine does, and a dispose made from that report withdraws it the same way.
    const { opens, starts, transport } = controllableTransport({ startRun: numberedRuns() });
    const { engine, host, states } = reacting(transport, (held) => held.dispose());
    await settledRun(engine, opens);
    states.length = 0;
    host.armed = true;

    expect(await settlement(engine.start("next", "org-1"))).toBe("resolved");

    expect(starts).toHaveLength(1);
    expect(states).toEqual(["running", "ended"]);
  });

  test("a close made from the running report of a start opens no run", async () => {
    const { inputs, opens, starts, transport } = controllableTransport();
    const { engine, host, states } = reacting(transport, (held) => void held.close());
    host.armed = true;

    expect(await settlement(engine.start("go", "org-1"))).toBe("resolved");

    expect(starts).toHaveLength(0);
    expect(opens).toHaveLength(0);
    expect(inputs).toEqual([]);
    expect(states).toEqual(["running", "ended"]);
  });

  test("a start made from the running report of a start is the one start posted", async () => {
    const { opens, starts, transport } = controllableTransport({ startRun: numberedRuns() });
    const { engine, host } = reacting(transport, (held) => void held.start("second", "org-1"));
    host.armed = true;

    expect(await settlement(engine.start("first", "org-1"))).toBe("resolved");
    await eventually(() => expect(opens).toHaveLength(1));

    expect(starts.map((params) => params.message)).toEqual(["second"]);
    engine.dispose();
  });

  test("an observer that throws from the running report of a start surfaces its fault, and the start goes on", async () => {
    const surfaced = surfacedFaults();
    try {
      const { opens, starts, transport } = controllableTransport();
      const states: string[] = [];
      const fault = new TypeError("Cannot read properties of undefined");
      const engine = engineOver(transport, {
        observer: {
          onStateChange: (state) => {
            states.push(state);
            if (state === "running") {
              throw fault;
            }
          },
        },
      });

      const running = settlement(engine.start("go", "org-1"));
      await eventually(() => expect(opens).toHaveLength(1));

      expect(starts).toHaveLength(1);
      expect(states).toEqual(["running"]);
      expect(surfaced).toHaveLength(1);
      expect(() => surfaced[0]?.()).toThrow(fault);

      engine.dispose();
      expect(await running).toBe("resolved");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a close made from the running report of a send drops the message", async () => {
    // The host ended the run in answer to the message. The message goes into no run, and
    // nothing gives `running` or `awaiting_input` back over `ended`.
    const { inputs, opens, transport } = controllableTransport();
    const { engine, host, states } = reacting(transport, (held) => void held.close());
    await settledRun(engine, opens);
    host.armed = true;

    expect(await settlement(engine.send("again"))).toBe("resolved");

    expect(userMessagesOf(inputs)).toEqual([]);
    expect(states.at(-1)).toBe("ended");
    expect(closesOf(inputs)).toEqual(["run_1"]);
  });

  test("a dispose made from the running report of a send drops the message", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const { engine, host, states } = reacting(transport, (held) => held.dispose());
    await settledRun(engine, opens);
    host.armed = true;

    expect(await settlement(engine.send("again"))).toBe("resolved");

    expect(inputs).toEqual([]);
    expect(states.at(-1)).toBe("ended");
  });

  test("a start made from the running report of a send takes the run from the message", async () => {
    // The message was checked against run_1. The start left that run, so the message is posted
    // into no run: never into the one the start opens, and never under no run id.
    const { inputs, opens, transport } = controllableTransport({ startRun: numberedRuns() });
    const { engine, host } = reacting(transport, (held) => void held.start("next", "org-1"));
    await settledRun(engine, opens);
    host.armed = true;

    expect(await settlement(engine.send("again"))).toBe("resolved");
    await eventually(() => expect(opens).toHaveLength(2));

    expect(userMessagesOf(inputs)).toEqual([]);
    expect(inputs.every((posted) => typeof posted.runId === "string")).toBe(true);
    engine.dispose();
  });

  test("a resume of the same run made from the running report of a send keeps the message", async () => {
    // The engine still reads the run the message was checked against, so the message goes in.
    // The resume spoke over the message's `running`, and the stream settles the turn from there.
    const { opens, posts, transport } = heldPosts();
    const { engine, host, states } = reacting(transport, (held) => void held.resume("run_1"));
    await settledRun(engine, opens);
    host.armed = true;
    states.length = 0;

    const sent = settlement(engine.send("again"));
    await eventually(() => expect(posts).toHaveLength(1));
    posts[0]?.fail(new TypeError("Failed to fetch"));

    expect(await sent).toBeInstanceOf(TypeError);
    expect(states).toEqual(["running", "awaiting_input"]);
    engine.dispose();
  });

  test("a send made from the running report of a send is posted after the message that reported", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const { engine, host } = reacting(transport, (held) => {
      void held.send("second");
    });
    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "1" });
    host.armed = true;

    await engine.send("first");
    await eventually(() => expect(userMessagesOf(inputs)).toHaveLength(2));

    expect(userMessagesOf(inputs).map((posted) => posted.content)).toEqual(["first", "second"]);
    engine.dispose();
  });

  test("an observer that throws from the running report of a send surfaces its fault, and the message is posted", async () => {
    const { inputs, opens, transport } = controllableTransport();
    const states: string[] = [];
    let armed = false;
    const fault = new RangeError("the host's own fault");
    const engine = engineOver(transport, {
      observer: {
        onStateChange: (state) => {
          states.push(state);
          if (armed && state === "running") {
            armed = false;

            throw fault;
          }
        },
      },
    });
    await settledRun(engine, opens);
    armed = true;
    states.length = 0;
    const surfaced = surfacedFaults();
    try {
      expect(await settlement(engine.send("again"))).toBe("resolved");

      expect(userMessagesOf(inputs).map((posted) => posted.content)).toContain("again");
      expect(states).toEqual(["running"]);
      expect(surfaced).toHaveLength(1);
      expect(() => surfaced[0]?.()).toThrow(fault);
    } finally {
      vi.unstubAllGlobals();
    }
    engine.dispose();
  });
});

describe("the run an engine answers it holds", () => {
  test("is none before a run, the started run once its post answers, and kept after its stream fails", async () => {
    const answer = deferred<{ runId: string }>();
    const { opens, transport } = controllableTransport({ startRun: () => answer.promise });
    const engine = engineOver(transport);

    expect(engine.runId()).toBeNull();

    const outcome = settlement(engine.start("go", "org-1"));
    await afterPendingWork();
    expect(engine.runId()).toBeNull();

    answer.resolve({ runId: "run_1" });
    await eventually(() => expect(opens).toHaveLength(1));
    expect(engine.runId()).toBe("run_1");

    // A refused stream rejects the start, and the run it opened is still the one held: that is
    // what tells this failure from a refused start.
    const gone = refusal(404);
    opens[0]?.handlers.onError(gone);
    expect(await outcome).toBe(gone);
    expect(engine.runId()).toBe("run_1");

    engine.dispose();
    expect(engine.runId()).toBe("run_1");
  });

  test("is none after a start the gateway refused, though the engine held a run before it", async () => {
    let starts = 0;
    const refused = refusal(404);
    const { opens, transport } = controllableTransport({
      startRun: async () => {
        starts += 1;
        if (starts > 1) {
          throw refused;
        }

        return { runId: "run_1" };
      },
    });
    const engine = engineOver(transport);

    const first = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });
    expect(await first).toBe("resolved");
    expect(engine.runId()).toBe("run_1");

    expect(await settlement(engine.start("again", "org-1"))).toBe(refused);
    expect(engine.runId()).toBeNull();
    engine.dispose();
  });

  test("is the run a resume reads", async () => {
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    void engine.resume("run_7");
    await eventually(() => expect(opens).toHaveLength(1));

    expect(engine.runId()).toBe("run_7");
    engine.dispose();
  });
});

describe("the position an engine answers for the run it read last", () => {
  test("is null until a run's stream has named one", async () => {
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    expect(engine.streamPosition()).toBeNull();

    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    expect(engine.streamPosition()).toBeNull();

    // A frame that carries no id names no position.
    await deliver(opens[0], { event: { text: "working", type: "message-delta" } });
    expect(engine.streamPosition()).toBeNull();
    engine.dispose();
  });

  test("follows the frames and the records that name one, and is kept through a dispose", async () => {
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    void engine.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
    expect(engine.streamPosition()).toEqual({ lastEventId: "1", runId: "run_1" });

    opens[0]?.handlers.onLastEventId?.("3");
    expect(engine.streamPosition()).toEqual({ lastEventId: "3", runId: "run_1" });

    engine.dispose();
    expect(engine.streamPosition()).toEqual({ lastEventId: "3", runId: "run_1" });
  });

  test("is the position a resume was handed, while no frame has followed it", async () => {
    const { opens, transport } = controllableTransport();
    const engine = engineOver(transport);

    void engine.resume("run_7", "41");
    await eventually(() => expect(opens).toHaveLength(1));

    expect(opens[0]?.lastEventId).toBe("41");
    expect(engine.streamPosition()).toEqual({ lastEventId: "41", runId: "run_7" });
    engine.dispose();
  });

  test("hands a second engine the run where the first left it", async () => {
    const { opens, transport } = controllableTransport();
    const first = engineOver(transport);

    void first.start("go", "org-1");
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "5" });
    const position = first.streamPosition();
    first.dispose();

    const second = engineOver(transport);
    void second.resume(position?.runId ?? "", position?.lastEventId);
    await eventually(() => expect(opens).toHaveLength(2));

    expect(opens[1]?.lastEventId).toBe("5");
    second.dispose();
  });
});

describe("the position a run resumes from", () => {
  test("a position a record names without a frame moves the cursor, and the reopen resumes from it", async () => {
    const { opens, transport } = controllableTransport();
    const outcome = settlement(engineOver(transport).start("go", "org-1"));

    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
    await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });
    opens[0]?.handlers.onLastEventId?.("3");
    opens[0]?.handlers.onClose("ended");

    await eventually(() => expect(opens).toHaveLength(2));
    expect(opens[1]?.lastEventId).toBe("3");

    await deliver(opens[1], { event: { reason: "completed", type: "done" }, id: "4" });
    expect(await outcome).toBe("resolved");
  });

  test("the client's own transport reopens with the position a record named without a frame", async () => {
    // Over the wire: `id: 3` alone ends the first open, and the reopen sends it as
    // Last-Event-ID, so the gateway replays nothing the engine has already read.
    const resumedFrom: Array<string | null> = [];
    const doFetch = scriptedFetch(async (headers, index) => {
      resumedFrom.push(headers.get("Last-Event-ID"));

      return index === 0
        ? eventStream(
            'id: 1\nevent: message-delta\ndata: {"text":"working"}\n\n' +
              "id: 2\nevent: awaiting-input\ndata: {}\n\n" +
              "id: 3\n\n",
          )
        : eventStream('id: 4\nevent: done\ndata: {"reason":"completed"}\n\n');
    });

    await engineOver(liveTransport(doFetch)).start("go", "org-1");

    expect(resumedFrom).toEqual([null, "3"]);
  });

  test("the client's own transport drops a cursor a resumed stream clears before naming another", async () => {
    // The second open resumes from `1`, and its first record clears that position, so the third
    // sends none rather than asking the gateway to replay from a position the stream dropped.
    const resumedFrom: Array<string | null> = [];
    const doFetch = scriptedFetch(async (headers, index) => {
      resumedFrom.push(headers.get("Last-Event-ID"));

      if (index === 0) {
        return eventStream('id: 1\nevent: message-delta\ndata: {"text":"working"}\n\n');
      }

      return index === 1
        ? eventStream("id:\n\nevent: awaiting-input\ndata: {}\n\n")
        : eventStream('id: 4\nevent: done\ndata: {"reason":"completed"}\n\n');
    });

    await engineOver(liveTransport(doFetch)).start("go", "org-1");

    expect(resumedFrom).toEqual([null, "1", null]);
  });

  test.each(["credential-expired", "interrupted"] as const)(
    "a console stream ended %s, through the client's own transport, reopens at once from its cursor with the cookie alone",
    async (why) => {
      // Mountaya's own application rides the browser's session: the API ends a run's stream at
      // that session's expiry, or with a subscription it could not keep, and the reopen carries
      // the cookie the browser holds then. No session token is minted or sent for it.
      const opens: Headers[] = [];
      const doFetch = scriptedFetch(async (headers, index) => {
        opens.push(headers);

        return index === 0
          ? eventStream(
              'id: 1\nevent: message-delta\ndata: {"text":"working"}\n\n' +
                `event: reconnect\ndata: {"reason":"${why}"}\n\n`,
            )
          : eventStream('id: 2\nevent: done\ndata: {"reason":"completed"}\n\n');
      });

      await engineOver(liveTransport(doFetch)).start("go", "org-1");

      expect(opens.map((headers) => headers.get("Last-Event-ID"))).toEqual([null, "1"]);
      for (const headers of opens) {
        expect(headers.has("X-Session-Token")).toBe(false);
        expect(headers.has("X-API-Key")).toBe(false);
      }
    },
  );

  test("a console stream ended credential-revoked reopens once, and the 401 it meets ends the run", async () => {
    // The person signed out, or their session was revoked: the reopen with the cookie is answered
    // 401, and the run rejects with the authentication failure a host sends to sign-in.
    const resumedFrom: Array<string | null> = [];
    const doFetch = scriptedFetch(async (headers, index) => {
      resumedFrom.push(headers.get("Last-Event-ID"));

      return index === 0
        ? eventStream(
            'id: 1\nevent: message-delta\ndata: {"text":"working"}\n\n' +
              'event: reconnect\ndata: {"reason":"credential-revoked"}\n\n',
          )
        : new Response(JSON.stringify({ errors: [{ code: "UNAUTHORIZED" }] }), {
            headers: { "Content-Type": "application/json" },
            status: 401,
          });
    });

    const failure = await settlement(engineOver(liveTransport(doFetch)).start("go", "org-1"));

    expect(failure).toBeInstanceOf(MountayaAuthenticationError);
    expect(resumedFrom).toEqual([null, "1"]);
  });

  test("an interrupted stream reopens at once with the session token already held, minting none", async () => {
    // The API could not keep delivering the run's stream and the credential is intact: the
    // reopen carries the token the client holds, from the last position, and the application's
    // endpoint is not asked for another.
    const mint = vi.fn(async () => ({
      expires_at: new Date(Date.now() + 300_000),
      token: "sess_held",
      user_id: "usr_1",
    }));
    const sessionToken = new SessionTokenEngine({ mint });
    const stopWatching = sessionToken.subscribe(() => undefined);
    await eventually(() => expect(sessionToken.getSnapshot().token).toBe("sess_held"));

    const opens: Headers[] = [];
    const doFetch = scriptedFetch(async (headers, index) => {
      opens.push(headers);

      return index === 0
        ? eventStream(
            'id: 1\nevent: message-delta\ndata: {"text":"working"}\n\n' +
              'event: reconnect\ndata: {"reason":"interrupted"}\n\n',
          )
        : eventStream('id: 2\nevent: done\ndata: {"reason":"completed"}\n\n');
    });
    const transport = createAgentTransport(
      new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_test_agent", sessionToken },
        fetch: doFetch,
      }),
    );

    try {
      await engineOver(transport).start("go", "org-1");

      expect(opens.map((headers) => headers.get("Last-Event-ID"))).toEqual([null, "1"]);
      expect(opens.map((headers) => headers.get("X-Session-Token"))).toEqual([
        "sess_held",
        "sess_held",
      ]);
      expect(mint).toHaveBeenCalledTimes(1);
    } finally {
      stopWatching();
      sessionToken.dispose();
    }
  });

  describe("on the reconnect schedule", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test("a connection that never comes back, through the client's own transport, gives up with the client's connection failure", async () => {
      // The runtime rejects a failed fetch with a TypeError, outside the family a host catches.
      // At the ceiling the engine rejects with the last failure, which is the client's own
      // connection error naming the stream's operation, the network failure its cause.
      const drop = new TypeError("fetch failed");
      const doFetch = scriptedFetch(() => Promise.reject(drop));

      const outcome = settlement(engineOver(liveTransport(doFetch)).start("go", "org-1"));
      await vi.advanceTimersByTimeAsync(60_000);
      const failure = await outcome;

      expect(failure).toBeInstanceOf(MountayaConnectionError);
      expect(failure).toMatchObject({
        cause: drop,
        message: expect.stringMatching(/^getAgentRunEvents: /),
      });
    });

    test("a stream gone silent, through the client's own transport, reopens from its cursor", async () => {
      // A half-open connection delivers nothing and never closes, so a read waiting on it waits
      // for as long as the tab is open, and the conversation with it. The client's reader gives a
      // silent stream up as dropped, and the engine reopens it from the last position it named.
      const resumedFrom: Array<string | null> = [];
      const doFetch = scriptedFetch(async (headers, index) => {
        resumedFrom.push(headers.get("Last-Event-ID"));

        return index === 0
          ? silentAfter(
              'id: 1\nevent: message-delta\ndata: {"text":"working"}\n\n' +
                "id: 2\nevent: awaiting-input\ndata: {}\n\n",
            )
          : eventStream('id: 3\nevent: done\ndata: {"reason":"completed"}\n\n');
      });

      const outcome = settlement(engineOver(liveTransport(doFetch)).start("go", "org-1"));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await outcome).toBe("resolved");
      expect(resumedFrom).toEqual([null, "2"]);
    });

    test("an open whose headers never arrive, through the client's own transport, reopens", async () => {
      const opened: number[] = [];
      const doFetch = scriptedFetch(async (_headers, index, signal) => {
        opened.push(index);

        return index === 0
          ? unanswered(signal)
          : eventStream('id: 1\nevent: done\ndata: {"reason":"completed"}\n\n');
      });

      const outcome = settlement(engineOver(liveTransport(doFetch)).start("go", "org-1"));
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await outcome).toBe("resolved");
      expect(opened).toEqual([0, 1]);
    });

    test("a position a settled read reports late moves nothing", async () => {
      // The read that ended hands its handlers back to nobody, so a position it reports after
      // the engine reopened is stale, and taken, it would send the next reopen somewhere the
      // stream never took the engine.
      const { opens, transport } = controllableTransport();
      const outcome = settlement(engineOver(transport).start("go", "org-1"));

      await vi.advanceTimersByTimeAsync(0);
      await deliver(opens[0], { event: { text: "working", type: "message-delta" }, id: "1" });
      await deliver(opens[0], { event: { type: "awaiting-input" }, id: "2" });
      opens[0]?.handlers.onClose("ended");
      await vi.advanceTimersByTimeAsync(0);
      expect(opens[1]?.lastEventId).toBe("2");

      // The reopen drops, so the engine opens again after the first backoff, from its cursor.
      opens[0]?.handlers.onLastEventId?.("99");
      opens[1]?.handlers.onError(new TypeError("network error"));
      await vi.advanceTimersByTimeAsync(500);

      expect(opens[2]?.lastEventId).toBe("2");
      await deliver(opens[2], { event: { reason: "completed", type: "done" }, id: "3" });
      expect(await outcome).toBe("resolved");
    });
  });
});

describe("an observer that throws", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("on a delta leaves the run reading, and its fault reaches the program on a microtask", async () => {
    // The observer answers nothing the run waits on: its fault is a defect of the host's own
    // rendering, surfaced as one, and the next frame is handled as ever.
    const surfaced = surfacedFaults();
    const { opens, transport } = controllableTransport();
    const fault = new Error("the transcript's own fault");
    const deltas: string[] = [];
    const engine = engineOver(transport, {
      observer: {
        onMessageDelta: (text) => {
          deltas.push(text);
          if (deltas.length === 1) {
            throw fault;
          }
        },
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { text: "a", type: "message-delta" }, id: "1" });
    await deliver(opens[0], { event: { text: "b", type: "message-delta" }, id: "2" });

    expect(deltas).toEqual(["a", "b"]);
    expect(surfaced).toHaveLength(1);
    expect(() => surfaced[0]?.()).toThrow(fault);
    expect(engine.streamPosition()).toEqual({ lastEventId: "2", runId: "run_1" });

    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "3" });
    expect(await running).toBe("resolved");
  });

  test("on the run's end still leaves the engine ended", async () => {
    const surfaced = surfacedFaults();
    const { opens, transport } = controllableTransport();
    const states: string[] = [];
    const engine = engineOver(transport, {
      observer: {
        onRunEnd: () => {
          throw new Error("the host's own fault");
        },
        onStateChange: (state) => states.push(state),
      },
    });

    const running = settlement(engine.start("go", "org-1"));
    await eventually(() => expect(opens).toHaveLength(1));
    await deliver(opens[0], { event: { reason: "completed", type: "done" }, id: "1" });

    expect(await running).toBe("resolved");
    expect(states.at(-1)).toBe("ended");
    expect(surfaced).toHaveLength(1);
  });
});

describe("a call made from the tool surface a start reads", () => {
  test.each([
    ["a dispose", (engine: AgentEngine): void => engine.dispose()],
    ["a close", (engine: AgentEngine): void => void engine.close()],
  ])("%s is the last state reported, and no start is posted", async (_label, end) => {
    const { starts, transport } = controllableTransport();
    const states: string[] = [];
    const held: { engine?: AgentEngine } = {};
    const engine = engineOver(transport, {
      bus: {
        dispatchFromModel: async () => ({ ok: true, summary: "" }),
        manifest: () => {
          if (held.engine !== undefined) {
            end(held.engine);
          }

          return [];
        },
      },
      observer: { onStateChange: (state) => states.push(state) },
    });
    held.engine = engine;

    expect(await settlement(engine.start("go", "org-1"))).toBe("resolved");

    expect(states).toEqual(["ended"]);
    expect(starts).toEqual([]);
  });
});
