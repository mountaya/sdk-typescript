// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MapEventEngine } from "../../compose/engines/events.js";
import type { RecordingCamera, RecordOutput } from "../../editor/index.js";
import {
  PER_FRAME_IDLE_TIMEOUT_MS,
  PREFLIGHT_WARM_MAX_STOPS,
  PREFLIGHT_WARM_STRIDE_FRAMES,
} from "../../editor/rules/tileWarm.js";
import { VIDEO_FOCUS_MARKER_GLYPH_COLOR } from "../rules/videoConstants.js";
import type { RecordingMap } from "../rules/videoRecorder.js";
import { buildVideoFocusMarkerElement, VideoRunEngine } from "./videoRun.js";

/**
 * These tests lock VideoRunEngine's dispose contract: a dispose that lands
 * during an in-flight run must abort the run, restore the camera to the pose
 * captured before the run started, restore the maplibre render clock, and sweep
 * the moving focus dot, and a dispose with no run in flight must be a clean
 * no-op. The per-frame stepping the preview/record loops do needs a real rAF
 * loop (and, for record, a real WebGL frozen-clock capture), so the loops
 * themselves are mocked: previewPoses is replaced with a controllable promise that
 * resolves only when its signal aborts, mirroring the real loop's "an abort
 * stops the loop at the next frame and resolves cleanly" behaviour. That lets
 * the test hold a run open, drive its focus marker, then dispose and assert the
 * observable post-conditions.
 */

// Record the frozen-clock restore so the test can assert dispose restores the
// render clock during an in-flight run. setNow is recorded too for completeness;
// the preview path the dispose tests drive never freezes the clock (only the
// recorder does), so a preview dispose restores a never-frozen clock: a no-op
// on the real maplibre side, which the run engine is documented to tolerate.
const { clockCalls } = vi.hoisted(() => ({ clockCalls: { restored: 0, setNow: [] as number[] } }));

// A controllable handle on the in-flight preview run: the mocked preview loop resolves
// `promise` only when its signal aborts, and exposes the `setMarker` seam the
// run engine handed it so the test can drive the focus dot before disposing.
const { previewRun } = vi.hoisted(() => ({
  previewRun: {
    resolve: (): void => {},
    setMarker: null as ((lngLat: [number, number] | null) => void) | null,
    started: false,
  },
}));

// Track every Marker the run engine builds for the focus dot: whether it is
// currently added to the map, how many times it was removed, and the element it
// was handed (so a test can inspect the halo and dot structure the engine built).
const { markerLog } = vi.hoisted(() => ({
  markerLog: {
    added: 0,
    element: null as HTMLElement | null,
    lastLngLat: null as [number, number] | null,
    removed: 0,
  },
}));

// One shared, ordered log the dispose teardown writes into across the fake map
// (the camera-restore jumpTo), the maplibre clock mock (restoreNow), and the
// focus Marker (remove), so a test can assert the documented dispose order
// directly (camera restore, then clock restore, then marker sweep) rather than
// only the independent post-conditions. A new run is signalled with "begin" so a
// test can isolate the dispose-time entries.
const { teardownLog } = vi.hoisted(() => ({ teardownLog: [] as string[] }));

// A controllable handle on the in-flight record run: the mocked recorder loop
// captures the RecordingMap the run engine built (so a test can drive its
// waitForFrame seam, the engine's private waitForRecorderFrame, directly)
// and resolves a non-cancelled result so the engine's recordPoses completes.
const { recordRun } = vi.hoisted(() => ({
  recordRun: {
    createSurface: null as
      | ((options: {
          captureSize: { height: number; width: number };
          dimensions: { height: number; width: number };
        }) => Promise<null>)
      | null,
    recordingMap: null as RecordingMap | null,
    started: false,
    // The mark's file the real surface builder was handed, one entry per surface built.
    watermarkUrls: [] as (string | undefined)[],
  },
}));

