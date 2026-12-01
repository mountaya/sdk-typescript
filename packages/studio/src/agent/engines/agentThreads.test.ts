import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { AgentTransport } from "@mountaya/client/events";
import type { AgentEngineConfig, AgentErrorCopy } from "@mountaya/elements/agent";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { ToolBus } from "../../bus/rules/bus.js";
import type { TabSurface, ToolResult } from "../../bus/rules/types.js";
import { MAX_OPEN_COPILOT_TABS } from "../../chrome/handlers/tabs.js";
import { createUiStore, type UiState, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import type { SuggestionCandidate } from "../../itinerary/rules/suggest.js";
import { sequentialStudioIds } from "../../seams/rules/ids.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { enStrings } from "../../strings/rules/en.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createStaticViewer } from "../../viewer/rules/viewer.js";
import { PLAYBOOK } from "../rules/playbook.gen.js";
import { studioStateDelta } from "../rules/stateDelta.js";
import { recoveryFor } from "../rules/studioRouter.js";
import type { AgentThreadsUrlSeam } from "../rules/threadsUrl.js";
import { SEARCH_TAB_ID, WITHHELD_TAB_ID } from "../stores/agentThreads.js";
import {
  type AgentThreadsConfig,
  AgentThreadsEngine,
  type AgentThreadsEngineOptions,
} from "./agentThreads.js";

/**
 * The machine behind the studio co-pilot: what it seeds, when it opens and closes sessions,
 * and what each session event and each command writes.
 *
 * Every case drives the engine through its published surface (construct, subscribe, configure,
 * dispose and the commands) and reaches a session only through what the engine handed it: the
 * observer, the confirmation gates, the tool context and the tool surface. The session itself
 * is a recording double, so what is asserted is the run a gateway would see opened, resumed,
 * sent into or torn down, and the conversation state a surface would draw.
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
 * The sessions a case's engine built, in build order, and how a reconnect answers.
 *
 * A start and a reconnect stay pending by default, because a session settles either only when
 * the run it reads is over, and a case is almost always about a run that is still going.
 */
const recorded = vi.hoisted(() => ({
  resume: (): Promise<void> => new Promise<void>(() => undefined),
  sessions: [] as RecordedSession[],
}));

vi.mock("@mountaya/elements/agent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/agent")>();
  const double = (config: AgentEngineConfig): SessionSpies => {
    const spies: SessionSpies = {
      close: vi.fn(async () => undefined),
      // A real session reports `ended` through its observer when it is disposed, so a case
      // reads the conversation a teardown actually leaves.
      dispose: vi.fn(() => config.observer.onStateChange?.("ended")),
      resume: vi.fn(() => recorded.resume()),
      routeTools: vi.fn(async () => undefined),
      send: vi.fn(async () => undefined),
      start: vi.fn(() => new Promise<void>(() => undefined)),
    };

    return spies;
  };

  return {
    ...actual,
    // The host builds its engine with `new`: the stand-in keeps the real construction and lays
    // the double over what a case reads.
    AgentEngine: class extends actual.AgentEngine {
      constructor(config: AgentEngineConfig) {
        super(config);
        // The engine itself is recorded, so a member a case lays over it later reaches the host.
        recorded.sessions.push({ config, spies: Object.assign(this, double(config)) });
      }
    },
  };
});

beforeEach(() => {
  recorded.sessions = [];
  recorded.resume = () => new Promise<void>(() => undefined);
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

/** A transport the recorded sessions never call by themselves. */
const transport: AgentTransport = {
  sendInput: async () => undefined,
  startRun: async () => ({ runId: "run-new" }),
  subscribe: () => () => undefined,
};

/** The two sentences a submit with no organization to scope its run to is answered with. */
const NO_RESOURCE = enStrings.copilot.errorNoResource;
const PERSONAL_RESOURCE = enStrings.copilot.errorPersonalResource;

/** busDouble is a bus whose one method the engine calls is a spy answering `result` per verb. */
const busDouble = (
  result: (name: string) => Promise<ToolResult> = async () => ({ ok: true, summary: "Done." }),
) => {
  const dispatch = vi.fn((_ctx: StudioToolContext, name: string, _input: unknown) => result(name));

  return { bus: { dispatch } as unknown as ToolBus<StudioToolContext, StudioToolInputs>, dispatch };
};

/**
 * contextFor is the minimal tool context a conversation drives: the UI store it mirrors into
 * and scopes runs from, and a viewer whose co-pilot entitlement a case chooses.
 */
const contextFor = (ui: UiStoreApi, entitled = true): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui,
  viewer: createStaticViewer({ getUserId: () => "user-1", hasEntitlement: () => entitled }),
});

/** urlSeam is a URL seam reading `mirrored` once and recording every write. */
const urlSeam = (mirrored: ReturnType<AgentThreadsUrlSeam["readOnce"]> = {}) => {
  const readOnce = vi.fn(() => mirrored);
  const write = vi.fn<AgentThreadsUrlSeam["write"]>();

  return { readOnce, seam: { readOnce, write } satisfies AgentThreadsUrlSeam, write };
};

/**
 * spelled is what a host's route hands `readOnce` from a URL it did not check. The seam types
 * its members and a URL spells whatever its visitor wrote, so the cast is the case's subject.
 */
const spelled = (search: unknown) => search as ReturnType<AgentThreadsUrlSeam["readOnce"]>;

/** A case's engine and every seam it was built over, for the case to drive and read. */
interface Rig {
  readonly bus: ReturnType<typeof busDouble>;
  readonly engine: AgentThreadsEngine;
  readonly options: AgentThreadsEngineOptions;
  /** The tab strip the engine registered, once a subscriber resumed it. */
  readonly tabs: () => TabSurface;
  readonly ui: UiStoreApi;
  readonly url: ReturnType<typeof urlSeam>;
}

/** RigOptions is what a case changes about the rig. */
interface RigOptions {
  readonly bus?: ReturnType<typeof busDouble>;
  readonly entitled?: boolean;
  readonly mirrored?: ReturnType<AgentThreadsUrlSeam["readOnce"]>;
  readonly ui?: Partial<UiState>;
}

/** rig builds an engine over fresh seams, entitled and with nothing in the URL by default. */
const rig = (options: RigOptions = {}): Rig => {
  const ui = createUiStore(options.ui);
  const bus = options.bus ?? busDouble();
  const url = urlSeam(options.mirrored);
  let registered: TabSurface | null = null;
  const engineOptions: AgentThreadsEngineOptions = {
    bus: bus.bus,
    context: contextFor(ui, options.entitled ?? true),
    errorCopy: errorCopy,
    ids: sequentialStudioIds("thread"),
    strings: enStrings,
    tabs: {
      register: vi.fn((surface: TabSurface) => {
        registered = surface;
      }),
      unregister: vi.fn(() => {
        registered = null;
      }),
    },
    threadsUrl: url.seam,
    transport: transport,
  };

  return {
    bus,
    engine: new AgentThreadsEngine(engineOptions),
    options: engineOptions,
    tabs: () => {
      if (registered === null) {
        throw new Error("no tab strip is registered");
      }

      return registered;
    },
    ui,
    url,
  };
};

/** live builds a rig and subscribes to it, the state every surface meets the engine in. */
const live = (options: RigOptions = {}): Rig & { readonly release: () => void } => {
  const built = rig(options);
  const release = built.engine.subscribe(() => undefined);

  return { ...built, release };
};

/** only returns the one session a single-thread case built. */
const only = (): RecordedSession => {
  expect(recorded.sessions).toHaveLength(1);
  const [session] = recorded.sessions;
  if (session === undefined) {
    throw new Error("no session was built");
  }

  return session;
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

/**
 * contextOf is the tool context a session dispatches with. The loop types it by the one field it
 * reads, and the engine hands it the studio's own, which is what a case reads back.
 */
const contextOf = (session: RecordedSession): StudioToolContext =>
  session.config.ctx as StudioToolContext;

/** activeThread is the id of the conversation the engine's commands act on. */
const activeThread = (engine: AgentThreadsEngine): string => {
  const id = engine.getSnapshot().activeId;
  if (id === null) {
    throw new Error("no conversation is active");
  }

  return id;
};

/** transcriptOf is one conversation's transcript. */
const transcriptOf = (engine: AgentThreadsEngine, threadId: string) =>
  engine.getSnapshot().threads[threadId]?.transcript ?? [];

/** settle lets the promise chains a submit or a pick starts run to their end. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * plainBusOf is a bus over a plain function, as a host's own bus is one. No spy: a spy reads the
 * promise it returns to record how it settled, which handles the rejection a case is about. The
 * cast is the one `busDouble` makes at the same boundary: the engine reads `dispatch` alone.
 */
const plainBusOf = (dispatch: () => unknown): ReturnType<typeof busDouble> => ({
  bus: { dispatch } as unknown as ToolBus<StudioToolContext, StudioToolInputs>,
  dispatch: busDouble().dispatch,
});

/**
 * rejectionsLeftBy runs `act` and answers every rejection it left unhandled. The runtime reports
 * one after the turn that left it, so the answer waits for the chains `act` started.
 */
const rejectionsLeftBy = async (act: () => void): Promise<unknown[]> => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);

  try {
    act();
    await settle();
    await settle();

    return unhandled;
  } finally {
    process.off("unhandledRejection", record);
  }
};

/**
 * surfacedFaults holds every task queued on a microtask, where the runtime would raise what a
 * listener threw as an uncaught error. Called at the head of a case, before the engine acts.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

/** A studio with an organization's itinerary open, so a submit has a run to open. */
const withOrganization: RigOptions = {
  ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
};

