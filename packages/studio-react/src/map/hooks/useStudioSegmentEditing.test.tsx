// @vitest-environment happy-dom

import { cleanup, render, renderHook } from "@testing-library/react";
import type { Position } from "geojson";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";
import type { ItineraryWithDetails } from "@mountaya/elements";
import { LIVE_SEGMENT_THROTTLE_MS } from "@mountaya/elements/collab";
import type { SegmentEditMode } from "@mountaya/elements/data";
import type {
  MapClient,
  MapPointerMove,
  SegmentDraft,
  SegmentEditOptions,
  SegmentRoute,
} from "@mountaya/elements/editor";
import { DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  type ConfirmationRequest,
  createUiStore,
  synthesizeDraftSegment,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import { recordCommits } from "../../../test/commitFrames.js";
import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import type { PeerDraftSink } from "./useStudioMapEditSeams.js";
import { useStudioSegmentEditing } from "./useStudioSegmentEditing.js";

/**
 * What a segment edit does with the drafts its map reports, seen through the hook a studio mounts.
 *
 * An engine reports a drag as a run of `live` frames closed by one `settled` draft. The draft
 * moves the store's draft on every frame and records an undo step only on the settled draft, so a
 * drag is one step. Recording every frame would make it one step per frame, and each push would
 * also bump `editDirtyTick`, which re-runs the elevation profile's whole pipeline: a sixty-frame
 * drag would pay for sixty profile rebuilds on top of the throttled live-segment writes that exist
 * to pace them.
 *
 * The rest is what a draft does beyond the history: it arms the map's segment editor for the open
 * session, drops a person's change while the co-pilot drives, paces the routed profile onto the
 * live segment and hands the same segment to a collaborator, falls back when no route resolves,
 * raises the via ceiling's warning and asks once about a route's hazards.
 *
 * The map is a double that hands the test the draft listener the hook subscribes, so every frame
 * reaches the hook exactly as the engine's sink would deliver it.
 */

/** The frames a simulated drag is made of: one per animation frame at 60 Hz, for about a second. */
const DRAG_FRAMES = 60;

/** The time between two frames of the simulated drag, in milliseconds. */
const FRAME_MS = 16;

/**
 * The `editDirtyTick` bumps a sixty-frame drag may cost: the throttle's leading live-segment
 * write, one more per `LIVE_SEGMENT_THROTTLE_MS` window the drag spans, the trailing write that
 * lands the settled draft's route in the next window, and the one push the settled draft makes.
 * Every bump re-runs the elevation profile, so a frame that bumped the tick directly would put
 * the profile back on the pointer's rate.
 */
const DIRTY_TICK_BUDGET = Math.ceil((DRAG_FRAMES * FRAME_MS) / LIVE_SEGMENT_THROTTLE_MS) + 3;

/** The segment every case edits. */
const SEGMENT_ID = "seg-1";

/** The itinerary a persisted segment belongs to. */
const ITINERARY_ID = "itin-1";

/** The words the studio says when nothing overrides them. */
const editing = studioStrings.en.editing;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** routeAt is the profile a frame carries, told apart by its distance. */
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

/**
 * frameOf is one draft of the drag at the given step. A freehand engine re-emits the profile it
 * last resolved on every frame, so each carries a route, and the step moves the tail vertex.
 */
const frameOf = (
  step: number,
  phase: SegmentDraft["phase"],
  programmatic = false,
): SegmentDraft => ({
  phase,
  programmatic,
  route: routeAt(1000 + step),
  vias: [
    [6, 45],
    [6.1 + step / 1000, 45.1],
  ],
});

/** viasOf is a draft's handles, as many as asked for, along one line. */
const viasOf = (count: number): Position[] =>
  Array.from({ length: count }, (_, index) => [6 + index / 100, 45]);

/**
 * directionsAnswer is what the Data API's directions answers for one routed line: no elevation
 * and no analysis beyond the advisories, and a tollway on it when asked for. A tollway with no
 * stretch to place it with is one occurrence per edit, which is what the session memo keys.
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

/** ArrangeOptions is what one case changes about the edit it opens. */
interface ArrangeOptions {
  /** The collaboration session a live segment is forwarded to; none by default. */
  readonly collab?: PeerDraftSink | null;
  /** What the keyboard's commit answers; ok with no data by default. */
  readonly commitAnswer?: ToolResult;
  /** The language the words are read in; English by default. */
  readonly language?: "en" | "fr";
  /** The context's confirm gate; none by default. */
  readonly confirm?: (request: ConfirmationRequest) => Promise<boolean>;
  /** The client a directions edit routes through; none by default. */
  readonly data?: Mountaya;
  /** The name a from-scratch edit's draft row carries. */
  readonly draftName?: string;
  /** How the edit is authored; freehand by default. */
  readonly mode?: SegmentEditMode;
  /** Whether the open itinerary already holds the segment; a from-scratch edit by default. */
  readonly persisted?: boolean;
  /** Whether the hook mounts under a root-level StrictMode. */
  readonly strict?: boolean;
}

/** Harness is one mounted edit and the handles a case drives it through. */
interface Harness {
  /** Every option the map's segment editor was armed with, in order. */
  readonly armings: () => SegmentEditOptions[];
  readonly client: MapClient;
  readonly context: ToolBusContext;
  readonly dispatch: ReturnType<typeof vi.fn>;
  /** Delivers a draft to the listener the hook subscribed last. */
  readonly emit: (draft: SegmentDraft) => void;
  /** Moves the pointer over the map and lets the tooltip paint the frame. */
  readonly movePointer: () => void;
  readonly rerender: () => void;
  readonly root: HTMLElement;
  readonly store: UiStoreApi;
  readonly unmount: () => void;
}

/**
 * arrange opens a segment edit on a fresh store, renders the hook over a map double, and returns
 * the store with the handles a case drives the edit through.
 */
const arrange = (options: ArrangeOptions = {}): Harness => {
  const store = createUiStore();
  if (options.persisted) {
    store.getState().setActiveItinerary({
      activity_id: "act-foot",
      id: ITINERARY_ID,
      segments: [
        synthesizeDraftSegment({
          draftColor: "#1c7ed6",
          draftName: "Day 1",
          itineraryId: ITINERARY_ID,
          mode: options.mode ?? "linestring",
          segmentId: SEGMENT_ID,
        }),
      ],
      waypoints: [],
    } as unknown as ItineraryWithDetails);
  }
  store.getState().beginSegmentEdit({
    activitySlug: "hiking-and-trail",
    draftColor: "#1c7ed6",
    draftName: options.draftName,
    mode: options.mode ?? "linestring",
    segmentId: SEGMENT_ID,
  });

  let listener: (draft: SegmentDraft) => void = () => {};
  let pointer: (move: MapPointerMove) => void = () => {};
  const client: MapClient = createMapClientSpy(vi.fn, {
    onPointerMove: (subscriber) => {
      pointer = subscriber;

      return () => {};
    },
    onSegmentDraftChange: (subscriber) => {
      listener = subscriber;

      return () => {
        if (listener === subscriber) {
          listener = () => {};
        }
      };
    },
  });

  // The tooltip mounts inside the studio's root, so the root has to exist.
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  document.body.append(root);

  // Every dispatch answers ok so a stray one cannot throw somewhere unrelated; the spy is what a
  // case reads the via ceiling's alert off.
  const dispatch = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, summary: "" }));
  const bus: ToolBusDispatch<ToolBusContext> = {
    dispatch,
    dispatchUnsafe: async () => options.commitAnswer ?? { ok: true, summary: "" },
  };
  const context = {
    api: options.data === undefined ? undefined : { client: options.data },
    capabilities: new Set<string>(),
    confirm: options.confirm,
    map: client,
    ui: store,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider
      data={{ bus, context, store }}
      i18n={{ language: options.language ?? "en", studioTranslations }}
    >
      {children}
    </StudioProvider>
  );
  const collab = options.collab ?? null;
  const { rerender, unmount } = renderHook(() => useStudioSegmentEditing(client, collab), {
    reactStrictMode: options.strict ?? false,
    wrapper,
  });

  return {
    armings: () => vi.mocked(client.beginSegmentEdit).mock.calls.map(([armed]) => armed),
    client,
    context,
    dispatch,
    emit: (draft) => listener(draft),
    movePointer: () => {
      pointer({ lngLat: [6, 45], point: [100, 100] });
      vi.runOnlyPendingTimers();
    },
    rerender: () => rerender(),
    root,
    store,
    unmount,
  };
};

