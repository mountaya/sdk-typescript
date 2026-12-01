import type { Position } from "geojson";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails, Mountaya } from "@mountaya/client";
import { LIVE_SEGMENT_THROTTLE_MS } from "@mountaya/elements/collab";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";
import type { MapClient, SegmentDraft } from "@mountaya/elements/map-client";
import type { SegmentRoute } from "@mountaya/elements/seams";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { collabSeamSpy, makeApiCtx } from "../../../test/editorTestHelpers.js";
import type { ConfirmationRequest } from "../../bus/rules/types.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { enStrings } from "../../strings/rules/en.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import { type SegmentEditBegin, synthesizeDraftSegment } from "../stores/segmentEdit.js";
import {
  type SegmentDraftConfig,
  type SegmentDraftContext,
  SegmentDraftEngine,
  type SegmentDraftEngineOptions,
} from "./segmentDraft.js";

/**
 * The machine behind a segment edit's drafts, driven headless: a map double that records what it
 * is armed with and which listeners it holds, a real UI store, and a bus whose dispatch is a spy.
 */

/** The segment every case edits. */
const SEGMENT_ID = "seg-1";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * surfacedFaults holds every task queued on a microtask, where the runtime would raise a fault the
 * engine hands to the program. A case runs one to read the fault it carries.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

/** routeAt is the profile a draft carries, told apart by its distance. */
const routeAt = (distance: number): SegmentRoute => ({
  distance,
  duration: 600,
  geometry: {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
    ],
    type: "LineString",
  },
});

/** viasOf is a draft's handles, as many as asked for, along one line. */
const viasOf = (count: number): Position[] =>
  Array.from({ length: count }, (_, index) => [6 + index / 100, 45]);

/** draftOf is one draft with the given phase and origin, carrying a route of the given distance. */
const draftOf = (
  phase: SegmentDraft["phase"],
  options: { programmatic?: boolean; route?: SegmentRoute | null; vias?: number } = {},
): SegmentDraft => ({
  phase,
  programmatic: options.programmatic ?? false,
  route: options.route === undefined ? routeAt(1000) : options.route,
  vias: viasOf(options.vias ?? 2),
});

/**
 * directionsAnswer is what the Data API's directions answers for one routed line, with a tollway
 * on it when asked for. A tollway with no stretch to place it with is one occurrence per edit.
 */
