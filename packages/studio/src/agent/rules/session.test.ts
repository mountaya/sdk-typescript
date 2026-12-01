import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import { type AgentBus, agentToolBus } from "../../../test/agentTestHelpers.js";
import { registerStudioTools as registerContractedTools } from "../../bus/rules/studioRegistry.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { createStudioHandlers } from "../../handlers/index.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioTool, StudioToolContext } from "../../viewer/rules/context.js";

/**
 * registerTerrainTool loads the ONE verb these runs dispatch onto a bus.
 *
 * One rather than the whole set, and that is the subject: what is under test is the round trip
 * from a model tool call to a posted result, so a bus carrying a single tool makes a dispatch
 * for anything else answer `unknown-tool` instead of quietly succeeding somewhere else.
 */
const registerTerrainTool = (bus: AgentBus): void => {
  registerContractedTools(bus, {
    "studio.terrain.set": createStudioHandlers()["studio.terrain.set"],
  });
};

import type { AgentRunCreateParams } from "@mountaya/client";
import type {
  AgentEvent,
  AgentInput,
  AgentStreamFrame,
  AgentTransport,
} from "@mountaya/client/events";
import {
  AgentEngine,
  type AgentObserver,
  createAgentScriptedTransport,
  type ServerToolConfirmation,
  type ToolActivityOutcome,
} from "@mountaya/elements/agent";

import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";

/**
 * RecordingTransport is a persistent-stream transport (one stream per run) that
 * also records every input the session posts back and counts how many times the
 * events stream is opened, so a test can assert both the session's reactions and
 * that a follow-up rides the SAME open stream rather than re-opening one.
 */
interface RecordingTransport {
  eventsOpenCount: () => number;
  inputs: AgentInput[];
  transport: AgentTransport;
}

/**
 * recordingTransport drives a run's single persistent stream from the scripted
 * turns and records what the session posts back. The start message pushes
 * `turns[0]`, the next user-message pushes `turns[1]`, and so on, all over one
 * open stream, so a conversation's final turn must end in a terminal `done` for
 * the session's consumer to settle. Each subscribe counts as one stream open.
 */
const recordingTransport = (turns: AgentEvent[][]): RecordingTransport => {
  const inputs: AgentInput[] = [];
  const queue = [...turns];
  let eventsOpened = 0;

  // The scripted transport resolves each message to the next queued turn; the
  // session never reads message content here, so identity is irrelevant.
  const scripted = createAgentScriptedTransport(() => queue.shift() ?? []);

  const transport: AgentTransport = {
    sendInput: async (runId, input) => {
      inputs.push(input);
      await scripted.sendInput(runId, input);
    },
    startRun: (params) => scripted.startRun(params),
    subscribe: (runId, handlers, options) => {
      eventsOpened += 1;

      return scripted.subscribe(runId, handlers, options);
    },
  };

  return { eventsOpenCount: () => eventsOpened, inputs, transport };
};

/**
 * framesTransport is a controllable transport: each subscribe delivers one scripted
 * list of frames through onFrame, then fires onClose: "terminal" if the list ended
 * in a terminal frame, else "ended". A list with no terminal models the gateway
 * hanging up mid-run, so the session reconnects. The script is either one list per
 * open (a later open than the script covers delivers nothing) or a resolver asked
 * per open, which is how a test models a gateway that behaves the same way for as
 * long as it is asked to. It records the lastEventId each subscribe opened with and
 * the clock time of each open, so a test can assert both the resume position and
 * the backoff the session waited between reconnects.
 */
const framesTransport = (
  streams: AgentStreamFrame[][] | ((open: number) => AgentStreamFrame[]),
): { openedAt: number[]; opens: (string | undefined)[]; transport: AgentTransport } => {
  const opens: (string | undefined)[] = [];
  const openedAt: number[] = [];

  const framesFor = (open: number): AgentStreamFrame[] =>
    typeof streams === "function" ? streams(open) : (streams[open] ?? []);

  const transport: AgentTransport = {
    sendInput: async () => {},
    startRun: async () => ({ runId: "run_frames" }),
    subscribe: (_runId, handlers, options) => {
      const frames = framesFor(opens.length);
      opens.push(options?.lastEventId);
      openedAt.push(Date.now());
      let aborted = false;

      void (async () => {
        let terminal = false;
        for (const frame of frames) {
          if (aborted) {
            return;
          }

          await handlers.onFrame(frame);
          if (frame.event.type === "done") {
            terminal = true;
            break;
          }
        }

        // An abort is the subscriber's own teardown, so it fires no callback.
        if (!aborted) {
          handlers.onClose(terminal ? "terminal" : "ended");
        }
      })();

      return () => {
        aborted = true;
      };
    },
  };

  return { openedAt, opens, transport };
};

/**
 * parkingTransport is a controllable transport whose stream delivers one frame
 * and then parks forever: it never fires a terminal or a close on its own, so the
 * only thing that can unwind the session's consumer is the abort the returned
 * unsubscribe trips. It records the abort signal each subscribe opened with, how
 * many times the session invoked the unsubscribe, and the inputs the session posts
 * back, so a test can assert that close/dispose tear the stream down from BOTH
 * sides (and that dispose posts nothing).
 */
const parkingTransport = (): {
  inputs: AgentInput[];
  signalOf: () => AbortSignal | undefined;
  transport: AgentTransport;
  unsubscribes: () => number;
} => {
  const inputs: AgentInput[] = [];
  let signal: AbortSignal | undefined;
  let unsubscribes = 0;

  const transport: AgentTransport = {
    sendInput: async (_runId, input) => {
      inputs.push(input);
    },
    startRun: async () => ({ runId: "run_park" }),
    subscribe: (_runId, handlers, options) => {
      signal = options?.signal;

      void handlers.onFrame({ event: { text: "working", type: "message-delta" }, id: "1" });
      // No further frame, terminal, or close: the consumer parks until the
      // unsubscribe aborts, mirroring fetch's reader rejecting on abort.

      return () => {
        unsubscribes += 1;
      };
    },
  };

  return { inputs, signalOf: () => signal, transport, unsubscribes: () => unsubscribes };
};