describe("AgentThreadsEngine construction", () => {
  it("seeds the conversation the URL names and does nothing else", () => {
    const { engine, options, url } = rig({
      mirrored: {
        activeThreadId: "thread-a",
        threads: [{ id: "thread-a", runId: "run-a" }],
      },
    });

    // The URL is read once, and the store carries what it named: the thread with its run id,
    // and the tab it named.
    expect(url.readOnce).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(engine.getSnapshot().threads["thread-a"]?.runId).toBe("run-a");
    expect(engine.getSnapshot().activeTabId).toBe("thread-a");

    // No host, no session, no reconnect, no URL write and no published tab strip: a binding
    // constructs during a render its framework may throw away.
    expect(recorded.sessions).toEqual([]);
    expect(url.write).not.toHaveBeenCalled();
    expect(options.tabs?.register).not.toHaveBeenCalled();
  });

  it("restores no more conversations than the tab limit, whatever the URL names", () => {
    // The URL is the visitor's to write, and every restored conversation with a run id is a
    // session and a reconnecting stream.
    const named = Array.from({ length: 200 }, (_, index) => ({
      id: `thread-${index}`,
      runId: `run-${index}`,
    }));
    const { engine } = rig({ mirrored: { activeThreadId: "thread-199", threads: named } });

    expect(engine.getSnapshot().order).toEqual(
      named.slice(0, MAX_OPEN_COPILOT_TABS).map(({ id }) => id),
    );
    // The tab the URL named was not restored, so the panel lands on Search.
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);

    engine.subscribe(() => undefined);
    expect(recorded.sessions).toHaveLength(MAX_OPEN_COPILOT_TABS);
  });

  it("restores no conversation under a reserved tab id, an empty id or a repeated one", () => {
    const { engine } = rig({
      mirrored: {
        activeThreadId: SEARCH_TAB_ID,
        threads: [
          { id: SEARCH_TAB_ID, runId: "run-search" },
          { id: WITHHELD_TAB_ID, runId: null },
          { id: "", runId: null },
          { id: "thread-a", runId: "run-a" },
          { id: "thread-a", runId: "run-b" },
        ],
      },
    });

    // A thread under a pseudo-tab's id could never be closed, and would count against the
    // limit for good.
    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(engine.getSnapshot().threads["thread-a"]?.runId).toBe("run-a");
    expect(Object.keys(engine.getSnapshot().threads)).toEqual(["thread-a"]);
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });

  it("reads a run id the URL spells as anything but a non-empty string as no run", () => {
    const { engine } = rig({ mirrored: { threads: [{ id: "thread-a", runId: "" }] } });

    engine.subscribe(() => undefined);

    expect(engine.getSnapshot().threads["thread-a"]?.runId).toBeNull();
    expect(only().spies.resume).not.toHaveBeenCalled();
  });

  it("skips an entry the URL spells as anything but an object, and keeps the ones after it", () => {
    const { engine } = rig({
      mirrored: spelled({
        activeThreadId: "thread-a",
        threads: [null, 7, "thread-b", ["thread-c"], { id: "thread-a", runId: "run-a" }],
      }),
    });

    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(engine.getSnapshot().threads["thread-a"]?.runId).toBe("run-a");
    expect(engine.getSnapshot().activeTabId).toBe("thread-a");
  });

  it.each([
    ["a number", 7],
    ["a string", "thread-a"],
    ["an object", { id: "thread-a", runId: "run-a" }],
    ["null", null],
  ])("restores nothing from a list the URL spells as %s", (_, threads) => {
    const { engine } = rig({ mirrored: spelled({ activeThreadId: "thread-a", threads }) });

    // The co-pilot opens as it does with no URL: one fresh conversation, behind Search.
    expect(engine.getSnapshot().order).toEqual(["thread-1"]);
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });

  it("lands on Search when the URL spells its tab as anything but a string", () => {
    const { engine } = rig({
      mirrored: spelled({ activeThreadId: 7, threads: [{ id: "thread-a", runId: null }] }),
    });

    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"])(
    "restores a conversation the URL names %s as a thread like any other",
    (id) => {
      // Every object answers these names through its prototype, so a store that read one as a
      // thread it already holds would restore nothing and show a tab no thread carries.
      const { engine } = live({
        mirrored: { activeThreadId: id, threads: [{ id, runId: null }] },
      });
      const { activeId, activeTabId, order, threads } = engine.getSnapshot();

      expect(order).toEqual([id]);
      expect(Object.keys(threads)).toEqual([id]);
      expect(activeId).toBe(id);
      expect(activeTabId).toBe(id);
      expect(() => engine.submit("hello")).not.toThrow();
      expect(transcriptOf(engine, id).at(0)).toMatchObject({ content: "hello", role: "user" });
    },
  );

  it("restores nothing for a viewer withheld the co-pilot, and resumes nothing", () => {
    const { engine, url } = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] },
    });

    engine.subscribe(() => undefined);

    // The only way into a conversation for them is the withheld tab, a URL included.
    expect(engine.getSnapshot().order).toEqual([]);
    expect(engine.getSnapshot().threads).toEqual({});
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
    expect(recorded.sessions).toEqual([]);
    expect(url.write).not.toHaveBeenCalled();
  });

  it("mints a fresh conversation's id from the ids seam", () => {
    const { engine } = rig();

    expect(engine.getSnapshot().order).toEqual(["thread-1"]);
    // A fresh studio opens on Search, with the conversation seeded behind it.
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
    expect(engine.getSnapshot().activeId).toBe("thread-1");
  });

  it("opens every later conversation with an id from the same seam", () => {
    const { engine, tabs } = live();

    const opened = tabs().addCopilotTab();

    expect(opened).toBe("thread-2");
    expect(engine.getSnapshot().order).toEqual(["thread-1", "thread-2"]);
  });

  it("seeds no conversation for a viewer withheld the co-pilot, and honours the withheld tab", () => {
    const { engine, tabs } = live({
      entitled: false,
      mirrored: { activeThreadId: WITHHELD_TAB_ID },
    });

    expect(engine.getSnapshot().order).toEqual([]);
    expect(engine.getSnapshot().activeTabId).toBe(WITHHELD_TAB_ID);

    // Revealing the co-pilot for them lands on the withheld tab, never on a run.
    expect(tabs().openCopilot()).toBe(WITHHELD_TAB_ID);
    expect(engine.getSnapshot().order).toEqual([]);
  });

  it.each([
    ["with no conversation restored", undefined],
    ["beside a restored conversation", [{ id: "thread-a", runId: null }]],
  ])(
    "lands an entitled viewer whose URL names the withheld tab on Search, %s",
    (_case, threads) => {
      const { engine } = live({ mirrored: { activeThreadId: WITHHELD_TAB_ID, threads } });

      // The withheld tab shows the host's own content in place of a conversation, and an
      // entitled viewer is never shown it: a reload after the entitlement arrived, or a link a
      // withheld colleague shared, opens on Search.
      expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
      expect(engine.getSnapshot().order).toHaveLength(1);
    },
  );

  it("refuses an entitled viewer a switch to the withheld tab", () => {
    const { engine, tabs } = live();

    expect(tabs().hasTab?.(WITHHELD_TAB_ID)).toBe(false);

    // The engine's own switch reads the same rule: the withheld tab is Search for them.
    tabs().setActiveTab(WITHHELD_TAB_ID);

    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });

  it("lands on Search when the URL names a tab that no restored thread carries", () => {
    const { engine } = rig({
      mirrored: { activeThreadId: "thread-gone", threads: [{ id: "thread-a", runId: null }] },
    });

    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });

  it("restores the conversations the URL names once a viewer withheld at construction is entitled", () => {
    // A membership resolves after a host has mounted, so the seed may read a viewer who is
    // withheld the co-pilot for its first moments. The URL's conversations are kept for the
    // viewer the entitlement arrives for, and the change the viewer seam tells restores them.
    const viewer = fakeViewer();
    const built = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });
    engine.subscribe(() => undefined);
    expect(engine.getSnapshot().order).toEqual([]);

    viewer.setEntitlements("copilot");

    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(engine.getSnapshot().threads["thread-a"]?.runId).toBe("run-a");
    expect(engine.getSnapshot().activeTabId).toBe("thread-a");
    // The restored conversation reconnects to the run it names, and the URL says what it holds.
    expect(only().spies.resume).toHaveBeenCalledWith("run-a");
    expect(built.url.write.mock.calls.at(-1)?.[0]).toEqual({
      activeThreadId: "thread-a",
      threads: [{ id: "thread-a", runId: "run-a" }],
    });
  });

  it("writes the restored conversations over what the URL was written while the viewer was withheld", () => {
    // A withheld viewer's reveal lands on the withheld tab and mirrors it, which drops the
    // conversations the URL named. The restore that follows the entitlement writes them back, so
    // a reload after it reopens the conversation and reconnects to its run.
    const viewer = fakeViewer();
    const built = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });
    engine.subscribe(() => undefined);
    expect(built.tabs().openCopilot()).toBe(WITHHELD_TAB_ID);
    expect(built.url.write.mock.calls.at(-1)?.[0]).toEqual({
      activeThreadId: WITHHELD_TAB_ID,
      threads: [],
    });

    viewer.setEntitlements("copilot");

    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(built.url.write.mock.calls.at(-1)?.[0]).toEqual({
      activeThreadId: "thread-a",
      threads: [{ id: "thread-a", runId: "run-a" }],
    });
  });

  it("restores the URL's conversations at the first act of a viewer entitled since, ahead of that act", () => {
    // A host whose viewer tells no change is read where the engine acts: the reveal finds the
    // conversation the URL names and focuses it rather than opening a second one.
    let entitled = false;
    const viewer = createStaticViewer({ hasEntitlement: () => entitled });
    const built = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });
    engine.subscribe(() => undefined);

    entitled = true;
    const revealed = built.tabs().openCopilot();

    expect(revealed).toBe("thread-a");
    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(built.url.write.mock.calls.at(-1)?.[0]).toEqual({
      activeThreadId: "thread-a",
      threads: [{ id: "thread-a", runId: "run-a" }],
    });
  });

  it("seeds one conversation for a viewer entitled since, where the URL names none", () => {
    const viewer = fakeViewer();
    const built = rig({ entitled: false, mirrored: { activeThreadId: WITHHELD_TAB_ID } });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });
    engine.subscribe(() => undefined);
    expect(engine.getSnapshot().activeTabId).toBe(WITHHELD_TAB_ID);

    viewer.setEntitlements("copilot");

    // The seed an entitled viewer meets: one fresh conversation behind Search, and never the
    // withheld tab, which the URL stops naming.
    expect(engine.getSnapshot().order).toEqual(["thread-1"]);
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
    expect(built.url.write.mock.calls.at(-1)?.[0]).toEqual({
      activeThreadId: SEARCH_TAB_ID,
      threads: [{ id: "thread-1", runId: null }],
    });
  });

  it("restores at the resume a viewer entitled while the engine was parked", () => {
    const viewer = fakeViewer();
    const built = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });

    viewer.setEntitlements("copilot");
    expect(engine.getSnapshot().order).toEqual([]);

    engine.subscribe(() => undefined);

    expect(engine.getSnapshot().order).toEqual(["thread-a"]);
    expect(only().spies.resume).toHaveBeenCalledWith("run-a");
  });

  it("restores the URL's conversations once, whatever the entitlement does after", () => {
    const viewer = fakeViewer();
    const built = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: null }] },
    });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });
    engine.subscribe(() => undefined);

    viewer.setEntitlements("copilot");
    built.tabs().closeCopilotTab("thread-a");
    viewer.setEntitlements();
    viewer.setEntitlements("copilot");

    // The close of the last conversation opened a fresh one, and the URL's is not brought back.
    expect(engine.getSnapshot().order).toEqual(["thread-1"]);
  });

  it("stops hearing the viewer when it parks", () => {
    const viewer = fakeViewer();
    const built = rig({
      entitled: false,
      mirrored: { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const engine = new AgentThreadsEngine({
      ...built.options,
      context: { ...built.options.context, viewer },
    });
    engine.subscribe(() => undefined)();

    viewer.setEntitlements("copilot");

    // A parked engine opens nothing: the restore waits for the next resume.
    expect(engine.getSnapshot().order).toEqual([]);
    expect(recorded.sessions).toEqual([]);
  });

  it("opens a conversation for a viewer whose entitlement arrived after the engine was built", () => {
    // A membership resolves after a host has mounted, so the viewer an engine is built for may
    // be withheld the co-pilot for its first moments. The entitlement is read where the engine
    // acts on it, so the reveal that follows lands on a conversation and never on the withheld tab.
    let entitled = false;
    const viewer = createStaticViewer({ hasEntitlement: () => entitled });
    const built = rig({ entitled: false });
    const context: StudioToolContext = { ...built.options.context, viewer };
    const engine = new AgentThreadsEngine({ ...built.options, context });
    engine.subscribe(() => undefined);

    expect(built.tabs().openCopilot()).toBe(WITHHELD_TAB_ID);

    entitled = true;
    const opened = built.tabs().openCopilot();

    expect(opened).not.toBe(WITHHELD_TAB_ID);
    expect(engine.getSnapshot().order).toEqual([opened]);
    expect(engine.getSnapshot().activeTabId).toBe(opened);
  });

  it("shows the withheld tab to a viewer who lost the entitlement, and opens them no other conversation", () => {
    let entitled = true;
    const viewer = createStaticViewer({ hasEntitlement: () => entitled });
    const built = rig();
    const context: StudioToolContext = { ...built.options.context, viewer };
    const engine = new AgentThreadsEngine({ ...built.options, context });
    engine.subscribe(() => undefined);
    const [seeded] = engine.getSnapshot().order;

    entitled = false;

    expect(built.tabs().openCopilot()).toBe(WITHHELD_TAB_ID);
    expect(engine.getSnapshot().activeTabId).toBe(WITHHELD_TAB_ID);

    // The last conversation of an entitled viewer is followed by a fresh one. This viewer's is
    // followed by none.
    built.tabs().closeCopilotTab(seeded ?? "");
    expect(engine.getSnapshot().order).toEqual([]);
  });
});

describe("AgentThreadsEngine lifecycle", () => {
  it("resumes each named run once per resume, and leaves nothing of a parked resume live", () => {
    const { engine, options, tabs } = rig({
      mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] },
    });

    // The first subscriber builds a host per thread, and the one with a run id reconnects to it.
    const release = engine.subscribe(() => undefined);
    const [a] = recorded.sessions;
    expect(recorded.sessions).toHaveLength(1);
    expect(a?.spies.resume.mock.calls).toEqual([["run-a"]]);
    expect(options.tabs?.register).toHaveBeenCalledTimes(1);

    // A second conversation opens beside it, with no run yet.
    const opened = tabs().addCopilotTab();

    // The last unsubscribe parks: every session is torn down and the tab strip withdrawn.
    release();
    expect(a?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(options.tabs?.unregister).toHaveBeenCalledTimes(1);

    // A second subscriber, StrictMode's remount, builds fresh sessions: the named run is
    // reconnected on the new one exactly once, and the conversation with no run id is primed
    // without reconnecting.
    engine.subscribe(() => undefined);
    const [, a2, b2] = recorded.sessions;
    expect(engine.getSnapshot().order).toEqual(["thread-a", opened]);
    expect(recorded.sessions).toHaveLength(3);
    expect(a2?.spies.resume.mock.calls).toEqual([["run-a"]]);
    expect(b2?.spies.resume).not.toHaveBeenCalled();
    expect(a2?.spies.dispose).not.toHaveBeenCalled();
    expect(a?.spies.resume).toHaveBeenCalledTimes(1);
    expect(options.tabs?.register).toHaveBeenCalledTimes(2);
  });

  it("reconnects a parked run after the position its session had reached", () => {
    const { engine } = rig({
      mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const release = engine.subscribe(() => undefined);
    const [a] = recorded.sessions;
    expect(a?.spies.resume.mock.calls).toEqual([["run-a"]]);
    // The session has read the run's stream up to a frame, as a real one reports it.
    Object.assign(a?.spies ?? {}, {
      streamPosition: () => ({ lastEventId: "evt-5", runId: "run-a" }),
    });

    // A park, then a resume: StrictMode's remount, or the panel closed and opened again.
    release();
    engine.subscribe(() => undefined);

    // The new session is handed the position, so the transcript the park kept is written to by
    // the frames after it and by none a second time.
    const [, a2] = recorded.sessions;
    expect(a2?.spies.resume.mock.calls).toEqual([["run-a", "evt-5"]]);
  });

  it("leaves a conversation that never ran on awaiting_input across a park", () => {
    const { engine, release } = live();
    const threadId = activeThread(engine);
    const before = engine.getSnapshot();
    expect(recorded.sessions).toHaveLength(1);

    // Its session reports `ended` as the park disposes it, and the park ends no conversation.
    release();

    expect(engine.getSnapshot().threads[threadId]).toMatchObject({
      runId: null,
      state: "awaiting_input",
    });
    // The store is not written at all, so a host reading it directly sees no transient state.
    expect(engine.getSnapshot()).toBe(before);

    // StrictMode's remount: the fresh session starts where the conversation reads.
    engine.subscribe(() => undefined);
    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
  });

  it("keeps the run id of a conversation across a park, and the state it read", () => {
    const { engine, release } = live({
      mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] },
    });

    release();

    expect(engine.getSnapshot().threads["thread-a"]).toMatchObject({
      runId: "run-a",
      state: "awaiting_input",
    });
  });

  it("settles a conversation that was streaming a turn on awaiting_input when the engine parks", () => {
    const { engine, release, ui } = live();
    const threadId = activeThread(engine);
    only().config.observer.onStateChange?.("running");
    expect(ui.getState().agentDriving).toBe(true);

    release();

    // No session streams the turn any more, and the session the next resume builds starts on
    // `awaiting_input` and reports a change only: a conversation left on `running` would raise
    // the driving lock at the resume with nothing to lower it.
    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");

    engine.subscribe(() => undefined);
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("keeps a conversation whose run ended reading ended across a park", () => {
    const { engine, release } = live();
    const threadId = activeThread(engine);
    only().config.observer.onStateChange?.("ended");

    release();

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("ended");
  });

  it("the last unsubscribe denies a parked confirmation and resets the driving flag, the locks and the hand-off", async () => {
    const { engine, release, ui } = live();
    const threadId = activeThread(engine);
    const { config } = only();

    // A run is streaming, holds a lock on the entity it is editing, and has handed a draft to the
    // user, when it asks for an approval.
    config.observer.onStateChange?.("running");
    ui.getState().agentLockEntity("segment", "seg-1");
    ui.getState().setAgentHandoff({ id: "seg-1", kind: "segment" });
    const decision = config.confirmServerTool({ name: "studio.itinerary.delete" });
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).not.toBeNull();
    expect(ui.getState().agentDriving).toBe(true);

    release();

    // The run's workflow settles with a refusal rather than waiting on a card nobody can see,
    // the card is gone, and the studio is left with no lock of the co-pilot's anywhere.
    await expect(decision).resolves.toBe(false);
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).toBeNull();
    expect(ui.getState().agentDriving).toBe(false);
    expect(ui.getState().agentEditLocks).toEqual({});
    expect(ui.getState().agentHandoff).toBeNull();
  });

  it("holds the engine for as long as any subscription does, a shared listener included", () => {
    const { engine } = rig();
    const shared = () => undefined;

    // Two owners hand the engine the same function, the way two bindings sharing a module-level
    // no-op do.
    const first = engine.subscribe(shared);
    const second = engine.subscribe(shared);
    const [session] = recorded.sessions;
    expect(recorded.sessions).toHaveLength(1);

    // Releasing the first twice counts once, and the second still holds the engine.
    first();
    first();
    expect(session?.spies.dispose).not.toHaveBeenCalled();

    second();
    expect(session?.spies.dispose).toHaveBeenCalledTimes(1);
  });

  it("notifies its subscribers of every change to the conversations while it runs", () => {
    const { engine } = rig();
    const listener = vi.fn();
    const release = engine.subscribe(listener);
    const threadId = activeThread(engine);
    const before = engine.getSnapshot();

    only().config.observer.onMessage?.("Here is the next leg.");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).not.toBe(before);
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({ role: "assistant" });

    // Parked, the engine notifies nobody.
    release();
    only().config.observer.onMessage?.("A reply nobody watches.");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("tells every listener when one of them throws, and surfaces its fault apart", () => {
    const surfaced = surfacedFaults();
    const { engine } = rig();
    const fault = new Error("the listener has a defect");
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);
    const threadId = activeThread(engine);
    const { observer } = only().config;

    // The session's own callback is what writes the conversation: a listener's fault thrown
    // through it would read to the session as the frame's handling failing.
    expect(() => observer.onMessage?.("Here is the next leg.")).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({ role: "assistant" });
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("keeps a command's outcome its own under a listener that throws", () => {
    const surfaced = surfacedFaults();
    const { engine } = rig(withOrganization);
    engine.subscribe(() => {
      throw new Error("the listener has a defect");
    });
    const threadId = activeThread(engine);

    expect(() => engine.submit("Plan a loop from here")).not.toThrow();
    expect(() => engine.stopActive()).not.toThrow();

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    // One fault per change the listener was told of, each raised apart from the command.
    expect(surfaced.length).toBeGreaterThan(0);
  });

  it("surfaces apart the fault of a URL seam or a tab seam that throws", () => {
    const surfaced = surfacedFaults();
    const refused = new Error("the router refused the write");
    const built = rig({
      mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    built.url.write.mockImplementation(() => {
      throw refused;
    });
    vi.mocked(built.options.tabs?.register ?? vi.fn()).mockImplementation(() => {
      throw new Error("the host's tab slot is gone");
    });
    vi.mocked(built.options.tabs?.unregister ?? vi.fn()).mockImplementation(() => {
      throw new Error("the host's tab slot is gone");
    });

    // A seam is the host's code on the engine's own paths: the resume, a stop and the park all
    // finish their work, and each fault reaches the program on a microtask.
    let release: () => void = () => undefined;
    expect(() => {
      release = built.engine.subscribe(() => undefined);
    }).not.toThrow();
    expect(() => built.engine.stopActive()).not.toThrow();
    expect(() => release()).not.toThrow();

    expect(built.engine.getSnapshot().threads["thread-a"]).toMatchObject({
      runId: null,
      state: "awaiting_input",
    });
    // The stop swapped a fresh session in, and the park tore that one down too.
    expect(recorded.sessions.map(({ spies }) => spies.dispose.mock.calls.length)).toEqual([1, 1]);
    expect(surfaced).toHaveLength(3);
    expect(surfaced[1]).toThrow(refused);
  });

  it("answers no command before its first subscriber", async () => {
    const { bus, engine, url } = rig({
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const before = engine.getSnapshot();

    engine.submit("Plan a loop from here");
    engine.newAiTab();
    await settle();

    // Nothing opened a run nobody could watch, and nothing reached the bus, the store or the
    // URL.
    expect(recorded.sessions).toEqual([]);
    expect(bus.dispatch).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toBe(before);
    expect(url.write).not.toHaveBeenCalled();
  });

  it("does nothing after dispose, whatever is called", async () => {
    const { bus, engine, options, url } = live({
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const [session] = recorded.sessions;
    const threadId = activeThread(engine);

    engine.dispose();
    expect(session?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(options.tabs?.unregister).toHaveBeenCalledTimes(1);

    const before = engine.getSnapshot();
    const listener = vi.fn();
    engine.subscribe(listener)();
    engine.answerQuestion("call-q:card", "North side");
    engine.chooseSuggestion("call-g:card", 7, "I picked route 1.");
    engine.closeAiTab(threadId);
    engine.newAiTab();
    engine.previewCandidate(7);
    engine.resolveConfirmation(true);
    engine.stopActive();
    engine.submit("Plan a loop from here");
    engine.switchTab(SEARCH_TAB_ID);
    engine.dispose();
    await settle();

    // Every one of them is inert: no session, no dispatch, no write, no second teardown, and a
    // subscription after the latch resumes nothing.
    expect(recorded.sessions).toHaveLength(1);
    expect(bus.dispatch).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toBe(before);
    expect(url.write).not.toHaveBeenCalled();
    expect(session?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(options.tabs?.register).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it("denies at once a confirmation requested after the park", async () => {
    const { engine, release } = live();
    const threadId = activeThread(engine);
    const { config } = only();

    release();

    await expect(config.confirmServerTool({ name: "studio.zone.delete" })).resolves.toBe(false);
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).toBeNull();
  });

  it("drops a stale run id when its reconnect faults, and mirrors the drop", async () => {
    recorded.resume = () => Promise.reject(new Error("the run is gone"));
    const { engine, url } = live({ mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] } });
    await settle();

    expect(engine.getSnapshot().threads["thread-a"]).toMatchObject({
      runId: null,
      state: "awaiting_input",
    });
    expect(url.write).toHaveBeenLastCalledWith({
      activeThreadId: SEARCH_TAB_ID,
      threads: [{ id: "thread-a", runId: null }],
    });
  });

  it("tells the host when a restored run's reconnect is refused 401, and drops its run id", async () => {
    // The API ends a stream once the session it was opened with is signed out, and the reopen's
    // 401 is what the reconnect rejects with.
    recorded.resume = () =>
      Promise.reject(Object.assign(new Error("unauthorized"), { status: 401 }));
    const { engine, options, url } = rig({
      mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const onSignInRefused = vi.fn();
    const invalidateMemberships = vi.fn();
    engine.configure({ ...options, invalidateMemberships, onSignInRefused });
    engine.subscribe(() => undefined);
    await settle();

    expect(onSignInRefused).toHaveBeenCalledOnce();
    expect(invalidateMemberships).not.toHaveBeenCalled();
    expect(engine.getSnapshot().threads["thread-a"]).toMatchObject({
      runId: null,
      state: "awaiting_input",
      transcript: [],
    });
    expect(url.write).toHaveBeenLastCalledWith({
      activeThreadId: SEARCH_TAB_ID,
      threads: [{ id: "thread-a", runId: null }],
    });
  });

  it("asks the host nothing when a restored run's reconnect fails any other way", async () => {
    recorded.resume = () => Promise.reject(new Error("the run is gone"));
    const { engine, options } = rig({
      mirrored: { threads: [{ id: "thread-a", runId: "run-a" }] },
    });
    const onSignInRefused = vi.fn();
    engine.configure({ ...options, onSignInRefused });
    engine.subscribe(() => undefined);
    await settle();

    expect(engine.getSnapshot().threads["thread-a"]?.runId).toBeNull();
    expect(onSignInRefused).not.toHaveBeenCalled();
  });

  it("moves the driving mirror to a new UI store and unlocks the one it leaves", () => {
    const { engine, options, ui } = live();
    only().config.observer.onStateChange?.("running");
    expect(ui.getState().agentDriving).toBe(true);

    const next = createUiStore();
    engine.configure({ ...options, context: contextFor(next) } satisfies AgentThreadsConfig);

    expect(ui.getState().agentDriving).toBe(false);
    expect(next.getState().agentDriving).toBe(true);
  });
});

describe("AgentThreadsEngine turns", () => {
  it("leaves awaiting_input at the submit, before the run has started", () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);

    engine.submit("Plan a loop from here");

    // The context is still being captured and no start has been made: the workspace is the
    // model's from the submit, and a surface that reads `running` offers a Stop at once.
    expect(only().spies.start).not.toHaveBeenCalled();
    expect(engine.getSnapshot().threads[threadId]?.state).toBe("running");
    expect(ui.getState().agentDriving).toBe(true);
  });

  it("returns to awaiting_input at once when there is no run to open", () => {
    const { engine, ui } = live();
    const threadId = activeThread(engine);

    engine.submit("Plan a loop from here");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: NO_RESOURCE,
      role: "error",
    });
  });

  it("returns to awaiting_input when the gateway refuses the start", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    only().spies.start.mockRejectedValueOnce(new Error("the gateway refused the run"));

    engine.submit("Plan a loop from here");
    expect(ui.getState().agentDriving).toBe(true);
    await settle();

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("tells the reader the co-pilot is not part of the agreement when the start is refused with a 402", async () => {
    const { engine } = live(withOrganization);
    const threadId = activeThread(engine);
    only().spies.start.mockRejectedValueOnce(
      Object.assign(new Error("payment required"), { code: "PAYMENT_REQUIRED", status: 402 }),
    );

    engine.submit("Plan a loop from here");
    await settle();

    // A retry never changes what the agreement holds, so the generic "try again" is not shown.
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: enStrings.copilot.withheld,
      role: "error",
    });
  });

  it("reads the memberships again when the start is refused for access", async () => {
    // A role that does not write in the run's organization: the co-pilot's gate read the
    // memberships before the role moved, so the host is asked to read them again and the panel's
    // notice follows.
    const { engine, options } = live(withOrganization);
    const invalidateMemberships = vi.fn();
    engine.configure({ ...options, invalidateMemberships });
    const threadId = activeThread(engine);
    only().spies.start.mockRejectedValueOnce(
      Object.assign(new Error("forbidden"), { code: "FORBIDDEN", status: 403 }),
    );

    engine.submit("Plan a loop from here");
    await settle();

    expect(invalidateMemberships).toHaveBeenCalledOnce();
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: enStrings.copilot.errorNoAccess,
      role: "error",
    });
  });

  it("reads the memberships again when a run ends access-revoked, after writing its line", () => {
    const { engine, options } = live();
    const invalidateMemberships = vi.fn();
    engine.configure({ ...options, invalidateMemberships });
    const threadId = activeThread(engine);
    const { observer } = only().config;

    observer.onError?.("The run's member holds no write role.", "rate-limited");
    expect(invalidateMemberships).not.toHaveBeenCalled();

    observer.onError?.("The run's member holds no write role.", "access-revoked");
    expect(invalidateMemberships).toHaveBeenCalledOnce();
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: errorCopy.accessRevoked,
      role: "error",
    });
  });

  it("writes an access-revoked line with no host to refresh, and a host whose refresh throws", () => {
    const surfaced = surfacedFaults();
    const { engine, options } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    // Omitted, the line still lands: the memberships are read again on their next fetch.
    expect(() => observer.onError?.("", "access-revoked")).not.toThrow();
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: errorCopy.accessRevoked,
      role: "error",
    });

    // A refresh that throws is the host's fault, surfaced apart from the session's callback.
    const fault = new Error("the cache is gone");
    engine.configure({
      ...options,
      invalidateMemberships: () => {
        throw fault;
      },
    });
    expect(() => observer.onError?.("", "access-revoked")).not.toThrow();
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("tells the host once when the start is refused 401, and reads no membership again", async () => {
    const { engine, options } = live(withOrganization);
    const onSignInRefused = vi.fn();
    const invalidateMemberships = vi.fn();
    engine.configure({ ...options, invalidateMemberships, onSignInRefused });
    const threadId = activeThread(engine);
    only().spies.start.mockRejectedValueOnce(
      Object.assign(new Error("unauthorized"), { code: "UNAUTHORIZED", status: 401 }),
    );

    engine.submit("Plan a loop from here");
    await settle();

    expect(onSignInRefused).toHaveBeenCalledOnce();
    // A refused credential says nothing of the viewer's role in the organization.
    expect(invalidateMemberships).not.toHaveBeenCalled();
    expect(engine.getSnapshot().threads[threadId]).toMatchObject({
      runId: null,
      state: "awaiting_input",
    });
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: enStrings.prompt.errorGeneric,
      role: "error",
    });
  });

  it("tells the host when a message into the open run is refused 401, and keeps the run", async () => {
    const { engine, options } = live(withOrganization);
    const onSignInRefused = vi.fn();
    engine.configure({ ...options, onSignInRefused });
    const threadId = activeThread(engine);
    const session = only();

    engine.submit("Plan a loop from here");
    await settle();
    session.config.observer.onRunId?.("run-1");
    session.spies.send.mockRejectedValueOnce(
      Object.assign(new Error("unauthorized"), { status: 401 }),
    );

    engine.submit("Make it shorter");
    await settle();

    expect(session.spies.send).toHaveBeenCalledOnce();
    expect(onSignInRefused).toHaveBeenCalledOnce();
    // A credential the API refused is no run gone: the run stays for the message after a
    // sign-in.
    expect(engine.getSnapshot().threads[threadId]?.runId).toBe("run-1");
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: enStrings.prompt.errorGeneric,
      role: "error",
    });
  });

  it("asks the host nothing for a start refused for access, and reaches the seam a host replaced", async () => {
    const { engine, options } = live(withOrganization);
    const first = vi.fn();
    engine.configure({ ...options, onSignInRefused: first });
    const session = only();
    session.spies.start.mockRejectedValueOnce(
      Object.assign(new Error("forbidden"), { code: "FORBIDDEN", status: 403 }),
    );

    engine.submit("Plan a loop from here");
    await settle();
    expect(first).not.toHaveBeenCalled();

    // The seam is read at the refusal, so a host that hands a new one reaches the next.
    const next = vi.fn();
    engine.configure({ ...options, onSignInRefused: next });
    session.spies.start.mockRejectedValueOnce(
      Object.assign(new Error("unauthorized"), { status: 401 }),
    );

    engine.submit("Plan a loop from here");
    await settle();
    expect(next).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  it("writes the line of a start refused 401 with no host to tell, and a host whose seam throws", async () => {
    const surfaced = surfacedFaults();
    const { engine, options } = live(withOrganization);
    const threadId = activeThread(engine);
    const session = only();
    session.spies.start.mockRejectedValueOnce(
      Object.assign(new Error("unauthorized"), { status: 401 }),
    );

    // Omitted, the line still lands.
    engine.submit("Plan a loop from here");
    await settle();
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: enStrings.prompt.errorGeneric,
      role: "error",
    });

    // A seam that throws is the host's fault, surfaced apart from the conversation's settle.
    const fault = new Error("the sign-in check is gone");
    engine.configure({
      ...options,
      onSignInRefused: () => {
        throw fault;
      },
    });
    session.spies.start.mockRejectedValueOnce(
      Object.assign(new Error("unauthorized"), { status: 401 }),
    );

    engine.submit("Plan a loop from here");
    await settle();
    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("does not read the run being readied as the turn settling", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    const { observer } = only().config;

    engine.submit("Plan a loop from here");
    await settle();
    // A session that read a run before reports `awaiting_input` as it readies the next one.
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("running");
    expect(ui.getState().agentDriving).toBe(true);
  });

  it("returns to awaiting_input when the turn settles", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    const session = only();

    engine.submit("Plan a loop from here");
    await settle();
    session.config.observer.onStateChange?.("running");
    // The session reports the settle while it handles the frame.
    session.config.observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("hands each session the transport it was given, so a turn's settle is the session's to report", () => {
    live(withOrganization);

    // Nothing stands between a run's stream and the session that reads it.
    expect(only().config.transport).toBe(transport);
  });

  it("reads the settle of a turn a message was sent into while it ran", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    const { observer } = only().config;

    engine.submit("Plan a loop from here");
    await settle();
    observer.onStateChange?.("running");

    // The session posts this one into the run it is reading and reports nothing: it read
    // `running` already. Its next report is the turn settling, never a run being readied.
    engine.submit("Make it shorter");
    await settle();
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("reads the session's own settle once the session has picked the turn up", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    const { observer } = only().config;

    engine.submit("Plan a loop from here");
    await settle();
    // The turn's first frame: from here the session's reports are the conversation's.
    observer.onStateChange?.("running");
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("returns to awaiting_input for a turn that settles with no frame of its own", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    const { observer } = only().config;

    engine.submit("Plan a loop from here");
    await settle();
    // An answer with no text and no tool call. The session reads `running` from the message it
    // took, so the settle is a change it reports with no frame of the turn's own between.
    observer.onStateChange?.("running");
    observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("writes a run that ended while its turn was awaited", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);
    const session = only();

    engine.submit("Plan a loop from here");
    await settle();
    session.config.observer.onStateChange?.("ended");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("ended");
    expect(ui.getState().agentDriving).toBe(false);
  });

  it("writes one change for a state the conversation already reads", async () => {
    const { engine } = live(withOrganization);
    const session = only();

    engine.submit("Plan a loop from here");
    await settle();
    const before = engine.getSnapshot();
    // The turn's first frame: the session leaves `awaiting_input`, where the conversation
    // already reads `running`.
    session.config.observer.onStateChange?.("running");

    expect(engine.getSnapshot()).toBe(before);
  });

  it("writes nothing for a turn that settles after the park", async () => {
    const { engine, release } = live(withOrganization);
    const session = only();

    engine.submit("Plan a loop from here");
    await settle();
    session.config.observer.onStateChange?.("running");
    release();
    const parked = engine.getSnapshot();
    session.config.observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot()).toBe(parked);
  });

  it("leaves awaiting_input for a stop, which returns the conversation to it", async () => {
    const { engine, ui } = live(withOrganization);
    const threadId = activeThread(engine);

    engine.submit("Plan a loop from here");
    await settle();
    engine.stopActive();
    // The session swapped in reports nothing, and a late report of the stopped one changes
    // nothing either.
    recorded.sessions[0]?.config.observer.onStateChange?.("awaiting_input");

    expect(engine.getSnapshot().threads[threadId]?.state).toBe("awaiting_input");
    expect(ui.getState().agentDriving).toBe(false);

    // The next message leaves it again.
    engine.submit("Start over");
    expect(engine.getSnapshot().threads[threadId]?.state).toBe("running");
  });
});