vi.mock("maplibre-gl", () => ({
  LngLat: class {
    constructor(
      readonly lng: number,
      readonly lat: number,
    ) {}
  },
  Marker: class {
    constructor(options?: { element?: HTMLElement }) {
      markerLog.element = options?.element ?? null;
    }
    addTo(): this {
      markerLog.added += 1;

      return this;
    }
    remove(): void {
      markerLog.removed += 1;
      teardownLog.push("markerRemove");
    }
    setLngLat(lngLat: { lat: number; lng: number }): this {
      markerLog.lastLngLat = [lngLat.lng, lngLat.lat];

      return this;
    }
  },
  restoreNow: () => {
    clockCalls.restored += 1;
    teardownLog.push("restoreNow");
  },
  setNow: (timestamp: number) => {
    clockCalls.setNow.push(timestamp);
  },
}));

// The preview loop is the seam the run engine awaits while a run is in flight.
// The fake captures the map.setMarker seam (so the test can drop the focus dot
// through the same path the real loop does each frame) and resolves only when
// the signal aborts, so the run stays open until the test disposes.
vi.mock("../rules/videoPreview", () => ({
  previewPoses: (args: {
    map: { setMarker: (lngLat: [number, number] | null) => void };
    signal: AbortSignal;
  }): Promise<void> => {
    previewRun.started = true;
    previewRun.setMarker = args.map.setMarker;

    return new Promise<void>((resolve) => {
      previewRun.resolve = resolve;
      args.signal.addEventListener("abort", () => resolve(), { once: true });
    });
  },
}));

// The recorder loop is the seam the run engine calls after its pre-flight warm
// pass. The fake captures the RecordingMap the engine adapted (so a test can
// drive the per-frame wait seam, the private waitForRecorderFrame, directly) and
// resolves a clean result without running a real frozen-clock capture.
vi.mock("../rules/videoRecorder", () => ({
  cancelledRecording: (output: RecordOutput) => ({
    blob: null,
    cancelled: true,
    extension: output.format,
  }),
  createCanvasSurface: ({ watermarkUrl }: { watermarkUrl?: string | undefined }): Promise<null> => {
    recordRun.watermarkUrls.push(watermarkUrl);

    return Promise.resolve(null);
  },
  recordPoses: (args: {
    map: RecordingMap;
    seams: { createSurface: NonNullable<typeof recordRun.createSurface> };
  }): Promise<{ cancelled: boolean }> => {
    recordRun.started = true;
    recordRun.recordingMap = args.map;
    recordRun.createSurface = args.seams.createSurface;

    return Promise.resolve({ cancelled: false });
  },
}));

const startPose: RecordingCamera = { bearing: 30, center: [6.5, 45.2], pitch: 50, zoom: 12 };

const makePoses = (count: number): RecordingCamera[] =>
  Array.from({ length: count }, (_unused, index) => ({
    bearing: 90,
    center: [10 + index, 20] as [number, number],
    pitch: 70,
    zoom: 16,
  }));

/**
 * buildFakeMap builds the narrow MapLibre slice VideoRunEngine touches: a mutable
 * camera jumpTo writes (so a restore is observable), the pose readouts
 * getCameraPose composes, a canvas for the recording seam, the project and
 * triggerRepaint calls the recorder drives, and a mutable loaded() the per-frame and
 * warm-stop tile waits gate on. The jumped centers are logged so a test can assert
 * the restore jump landed the pre-run pose; the jumped poses are kept whole so the
 * warm-pass tests can count and inspect every warm stop. `loadedState` and the
 * triggerRepaint count are exposed so a test drives the idle-wait fast path and
 * asserts the repaint kick.
 */
