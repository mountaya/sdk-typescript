import { getEventListeners } from "node:events";

import { describe, expect, test, vi } from "vite-plus/test";

import type { AgentEvent, AgentTransport } from "@mountaya/client/events";

import { eventually } from "../../../test/eventually.js";
import { type AgentScriptedTransport, createAgentScriptedTransport } from "../index.js";

/**
 * collect subscribes to a run's stream and resolves once it closes, returning the
 * ordered event types it delivered. It mirrors how the session consumes a stream:
 * onFrame collects each event, onClose resolves, onError rejects.
 */
const collect = (transport: AgentTransport, runId: string): Promise<string[]> =>
  new Promise<string[]>((resolve, reject) => {
    const types: string[] = [];
    transport.subscribe(runId, {
      onClose: () => resolve(types),
      onError: reject,
      onFrame: (frame) => {
        types.push(frame.event.type);
      },
    });
  });

describe("the scripted transport", () => {
  test("delivers the resolver's events for the turn then ends the run on endRun", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      {
        input: { segmentId: "seg-a" },
        name: "studio.itinerary.segment.select",
        target: "client",
        tool_call_id: "call_1",
        type: "tool-call",
      },
      { type: "awaiting-input" },
    ]);
    const { runId } = await transport.startRun({
      client_tools: [],
      message: "select the climb",
      organization_id: "org-1",
    });

    // The stream stays open after awaiting-input; endRun closes it so collect resolves.
    const drained = collect(transport, runId);
    transport.endRun(runId);

    expect(await drained).toEqual(["tool-call", "awaiting-input", "done"]);
  });

  test("carries a follow-up turn over the same open stream", async () => {
    const transport = createAgentScriptedTransport((message): AgentEvent[] => [
      { text: message, type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    const { runId } = await transport.startRun({
      client_tools: [],
      message: "first",
      organization_id: "org-1",
    });

    const seen: AgentEvent[] = [];
    const drained = new Promise<void>((resolve, reject) => {
      transport.subscribe(runId, {
        onClose: () => resolve(),
        onError: reject,
        onFrame: (frame) => {
          seen.push(frame.event);
        },
      });
    });

    // The second message pushes its turn into the SAME stream, with no re-open.
    await transport.sendInput(runId, { content: "second", type: "user-message" });
    transport.endRun(runId);
    await drained;

    expect(seen).toEqual([
      { text: "first", type: "message-delta" },
      { type: "awaiting-input" },
      { text: "second", type: "message-delta" },
      { type: "awaiting-input" },
      { reason: "completed", type: "done" },
    ]);
  });

  test("a close input finishes the run's stream with a terminal done", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { type: "awaiting-input" },
    ]);
    const { runId } = await transport.startRun({
      client_tools: [],
      message: "go",
      organization_id: "org-1",
    });

    const drained = collect(transport, runId);
    await transport.sendInput(runId, { type: "close" });

    expect(await drained).toEqual(["awaiting-input", "done"]);
  });

  test("each run gets a distinct id and an unknown run closes immediately", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { reason: "completed", type: "done" },
    ]);
    const first = await transport.startRun({
      client_tools: [],
      message: "a",
      organization_id: "org-1",
    });
    const second = await transport.startRun({
      client_tools: [],
      message: "b",
      organization_id: "org-1",
    });
    expect(first.runId).not.toBe(second.runId);

    // The start message already pushed a terminal done, so the run's stream ends on its own.
    expect(await collect(transport, first.runId)).toEqual(["done"]);

    // A run id that was never started closes immediately with no frame.
    expect(await collect(transport, "never-started")).toEqual([]);
  });

  test("an abort tears the drain down and delivers no further frame", async () => {
    // The session tears a stream down by aborting the signal it subscribed with.
    // This transport has no fetch to abort, so honouring the signal is the only
    // thing that stops its drain; otherwise the loop parks on `wake` forever and
    // a disposed session's stream keeps delivering.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { type: "awaiting-input" },
    ]);
    const { runId } = await transport.startRun({
      client_tools: [],
      message: "go",
      organization_id: "org-1",
    });

    const seen: AgentEvent["type"][] = [];
    const controller = new AbortController();
    transport.subscribe(
      runId,
      {
        onClose: () => seen.push("done"),
        onError: () => {},
        onFrame: async (frame) => {
          seen.push(frame.event.type);
        },
      },
      { signal: controller.signal },
    );

    await eventually(() => expect(seen).toEqual(["awaiting-input"]));

    controller.abort();
    await transport.sendInput(runId, { type: "close" });
    await Promise.resolve();

    // The terminal the close pushed never reaches a torn-down subscriber, and the
    // abort itself fires no callback: a deliberate teardown is silent.
    expect(seen).toEqual(["awaiting-input"]);
  });

  test("a caller signal that outlives the stream holds no listener once the stream ends", async () => {
    // One signal a host opens every stream under (a page's, a panel's) lives far longer than
    // any one stream. Each subscribe that leaves its listener behind adds a closure to it that
    // holds the drain, the handlers and everything they reach.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { reason: "completed", type: "done" },
    ]);
    const caller = new AbortController();

    for (const message of ["first", "second"]) {
      const { runId } = await transport.startRun({
        client_tools: [],
        message,
        organization_id: "org-1",
      });

      await new Promise<void>((resolve, reject) => {
        transport.subscribe(
          runId,
          { onClose: () => resolve(), onError: reject, onFrame: () => {} },
          { signal: caller.signal },
        );
      });
    }

    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  test("a caller signal holds no listener once the subscriber unsubscribes", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { type: "awaiting-input" },
    ]);
    const { runId } = await transport.startRun({
      client_tools: [],
      message: "go",
      organization_id: "org-1",
    });
    const caller = new AbortController();

    const seen: AgentEvent["type"][] = [];
    const unsubscribe = transport.subscribe(
      runId,
      {
        onClose: () => {},
        onError: () => {},
        onFrame: (frame) => {
          seen.push(frame.event.type);
        },
      },
      { signal: caller.signal },
    );
    await eventually(() => expect(seen).toEqual(["awaiting-input"]));

    unsubscribe();

    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  test("a signal already aborted at subscribe never starts a drain", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { reason: "completed", type: "done" },
    ]);
    const { runId } = await transport.startRun({
      client_tools: [],
      message: "go",
      organization_id: "org-1",
    });

    const seen: string[] = [];
    transport.subscribe(
      runId,
      {
        onClose: () => seen.push("close"),
        onError: () => {},
        onFrame: async () => {
          seen.push("frame");
        },
      },
      { signal: AbortSignal.abort() },
    );

    await Promise.resolve();

    expect(seen).toEqual([]);
  });
});