describe("AgentThreadsEngine question cards", () => {
  /** ask opens a question card on the one session's conversation, and returns its entry id. */
  const ask = (session: RecordedSession): string => {
    session.config.observer.onToolCall?.(
      "studio.question.ask",
      { options: [{ label: "North side" }, { label: "South side" }], question: "Which side?" },
      "call-q1",
    );

    return "call-q1";
  };

  it("settles the card with the pick and sends its label, leaving awaiting_input", async () => {
    const { engine } = live(withOrganization);
    const threadId = activeThread(engine);
    const session = only();
    const entryId = ask(session);

    engine.answerQuestion(entryId, "North side");
    expect(engine.getSnapshot().threads[threadId]?.state).toBe("running");
    await settle();

    expect(transcriptOf(engine, threadId)).toMatchObject([
      { role: "question", selected: "North side", settled: true },
      { content: "North side", role: "user" },
    ]);
    expect(session.spies.start.mock.calls.map((args) => args[0])).toEqual(["North side"]);
  });

  it("sends nothing for a second answer to one card", async () => {
    const { engine } = live(withOrganization);
    const threadId = activeThread(engine);
    const session = only();
    const entryId = ask(session);

    // A double click, or a binding with no disabled state.
    engine.answerQuestion(entryId, "North side");
    engine.answerQuestion(entryId, "South side");
    await settle();

    expect(transcriptOf(engine, threadId).filter((entry) => entry.role === "user")).toHaveLength(1);
    expect(session.spies.start).toHaveBeenCalledTimes(1);
    expect(session.spies.send).not.toHaveBeenCalled();
  });

  it("sends nothing for a card a typed reply already settled", async () => {
    const { engine } = live(withOrganization);
    const threadId = activeThread(engine);
    const session = only();
    const entryId = ask(session);

    engine.submit("Neither, stay in the valley.");
    engine.answerQuestion(entryId, "North side");
    await settle();

    expect(
      transcriptOf(engine, threadId).flatMap((entry) =>
        entry.role === "user" ? [entry.content] : [],
      ),
    ).toEqual(["Neither, stay in the valley."]);
    expect(transcriptOf(engine, threadId)[0]).toMatchObject({ selected: null, settled: true });
    expect(session.spies.send).not.toHaveBeenCalled();
  });

  it("sends nothing for an entry that is no question card of the conversation", async () => {
    const { engine } = live(withOrganization);
    const threadId = activeThread(engine);
    const before = engine.getSnapshot();

    engine.answerQuestion("call-unknown", "North side");
    await settle();

    expect(engine.getSnapshot()).toBe(before);
    expect(transcriptOf(engine, threadId)).toEqual([]);
    expect(only().spies.start).not.toHaveBeenCalled();
  });
});

