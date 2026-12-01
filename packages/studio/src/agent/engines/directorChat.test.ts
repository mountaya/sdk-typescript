import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { AgentTransport } from "@mountaya/client/events";
import {
  type AgentEngineConfig,
  type AgentErrorCopy,
  createAgentScriptedTransport,
  type ToolDispatcher,
} from "@mountaya/elements/agent";

import type { ConfirmationRequest } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { enStrings } from "../../strings/rules/en.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createStaticViewer } from "../../viewer/rules/viewer.js";
import { PLAYBOOK } from "../rules/playbook.gen.js";
import { recoveryFor } from "../rules/studioRouter.js";
import { DirectorChatEngine, type DirectorChatEngineOptions } from "./directorChat.js";

/**
 * The machine behind the video wizard's AI director: when it opens a run, what each session
 * event writes, and what a stop, a park and a dispose tear down.
 *
 * Every case drives the engine through its published surface and reaches the session only
 * through what the engine handed it, over a recording double, so what is asserted is the run a
 * gateway would see and the conversation a surface would draw. The one exception runs the real
 * session over the scripted transport, because what a park leaves depends on the order in which
 * a real teardown reports, which a double states only as well as its author read it.
 */

/** The spies one recorded session answers with. */
interface SessionSpies {
  readonly close: ReturnType<typeof vi.fn>;
  readonly dispose: ReturnType<typeof vi.fn>;
  readonly resume: ReturnType<typeof vi.fn>;
  readonly routeTools: ReturnType<typeof vi.fn>;
  readonly send: ReturnType<typeof vi.fn>;
  readonly start: ReturnType<typeof vi.fn>;
}

/** One session the engine built: the configuration it built it with, and the double. */
interface RecordedSession {
  readonly config: AgentEngineConfig;
  readonly spies: SessionSpies;
}

/**
 * The sessions a case's engine built, in build order, and how a start answers: pending by
 * default, since a session settles a start only when the run it reads is over. A case that sets
 * `real` gets the real session instead, and records nothing.
 */
const recorded = vi.hoisted(() => ({
  real: false,
  resume: (): Promise<void> => new Promise<void>(() => undefined),
  sessions: [] as RecordedSession[],
  start: (): Promise<void> => new Promise<void>(() => undefined),
}));

vi.mock("@mountaya/elements/agent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/agent")>();

  return {
    ...actual,
    // The host builds its engine with `new`: the stand-in keeps the real construction and lays
    // the double over what a case reads.
    AgentEngine: class extends actual.AgentEngine {
      constructor(config: AgentEngineConfig) {
        super(config);

        if (recorded.real) {
          return;
        }

        const spies: SessionSpies = {
          close: vi.fn(async () => undefined),
          // A real session reports `ended` through its observer when it is disposed, so a case
          // reads the conversation a teardown actually leaves.
          dispose: vi.fn(() => config.observer.onStateChange?.("ended")),
          resume: vi.fn(() => recorded.resume()),
          routeTools: vi.fn(async () => undefined),
          send: vi.fn(async () => undefined),
          start: vi.fn(() => recorded.start()),
        };
        // The engine itself is recorded, so a member a case lays over it later reaches the host.
        recorded.sessions.push({ config, spies: Object.assign(this, spies) });
      }
    },
  };
});

beforeEach(() => {
  recorded.real = false;
  recorded.resume = () => new Promise<void>(() => undefined);
  recorded.sessions = [];
  recorded.start = () => new Promise<void>(() => undefined);
});

/** The error copy every case resolves with; each line names what it is. */
const errorCopy: AgentErrorCopy = {
  accessRevoked: "access revoked",
  budget: { cost: "budget: cost", generic: "budget: generic", turns: "budget: turns" },
  generic: "generic",
  looping: "looping",
  notConfigured: "not configured",
  rateLimited: "rate limited",
};

/**
 * transportDouble is a transport the recorded sessions never call by themselves. It records the
 * inputs the engine posts through it.
 */
const transportDouble = () => {
  const sendInput = vi.fn<AgentTransport["sendInput"]>(async () => undefined);
  const transport: AgentTransport = {
    sendInput,
    startRun: async () => ({ runId: "run-new" }),
    subscribe: () => () => undefined,
  };

  return { sendInput, transport };
};