/** startOf starts one run on a scripted transport and answers its id. */
const startOf = async (transport: AgentScriptedTransport, message = "go"): Promise<string> => {
  const { runId } = await transport.startRun({
    client_tools: [],
    message,
    organization_id: "org-1",
  });

  return runId;
};

/**
 * RunReading is one subscriber's view of a run's stream: every event it was handed, in order, and
 * the handle that ends the read.
 */
interface RunReading {
  events: AgentEvent[];
  unsubscribe: () => void;
}

/** FrameReading is one subscriber's frames, each with the id it arrived under. */
interface FrameReading {
  frames: { event: AgentEvent; id: string | undefined }[];
  unsubscribe: () => void;
}

/** readFrames subscribes to a run, after `lastEventId` when one is named, and records each frame. */
const readFrames = (
  transport: AgentTransport,
  runId: string,
  lastEventId?: string,
): FrameReading => {
  const frames: FrameReading["frames"] = [];
  const unsubscribe = transport.subscribe(
    runId,
    {
      onClose: () => {},
      onError: () => {},
      onFrame: (frame) => {
        frames.push({ event: frame.event, id: frame.id });
      },
    },
    lastEventId === undefined ? undefined : { lastEventId },
  );

  return { frames, unsubscribe };
};

/** read subscribes to a run and records every event the subscriber is handed. */
const read = (transport: AgentTransport, runId: string): RunReading => {
  const events: AgentEvent[] = [];
  const unsubscribe = transport.subscribe(runId, {
    onClose: () => {},
    onError: () => {},
    onFrame: (frame) => {
      events.push(frame.event);
    },
  });

  return { events, unsubscribe };
};

describe("the scripted transport on a page outside a secure context", () => {
  test("a run still gets an id of its own", async () => {
    // `crypto.randomUUID` exists in a secure context only, and a scripted run is what a page
    // on a development server, reached by its LAN address, is most likely to be driving.
    const runtime = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: runtime.getRandomValues.bind(runtime),
    });
    const transport = createAgentScriptedTransport((): AgentEvent[] => []);

    const first = await startOf(transport);
    const second = await startOf(transport);

    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
  });
});