describe("AgentThreadsEngine confirmations", () => {
  it("settles an in-chat confirmation true on approve and clears the card", async () => {
    const { engine } = live();
    const threadId = activeThread(engine);

    // A destructive server tool names itself and nothing else, so the card's sentence is the
    // studio's own, composed from that name.
    const decision = only().config.confirmServerTool({ name: "studio.itinerary.delete" });
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).toEqual({
      name: "studio.itinerary.delete",
      summary: "Run the “studio.itinerary.delete” action?",
    });

    engine.resolveConfirmation(true);

    await expect(decision).resolves.toBe(true);
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).toBeNull();
  });

  it("settles an in-chat confirmation false on deny and clears the card", async () => {
    const { engine } = live();
    const threadId = activeThread(engine);

    const decision = only().config.confirmServerTool({ name: "studio.zone.delete" });
    engine.resolveConfirmation(false);

    await expect(decision).resolves.toBe(false);
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).toBeNull();
  });

  it("denies a pending confirmation on a stop, and swaps a fresh session in", async () => {
    const { engine, url } = live();
    const threadId = activeThread(engine);
    const [first] = recorded.sessions;

    const decision = first?.config.confirmServerTool({ name: "studio.itinerary.delete" });
    engine.stopActive();

    // The aborted run's workflow settles with a refusal, the card clears, the thread waits for
    // its next message on a session of its own, and the dropped run id reaches the URL.
    await expect(decision).resolves.toBe(false);
    expect(engine.getSnapshot().threads[threadId]).toMatchObject({
      pendingConfirmation: null,
      runId: null,
      state: "awaiting_input",
    });
    expect(first?.spies.dispose).toHaveBeenCalledTimes(1);
    expect(recorded.sessions).toHaveLength(2);
    expect(url.write).toHaveBeenLastCalledWith({
      activeThreadId: SEARCH_TAB_ID,
      threads: [{ id: threadId, runId: null }],
    });
  });

  it("asks the gateway to close a stopped run before it swaps the session", () => {
    // Disposing the session only drops the connection, and the run goes on spending model budget
    // until the gateway's own timeout: a stop tells the run it is over.
    const { engine } = live();
    engine.submit("Draft a loop");
    const [first] = recorded.sessions;

    engine.stopActive();

    expect(first?.spies.close).toHaveBeenCalledTimes(1);
    expect(first?.spies.close.mock.invocationCallOrder[0]).toBeLessThan(
      first?.spies.dispose.mock.invocationCallOrder[0] ?? 0,
    );
    expect(recorded.sessions[1]?.spies.close).not.toHaveBeenCalled();
  });

  it("denies a decision still parked when the same thread asks for another", async () => {
    const { engine } = live();
    const threadId = activeThread(engine);
    const { config } = only();

    const first = config.confirmServerTool({ name: "studio.itinerary.delete" });
    const second = config.confirmServerTool({ name: "studio.zone.delete" });

    await expect(first).resolves.toBe(false);
    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation?.name).toBe(
      "studio.zone.delete",
    );
    engine.resolveConfirmation(true);
    await expect(second).resolves.toBe(true);
  });

  it("denies the pending confirmation of a conversation that closes", async () => {
    const { engine, tabs } = live();
    const threadId = activeThread(engine);
    let decided: boolean | undefined;
    void only()
      .config.confirmServerTool({ name: "studio.itinerary.delete" })
      .then((approved) => {
        decided = approved;
      });

    tabs().closeCopilotTab(threadId);
    await settle();

    // The run's workflow settles with a refusal rather than waiting on a card that closed with
    // its conversation.
    expect(decided).toBe(false);

    // A late approval finds nothing to approve: the conversation on screen now asked for none.
    const before = engine.getSnapshot();
    engine.resolveConfirmation(true);
    await settle();
    expect(decided).toBe(false);
    expect(engine.getSnapshot()).toBe(before);
  });

  it("denies at once a confirmation that a closed conversation's session asks for", async () => {
    const { engine, tabs } = live();
    const threadId = activeThread(engine);
    const { config } = only();
    tabs().closeCopilotTab(threadId);
    const before = engine.getSnapshot();

    let decided: boolean | undefined;
    void config.confirmServerTool({ name: "studio.zone.delete" }).then((approved) => {
      decided = approved;
    });
    await settle();

    // A tool call still on its way when the conversation closed asks for nothing it could show:
    // no card is raised anywhere, and the call is refused rather than parked until a park.
    expect(decided).toBe(false);
    expect(engine.getSnapshot()).toBe(before);
  });

  it("names the entities a client tool is about to act on", () => {
    const { engine } = live();
    const threadId = activeThread(engine);
    const clientConfirm = contextOf(only()).confirm;

    // The bus raises a destructive CLIENT tool's approval through `ctx.confirm`, which the run
    // points at the in-chat card. The card reads the tool's localized body WITH the request's
    // values, so the user approves a named merge rather than a sentence of placeholders.
    void clientConfirm?.({
      description: "Merge a segment with the one that follows it.",
      descriptionLabel: "confirm.mergeSegments.body",
      input: { itineraryId: "itin-1", segmentId: "seg-a" },
      name: "studio.itinerary.segment.merge",
      tone: "destructive",
      values: { first: "Approach", second: "Summit ridge" },
    });

    const pending = engine.getSnapshot().threads[threadId]?.pendingConfirmation;
    expect(pending?.name).toBe("studio.itinerary.segment.merge");
    expect(pending?.summary).toContain("“Approach”");
    expect(pending?.summary).toContain("“Summit ridge”");
    expect(pending?.summary).not.toContain("{{");
  });

  it("falls back to a client tool's description when it has no localized body", () => {
    const { engine } = live();
    const threadId = activeThread(engine);

    void contextOf(only()).confirm?.({
      description: "Delete this zone.",
      input: { zoneId: "zone-1" },
      name: "studio.zone.delete",
    });

    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation).toEqual({
      name: "studio.zone.delete",
      summary: "Delete this zone.",
    });
  });

  it("phrases a card raised after a locale change in the new language", () => {
    const { engine, options } = live();
    const threadId = activeThread(engine);

    engine.configure({ ...options, strings: frStudioStrings });
    void only().config.confirmServerTool({ name: "studio.itinerary.delete" });

    expect(engine.getSnapshot().threads[threadId]?.pendingConfirmation?.summary).toBe(
      frStudioStrings.confirm.serverToolFallback("studio.itinerary.delete"),
    );
  });

  it("runs every dispatch of a session as the agent, over the studio's live context", () => {
    const { options } = live();
    const ctx = contextOf(only());

    // Layered rather than copied: the studio's own members read through, and the two the run
    // overrides are its own.
    expect(ctx.origin).toBe("agent");
    expect(ctx.ui).toBe(options.context.ui);
    expect(Object.getPrototypeOf(ctx)).toBe(options.context);
  });
});