const buildFakeMap = (initial: RecordingCamera) => {
  let pose = { ...initial, center: [...initial.center] as [number, number] };
  const jumpedCenters: [number, number][] = [];
  const jumpedPoses: RecordingCamera[] = [];
  const canvas = document.createElement("canvas");
  canvas.width = 1_280;
  canvas.height = 720;

  const map = {
    getBearing: () => pose.bearing,
    getCanvas: () => canvas,
    getCenter: () => ({ lat: pose.center[1], lng: pose.center[0] }),
    getPitch: () => pose.pitch,
    getZoom: () => pose.zoom,
    jumpedCenters,
    jumpedPoses,
    jumpTo: (next: Partial<RecordingCamera>) => {
      pose = {
        bearing: next.bearing ?? pose.bearing,
        center: (next.center ?? pose.center) as [number, number],
        pitch: next.pitch ?? pose.pitch,
        zoom: next.zoom ?? pose.zoom,
      };
      jumpedCenters.push(pose.center);
      jumpedPoses.push({ ...pose });
      teardownLog.push("jumpTo");
    },
    // Mutable so a test toggles the warm-tile fast path (loaded → resolve now) vs.
    // the idle/timeout wait (not loaded). Defaults true so the warm pass and the
    // per-frame wait resolve synchronously unless a test opts into the slow path.
    loaded: () => map.loadedState,
    loadedState: true,
    project: (lngLat: [number, number]) => ({ x: lngLat[0], y: lngLat[1] }),
    triggerRepaint: () => {
      map.triggerRepaintCount += 1;
    },
    triggerRepaintCount: 0,
  };

  return map;
};

/**
 * buildFakeEvents builds the controllable MapEventEngine slice the recorder's per-frame
 * and warm-stop waits reach: on("idle", cb) records the listener so a test can
 * fire idle (emitIdle) to settle a pending wait, and the returned detach forgets
 * it. The preview-dispose tests never reach it (the preview path takes no idle
 * wait), so it stays inert there.
 */
const buildFakeEvents = () => {
  const idleListeners = new Set<() => void>();

  return {
    emitIdle: (): void => {
      // Copy before firing: a listener detaches itself on fire, mutating the set.
      for (const listener of [...idleListeners]) {
        listener();
      }
    },
    idleCount: (): number => idleListeners.size,
    on: (event: string, handler: () => void): (() => void) => {
      if (event === "idle") {
        idleListeners.add(handler);
      }

      return () => {
        idleListeners.delete(handler);
      };
    },
  };
};

/**
 * buildController wires a VideoRunEngine over the fake map with a controllable
 * fake event engine (the run engine reaches events.on("idle", …) for the recorder
 * per-frame and warm-stop tile waits; the preview-dispose path takes none of those,
 * so the events fake stays inert there) and a getCameraPose seam reading the live
 * fake map, exactly as the client injects it.
 */
const buildController = () => {
  const map = buildFakeMap(startPose);
  const events = buildFakeEvents();
  const getCameraPose = (): RecordingCamera => ({
    bearing: map.getBearing(),
    center: [map.getCenter().lng, map.getCenter().lat],
    pitch: map.getPitch(),
    zoom: map.getZoom(),
  });
  const controller = new VideoRunEngine(
    map as unknown as ConstructorParameters<typeof VideoRunEngine>[0],
    events as unknown as MapEventEngine,
  );

  return { controller, events, getCameraPose, map };
};

const recordOutput: RecordOutput = {
  aspect: "16:9",
  format: "mp4",
  fps: 30,
  resolution: "1080p",
};

beforeEach(() => {
  clockCalls.restored = 0;
  clockCalls.setNow = [];
  previewRun.resolve = () => {};
  previewRun.setMarker = null;
  previewRun.started = false;
  markerLog.added = 0;
  markerLog.element = null;
  markerLog.lastLngLat = null;
  markerLog.removed = 0;
  teardownLog.length = 0;
  recordRun.createSurface = null;
  recordRun.recordingMap = null;
  recordRun.started = false;
  recordRun.watermarkUrls = [];
});