/** A camera-scoped bus stand-in: the session is a double, so nothing reads it but a case. */
const bus: ToolDispatcher<StudioToolContext> = {
  dispatchFromModel: async () => ({ ok: true, summary: "Done." }),
  manifest: () => [],
};

/** settle lets the promise chains a submit starts run to their end. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A case's engine, what it was built with, and the confirm gate its context carries. */
interface Rig {
  readonly confirm: ReturnType<typeof vi.fn>;
  readonly engine: DirectorChatEngine;
  readonly invalidateAiConfig: ReturnType<typeof vi.fn>;
  readonly options: DirectorChatEngineOptions;
  /** The inputs the engine posted through the transport itself. */
  readonly sendInput: ReturnType<typeof transportDouble>["sendInput"];
}

/** rig builds a director for the wizard itinerary of `organizationId`, loaded by default. */
const rig = (organizationId: string | null = "org-1"): Rig => {
  const confirm = vi.fn(async (_request: ConfirmationRequest) => true);
  const invalidateAiConfig = vi.fn();
  const { sendInput, transport } = transportDouble();
  const options: DirectorChatEngineOptions = {
    bus: bus,
    context: {
      capabilities: new Set(["authenticated", "editor"]),
      confirm,
      map: null,
      saveFile: inertStudioSaveFile,
      ui: createUiStore(),
      viewer: createStaticViewer(),
    },
    errorCopy: errorCopy,
    invalidateAiConfig,
    organizationId,
    strings: enStrings,
    transport: transport,
  };

  return {
    confirm,
    engine: new DirectorChatEngine(options),
    invalidateAiConfig,
    options,
    sendInput,
  };
};

/** live builds a rig and subscribes to it, the state a wizard meets the engine in. */
const live = (organizationId: string | null = "org-1") => {
  const built = rig(organizationId);
  const release = built.engine.subscribe(() => undefined);

  return { ...built, release };
};

/** statedRecovery is a tool and a code the playbook states a recovery under. */
const statedRecovery = (): { readonly code: string; readonly tool: string } => {
  const entry = PLAYBOOK.find((candidate) => candidate.recovery.length > 0);
  const code = entry?.recovery[0]?.code;
  if (entry === undefined || code === undefined) {
    throw new Error("The playbook lists no recovery.");
  }

  return { code, tool: entry.id };
};

/** only returns the one session a case built. */
const only = (): RecordedSession => {
  expect(recorded.sessions).toHaveLength(1);
  const [session] = recorded.sessions;
  if (session === undefined) {
    throw new Error("no session was built");
  }

  return session;
};