describe("AgentThreadsEngine tool calls", () => {
  it("locks the entity an editor tool names, and ignores a view verb", () => {
    const { ui } = live();
    const { observer } = only().config;

    observer.onToolCall?.(
      "studio.itinerary.segment.editBegin",
      { color: "#fa5252", mode: "directions", seedVias: [], segmentId: "seg-1" },
      "call-1",
    );
    expect(ui.getState().agentEditLocks).toEqual({ "segment/seg-1": true });

    observer.onToolCall?.("studio.map.fitBoundsToSegment", { segmentId: "seg-2" }, "call-2");
    expect(ui.getState().agentEditLocks).toEqual({ "segment/seg-1": true });
  });

  it("records a permanent activity row and settles it in place", () => {
    const { engine } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    observer.onToolCall?.("studio.terrain.set", { terrain: "satellite" }, "call-1");
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      id: "call-1",
      input: '{\n  "terrain": "satellite"\n}',
      name: "studio.terrain.set",
      role: "activity",
      status: "running",
    });

    observer.onToolResult?.("call-1", { status: "ok", summary: "Switched to satellite" });
    expect(transcriptOf(engine, threadId)).toHaveLength(1);
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      id: "call-1",
      label: "Switched to satellite",
      role: "activity",
      status: "ok",
    });
  });

  it("lands checks-unmet as a warning row", () => {
    const { engine } = live();
    const threadId = activeThread(engine);

    only().config.observer.onChecksUnmet?.(["a draft segment is open for you to save"]);

    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      lines: ["a draft segment is open for you to save"],
      role: "warning",
    });
  });

  it("lands a settled message with the index the run numbered it, and without one when it did not", () => {
    const { engine } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    observer.onMessage?.("Here is the next leg.", 5);
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      content: "Here is the next leg.",
      messageIndex: 5,
      role: "assistant",
    });

    observer.onMessageDelta?.("And");
    observer.onMessage?.("And the one after.");
    const reply = transcriptOf(engine, threadId).at(-1);
    expect(reply).toMatchObject({ content: "And the one after.", role: "assistant" });
    expect((reply as { messageIndex?: number }).messageIndex).toBeUndefined();
  });

  it("renders a question call as its card, whose settle adds nothing", () => {
    const { engine } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    observer.onToolCall?.(
      "studio.question.ask",
      {
        options: [
          { description: "Shorter, but steeper.", label: "North side" },
          { label: "South side" },
        ],
        question: "Which side of the valley?",
      },
      "call-q1",
    );
    observer.onToolResult?.("call-q1", { status: "ok", summary: "Presented 2 options." });

    expect(transcriptOf(engine, threadId)).toHaveLength(1);
    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      id: "call-q1",
      question: "Which side of the valley?",
      role: "question",
      settled: false,
    });
  });

  it("records a malformed question call as an ordinary activity row", () => {
    const { engine } = live();
    const threadId = activeThread(engine);

    only().config.observer.onToolCall?.(
      "studio.question.ask",
      { options: [{ label: "Only" }], question: "?" },
      "call-q2",
    );

    expect(transcriptOf(engine, threadId).at(-1)).toMatchObject({
      id: "call-q2",
      name: "studio.question.ask",
      role: "activity",
      status: "running",
    });
  });

  it("mirrors the runs into the driving flag and clears the locks when they yield", () => {
    const { ui } = live();
    const { observer } = only().config;

    observer.onStateChange?.("running");
    ui.getState().agentLockEntity("segment", "seg-1");
    ui.getState().agentLockEntity("waypoint", "wp-1");
    expect(ui.getState().agentDriving).toBe(true);

    observer.onStateChange?.("awaiting_input");

    expect(ui.getState().agentDriving).toBe(false);
    expect(ui.getState().agentEditLocks).toEqual({});
  });

  it("keeps the lock on the segment a yielding run left open for the user to save", () => {
    const { ui } = live();
    const { observer } = only().config;

    observer.onStateChange?.("running");
    ui.getState().agentLockEntity("segment", "seg-1");
    ui.getState().agentLockEntity("waypoint", "wp-1");
    ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });

    observer.onStateChange?.("awaiting_input");

    expect(ui.getState().agentDriving).toBe(false);
    expect(ui.getState().agentEditLocks).toEqual({ "segment/seg-1": true });
  });

  it("phrases a run error through the copy in force and warns about a draft left open", () => {
    const { engine, ui } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    observer.onError?.("turns", "budget-exhausted");
    ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
    observer.onError?.("turns", "budget-exhausted");

    const errors = transcriptOf(engine, threadId).filter((entry) => entry.role === "error");
    expect(errors.map((entry) => ("content" in entry ? entry.content : null))).toEqual([
      "budget: turns",
      `budget: turns ${enStrings.prompt.budgetDraftOpen}`,
    ]);
  });
});