const directionsAnswer = (tollway: boolean) => ({
  routes: [
    {
      analysis: {
        advisories: { restrictedAccess: false, roadAccessInfo: [], tollway, tollwayInfo: [] },
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      avoidance: "NOT_REQUESTED",
      distance: 1200,
      duration: 900,
      elevation: null,
      geometry: {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "LineString",
      },
      steps: [],
      summary: "",
    },
  ],
});

/** MapDouble is a map client that records which draft listeners it holds. */
interface MapDouble {
  readonly client: MapClient;
  /** Delivers a draft to every listener the map holds now. */
  readonly emit: (draft: SegmentDraft) => void;
  /** Every listener ever handed to the map, released or not. */
  readonly everHeld: Array<(draft: SegmentDraft) => void>;
  /** How many listeners the map holds now. */
  readonly held: () => number;
}

/** mapDouble builds a map client whose draft seam a case drives by hand. */
const mapDouble = (): MapDouble => {
  const live = new Set<(draft: SegmentDraft) => void>();
  const everHeld: Array<(draft: SegmentDraft) => void> = [];
  const client = createMapClientSpy(vi.fn, {
    onSegmentDraftChange: (listener) => {
      live.add(listener);
      everHeld.push(listener);

      return () => {
        live.delete(listener);
      };
    },
  });

  return {
    client,
    emit: (draft) => {
      for (const listener of [...live]) {
        listener(draft);
      }
    },
    everHeld,
    held: () => live.size,
  };
};

/** Harness is one engine over one store and one map, and the spies a case reads. */
interface Harness {
  readonly config: SegmentDraftConfig;
  readonly dispatch: ReturnType<typeof vi.fn>;
  readonly engine: SegmentDraftEngine;
  readonly map: MapDouble;
  readonly store: UiStoreApi;
}

/** HarnessOptions is what one case changes about the engine it builds. */
interface HarnessOptions {
  readonly collab?: SegmentDraftConfig["collab"];
  readonly confirm?: (request: ConfirmationRequest) => Promise<boolean>;
  readonly data?: Mountaya;
  readonly strings?: SegmentDraftConfig["strings"];
  readonly throttleMs?: number;
}

/** harness builds an engine over a fresh store and map double, and constructs nothing else. */
const harness = (options: HarnessOptions = {}): Harness => {
  const store = createUiStore();
  const map = mapDouble();
  // An untyped spy. The slot answers each verb by that verb's own data, which no one function
  // written here does for every name, and the engine reads `ok` alone of what it dispatches.
  const dispatch = vi.fn().mockResolvedValue({ ok: true, summary: "" });
  const context: SegmentDraftContext = {
    api: options.data === undefined ? undefined : { client: options.data },
    capabilities: new Set(),
    confirm: options.confirm,
    ui: store,
  };
  const config: SegmentDraftConfig = {
    bus: { dispatch, dispatchUnsafe: async () => ({ ok: true, summary: "" }) },
    client: map.client,
    collab: options.collab,
    context,
    strings: options.strings ?? enStrings,
  };
  const engine = new SegmentDraftEngine({ ...config, throttleMs: options.throttleMs });

  return { config, dispatch, engine, map, store };
};

/** dispatchesOf answers the calls a harness's bus took for one verb, each as its arguments. */
const dispatchesOf = (dispatch: Harness["dispatch"], name: string): unknown[][] =>
  dispatch.mock.calls.filter((call) => call[1] === name);

/** begin opens a segment edit on the store, the way the editBegin tool does. */
const begin = (store: UiStoreApi, overrides: Partial<SegmentEditBegin> = {}): void => {
  store.getState().beginSegmentEdit({
    activitySlug: "hiking-and-trail",
    draftColor: "#1c7ed6",
    mode: "directions",
    segmentId: SEGMENT_ID,
    ...overrides,
  });
};

/**
 * persist puts a segment into the open itinerary, the one under edit unless another is named, so
 * a projection has a base.
 */
const persist = (store: UiStoreApi, segmentId: string = SEGMENT_ID): void => {
  store.getState().setActiveItinerary({
    activity_id: "act-foot",
    id: "itin-1",
    segments: [
      synthesizeDraftSegment({
        draftColor: "#1c7ed6",
        draftName: "Day 1",
        itineraryId: "itin-1",
        mode: "directions",
        segmentId,
      }),
    ],
    waypoints: [],
  } as unknown as ItineraryWithDetails);
};

describe("the lifecycle", () => {
  test("constructing one arms nothing, listens to nothing and writes nothing", () => {
    const store = createUiStore();
    begin(store);
    const subscribe = vi.spyOn(store, "subscribe");
    const map = mapDouble();
    const before = store.getState();

    const engine = new SegmentDraftEngine({
      bus: { dispatch: vi.fn(), dispatchUnsafe: vi.fn() },
      client: map.client,
      context: { capabilities: new Set(), ui: store },
      strings: enStrings,
    });

    expect(map.client.beginSegmentEdit).not.toHaveBeenCalled();
    expect(map.client.onSegmentDraftChange).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(store.getState()).toBe(before);
    expect(engine.getSnapshot()).toEqual({
      armed: false,
      mode: null,
      segmentId: null,
      viaCount: 0,
    });
  });

  test("the first subscriber arms the open session, and the snapshot names it", () => {
    const { engine, map, store } = harness();
    begin(store);

    engine.subscribe(() => {});

    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(map.held()).toBe(1);
    expect(engine.getSnapshot()).toEqual({
      armed: true,
      mode: "directions",
      segmentId: SEGMENT_ID,
      viaCount: 0,
    });
  });

  test("subscribe, unsubscribe and subscribe again leave one listener on the map", () => {
    const { engine, map, store } = harness();
    begin(store);

    engine.subscribe(() => {})();
    engine.subscribe(() => {});

    expect(map.held()).toBe(1);
    map.emit(draftOf("settled"));
    expect(store.getState().segmentEditSession?.past).toHaveLength(1);
  });

  test("a second subscriber shares the one armed edit, and the engine parks only when both leave", () => {
    const { engine, map, store } = harness();
    begin(store);

    const first = engine.subscribe(() => {});
    const second = engine.subscribe(() => {});
    first();

    expect(map.client.onSegmentDraftChange).toHaveBeenCalledOnce();
    expect(map.held()).toBe(1);

    second();
    expect(map.held()).toBe(0);
  });

  test("the last unsubscribe parks: the pending route is dropped and the live slot cleared", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    const release = engine.subscribe(() => {});
    map.emit(draftOf("live", { route: routeAt(1000) }));
    map.emit(draftOf("live", { route: routeAt(1100) }));

    release();
    // Parking closes the throttle's window as well as dropping its route: no timer outlives it.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);

    expect(map.held()).toBe(0);
    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
    expect(engine.getSnapshot().armed).toBe(false);
  });

  test("a parked engine arms nothing when a session opens", () => {
    const { engine, map, store } = harness();
    engine.subscribe(() => {})();

    begin(store);

    expect(map.client.beginSegmentEdit).not.toHaveBeenCalled();
    expect(map.held()).toBe(0);
  });

  test("the edit is never disposed: parking leaves the map's editor to the tool path", () => {
    const { engine, map, store } = harness();
    begin(store);

    engine.subscribe(() => {})();

    expect(map.client.endSegmentEdit).not.toHaveBeenCalled();
  });

  test("after dispose every call is inert, and dispose is idempotent", () => {
    const { engine, map, store } = harness();
    begin(store);
    const listener = vi.fn();
    engine.subscribe(listener);
    // The subscription armed the open session, which the listener heard.
    listener.mockClear();

    engine.dispose();
    engine.dispose();
    const release = engine.subscribe(listener);
    engine.configure({ ...harness().config, client: mapDouble().client });
    release();
    map.emit(draftOf("settled"));

    expect(map.held()).toBe(0);
    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(store.getState().segmentEditSession?.past).toEqual([]);
    expect(engine.getSnapshot().armed).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  test("dispose drops a pending route, and no timer outlives the engine", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    map.emit(draftOf("live", { route: routeAt(1000) }));
    map.emit(draftOf("live", { route: routeAt(1100) }));

    engine.dispose();

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);
    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
  });
});