describe("a frame handler that rejects, on the scripted transport", () => {
  test("ends the read through onError with the fault as it was thrown", async () => {
    // The live reader reports a subscriber's own fault through onError and stops, so a run driven
    // offline settles the same way. Left uncaught, the fault is an unhandled rejection and the
    // subscriber hears nothing more, neither a close nor an error.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { text: "one", type: "message-delta" },
      { text: "two", type: "message-delta" },
      { reason: "completed", type: "done" },
    ]);
    const runId = await startOf(transport);
    const fault = new Error("the handler failed");
    const caller = new AbortController();
    const seen: string[] = [];
    const closes: string[] = [];
    const errors: unknown[] = [];

    transport.subscribe(
      runId,
      {
        onClose: (reason) => closes.push(reason),
        onError: (error) => errors.push(error),
        onFrame: async (frame) => {
          seen.push(frame.event.type);

          throw fault;
        },
      },
      { signal: caller.signal },
    );

    await eventually(() => expect(errors).toEqual([fault]));
    await Promise.resolve();

    // Exactly one of onClose and onError, and no frame after the one that failed.
    expect(seen).toEqual(["message-delta"]);
    expect(closes).toEqual([]);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  test("reports nothing once the subscriber has unsubscribed", async () => {
    // A teardown is silent on this transport as on the live one, whatever the handler it
    // interrupted goes on to do.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { reason: "completed", type: "done" },
    ]);
    const runId = await startOf(transport);
    const calls: string[] = [];
    let release: () => void = () => {};
    const handled = new Promise<void>((resolve) => {
      release = resolve;
    });

    const unsubscribe = transport.subscribe(runId, {
      onClose: () => calls.push("close"),
      onError: () => calls.push("error"),
      onFrame: async () => {
        calls.push("frame");
        await handled;

        throw new Error("the handler failed after the teardown");
      },
    });
    await eventually(() => expect(calls).toEqual(["frame"]));

    unsubscribe();
    release();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(calls).toEqual(["frame"]);
  });

  test("a terminal frame handled after the teardown fires no close", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { reason: "completed", type: "done" },
    ]);
    const runId = await startOf(transport);
    const calls: string[] = [];
    let unsubscribe: () => void = () => {};

    unsubscribe = transport.subscribe(runId, {
      onClose: () => calls.push("close"),
      onError: () => calls.push("error"),
      onFrame: async () => {
        calls.push("frame");
        // The subscriber leaves from inside its own handler, as the engine does on `done`.
        await Promise.resolve();
        unsubscribe();
      },
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(calls).toEqual(["frame"]);
  });
});