describe("DirectorChatEngine", () => {
  it("builds nothing until a subscriber is watching and an instruction arrives", () => {
    const { engine } = rig();
    const before = engine.getSnapshot();

    // A parked director answers no command: nothing opens a run nobody could see or stop.
    engine.submit("Orbit the summit");
    expect(recorded.sessions).toEqual([]);
    expect(engine.getSnapshot()).toBe(before);

    // Watching alone opens nothing either; the session is built by the first instruction.
    engine.subscribe(() => undefined);
    expect(recorded.sessions).toEqual([]);
  });

  it("opens the run on the wizard itinerary's organization, over the camera-scoped bus", async () => {
    const { engine, options } = live();

    engine.submit("Orbit the summit");
    await settle();

    const { config, spies } = only();
    // No wizard is open, so the run starts without a camera plan rather than not at all.
    expect(spies.start.mock.calls).toEqual([["Orbit the summit", "org-1", undefined]]);
    expect(config.bus).toBe(bus);
    expect(config.ctx).toBe(options.context);
    expect(config.profile).toBe("video-director");
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({
      content: "Orbit the summit",
      role: "user",
    });
  });

  it("answers a failed camera verb with the recovery the playbook states", async () => {
    const { engine } = live();
    engine.submit("Orbit the summit");
    await settle();
    const { code, tool } = statedRecovery();

    // The camera verbs move no part of the studio a state delta reports, so the session takes
    // the recoveries alone.
    expect(only().config.recoveryFor?.(tool, code)).toBe(recoveryFor(tool, code));
    expect(recoveryFor(tool, code)).toBeDefined();
    expect(only().config.stateDelta).toBeUndefined();
  });

  it("appends the host's remedy to a failed camera verb's recovery, read at the failure", async () => {
    const { engine, options } = live();
    engine.submit("Orbit the summit");
    await settle();
    const { code, tool } = statedRecovery();

    // Stated after the session was built: the addendum is read when a call fails.
    engine.configure({
      ...options,
      recoveryAddendum: (failed, failedCode) =>
        failedCode === "upgrade-required" || failed === tool ? "Offer an organization." : undefined,
    });

    expect(only().config.recoveryFor?.(tool, code)).toBe(
      `${recoveryFor(tool, code) ?? ""} Offer an organization.`,
    );
    expect(only().config.recoveryFor?.("studio.video.mode.set", "upgrade-required")).toBe(
      "Offer an organization.",
    );
    expect(only().config.recoveryFor?.("studio.video.mode.set", "conflict")).toBeUndefined();
  });

  it("says the itinerary is still loading, and opens no run, before its organization is known", async () => {
    const { engine } = live(null);

    engine.submit("Orbit the summit");
    await settle();

    expect(only().spies.start).not.toHaveBeenCalled();
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({
      content: enStrings.director.errorNoOrganization,
      role: "error",
    });
    expect(engine.getSnapshot().state).toBe("awaiting_input");
  });

  it("scopes the next run to an organization configured after the engine was built", async () => {
    const { engine, options } = live(null);

    engine.configure({ ...options, organizationId: "org-2" });
    engine.submit("Orbit the summit");
    await settle();

    expect(only().spies.start.mock.calls[0]?.[1]).toBe("org-2");
  });

  it("writes every session event into the conversation", () => {
    const { engine } = live();
    engine.submit("Orbit the summit");
    const { observer } = only().config;

    observer.onRunId?.("run-1");
    observer.onStateChange?.("running");
    observer.onToolActivity?.("Added an orbit.");
    observer.onToolCall?.("studio.video.shot.add", { at: 0.5 }, "call-1");
    observer.onToolResult?.("call-1", { status: "ok", summary: "Added a camera shot at 0.5." });
    observer.onMessageDelta?.("Done");
    observer.onMessage?.("Done: one orbit.", 2);
    observer.onError?.("busy", "rate-limited");

    const snapshot = engine.getSnapshot();
    expect(snapshot.runId).toBe("run-1");
    expect(snapshot.state).toBe("running");
    expect(snapshot.activeTool).toBe("Added an orbit.");
    expect(snapshot.transcript.map((entry) => entry.role)).toEqual([
      "user",
      "activity",
      "assistant",
      "error",
    ]);
    expect(snapshot.transcript[1]).toMatchObject({
      id: "call-1",
      label: "Added a camera shot at 0.5.",
      status: "ok",
    });
    expect(snapshot.transcript[3]).toMatchObject({ content: "rate limited" });
    // The director draws no checks-unmet row, so the session reports none to it.
    expect(observer.onChecksUnmet).toBeUndefined();
  });

  it("confirms a destructive server tool through the context's own gate", async () => {
    const { confirm, engine } = live();
    engine.submit("Orbit the summit");

    await expect(
      only().config.confirmServerTool({ name: "studio.itinerary.delete" }),
    ).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledWith({
      description: enStrings.confirm.serverToolFallback("studio.itinerary.delete"),
      input: undefined,
      name: "studio.itinerary.delete",
    });
  });

  it("maps a start refused for want of an AI provider onto the setup line and a refresh", async () => {
    recorded.start = () =>
      Promise.reject(
        Object.assign(new Error("not configured"), {
          code: "AI_PROVIDER_NOT_CONFIGURED",
          status: 409,
        }),
      );
    const { engine, invalidateAiConfig } = live();

    engine.submit("Orbit the summit");
    await settle();

    expect(invalidateAiConfig).toHaveBeenCalledWith("org-1");
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({
      content: enStrings.copilot.errorNotConfigured,
      role: "error",
    });
    expect(engine.getSnapshot().state).toBe("awaiting_input");
  });

  it("tells the reader the product is not part of the agreement when the start is refused with a 402", async () => {
    recorded.start = () =>
      Promise.reject(
        Object.assign(new Error("payment required"), { code: "PAYMENT_REQUIRED", status: 402 }),
      );
    const { engine, invalidateAiConfig } = live();

    engine.submit("Orbit the summit");
    await settle();

    expect(invalidateAiConfig).not.toHaveBeenCalled();
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({
      content: enStrings.copilot.withheld,
      role: "error",
    });
    expect(engine.getSnapshot().state).toBe("awaiting_input");
  });

  it("phrases a fault in the language configured when it happens", async () => {
    const { engine, options } = live(null);

    engine.configure({ ...options, organizationId: null, strings: frStudioStrings });
    engine.submit("Orbit the summit");
    await settle();

    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({
      content: frStudioStrings.director.errorNoOrganization,
    });
  });

  it("stops a run on a fresh session, keeping the transcript", () => {
    const { engine } = live();
    engine.submit("Orbit the summit");
    const [first] = recorded.sessions;
    first?.config.observer.onRunId?.("run-1");
    first?.config.observer.onStateChange?.("running");

    engine.stop();

    expect(first?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(recorded.sessions).toHaveLength(2);
    expect(engine.getSnapshot()).toMatchObject({ runId: null, state: "awaiting_input" });
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({ role: "user" });
  });

  it("asks the gateway to close a stopped run before it swaps the session", () => {
    // Disposing the session only drops the connection, and the run goes on spending model budget
    // until the gateway's own timeout: a stop tells the run it is over.
    const { engine } = live();
    engine.submit("Orbit the summit");
    const [first] = recorded.sessions;
    first?.config.observer.onRunId?.("run-1");

    engine.stop();

    expect(first?.spies.close).toHaveBeenCalledTimes(1);
    expect(first?.spies.close.mock.invocationCallOrder[0]).toBeLessThan(
      first?.spies.dispose.mock.invocationCallOrder[0] ?? 0,
    );
    expect(recorded.sessions[1]?.spies.close).not.toHaveBeenCalled();
  });

  it("reports nothing for a start refused after a stop replaced its run", async () => {
    let refuse: (error: unknown) => void = () => undefined;
    recorded.start = () =>
      new Promise<void>((_resolve, reject) => {
        refuse = reject;
      });
    const { engine, invalidateAiConfig } = live();

    engine.submit("Orbit the summit");
    await settle();
    engine.stop();
    const before = engine.getSnapshot();

    refuse(
      Object.assign(new Error("not configured"), {
        code: "AI_PROVIDER_NOT_CONFIGURED",
        status: 409,
      }),
    );
    await settle();

    // The refusal answers a run the stop already left: it writes no line and refreshes nothing.
    expect(invalidateAiConfig).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toBe(before);
  });

  it.each([
    ["mid-run", "running"],
    ["between turns", "awaiting_input"],
  ] as const)(
    "keeps the run of a conversation parked %s, and the next subscriber reconnects it",
    (_, state) => {
      const { engine, release, sendInput } = live();
      engine.submit("Orbit the summit");
      const [first] = recorded.sessions;
      first?.config.observer.onRunId?.("run-1");
      first?.config.observer.onStateChange?.(state);

      release();

      // The park ends the session and no conversation: the run keeps its id, nothing asks the
      // gateway to close it, and the composer is not left locked on a turn nobody streams.
      expect(first?.spies.dispose).toHaveBeenCalledTimes(1);
      expect(first?.spies.close).not.toHaveBeenCalled();
      expect(sendInput).not.toHaveBeenCalled();
      expect(engine.getSnapshot()).toMatchObject({ runId: "run-1", state: "awaiting_input" });
      expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({ role: "user" });

      // The next subscriber, StrictMode's remount or the wizard opened again, reconnects the run
      // on a fresh session, once.
      engine.subscribe(() => undefined);
      const [, second] = recorded.sessions;
      expect(recorded.sessions).toHaveLength(2);
      expect(second?.spies.resume.mock.calls).toEqual([["run-1"]]);
      expect(second?.spies.start).not.toHaveBeenCalled();
    },
  );

  it("keeps a real session's run id across a park, on awaiting_input", async () => {
    recorded.real = true;
    // A run whose first turn streams a token and never yields: the conversation is mid-run.
    const engine = new DirectorChatEngine({
      ...rig().options,
      transport: createAgentScriptedTransport(() => [{ text: "Orbiting", type: "message-delta" }]),
    });
    const release = engine.subscribe(() => undefined);

    engine.submit("Orbit the summit");
    await vi.waitFor(() => expect(engine.getSnapshot().runId).not.toBeNull());
    const { runId } = engine.getSnapshot();

    release();

    // The real teardown reports `ended` as it goes, and the park ends no conversation.
    expect(engine.getSnapshot()).toMatchObject({ runId, state: "awaiting_input" });
  });

  it("drops a kept run id when its reconnect faults", async () => {
    const { engine, release } = live();
    engine.submit("Orbit the summit");
    recorded.sessions[0]?.config.observer.onRunId?.("run-1");
    release();

    recorded.resume = () => Promise.reject(new Error("the run is gone"));
    engine.subscribe(() => undefined);
    await settle();

    // The run is gone from the gateway: the conversation stays usable, and the next instruction
    // opens a fresh one.
    expect(engine.getSnapshot()).toMatchObject({ runId: null, state: "awaiting_input" });
    engine.submit("Pull back");
    await settle();
    expect(recorded.sessions[1]?.spies.start).toHaveBeenCalledTimes(1);
  });

  it("asks the gateway to close a live run when it is disposed, and forgets it", () => {
    const { engine } = live();
    engine.submit("Orbit the summit");
    const [first] = recorded.sessions;
    first?.config.observer.onRunId?.("run-1");
    first?.config.observer.onStateChange?.("running");

    engine.dispose();

    // The latch: nothing reads the run again, so it is told it is over before its session goes,
    // where a session torn down alone leaves it spending until the gateway's own timeout.
    expect(first?.spies.close).toHaveBeenCalledTimes(1);
    expect(first?.spies.close.mock.invocationCallOrder[0]).toBeLessThan(
      first?.spies.dispose.mock.invocationCallOrder[0] ?? 0,
    );
    expect(first?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ runId: null, state: "awaiting_input" });
  });

  it("asks the gateway to close the run a park kept when it is disposed afterwards", () => {
    const { engine, release, sendInput } = live();
    engine.submit("Orbit the summit");
    recorded.sessions[0]?.config.observer.onRunId?.("run-1");
    release();

    engine.dispose();

    // No session holds the run any more, so the close goes out through the transport.
    expect(sendInput.mock.calls).toEqual([["run-1", { type: "close" }]]);
    expect(engine.getSnapshot()).toMatchObject({ runId: null, state: "awaiting_input" });

    engine.dispose();
    expect(sendInput).toHaveBeenCalledTimes(1);
  });

  it("posts no close at dispose for a parked run that had ended, or for no run at all", () => {
    const ended = live();
    ended.engine.submit("Orbit the summit");
    recorded.sessions[0]?.config.observer.onRunId?.("run-1");
    recorded.sessions[0]?.config.observer.onStateChange?.("ended");
    ended.release();
    ended.engine.dispose();

    const idle = live();
    idle.release();
    idle.engine.dispose();

    expect(ended.sendInput).not.toHaveBeenCalled();
    expect(idle.sendInput).not.toHaveBeenCalled();
  });

  it("writes nothing at dispose for a conversation with nothing to settle", () => {
    const { engine } = live();
    const listener = vi.fn();
    engine.subscribe(listener);
    const before = engine.getSnapshot();

    engine.dispose();

    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it("tells no listener of the states its own teardown passes through", () => {
    const { engine } = live();
    const listener = vi.fn();
    engine.subscribe(listener);
    engine.submit("Orbit the summit");
    recorded.sessions[0]?.config.observer.onRunId?.("run-1");
    listener.mockClear();

    engine.dispose();

    // The session reports `ended` as it is closed and disposed, which is the engine's own
    // teardown and no event of the conversation.
    expect(listener).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toMatchObject({ runId: null, state: "awaiting_input" });
  });

  it("survives a close the gateway refuses at dispose", async () => {
    const { engine, release, sendInput } = live();
    engine.submit("Orbit the summit");
    recorded.sessions[0]?.config.observer.onRunId?.("run-1");
    release();
    sendInput.mockRejectedValueOnce(new Error("the run is already gone"));

    engine.dispose();
    await settle();

    // Nothing can be done with the refusal: the run expires on the gateway's own timeout.
    expect(engine.getSnapshot()).toMatchObject({ runId: null, state: "awaiting_input" });
  });

  it("leaves awaiting_input at the submit, before the run has started", () => {
    const { engine } = live();

    engine.submit("Orbit the summit");

    expect(only().spies.start).not.toHaveBeenCalled();
    expect(engine.getSnapshot().state).toBe("running");
  });

  it("returns to awaiting_input at once when the itinerary's organization is not known", () => {
    const { engine } = live(null);

    engine.submit("Orbit the summit");

    expect(engine.getSnapshot().state).toBe("awaiting_input");
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({ role: "error" });
  });

  it("does not read the run being readied as the turn settling", async () => {
    const { engine } = live();

    engine.submit("Orbit the summit");
    await settle();
    only().config.observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().state).toBe("running");
  });

  it("reads the session's own settle once the session has picked the turn up", async () => {
    const { engine } = live();

    engine.submit("Orbit the summit");
    await settle();
    const { observer } = only().config;
    // The turn's first frame: from here the session's reports are the conversation's.
    observer.onStateChange?.("running");
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().state).toBe("awaiting_input");
  });

  it("hands its session the transport it was given, so a turn's settle is the session's to report", async () => {
    const { engine, options } = live();

    engine.submit("Orbit the summit");
    await settle();

    // Nothing stands between the run's stream and the session that reads it.
    expect(only().config.transport).toBe(options.transport);
  });

  it("returns to awaiting_input when the turn settles, one with no frame of its own included", async () => {
    const { engine } = live();

    engine.submit("Orbit the summit");
    await settle();
    const { observer } = only().config;
    // The session reads `running` from the message it takes and reports the turn's settle as
    // the change it is, whether or not the turn carried a frame of its own.
    observer.onStateChange?.("running");
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().state).toBe("awaiting_input");

    // The next instruction leaves it again.
    engine.submit("Pull back");
    expect(engine.getSnapshot().state).toBe("running");
  });

  it("reads the settle of a turn an instruction was sent into while it ran", async () => {
    const { engine } = live();

    engine.submit("Orbit the summit");
    await settle();
    const { observer } = only().config;
    observer.onStateChange?.("running");

    // The session posts this one into the run it is reading and reports nothing: it read
    // `running` already. Its next report is the turn settling, never a run being readied.
    engine.submit("Pull back");
    await settle();
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().state).toBe("awaiting_input");
  });

  it("writes nothing for a turn that settles after the park", async () => {
    const { engine, release } = live();
    engine.submit("Orbit the summit");
    await settle();
    const { observer } = only().config;
    observer.onStateChange?.("running");
    release();
    const parked = engine.getSnapshot();

    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot()).toBe(parked);
  });

  it("parks without writing when it has nothing to settle", () => {
    const { engine } = rig();
    const before = engine.getSnapshot();

    // A remount before any instruction, and a second park after a settled one, leave the
    // conversation as it was: a reader selecting it sees no change that is not one.
    engine.subscribe(() => undefined)();
    expect(engine.getSnapshot()).toBe(before);

    const release = engine.subscribe(() => undefined);
    engine.submit("Orbit the summit");
    release();
    const parked = engine.getSnapshot();
    engine.subscribe(() => undefined)();
    expect(engine.getSnapshot()).toBe(parked);
  });

  it("notifies its subscribers while it runs and nobody once parked", () => {
    const { engine } = rig();
    const listener = vi.fn();
    const release = engine.subscribe(listener);

    engine.submit("Orbit the summit");
    // The conversation leaving `awaiting_input`, then the instruction's own turn.
    expect(listener).toHaveBeenCalledTimes(2);

    release();
    only().config.observer.onMessage?.("A reply nobody watches.");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("tells every listener when one of them throws, and surfaces its fault apart", () => {
    const surfaced: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });
    const { engine } = rig();
    const fault = new Error("the listener has a defect");
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);

    // A listener's fault thrown through the command would read as the submit failing.
    expect(() => engine.submit("Orbit the summit")).not.toThrow();

    expect(after).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot().transcript.at(-1)).toMatchObject({ role: "user" });
    expect(surfaced).toHaveLength(2);
    expect(surfaced[0]).toThrow(fault);
  });

  it("does nothing after dispose, whatever is called", async () => {
    const { engine } = live();
    engine.submit("Orbit the summit");
    const [first] = recorded.sessions;

    engine.dispose();
    expect(first?.spies.dispose).toHaveBeenCalledTimes(1);
    const before = engine.getSnapshot();

    const listener = vi.fn();
    engine.subscribe(listener)();
    engine.submit("Pull back");
    engine.stop();
    engine.dispose();
    await settle();

    expect(recorded.sessions).toHaveLength(1);
    expect(engine.getSnapshot()).toBe(before);
    expect(first?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
  });
});