/** drag delivers the live frames of one drag at the pointer's rate, then the settled draft. */
const drag = (emit: (draft: SegmentDraft) => void): void => {
  for (let step = 1; step <= DRAG_FRAMES; step += 1) {
    emit(frameOf(step, "live"));
    vi.advanceTimersByTime(FRAME_MS);
  }

  emit(frameOf(DRAG_FRAMES, "settled"));
};

test("a sixty-frame drag records one history entry", () => {
  const { emit, store } = arrange();

  drag(emit);

  // One step, holding the shape the drag started from: the edit opened empty.
  const session = store.getState().segmentEditSession;
  expect(session?.past).toHaveLength(1);
  expect(session?.past[0]?.draft).toBeNull();
  expect(session?.draft).not.toBeNull();
});

test("hot-path budget dirty-tick: a sixty-frame drag bumps editDirtyTick no more than its budget", () => {
  const { emit, store } = arrange();
  const before = store.getState().editDirtyTick;

  drag(emit);
  // The throttle's trailing flush lands the last frame's profile once its window closes.
  vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS);

  const bumps = store.getState().editDirtyTick - before;
  expect(bumps, `${bumps} bumps for ${DRAG_FRAMES} frames`).toBeLessThanOrEqual(DIRTY_TICK_BUDGET);
  // And the profile still followed the drag to its end, so the budget was not met by dropping
  // the live segment altogether.
  expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000 + DRAG_FRAMES);
});