describe("a scripted run read again", () => {
  test("a second subscribe replays the run's history from its first event", async () => {
    // A reader that names no position is answered as the gateway answers one: with the run's
    // whole history.
    const transport = createAgentScriptedTransport((message): AgentEvent[] => [
      { text: message, type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport, "first");

    const first = read(transport, runId);
    await eventually(() => expect(first.events).toHaveLength(2));
    first.unsubscribe();

    const second = read(transport, runId);
    await eventually(() => expect(second.events).toHaveLength(2));
    expect(second.events).toEqual(first.events);

    // The replay runs into the live feed: what is pushed next follows the history.
    await transport.sendInput(runId, { content: "second", type: "user-message" });
    await eventually(() => expect(second.events).toHaveLength(4));
    expect(second.events.slice(2)).toEqual([
      { text: "second", type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    // The reader that left hears nothing more.
    expect(first.events).toHaveLength(2);
    second.unsubscribe();
  });

  test("two readers of one run each receive every event", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport);

    const first = read(transport, runId);
    const second = read(transport, runId);
    await eventually(() => expect(second.events).toHaveLength(1));

    transport.pushEvents(runId, [{ text: "more", type: "message-delta" }]);
    await eventually(() => expect(second.events).toHaveLength(2));
    expect(first.events).toEqual(second.events);
    first.unsubscribe();
    second.unsubscribe();
  });

  test("a replayed call or confirmation the run was answered for carries the settled marker", async () => {
    // The gateway marks a replayed call whose outcome its stream holds, and the marker is all
    // that stops a reader with no memory of the run from running the call a second time.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { input: {}, name: "test.write", target: "client", tool_call_id: "c1", type: "tool-call" },
      { input: {}, name: "test.write", target: "client", tool_call_id: "c2", type: "tool-call" },
      { name: "test.delete", tool_call_id: "k1", type: "confirm-required" },
      { name: "test.delete", tool_call_id: "k2", type: "confirm-required" },
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport);

    const first = read(transport, runId);
    await eventually(() => expect(first.events).toHaveLength(5));
    // A first delivery is live: nothing has answered it yet.
    expect(first.events.filter((event) => "settled" in event)).toEqual([]);
    first.unsubscribe();

    await transport.sendInput(runId, {
      ok: true,
      result: { summary: "done" },
      tool_call_id: "c1",
      type: "tool-result",
    });
    await transport.sendInput(runId, { approved: true, tool_call_id: "k1", type: "confirm" });

    const second = read(transport, runId);
    await eventually(() => expect(second.events).toHaveLength(6));
    second.unsubscribe();

    expect(
      second.events
        .filter((event) => event.type === "tool-call" || event.type === "confirm-required")
        .map((event) => ("tool_call_id" in event ? [event.tool_call_id, "settled" in event] : [])),
    ).toEqual([
      ["c1", true],
      ["c2", false],
      ["k1", true],
      ["k2", false],
    ]);
  });

  test("the answer to a client tool call is written to the stream, as the gateway echoes it", async () => {
    // The gateway mirrors back the outcome a run recorded for a call, and its stream holds it.
    // A reader with no memory of the run (a reload) is told the call is settled and then what
    // it settled as: with no echo it has a call and no outcome, and its transcript no row.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { input: {}, name: "test.write", target: "client", tool_call_id: "c1", type: "tool-call" },
      { input: {}, name: "test.write", target: "client", tool_call_id: "c2", type: "tool-call" },
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport);
    const live = read(transport, runId);
    await eventually(() => expect(live.events).toHaveLength(3));

    await transport.sendInput(runId, {
      ok: true,
      result: { summary: "done" },
      tool_call_id: "c1",
      type: "tool-result",
    });
    await transport.sendInput(runId, {
      code: "invalid-input",
      error: "The name is empty.",
      ok: false,
      tool_call_id: "c2",
      type: "tool-result",
    });

    const echoes: AgentEvent[] = [
      { data: { summary: "done" }, ok: true, tool_call_id: "c1", type: "tool-result" },
      { error: "The name is empty.", ok: false, tool_call_id: "c2", type: "tool-result" },
    ];
    // The reader that was listening hears each echo as it is written.
    await eventually(() => expect(live.events).toHaveLength(5));
    expect(live.events.slice(3)).toEqual(echoes);
    live.unsubscribe();

    // And a reader that opens the run afterwards is replayed them, after the calls they settle.
    const reloaded = read(transport, runId);
    await eventually(() => expect(reloaded.events).toHaveLength(5));
    reloaded.unsubscribe();
    expect(reloaded.events.slice(3)).toEqual(echoes);
    expect(reloaded.events.slice(0, 2).every((event) => "settled" in event)).toBe(true);
  });

  test("the answer to a call of a run that ended in the turn that called is written before its terminal event", async () => {
    // The stream holds its `done` already, and a read of the run closes on it: an echo written
    // after it would be read by no one.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { input: {}, name: "test.write", target: "client", tool_call_id: "c1", type: "tool-call" },
      { reason: "completed", type: "done" },
    ]);
    const runId = await startOf(transport);
    await transport.sendInput(runId, {
      ok: true,
      result: { summary: "done" },
      tool_call_id: "c1",
      type: "tool-result",
    });

    const reloaded = read(transport, runId);
    await eventually(() => expect(reloaded.events).toHaveLength(3));
    reloaded.unsubscribe();

    expect(reloaded.events).toEqual([
      {
        input: {},
        name: "test.write",
        settled: true,
        target: "client",
        tool_call_id: "c1",
        type: "tool-call",
      },
      { data: { summary: "done" }, ok: true, tool_call_id: "c1", type: "tool-result" },
      { reason: "completed", type: "done" },
    ]);
  });

  test("writes no second outcome for a call the stream already holds one for", async () => {
    // A script that states a call's outcome itself, or an answer sent twice, leaves one.
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { input: {}, name: "test.write", target: "client", tool_call_id: "c1", type: "tool-call" },
      { ok: true, summary: "Scripted.", tool_call_id: "c1", type: "tool-result" },
      { input: {}, name: "test.write", target: "client", tool_call_id: "c2", type: "tool-call" },
      { reason: "timeout", tool_call_id: "c2", type: "tool-abandoned" },
      { input: {}, name: "test.write", target: "client", tool_call_id: "c3", type: "tool-call" },
    ]);
    const runId = await startOf(transport);

    for (const toolCallId of ["c1", "c2", "c3", "c3"]) {
      await transport.sendInput(runId, { ok: true, tool_call_id: toolCallId, type: "tool-result" });
    }

    const reader = read(transport, runId);
    await eventually(() => expect(reader.events).toHaveLength(6));
    reader.unsubscribe();
    expect(reader.events.at(-1)).toEqual({ ok: true, tool_call_id: "c3", type: "tool-result" });
  });

  test("a frame carries its own id, the same on every delivery", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { text: "one", type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport);

    const first = readFrames(transport, runId);
    await eventually(() => expect(first.frames).toHaveLength(2));
    first.unsubscribe();
    const second = readFrames(transport, runId);
    await eventually(() => expect(second.frames).toHaveLength(2));
    second.unsubscribe();

    const ids = first.frames.map((frame) => frame.id);
    expect(ids.every((id) => typeof id === "string" && id !== "")).toBe(true);
    expect(new Set(ids).size).toBe(2);
    expect(second.frames.map((frame) => frame.id)).toEqual(ids);
  });

  test("a subscriber that names a position is handed what follows it, and then the live feed", async () => {
    // What the gateway does with a Last-Event-ID: the reader keeps what it holds and reads on.
    const transport = createAgentScriptedTransport((message): AgentEvent[] => [
      { text: message, type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport, "first");

    const first = readFrames(transport, runId);
    await eventually(() => expect(first.frames).toHaveLength(2));
    first.unsubscribe();

    const afterTheDelta = readFrames(transport, runId, first.frames[0]?.id);
    await eventually(() => expect(afterTheDelta.frames).toHaveLength(1));
    expect(afterTheDelta.frames[0]).toEqual(first.frames[1]);
    afterTheDelta.unsubscribe();

    const afterEverything = readFrames(transport, runId, first.frames[1]?.id);
    await transport.sendInput(runId, { content: "second", type: "user-message" });
    await eventually(() => expect(afterEverything.frames).toHaveLength(2));
    expect(afterEverything.frames.map((frame) => frame.event)).toEqual([
      { text: "second", type: "message-delta" },
      { type: "awaiting-input" },
    ]);
    afterEverything.unsubscribe();
  });

  test("a position the run never named is read as none: the history from its first event", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { type: "awaiting-input" },
    ]);
    const runId = await startOf(transport);

    const reader = readFrames(transport, runId, "a position of another run");
    await eventually(() => expect(reader.frames).toHaveLength(1));
    reader.unsubscribe();
  });

  test("the echo written before a run's terminal event is read by a reader that stands before it", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { input: {}, name: "t", target: "client", tool_call_id: "c1", type: "tool-call" },
      { reason: "completed", type: "done" },
    ]);
    const runId = await startOf(transport);
    const call = readFrames(transport, runId);
    await eventually(() => expect(call.frames).toHaveLength(2));
    await transport.sendInput(runId, { ok: true, tool_call_id: "c1", type: "tool-result" });

    const afterTheCall = readFrames(transport, runId, call.frames[0]?.id);
    await eventually(() => expect(afterTheCall.frames).toHaveLength(2));
    expect(afterTheCall.frames.map((frame) => frame.event.type)).toEqual(["tool-result", "done"]);
    // The echo's id is its own: no frame of the run shares it.
    expect(new Set([...call.frames, ...afterTheCall.frames].map((frame) => frame.id)).size).toBe(3);
  });

  test("a reader that stands past the run's terminal event is closed with nothing to read", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => [
      { reason: "completed", type: "done" },
    ]);
    const runId = await startOf(transport);
    const whole = readFrames(transport, runId);
    await eventually(() => expect(whole.frames).toHaveLength(1));

    const closes: string[] = [];
    const frames: unknown[] = [];
    transport.subscribe(
      runId,
      {
        onClose: (reason) => closes.push(reason),
        onError: () => {},
        onFrame: (frame) => {
          frames.push(frame);
        },
      },
      { lastEventId: whole.frames[0]?.id },
    );

    await eventually(() => expect(closes).toEqual(["ended"]));
    expect(frames).toEqual([]);
  });

  test("events pushed at a run that was never started go nowhere", async () => {
    const transport = createAgentScriptedTransport((): AgentEvent[] => []);

    transport.pushEvents("never-started", [{ type: "awaiting-input" }]);
    transport.endRun("never-started");

    expect(await collect(transport, "never-started")).toEqual([]);
  });
});