describe("arming", () => {
  test("a session closing disarms, and the next one arms again", () => {
    const { engine, map, store } = harness();
    engine.subscribe(() => {});
    begin(store);

    store.getState().cancelSegmentEdit();
    expect(engine.getSnapshot().armed).toBe(false);
    expect(map.held()).toBe(0);

    begin(store, { mode: "linestring", segmentId: "seg-2" });
    expect(map.client.beginSegmentEdit).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()).toMatchObject({
      armed: true,
      mode: "linestring",
      segmentId: "seg-2",
    });
  });

  test("a draft pushed within the session re-arms nothing", () => {
    const { engine, map, store } = harness();
    begin(store);
    engine.subscribe(() => {});

    map.emit(draftOf("settled"));
    store.getState().pushSegmentDraft({ coordinates: [[6, 45]], type: "MultiPoint" });

    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(map.client.onSegmentDraftChange).toHaveBeenCalledOnce();
  });

  test("a new seed on the open session re-arms the editor and keeps its listener", () => {
    const { engine, map, store } = harness();
    begin(store);
    engine.subscribe(() => {});

    begin(store, { seedVias: [[6.2, 45.2]] });

    expect(map.client.beginSegmentEdit).toHaveBeenCalledTimes(2);
    expect(map.client.onSegmentDraftChange).toHaveBeenCalledOnce();
  });

  test("with no map client nothing is armed, and one arriving arms the open session", () => {
    const { config, engine, map, store } = harness();
    begin(store);
    engine.configure({ ...config, client: null });
    engine.subscribe(() => {});
    expect(engine.getSnapshot().armed).toBe(false);

    engine.configure(config);

    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(engine.getSnapshot().armed).toBe(true);
  });

  test("configure with nothing changed arms nothing again", () => {
    const { config, engine, map, store } = harness();
    begin(store);
    engine.subscribe(() => {});

    engine.configure({ ...config });
    engine.configure({ ...config, collab: null, strings: frStudioStrings });

    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(map.client.onSegmentDraftChange).toHaveBeenCalledOnce();
  });

  test("a replaced map client is armed and listened to, and the old one is let go", () => {
    const { config, engine, map, store } = harness();
    begin(store);
    engine.subscribe(() => {});
    const next = mapDouble();

    engine.configure({ ...config, client: next.client });

    expect(map.held()).toBe(0);
    expect(next.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(next.held()).toBe(1);
  });

  test("the editor is armed with the session's segment, mode, activity and colour", () => {
    const { engine, map, store } = harness();
    begin(store, { pinnedStart: [6, 45], seedVias: [[6.1, 45.1]] });
    engine.subscribe(() => {});

    expect(vi.mocked(map.client.beginSegmentEdit).mock.calls[0]?.[0]).toMatchObject({
      activitySlug: "hiking-and-trail",
      color: "#1c7ed6",
      featureId: SEGMENT_ID,
      mode: "directions",
      pinnedStart: [6, 45],
      seedVias: [[6.1, 45.1]],
    });
  });
});