/**
 * stagedCandidate builds one live-session suggestion candidate; only the fields the card
 * snapshot and the batch framing read carry real values.
 */
const stagedCandidate = (seed: number): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: seed * 10,
  color: "#e8590c",
  descentMeters: 0,
  distanceMeters: 10000 + seed,
  durationSeconds: 7200 + seed,
  elevation: {
    altitudeMax: 2000,
    altitudeMin: 1000,
    ascent: seed * 10,
    descent: 0,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: {
    coordinates: [
      [6.8, 45.9],
      [6.81, 45.91],
    ],
    type: "LineString",
  },
  kept: false,
  seed,
  summary: "route",
});

/**
 * cardOf appends a two-candidate suggestions card to a conversation, as a settled generate does.
 */
const cardOf = (engine: AgentThreadsEngine, observerOf: RecordedSession, ui: UiStoreApi) => {
  ui.getState().openSuggest({ picking: null });
  ui.getState().setSuggestionCandidates([stagedCandidate(7), stagedCandidate(9)], [7, 9]);
  observerOf.config.observer.onToolCall?.("studio.itinerary.suggest.generate", {}, "call-g1");
  observerOf.config.observer.onToolResult?.("call-g1", {
    status: "ok",
    summary: "Generated 2 suggestions.",
  });

  return transcriptOf(engine, activeThread(engine));
};

/** dispatchedNames lists the verbs a bus double was asked to run, in order. */
const dispatchedNames = (bus: ReturnType<typeof busDouble>) =>
  bus.dispatch.mock.calls.map(([, name]) => name);