describe("VideoRunEngine dispose during an in-flight run", () => {
  it("aborts the run, restores the pre-run camera, restores the clock, and sweeps the focus dot", async () => {
    const { controller, getCameraPose, map } = buildController();

    // Start a preview run but do not await it: the mocked loop hangs until its
    // signal aborts, so the run stays in flight while the test moves the camera
    // and drops the focus dot through the loop's setMarker seam.
    const run = controller.previewPoses(makePoses(60), { signal: new AbortController().signal });
    expect(previewRun.started).toBe(true);

    // The engine moved the camera off the pre-run pose (a real fly jumps each
    // frame), so the restore on dispose has somewhere to come back from.
    map.jumpTo({ bearing: 90, center: [10, 20], pitch: 70, zoom: 16 });
    // The engine drops the moving dot through the same seam previewPoses drives
    // each frame, so dispose has a lingering marker to sweep.
    previewRun.setMarker?.([10, 20]);
    expect(markerLog.added).toBe(1);

    // Isolate the dispose-time teardown entries from the setup jumps above.
    teardownLog.length = 0;

    controller.dispose();

    // The hanging engine promise resolves once its signal aborts, so the run that
    // was in flight settles cleanly rather than leaking.
    await run;

    // The camera is back on the pose captured before the run started, restored
    // through a jumpTo (the last jump landed the pre-run center).
    expect(map.jumpedCenters[map.jumpedCenters.length - 1]).toEqual(startPose.center);
    expect(getCameraPose()).toEqual(startPose);
    // The render clock was restored exactly once on the dispose teardown.
    expect(clockCalls.restored).toBe(1);
    // The focus dot was removed and not left on the map.
    expect(markerLog.removed).toBe(1);
    // Dispose ran the teardown in the documented order: endVideoRun restores the
    // camera (jumpTo) first, then restoreNow restores the render clock, then the
    // focus dot is swept (markerRemove) last.
    expect(teardownLog).toEqual(["jumpTo", "restoreNow", "markerRemove"]);
  });

  it("clears the run so a second dispose is a no-op", async () => {
    const { controller, map } = buildController();

    const run = controller.previewPoses(makePoses(60), { signal: new AbortController().signal });
    map.jumpTo({ bearing: 90, center: [10, 20], pitch: 70, zoom: 16 });
    previewRun.setMarker?.([10, 20]);

    controller.dispose();
    await run;

    const restoresAfterFirst = clockCalls.restored;
    const jumpsAfterFirst = map.jumpedCenters.length;
    const removalsAfterFirst = markerLog.removed;

    // The first dispose cleared the run field and the marker, so a second dispose
    // finds nothing in flight: no further camera restore, no clock restore, and no
    // additional marker removal.
    controller.dispose();

    expect(clockCalls.restored).toBe(restoresAfterFirst);
    expect(map.jumpedCenters.length).toBe(jumpsAfterFirst);
    expect(markerLog.removed).toBe(removalsAfterFirst);
  });
});

describe("VideoRunEngine dispose with no run in flight", () => {
  it("is a clean no-op: no camera restore, no clock restore, no marker work", () => {
    const { controller, getCameraPose, map } = buildController();

    controller.dispose();

    // Nothing was in flight, so dispose touched neither the camera (no jumpTo),
    // the render clock (no restoreNow), nor any focus marker.
    expect(map.jumpedCenters).toHaveLength(0);
    expect(getCameraPose()).toEqual(startPose);
    expect(clockCalls.restored).toBe(0);
    expect(markerLog.added).toBe(0);
    expect(markerLog.removed).toBe(0);
  });

  it("is a no-op after a focus dot was set and cleared without a run", () => {
    const { controller, map } = buildController();

    // The focus-dot seam is independent of a run (a caller can drop and clear it
    // directly). Set then clear it, so no marker is live when dispose lands.
    controller.setVideoFocusMarker([6.5, 45.2]);
    expect(markerLog.added).toBe(1);
    controller.setVideoFocusMarker(null);
    expect(markerLog.removed).toBe(1);

    controller.dispose();

    // With no run in flight and the dot already cleared, dispose restores no
    // camera, restores no clock, and removes no further marker.
    expect(map.jumpedCenters).toHaveLength(0);
    expect(clockCalls.restored).toBe(0);
    expect(markerLog.removed).toBe(1);
  });
});