test("a live frame moves the draft and records nothing", () => {
  const { emit, store } = arrange();
  const tick = store.getState().editDirtyTick;

  emit({ ...frameOf(1, "live"), route: null });

  const session = store.getState().segmentEditSession;
  expect(session?.draft).not.toBeNull();
  expect(session?.past).toEqual([]);
  expect(store.getState().editDirtyTick).toBe(tick);
});

test("a drag whose frames carry no route bumps the dirty tick only as it settles", () => {
  // A freehand line dragged before its first profile resolves: every frame re-emits the engine's
  // cached route, which is still null. The panel holds what it shows until the drag settles, and
  // the settled draft falls back once, instead of the fallback bumping the tick on every frame.
  const { emit, store } = arrange();
  const before = store.getState().editDirtyTick;

  for (let step = 1; step <= DRAG_FRAMES; step += 1) {
    emit({ ...frameOf(step, "live"), route: null });
    vi.advanceTimersByTime(FRAME_MS);
  }
  emit({ ...frameOf(DRAG_FRAMES, "settled"), route: null });

  // The push that records the gesture, and the one fallback to the draft's synthetic segment.
  expect(store.getState().editDirtyTick - before).toBe(2);
  expect(store.getState().segmentEditSession?.liveSegment?.id).toBe("seg-1");
});

test("a programmatic draft records nothing in either phase", () => {
  const { emit, store } = arrange();

  // The echo of an undo or a redo restore: the store already holds the shape it restored.
  emit({ ...frameOf(1, "settled", true), route: null });
  emit({ ...frameOf(2, "live", true), route: null });

  const session = store.getState().segmentEditSession;
  expect(session?.draft).toBeNull();
  expect(session?.past).toEqual([]);
});