describe("AgentThreadsEngine suggestions", () => {
  it("renders a settled generate as a suggestions card and frames the batch once", () => {
    const { bus, engine, tabs, ui } = live();
    const threadId = activeThread(engine);
    // The batch frames only while its thread is the tab on screen, and a fresh studio opens on
    // Search, so the conversation is brought forward the way a user watching the run has.
    tabs().setActiveTab(threadId);

    const transcript = cardOf(engine, only(), ui);

    expect(transcript).toHaveLength(2);
    expect(transcript[0]).toMatchObject({ id: "call-g1", role: "activity", status: "ok" });
    expect(transcript[1]).toMatchObject({
      id: "call-g1:card",
      role: "suggestions",
      settled: false,
    });
    expect(dispatchedNames(bus).filter((name) => name === "studio.map.fitBounds")).toHaveLength(1);

    // A replayed settle appends no second card and frames nothing again.
    only().config.observer.onToolResult?.("call-g1", {
      status: "ok",
      summary: "Generated 2 suggestions.",
    });
    expect(transcriptOf(engine, threadId)).toHaveLength(2);
    expect(dispatchedNames(bus).filter((name) => name === "studio.map.fitBounds")).toHaveLength(1);
  });

  it("renders no card for a superseded generate, so a settle never shows another batch", () => {
    const { engine, ui } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    // Both generates are announced before either settles, and the second owns the session.
    observer.onToolCall?.("studio.itinerary.suggest.generate", {}, "call-stale");
    observer.onToolCall?.("studio.itinerary.suggest.generate", {}, "call-live");
    ui.getState().openSuggest({ picking: null });
    ui.getState().setSuggestionCandidates([stagedCandidate(4)], [4]);

    observer.onToolResult?.("call-stale", { status: "ok", summary: "Generated 1 suggestion." });
    expect(
      transcriptOf(engine, threadId).filter((entry) => entry.role === "suggestions"),
    ).toHaveLength(0);

    observer.onToolResult?.("call-live", { status: "ok", summary: "Generated 1 suggestion." });
    const cards = transcriptOf(engine, threadId).filter((entry) => entry.role === "suggestions");
    expect(cards.map((card) => card.id)).toEqual(["call-live:card"]);
  });

  it("appends no card for a generate that landed no candidates", () => {
    const { bus, engine, ui } = live();
    const threadId = activeThread(engine);
    const { observer } = only().config;

    ui.getState().openSuggest({ picking: null });
    observer.onToolCall?.("studio.itinerary.suggest.generate", {}, "call-g1");
    observer.onToolResult?.("call-g1", { status: "ok", summary: "Generated 0 suggestions." });

    expect(transcriptOf(engine, threadId)).toHaveLength(1);
    expect(dispatchedNames(bus)).not.toContain("studio.map.fitBounds");
  });

  it("stages a pick client-side, settles the card and sends the label", async () => {
    const { bus, engine, ui } = live({
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);
    bus.dispatch.mockClear();

    engine.chooseSuggestion("call-g1:card", 9, "I picked route 2 (10.0 km).");
    await settle();

    // One dispatch, the pick applied to the open itinerary; never a whole-itinerary verb.
    expect(dispatchedNames(bus)).toEqual(["studio.itinerary.suggest.applyCandidate"]);
    expect(bus.dispatch.mock.calls[0]?.[2]).toMatchObject({ seed: 9, segmentName: "Segment #1" });
    const transcript = transcriptOf(engine, threadId);
    expect(transcript[1]).toMatchObject({ chosenSeed: 9, role: "suggestions", settled: true });
    expect(transcript.at(-1)).toMatchObject({
      content: "I picked route 2 (10.0 km).",
      role: "user",
    });
  });

  it("stages a double tap exactly once", async () => {
    const { bus, engine, ui } = live({
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);
    bus.dispatch.mockClear();

    engine.chooseSuggestion("call-g1:card", 9, "I picked route 2 (10.0 km).");
    engine.chooseSuggestion("call-g1:card", 9, "I picked route 2 (10.0 km).");
    await settle();

    expect(dispatchedNames(bus)).toEqual(["studio.itinerary.suggest.applyCandidate"]);
    expect(transcriptOf(engine, threadId).filter((entry) => entry.role === "user")).toHaveLength(1);
  });

  it("leaves the card open and writes the staging error when the apply fails", async () => {
    const bus = busDouble(async () => ({
      code: "invalid-input",
      error: "no candidate",
      ok: false,
    }));
    const { engine, ui } = live({ bus });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);

    engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
    await settle();

    const transcript = transcriptOf(engine, threadId);
    expect(transcript[1]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: false });
    expect(transcript.at(-1)).toMatchObject({
      content: enStrings.prompt.suggestionsStageError,
      role: "error",
    });
    expect(transcript.some((entry) => entry.role === "user")).toBe(false);
  });

  it.each(["confirmation-denied", "confirmation-timeout"] as const)(
    "leaves the card pickable and writes nothing when the reader keeps their draft (%s)",
    async (code) => {
      // The apply asks before it drops a staged draft; a reader who keeps theirs refused
      // nothing, so no error is written and the same card takes the next pick.
      const answers: ToolResult[] = [
        { code, error: "kept the draft", ok: false },
        { ok: true, summary: "Applied." },
      ];
      const bus = busDouble(async () => answers.shift() ?? { ok: true, summary: "Applied." });
      const { engine, ui } = live({ bus });
      const threadId = activeThread(engine);
      cardOf(engine, only(), ui);

      engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
      await settle();

      const kept = transcriptOf(engine, threadId);
      expect(kept[1]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: false });
      expect(kept.some((entry) => entry.role === "error" || entry.role === "user")).toBe(false);

      engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
      await settle();

      expect(transcriptOf(engine, threadId)[1]).toMatchObject({ chosenSeed: 7, settled: true });
    },
  );

  it("writes nothing for a pick whose apply lands after the park", async () => {
    let land: (result: ToolResult) => void = () => undefined;
    const bus = busDouble(
      () =>
        new Promise<ToolResult>((resolve) => {
          land = resolve;
        }),
    );
    const { engine, release, ui } = live({
      bus,
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);

    engine.chooseSuggestion("call-g1:card", 9, "I picked route 2 (10.0 km).");
    release();
    land({ ok: true, summary: "Applied." });
    await settle();

    // The answer belongs to a studio nobody watches any more: the card stays as it was, and no
    // run opens for the label.
    const transcript = transcriptOf(engine, threadId);
    expect(transcript[1]).toMatchObject({ chosenSeed: null, settled: false });
    expect(transcript.some((entry) => entry.role === "user")).toBe(false);
    expect(recorded.sessions).toHaveLength(1);
  });

  it("opens no run for a pick whose conversation closed while its apply was out", async () => {
    const answers = new Map<string, (result: ToolResult) => void>();
    const bus = busDouble(
      (name) =>
        new Promise<ToolResult>((resolve) => {
          answers.set(name, resolve);
        }),
    );
    const { engine, tabs, ui } = live({
      bus,
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);

    engine.chooseSuggestion("call-g1:card", 9, "I picked route 2 (10.0 km).");
    tabs().closeCopilotTab(threadId);
    const before = engine.getSnapshot();
    answers.get("studio.itinerary.suggest.applyCandidate")?.({ ok: true, summary: "Applied." });
    await settle();

    // The answer belongs to a conversation that is gone: no session is built for it, no run
    // opens, since nothing could show that run or stop it, and nothing is written.
    expect(recorded.sessions).toHaveLength(1);
    expect(recorded.sessions.flatMap(({ spies }) => spies.start.mock.calls)).toEqual([]);
    expect(engine.getSnapshot()).toBe(before);
  });

  it("discards a closing conversation's headless suggest session, but never one the human is using", () => {
    const first = live();
    first.ui.getState().openSuggest({ picking: null });
    first.tabs().closeCopilotTab(activeThread(first.engine));
    expect(dispatchedNames(first.bus)).toContain("studio.itinerary.suggest.discard");

    const second = live();
    second.ui.getState().openSuggest();
    second.ui.getState().setOpenContent("suggest");
    second.tabs().closeCopilotTab(activeThread(second.engine));
    expect(dispatchedNames(second.bus)).not.toContain("studio.itinerary.suggest.discard");
  });

  it("holds a host's bus that rejects a dispatch the engine does not await", async () => {
    // A tool bus's dispatch never rejects and a host's own may.
    const { engine, tabs, ui } = live({
      bus: plainBusOf(() => Promise.reject(new Error("the bus is down"))),
    });
    const threadId = activeThread(engine);

    const unhandled = await rejectionsLeftBy(() => {
      // The commands that run a tool: open, switch, preview and close.
      engine.newAiTab();
      engine.switchTab(SEARCH_TAB_ID);
      engine.previewCandidate(7);
      engine.closeAiTab("thread-none");
      // The frame of a generated batch, made while its conversation is on screen.
      tabs().setActiveTab(threadId);
      cardOf(engine, only(), ui);
      // The discard of the headless suggest session its closing conversation staged.
      tabs().closeCopilotTab(threadId);
    });

    expect(unhandled).toEqual([]);
  });

  it("reads a host's bus that rejects the apply of a pick as an apply that failed", async () => {
    let asked = 0;
    const { engine, ui } = live({
      bus: plainBusOf(() => {
        asked += 1;

        return Promise.reject(new Error("the bus is down"));
      }),
    });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);
    asked = 0;

    const unhandled = await rejectionsLeftBy(() => {
      engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
    });

    expect(unhandled).toEqual([]);
    // The card's own contract for a failed apply: it stays open under the staging error.
    const transcript = transcriptOf(engine, threadId);
    expect(transcript[1]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: false });
    expect(transcript.at(-1)).toMatchObject({
      content: enStrings.prompt.suggestionsStageError,
      role: "error",
    });
    expect(transcript.some((entry) => entry.role === "user")).toBe(false);

    // The card's guard is released, so the user picks again.
    await rejectionsLeftBy(() => {
      engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
    });
    expect(asked).toBe(2);
  });

  it.each([
    ["answers nothing", () => Promise.resolve(undefined)],
    ["answers no promise", () => undefined],
    ["answers a value with no outcome", () => Promise.resolve({ data: {} })],
  ])("reads the apply of a pick whose bus %s as an apply that failed", async (_, dispatch) => {
    const { engine, ui } = live({ bus: plainBusOf(dispatch) });
    const threadId = activeThread(engine);
    cardOf(engine, only(), ui);

    const unhandled = await rejectionsLeftBy(() => {
      engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
    });

    expect(unhandled).toEqual([]);
    const transcript = transcriptOf(engine, threadId);
    expect(transcript[1]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: false });
    expect(transcript.at(-1)).toMatchObject({
      content: enStrings.prompt.suggestionsStageError,
      role: "error",
    });
    expect(transcript.some((entry) => entry.role === "user")).toBe(false);
  });

  it("throws from no command over a bus whose dispatch answers no promise", async () => {
    // A bare spy is such a bus, and a binding's suite hands the engine one.
    const { engine, tabs, ui } = live({ bus: plainBusOf(() => undefined) });
    const threadId = activeThread(engine);

    const unhandled = await rejectionsLeftBy(() => {
      expect(() => {
        engine.newAiTab();
        engine.switchTab(SEARCH_TAB_ID);
        engine.previewCandidate(7);
        engine.closeAiTab("thread-none");
        tabs().setActiveTab(threadId);
        cardOf(engine, only(), ui);
        engine.chooseSuggestion("call-g1:card", 7, "I picked route 1.");
        tabs().closeCopilotTab(threadId);
      }).not.toThrow();
    });

    expect(unhandled).toEqual([]);
  });

  it("leaves the batch staged when the closing conversation does not own it", () => {
    const { bus, engine, tabs, ui } = live();
    const owner = activeThread(engine);

    only().config.observer.onToolCall?.("studio.itinerary.suggest.generate", {}, "call-owned");
    ui.getState().openSuggest();
    ui.getState().setSuggestionCandidates([stagedCandidate(5)], [5]);

    const visitor = tabs().addCopilotTab();
    expect(visitor).not.toBe(owner);
    tabs().closeCopilotTab(visitor);

    expect(dispatchedNames(bus)).not.toContain("studio.itinerary.suggest.discard");
  });
});