/**
 * terminalTransport delivers one frame and then a terminal `done`, with no close
 * of its own: the session decides the run is over from the frame itself. It
 * records unsubscribe calls so a test can assert the session-decided terminal
 * releases the subscription rather than leaning on the abort alone.
 */
const terminalTransport = (): {
  transport: AgentTransport;
  unsubscribes: () => number;
} => {
  let unsubscribes = 0;

  const transport: AgentTransport = {
    sendInput: async () => {},
    startRun: async () => ({ runId: "run_terminal" }),
    subscribe: (_runId, handlers) => {
      void (async () => {
        await handlers.onFrame({
          event: { text: "done thinking", type: "message-delta" },
          id: "1",
        });
        await handlers.onFrame({ event: { reason: "completed", type: "done" }, id: "2" });
      })();

      return () => {
        unsubscribes += 1;
      };
    },
  };

  return { transport, unsubscribes: () => unsubscribes };
};

/**
 * studioContext builds a tool context whose terrain tool actually mutates a real
 * UI store, so a dispatched tool call has an observable effect. The terrain tool
 * is an embed-capable display verb, so the context carries the real signed-in
 * studio agent grant (authenticated + the additive embed display peer), matching
 * StudioProvider.
 */
const studioContext = (): StudioToolContext => ({
  capabilities: new Set(["authenticated", "embedding"]),
  confirm: async () => true,
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

/**
 * confirmableClientTool is a destructive CLIENT tool used to exercise the in-chat
 * confirmation DENY path: when ctx.confirm rejects, the bus refuses the tool with the
 * stable `confirmation-denied` code, which the session must settle as `abandoned` (a
 * user's choice) rather than `error` (a failure the red glyph is reserved for).
 */
const confirmableClientTool: StudioTool = {
  capability: "authenticated",
  description: "A destructive client tool that requires the user's confirmation before it runs.",
  handler: () => ({ ok: true, summary: "ran" }),
  input: z.object({}),
  name: "test.confirmable",
  requiresConfirmation: true,
};

/**
 * readingClientTool stands in for the read tools whose whole purpose is the
 * payload: a terrain grid, the studio snapshot, the overlay catalog. Its
 * summary deliberately carries only a count, the way the real ones do, so a test
 * asserting the model can reason about the readings has to prove `data` itself
 * crossed the wire.
 */
const readingClientTool: StudioTool = {
  capability: "authenticated",
  description: "A read tool whose answer is its structured payload, not its summary.",
  handler: () => ({
    data: { count: 2, samples: [{ elevation: 2_143 }, { elevation: 2_201 }] },
    ok: true,
    summary: "Sampled 2 points.",
  }),
  input: z.object({}),
  name: "test.reading",
};

describe("the agent session", () => {
  test("posts a read tool's structured data back, not just its summary", async () => {
    const bus = agentToolBus();
    bus.register(readingClientTool);
    const { inputs, transport } = recordingTransport([
      [
        {
          input: {},
          name: "test.reading",
          target: "client",
          tool_call_id: "call_read",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    }).start("sample the ground", "org-1");

    const toolResult = inputs.find((input) => input.type === "tool-result");
    expect(toolResult).toEqual({
      ok: true,
      result: {
        data: { count: 2, samples: [{ elevation: 2_143 }, { elevation: 2_201 }] },
        summary: "Sampled 2 points.",
      },
      tool_call_id: "call_read",
      type: "tool-result",
    });
  });

  test("surfaces checks-unmet to the observer without ending the run", async () => {
    const bus = agentToolBus();
    const { transport } = recordingTransport([
      [
        { content: "Rerouted it.", message_index: 0, type: "message" },
        { type: "checks-unmet", unmet: ["a draft segment is open for you to save"] },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const warnings: (readonly string[])[] = [];
    const states: string[] = [];
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {
        onChecksUnmet: (unmet) => warnings.push(unmet),
        onStateChange: (state) => states.push(state),
      },
      transport,
    }).start("reroute this", "org-1");

    expect(warnings).toEqual([["a draft segment is open for you to save"]]);

    // Informational, never terminal: the run still settles into awaiting_input
    // after it, so the warning cannot cost the user their conversation.
    expect(states).toContain("awaiting_input");
  });

  test("dispatches a client tool call through the bus and posts the result back", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();
    const { inputs, transport } = recordingTransport([
      [
        { text: "Switching base layer. ", type: "message-delta" },
        {
          input: { terrain: "satellite" },
          name: "studio.terrain.set",
          target: "client",
          tool_call_id: "call_1",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const deltas: string[] = [];
    const observer: AgentObserver = { onMessageDelta: (text) => deltas.push(text) };
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer,
      transport,
    }).start("show satellite", "org-1");

    expect(ctx.ui.getState().terrain).toBe("satellite");
    expect(deltas.join("")).toContain("Switching");

    const toolResult = inputs.find((input) => input.type === "tool-result");
    // A tool that changes state and returns no payload sends its summary alone:
    // the envelope stays minimal rather than carrying an empty `data`.
    expect(toolResult).toEqual({
      ok: true,
      result: { summary: expect.any(String) },
      tool_call_id: "call_1",
      type: "tool-result",
    });
    // A successful result omits the failure code entirely; only a failing result
    // carries one.
    expect(toolResult).not.toHaveProperty("code");
  });

  test("a failed tool-result post is a turn-level fault, not a failed start", async () => {
    // `start()` awaits the whole consume loop, so an unguarded throw in the frame
    // handler would surface to the caller as a START rejection: the host would render
    // "could not start" on turn twelve and drop the run id, leaving the still-alive
    // gateway run unreachable. The post is guarded instead: the fault is reported into
    // the conversation and the run stays open.
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();

    let deliver: ((frame: AgentStreamFrame) => void) | undefined;
    const transport: AgentTransport = {
      sendInput: async () => {
        throw new Error("network");
      },
      startRun: async () => ({ runId: "run_post_fault" }),
      subscribe: (_runId, handlers) => {
        deliver = (frame) => {
          void handlers.onFrame(frame);
        };

        return () => {};
      },
    };

    const errors: string[] = [];
    const session = new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: { onError: (message) => errors.push(message) },
      transport,
    });

    const running = session.start("show satellite", "org-1");
    await vi.waitFor(() => expect(deliver).toBeDefined());

    deliver?.({
      event: {
        input: { terrain: "satellite" },
        name: "studio.terrain.set",
        target: "client",
        tool_call_id: "call_1",
        type: "tool-call",
      },
      id: "1",
    });

    await vi.waitFor(() => expect(errors).toHaveLength(1));

    // The tool still ran; only the report of it failed to reach the gateway.
    expect(ctx.ui.getState().terrain).toBe("satellite");
    // Empty, so the host resolves it to its own localized generic line rather than
    // showing the fetch rejection's internal English.
    expect(errors[0]).toBe("");

    // The run is still live and still consuming: the terminal frame settles it
    // normally, and start() resolves rather than rejecting.
    deliver?.({ event: { reason: "completed", type: "done" }, id: "2" });
    await expect(running).resolves.toBeUndefined();
  });

  test("emits tool activity with the tool name on dispatch, then the result summary", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        {
          input: { terrain: "satellite" },
          name: "studio.terrain.set",
          target: "client",
          tool_call_id: "call_1",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const activity: string[] = [];
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolActivity: (summary) => activity.push(summary) },
      transport,
    }).start("show satellite", "org-1");

    // The tool name lands first as the dispatch begins; the bus's human summary
    // refines it once the call settles, so the line tracks start to finish.
    expect(activity[0]).toBe("studio.terrain.set");
    expect(activity.length).toBeGreaterThanOrEqual(2);
    expect(activity.at(-1)).toEqual(expect.any(String));
    expect(activity.at(-1)).not.toBe("studio.terrain.set");
  });

  test("emits the structured tool call name, input, and id before dispatching it", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        {
          input: { terrain: "satellite" },
          name: "studio.terrain.set",
          target: "client",
          tool_call_id: "call_1",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    // The structured twin of onToolActivity carries the name, the raw input, AND
    // the call id, so a host can derive the workspace target the call will touch
    // and record a durable activity row keyed by the id rather than only the
    // display string.
    const calls: { id: string; input: unknown; name: string }[] = [];
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolCall: (name, input, id) => calls.push({ id, input, name }) },
      transport,
    }).start("show satellite", "org-1");

    expect(calls).toEqual([
      { id: "call_1", input: { terrain: "satellite" }, name: "studio.terrain.set" },
    ]);
  });

  test("settles a client tool activity with ok and the summary after the bus dispatch", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        {
          input: { terrain: "satellite" },
          name: "studio.terrain.set",
          target: "client",
          tool_call_id: "call_1",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    // The result twin settles the recorded activity row: a successful dispatch
    // reports ok with the bus's human summary, keyed by the same call id.
    const results: { id: string; outcome: ToolActivityOutcome }[] = [];
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolResult: (id, outcome) => results.push({ id, outcome }) },
      transport,
    }).start("show satellite", "org-1");

    expect(results).toHaveLength(1);
    expect(results[0]?.id).toBe("call_1");
    expect(results[0]?.outcome.status).toBe("ok");
    expect(results[0]?.outcome.summary).toEqual(expect.any(String));
  });

  test("settles a client tool activity with error when the bus rejects the call", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        {
          input: { terrain: "" },
          name: "studio.terrain.set",
          target: "client",
          tool_call_id: "call_bad",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const results: { id: string; outcome: ToolActivityOutcome }[] = [];
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolResult: (id, outcome) => results.push({ id, outcome }) },
      transport,
    }).start("break it", "org-1");

    expect(results).toHaveLength(1);
    expect(results[0]?.id).toBe("call_bad");
    expect(results[0]?.outcome.status).toBe("error");
    expect(results[0]?.outcome.error).toEqual(expect.any(String));
  });

  test("settles a declined client tool as abandoned, not error, and still posts the decline", async () => {
    const bus = agentToolBus();
    bus.register(confirmableClientTool);
    // The user denies the in-chat confirmation, so the bus refuses the tool with the
    // stable `confirmation-denied` code rather than running it.
    const ctx: StudioToolContext = { ...studioContext(), confirm: async () => false };
    const { inputs, transport } = recordingTransport([
      [
        {
          input: {},
          name: "test.confirmable",
          target: "client",
          tool_call_id: "call_denied",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const results: { id: string; outcome: ToolActivityOutcome }[] = [];
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolResult: (id, outcome) => results.push({ id, outcome }) },
      transport,
    }).start("delete it", "org-1");

    // A decline reads as abandoned (dimmed), like a dropped server tool, never the red
    // error a genuine rejection settles as.
    expect(results).toEqual([{ id: "call_denied", outcome: { status: "abandoned" } }]);
    // The decline is still posted back to the gateway as a failing tool-result, exactly
    // as a rejection is: the run learns the tool did not run.
    const toolResult = inputs.find((input) => input.type === "tool-result");
    expect(toolResult).toMatchObject({ ok: false, tool_call_id: "call_denied" });
  });

  test("settles an activity from a server tool-result the host saw no call for", async () => {
    const ctx = studioContext();
    // A SERVER tool emits a result with no preceding tool-call, so the host settles
    // an id it never recorded a running row for.
    const { transport } = recordingTransport([
      [
        {
          ok: true,
          summary: "Computed a 12 km route",
          tool_call_id: "call_server",
          type: "tool-result",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const results: { id: string; outcome: ToolActivityOutcome }[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolResult: (id, outcome) => results.push({ id, outcome }) },
      transport,
    }).start("plan a route", "org-1");

    expect(results).toEqual([
      { id: "call_server", outcome: { status: "ok", summary: "Computed a 12 km route" } },
    ]);
  });

  test("settles an activity as abandoned when a server tool is dropped", async () => {
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        { tool_call_id: "call_dropped", type: "tool-abandoned" },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const results: { id: string; outcome: ToolActivityOutcome }[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolResult: (id, outcome) => results.push({ id, outcome }) },
      transport,
    }).start("do a thing", "org-1");

    expect(results).toEqual([{ id: "call_dropped", outcome: { status: "abandoned" } }]);
  });

  test("surfaces a server tool-result summary as tool activity", async () => {
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        {
          ok: true,
          summary: "Computed a 12 km route",
          tool_call_id: "call_server",
          type: "tool-result",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const activity: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: { onToolActivity: (summary) => activity.push(summary) },
      transport,
    }).start("plan a route", "org-1");

    expect(activity).toContain("Computed a 12 km route");
  });

  test("forwards the start context to the transport's startRun", async () => {
    const bus = agentToolBus();
    const ctx = studioContext();
    // Record the params start passes to startRun, then settle the run with a
    // terminal frame so the session's consumer unwinds.
    const startParams: AgentRunCreateParams[] = [];
    const transport: AgentTransport = {
      sendInput: async () => {},
      startRun: async (params) => {
        startParams.push(params);

        return { runId: "run_ctx" };
      },
      subscribe: (_runId, handlers) => {
        void handlers.onFrame({ event: { reason: "completed", type: "done" } });

        return () => {};
      },
    };

    const context = { selection: { id: "seg-a", kind: "segment" } };
    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: {},
      transport,
    }).start("inspect this segment", "org-ctx", context);

    expect(startParams[0]?.context).toEqual(context);
    // The resource organization id is forwarded on the same params object.
    expect(startParams[0]?.organization_id).toBe("org-ctx");
  });

  test("opens the run on the routed tool set, then re-routes it mid-run", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    bus.register(readingClientTool);
    const ctx = studioContext();

    // The surface the router has currently selected. Routing happens mid-run, so
    // the test drives the stream: it holds the run open, moves the surface, and
    // only then delivers the terminal frame.
    let surface = new Set(["studio.terrain.set"]);
    const inputs: AgentInput[] = [];
    const started: AgentRunCreateParams[] = [];
    let deliver: ((frame: AgentStreamFrame) => void) | undefined;
    const transport: AgentTransport = {
      sendInput: async (_runId, input) => {
        inputs.push(input);
      },
      startRun: async (params) => {
        started.push(params);

        return { runId: "run_route" };
      },
      subscribe: (_runId, handlers) => {
        deliver = (frame) => {
          void handlers.onFrame(frame);
        };

        return () => {};
      },
    };

    // A session whose credential lets a run's model reach the server tools routes them: under a
    // publishable key it would name none.
    const session = new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: {},
      routesServerTools: true,
      toolSurface: () => surface,
      transport,
    });

    const running = session.start("how steep is this", "org-route");
    await vi.waitFor(() => expect(deliver).toBeDefined());

    // The run OPENS routed, not just later turns: a one-shot conversation would
    // otherwise never see the benefit.
    expect(started[0]?.client_tools?.map((entry) => entry.name)).toEqual(["studio.terrain.set"]);

    // The server-tool allowlist is the routed set's other half. Without it, the
    // gateway keeps every server tool in front of the model on every turn, the
    // raw-query escape hatch routing exists to withhold included.
    expect(started[0]?.server_tools).toEqual(["studio.terrain.set"]);

    surface = new Set(["test.reading"]);
    await session.routeTools();

    deliver?.({ event: { reason: "completed", type: "done" } });
    await running;

    const update = inputs.find((input) => input.type === "manifest-update");
    expect(update?.type === "manifest-update" && update.client_tools?.map((e) => e.name)).toEqual([
      "test.reading",
    ]);
    expect(update?.type === "manifest-update" && update.server_tools).toEqual(["test.reading"]);
  });

  test("an unchanged surface sends no manifest update", async () => {
    // The tool array is the outermost part of the cached prompt prefix, so
    // re-sending it every turn would invalidate the cache every turn.
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();

    const inputs: AgentInput[] = [];
    let deliver: ((frame: AgentStreamFrame) => void) | undefined;
    const transport: AgentTransport = {
      sendInput: async (_runId, input) => {
        inputs.push(input);
      },
      startRun: async () => ({ runId: "run_stable" }),
      subscribe: (_runId, handlers) => {
        deliver = (frame) => {
          void handlers.onFrame(frame);
        };

        return () => {};
      },
    };

    const session = new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: {},
      toolSurface: () => new Set(["studio.terrain.set"]),
      transport,
    });

    const running = session.start("how steep is this", "org-stable");
    await vi.waitFor(() => expect(deliver).toBeDefined());

    await session.routeTools();
    await session.routeTools();

    deliver?.({ event: { reason: "completed", type: "done" } });
    await running;

    expect(inputs.filter((input) => input.type === "manifest-update")).toHaveLength(0);
  });

  test("a manifest update the run never took is re-signalled on the next call", async () => {
    // The routed set is recorded only once the POST resolves. Recorded before it, a
    // failed update would pin the run to the PREVIOUS tool set: the host treats routing
    // as advisory and swallows the rejection, so every later identical selection would
    // short-circuit and the model would keep reaching tools this selection withdrew.
    const bus = agentToolBus();
    registerTerrainTool(bus);
    bus.register(readingClientTool);
    const ctx = studioContext();

    let surface = new Set(["studio.terrain.set"]);
    const attempts: AgentInput[] = [];
    let refuse = true;
    let deliver: ((frame: AgentStreamFrame) => void) | undefined;
    const transport: AgentTransport = {
      sendInput: async (_runId, input) => {
        attempts.push(input);
        if (refuse && input.type === "manifest-update") {
          throw new Error("manifest update refused");
        }
      },
      startRun: async () => ({ runId: "run_refused" }),
      subscribe: (_runId, handlers) => {
        deliver = (frame) => {
          void handlers.onFrame(frame);
        };

        return () => {};
      },
    };

    const session = new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: {},
      toolSurface: () => surface,
      transport,
    });

    const running = session.start("how steep is this", "org-refused");
    await vi.waitFor(() => expect(deliver).toBeDefined());

    surface = new Set(["test.reading"]);
    await expect(session.routeTools()).rejects.toThrow("manifest update refused");

    // The SAME selection, unchanged: it must go out again rather than read as already
    // delivered, because the run is still holding the set it was opened with.
    refuse = false;
    await session.routeTools();

    deliver?.({ event: { reason: "completed", type: "done" } });
    await running;

    const updates = attempts.filter((input) => input.type === "manifest-update");
    expect(updates).toHaveLength(2);
    for (const update of updates) {
      expect(update.type === "manifest-update" && update.client_tools?.map((e) => e.name)).toEqual([
        "test.reading",
      ]);
    }

    // And once it landed, the record is honest again: a third call sends nothing.
    await session.routeTools();
    expect(attempts.filter((input) => input.type === "manifest-update")).toHaveLength(2);
  });

  test("routing before a run exists costs nothing rather than throwing", async () => {
    // A surface change while the panel is idle must not be an error: the next
    // start() sends the current selection as the run's seed anyway.
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const { inputs, transport } = recordingTransport([[{ reason: "completed", type: "done" }]]);

    const session = new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      toolSurface: () => new Set(["studio.terrain.set"]),
      transport,
    });

    await expect(session.routeTools()).resolves.toBeUndefined();
    expect(inputs).toHaveLength(0);
  });

  test("no router means the whole permitted set, exactly as before", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    bus.register(readingClientTool);
    const started: AgentRunCreateParams[] = [];
    const transport: AgentTransport = {
      sendInput: async () => {},
      startRun: async (params) => {
        started.push(params);

        return { runId: "run_unrouted" };
      },
      subscribe: (_runId, handlers) => {
        void handlers.onFrame({ event: { reason: "completed", type: "done" } });

        return () => {};
      },
    };

    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    }).start("hello", "org-unrouted");

    expect(started[0]?.client_tools?.map((entry) => entry.name).sort()).toEqual([
      "studio.terrain.set",
      "test.reading",
    ]);
  });

  test("flags the read-only tools so the run knows what its transcript may drop", async () => {
    // The run compacts by dropping superseded READS. A tool the browser does not
    // flag is treated as mutating and kept verbatim, so a missing flag costs
    // tokens; a wrong one would erase the record of a real change.
    const bus = agentToolBus();
    registerContractedTools(bus, createStudioHandlers());

    const startParams: AgentRunCreateParams[] = [];
    const transport: AgentTransport = {
      sendInput: async () => {},
      startRun: async (params) => {
        startParams.push(params);

        return { runId: "run_readonly" };
      },
      subscribe: (_runId, handlers) => {
        void handlers.onFrame({ event: { reason: "completed", type: "done" } });

        return () => {};
      },
    };

    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    }).start("what is open", "org-readonly");

    const manifest = startParams[0]?.client_tools ?? [];
    const byName = new Map(manifest.map((entry) => [entry.name, entry]));

    // studio.state.get is classified `read` by its playbook entry.
    expect(byName.get("studio.state.get")?.read_only).toBe(true);
    // A mutating tool carries no flag at all, rather than an explicit false.
    expect(byName.get("studio.terrain.set")).not.toHaveProperty("read_only");
  });

  test("flags the tools that interrupt the user, and only those", async () => {
    // A model that cannot tell which tools raise a modal cannot sequence around
    // them, so it stalls a multi-step run on a confirmation it did not expect.
    const bus = agentToolBus();
    bus.register(confirmableClientTool);
    registerTerrainTool(bus);

    const startParams: AgentRunCreateParams[] = [];
    const transport: AgentTransport = {
      sendInput: async () => {},
      startRun: async (params) => {
        startParams.push(params);

        return { runId: "run_confirms" };
      },
      subscribe: (_runId, handlers) => {
        void handlers.onFrame({ event: { reason: "completed", type: "done" } });

        return () => {};
      },
    };

    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    }).start("clean this up", "org-confirms");

    const manifest = startParams[0]?.client_tools ?? [];
    const byName = new Map(manifest.map((entry) => [entry.name, entry]));

    expect(byName.get("test.confirmable")?.confirms).toBe(true);
    // Absent rather than false: an explicit flag on every other tool would cost
    // bytes on the run-start upload for no signal. Assert the entry is there
    // first, so a tool missing from the manifest cannot satisfy this vacuously.
    expect(byName.has("studio.terrain.set")).toBe(true);
    expect(byName.get("studio.terrain.set")).not.toHaveProperty("confirms");
  });

  test("posts a failing tool result with the bus's failure code when the bus rejects the call", async () => {
    const bus = agentToolBus();
    registerTerrainTool(bus);
    const ctx = studioContext();
    const { inputs, transport } = recordingTransport([
      [
        {
          input: { terrain: "" },
          name: "studio.terrain.set",
          target: "client",
          tool_call_id: "call_bad",
          type: "tool-call",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    await new AgentEngine({
      bus,
      confirmServerTool: async () => true,
      ctx,
      observer: {},
      transport,
    }).start("break it", "org-1");

    const toolResult = inputs.find((input) => input.type === "tool-result");
    expect(toolResult?.type).toBe("tool-result");
    // The bus classifies the Zod rejection as `invalid-input`; the session forwards
    // that code alongside the error so the run learns the failure is not retryable
    // rather than having to parse the human-readable message.
    expect(toolResult).toMatchObject({
      code: "invalid-input",
      ok: false,
      tool_call_id: "call_bad",
    });
  });

  test("routes a server tool confirmation through the host gate and signals the decision", async () => {
    const ctx = studioContext();
    const { inputs, transport } = recordingTransport([
      [
        {
          name: "studio.itinerary.delete",
          tool_call_id: "call_confirm",
          type: "confirm-required",
        },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const seen: ServerToolConfirmation[] = [];
    const confirmServerTool = vi.fn(async (confirmation: ServerToolConfirmation) => {
      seen.push(confirmation);

      return true;
    });

    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool,
      ctx,
      observer: {},
      transport,
    }).start("delete it", "org-1");

    expect(confirmServerTool).toHaveBeenCalledOnce();
    // The name is the whole confirmation: the event carries no prose for the host to show.
    expect(seen).toEqual([{ name: "studio.itinerary.delete" }]);
    expect(inputs).toContainEqual({
      approved: true,
      tool_call_id: "call_confirm",
      type: "confirm",
    });
  });

  test("accumulates streamed deltas, settles on awaiting_input, then ends on done", async () => {
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        { text: "Hello", type: "message-delta" },
        { text: ", world", type: "message-delta" },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const deltas: string[] = [];
    const states: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: {
        onMessageDelta: (text) => deltas.push(text),
        onStateChange: (state) => states.push(state),
      },
      transport,
    }).start("greet", "org-1");

    expect(deltas.join("")).toBe("Hello, world");
    expect(states).toEqual(["running", "awaiting_input", "ended"]);
  });

  test("hands the host each settled message with the index the run numbered it", async () => {
    // The index is the number a rating on that message has to carry back, and the
    // host cannot derive it: after a reload mid-run it holds no transcript at all,
    // so a count taken from the replies it is showing restarts at zero while the
    // run's is already higher. Losing it here would put the mislabel back with
    // nothing downstream able to notice.
    const ctx = studioContext();
    const { transport } = recordingTransport([
      [
        { content: "Here is the next leg.", message_index: 5, type: "message" },
        { content: "And the one after.", message_index: 6, type: "message" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const messages: { content: string; messageIndex?: number }[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: { onMessage: (content, messageIndex) => messages.push({ content, messageIndex }) },
      transport,
    }).start("carry on", "org-1");

    expect(messages).toEqual([
      { content: "Here is the next leg.", messageIndex: 5 },
      { content: "And the one after.", messageIndex: 6 },
    ]);
  });

  test("an error event surfaces its message and code, and the done that follows ends the run", async () => {
    const ctx = studioContext();
    // Every run error carries a `code`, and `run-failed` is the generic one: the host picks its
    // copy from the code. The error is published only as the run ends, and the terminal `done`
    // that follows it is what settles the run and says how it ended, so the host re-enables
    // input on the `done` and never before it.
    const { transport } = recordingTransport([
      [
        { code: "run-failed", message: "something broke", type: "error" },
        { reason: "failed", type: "done" },
      ],
    ]);

    const errors: { code?: string; message: string }[] = [];
    const order: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: {
        onError: (message, code) => {
          errors.push({ code, message });
          order.push("error");
        },
        onRunEnd: (reason) => order.push(`end ${reason}`),
        onStateChange: (state) => order.push(state),
      },
      transport,
    }).start("go", "org-1");

    expect(errors).toEqual([{ code: "run-failed", message: "something broke" }]);
    expect(order).toEqual(["running", "error", "end failed", "ended"]);
  });

  test("a rate-limited error event passes the code through so the host can show specific copy", async () => {
    const ctx = studioContext();
    // The gateway tags a provider rate-limit with `code: "rate-limited"`; the session must
    // forward it verbatim through onError so the host maps it to a distinct "try again in a
    // moment" message instead of the generic one. The `done` after it carries the same reason
    // as the run's own.
    const { transport } = recordingTransport([
      [
        { code: "rate-limited", message: "provider rate limited", type: "error" },
        { reason: "rate-limited", type: "done" },
      ],
    ]);

    const errors: { code?: string; message: string }[] = [];
    const order: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: {
        onError: (message, code) => {
          errors.push({ code, message });
          order.push("error");
        },
        onRunEnd: (reason) => order.push(`end ${reason}`),
        onStateChange: (state) => order.push(state),
      },
      transport,
    }).start("go", "org-1");

    expect(errors).toEqual([{ code: "rate-limited", message: "provider rate limited" }]);
    expect(order).toEqual(["running", "error", "end rate-limited", "ended"]);
  });

  test("a budget-exhausted event surfaces the dimension tagged with the budget-exhausted code, and the done that follows ends the run", async () => {
    const ctx = studioContext();
    // The gateway reports the exhausted dimension as the reason (`cost`); the
    // session must forward it tagged with the `budget-exhausted` code so the host
    // maps it to per-dimension usage-limit copy instead of showing the raw reason.
    const { transport } = recordingTransport([
      [
        { reason: "cost", type: "budget-exhausted" },
        { reason: "budget-exhausted", type: "done" },
      ],
    ]);

    const errors: { code?: string; message: string }[] = [];
    const order: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: {
        onError: (message, code) => {
          errors.push({ code, message });
          order.push("error");
        },
        onRunEnd: (reason) => order.push(`end ${reason}`),
        onStateChange: (state) => order.push(state),
      },
      transport,
    }).start("go", "org-1");

    expect(errors).toEqual([{ code: "budget-exhausted", message: "cost" }]);
    expect(order).toEqual(["running", "error", "end budget-exhausted", "ended"]);
  });

  test("carries a follow-up turn over the same open stream without re-opening it", async () => {
    const ctx = studioContext();
    const { eventsOpenCount, inputs, transport } = recordingTransport([
      [{ text: "first", type: "message-delta" }, { type: "awaiting-input" }],
      [
        { text: "second", type: "message-delta" },
        { type: "awaiting-input" },
        { reason: "completed", type: "done" },
      ],
    ]);

    const deltas: string[] = [];
    const states: string[] = [];
    const session = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: {
        onMessageDelta: (text) => deltas.push(text),
        onStateChange: (state) => states.push(state),
      },
      transport,
    });

    // start resolves once per run, not per turn (the consumer runs until a terminal
    // event), so fire-and-forget it and wait for turn one to settle.
    const run = session.start("hi", "org-1");
    await vi.waitFor(() => expect(states.at(-1)).toBe("awaiting_input"));
    expect(deltas).toEqual(["first"]);

    // The follow-up only posts a user-message; the SAME open stream carries the
    // next turn's events, which the consumer is still reading.
    await session.send("again");
    await run;

    expect(deltas).toEqual(["first", "second"]);
    expect(inputs).toContainEqual({ content: "again", type: "user-message" });
    // One stream spanned both turns: send did not open a second one.
    expect(eventsOpenCount()).toBe(1);
  });

  test("close asks the run to finish and ends it on the terminal done", async () => {
    const ctx = studioContext();
    const { inputs, transport } = recordingTransport([
      [{ text: "working", type: "message-delta" }, { type: "awaiting-input" }],
    ]);

    const states: string[] = [];
    const session = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx,
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    });

    const run = session.start("do a thing", "org-1");
    await vi.waitFor(() => expect(states.at(-1)).toBe("awaiting_input"));

    // Closing posts a close input; the run finishes with a terminal done, which
    // the open consumer reads and the run ends.
    await session.close();
    await run;

    expect(inputs).toContainEqual({ type: "close" });
    expect(states.at(-1)).toBe("ended");
  });

  test("records each frame's id and resumes after it when the stream reconnects", async () => {
    // A controllable transport whose first stream delivers two numbered frames then
    // closes with no terminal (the gateway hung up mid-run); the second stream
    // records the lastEventId it was opened with and ends the run. This proves the
    // session tracks ids AND auto-reconnects from the last one rather than wedging.
    const { opens, transport } = framesTransport([
      [
        { event: { text: "partial", type: "message-delta" }, id: "11" },
        { event: { type: "awaiting-input" }, id: "12" },
      ],
      [
        { event: { text: " resumed", type: "message-delta" }, id: "13" },
        { event: { reason: "completed", type: "done" }, id: "14" },
      ],
    ]);

    const deltas: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onMessageDelta: (text) => deltas.push(text) },
      transport,
    }).start("go", "org-1");

    // The first open is fresh (no resume id); the reconnect resumes after the last
    // frame the first stream delivered (id "12").
    expect(opens).toEqual([undefined, "12"]);
    expect(deltas.join("")).toBe("partial resumed");
  });

  test("close aborts the open stream so a parked consumer unwinds", async () => {
    // The stream never delivers a terminal and parks forever; only the close
    // abort can unwind the consumer, so start() resolving proves the abort fired.
    const { signalOf, transport } = parkingTransport();

    const states: string[] = [];
    const session = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    });

    const run = session.start("do a thing", "org-1");
    // The stream is open once the transport holds its signal. `running` is reported at the
    // call, ahead of the run, so it says nothing of the stream.
    await vi.waitFor(() => expect(signalOf()).toBeDefined());

    await session.close();
    await run;

    expect(signalOf()?.aborted).toBe(true);
    expect(states.at(-1)).toBe("ended");
  });

  test("dispose aborts the open stream and ends the run without signalling", async () => {
    // The stream parks forever; dispose must unwind it via the abort and post
    // nothing to the gateway (no close input).
    const { inputs, signalOf, transport } = parkingTransport();

    const states: string[] = [];
    const session = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    });

    const run = session.start("go", "org-1");
    // As above: the open stream is what the dispose is asked to unwind.
    await vi.waitFor(() => expect(signalOf()).toBeDefined());

    session.dispose();
    await run;

    // dispose tears down without POSTing anything to the gateway.
    expect(inputs).toEqual([]);
    expect(signalOf()?.aborted).toBe(true);
    expect(states.at(-1)).toBe("ended");
  });

  test("dispose unsubscribes from the stream, not only aborts it", async () => {
    // The abort covers a live fetch, but a transport with nothing to abort (the
    // scripted drain, an embedded harness) is released only by its unsubscribe.
    // Aborting FIRST would settle the read and drop the handle before it is
    // called, leaving that transport's loop running for the life of the process.
    const { signalOf, transport, unsubscribes } = parkingTransport();

    const session = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    });

    const run = session.start("go", "org-1");
    await vi.waitFor(() => expect(signalOf()).toBeDefined());

    session.dispose();
    await run;

    expect(unsubscribes()).toBe(1);
  });

  test("a session-decided terminal releases the subscription", async () => {
    // The terminal `done` the SESSION reads off a frame tears the read down itself
    // rather than waiting for the transport's own close, so it must release the
    // subscription on that path too, not just on close/dispose.
    const { transport, unsubscribes } = terminalTransport();

    const states: string[] = [];
    await new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    }).start("go", "org-1");

    expect(states.at(-1)).toBe("ended");
    expect(unsubscribes()).toBe(1);
  });
});