test("a settled directions draft records the vias as the wire's geometry collection", () => {
  const { emit, store } = arrange({ mode: "directions" });

  emit({ phase: "settled", programmatic: false, vias: viasOf(2) });

  expect(store.getState().segmentEditSession?.draft?.type).toBe("GeometryCollection");
  expect(store.getState().segmentEditSession?.past).toHaveLength(1);
});

test("a person's draft while the co-pilot drives records nothing, moves no profile and reaches no collaborator", () => {
  const sendDraft = vi.fn();
  const { emit, store } = arrange({ collab: { sendDraft } });
  store.getState().setAgentDriving(true);
  const live = store.getState().segmentEditSession?.liveSegment;

  emit(frameOf(1, "settled"));
  vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS);

  const session = store.getState().segmentEditSession;
  expect(session?.draft).toBeNull();
  expect(session?.past).toEqual([]);
  expect(session?.liveSegment).toBe(live);
  expect(sendDraft).not.toHaveBeenCalled();
});

test("the co-pilot's own draft while it drives still moves the profile and reaches a collaborator", () => {
  const sendDraft = vi.fn();
  const { emit, store } = arrange({ collab: { sendDraft } });
  store.getState().setAgentDriving(true);

  emit(frameOf(1, "settled", true));

  // Previewed and forwarded, never recorded: the history belongs to the edit the agent drives.
  expect(store.getState().segmentEditSession?.past).toEqual([]);
  expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1001);
  expect(sendDraft).toHaveBeenCalledWith(
    { id: SEGMENT_ID, kind: "segment" },
    expect.objectContaining({ distance: 1001, id: SEGMENT_ID }),
  );
});

test("a routed draft projects its profile onto the live segment, over the persisted segment's identity", () => {
  const { emit, store } = arrange({ mode: "directions", persisted: true });

  emit({ ...frameOf(1, "settled"), route: { ...routeAt(4200), duration: 1800 } });

  const live = store.getState().segmentEditSession?.liveSegment;
  expect(live?.id).toBe(SEGMENT_ID);
  expect(live?.name).toBe("Day 1");
  expect(live?.distance).toBe(4200);
  expect(live?.duration).toBe(1800);
});

test("a routed draft hands the same live segment to the collaboration session", () => {
  const sendDraft = vi.fn();
  const { emit, store } = arrange({ collab: { sendDraft }, mode: "directions" });

  emit(frameOf(1, "settled"));

  expect(sendDraft).toHaveBeenCalledOnce();
  expect(sendDraft).toHaveBeenCalledWith(
    { id: SEGMENT_ID, kind: "segment" },
    store.getState().segmentEditSession?.liveSegment,
  );
});

test("a routed draft with no collaboration session still moves the live segment", () => {
  const { emit, store } = arrange({ mode: "directions" });

  emit(frameOf(1, "settled"));

  expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1001);
});

test("routed drafts inside one window write the live segment once, then land the last one on the trailing edge", () => {
  const { emit, store } = arrange({ mode: "directions", persisted: true });
  const writes = vi.spyOn(store.getState(), "setSegmentEditLiveSegment");

  // Five routes ten milliseconds apart, all inside the window the first one opens.
  for (let step = 0; step < 5; step += 1) {
    emit({ ...frameOf(step, "live"), route: routeAt(1000 + step * 100) });
    vi.advanceTimersByTime(10);
  }

  // The first write lands at once, because it is the one the reader is waiting on; the rest wait.
  expect(writes).toHaveBeenCalledOnce();
  expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1000);

  // The window closes and the LAST route lands, so the profile ends in step with the geometry.
  vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS);
  expect(writes).toHaveBeenCalledTimes(2);
  expect(store.getState().segmentEditSession?.liveSegment?.distance).toBe(1400);
});