describe("a begin the map client refuses", () => {
  /** The refusal a map client gives a directions edit it cannot route. */
  const refusal = new MountayaElementsError("DirectionsSegmentEngine: activitySlug is undefined.");

  /** refusing makes the harness's map refuse its next begin, as the map client does by throwing. */
  const refusing = (map: MapDouble): void => {
    vi.mocked(map.client.beginSegmentEdit).mockImplementationOnce(() => {
      throw refusal;
    });
  };

  test("throws into no store write, arms nothing and asks the tool path to end the session", () => {
    const { config, dispatch, engine, map, store } = harness();
    const surfaced = surfacedFaults();
    refusing(map);
    engine.subscribe(() => {});

    // The store write that wakes the engine is the session's own begin: it is not the map's
    // refusal to answer for.
    expect(() => begin(store)).not.toThrow();

    expect(dispatchesOf(dispatch, "studio.itinerary.segment.editCancel")).toEqual([
      [config.context, "studio.itinerary.segment.editCancel", {}],
    ]);
    // The cancel is asked first: a bus that answers one verb at a time ends the session before
    // it says anything.
    expect(dispatch.mock.calls[0]?.[1]).toBe("studio.itinerary.segment.editCancel");
    expect(engine.getSnapshot().armed).toBe(false);
    expect(map.held()).toBe(0);
    // The refusal names what the map lacked, and reaches the program as its own uncaught error.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(refusal);
  });

  test("is not armed again by a later store write, and holds no subscription to the map's drafts", () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    refusing(map);
    engine.subscribe(() => {});
    begin(store);

    // The session is still open while the cancel is on its way: nothing arms it meanwhile.
    store.getState().bumpEditDirtyTick();

    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(dispatchesOf(dispatch, "studio.itinerary.segment.editCancel")).toHaveLength(1);
    expect(map.held()).toBe(0);
    expect(engine.getSnapshot().armed).toBe(false);
  });

  test("the session that follows is armed, with the same inputs", () => {
    const { engine, map, store } = harness();
    surfacedFaults();
    refusing(map);
    engine.subscribe(() => {});
    begin(store);

    store.getState().cancelSegmentEdit();
    begin(store);

    expect(map.client.beginSegmentEdit).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot().armed).toBe(true);
  });

  test("a surface mounted, unmounted and mounted again over the refused session asks for one cancel", () => {
    const { dispatch, engine, map, store } = harness();
    const surfaced = surfacedFaults();
    vi.mocked(map.client.beginSegmentEdit).mockImplementation(() => {
      throw refusal;
    });
    begin(store);

    // StrictMode: subscribe, release and subscribe again, over a session the cancel has not closed
    // yet. The harness's bus runs no handler, as a host's bus that answers on a later turn.
    const release = engine.subscribe(() => {});
    release();
    engine.subscribe(() => {});

    expect(map.client.beginSegmentEdit).toHaveBeenCalledOnce();
    expect(dispatchesOf(dispatch, "studio.itinerary.segment.editCancel")).toHaveLength(1);
    expect(surfaced).toHaveLength(1);
  });

  test("tells the reader the edit did not open, in the bundle's sentence, once per refused session", () => {
    const { config, dispatch, engine, map, store } = harness();
    surfacedFaults();
    vi.mocked(map.client.beginSegmentEdit).mockImplementation(() => {
      throw refusal;
    });
    begin(store);

    // Mounted, unmounted and mounted again, then a store write: the one refused session is told
    // of once, as it is cancelled once.
    const release = engine.subscribe(() => {});
    release();
    engine.subscribe(() => {});
    store.getState().bumpEditDirtyTick();

    expect(dispatchesOf(dispatch, "studio.alert.show")).toEqual([
      [
        config.context,
        "studio.alert.show",
        { level: "error", message: enStrings.editing.segmentEditBeginFailed },
      ],
    ]);
  });

  test("tells each refused session, in the words the engine holds when it is refused", () => {
    const { config, dispatch, engine, map, store } = harness();
    surfacedFaults();
    vi.mocked(map.client.beginSegmentEdit).mockImplementation(() => {
      throw refusal;
    });
    engine.subscribe(() => {});
    begin(store);

    // The reader changes language, the refused session closes, and the next one is refused too.
    engine.configure({ ...config, strings: frStudioStrings });
    store.getState().cancelSegmentEdit();
    begin(store);

    const told = dispatchesOf(dispatch, "studio.alert.show").map((call) => call[2]);
    expect(told).toEqual([
      { level: "error", message: enStrings.editing.segmentEditBeginFailed },
      { level: "error", message: frStudioStrings.editing.segmentEditBeginFailed },
    ]);
    // Two sentences, so the second alert is the second language and not the first one again.
    expect(frStudioStrings.editing.segmentEditBeginFailed).not.toBe(
      enStrings.editing.segmentEditBeginFailed,
    );
  });

  test("a session the map takes is told nothing", () => {
    const { dispatch, engine, store } = harness();
    engine.subscribe(() => {});
    begin(store);

    expect(engine.getSnapshot().armed).toBe(true);
    expect(dispatchesOf(dispatch, "studio.alert.show")).toEqual([]);
  });

  test("a session opened while the engine is parked over a refused one is armed", () => {
    const { engine, map, store } = harness();
    surfacedFaults();
    refusing(map);
    const release = engine.subscribe(() => {});
    begin(store);
    release();

    // The refused session closes and another opens on the same segment, with nobody watching.
    store.getState().cancelSegmentEdit();
    begin(store);
    engine.subscribe(() => {});

    expect(map.client.beginSegmentEdit).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot().armed).toBe(true);
  });

  test("closes the session itself when the tool path does not", async () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    dispatch.mockResolvedValueOnce({ error: "unknown tool", ok: false });
    refusing(map);
    engine.subscribe(() => {});

    begin(store);
    await vi.advanceTimersByTimeAsync(0);

    expect(store.getState().segmentEditSession).toBeNull();
  });

  test("a cancel refused late closes no session begun since on the same segment", async () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    let answer: (value: { error: string; ok: false }) => void = () => {};
    dispatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    refusing(map);
    engine.subscribe(() => {});
    begin(store);

    // Another path closes the refused session and the reader begins again on the same segment.
    // The map takes this one, so the engine arms it.
    store.getState().cancelSegmentEdit();
    begin(store);
    expect(engine.getSnapshot().armed).toBe(true);
    const armedSession = store.getState().segmentEditSession;

    answer({ error: "unknown tool", ok: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(store.getState().segmentEditSession).toBe(armedSession);
  });

  test("a cancel that rejects late closes no session that took the refused one's place", async () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    let fail: (reason: Error) => void = () => {};
    dispatch.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    refusing(map);
    engine.subscribe(() => {});
    begin(store);

    // A begin with another seed takes the refused session's place in one store write, as a
    // proposal does. The map takes this one, so the engine arms it.
    begin(store, { seedVias: [[6, 45]] });
    expect(engine.getSnapshot().armed).toBe(true);
    const armedSession = store.getState().segmentEditSession;

    fail(new Error("the bus is gone"));
    await vi.advanceTimersByTimeAsync(0);

    expect(store.getState().segmentEditSession).toBe(armedSession);
  });

  test("a parked engine still closes the session when the tool path does not", async () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    dispatch.mockResolvedValueOnce({ error: "unknown tool", ok: false });
    refusing(map);
    const release = engine.subscribe(() => {});

    begin(store);
    release();
    await vi.advanceTimersByTimeAsync(0);

    // Parked is not over: the surface may mount again, over a map that is editing nothing.
    expect(store.getState().segmentEditSession).toBeNull();
  });

  test("a disposed engine closes no session when the cancel it asked for is refused", async () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    dispatch.mockResolvedValueOnce({ error: "unknown tool", ok: false });
    refusing(map);
    engine.subscribe(() => {});

    begin(store);
    engine.dispose();
    await vi.advanceTimersByTimeAsync(0);

    expect(store.getState().segmentEditSession).not.toBeNull();
  });

  test("a disposed engine closes no session when the cancel it asked for rejects", async () => {
    const { dispatch, engine, map, store } = harness();
    surfacedFaults();
    dispatch.mockRejectedValueOnce(new Error("the bus is gone"));
    refusing(map);
    engine.subscribe(() => {});

    begin(store);
    engine.dispose();
    await vi.advanceTimersByTimeAsync(0);

    expect(store.getState().segmentEditSession).not.toBeNull();
  });

  test("ends the session through the bus's own cancel, which releases the lock the begin took", async () => {
    const bus = studioToolBus();
    const collab = collabSeamSpy();
    const map = mapDouble();
    const context = {
      ...makeApiCtx(["authenticated", "editor"], fakeStudioCache(), { map: map.client }),
      collab,
    };
    const engine = new SegmentDraftEngine({ bus, client: map.client, context, strings: enStrings });
    surfacedFaults();
    refusing(map);
    engine.subscribe(() => {});

    const begun = await bus.dispatch(context, "studio.itinerary.segment.editBegin", {
      activitySlug: "hiking-and-trail",
      color: "#1971c2",
      mode: "directions",
      segmentId: SEGMENT_ID,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(begun.ok).toBe(true);
    expect(context.ui.getState().segmentEditSession).toBeNull();
    expect(collab.releaseLock).toHaveBeenCalledWith({ id: SEGMENT_ID, kind: "segment" });
    expect(map.client.endSegmentEdit).toHaveBeenCalledOnce();
  });

  test("leaves the sentence on the map through the bus's own alert, with the session closed", async () => {
    const bus = studioToolBus();
    const map = mapDouble();
    const context = makeApiCtx(["authenticated", "editor", "embedding"], fakeStudioCache(), {
      map: map.client,
    });
    const engine = new SegmentDraftEngine({ bus, client: map.client, context, strings: enStrings });
    surfacedFaults();
    refusing(map);
    engine.subscribe(() => {});

    begin(context.ui);
    await vi.advanceTimersByTimeAsync(0);

    // The cancel closed the session and the alert outlives it: it is what the reader is left with.
    expect(context.ui.getState().segmentEditSession).toBeNull();
    expect(context.ui.getState().mapAlert).toMatchObject({
      level: "error",
      message: enStrings.editing.segmentEditBeginFailed,
    });
  });
});