describe("AgentThreadsEngine tabs", () => {
  it("dispatches its tab commands through the bus, with its own strip on the context", () => {
    const { bus, engine, tabs } = live();
    const threadId = activeThread(engine);

    engine.newAiTab();
    engine.switchTab(threadId);
    engine.closeAiTab(threadId);

    expect(bus.dispatch.mock.calls.map(([, name, input]) => [name, input])).toEqual([
      ["studio.tabs.create", { kind: "copilot" }],
      ["studio.tabs.switch", { tabId: threadId }],
      ["studio.tabs.close", { tabId: threadId }],
    ]);
    // A tab verb reaches the conversations whether or not the host's own context reads the
    // registered strip.
    for (const [ctx] of bus.dispatch.mock.calls) {
      expect(ctx.tabs).toBe(tabs());
    }
  });

  it("says which tabs its strip holds: Search and each open conversation", () => {
    const { engine, tabs } = live();
    const threadId = activeThread(engine);

    // The tab verbs ask the strip, and answer `not-found` for an id it says it does not hold.
    expect(tabs().hasTab?.("search")).toBe(true);
    expect(tabs().hasTab?.(threadId)).toBe(true);
    expect(tabs().hasTab?.("no-such-tab")).toBe(false);
  });

  it("holds the withheld tab on the strip of a viewer withheld the co-pilot", () => {
    const { tabs } = live({ entitled: false });

    expect(tabs().hasTab?.("withheld")).toBe(true);
    expect(tabs().hasTab?.("search")).toBe(true);
  });

  it("opens a conversation on screen, mirrors it, and builds its session on its first message", () => {
    const { engine, tabs, url } = live();

    const opened = tabs().addCopilotTab();

    expect(engine.getSnapshot().activeTabId).toBe(opened);
    expect(url.write).toHaveBeenLastCalledWith({
      activeThreadId: opened,
      threads: [
        { id: "thread-1", runId: null },
        { id: opened, runId: null },
      ],
    });
    expect(tabs().countOpen()).toBe(2);

    // Its host is ready for a tool or a submit to find, and its session is built lazily.
    expect(recorded.sessions).toHaveLength(1);
    engine.submit("Plan a loop from here");
    expect(recorded.sessions).toHaveLength(2);
  });

  it("finishes a closed conversation's run and opens a fresh one when it was the last", () => {
    const { engine, tabs } = live();
    const threadId = activeThread(engine);
    const { spies } = only();

    tabs().closeCopilotTab(threadId);

    expect(spies.close).toHaveBeenCalledTimes(1);
    expect(spies.dispose).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().order).toEqual(["thread-2"]);
  });

  it("closes every conversation on a reset and lands on Search behind a fresh one", () => {
    const { engine, tabs } = live();
    tabs().addCopilotTab();

    tabs().reset();

    expect(engine.getSnapshot().order).toEqual(["thread-3"]);
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });

  it("reveals the latest conversation rather than opening a second one", () => {
    const { engine, tabs } = live();

    expect(tabs().openCopilot()).toBe("thread-1");
    expect(tabs().openCopilot()).toBe("thread-1");
    expect(engine.getSnapshot().order).toEqual(["thread-1"]);
    expect(engine.getSnapshot().activeTabId).toBe("thread-1");
  });

  it("answers the tab on screen and changes nothing once parked", () => {
    const { engine, release, tabs } = live();
    const strip = tabs();
    release();

    expect(strip.addCopilotTab()).toBe(SEARCH_TAB_ID);
    expect(strip.openCopilot()).toBe(SEARCH_TAB_ID);
    strip.reset();
    strip.setActiveTab("thread-1");
    expect(engine.getSnapshot().order).toEqual(["thread-1"]);
    expect(engine.getSnapshot().activeTabId).toBe(SEARCH_TAB_ID);
  });
});

/** zoneCreateFor arms a zone create for `organizationId` and returns the session it opened. */
const zoneCreateFor = (organizationId: string | null): UiState["zoneEditSession"] => {
  const scratch = createUiStore();
  scratch.getState().beginZoneEdit({
    intent: "create",
    level: "danger",
    mode: "polygon",
    organizationId,
    zoneId: "zone-draft",
  });

  return scratch.getState().zoneEditSession;
};

describe("AgentThreadsEngine routing", () => {
  /** submitWith submits one message over a studio with `open` open, and reports the outcome. */
  const submitWith = async (open: Partial<UiState>) => {
    const { engine } = live({ ui: open });
    const threadId = activeThread(engine);
    engine.submit("Plan a loop from here");
    await settle();

    return {
      organizations: only().spies.start.mock.calls.map((args) => args[1]),
      transcript: transcriptOf(engine, threadId),
    };
  };

  it("routes no server tool unless the host says its credential reaches them", async () => {
    // Under a publishable key a run calls no server tool, and the API refuses a start that names
    // any: a session routes them only where the host turned it on.
    const open = {
      activeItinerary: { organization_id: "org-trips" } as UiState["activeItinerary"],
    };
    const { engine } = live({ ui: open });
    engine.submit("Plan a loop from here");
    await settle();

    expect(only().config.routesServerTools).toBeUndefined();
  });

  it("hands a session the host's word that its credential reaches the server tools", async () => {
    const built = rig({
      ui: { activeItinerary: { organization_id: "org-trips" } as UiState["activeItinerary"] },
    });
    const engine = new AgentThreadsEngine({ ...built.options, routesServerTools: true });
    engine.subscribe(() => undefined);
    engine.submit("Plan a loop from here");
    await settle();

    expect(only().config.routesServerTools).toBe(true);
  });

  it("scopes a run to the open itinerary's organization, ahead of a zone's", async () => {
    const { organizations } = await submitWith({
      activeItinerary: { organization_id: "org-trips" } as UiState["activeItinerary"],
      activeZone: { organization_id: "org-zones" } as UiState["activeZone"],
    });

    expect(organizations).toEqual(["org-trips"]);
  });

  it("scopes a run to the organization an armed zone create drafts for", async () => {
    const { organizations, transcript } = await submitWith({
      zoneEditSession: zoneCreateFor("org-drafts"),
    });

    expect(organizations).toEqual(["org-drafts"]);
    expect(transcript.filter((entry) => entry.role === "error")).toEqual([]);
  });

  it.each([
    [
      "a personal itinerary beside an organization's zone",
      {
        activeItinerary: { organization_id: null } as UiState["activeItinerary"],
        activeZone: { organization_id: "org-zones" } as UiState["activeZone"],
      },
      PERSONAL_RESOURCE,
    ],
    [
      "a personal zone",
      { activeZone: { organization_id: null } as UiState["activeZone"] },
      PERSONAL_RESOURCE,
    ],
    ["a personal zone create", { zoneEditSession: zoneCreateFor(null) }, PERSONAL_RESOURCE],
    ["nothing open", {}, NO_RESOURCE],
  ])("opens no run for %s, and says why", async (_name, open, sentence) => {
    const { organizations, transcript } = await submitWith(open);

    expect(organizations).toEqual([]);
    expect(transcript.at(-1)).toMatchObject({ content: sentence, role: "error" });
  });

  it("reports what each tool moved and what to try after a failure, from the studio's own tables", () => {
    live();
    const { config } = only();
    const { code, tool } = statedRecovery();

    // The playbook tells the model a result carries what it moved, and a failure its recovery:
    // a session built with neither would answer every tool call bare.
    expect(config.stateDelta).toBe(studioStateDelta);
    expect(config.recoveryFor?.(tool, code)).toBe(recoveryFor(tool, code));
    expect(config.recoveryFor?.("acme.tool.no.playbook.names", code)).toBeUndefined();
  });

  it("appends the host's remedy to the playbook's recovery, read at the failure", () => {
    const { engine, options } = live();
    const { config } = only();
    const { code, tool } = statedRecovery();

    // Stated after the session was built: the addendum is read when a call fails, so a host
    // that changes it reaches the conversations already open.
    engine.configure({
      ...options,
      recoveryAddendum: (failed, failedCode) =>
        failedCode === "upgrade-required" || failed === tool
          ? "Offer the account page."
          : undefined,
    });

    expect(config.recoveryFor?.(tool, code)).toBe(
      `${recoveryFor(tool, code) ?? ""} Offer the account page.`,
    );
    expect(config.recoveryFor?.("acme.tool.no.playbook.names", "upgrade-required")).toBe(
      "Offer the account page.",
    );
    expect(config.recoveryFor?.("acme.tool.no.playbook.names", "conflict")).toBeUndefined();
  });

  it("offers a turn the surfaces its message routes to, and re-picks from state on a settle", async () => {
    const { engine } = live({
      ui: { activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"] },
    });
    const { config, spies } = only();

    // Before any message a thread offers every permitted tool.
    expect(config.toolSurface?.()).toBeUndefined();

    engine.submit("Suggest a route to the lake");
    await settle();
    expect(config.toolSurface?.()).toBeInstanceOf(Set);
    expect(spies.start).toHaveBeenCalledTimes(1);

    // A tool that lands re-picks the tool set and carries it into the open run.
    const before = spies.routeTools.mock.calls.length;
    config.observer.onToolResult?.("call-1", { status: "ok" });
    expect(spies.routeTools.mock.calls.length).toBe(before + 1);
  });
});