test("unmounting drops the pending trailing write and clears the live slot", () => {
  const { emit, store, unmount } = arrange({ mode: "directions", persisted: true });
  emit({ ...frameOf(0, "live"), route: routeAt(1000) });
  vi.advanceTimersByTime(10);
  emit({ ...frameOf(1, "live"), route: routeAt(1100) });
  const writes = vi.spyOn(store.getState(), "setSegmentEditLiveSegment");

  unmount();
  const afterTeardown = writes.mock.calls.length;
  vi.advanceTimersByTime(LIVE_SEGMENT_THROTTLE_MS * 4);

  // The pending route never lands, and the next edit starts from a clean slot.
  expect(writes.mock.calls.length).toBe(afterTeardown);
  expect(store.getState().segmentEditSession?.liveSegment ?? null).toBeNull();
});

test("a settled draft with no route clears the live slot of a persisted segment", () => {
  const { emit, store } = arrange({ mode: "directions", persisted: true });
  store.getState().setSegmentEditLiveSegment(
    synthesizeDraftSegment({
      draftColor: null,
      draftName: "live",
      itineraryId: ITINERARY_ID,
      mode: "directions",
      segmentId: SEGMENT_ID,
    }),
  );

  emit({ phase: "settled", programmatic: false, route: null, vias: [] });

  // The persisted segment is what the panel falls back to once no route resolves.
  expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
});

test("a programmatic draft with no route leaves the restored live segment untouched", () => {
  const { emit, store } = arrange({ mode: "directions", persisted: true });
  const restored = synthesizeDraftSegment({
    draftColor: null,
    draftName: "restored",
    itineraryId: ITINERARY_ID,
    mode: "directions",
    segmentId: SEGMENT_ID,
  });
  store.getState().setSegmentEditLiveSegment(restored);

  // The echo of an undo: the store just restored this segment with the geometry it pairs with.
  emit({ phase: "settled", programmatic: true, route: null, vias: [] });

  expect(store.getState().segmentEditSession?.liveSegment).toBe(restored);
});

test("a settled draft with no route re-seeds a from-scratch segment's stub, so its row stays visible", () => {
  const { emit, store } = arrange({ draftName: "Golden Ridge", mode: "directions" });
  store.getState().setSegmentEditLiveSegment(null);

  emit({ phase: "settled", programmatic: false, route: null, vias: [] });

  const live = store.getState().segmentEditSession?.liveSegment;
  expect(live?.id).toBe(SEGMENT_ID);
  expect(live?.name).toBe("Golden Ridge");
  expect(live?.color).toBe("#1c7ed6");
  expect(live?.geojson).toBeNull();
  expect(live?.distance).toBeNull();
});

test("the open session arms the map's segment editor once, for its segment and mode", () => {
  const { armings, rerender, store } = arrange({ mode: "directions" });

  // A draft pushed within the session and a render of the host change nothing the arming reads.
  store.getState().pushSegmentDraft({ coordinates: [[6, 45]], type: "MultiPoint" });
  rerender();

  expect(armings()).toHaveLength(1);
  expect(armings()[0]).toMatchObject({
    activitySlug: "hiking-and-trail",
    color: "#1c7ed6",
    featureId: SEGMENT_ID,
    mode: "directions",
  });
});

test("a directions edit routes through the context's client, and a freehand edit analyses through it", () => {
  const data = { data: { analyzeGeometry: vi.fn(), directions: vi.fn() } } as unknown as Mountaya;

  const directions = arrange({ data, mode: "directions" }).armings()[0];
  cleanup();
  const freehand = arrange({ data, mode: "linestring" }).armings()[0];

  expect(directions?.routeFn).toBeTypeOf("function");
  expect(directions?.analyzeFn).toBeUndefined();
  expect(freehand?.analyzeFn).toBeTypeOf("function");
  expect(freehand?.routeFn).toBeUndefined();
});

test("a click past the router's via ceiling raises a warning in the reader's language", () => {
  const { armings, context, dispatch } = arrange({ mode: "directions" });

  armings()[0]?.onViaCapRefused?.();

  expect(dispatch).toHaveBeenCalledWith(context, "studio.alert.show", {
    level: "warning",
    message: editing.segmentViaCapRefused(DIRECTIONS_VIA_MAX),
  });
});