describe("drafts", () => {
  test("a live frame moves the draft, and the settled draft closing the drag records one step", () => {
    const { engine, map, store } = harness();
    begin(store);
    engine.subscribe(() => {});

    map.emit(draftOf("live", { route: null }));
    expect(store.getState().segmentEditSession?.past).toEqual([]);
    expect(store.getState().segmentEditSession?.draft).not.toBeNull();

    map.emit(draftOf("settled", { route: null }));
    expect(store.getState().segmentEditSession?.past).toHaveLength(1);
  });

  test("a programmatic draft previews and records nothing", () => {
    const sendDraft = vi.fn();
    const { engine, map, store } = harness({ collab: { sendDraft } });
    begin(store);
    engine.subscribe(() => {});

    map.emit(draftOf("settled", { programmatic: true }));

    expect(store.getState().segmentEditSession?.past).toEqual([]);
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000);
    expect(sendDraft).toHaveBeenCalledOnce();
  });

  test("a person's draft while the co-pilot drives is dropped whole", () => {
    const sendDraft = vi.fn();
    const { engine, map, store } = harness({ collab: { sendDraft } });
    begin(store);
    engine.subscribe(() => {});
    store.getState().setAgentDriving(true);
    const live = store.getState().segmentEditSession?.liveSegment;

    map.emit(draftOf("settled"));
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS);

    expect(store.getState().segmentEditSession?.past).toEqual([]);
    expect(store.getState().segmentEditSession?.liveSegment).toBe(live);
    expect(sendDraft).not.toHaveBeenCalled();
  });

  test("the snapshot counts the draft's vias, and tells its listeners only when the count moves", () => {
    const { engine, map, store } = harness();
    begin(store);
    const listener = vi.fn();
    engine.subscribe(listener);
    listener.mockClear();
    const armed = engine.getSnapshot();

    map.emit(draftOf("live", { route: null, vias: 3 }));
    map.emit(draftOf("live", { route: null, vias: 3 }));

    expect(engine.getSnapshot().viaCount).toBe(3);
    expect(engine.getSnapshot()).not.toBe(armed);
    expect(listener).toHaveBeenCalledOnce();
  });

  test("the last route of a drag always lands, on the trailing edge of its window", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const writes = vi.spyOn(store.getState(), "setSegmentEditLiveSegment");

    for (let step = 0; step < 5; step += 1) {
      map.emit(draftOf("live", { route: routeAt(1000 + step * 100) }));
      vi.advanceTimersByTime(10);
    }

    // The leading write lands at once; the four inside its window wait for it to close.
    expect(writes).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1400);
  });

  test("throttleMs sets the window a burst of routes is paced to", () => {
    const { engine, map, store } = harness({ throttleMs: 200 });
    persist(store);
    begin(store);
    engine.subscribe(() => {});

    map.emit(draftOf("live", { route: routeAt(1000) }));
    map.emit(draftOf("live", { route: routeAt(1100) }));
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS);
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000);

    vi.advanceTimersByTime(200);
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1100);
  });

  test("a throttleMs of 0 writes every route of a burst as it arrives", () => {
    const { engine, map, store } = harness({ throttleMs: 0 });
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const writes = vi.spyOn(store.getState(), "setSegmentEditLiveSegment");

    for (const distance of [1000, 1100, 1200]) {
      map.emit(draftOf("live", { route: routeAt(distance) }));
    }

    expect(writes.mock.calls.map(([segment]) => segment?.distance)).toEqual([1000, 1100, 1200]);
    vi.runOnlyPendingTimers();
    expect(writes).toHaveBeenCalledTimes(3);
  });

  test("a settled draft with no route falls back to the persisted segment", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    map.emit(draftOf("settled", { route: routeAt(1000) }));

    map.emit(draftOf("settled", { route: null }));

    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
  });

  test("a settled draft with no route re-seeds a from-scratch segment's stub", () => {
    const { engine, map, store } = harness();
    begin(store, { draftName: "Golden Ridge" });
    engine.subscribe(() => {});
    store.getState().setSegmentEditLiveSegment(null);

    map.emit(draftOf("settled", { route: null }));

    expect(store.getState().segmentEditSession?.liveSegment).toMatchObject({
      distance: null,
      id: SEGMENT_ID,
      name: "Golden Ridge",
    });
  });

  test("a programmatic draft with no route leaves the restored live segment where it is", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const restored = synthesizeDraftSegment({
      draftColor: null,
      draftName: "restored",
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: SEGMENT_ID,
    });
    store.getState().setSegmentEditLiveSegment(restored);

    map.emit(draftOf("settled", { programmatic: true, route: null }));

    expect(store.getState().segmentEditSession?.liveSegment).toBe(restored);
  });

  test("a draft from a map the engine has left is ignored, and its pending route never lands", () => {
    const { config, engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    map.emit(draftOf("live", { route: routeAt(1000) }));
    map.emit(draftOf("live", { route: routeAt(1100) }));
    const [stale] = map.everHeld;
    const next = mapDouble();

    engine.configure({ ...config, client: next.client });
    // The replacement reports as many handles as the stale draft carries, so the subscription it
    // arrives on is the only thing telling the stale draft apart.
    next.emit(draftOf("live", { route: null, vias: 2 }));
    stale?.(draftOf("settled", { route: routeAt(9999), vias: 2 }));
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);

    expect(store.getState().segmentEditSession?.past).toEqual([]);
    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
  });

  test("a route whose edit closes while its draft is recorded is never projected", () => {
    const sendDraft = vi.fn();
    const { engine, map, store } = harness({ collab: { sendDraft } });
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    // A host that commits the edit the moment a step is recorded: the route the same draft
    // carries then answers an edit that is closed.
    store.subscribe((state, previous) => {
      const recorded = state.segmentEditSession?.past.length ?? 0;
      if (recorded > (previous.segmentEditSession?.past.length ?? 0)) {
        state.commitSegmentEdit();
      }
    });

    map.emit(draftOf("settled", { route: routeAt(1000) }));
    // The route never reaches the throttle either, so no window outlives the edit.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);

    expect(store.getState().segmentEditSession).toBeNull();
    expect(sendDraft).not.toHaveBeenCalled();
  });

  test("a settled draft whose record write opens another edit leaves that edit's live slot alone", () => {
    const { engine, map, store } = harness();
    // The edit the draft belongs to is drawn from scratch; the one the host opens next is saved.
    persist(store, "seg-2");
    begin(store);
    engine.subscribe(() => {});
    // A host that commits the edit the moment a step is recorded and opens the next one: the
    // no-route fallback the same draft asks for answers an edit that is closed.
    store.subscribe((state, previous) => {
      const recorded = state.segmentEditSession?.past.length ?? 0;
      if (
        state.segmentEditSession?.segmentId === SEGMENT_ID &&
        recorded > (previous.segmentEditSession?.past.length ?? 0)
      ) {
        state.commitSegmentEdit();
        begin(store, { segmentId: "seg-2" });
      }
    });

    map.emit(draftOf("settled", { route: null }));

    expect(store.getState().segmentEditSession?.segmentId).toBe("seg-2");
    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
  });

  test("a settled draft with no route drops the route its drag left pending", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    map.emit(draftOf("live", { route: routeAt(1000) }));
    map.emit(draftOf("live", { route: routeAt(1100) }));

    map.emit(draftOf("settled", { route: null }));

    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);
    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();

    // Dropping the pending route also closes its window, so the next route lands at once.
    map.emit(draftOf("live", { route: routeAt(1200) }));
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1200);
  });
});