/**
 * abortListenersOf lists the `abort` listeners a spied `addEventListener` or
 * `removeEventListener` saw, in call order, so a test compares what a run attached to a
 * caller's signal with what it took back off.
 */
const abortListenersOf = (
  calls: ReadonlyArray<readonly [string, ...unknown[]]>,
): readonly unknown[] => calls.filter(([type]) => type === "abort").map(([, listener]) => listener);

describe("VideoRunEngine run lifecycle", () => {
  it("restores the pose from before the first flight when a preview starts mid-flight", async () => {
    const { controller, getCameraPose, map } = buildController();

    const first = controller.previewPoses(makePoses(60), { signal: new AbortController().signal });
    // The first flight is part way along its route when the second preview starts, so the
    // camera the second one finds is a pose of the flight rather than the user's own view.
    map.jumpTo({ bearing: 90, center: [10, 20], pitch: 70, zoom: 16 });

    const caller = new AbortController();
    const second = controller.previewPoses(makePoses(60), { signal: caller.signal });
    await first;

    caller.abort();
    await second;

    // Both flights are over, and the camera is back where the user left it before either began.
    expect(getCameraPose()).toEqual(startPose);
  });

  it("takes its listener back off the caller's signal when a preview settles on its own", async () => {
    const { controller } = buildController();
    const caller = new AbortController();
    const added = vi.spyOn(caller.signal, "addEventListener");
    const removed = vi.spyOn(caller.signal, "removeEventListener");

    const run = controller.previewPoses(makePoses(3), { signal: caller.signal });
    // The flight reaches its last pose: nothing aborted it.
    previewRun.resolve();
    await run;

    // A caller that keeps one signal for a whole session holds no closure per finished run.
    expect(abortListenersOf(added.mock.calls)).toHaveLength(1);
    expect(abortListenersOf(removed.mock.calls)).toEqual(abortListenersOf(added.mock.calls));
  });

  it("takes its listener back off the caller's signal when a recording settles on its own", async () => {
    const { controller } = buildController();
    const caller = new AbortController();
    const added = vi.spyOn(caller.signal, "addEventListener");
    const removed = vi.spyOn(caller.signal, "removeEventListener");

    await controller.recordPoses(makePoses(3), recordOutput, { signal: caller.signal });

    expect(recordRun.started).toBe(true);
    expect(abortListenersOf(added.mock.calls)).toHaveLength(1);
    expect(abortListenersOf(removed.mock.calls)).toEqual(abortListenersOf(added.mock.calls));
  });
});