test("a route's hazard is asked about once per question, and not again once accepted", async () => {
  const directions = vi.fn(async () => directionsAnswer(true));
  const data = { data: { directions } } as unknown as Mountaya;
  let answer: (approved: boolean) => void = () => {};
  const confirm = vi.fn(
    (_request: ConfirmationRequest) =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  const { armings, store } = arrange({ confirm, data, mode: "directions" });
  const routeFn = armings()[0]?.routeFn;

  // Two placements routed while the first dialog is open ask one question between them.
  const first = routeFn?.("hiking-and-trail", viasOf(2));
  const second = routeFn?.("hiking-and-trail", viasOf(3));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  answer(true);
  await Promise.all([first, second]);

  expect(confirm.mock.calls[0]?.[0]).toMatchObject({
    description: `${editing.routeHazards.tollway.sentence} ${editing.routeHazardClosing}`,
    name: "studio.segment.route.hazard",
    tone: "cautionary",
    values: { hazards: "tollway" },
  });
  // The answer is the session's, so the same hazard on a later placement is not asked again.
  expect(store.getState().segmentEditSession?.acknowledgedRouteHazards).not.toEqual([]);
  await routeFn?.("hiking-and-trail", viasOf(4));
  expect(confirm).toHaveBeenCalledOnce();
});

test.each([["en"], ["fr"]] as const)(
  "Enter over a save that left the edit open says the edit is still open, in %s",
  async (language) => {
    // The draft changed while the write was out: the commit landed, answered `closed: false` and
    // kept the session. From the keyboard that reads as the key not having registered.
    const { dispatch } = arrange({
      commitAnswer: { data: { closed: false }, ok: true, summary: "Saved." },
      language,
      persisted: true,
    });

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

    await vi.waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(expect.anything(), "studio.alert.show", {
        level: "warning",
        message: studioCopy[language].editing.changedWhileSaving,
      }),
    );
  },
);

test("Enter over a save that closed its edit says nothing", async () => {
  const { dispatch } = arrange({
    commitAnswer: { data: { closed: true }, ok: true, summary: "Saved." },
    persisted: true,
  });

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await vi.advanceTimersByTimeAsync(0);

  expect(dispatch).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.alert.show",
    expect.anything(),
  );
});

test("Enter over a refused save names the save that failed, as the sidenav's Save does", async () => {
  const { dispatch } = arrange({
    commitAnswer: { code: "internal", error: "the API is down", ok: false },
    persisted: true,
  });

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

  await vi.waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      expect.anything(),
      "studio.alert.show",
      expect.objectContaining({ message: expect.stringContaining(editing.segmentSaveFailed) }),
    ),
  );
});

test("with no confirm gate a hazardous route is adopted without asking", async () => {
  const directions = vi.fn(async () => directionsAnswer(true));
  const data = { data: { directions } } as unknown as Mountaya;
  const { armings } = arrange({ data, mode: "directions" });

  const route = await armings()[0]?.routeFn?.("hiking-and-trail", viasOf(2));

  expect(route).toMatchObject({ distance: 1200 });
});

test("the tooltip counts a routed draft's points against the ceiling once it runs deep", () => {
  const { emit, movePointer, root } = arrange({ mode: "directions" });

  emit({ phase: "settled", programmatic: false, vias: viasOf(38) });
  movePointer();

  const tooltip = root.querySelector("[data-edit-tooltip]");
  expect(tooltip?.firstElementChild?.textContent).toBe(
    editing.segmentViaCapCounter(38, DIRECTIONS_VIA_MAX),
  );
  // The counter is a single glanceable line: the Enter and Escape reminder drops with it.
  expect(root.querySelector<HTMLElement>("[data-edit-tooltip-hint]")?.style.display).toBe("none");
});

test("an edit open as the hook mounts shows the finish hint under the tooltip", () => {
  const { root } = arrange();

  expect(root.querySelector<HTMLElement>("[data-edit-tooltip-hint]")?.textContent).toBe(
    editing.segmentFinishHint,
  );
});