describe("a route the map carries again", () => {
  /** liveSegmentWrites counts the live segments written to the store, by identity. */
  const liveSegmentWrites = (store: UiStoreApi): (() => number) => {
    const written = new Set<object>();
    store.subscribe((state) => {
      const live = state.segmentEditSession?.liveSegment;
      if (live) {
        written.add(live);
      }
    });

    return () => written.size;
  };

  test("the frames of a drag and the settled draft closing it, all carrying one route, write it once", () => {
    const { engine, map, store } = harness();
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const writes = liveSegmentWrites(store);
    // The map's editor hands its cached route to every draft until a new one resolves.
    const route = routeAt(1000);

    map.emit(draftOf("live", { route }));
    map.emit(draftOf("live", { route }));
    map.emit(draftOf("settled", { route }));
    vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);

    // One projection, on the first frame. A second one would rebuild the profile from the very
    // route it already shows.
    expect(writes()).toBe(1);
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000);
  });

  test("with no throttle window, every frame carrying the same route still writes it once", () => {
    const { engine, map, store } = harness({ throttleMs: 0 });
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const writes = liveSegmentWrites(store);
    const route = routeAt(1000);

    map.emit(draftOf("live", { route }));
    map.emit(draftOf("live", { route }));
    map.emit(draftOf("settled", { route }));

    expect(writes()).toBe(1);
  });

  test("a new route is written, and so is the first one when the map carries it again after it", () => {
    const { engine, map, store } = harness({ throttleMs: 0 });
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const first = routeAt(1000);
    const second = routeAt(1400);

    map.emit(draftOf("live", { route: first }));
    map.emit(draftOf("live", { route: second }));
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1400);

    map.emit(draftOf("settled", { route: first }));
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000);
  });

  test("the same route is written again once the live segment it produced has been replaced", () => {
    const { engine, map, store } = harness({ throttleMs: 0 });
    persist(store);
    begin(store);
    engine.subscribe(() => {});
    const route = routeAt(1000);
    map.emit(draftOf("settled", { route }));

    // A settled draft with no route falls back to the saved segment, which clears the slot.
    map.emit(draftOf("settled", { route: null }));
    expect(store.getState().segmentEditSession?.liveSegment).toBeNull();

    map.emit(draftOf("settled", { route }));
    expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000);
  });
});