describe("VideoRunEngine focus marker element", () => {
  it("builds a halo behind the core dot and pulses the halo forever", () => {
    // Capture the Web Animations call the halo schedules: happy-dom does not
    // implement element.animate, so stub it on the prototype the built halo inherits
    // from, recording the keyframes and options the run engine passes.
    const animateCalls: { keyframes: unknown; options: unknown }[] = [];
    const animate = vi.fn((keyframes: unknown, options: unknown) => {
      animateCalls.push({ keyframes, options });

      return {} as Animation;
    });
    const proto = HTMLDivElement.prototype as unknown as { animate?: unknown };
    const original = proto.animate;
    proto.animate = animate;

    try {
      const { controller } = buildController();
      controller.setVideoFocusMarker([6.5, 45.2]);

      // The marker element is a container holding two children: the halo (first, so
      // it paints under the dot) and the core dot (last).
      const element = markerLog.element;
      expect(element).not.toBeNull();
      expect(element?.childElementCount).toBe(2);

      // The dot (the last child) carries the white fill and the dark ring, matching
      // the recorder's composited copy.
      const dot = element?.lastElementChild as HTMLElement | null;
      expect(dot?.style.backgroundColor).toBe("#ffffff");
      expect(dot?.style.borderRadius).toBe("50%");

      // The halo was animated exactly once, with an infinite iteration count so the
      // pulse loops for the whole flight rather than firing once.
      expect(animate).toHaveBeenCalledTimes(1);
      const options = animateCalls[0]?.options as KeyframeAnimationOptions | undefined;
      expect(options?.iterations).toBe(Number.POSITIVE_INFINITY);
      expect(options?.duration).toBe(1_600);
    } finally {
      proto.animate = original;
    }
  });

  it("stamps the activity glyph over the dot when a glyph url is given", () => {
    // The builder takes the resolved glyph URL directly (no run needed): the marker is a
    // container of three children: halo, dot, then the glyph on top.
    const element = buildVideoFocusMarkerElement("/activity.svg");
    expect(element.childElementCount).toBe(3);

    // The glyph (the last child) masks the activity silhouette in the glyph color, the
    // vanilla-DOM twin of the recorder's tinted composite. happy-dom serializes mask-* on
    // the property (not the style attribute), so the mask props are read off style.
    //
    // Only the unprefixed half is asserted. The builder writes a `-webkit-mask-*` twin
    // beside each of these for Safari, and happy-dom carries NO `webkit*` property
    // from 20.13.0 on: neither `style.webkitMaskImage` nor
    // `setProperty("-webkit-mask-image")` records a value, so there is nothing here to
    // compare against, and the assertion would read `undefined` however the builder behaved.
    // Those lines are only observable in a real browser engine.
    const glyph = element.lastElementChild as HTMLElement | null;
    expect(glyph?.style.maskImage).toBe('url("/activity.svg")');
    expect(glyph?.style.backgroundColor).toBe(VIDEO_FOCUS_MARKER_GLYPH_COLOR);
  });

  it("renders a plain disc with no glyph child when no url is given", () => {
    // With no activity resolved the marker is the plain two-child disc (halo and dot):
    // there is no glyph child, so an itinerary without an activity keeps the plain marker.
    const withNull = buildVideoFocusMarkerElement(null);
    expect(withNull.childElementCount).toBe(2);

    const withUndefined = buildVideoFocusMarkerElement();
    expect(withUndefined.childElementCount).toBe(2);
  });
});

/**
 * flushMicrotasks lets a synchronously-resolved promise's .then callback run, so a
 * test can assert a wait resolved immediately (the warm-tile fast path) without
 * any timer or event firing.
 */
const flushMicrotasks = (): Promise<void> => Promise.resolve();

/**
 * driveToRecordingMap runs the engine's record through the mocked recorder loop with
 * the map reporting loaded() (so the pre-flight warm pass and the loop resolve at
 * once) and returns the RecordingMap the engine built, so a test can drive its
 * per-frame wait seam (the private waitForRecorderFrame) directly.
 */
const driveToRecordingMap = async (controller: VideoRunEngine): Promise<RecordingMap> => {
  await controller.recordPoses(makePoses(1), recordOutput, {
    signal: new AbortController().signal,
  });
  const recordingMap = recordRun.recordingMap;
  if (!recordingMap) {
    throw new Error("the mocked record engine did not capture a RecordingMap");
  }

  return recordingMap;
};