describe("the agent session's reconnect ceiling", () => {
  beforeEach(() => {
    // The backoff between reconnects is real time the session waits, so these tests
    // drive the clock rather than live through twenty seconds of it.
    vi.useFakeTimers();
    // Each wait is a draw from zero to its ceiling. Drawn at the top of its range, the wait is
    // the ceiling itself, so the schedule's numbers can be pinned as values.
    vi.spyOn(Math, "random").mockReturnValue(1);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * flapping is the gateway that opens, says one thing, and hangs up, every single
   * time it is asked. One frame reads as progress, so the no-progress guard is
   * satisfied on every open and only the attempt ceiling can stop the loop.
   */
  const flapping = (): AgentStreamFrame[] => [
    { event: { text: "thinking", type: "message-delta" }, id: "1" },
  ];

  test("waits on the schedule, never in a tight loop, when a reconnect closes empty", async () => {
    // Every open closes at once with no frame and no terminal: an open without progress, which a
    // gateway blip looks like, so the run is opened again on the schedule up to the ceiling.
    const { openedAt, opens, transport } = framesTransport(() => []);

    const states: string[] = [];
    const run = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    }).resume("run_quiet");
    await vi.advanceTimersByTimeAsync(60_000);
    await run;

    const delays = openedAt.slice(1).map((at, index) => at - (openedAt[index] ?? 0));

    expect(opens).toHaveLength(7);
    expect(delays).toEqual([500, 1_000, 2_000, 4_000, 8_000, 8_000]);
    expect(states.at(-1)).toBe("ended");
  });

  test("stops reconnecting to a gateway that hangs up after every frame", async () => {
    const { opens, transport } = framesTransport(flapping);

    const states: string[] = [];
    const run = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    }).resume("run_flapping");

    // Far past every backoff the ceiling allows, so the run settles on its own
    // rather than on the clock running out.
    await vi.advanceTimersByTimeAsync(60_000);
    await run;

    // The opening read plus six reconnects (RECONNECT_MAX_ATTEMPTS), then the
    // session settles rather than re-opening a stream nothing can revive.
    expect(opens).toHaveLength(7);
    expect(states.at(-1)).toBe("ended");
  });

  test("the reconnect backoff grows and then caps", async () => {
    const { openedAt, transport } = framesTransport(flapping);

    const run = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    }).resume("run_flapping");
    await vi.advanceTimersByTimeAsync(60_000);
    await run;

    // The ceilings of the draws: half a second, doubling per attempt, clamped at eight
    // seconds. The repeated 8000 is the clamp itself, since the sixth ceiling would otherwise
    // be sixteen. Pinned as values because the values ARE the contract: a run must not hammer
    // a dead gateway, nor sleep through a proxy blip.
    const delays = openedAt.slice(1).map((at, index) => at - (openedAt[index] ?? 0));

    expect(delays).toEqual([500, 1_000, 2_000, 4_000, 8_000, 8_000]);
  });

  test("a productive turn clears the attempts, so a working run never reaches the ceiling", async () => {
    // Alternating opens: one that hangs up after a single frame, then one that
    // actually carries a turn. Ten hangups go by, well past the ceiling of six, so
    // a counter that did not clear would have given up on the seventh open.
    const scriptedOpens = 20;
    const { openedAt, opens, transport } = framesTransport((open) =>
      open % 2 === 0
        ? flapping()
        : [
            { event: { text: " still here", type: "message-delta" }, id: `${open}a` },
            { event: { type: "awaiting-input" }, id: `${open}b` },
            // The last productive turn ends the run, so the script terminates
            // rather than the test's clock deciding when to stop looking.
            ...(open === scriptedOpens - 1
              ? [
                  {
                    event: {
                      reason: "completed",
                      type: "done",
                    } satisfies AgentStreamFrame["event"],
                    id: `${open}c`,
                  },
                ]
              : []),
          ],
    );

    const states: string[] = [];
    const run = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: { onStateChange: (state) => states.push(state) },
      transport,
    }).resume("run_alternating");
    await vi.advanceTimersByTimeAsync(60_000);
    await run;

    // Every scripted open was consumed: the run ended on its terminal, not on a
    // ceiling it never came near.
    expect(opens).toHaveLength(scriptedOpens);
    expect(states.at(-1)).toBe("ended");

    // And the wait never grew past the first step, which is what a cleared counter
    // looks like from the outside: a productive turn's own hangup costs nothing at
    // all, so a healthy conversation is never throttled.
    const delays = openedAt.slice(1).map((at, index) => at - (openedAt[index] ?? 0));

    expect(Math.max(...delays)).toBe(500);
  });

  test("a dispose during the backoff unwinds the run immediately", async () => {
    const { opens, transport } = framesTransport(flapping);

    const session = new AgentEngine({
      bus: agentToolBus(),
      confirmServerTool: async () => true,
      ctx: studioContext(),
      observer: {},
      transport,
    });

    const run = session.resume("run_flapping");
    // Advancing by nothing flushes the first open's frames and its close without
    // moving the clock: the session is now parked on the backoff, not on a stream.
    await vi.advanceTimersByTimeAsync(0);
    expect(opens).toHaveLength(1);

    session.dispose();
    // No timer is advanced from here on, so the run settling at all is the proof
    // that the wait unwinds on the teardown rather than half a second later: a tab
    // that closes mid-backoff must not hold a live loop for eight seconds.
    await run;

    expect(opens).toHaveLength(1);
  });
});