describe("a listener that throws", () => {
  test("stops neither the store write that changed the snapshot nor the listeners after it", () => {
    const { engine, map, store } = harness();
    const fault = new Error("a subscriber blew up");
    engine.subscribe(() => {
      throw fault;
    });
    const told = vi.fn();
    engine.subscribe(told);
    const surfaced = surfacedFaults();

    // Opening the session arms the editor, which changes the snapshot inside the store's write.
    expect(() => begin(store)).not.toThrow();

    expect(told).toHaveBeenCalledOnce();
    expect(engine.getSnapshot().armed).toBe(true);
    expect(map.held()).toBe(1);
    // The fault is the subscriber's own: it reaches the program as an uncaught error.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("leaves the draft that changed the count recorded", () => {
    const { engine, map, store } = harness();
    begin(store);
    // Held from the start: the first subscriber is told of the arming it caused.
    surfacedFaults();
    expect(() =>
      engine.subscribe(() => {
        throw new Error("a subscriber blew up");
      }),
    ).not.toThrow();

    expect(() => map.emit(draftOf("settled", { vias: 3 }))).not.toThrow();

    expect(engine.getSnapshot().viaCount).toBe(3);
    expect(store.getState().segmentEditSession?.past).toHaveLength(1);
  });
});

describe("the prompts the editor raises", () => {
  test("a click past the via ceiling warns in the language the engine was last handed", () => {
    const { config, dispatch, engine, map, store } = harness();
    begin(store);
    engine.subscribe(() => {});
    engine.configure({ ...config, strings: frStudioStrings });

    vi.mocked(map.client.beginSegmentEdit).mock.calls[0]?.[0].onViaCapRefused?.();

    expect(dispatch).toHaveBeenCalledWith(config.context, "studio.alert.show", {
      level: "warning",
      message: frStudioStrings.editing.segmentViaCapRefused(DIRECTIONS_VIA_MAX),
    });
  });

  test("a route's hazard is put to the context's gate once, and remembered by the session", async () => {
    const data = dataClientStub({ directions: vi.fn(async () => directionsAnswer(true)) });
    const confirm = vi.fn(async (_request: ConfirmationRequest) => true);
    const { engine, map, store } = harness({ confirm, data });
    begin(store);
    engine.subscribe(() => {});
    const routeFn = vi.mocked(map.client.beginSegmentEdit).mock.calls[0]?.[0].routeFn;

    await Promise.all([
      routeFn?.("hiking-and-trail", viasOf(2)),
      routeFn?.("hiking-and-trail", viasOf(3)),
    ]);
    await routeFn?.("hiking-and-trail", viasOf(4));

    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      description: `${enStrings.editing.routeHazards.tollway.sentence} ${enStrings.editing.routeHazardClosing}`,
      name: "studio.segment.route.hazard",
      values: { hazards: "tollway" },
    });
    expect(store.getState().segmentEditSession?.acknowledgedRouteHazards).not.toEqual([]);
  });

  test("a route through a private way is put to the gate as a private way", async () => {
    const answer = {
      routes: directionsAnswer(false).routes.map((route) => ({
        ...route,
        analysis: {
          ...route.analysis,
          advisories: {
            restrictedAccess: true,
            // The stretch carries a destination value too; the most severe one names it.
            roadAccessInfo: [{ fromIndex: 0, toIndex: 1, values: ["DESTINATION", "PRIVATE"] }],
            tollway: false,
            tollwayInfo: [],
          },
        },
      })),
    };
    const data = dataClientStub({ directions: vi.fn(async () => answer) });
    const confirm = vi.fn(async (_request: ConfirmationRequest) => true);
    const { engine, map, store } = harness({ confirm, data });
    begin(store);
    engine.subscribe(() => {});
    const routeFn = vi.mocked(map.client.beginSegmentEdit).mock.calls[0]?.[0].routeFn;

    await routeFn?.("hiking-and-trail", viasOf(2));

    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      description: `${enStrings.editing.routeHazards.private.sentence} ${enStrings.editing.routeHazardClosing}`,
      input: { hazards: ["private"] },
      values: { hazards: "private" },
    });
  });

  test("with no confirm gate a hazardous route is adopted", async () => {
    const data = dataClientStub({ directions: vi.fn(async () => directionsAnswer(true)) });
    const { engine, map, store } = harness({ data });
    begin(store);
    engine.subscribe(() => {});

    const route = await vi
      .mocked(map.client.beginSegmentEdit)
      .mock.calls[0]?.[0].routeFn?.("hiking-and-trail", viasOf(2));

    expect(route).toMatchObject({ distance: 1200 });
  });
});