describe("VideoRunEngine waitForRecorderFrame tile-idle gate", () => {
  it("triggers a repaint and resolves synchronously when the map is already loaded", async () => {
    const { controller, map } = buildController();
    const recordingMap = await driveToRecordingMap(controller);

    const repaintsBefore = map.triggerRepaintCount;
    // The map reports every tile painted, so the frame's back buffer is complete
    // at once: the wait resolves on the warm-tile fast path with no idle or timeout.
    map.loadedState = true;

    let resolved = false;
    void recordingMap.waitForFrame(new AbortController().signal).then(() => {
      resolved = true;
    });
    await flushMicrotasks();

    expect(resolved).toBe(true);
    // It still kicks a repaint first so a jump to an already-warmed viewport draws
    // the frame even when nothing else dirtied the map.
    expect(map.triggerRepaintCount).toBe(repaintsBefore + 1);
  });

  it("resolves at once on an abort made while it waits, ahead of an idle or the timeout", async () => {
    // A Cancel on a slow frame stops the recording now, not once the frame's wait runs out.
    vi.useFakeTimers();
    try {
      const { controller, map } = buildController();
      const recordingMap = await driveToRecordingMap(controller);
      map.loadedState = false;
      const run = new AbortController();

      let resolved = false;
      void recordingMap.waitForFrame(run.signal).then(() => {
        resolved = true;
      });
      await flushMicrotasks();
      expect(resolved).toBe(false);

      run.abort();
      await flushMicrotasks();
      expect(resolved).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves on the next idle when the map is not yet loaded", async () => {
    const { controller, events, map } = buildController();
    const recordingMap = await driveToRecordingMap(controller);

    // Tiles for this frame's viewport are still in flight: the wait must not resolve
    // until the renderer reaches idle.
    map.loadedState = false;

    let resolved = false;
    void recordingMap.waitForFrame(new AbortController().signal).then(() => {
      resolved = true;
    });
    await flushMicrotasks();
    expect(resolved).toBe(false);

    // The pending tile load settles and the renderer fires idle, resolving the wait.
    events.emitIdle();
    await flushMicrotasks();
    expect(resolved).toBe(true);
  });

  it("falls through after the per-frame idle timeout when neither loaded nor idle", async () => {
    vi.useFakeTimers();
    try {
      const { controller, map } = buildController();
      const recordingMap = await driveToRecordingMap(controller);

      // Neither loaded nor an idle ever fires (a stalled tile fetch): the wait must
      // still resolve after the per-frame ceiling so the run cannot hang.
      map.loadedState = false;

      let resolved = false;
      void recordingMap.waitForFrame(new AbortController().signal).then(() => {
        resolved = true;
      });
      await flushMicrotasks();
      expect(resolved).toBe(false);

      // Just before the ceiling it is still waiting; at the ceiling it resolves.
      await vi.advanceTimersByTimeAsync(PER_FRAME_IDLE_TIMEOUT_MS - 1);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves immediately when the signal is already aborted", async () => {
    const { controller, map } = buildController();
    const recordingMap = await driveToRecordingMap(controller);

    map.loadedState = false;
    const aborted = new AbortController();
    aborted.abort();

    let resolved = false;
    void recordingMap.waitForFrame(aborted.signal).then(() => {
      resolved = true;
    });
    await flushMicrotasks();

    // An already-aborted signal short-circuits the wait (no repaint kick, no idle,
    // no timer), so the loop can check the signal and bail.
    expect(resolved).toBe(true);
  });
});

describe("VideoRunEngine pre-flight warm pass", () => {
  it("jumps a strided subset capped at PREFLIGHT_WARM_MAX_STOPS and awaits idle per stop", async () => {
    const { controller, map } = buildController();
    // A pose list far longer than the stop cap, so the stride must widen to keep the
    // warm stop count bounded rather than warming every frame.
    const poseCount = PREFLIGHT_WARM_MAX_STOPS * 20;
    // The map reports loaded(), so each warm stop's tile wait resolves on the
    // fast path and the whole warm pass runs to completion synchronously.
    map.loadedState = true;

    await controller.recordPoses(makePoses(poseCount), recordOutput, {
      signal: new AbortController().signal,
    });

    // The effective stride widens with the route so the stops stay bounded.
    const stride = Math.max(
      PREFLIGHT_WARM_STRIDE_FRAMES,
      Math.ceil(poseCount / PREFLIGHT_WARM_MAX_STOPS),
    );
    const expectedStops = Math.ceil(poseCount / stride);

    // Every warm jump targets a pose at center[1] === 20 (makePoses); the lone
    // restore jump on teardown lands the pre-run pose (startPose, center[1] !== 20),
    // so the warm jumps are exactly those with center[1] === 20.
    const warmJumps = map.jumpedPoses.filter((pose) => pose.center[1] === 20);
    expect(warmJumps.length).toBe(expectedStops);
    expect(warmJumps.length).toBeLessThanOrEqual(PREFLIGHT_WARM_MAX_STOPS);

    // The stops are strided: the first is pose 0 and each subsequent warm jump is
    // `stride` poses on (the center longitude encodes the pose index).
    expect(warmJumps[0]?.center[0]).toBe(10);
    expect(warmJumps[1]?.center[0]).toBe(10 + stride);

    // The recorder loop ran only after the warm pass completed, against the same map.
    expect(recordRun.started).toBe(true);
  });

  it("jumps through no warm stop when the caller says its poses are warm", async () => {
    // A flight that has just swept these viewports for itself hands them over warm: a second
    // pass is one more visible sweep between Record and the first frame.
    const { controller, map } = buildController();
    map.loadedState = true;

    await controller.recordPoses(makePoses(200), recordOutput, {
      signal: new AbortController().signal,
      warmed: true,
    });

    const warmJumps = map.jumpedPoses.filter((pose) => pose.center[1] === 20);
    expect(warmJumps).toHaveLength(0);
    expect(recordRun.started).toBe(true);
  });

  it("stops warming promptly when the run is aborted before it begins", async () => {
    const { controller, map } = buildController();
    map.loadedState = true;
    const aborted = new AbortController();
    aborted.abort();

    await controller.recordPoses(makePoses(200), recordOutput, { signal: aborted.signal });

    // An already-aborted run warms no viewport: the only jump is the teardown
    // camera restore (center[1] !== 20), so no warm jump (center[1] === 20) ran.
    const warmJumps = map.jumpedPoses.filter((pose) => pose.center[1] === 20);
    expect(warmJumps).toHaveLength(0);
  });
});

describe("VideoRunEngine watermark source", () => {
  const frame = { height: 1_080, width: 1_920 };
  const capture = { height: 720, width: 1_280 };

  it("reads the mark from the file the host stated when it built the engine", async () => {
    const map = buildFakeMap(startPose);
    const controller = new VideoRunEngine(
      map as unknown as ConstructorParameters<typeof VideoRunEngine>[0],
      buildFakeEvents() as unknown as MapEventEngine,
      { watermarkUrl: "https://assets.example.test/mark.svg" },
    );

    await controller.recordPoses(makePoses(2), recordOutput, {
      signal: new AbortController().signal,
    });
    await recordRun.createSurface?.({ captureSize: capture, dimensions: frame });

    expect(recordRun.watermarkUrls).toEqual(["https://assets.example.test/mark.svg"]);
  });

  it("leaves the file to the surface builder's own default when the host stated none", async () => {
    const { controller } = buildController();

    await controller.recordPoses(makePoses(2), recordOutput, {
      signal: new AbortController().signal,
    });
    await recordRun.createSurface?.({ captureSize: capture, dimensions: frame });

    expect(recordRun.watermarkUrls).toEqual([undefined]);
  });
});

describe("VideoRunEngine after dispose", () => {
  it("flies no pose, opens no run and adds no marker for a preview", async () => {
    const { controller, map } = buildController();
    controller.dispose();

    await controller.previewPoses(makePoses(3), { signal: new AbortController().signal });
    controller.setVideoFocusMarker([6.8, 45.9]);

    // The map was let go of: it belongs to whoever holds it next.
    expect(previewRun.started).toBe(false);
    expect(map.jumpedPoses).toHaveLength(0);
    expect(markerLog.added).toBe(0);
  });

  it("answers a cancel for a record, without warming or capturing", async () => {
    const { controller, map } = buildController();
    controller.dispose();

    expect(
      await controller.recordPoses(makePoses(3), recordOutput, {
        signal: new AbortController().signal,
      }),
    ).toEqual({ blob: null, cancelled: true, extension: "mp4" });
    expect(recordRun.started).toBe(false);
    expect(map.jumpedPoses).toHaveLength(0);
  });

  it("stays disposed through a second dispose", async () => {
    const { controller, map } = buildController();
    controller.dispose();
    controller.dispose();

    await controller.previewPoses(makePoses(3), { signal: new AbortController().signal });

    expect(previewRun.started).toBe(false);
    expect(map.jumpedPoses).toHaveLength(0);
  });
});