test("five renders of the host subscribe to the map's drafts once", () => {
  const { client, rerender } = arrange({ mode: "directions" });

  for (let render = 0; render < 5; render += 1) {
    rerender();
  }

  expect(client.onSegmentDraftChange).toHaveBeenCalledOnce();
  expect(client.beginSegmentEdit).toHaveBeenCalledOnce();
});

test("under StrictMode's double mount one draft listener survives, and a draft records once", () => {
  const { client, emit, store } = arrange({ strict: true });

  // Mount, unmount and mount again: two subscriptions, the first released.
  expect(client.onSegmentDraftChange).toHaveBeenCalledTimes(2);

  emit(frameOf(1, "settled"));

  expect(store.getState().segmentEditSession?.past).toHaveLength(1);
});

test("a server render mounts the hook and asks the map for nothing", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: SEGMENT_ID });
  const client = createMapClientSpy(vi.fn);
  const bus: ToolBusDispatch<ToolBusContext> = {
    dispatch: async () => ({ ok: true, summary: "" }),
    dispatchUnsafe: async () => ({ ok: true, summary: "" }),
  };
  const context = { capabilities: new Set<string>(), map: client, ui: store };
  const Editing = () => {
    useStudioSegmentEditing(client, null);

    return <output>editing</output>;
  };

  expect(
    renderToString(
      <StudioProvider data={{ bus, context, store }}>
        <Editing />
      </StudioProvider>,
    ),
  ).toContain("<output>editing</output>");
  expect(client.beginSegmentEdit).not.toHaveBeenCalled();
  expect(client.onSegmentDraftChange).not.toHaveBeenCalled();
});

test("the commit that carries another map has asked it nothing, and the map is armed ahead of its cursor", () => {
  // The engine is configured after the render, so the render that carries a replaced map still
  // holds the engine armed on the one that left. The shared probe reads that commit
  // (`test/commitFrames.tsx`): nothing is asked of the map that arrived until the commit's
  // effects run, and they arm it before the cursor is locked on it.
  const store = createUiStore();
  store.getState().beginSegmentEdit({
    activitySlug: "hiking-and-trail",
    draftColor: "#1c7ed6",
    mode: "linestring",
    segmentId: SEGMENT_ID,
  });
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  document.body.append(root);
  const bus: ToolBusDispatch<ToolBusContext> = {
    dispatch: async () => ({ ok: true, summary: "" }),
    dispatchUnsafe: async () => ({ ok: true, summary: "" }),
  };

  /** What has been asked of a map so far, in order: its arming and its cursor. */
  const askedOf = (map: MapClient): string[] =>
    [
      ...vi
        .mocked(map.beginSegmentEdit)
        .mock.invocationCallOrder.map((at) => ({ at, call: "arm" })),
      ...vi.mocked(map.lockCursor).mock.invocationCallOrder.map((at) => ({ at, call: "cursor" })),
    ]
      .sort((left, right) => left.at - right.at)
      .map(({ call }) => call);
  const commits = recordCommits(({ map }: { map: MapClient }) => askedOf(map));
  const Surface = ({ map }: { map: MapClient }) => {
    useStudioSegmentEditing(map, null);

    return <commits.Probe map={map} />;
  };
  const surfaceTree = (map: MapClient) => {
    const context = { capabilities: new Set<string>(), map, ui: store };

    return (
      <StudioProvider data={{ bus, context, store }}>
        <Surface map={map} />
      </StudioProvider>
    );
  };
  const first = createMapClientSpy(vi.fn);
  const second = createMapClientSpy(vi.fn);
  const view = render(surfaceTree(first));
  expect(askedOf(first)).toEqual(["arm", "cursor"]);

  commits.frames.length = 0;
  view.rerender(surfaceTree(second));

  expect(commits.frames).toEqual([[]]);
  expect(askedOf(second)).toEqual(["arm", "cursor"]);
});