describe("a bus that rejects what it is asked", () => {
  /** What the bus rejects every dispatch with. */
  const down = new Error("the bus is down");

  /**
   * A bus that rejects every verb. Its dispatch is a plain function: a spy reads the promise it
   * returns to record how it settled, which handles the very rejection these cases are about.
   */
  const rejecting: SegmentDraftConfig["bus"] = {
    dispatch: () => Promise.reject(down),
    dispatchUnsafe: () => Promise.reject(down),
  };

  /** rejectingEngine is an engine over a fresh store and map double, on the rejecting bus. */
  const rejectingEngine = (): Pick<Harness, "engine" | "map" | "store"> => {
    const store = createUiStore();
    const map = mapDouble();
    const engine = new SegmentDraftEngine({
      bus: rejecting,
      client: map.client,
      context: { capabilities: new Set(), ui: store },
      strings: enStrings,
    });

    return { engine, map, store };
  };

  /**
   * unhandledAfter runs a case's steps and answers every rejection the runtime found unhandled
   * once the work they queued has run. The runtime reports one after the turn that left it
   * unhandled, so the wait is a real turn of the loop.
   */
  const unhandledAfter = async (steps: () => void): Promise<unknown[]> => {
    vi.useRealTimers();
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);

    try {
      steps();
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    } finally {
      process.off("unhandledRejection", record);
    }

    return unhandled;
  };

  test("a refused begin leaves no rejection unhandled, and its session is closed", async () => {
    const { engine, map, store } = rejectingEngine();
    surfacedFaults();
    vi.mocked(map.client.beginSegmentEdit).mockImplementation(() => {
      throw new MountayaElementsError("DirectionsSegmentEngine: activitySlug is undefined.");
    });

    const unhandled = await unhandledAfter(() => {
      engine.subscribe(() => {});
      begin(store);
    });

    // The cancel's rejection closes the session directly, and the alert's has nothing to follow.
    expect(unhandled).toEqual([]);
    expect(store.getState().segmentEditSession).toBeNull();
  });

  test("a click past the via ceiling leaves no rejection unhandled", async () => {
    const { engine, map, store } = rejectingEngine();
    engine.subscribe(() => {});
    begin(store);

    const unhandled = await unhandledAfter(() => {
      vi.mocked(map.client.beginSegmentEdit).mock.calls[0]?.[0].onViaCapRefused?.();
    });

    expect(unhandled).toEqual([]);
    expect(engine.getSnapshot().armed).toBe(true);
  });

  test("a click past the via ceiling throws nothing over a bus whose dispatch answers no promise", () => {
    const store = createUiStore();
    const map = mapDouble();
    // A double written over a bare spy answers undefined where a bus answers a promise.
    const answersNothing = vi.fn();
    const engine = new SegmentDraftEngine({
      bus: { dispatch: answersNothing, dispatchUnsafe: answersNothing },
      client: map.client,
      context: { capabilities: new Set(), ui: store },
      strings: enStrings,
    });
    engine.subscribe(() => {});
    begin(store);

    expect(() => {
      vi.mocked(map.client.beginSegmentEdit).mock.calls[0]?.[0].onViaCapRefused?.();
    }).not.toThrow();
    expect(answersNothing).toHaveBeenCalledWith(
      expect.anything(),
      "studio.alert.show",
      expect.objectContaining({ level: "warning" }),
    );
  });
});

describe("a begin the map client refuses, over a bus whose dispatch answers no promise", () => {
  test("throws nothing out of the store write that woke the engine, and closes the session it refused", async () => {
    const store = createUiStore();
    const map = mapDouble();
    surfacedFaults();
    vi.mocked(map.client.beginSegmentEdit).mockImplementation(() => {
      throw new MountayaElementsError("DirectionsSegmentEngine: activitySlug is undefined.");
    });
    // A double written over a bare spy answers undefined where a bus answers a promise.
    const answersNothing = vi.fn();
    const engine = new SegmentDraftEngine({
      bus: { dispatch: answersNothing, dispatchUnsafe: answersNothing },
      client: map.client,
      context: { capabilities: new Set(), ui: store },
      strings: enStrings,
    });
    engine.subscribe(() => {});

    expect(() => {
      begin(store);
    }).not.toThrow();
    expect(answersNothing).toHaveBeenCalledWith(
      expect.anything(),
      "studio.itinerary.segment.editCancel",
      {},
    );

    // A cancel that states no result has ended nothing, so the session is closed as it is for
    // one that rejects: none stays open over a map that is editing nothing.
    await vi.waitFor(() => {
      expect(store.getState().segmentEditSession).toBeNull();
    });
  });
});

describe("a session adopted by the segment its save created", () => {
  /** The segment a create answered, in the chain shape of the itinerary `persist` opens. */
  const savedSegment = (id: string): ItinerarySegment => ({
    ...synthesizeDraftSegment({
      draftColor: "#1c7ed6",
      draftName: "Day 2",
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: id,
    }),
  });

  test("is armed again under the saved id, on the seed the session opened with", () => {
    const { engine, map, store } = harness({ throttleMs: 0 });
    persist(store, "seg-other");
    begin(store, { draftName: "Day 2", segmentId: "seg-minted" });
    engine.subscribe(() => {});
    map.emit(draftOf("settled"));

    store.getState().adoptCreatedSegment(savedSegment("seg-saved"));

    // The map hides the tile copy of the segment it is armed on, which is the saved one from here.
    expect(map.client.beginSegmentEdit).toHaveBeenCalledTimes(2);
    expect(vi.mocked(map.client.beginSegmentEdit).mock.calls[1]?.[0]).toMatchObject({
      featureId: "seg-saved",
    });
    expect(map.held()).toBe(1);
    expect(engine.getSnapshot()).toMatchObject({ armed: true, segmentId: "seg-saved" });
  });

  test("projects its routes onto the saved segment the chain holds, under its name", () => {
    const { engine, map, store } = harness({ throttleMs: 0 });
    persist(store, "seg-other");
    begin(store, { draftName: "Day 2", segmentId: "seg-minted" });
    engine.subscribe(() => {});

    store.getState().adoptCreatedSegment(savedSegment("seg-saved"));
    // The draft the handler puts back on the map, which is a programmatic change.
    map.emit(draftOf("settled", { programmatic: true, route: routeAt(4200) }));

    expect(store.getState().segmentEditSession?.liveSegment).toMatchObject({
      distance: 4200,
      id: "seg-saved",
      name: "Day 2",
    });
  });
});

describe("options", () => {
  test.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
    "refuses a throttleMs of %s, naming the option and its range",
    (throttleMs) => {
      const construct = (): SegmentDraftEngine =>
        new SegmentDraftEngine({ ...harness().config, throttleMs });

      expect(construct).toThrow(MountayaElementsError);
      expect(construct).toThrow(/throttleMs.*from 0 to 2147483647/);
    },
  );

  test.each([0, 0.5, 2 ** 31 - 1, undefined])("accepts a throttleMs of %s", (throttleMs) => {
    const options: SegmentDraftEngineOptions = { ...harness().config, throttleMs };

    expect(() => new SegmentDraftEngine(options)).not.toThrow();
  });
});
