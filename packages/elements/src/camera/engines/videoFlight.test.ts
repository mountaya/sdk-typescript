import { afterEach, expect, test, vi } from "vitest";

import type { RecordingCamera, VideoProgress, VideoRecordingResult } from "../../editor/index.js";
import {
  MountayaElementsError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import type { CameraPlan, CameraShot, RouteGeometry } from "../index.js";
import { cameraPlanGenerators, createCameraPlan } from "../index.js";
import { refuseUnplannablePlan } from "../rules/plan.js";
import { synchronousCameraPlanner } from "../rules/planner.js";
import {
  VideoFlightEngine,
  type VideoFlightMap,
  type VideoFlightOptions,
  type VideoFlightOutcome,
} from "./videoFlight.js";

/**
 * The engine above a run: what a subscriber sees, and what the caches stop happening twice.
 *
 * Nothing here touches a canvas. The map is a double over the methods the engine declares it
 * needs, which is the point of declaring them structurally: the orchestration is testable
 * without WebGL.
 */

/** A route over a short alpine line, with elevations so the clearance pass has something to read. */
const route = (points = 40): RouteGeometry => ({
  elevations: Array.from({ length: points }, (_value, index) => 1000 + index * 10),
  line: Array.from({ length: points }, (_value, index) => [
    6.8 + index * 1e-3,
    45.8 + index * 1e-3,
  ]),
});

const plan = (): CameraPlan => {
  const generate = cameraPlanGenerators.overview;
  if (generate === undefined) {
    throw new Error("the overview generator is missing: this fixture is out of date");
  }

  return generate(route(), { targetDurationMs: 20_000 });
};

/** A recording map double: records what it was asked, and reports progress on demand. */
interface Harness {
  readonly jumps: RecordingCamera[];
  readonly map: VideoFlightMap;
  readonly prewarms: number;
  readonly previews: { poses: readonly RecordingCamera[]; signal: AbortSignal }[];
  readonly records: { poses: readonly RecordingCamera[]; signal: AbortSignal }[];
  readonly samples: number;
  readonly warms: RecordingCamera[][];
}

const harness = (
  overrides: {
    onPreview?: (report: (progress: VideoProgress) => void, signal: AbortSignal) => Promise<void>;
    onPrewarm?: () => Promise<void>;
    onWarm?: (signal: AbortSignal | undefined) => Promise<void>;
    record?: VideoRecordingResult;
  } = {},
): Harness => {
  const state = {
    jumps: [] as RecordingCamera[],
    prewarms: 0,
    previews: [] as { poses: readonly RecordingCamera[]; signal: AbortSignal }[],
    records: [] as { poses: readonly RecordingCamera[]; signal: AbortSignal }[],
    samples: 0,
    warms: [] as RecordingCamera[][],
  };

  const map: VideoFlightMap = {
    jumpToPose: (pose) => {
      state.jumps.push(pose);
    },
    prewarmTerrain: async () => {
      state.prewarms += 1;
      await overrides.onPrewarm?.();
    },
    previewPoses: async (poses, options) => {
      state.previews.push({ poses, signal: options.signal });
      await overrides.onPreview?.((progress) => options.onProgress?.(progress), options.signal);
    },
    recordPoses: async (poses, _output, options) => {
      state.records.push({ poses, signal: options.signal });
      options.onProgress?.({ fraction: 0.5, phase: "recording" });

      return overrides.record ?? { blob: new Blob(["mp4"]), cancelled: false, extension: "mp4" };
    },
    sampleTerrainElevation: () => {
      state.samples += 1;

      return 1200;
    },
    warmPoses: async (poses, signal) => {
      state.warms.push([...poses]);
      await overrides.onWarm?.(signal);
    },
  };

  return {
    get jumps() {
      return state.jumps;
    },
    map,
    get prewarms() {
      return state.prewarms;
    },
    get previews() {
      return state.previews;
    },
    get records() {
      return state.records;
    },
    get samples() {
      return state.samples;
    },
    get warms() {
      return state.warms;
    },
  };
};

/** A promise a test holds open, so a warm stays in flight until the test says otherwise. */
interface Gate {
  readonly open: () => void;
  readonly wait: Promise<void>;
}

/** gate builds a {@link Gate}: `wait` settles once `open` is called, and never before. */
const gate = (): Gate => {
  let open = (): void => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { open, wait };
};

let controllers: VideoFlightEngine[] = [];

const build = (options: Omit<Partial<VideoFlightOptions>, "plan"> = {}): VideoFlightEngine => {
  const controller = new VideoFlightEngine({ plan: plan(), ...options });
  controllers.push(controller);

  return controller;
};

afterEach(() => {
  for (const controller of controllers) {
    controller.dispose();
  }
  controllers = [];
  vi.unstubAllGlobals();
});

/**
 * Collects what an engine hands the runtime as an uncaught error, in place of throwing it: each
 * entry is the microtask the engine queued, which throws the fault when it is run.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

test("the snapshot is stable between changes, because React's tearing check reads identity", () => {
  // `getSnapshot` is `useSyncExternalStore`'s second argument, and a fresh object per call makes
  // React loop forever reporting a torn store. Identity is also how a binding knows a change
  // happened at all, which is why every command replaces the object rather than mutating it.
  const controller = build();
  const first = controller.getSnapshot();

  expect(controller.getSnapshot()).toBe(first);

  controller.setActivityGlyph("https://example.test/ski.svg");

  expect(controller.getSnapshot()).not.toBe(first);
  expect(controller.getSnapshot().activityGlyphUrl).toBe("https://example.test/ski.svg");
});

test("every command announces exactly once, and an unsubscribe is honoured", () => {
  const controller = build();
  const seen = vi.fn();
  const unsubscribe = controller.subscribe(seen);

  controller.setProfile({ enabled: true });
  controller.setProfileSource(null);

  expect(seen).toHaveBeenCalledTimes(2);

  unsubscribe();
  controller.setActivityGlyph(null);

  expect(seen).toHaveBeenCalledTimes(2);
});

test("a profile update merges rather than replacing, so one field is one field", () => {
  // Every caller changes one thing (the enable flag, a unit, the design), and a replacement would
  // make each of those restate the others, which is how a units change quietly resets a design.
  const controller = build();
  controller.setProfile({ enabled: true, length: "imperial" });
  controller.setProfile({ design: "strip" });

  expect(controller.getSnapshot().profile).toEqual({
    design: "strip",
    enabled: true,
    language: "en",
    length: "imperial",
    pace: "per-time",
    slope: "degrees",
  });
});

test("a flight with no map answers rather than throwing, so a plan can be authored first", () => {
  // The state works with no canvas at all, which is what lets a caller build and edit a plan before
  // anything is mounted. A throw here would make "author then mount" impossible.
  const controller = build();

  return Promise.all([controller.preview(), controller.record()]).then(([preview, record]) => {
    expect(preview).toEqual({ ok: false, reason: "no-map" });
    expect(record).toEqual({ ok: false, reason: "no-map" });
  });
});

test("a flight with no route answers no-route, which is the one input it cannot invent", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });

  expect(await controller.preview()).toEqual({ ok: false, reason: "no-route" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a preview warms the terrain and the flight, reports progress, and lands on idle", async () => {
  const rig = harness({
    onPreview: async (report) => {
      report({ fraction: 0.25, phase: "recording" });
      report({ fraction: 1, phase: "recording" });
    },
  });
  const controller = build({ map: rig.map });
  const statuses: string[] = [];
  controller.subscribe(() => {
    const status = controller.getSnapshot().status;
    statuses.push(status.kind === "idle" ? "idle" : `${status.kind}:${status.fraction}`);
  });

  controller.setRoute(route());

  expect(await controller.preview()).toEqual({ ok: true });

  // Both warms ran, and in the order that matters: the DEM over the route's bounds first, so the
  // clearance pass reads real peak heights rather than null and the camera is not planned through
  // a ridge, then the flight's own viewports so the picture is of loaded tiles.
  expect(rig.prewarms).toBe(1);
  expect(rig.warms.length).toBeGreaterThan(0);
  expect(rig.previews.length).toBe(1);
  expect(rig.previews[0]?.poses.length).toBeGreaterThan(0);

  // The progress a subscriber actually saw, ending at idle.
  expect(statuses).toContain("previewing:0.25");
  expect(statuses).toContain("previewing:1");
  expect(statuses.at(-1)).toBe("idle");
});

test("neither warm runs twice for the same route, however many flights it takes", async () => {
  // The guard that keeps the transport usable: the prewarm is a visible camera move that can take
  // seconds on a cold cache, and repeating it on every play would make each button drag.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  await controller.preview();
  await controller.preview();
  await controller.preview();

  expect(rig.prewarms).toBe(1);
});

test("a re-supplied but content-identical route keeps its warms", async () => {
  // A caller's effect re-running, or a late-resolved activity glyph arriving alongside the route,
  // hands over a fresh object with the same coordinates. An identity guard would re-walk the camera
  // every time, which is the bug the content key exists for.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  await controller.preview();

  controller.setRoute(route());
  await controller.preview();

  expect(rig.prewarms).toBe(1);
});

test("a route re-supplied with other jumps is another route: its record reads the overlay for the jumps it states", async () => {
  // The overlay's samples are resolved for the route a flight was resolved over. Two routes of
  // one line whose jumps differ read two distances at every frame past the first jump, so a
  // flight kept for the first would composite the first one's readout into the second's file.
  const rig = harness();
  const sampled: RouteGeometry[] = [];
  const [pose] = synchronousCameraPlanner().resolveTrack(plan(), route());
  const controller = build({
    map: rig.map,
    planner: {
      resolveSamples: (_plan, flown) => {
        sampled.push(flown);

        return [];
      },
      resolveTrack: () => (pose === undefined ? [] : [pose]),
    },
  });
  controller.setProfile({ enabled: true });
  controller.setProfileSource({
    elevationPoints: [],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  });
  const joined = route();
  const apart: RouteGeometry = { ...route(), jumps: [20] };

  controller.setRoute(joined);
  await controller.record();
  controller.setRoute(apart);
  await controller.record();

  expect(sampled).toHaveLength(2);
  expect(sampled[0]?.jumps).toBeUndefined();
  expect(sampled[1]?.jumps).toEqual([20]);
});

test("a different route resets both warms, because the terrain under it is different", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  await controller.preview();

  controller.setRoute(route(60));
  await controller.preview();

  expect(rig.prewarms).toBe(2);
});

test("a second flight over an unchanged plan resolves from the cache, sampling no terrain", async () => {
  // The memo that de-fangs a session of edits: the clearance pass is a DEM readback per frame, and
  // the cache key is the pose-affecting plan fields plus the route plus the pass kind, so a replay
  // of the same flight costs a map lookup.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  await controller.preview();
  const afterFirst = rig.samples;

  expect(afterFirst).toBeGreaterThan(0);

  await controller.preview();

  expect(rig.samples).toBe(afterFirst);
});

test("a record resolves separately from a preview, because one is decimated and one is not", async () => {
  // The pass kind is part of the cache key for a reason a shared entry would get wrong: a preview
  // resolves the clearance pass at a decimated stride so a long flight does not stall, and a record
  // resolves at full density so the artifact is what the plan describes. Sharing one entry would
  // ship whichever was asked for first.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  await controller.preview();
  const afterPreview = rig.samples;
  await controller.record();

  expect(rig.samples).toBeGreaterThan(afterPreview);
});

test("a record hands back the encoded blob and keeps it, so a save does not re-encode", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const result = await controller.record();

  expect(result.ok).toBe(true);
  expect(controller.recording?.extension).toBe("mp4");
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a cancelled record reports it, and leaves nothing to save", async () => {
  const rig = harness({ record: { blob: null, cancelled: true, extension: "mp4" } });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.record()).toEqual({ ok: false, reason: "aborted" });
  expect(controller.recording).toBeNull();
});

test("a record that captured no frame is told apart from one that was cancelled", async () => {
  // Two different things a caller answers differently: a cancel is the user's, and an empty capture
  // is a surface that never produced a readable frame. Collapsing them would make the second
  // indistinguishable from a click.
  const rig = harness({ record: { blob: null, cancelled: false, extension: "mp4" } });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.record()).toEqual({ ok: false, reason: "no-frames" });
});

test("a record whose recorder failed reports the error it stopped on", async () => {
  // A third outcome with no blob, and the one a caller has something to say about: a missing
  // encoder peer is an install to make, where a cancel is the user's own and an empty capture is
  // a surface that drew nothing.
  const error = new Error("Recording needs the optional peer mediabunny.");
  const rig = harness({ record: { blob: null, cancelled: false, error, extension: "mp4" } });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.record()).toEqual({ error, ok: false, reason: "failed" });
  expect(controller.recording).toBeNull();
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a record whose flight warm threw reports the failure and lands on idle", async () => {
  // The map is a structural seam a host may implement, and its warm can throw on a style that
  // never loaded. A record that rejected there would leave the status reading "preparing" with
  // the run still held: a wizard locked in a recording nobody is making.
  const error = new Error("the style failed to load");
  const rig = harness({ onWarm: () => Promise.reject(error) });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.record()).toEqual({ error, ok: false, reason: "failed" });
  expect(rig.records).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a record whose map rejected the capture reports the failure and lands on idle", async () => {
  // A host's recorder that rejects with something other than an Error still hands the caller a
  // message it can show, with the value it threw kept as the cause.
  const rig = harness();
  const controller = build({
    map: { ...rig.map, recordPoses: () => Promise.reject("the encoder lost its context") },
  });
  controller.setRoute(route());

  const result = await controller.record();

  expect(result).toMatchObject({ ok: false, reason: "failed" });
  const error = result.ok || result.reason !== "failed" ? null : result.error;
  expect(error).toBeInstanceOf(MountayaElementsError);
  expect(error?.message).toContain("the encoder lost its context");
  expect(error?.cause).toBe("the encoder lost its context");
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a record whose warm rejected on the cancel reports the cancel", async () => {
  // A host's warm may end on its signal by rejecting rather than resolving. The run stopped
  // because the caller asked it to, so the answer is the caller's cancel and not a failure.
  const reached = gate();
  const rig = harness({
    onWarm: (signal) => {
      reached.open();

      return new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        });
      });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const recording = controller.record();
  await reached.wait;
  controller.abort();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a preview whose map threw answers failed with the error and lands on idle", async () => {
  // The same answer a record gives: a caller awaiting a preview always has an outcome to settle
  // on, and the status the flight set does not outlive it.
  const error = new Error("the canvas was lost");
  const rig = harness({ onPreview: () => Promise.reject(error) });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.preview()).toEqual({ error, ok: false, reason: "failed" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("the overlay is composited only with all three of its inputs", async () => {
  // Enabled, a route, and a source. The samples are index-aligned with the poses through the same
  // planner and the same frame progression, so a partial set would paint frame N's readout over
  // frame M's picture, which is worse than no overlay.
  const profiles: (undefined | { samples: unknown[] })[] = [];
  const rig = harness();
  const spy: VideoFlightMap = {
    ...rig.map,
    recordPoses: async (poses, output, options) => {
      profiles.push(options.profile as undefined | { samples: unknown[] });

      return rig.map.recordPoses(poses, output, options);
    },
  };
  const controller = build({ map: spy });
  controller.setRoute(route());

  await controller.record();
  controller.setProfile({ enabled: true });
  await controller.record();
  controller.setProfileSource({
    elevationPoints: [
      { distanceKm: 0, elevation: 1000, lat: 45.8, lng: 6.8, segmentId: "seg-1" },
      { distanceKm: 1, elevation: 1100, lat: 45.81, lng: 6.81, segmentId: "seg-1" },
    ],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  });
  await controller.record();

  expect(profiles[0]).toBeUndefined();
  expect(profiles[1]).toBeUndefined();
  expect(profiles[2]?.samples.length).toBeGreaterThan(0);
});

test("abort stops the run, lands on idle, and is safe with nothing running", async () => {
  // The fly has to be RUNNING when the abort lands, or the abort has nothing to stop: the double
  // holds the camera until its own signal fires.
  const flying = gate();
  const signals: AbortSignal[] = [];
  const rig = harness({
    onPreview: async (_report, signal) => {
      signals.push(signal);
      flying.open();
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  // Safe first, with nothing running, which is what lets a UI wire it to a close button and an
  // unmount without either of them checking.
  expect(() => controller.abort()).not.toThrow();

  const preview = controller.preview();
  await flying.wait;

  expect(controller.getSnapshot().status).toEqual({ fraction: 0, kind: "previewing" });
  expect(signals[0]?.aborted).toBe(false);

  controller.abort();

  expect(signals[0]?.aborted).toBe(true);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  expect(await preview).toEqual({ ok: false, reason: "aborted" });
});

test("a newer flight aborts the one before it, because two cannot share a camera", async () => {
  const signals: AbortSignal[] = [];
  // The first flight holds the camera until its own signal fires, and the second is asked for
  // only once the first is flying. A gate rather than a timer: the overlap is the state under
  // test, so the test makes it rather than waiting for the scheduler to.
  const firstFlying = gate();
  const rig = harness({
    onPreview: async (_report, signal) => {
      signals.push(signal);
      if (signals.length > 1) {
        return;
      }

      firstFlying.open();
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const first = controller.preview();
  await firstFlying.wait;
  const second = controller.preview();
  await Promise.all([first, second]);

  expect(signals.length).toBe(2);
  expect(signals[0]?.aborted).toBe(true);
});

test("a newer flight asked for during an older one's warm-up keeps the older one from flying", async () => {
  // The first flight is still settling the terrain when the second is asked for. Two flights
  // cannot share a camera, and the first has not reached it yet, so it never does.
  const warm = gate();
  let prewarms = 0;
  const rig = harness({
    onPrewarm: () => {
      prewarms += 1;

      return prewarms === 1 ? warm.wait : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const first = controller.preview();
  const second = controller.preview();
  warm.open();

  expect(await first).toEqual({ ok: false, reason: "aborted" });
  expect(await second).toEqual({ ok: true });
  expect(rig.previews).toHaveLength(1);
});

test("an abort during the terrain warm-up keeps the preview from flying", async () => {
  // The warm is a visible camera move that can take seconds on a cold cache, which is exactly
  // when a user reaches for the pause button.
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const preview = controller.preview();
  controller.abort();
  warm.open();

  expect(await preview).toEqual({ ok: false, reason: "aborted" });
  // No flight warm either: it sweeps the camera through the flight's viewports, and a map a host
  // supplies need not honour a signal that was dead before the sweep began.
  expect(rig.warms).toHaveLength(0);
  expect(rig.previews).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a dispose during the terrain warm-up keeps the preview from flying", async () => {
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const preview = controller.preview();
  controller.dispose();
  warm.open();

  expect(await preview).toEqual({ ok: false, reason: "aborted" });
  expect(rig.warms).toHaveLength(0);
  expect(rig.previews).toHaveLength(0);
});

test("an abort during the flight warm-up stops the warm and keeps the preview from flying", async () => {
  // The flight warm jumps the camera through the flight's own viewports, and it takes the run's
  // signal so an abort ends the sweep at its next stop rather than after the last one.
  const reached = gate();
  const warm = gate();
  const warmSignals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      warmSignals.push(signal);
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const preview = controller.preview();
  // The terrain warm settles on its own; the flight warm is the one held open.
  await reached.wait;
  controller.abort();
  warm.open();

  expect(await preview).toEqual({ ok: false, reason: "aborted" });
  expect(warmSignals[0]?.aborted).toBe(true);
  expect(rig.previews).toHaveLength(0);
});

test("an abort during the terrain warm-up keeps the record from capturing", async () => {
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const recording = controller.record();
  controller.abort();
  warm.open();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(rig.records).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a dispose during the record's flight warm keeps it from capturing", async () => {
  // The record warms the flight-zoom tiles inside its own resolve, after the terrain warm, and
  // that sweep is the longest wait a record takes before its first frame.
  const reached = gate();
  const warm = gate();
  const rig = harness({
    onWarm: () => {
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const recording = controller.record();
  await reached.wait;
  controller.dispose();
  warm.open();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(rig.records).toHaveLength(0);
});

test("an abort a subscriber makes as the record starts preparing starts no flight warm", async () => {
  // The status a record commits is announced synchronously, so a binding that answers it with an
  // abort does so before the flight warm begins. The warm is then never started on a dead signal.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  controller.subscribe(() => {
    const status = controller.getSnapshot().status;
    if (status.kind === "recording" && status.phase === "preparing") {
      controller.abort();
    }
  });

  expect(await controller.record()).toEqual({ ok: false, reason: "aborted" });
  expect(rig.warms).toHaveLength(0);
  expect(rig.records).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a flight asked for after dispose touches nothing", async () => {
  // A disposed engine was handed its map and let go of it: warming, flying or parking the
  // camera from here would move a map that belongs to whoever holds it next.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  controller.dispose();

  expect(await controller.preview()).toEqual({ ok: false, reason: "aborted" });
  expect(await controller.record()).toEqual({ ok: false, reason: "aborted" });
  expect(await controller.seek(0.5)).toEqual({ ok: false, reason: "aborted" });
  expect(rig.prewarms).toBe(0);
  expect(rig.warms).toHaveLength(0);
  expect(rig.previews).toHaveLength(0);
  expect(rig.records).toHaveLength(0);
  expect(rig.jumps).toHaveLength(0);
});

test("dispose aborts, drops every listener, and is idempotent", async () => {
  const rig = harness();
  const controller = new VideoFlightEngine({ map: rig.map, plan: plan() });
  const seen = vi.fn();
  controller.subscribe(seen);
  controller.setRoute(route());

  const before = seen.mock.calls.length;
  controller.dispose();
  controller.setActivityGlyph("https://example.test/ski.svg");

  // Nothing after dispose, including the command: an engine that kept committing would hand a
  // released binding a changed snapshot and re-render a tree that is gone.
  expect(seen.mock.calls.length).toBe(before);
  expect(() => controller.dispose()).not.toThrow();
  expect(controller.recording).toBeNull();
});

test("a seek parks the camera on a full pose and leaves the scrubber reading mid-flight", async () => {
  // Idle would be wrong here and is the easy mistake: the camera is parked PART WAY through a
  // flight, and a scrubber reading idle jumps back to zero the moment it re-renders.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.seek(0.5)).toEqual({ ok: true });

  const parked = rig.jumps.at(-1);

  expect(parked).toBeDefined();
  // The FULL pose, not a centre: a scrubbed frame has to match the pitch and bearing the flight
  // would be at, or the picture the scrubber shows is one the video never contains.
  expect(parked?.bearing).toBeTypeOf("number");
  expect(parked?.pitch).toBeTypeOf("number");
  expect(parked?.zoom).toBeTypeOf("number");
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("a seek past either end clamps rather than failing", async () => {
  // A scrubber dragged past its own track is a camera at an endpoint, not an error a UI renders.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  await controller.seek(-1);
  const first = rig.jumps.at(-1);
  await controller.seek(4);
  const last = rig.jumps.at(-1);

  expect(first).toBeDefined();
  expect(last).toBeDefined();
  expect(first).not.toEqual(last);
  expect(controller.getSnapshot().status).toEqual({ fraction: 1, kind: "parked" });
});

test("a seek aborts a live fly, so the next frame does not overwrite it", async () => {
  // The fly has to still be RUNNING for this to mean anything, which is why the double parks until
  // its own signal fires: a finished preview has nothing left to abort, and a test that awaited it
  // first would pass against a seek that aborted nothing.
  const signals: AbortSignal[] = [];
  const rig = harness({
    onPreview: async (_report, signal) => {
      signals.push(signal);
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const flying = controller.preview();
  await controller.seek(0.25);
  await flying;

  expect(signals[0]?.aborted).toBe(true);
  // And the scrubber still reads where it was dragged to, not idle: the fly's own tail must not
  // land on idle after a newer seek has parked the camera.
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.25, kind: "parked" });
});

test("a seek asked for before a preview leaves the newer preview flying", async () => {
  // A seek holds no run, so it tells an older request from a newer one by the order they were asked
  // for. A scrub that lands after Play was pressed is the older request, and aborting the preview
  // then would lose the click.
  const seekWarm = gate();
  const flightWarm = gate();
  let prewarms = 0;
  const rig = harness({
    onPrewarm: () => {
      prewarms += 1;

      return prewarms === 1 ? seekWarm.wait : flightWarm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  const preview = controller.preview();
  seekWarm.open();
  const seekOutcome = await seeking;
  flightWarm.open();

  expect(await preview).toEqual({ ok: true });
  expect(rig.previews).toHaveLength(1);
  // The seek leaves the camera to the flight that overtook it.
  expect(seekOutcome).toEqual({ ok: false, reason: "aborted" });
  expect(rig.jumps).toHaveLength(0);
});

test("a seek asked for before a record leaves the newer record capturing", async () => {
  const seekWarm = gate();
  const flightWarm = gate();
  let prewarms = 0;
  const rig = harness({
    onPrewarm: () => {
      prewarms += 1;

      return prewarms === 1 ? seekWarm.wait : flightWarm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  const recording = controller.record();
  seekWarm.open();
  const seekOutcome = await seeking;
  flightWarm.open();

  expect(await recording).toMatchObject({ extension: "mp4", ok: true });
  expect(rig.records).toHaveLength(1);
  expect(seekOutcome).toEqual({ ok: false, reason: "aborted" });
  expect(rig.jumps).toHaveLength(0);
});

test("an older seek that lands after a newer one leaves the camera where the newer one parked it", async () => {
  // A scrubber fires a seek per drag step on a cold route. Both wait on the one terrain warm, and
  // the camera and the scrubber follow the latest step, never the stale one.
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const older = controller.seek(0.2);
  const newer = controller.seek(0.8);
  warm.open();

  expect(await older).toEqual({ ok: false, reason: "aborted" });
  expect(await newer).toEqual({ ok: true });
  expect(rig.jumps).toHaveLength(1);
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.8, kind: "parked" });
});

test("a dispose during a seek's terrain warm moves no camera after it", async () => {
  // A seek holds no run, so only the dispose itself can stop it. The flight warm after the
  // terrain warm jumps the camera through the flight's viewports, which is a map the engine let go
  // of by then.
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  controller.dispose();
  warm.open();

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  expect(rig.warms).toHaveLength(0);
  expect(rig.jumps).toHaveLength(0);
});

test("a dispose during a seek's flight warm ends the sweep and parks no camera", async () => {
  const reached = gate();
  const warm = gate();
  const warmSignals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      warmSignals.push(signal);
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await reached.wait;
  controller.dispose();
  warm.open();

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  // The sweep takes a signal the dispose aborts, so it ends at its next stop rather than after its
  // last one.
  expect(warmSignals[0]?.aborted).toBe(true);
  expect(rig.jumps).toHaveLength(0);
});

test("invalidating the poses keeps the warms, because a plan edit is not new ground", async () => {
  // The distinction that makes a shot nudge cheap: a new plan resolves to different poses over the
  // same terrain, so the pose cache is stale and the multi-second warm sweep is not.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  await controller.preview();

  const samplesBefore = rig.samples;
  controller.invalidatePoses();
  await controller.preview();

  expect(rig.prewarms).toBe(1);
  expect(rig.samples).toBeGreaterThan(samplesBefore);
});

test("reset clears the warms and the recording, and lands on idle", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  await controller.record();

  expect(controller.recording).not.toBeNull();

  controller.reset();

  expect(controller.recording).toBeNull();
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });

  await controller.preview();

  expect(rig.prewarms).toBe(2);
});

test("a reset under a subscriber that throws at the idle clears the warms and the recording, and throws nothing", async () => {
  const error = new Error("a subscriber threw");
  const surfaced = surfacedFaults();
  const rig = harness({
    onPreview: (_report, signal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  await controller.record();
  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(rig.previews).toHaveLength(1);
  });
  controller.subscribe(() => {
    if (controller.getSnapshot().status.kind === "idle") {
      throw error;
    }
  });

  // The reset stops the preview. What the subscriber threw at the idle is the program's own
  // fault: it reaches the runtime on a microtask and never through the reset.
  expect(() => controller.reset()).not.toThrow();
  expect(surfaced).toHaveLength(1);
  expect(surfaced[0]).toThrow(error);
  expect(await flying).toEqual({ ok: false, reason: "aborted" });

  expect(controller.recording).toBeNull();
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });

  const prewarms = rig.prewarms;
  await controller.seek(0.5);

  expect(rig.prewarms).toBe(prewarms + 1);
});

test("an abort during a seek's terrain warm-up answers aborted and moves no camera", async () => {
  // A seek holds no run, so the abort reaches it through the order flights are asked in: the seek
  // that was warming is the older request by the time its warm settles.
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  controller.abort();
  warm.open();

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  expect(rig.warms).toHaveLength(0);
  expect(rig.jumps).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("an abort during a seek's flight warm-up ends the sweep and parks no camera", async () => {
  const reached = gate();
  const warm = gate();
  const warmSignals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      warmSignals.push(signal);
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await reached.wait;
  controller.abort();
  warm.open();

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  expect(warmSignals[0]?.aborted).toBe(true);
  expect(rig.jumps).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a reset during a seek's terrain warm-up answers aborted and moves no camera", async () => {
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  controller.reset();
  warm.open();

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  expect(rig.jumps).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

/**
 * A plan holding a member the compiler refuses, as a caller writing JavaScript, or one reading a
 * plan back from storage, can hand one over.
 */
const planWith = (patch: {
  bitrateMbps?: number;
  fps?: number;
  holdMs?: number;
  targetDurationMs?: number;
  version?: number;
}): CameraPlan => {
  const base = plan();

  return {
    ...base,
    output: {
      ...base.output,
      ...(patch.bitrateMbps === undefined ? {} : { bitrateMbps: patch.bitrateMbps }),
      ...(patch.fps === undefined ? {} : { fps: patch.fps }),
    },
    shots: base.shots.map((shot, index) =>
      index === 0 && patch.holdMs !== undefined ? { ...shot, holdMs: patch.holdMs } : shot,
    ),
    ...(patch.targetDurationMs === undefined ? {} : { targetDurationMs: patch.targetDurationMs }),
    ...(patch.version === undefined ? {} : { version: patch.version }),
  } as CameraPlan;
};

test.each([
  ["NaN", Number.NaN],
  ["a negative", -1],
  ["a fraction", 1.5],
  ["an infinity", Number.POSITIVE_INFINITY],
])("a pose cache size of %s is refused by name", (_label, poseCacheSize) => {
  // NaN never trims the cache and a negative evicts every insert, so each reads as a setting and
  // holds nothing to it.
  const refused = (): VideoFlightEngine => new VideoFlightEngine({ plan: plan(), poseCacheSize });

  expect(refused).toThrow(MountayaElementsError);
  expect(refused).toThrow(/VideoFlightEngine: poseCacheSize is /);
});

test("a pose cache size of 0 memoizes no flight, so each one samples the terrain again", async () => {
  const rig = harness();
  const controller = build({ map: rig.map, poseCacheSize: 0 });
  controller.setRoute(route());

  await controller.preview();
  const afterFirst = rig.samples;
  await controller.preview();

  expect(rig.samples).toBeGreaterThan(afterFirst);
});

test.each([
  ["plan.targetDurationMs", { targetDurationMs: Number.NaN }],
  ["plan.targetDurationMs", { targetDurationMs: 0 }],
  ["plan.targetDurationMs", { targetDurationMs: -20_000 }],
  ["plan.targetDurationMs", { targetDurationMs: Number.POSITIVE_INFINITY }],
  ["plan.shots[0].holdMs", { holdMs: Number.NaN }],
  ["plan.shots[0].holdMs", { holdMs: -1 }],
  ["plan.output.fps", { fps: 0 }],
  ["plan.output.fps", { fps: 25 }],
  ["plan.output.fps", { fps: Number.NaN }],
  ["plan.output.bitrateMbps", { bitrateMbps: Number.NaN }],
  ["plan.output.bitrateMbps", { bitrateMbps: Number.POSITIVE_INFINITY }],
  ["plan.output.bitrateMbps", { bitrateMbps: 0 }],
  ["plan.output.bitrateMbps", { bitrateMbps: -8 }],
  ["plan.version", { version: 2 }],
])("a plan whose %s no flight can be planned with is refused by name: %o", (member, patch) => {
  const refused = (): VideoFlightEngine => new VideoFlightEngine({ plan: planWith(patch) });

  expect(refused).toThrow(MountayaElementsError);
  expect(refused).toThrow(`VideoFlightEngine: ${member} is `);

  // The same plan handed to a live engine is refused the same way, and the plan it held stands.
  const controller = build();
  const held = controller.getSnapshot().plan;

  expect(() => controller.setPlan(planWith(patch))).toThrow(`VideoFlightEngine: ${member} is `);
  expect(controller.getSnapshot().plan).toBe(held);
});

test("a stated bitrate outside the encoder's window is taken, because the recorder clamps it", () => {
  expect(() => build().setPlan(planWith({ bitrateMbps: 0.25 }))).not.toThrow();
  expect(() => build().setPlan(planWith({ bitrateMbps: 4_000 }))).not.toThrow();
});

test("a preview whose planner threw answers failed with its error and lands on idle", async () => {
  const error = new Error("the planner lost its worker");
  const rig = harness();
  const controller = build({
    map: rig.map,
    planner: {
      resolveSamples: () => [],
      resolveTrack: () => {
        throw error;
      },
    },
  });
  controller.setRoute(route());

  expect(await controller.preview()).toEqual({ error, ok: false, reason: "failed" });
  expect(rig.previews).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test.each([
  ["preview", (engine: VideoFlightEngine) => engine.preview()],
  ["record", (engine: VideoFlightEngine) => engine.record()],
  ["seek", (engine: VideoFlightEngine) => engine.seek(0.5)],
])(
  "a %s whose map throws a value no string can be made of answers failed and lands on idle",
  async (_label, command) => {
    // `String()` throws on an object with no `toString`, so a wrap that prints the value that
    // way would turn the outcome into a rejection.
    const thrown: unknown = Object.create(null);
    const rig = harness({
      onPrewarm: () => Promise.reject(thrown),
    });
    const controller = build({
      map: {
        ...rig.map,
        jumpToPose: () => {
          throw thrown;
        },
      },
    });
    controller.setRoute(route());

    const outcome = await command(controller);

    expect(outcome).toMatchObject({ ok: false, reason: "failed" });
    const error = "error" in outcome ? outcome.error : undefined;
    expect(error).toBeInstanceOf(MountayaElementsRejectionError);
    expect(error?.cause).toBe(thrown);
    expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  },
);

test("a seek whose planner threw answers failed with its error and parks no camera", async () => {
  const error = new Error("the planner lost its worker");
  const rig = harness();
  const controller = build({
    map: rig.map,
    planner: {
      resolveSamples: () => [],
      resolveTrack: () => {
        throw error;
      },
    },
  });
  controller.setRoute(route());

  expect(await controller.seek(0.5)).toEqual({ error, ok: false, reason: "failed" });
  expect(rig.jumps).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a seek whose map threw answers failed, with a thrown value that is no Error wrapped", async () => {
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      jumpToPose: () => {
        throw "the map was removed";
      },
    },
  });
  controller.setRoute(route());

  const outcome = await controller.seek(0.5);

  expect(outcome).toMatchObject({ ok: false, reason: "failed" });
  const error = outcome.ok || outcome.reason !== "failed" ? null : outcome.error;
  expect(error).toBeInstanceOf(MountayaElementsError);
  expect(error?.message).toContain("the map was removed");
  expect(error?.cause).toBe("the map was removed");
  // The scrubber is not told it sits where the camera never went.
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a preview whose map rejected on the cancel answers the cancel", async () => {
  // A host's map may end a fly on the caller's cancel by rejecting. The run stopped because it was
  // asked to, so the answer is the cancel and not a failure.
  const reached = gate();
  const rig = harness({
    onPreview: (_report, signal) => {
      reached.open();

      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        });
      });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const preview = controller.preview();
  await reached.wait;
  controller.abort();

  expect(await preview).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("seeks made before the terrain warm settles share the one warm", async () => {
  // The warm frames the route's bounds, a visible camera move. A scrubber dragged on a cold route
  // asks for a seek per drag event, and each one waits on the warm the first began.
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeks = [controller.seek(0.2), controller.seek(0.5), controller.seek(0.8)];

  expect(rig.prewarms).toBe(1);

  warm.open();

  expect(await Promise.all(seeks)).toEqual([
    { ok: false, reason: "aborted" },
    { ok: false, reason: "aborted" },
    { ok: true },
  ]);
  expect(rig.prewarms).toBe(1);
  expect(rig.jumps).toHaveLength(1);
});

test("seeks that arrive while the flight warm is open join it", async () => {
  // One sweep per route: a second one would jump the same camera through the same viewports, and
  // its end would drop the poses resolved under the first.
  const reached = gate();
  const warm = gate();
  const rig = harness({
    onWarm: () => {
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const first = controller.seek(0.2);
  await reached.wait;
  const second = controller.seek(0.5);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const third = controller.seek(0.8);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  expect(rig.warms).toHaveLength(1);

  warm.open();

  expect(await Promise.all([first, second, third])).toEqual([
    { ok: false, reason: "aborted" },
    { ok: false, reason: "aborted" },
    { ok: true },
  ]);
  expect(rig.warms).toHaveLength(1);
  expect(rig.jumps).toHaveLength(1);
});

test("a preview asked for while a seek's flight warm is open joins it and flies", async () => {
  const reached = gate();
  const warm = gate();
  const rig = harness({
    onWarm: () => {
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await reached.wait;
  const preview = controller.preview();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  warm.open();

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  expect(await preview).toEqual({ ok: true });
  expect(rig.warms).toHaveLength(1);
  expect(rig.previews).toHaveLength(1);
});

test("a seek asked for while a record warms joins the record's sweep and starts none of its own", async () => {
  // Two sweeps over one route fight for the camera: each jumps it to its own next stop.
  const reached = gate();
  const warm = gate();
  const rig = harness({
    onWarm: () => {
      reached.open();

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const recording = controller.record();
  await reached.wait;
  const seeking = controller.seek(0.5);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  // The record's sweep is the one in progress, and the seek waits on it.
  expect(rig.warms).toHaveLength(1);

  warm.open();

  // This map's record lands at once, ahead of the seek's turn. A recorder still capturing is
  // stopped by the seek as any run it finds is.
  expect(await recording).toMatchObject({ ok: true });
  expect(await seeking).toEqual({ ok: true });
  expect(rig.warms).toHaveLength(1);
  expect(rig.jumps).toHaveLength(1);
});

test("a flight asked for after a record's sweep ran to its end does not sweep the route again", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  expect(await controller.record()).toMatchObject({ ok: true });
  expect(rig.warms).toHaveLength(1);

  // The record swept the viewports a preview flies through: the route is warm for both.
  expect(await controller.preview()).toEqual({ ok: true });
  expect(await controller.seek(0.5)).toEqual({ ok: true });
  expect(rig.warms).toHaveLength(1);
});

test("a preview that takes the run from a warming record sweeps for itself, not on the sweep that is ending", async () => {
  const reached = gate();
  const warm = gate();
  let sweeps = 0;
  const rig = harness({
    onWarm: () => {
      sweeps += 1;
      reached.open();

      return sweeps === 1 ? warm.wait : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const recording = controller.record();
  await reached.wait;
  // The preview opens a run, which stops the record: its sweep is cut short and covers part of
  // the flight, so the preview does not count it.
  const preview = controller.preview();

  expect(await preview).toEqual({ ok: true });
  expect(rig.warms).toHaveLength(2);
  warm.open();
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
});

test("a flight asked for after an abort cut the flight warm short warms again", async () => {
  // A sweep cut short covered part of the flight, so it is not recorded as done, and the flight
  // after it does not wait on a sweep that is ending.
  const reached = gate();
  const warm = gate();
  let sweeps = 0;
  const rig = harness({
    onWarm: () => {
      sweeps += 1;
      reached.open();

      return sweeps === 1 ? warm.wait : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const first = controller.preview();
  await reached.wait;
  controller.abort();
  const second = controller.preview();

  expect(await second).toEqual({ ok: true });
  expect(rig.warms).toHaveLength(2);

  warm.open();

  expect(await first).toEqual({ ok: false, reason: "aborted" });
});

/** The alpine line of {@link route} with every vertex between its ends bowed north. */
const bowedRoute = (points = 40): RouteGeometry => {
  const straight = route(points);

  return {
    elevations: straight.elevations,
    line: straight.line.map(([lng, lat], index) =>
      index === 0 || index === points - 1 ? [lng, lat] : [lng, lat + 0.02],
    ),
  };
};

test("a route that differs only between its ends is another route: it warms and resolves again", async () => {
  // A dragged middle vertex, a loop edited away from its trailhead, two tracks resampled to one
  // length between the same ends: the vertex count, both ends and the elevation count all agree.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  await controller.preview();
  const sweepsBefore = rig.warms.length;

  controller.setRoute(bowedRoute());
  await controller.preview();

  expect(rig.prewarms).toBe(2);
  expect(rig.warms.length).toBe(sweepsBefore + 1);
  const [first, second] = rig.previews;
  expect(second?.poses).not.toBe(first?.poses);
  expect(second?.poses.map((pose) => pose.center)).not.toEqual(
    first?.poses.map((pose) => pose.center),
  );
});

test("a route whose elevations alone differ is another route", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  const base = route();
  controller.setRoute(base);
  await controller.preview();
  const samplesBefore = rig.samples;

  controller.setRoute({ ...base, elevations: base.elevations?.map((meters) => meters + 500) });
  await controller.preview();

  expect(rig.prewarms).toBe(2);
  expect(rig.samples).toBeGreaterThan(samplesBefore);
});

test("progress a record reports after an abort is dropped, so the status stays on idle", async () => {
  // The recorder reports a frame's progress once the frame is captured and encoded, and reads the
  // signal only at the top of the next one. An abort always lands inside a frame.
  const frame = gate();
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      recordPoses: async (_poses, _output, options) => {
        options.onProgress?.({ fraction: 0, phase: "recording" });
        await frame.wait;
        options.onProgress?.({ fraction: 0.25, phase: "recording" });

        return { blob: null, cancelled: true, extension: "mp4" };
      },
    },
  });
  controller.setRoute(route());

  const recording = controller.record();
  await vi.waitFor(() => {
    expect(controller.getSnapshot().status).toMatchObject({
      kind: "recording",
      phase: "recording",
    });
  });
  controller.abort();
  frame.open();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("progress a preview reports after a seek stopped it does not move the scrubber", async () => {
  const frame = gate();
  const rig = harness({
    onPreview: async (report) => {
      report({ fraction: 0.1, phase: "recording" });
      await frame.wait;
      report({ fraction: 0.9, phase: "recording" });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(controller.getSnapshot().status).toEqual({ fraction: 0.1, kind: "previewing" });
  });
  const seeking = controller.seek(0.25);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  frame.open();
  await Promise.all([flying, seeking]);

  expect(controller.getSnapshot().status).toEqual({ fraction: 0.25, kind: "parked" });
});

test("a seek that stops a flight parks the camera once the flight has let go of it", async () => {
  // A run engine restores the camera it found when its flight settles, a turn after the abort. A
  // pose parked before that would be the one the restore overwrites.
  const order: string[] = [];
  const rig = harness({
    onPreview: async (_report, signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.resolve();
      order.push("restore");
    },
  });
  const controller = build({
    map: {
      ...rig.map,
      jumpToPose: (pose) => {
        order.push("park");
        rig.map.jumpToPose(pose);
      },
    },
  });
  controller.setRoute(route());

  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(rig.previews).toHaveLength(1);
  });

  expect(await controller.seek(0.25)).toEqual({ ok: true });
  expect(await flying).toEqual({ ok: false, reason: "aborted" });
  expect(order).toEqual(["restore", "park"]);
});

/** A turn of the event loop, so every microtask a call queued has run. */
const turn = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * A map whose record holds a frame open and restores the camera it found as it settles, a while
 * after its signal aborts, as the shipped recorder does under the run engine. `order` reads each
 * restore and each park as it happens.
 */
const settlingMap = (
  order: string[],
  frame: Gate,
  overrides: Partial<VideoFlightMap> = {},
): VideoFlightMap => ({
  ...harness().map,
  jumpToPose: () => {
    order.push("park");
  },
  recordPoses: async (_poses, _output, options) => {
    options.onProgress?.({ fraction: 0, phase: "recording" });
    // The frame in flight ends when the encoder lets go, not when the signal aborts.
    await frame.wait;
    order.push("restore");

    return { blob: null, cancelled: true, extension: "mp4" };
  },
  ...overrides,
});

/**
 * Starts a record over `controller` and waits until its first frame is in flight. The record is
 * handed back inside an object, because an async function that returned it would wait for it.
 */
const recordUntilFirstFrame = async (
  controller: VideoFlightEngine,
): Promise<{ recording: ReturnType<VideoFlightEngine["record"]> }> => {
  const recording = controller.record();
  await vi.waitFor(() => {
    expect(controller.getSnapshot().status).toMatchObject({
      kind: "recording",
      phase: "recording",
    });
  });

  return { recording };
};

test("a seek made while the record an earlier seek stopped still settles parks after it lets go", async () => {
  const order: string[] = [];
  const frame = gate();
  const controller = build({ map: settlingMap(order, frame) });
  controller.setRoute(route());

  const { recording } = await recordUntilFirstFrame(controller);
  const first = controller.seek(0.25);
  await turn();
  const second = controller.seek(0.5);
  await turn();
  frame.open();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(await first).toEqual({ ok: false, reason: "aborted" });
  expect(await second).toEqual({ ok: true });
  expect(order).toEqual(["restore", "park"]);
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("a seek made after an abort, while the stopped record still settles, parks after it lets go", async () => {
  const order: string[] = [];
  const frame = gate();
  const controller = build({ map: settlingMap(order, frame) });
  controller.setRoute(route());

  const { recording } = await recordUntilFirstFrame(controller);
  controller.abort();
  const seeking = controller.seek(0.5);
  await turn();
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(order).toEqual(["restore", "park"]);
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("a seek waits for every stopped flight that still settles, one a newer flight replaced included", async () => {
  const order: string[] = [];
  const frame = gate();
  let previews = 0;
  const controller = build({
    map: settlingMap(order, frame, {
      // A preview that lets go of the camera as soon as it is stopped.
      previewPoses: async (_poses, options) => {
        previews += 1;
        await new Promise<void>((resolve) => {
          options.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        order.push("restore");
      },
    }),
  });
  controller.setRoute(route());

  const { recording } = await recordUntilFirstFrame(controller);
  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(previews).toBe(1);
  });
  const seeking = controller.seek(0.5);
  await turn();
  // The preview has let go, and the record it replaced still holds its frame.
  expect(order).toEqual(["restore"]);
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(await flying).toEqual({ ok: false, reason: "aborted" });
  expect(order).toEqual(["restore", "restore", "park"]);
});

test("a seek that fails in place of the one that stopped a record leaves the status on idle", async () => {
  // The first seek stops the record and is overtaken before it parks, so the status the record
  // left is the second seek's to settle: no run is held to land it on idle.
  const error = new Error("the map was removed");
  const order: string[] = [];
  const frame = gate();
  const controller = build({
    map: settlingMap(order, frame, {
      jumpToPose: () => {
        throw error;
      },
    }),
  });
  controller.setRoute(route());

  const { recording } = await recordUntilFirstFrame(controller);
  const first = controller.seek(0.25);
  await turn();
  const second = controller.seek(0.5);
  await turn();
  frame.open();

  expect(await first).toEqual({ ok: false, reason: "aborted" });
  expect(await second).toEqual({ error, ok: false, reason: "failed" });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a seek leaves the status parked at the fraction it landed on, which no flight under way reads as", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  const kinds: string[] = [];
  controller.subscribe(() => kinds.push(controller.getSnapshot().status.kind));

  expect(await controller.seek(1.5)).toEqual({ ok: true });

  // Clamped to the flight's end, and stated as a rest: the camera flies nowhere from here.
  expect(controller.getSnapshot().status).toEqual({ fraction: 1, kind: "parked" });
  expect(kinds).not.toContain("previewing");
});

/** A route a long way from {@link route}, so a pose over one is told from a pose over the other. */
const farRoute = (points = 40): RouteGeometry => ({
  elevations: Array.from({ length: points }, (_value, index) => 1000 + index * 10),
  line: Array.from({ length: points }, (_value, index) => [
    16.8 + index * 1e-3,
    55.8 + index * 1e-3,
  ]),
});

test("a seek parks on the route set while it waits for a stopped flight to let go of the camera", async () => {
  const order: string[] = [];
  const frame = gate();
  const jumps: RecordingCamera[] = [];
  const controller = build({
    map: settlingMap(order, frame, {
      jumpToPose: (pose) => {
        jumps.push(pose);
      },
    }),
  });
  controller.setRoute(route());

  const { recording } = await recordUntilFirstFrame(controller);
  const seeking = controller.seek(0.5);
  await turn();
  controller.setRoute(farRoute());
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  // One park, over the route the engine holds as the camera lands.
  expect(jumps).toHaveLength(1);
  expect(jumps[0]?.center[0]).toBeGreaterThan(16);
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("a seek parks on the plan set while it waits for a stopped flight to let go of the camera", async () => {
  const order: string[] = [];
  const frame = gate();
  const jumps: RecordingCamera[] = [];
  const planner = synchronousCameraPlanner();
  const resolvedPlans: CameraPlan[] = [];
  const controller = build({
    map: settlingMap(order, frame, {
      jumpToPose: (pose) => {
        jumps.push(pose);
      },
    }),
    planner: {
      ...planner,
      resolveTrack: (flown, ...rest) => {
        resolvedPlans.push(flown);

        return planner.resolveTrack(flown, ...rest);
      },
    },
  });
  controller.setRoute(route());

  const { recording } = await recordUntilFirstFrame(controller);
  const seeking = controller.seek(0.5);
  await turn();
  const longer = { ...plan(), targetDurationMs: 40_000 };
  controller.setPlan(longer);
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  await recording;
  // The pose parked on is resolved from the plan the engine holds as the camera lands.
  expect(jumps).toHaveLength(1);
  expect(resolvedPlans.at(-1)?.targetDurationMs).toBe(40_000);
});

test.each(["preview", "record", "seek"] as const)(
  "a %s under a subscriber that throws on every change keeps its own outcome",
  async (command) => {
    const error = new Error("a subscriber threw");
    const surfaced = surfacedFaults();
    const rig = harness();
    const controller = build({ map: rig.map });
    controller.setRoute(route());
    const told = vi.fn();
    controller.subscribe(() => {
      throw error;
    });
    controller.subscribe(told);

    const settled = await (command === "seek" ? controller.seek(0.5) : controller[command]()).then(
      (outcome) => ({ outcome }),
      (rejection: unknown) => ({ rejection }),
    );

    // The fault is the subscribing program's. Answered as `failed`, it would read as the flight
    // failing, on a flight that flew.
    expect(settled).toMatchObject({ outcome: { ok: true } });
    // Every change reached the subscriber after the one that threw, and each throw reached the
    // runtime as an uncaught error of its own.
    expect(told.mock.calls.length).toBeGreaterThan(0);
    expect(surfaced).toHaveLength(told.mock.calls.length);
    for (const task of surfaced) {
      expect(task).toThrow(error);
    }
  },
);

test("a setter under a subscriber that throws replaces the snapshot, tells the rest and throws nothing", () => {
  const error = new Error("a subscriber threw");
  const surfaced = surfacedFaults();
  const controller = build({ map: harness().map });
  const told = vi.fn();
  controller.subscribe(() => {
    throw error;
  });
  controller.subscribe(told);

  expect(() => controller.setRoute(route())).not.toThrow();
  expect(() => controller.setProfile({ enabled: true })).not.toThrow();

  expect(controller.getSnapshot().route).not.toBeNull();
  expect(told).toHaveBeenCalledTimes(2);
  expect(surfaced).toHaveLength(2);
  expect(surfaced[0]).toThrow(error);
});

test("a subscriber that throws `undefined` is still reported", () => {
  const surfaced = surfacedFaults();
  const controller = build({ map: harness().map });
  controller.subscribe(() => {
    throw undefined;
  });

  controller.setRoute(route());

  expect(surfaced).toHaveLength(1);
});

test("a subscriber that throws as a finished flight lands on idle leaves it its outcome, and the next one is told", async () => {
  const error = new Error("a subscriber threw");
  const surfaced = surfacedFaults();
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  const seen: string[] = [];
  controller.subscribe(() => {
    if (controller.getSnapshot().status.kind === "idle") {
      throw error;
    }
  });
  controller.subscribe(() => {
    seen.push(controller.getSnapshot().status.kind);
  });

  const settled = await controller.record().then(
    (outcome) => ({ outcome }),
    (rejection: unknown) => ({ rejection }),
  );

  expect(settled).toMatchObject({ outcome: { ok: true } });
  expect(surfaced).toHaveLength(1);
  expect(surfaced[0]).toThrow(error);
  // The subscriber after the one that threw heard the idle, and the recording made is kept.
  expect(seen.at(-1)).toBe("idle");
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  expect(controller.recording).not.toBeNull();
});

test("a seek that stopped a flight parks and answers ok, under a subscriber that throws on every change", async () => {
  const error = new Error("a subscriber threw");
  const surfaced = surfacedFaults();
  const rig = harness({
    onPreview: (_report, signal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(rig.previews).toHaveLength(1);
  });
  controller.subscribe(() => {
    throw error;
  });

  const settled = await controller.seek(0.25).then(
    (outcome) => ({ outcome }),
    (rejection: unknown) => ({ rejection }),
  );

  expect(settled).toEqual({ outcome: { ok: true } });
  expect(await flying).toEqual({ ok: false, reason: "aborted" });
  // The camera is parked, and the status says where.
  expect(rig.jumps).toHaveLength(1);
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.25, kind: "parked" });
  expect(surfaced.length).toBeGreaterThan(0);
  expect(surfaced[0]).toThrow(error);
});

test("a seek whose map threw after it stopped a flight answers that error, whatever a subscriber throws at the idle", async () => {
  const error = new Error("the map was removed");
  const surfaced = surfacedFaults();
  const rig = harness({
    onPreview: (_report, signal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  const controller = build({
    map: {
      ...rig.map,
      jumpToPose: () => {
        throw error;
      },
    },
  });
  controller.setRoute(route());

  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(rig.previews).toHaveLength(1);
  });
  controller.subscribe(() => {
    if (controller.getSnapshot().status.kind === "idle") {
      throw new Error("a subscriber threw");
    }
  });

  const settled = await controller.seek(0.25).then(
    (outcome) => ({ outcome }),
    (rejection: unknown) => ({ rejection }),
  );

  expect(settled).toEqual({ outcome: { error, ok: false, reason: "failed" } });
  expect(await flying).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  // What the subscriber threw at the idle went to the runtime, apart from the seek's answer.
  expect(surfaced).toHaveLength(1);
});

test("a plan set during a record's flight warm leaves the record on the plan it began with", async () => {
  const reached = gate();
  const warm = gate();
  let sweeps = 0;
  const rig = harness({
    onWarm: () => {
      sweeps += 1;
      reached.open();

      return sweeps === 1 ? warm.wait : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());
  const began = controller.getSnapshot().plan;
  const longer: CameraPlan = { ...began, targetDurationMs: began.targetDurationMs * 2 };

  const first = controller.record();
  await reached.wait;
  controller.setPlan(longer);
  warm.open();
  await first;

  controller.setPlan(began);
  await controller.record();
  controller.setPlan(longer);
  await controller.record();

  const [whileEdited, restored, edited] = rig.records;
  // The first record flew the plan it began with, and the one after it is served those poses.
  expect(restored?.poses).toBe(whileEdited?.poses);
  // The longer plan resolves to its own, longer flight.
  expect(edited?.poses.length).toBeGreaterThan(restored?.poses.length ?? 0);
});

test("a record passes the mark on only when the host stated it", async () => {
  const marks: (boolean | undefined)[] = [];
  const rig = harness();
  const spy = (): VideoFlightMap => ({
    ...rig.map,
    recordPoses: async (poses, output, options) => {
      marks.push(options.watermark);

      return rig.map.recordPoses(poses, output, options);
    },
  });

  const unstated = build({ map: spy() });
  unstated.setRoute(route());
  await unstated.record();

  const off = build({ map: spy(), watermark: false });
  off.setRoute(route());
  await off.record();

  const on = build({ map: spy(), watermark: true });
  on.setRoute(route());
  await on.record();

  expect(marks).toEqual([undefined, false, true]);
});

test("a record reads the mark setWatermark last stated, a record in its warm-up included", async () => {
  const marks: (boolean | undefined)[] = [];
  const warm = gate();
  const rig = harness({ onWarm: () => warm.wait });
  const controller = build({
    map: {
      ...rig.map,
      recordPoses: async (poses, output, options) => {
        marks.push(options.watermark);

        return rig.map.recordPoses(poses, output, options);
      },
    },
    watermark: true,
  });
  controller.setRoute(route());

  const warming = controller.record();
  controller.setWatermark(false);
  warm.open();
  expect((await warming).ok).toBe(true);
  controller.setWatermark(undefined);
  expect((await controller.record()).ok).toBe(true);

  expect(marks).toEqual([false, undefined]);
});

test("a record that swept for itself asks the map not to warm again, and one from the cache does not", async () => {
  // The record's own sweep has just loaded every viewport the capture crosses: a second pass in
  // the recorder is one more visible sweep before the first frame. Poses from the cache were
  // swept by nobody this time, so the recorder warms them.
  const warmed: (boolean | undefined)[] = [];
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      recordPoses: async (poses, output, options) => {
        warmed.push(options.warmed);

        return rig.map.recordPoses(poses, output, options);
      },
    },
  });
  controller.setRoute(route());

  await controller.record();
  await controller.record();

  expect(warmed).toEqual([true, undefined]);
});

/**
 * clearancePlanner answers the sweep's sampler-free track as is, and the record's sampled one
 * through `clear`, which stands in for the clearance pass over a mountain.
 */
const clearancePlanner = (clear: (pose: RecordingCamera, index: number) => RecordingCamera) => {
  const track = synchronousCameraPlanner().resolveTrack(plan(), route());

  return {
    resolveSamples: () => [],
    resolveTrack: (
      _plan: CameraPlan,
      _route: RouteGeometry,
      sampler?: (lngLat: [number, number]) => number | null,
    ) => (sampler === undefined ? track : track.map(clear)),
  };
};

test.each([
  [
    "widened its zoom",
    (pose: RecordingCamera): RecordingCamera => ({ ...pose, zoom: pose.zoom - 1 }),
  ],
  [
    "lowered its pitch",
    (pose: RecordingCamera): RecordingCamera => ({ ...pose, pitch: pose.pitch - 10 }),
  ],
])(
  "a record whose clearance %s on a frame lets the recorder warm what it captures",
  async (_label, adjust) => {
    // The sweep runs over the sampler-free track. A frame the clearance pass widened or tilted shows
    // ground the sweep never framed, so the recorder warms the poses it captures.
    const warmed: (boolean | undefined)[] = [];
    const rig = harness();
    const controller = build({
      map: {
        ...rig.map,
        recordPoses: async (poses, output, options) => {
          warmed.push(options.warmed);

          return rig.map.recordPoses(poses, output, options);
        },
      },
      planner: clearancePlanner((pose, index) => (index === 3 ? adjust(pose) : pose)),
    });
    controller.setRoute(route());

    expect(await controller.record()).toMatchObject({ ok: true });

    expect(rig.warms).toHaveLength(1);
    expect(warmed).toEqual([undefined]);
  },
);

test("a record whose clearance moved no frame captures the viewports its sweep framed", async () => {
  const warmed: (boolean | undefined)[] = [];
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      recordPoses: async (poses, output, options) => {
        warmed.push(options.warmed);

        return rig.map.recordPoses(poses, output, options);
      },
    },
    // A copy of every pose, so the record is told by what each frame shows and not by identity.
    planner: clearancePlanner((pose) => ({ ...pose, center: [...pose.center] })),
  });
  controller.setRoute(route());

  expect(await controller.record()).toMatchObject({ ok: true });

  expect(warmed).toEqual([true]);
});

test("a record the map could not start is told apart from one that was cancelled", async () => {
  // No recorder wired to the map, no drawing buffer to read, a canvas too small to film: nothing
  // can record here, which is an answer a caller puts in other words than a cancel.
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      recordPoses: async () => ({
        blob: null,
        cancelled: true,
        extension: "mp4",
        reason: "unavailable" as const,
      }),
    },
  });
  controller.setRoute(route());

  expect(await controller.record()).toEqual({ ok: false, reason: "unavailable" });
  expect(controller.recording).toBeNull();
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a seek to a fraction that is no number answers failed and parks no camera", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const outcome = await controller.seek(Number.NaN);

  expect(outcome).toMatchObject({ ok: false, reason: "failed" });
  const error = outcome.ok || outcome.reason !== "failed" ? null : outcome.error;
  expect(error).toBeInstanceOf(MountayaElementsError);
  expect(error?.message).toBe(
    "VideoFlightEngine: seek's fraction is NaN; pass a number, which is held between 0 and 1.",
  );
  expect(rig.prewarms).toBe(0);
  expect(rig.jumps).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a seek to an infinite fraction parks on an end, on a flight of one frame too", async () => {
  const rig = harness();
  const pose: RecordingCamera = { bearing: 0, center: [6.8, 45.8], pitch: 60, zoom: 12 };
  const controller = build({
    map: rig.map,
    planner: { resolveSamples: () => [], resolveTrack: () => [pose] },
  });
  controller.setRoute(route());

  expect(await controller.seek(Number.POSITIVE_INFINITY)).toEqual({ ok: true });
  expect(rig.jumps).toEqual([pose]);
  expect(controller.getSnapshot().status).toEqual({ fraction: 1, kind: "parked" });
});

test("a route of one point is no route: no flight warms, flies, captures or parks over it", async () => {
  // A line needs two vertices to have a direction, and a box around one point frames nothing.
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute({ elevations: [1_000], line: [[6.8, 45.8]] });

  expect(await controller.preview()).toEqual({ ok: false, reason: "no-route" });
  expect(await controller.record()).toEqual({ ok: false, reason: "no-route" });
  expect(await controller.seek(0.5)).toEqual({ ok: false, reason: "no-route" });
  expect(rig.prewarms).toBe(0);
  expect(rig.warms).toHaveLength(0);
  expect(rig.previews).toHaveLength(0);
  expect(rig.records).toHaveLength(0);
  expect(rig.jumps).toHaveLength(0);
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a disposed engine keeps the snapshot it showed, a flight in progress included", async () => {
  // Nothing is announced after a dispose, so nothing a reader holds changes under it: the status
  // of the flight the dispose stopped stands, and so does every other member.
  const flying = gate();
  const rig = harness({
    onPreview: async (_report, signal) => {
      flying.open();
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const preview = controller.preview();
  await flying.wait;
  const shown = controller.getSnapshot();
  controller.dispose();

  expect(await preview).toEqual({ ok: false, reason: "aborted" });
  controller.abort();
  controller.setActivityGlyph("https://example.test/ski.svg");

  expect(controller.getSnapshot()).toBe(shown);
  expect(shown.status).toEqual({ fraction: 0, kind: "previewing" });
});

test("a route edited in place and handed over again is another route: it warms and resolves again", async () => {
  // A track that grows by a push is one object with new content, and the terrain under what it
  // gained was never warmed.
  const rig = harness();
  const controller = build({ map: rig.map });
  const grown = route();
  controller.setRoute(grown);
  await controller.preview();

  grown.line.push([6.95, 45.95], [7, 46]);
  grown.elevations?.push(1_900, 2_000);
  controller.setRoute(grown);
  await controller.preview();

  expect(rig.prewarms).toBe(2);
  expect(rig.previews[1]?.poses).not.toBe(rig.previews[0]?.poses);
});

test("a route edited in place is read again as the next flight begins, with no second setRoute", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  const grown = route();
  controller.setRoute(grown);
  await controller.preview();
  const sweepsBefore = rig.warms.length;

  grown.line.push([6.95, 45.95], [7, 46]);
  grown.elevations?.push(1_900, 2_000);
  await controller.preview();

  expect(rig.prewarms).toBe(2);
  expect(rig.warms.length).toBe(sweepsBefore + 1);
  expect(rig.previews[1]?.poses).not.toBe(rig.previews[0]?.poses);

  // A seek and a record read it the same way, and a flight over the route as it stands reads no
  // difference: the warms are kept.
  grown.line[0] = [6.79, 45.79];
  await controller.seek(0.5);
  expect(rig.prewarms).toBe(3);

  grown.elevations?.splice(0, 1, 990);
  await controller.record();
  expect(rig.prewarms).toBe(4);

  await controller.preview();
  expect(rig.prewarms).toBe(4);
});

test("a route holding what is no number is compared as it is, and keeps its warms while it stands", async () => {
  // A route read back from JSON can hold a null elevation or leave a vertex out. No flight is
  // promised over it, and setting it or asking for a flight over it throws nothing of its own:
  // while it stands unchanged it is the same route, so its terrain is warmed once.
  const rig = harness();
  const controller = build({ map: rig.map });
  const stored: RouteGeometry = { ...route(), elevations: [1_000, null as never, 1_020] };
  controller.setRoute(stored);
  await controller.preview();
  await controller.preview();
  controller.setRoute(stored);
  await controller.seek(0.5);

  expect(rig.prewarms).toBe(1);

  const sparse: RouteGeometry = { line: [[6.8, 45.8], undefined as never, [6.9, 45.9]] };
  expect(() => controller.setRoute(sparse)).not.toThrow();
  expect(() => controller.setRoute(sparse)).not.toThrow();
});

/** untilAborted settles once a signal aborts, and never before: a sweep that ends on its signal. */
const untilAborted = (signal: AbortSignal | undefined): Promise<void> =>
  new Promise<void>((resolve) => {
    signal?.addEventListener("abort", () => resolve(), { once: true });
  });

test("a record ends the flight warm a seek left sweeping, and sweeps for itself", async () => {
  // Two sweeps would fight for the camera, and a record's own runs under its signal.
  const signals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      signals.push(signal);

      return signals.length === 1 ? untilAborted(signal) : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await vi.waitFor(() => {
    expect(signals).toHaveLength(1);
  });
  expect(signals[0]?.aborted).toBe(false);

  const recording = controller.record();
  expect(signals[0]?.aborted).toBe(true);

  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  expect((await recording).ok).toBe(true);
});

test("another route ends the flight warm still sweeping the one before it", async () => {
  const signals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      signals.push(signal);

      return signals.length === 1 ? untilAborted(signal) : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await vi.waitFor(() => {
    expect(signals).toHaveLength(1);
  });
  expect(signals[0]?.aborted).toBe(false);

  controller.setRoute(route(30));
  expect(signals[0]?.aborted).toBe(true);
  await seeking;
});

test("a sweep an abort cut short is not taken for a finished warm once it has settled", async () => {
  // A map ends its sweep on the signal by resolving, so the warm settles cleanly and covered
  // part of the flight alone: the next flight sweeps again.
  const signals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      signals.push(signal);

      return signals.length === 1 ? untilAborted(signal) : Promise.resolve();
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await vi.waitFor(() => {
    expect(signals).toHaveLength(1);
  });
  controller.abort();
  expect(await seeking).toEqual({ ok: false, reason: "aborted" });
  await turn();

  expect(await controller.preview()).toEqual({ ok: true });
  expect(rig.warms).toHaveLength(2);
});

test("progress a preview reports after an abort, before its map call settles, is dropped", async () => {
  // Nothing parks the camera after an abort, so nothing overwrites a late frame: the guard on
  // the run is all that keeps the status on idle.
  const release = gate();
  let late: ((progress: VideoProgress) => void) | undefined;
  const rig = harness({
    onPreview: async (report) => {
      late = report;
      await release.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const flying = controller.preview();
  await vi.waitFor(() => {
    expect(late).toBeDefined();
  });
  controller.abort();
  late?.({ fraction: 0.9, phase: "recording" });

  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  release.open();
  expect(await flying).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test.each([
  ["undefined", undefined],
  ["a string", "0.5"],
  ["null", null],
])(
  "a seek to %s, which only a JavaScript caller can pass, answers failed and states no fraction",
  async (_label, fraction) => {
    const rig = harness();
    const controller = build({ map: rig.map });
    controller.setRoute(route());

    const outcome = await controller.seek(fraction as never);

    expect(outcome).toMatchObject({ ok: false, reason: "failed" });
    const error = outcome.ok || outcome.reason !== "failed" ? null : outcome.error;
    expect(error).toBeInstanceOf(MountayaElementsError);
    expect(error?.message).toBe(
      `VideoFlightEngine: seek's fraction is ${String(fraction)}; pass a number, which is held between 0 and 1.`,
    );
    expect(rig.jumps).toHaveLength(0);
    expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  },
);

test.each([
  ["output", { output: undefined }],
  ["output", { output: null }],
  ["shots", { shots: undefined }],
  ["shots", { shots: "none" }],
  ["shots[0]", { shots: [null] }],
  ["shots[1]", { shots: [...plan().shots.slice(0, 1), "summit"] }],
])(
  "a plan read back with no %s is refused by name, in the package's own family: %o",
  (member, patch) => {
    // A plan read from storage is one the compiler never saw, and a member read off a missing
    // `output` or `shots` is a TypeError from the constructor.
    const stored: CameraPlan = Object.assign(plan(), patch);
    const refused = (): VideoFlightEngine => new VideoFlightEngine({ plan: stored });

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow(`VideoFlightEngine: plan.${member} is `);

    const controller = build();
    const held = controller.getSnapshot().plan;

    expect(() => controller.setPlan(stored)).toThrow(`VideoFlightEngine: plan.${member} is `);
    expect(controller.getSnapshot().plan).toBe(held);
  },
);

test.each([
  ["at", Number.NaN, "a finite progress along the route, from 0 to 1"],
  ["speedScale", 0, "a finite number above 0"],
  ["speedScale", Number.NaN, "a finite number above 0"],
  ["pitchDeg", Number.POSITIVE_INFINITY, "a finite number of degrees"],
  ["zoom", Number.NaN, "a finite zoom level"],
  ["bearingDeg", Number.NaN, "a finite number of degrees, or omit it"],
  ["holdMs", -1, "a finite number of milliseconds, 0 or more"],
] as const)(
  "a stored plan whose shot states a %s of %s is refused by the rule createCameraPlan refuses it by",
  (member, value, expected) => {
    // A plan read back from storage is one `createCameraPlan` never saw. Taken as it is, a
    // progress of NaN or a speed scale of zero resolves to a flight of NaN poses.
    const [first, ...rest] = plan().shots;
    const stored: CameraPlan = {
      ...plan(),
      shots: [{ ...(first as CameraShot), [member]: value }, ...rest],
    };
    const refused = (): VideoFlightEngine => new VideoFlightEngine({ plan: stored });

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow(
      `VideoFlightEngine: plan.shots[0].${member} is ${String(value)}; pass ${expected}.`,
    );
    // One rule, two callers: the builder refuses the same shot in the same words.
    expect(() => createCameraPlan({ mode: stored.mode, shots: stored.shots })).toThrow(
      `createCameraPlan: shots[0].${member} is ${String(value)}; pass ${expected}.`,
    );

    const controller = build();
    const held = controller.getSnapshot().plan;

    expect(() => controller.setPlan(stored)).toThrow(MountayaElementsError);
    expect(controller.getSnapshot().plan).toBe(held);
  },
);

test("a plan the engine refuses is refused by refuseUnplannablePlan, named for its caller", () => {
  const stored: CameraPlan = { ...plan(), targetDurationMs: 0 };

  expect(() => refuseUnplannablePlan("VideoFlightEngine", stored, "plan")).toThrow(
    "VideoFlightEngine: plan.targetDurationMs is 0; pass a finite number of milliseconds above 0.",
  );
  expect(() => new VideoFlightEngine({ plan: stored })).toThrow(
    "VideoFlightEngine: plan.targetDurationMs is 0; pass a finite number of milliseconds above 0.",
  );
  expect(() => refuseUnplannablePlan("VideoFlightEngine", plan(), "plan")).not.toThrow();
});

test.each([
  [
    { output: "mp4" },
    "plan.output is mp4; pass the output a plan records to, as createCameraPlan builds one.",
  ],
  [
    { shots: "none" },
    "plan.shots is none; pass the plan's shots as an array, as createCameraPlan builds one.",
  ],
  [
    { shots: [null] },
    "plan.shots[0] is null; pass a shot, an object that states at, pitchDeg and zoom over defaultCameraShot.",
  ],
])(
  "a stored plan holding %o is refused in the words for a plan handed over whole",
  (patch, sentence) => {
    // The engine is handed a plan whole and has no default to offer for a part of it, so a
    // container that is missing is answered with the builder that states one.
    const stored: CameraPlan = Object.assign(plan(), patch);

    expect(() => refuseUnplannablePlan("VideoFlightEngine", stored, "plan")).toThrow(
      `VideoFlightEngine: ${sentence}`,
    );
    expect(() => new VideoFlightEngine({ plan: stored })).toThrow(MountayaElementsError);
    expect(() => new VideoFlightEngine({ plan: stored })).toThrow(`VideoFlightEngine: ${sentence}`);
  },
);

test.each([
  ["null", null],
  ["undefined", undefined],
  ["a list", []],
])(
  "a stored plan that is %s is refused by name, before a member is read off it",
  (shown, stored) => {
    // A key never written reads back as null, and JSON.parse answers it as it is. Applied
    // unchecked, as a caller the compiler does not hold writes it.
    const sentence = `VideoFlightEngine: plan is ${shown}; pass a plan, as createCameraPlan builds one.`;
    const built = (): unknown => Reflect.construct(VideoFlightEngine, [{ plan: stored }]);

    expect(built).toThrow(MountayaElementsError);
    expect(built).toThrow(sentence);

    const controller = build();
    const held = controller.getSnapshot().plan;
    const replaced = (): unknown => Reflect.apply(controller.setPlan, controller, [stored]);

    expect(replaced).toThrow(MountayaElementsError);
    expect(replaced).toThrow(sentence);
    expect(controller.getSnapshot().plan).toBe(held);
  },
);

test("the terrain warm frames a route across the antimeridian the short way round", async () => {
  // Written 179.95 then -179.95, the route is a tenth of a degree long, and a box of its
  // longitudes as written is the whole world's width: a warm that frames it settles no tile the
  // flight crosses.
  const boxes: number[][] = [];
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      prewarmTerrain: async (bounds) => {
        boxes.push([...bounds]);
      },
    },
  });
  controller.setRoute({
    line: [
      [179.95, 45],
      [-179.95, 45.01],
    ],
  });

  expect(await controller.preview()).toEqual({ ok: true });
  expect(boxes).toHaveLength(1);
  const [west = Number.NaN, south, east = Number.NaN, north] = boxes[0] ?? [];
  expect(west).toBeCloseTo(179.95, 9);
  expect(east).toBeCloseTo(180.05, 9);
  expect([south, north]).toEqual([45, 45.01]);
});

/** A preview a double holds in the air: what it was handed, and the progress it reports. */
interface HeldPreview {
  readonly durationMs: number | undefined;
  readonly markers: number;
  readonly poses: readonly RecordingCamera[];
}

/**
 * A map whose preview reports `fraction` and then holds the camera until its signal aborts, so a
 * pause lands on a flight in the air. Every preview it is handed is in `held`, in order.
 */
const pausableMap = (
  fraction: number,
): {
  readonly flying: () => Promise<void>;
  readonly held: HeldPreview[];
  readonly map: VideoFlightMap;
} => {
  const held: HeldPreview[] = [];
  let reached = gate();

  return {
    flying: async () => {
      await reached.wait;
      reached = gate();
    },
    held,
    map: {
      ...harness().map,
      previewPoses: async (poses, options) => {
        held.push({
          durationMs: options.planDurationMs,
          markers: options.markers?.length ?? 0,
          poses,
        });
        options.onProgress?.({ fraction, phase: "recording" });
        reached.open();
        await new Promise<void>((resolve) => {
          options.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      },
    },
  };
};

test("a play after a pause flies on from the frame the pause stopped at, over the rest of the flight's length", async () => {
  const { flying, held, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const first = controller.preview();
  await flying();
  controller.pause();

  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  expect(await first).toEqual({ ok: false, reason: "aborted" });

  const statuses: string[] = [];
  controller.subscribe(() => {
    const status = controller.getSnapshot().status;
    statuses.push(status.kind === "idle" ? "idle" : `${status.kind}:${status.fraction}`);
  });
  const second = controller.play();
  await flying();

  const [whole, rest] = held;
  const last = (whole?.poses.length ?? 0) - 1;
  const from = Math.round(0.5 * last);
  expect(rest?.poses).toEqual(whole?.poses.slice(from));
  expect(rest?.markers).toBe((whole?.markers ?? 0) - from);
  expect(rest?.durationMs).toBeCloseTo((whole?.durationMs ?? 0) * (1 - from / last), 6);
  // The scrubber reads the flight from where it starts, and the double's half of the rest is
  // three quarters of the whole.
  expect(statuses[0]).toBe(`previewing:${from / last}`);
  expect(statuses[1]).toBe(`previewing:${from / last + 0.5 * (1 - from / last)}`);

  controller.stop();
  expect(await second).toEqual({ ok: false, reason: "aborted" });
});

/**
 * flyAndStop starts a flight, waits until it is in the air, stops it and answers what it settled
 * on, for a case that reads what the map was handed.
 */
const flyAndStop = async (
  controller: VideoFlightEngine,
  flying: () => Promise<void>,
  start: () => Promise<VideoFlightOutcome>,
): Promise<VideoFlightOutcome> => {
  const flight = start();
  await flying();
  controller.stop();

  return flight;
};

test("a play over a parked camera flies on from the frame the seek parked on", async () => {
  const { flying, held, map } = pausableMap(0);
  const controller = build({ map });
  controller.setRoute(route());

  expect(await controller.seek(0.5)).toEqual({ ok: true });
  await flyAndStop(controller, flying, () => controller.play());
  await flyAndStop(controller, flying, () => controller.preview());

  const [rest, whole] = held;
  const all = whole?.poses ?? [];
  expect(rest?.poses).toEqual(all.slice(Math.round(0.5 * (all.length - 1))));
});

test("a preview after a pause flies from the first frame", async () => {
  const { flying, held, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const first = controller.preview();
  await flying();
  controller.pause();
  await first;
  await flyAndStop(controller, flying, () => controller.preview());

  expect(held[1]?.poses).toEqual(held[0]?.poses);
});

test("a play with nothing past the frame it would start on flies the plan from its first", async () => {
  const { flying, held, map } = pausableMap(0);
  const controller = build({ map });
  controller.setRoute(route());

  expect(await controller.seek(1)).toEqual({ ok: true });
  await flyAndStop(controller, flying, () => controller.play());
  await flyAndStop(controller, flying, () => controller.preview());

  expect(held[0]?.poses).toEqual(held[1]?.poses);
});

test("a stop forgets a paused flight, so the next play flies from the first frame", async () => {
  const { flying, held, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const first = controller.preview();
  await flying();
  controller.pause();
  await first;
  expect(controller.stop()).toBeNull();
  await flyAndStop(controller, flying, () => controller.play());

  expect(held[1]?.poses).toEqual(held[0]?.poses);
});

test("a pause during the warm-up keeps the frame a pause before it stopped the flight at", async () => {
  // Nothing of the second flight flew, so the frame the first one reached is still where a play
  // flies on from.
  const { flying, held, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const first = controller.preview();
  await flying();
  controller.pause();
  await first;

  // A play is in its warm-up until its first await, so a pause made in the same turn stops it
  // there.
  const warming = controller.play();
  controller.pause();
  expect(await warming).toEqual({ ok: false, reason: "aborted" });
  await flyAndStop(controller, flying, () => controller.play());

  const [whole, rest] = held;
  const last = (whole?.poses.length ?? 0) - 1;
  expect(held).toHaveLength(2);
  expect(rest?.poses).toEqual(whole?.poses.slice(Math.round(0.5 * last)));
});

test("a pause during the warm-up of a preview that replaced one in the air keeps no frame", async () => {
  // The restart keeps the status the flight it replaced left until it flies, and a preview forgets
  // a paused flight: a play after the pause flies from the first frame.
  const { flying, held, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const first = controller.preview();
  await flying();
  const restart = controller.preview();
  controller.pause();
  expect(await restart).toEqual({ ok: false, reason: "aborted" });
  expect(await first).toEqual({ ok: false, reason: "aborted" });
  await flyAndStop(controller, flying, () => controller.play());

  expect(held).toHaveLength(2);
  expect(held[1]?.poses).toEqual(held[0]?.poses);
});

test("a route set during the warm-up of a preview that replaced one in the air is the one it flies", async () => {
  const { flying, held, map } = pausableMap(0);
  const controller = build({ map });
  controller.setRoute(route());

  const first = controller.preview();
  await flying();
  const restart = controller.preview();
  controller.setRoute(farRoute());
  const settled = await Promise.race([restart, flying().then(() => "flying" as const)]);

  expect(settled).toBe("flying");
  expect(await first).toEqual({ ok: false, reason: "aborted" });
  expect(held[1]?.poses).not.toEqual(held[0]?.poses);
  controller.stop();
  expect(await restart).toEqual({ ok: false, reason: "aborted" });
});

test("stop answers which run it stopped", async () => {
  const { flying, map } = pausableMap(0);
  const recordGate = gate();
  const controller = build({
    map: {
      ...map,
      recordPoses: async (_poses, _output, options) => {
        options.onProgress?.({ fraction: 0, phase: "recording" });
        recordGate.open();
        await new Promise<void>((resolve) => {
          options.signal.addEventListener("abort", () => resolve(), { once: true });
        });

        return { blob: null, cancelled: true, extension: "mp4" };
      },
    },
  });
  controller.setRoute(route());

  expect(controller.stop()).toBeNull();

  const previewing = controller.preview();
  await flying();
  expect(controller.stop()).toBe("preview");
  expect(await previewing).toEqual({ ok: false, reason: "aborted" });

  const warming = controller.preview();
  expect(controller.stop()).toBe("preview");
  expect(await warming).toEqual({ ok: false, reason: "aborted" });

  const recording = controller.record();
  await recordGate.wait;
  expect(controller.stop()).toBe("record");
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a pause leaves a seek still warming to park, and the flight warm it waits on to finish", async () => {
  // A surface pauses after every seek: a pause that took the seek's camera, or ended its sweep,
  // would leave the scrubber's frame unparked and a cold route cold.
  const warm = gate();
  const warmSignals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      warmSignals.push(signal);

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const seeking = controller.seek(0.5);
  await vi.waitFor(() => {
    expect(rig.warms).toHaveLength(1);
  });
  controller.pause();
  warm.open();

  expect(await seeking).toEqual({ ok: true });
  expect(warmSignals[0]?.aborted).toBe(false);
  expect(rig.jumps).toHaveLength(1);
  expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("a stop ends a flight warm that only a stopped preview waits on", async () => {
  const warm = gate();
  const warmSignals: (AbortSignal | undefined)[] = [];
  const rig = harness({
    onWarm: (signal) => {
      warmSignals.push(signal);

      return warm.wait;
    },
  });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const previewing = controller.preview();
  await vi.waitFor(() => {
    expect(rig.warms).toHaveLength(1);
  });
  controller.stop();

  expect(warmSignals[0]?.aborted).toBe(true);
  warm.open();
  expect(await previewing).toEqual({ ok: false, reason: "aborted" });
});

test("a pause lands a parked camera on idle", async () => {
  const rig = harness();
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  await controller.seek(0.5);
  controller.pause();

  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a route set while a preview warms the terrain is warmed and swept before it is flown", async () => {
  // The clearance pass reads the DEM through the live map, so poses resolved over a route whose
  // terrain was never warmed are planned through whatever peak the cold DEM reads as nothing.
  const warm = gate();
  const bounds: number[][] = [];
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      prewarmTerrain: (box) => {
        bounds.push([...box]);

        return bounds.length === 1 ? warm.wait : Promise.resolve();
      },
    },
  });
  const other: RouteGeometry = { line: route().line.map(([lng, lat]) => [lng + 1, lat]) };
  controller.setRoute(route());

  const previewing = controller.preview();
  controller.setRoute(other);
  warm.open();

  expect(await previewing).toEqual({ ok: true });
  expect(bounds).toHaveLength(2);
  expect(bounds[1]?.[0]).toBeCloseTo(7.8, 9);
  // One sweep, of the route that arrived, and the preview flies it.
  expect(rig.warms).toHaveLength(1);
  expect(rig.warms[0]?.[0]?.center[0]).toBeGreaterThan(7.5);
  expect(rig.previews[0]?.poses[0]?.center[0]).toBeGreaterThan(7.5);
});

test("a route set while a seek warms the terrain is warmed before the seek sweeps and parks on it", async () => {
  const warm = gate();
  let prewarms = 0;
  const rig = harness();
  const controller = build({
    map: {
      ...rig.map,
      prewarmTerrain: () => {
        prewarms += 1;

        return prewarms === 1 ? warm.wait : Promise.resolve();
      },
    },
  });
  const other: RouteGeometry = { line: route().line.map(([lng, lat]) => [lng + 1, lat]) };
  controller.setRoute(route());

  const seeking = controller.seek(0);
  controller.setRoute(other);
  warm.open();

  expect(await seeking).toEqual({ ok: true });
  expect(prewarms).toBe(2);
  expect(rig.warms).toHaveLength(1);
  expect(rig.jumps[0]?.center[0]).toBeGreaterThan(7.5);
});

test("another route stops a preview flying the one before it, and the status says nothing flies", async () => {
  const { flying, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const previewing = controller.preview();
  await flying();
  controller.setRoute(route(41));

  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });
  expect(await previewing).toEqual({ ok: false, reason: "aborted" });
});

test("another route lands a parked camera on idle and forgets a paused flight", async () => {
  const { flying, held, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  await controller.seek(0.5);
  controller.setRoute(route(41));
  expect(controller.getSnapshot().status).toEqual({ kind: "idle" });

  const first = controller.preview();
  await flying();
  controller.pause();
  await first;
  controller.setRoute(route());
  await flyAndStop(controller, flying, () => controller.play());
  await flyAndStop(controller, flying, () => controller.preview());

  // The play flew the route that arrived from its first frame, as a preview of it does.
  expect(held[1]?.poses).toEqual(held[2]?.poses);
});

test("a route equal to the held one leaves a preview in the air", async () => {
  const { flying, map } = pausableMap(0.5);
  const controller = build({ map });
  controller.setRoute(route());

  const previewing = controller.preview();
  await flying();
  controller.setRoute(route());

  expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "previewing" });
  controller.stop();
  await previewing;
});

test("a record states it is preparing from the moment it opens, through the terrain warm", async () => {
  // The terrain warm can take seconds on a cold cache: a status that read idle through it would
  // read as a press that did nothing.
  const warm = gate();
  const rig = harness({ onPrewarm: () => warm.wait });
  const controller = build({ map: rig.map });
  controller.setRoute(route());

  const recording = controller.record();

  expect(controller.getSnapshot().status).toEqual({
    fraction: 0,
    kind: "recording",
    phase: "preparing",
  });
  warm.open();
  expect(await recording).toMatchObject({ ok: true });
});

test("a file the recorder finishes after its run was stopped is not kept", async () => {
  // A recorder a host supplies may finish a file after its signal aborted, and that file is of a
  // flight the caller asked to stop.
  const rig = harness();
  const finishing = gate();
  const controller = build({
    map: {
      ...rig.map,
      recordPoses: async (_poses, _output, options) => {
        finishing.open();
        await new Promise<void>((resolve) => {
          options.signal.addEventListener("abort", () => resolve(), { once: true });
        });

        return { blob: new Blob(["mp4"]), cancelled: false, extension: "mp4" };
      },
    },
  });
  controller.setRoute(route());

  const recording = controller.record();
  await finishing.wait;
  controller.stop();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(controller.recording).toBeNull();
});

test("a pause while a seek waits on the flight it stopped keeps no frame: a play flies on from the seek's", async () => {
  const held: (readonly RecordingCamera[])[] = [];
  const settle = gate();
  let reached = gate();
  const controller = build({
    map: {
      ...harness().map,
      previewPoses: async (poses, options) => {
        held.push(poses);
        options.onProgress?.({ fraction: 0.5, phase: "recording" });
        reached.open();
        await new Promise<void>((resolve) => {
          options.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        if (held.length === 1) {
          await settle.wait;
        }
      },
    },
  });
  controller.setRoute(route());

  const first = controller.preview();
  await reached.wait;
  const seeking = controller.seek(0.25);
  await vi.waitFor(() => {
    expect(controller.getSnapshot().status).toEqual({ fraction: 0.5, kind: "previewing" });
    expect(held).toHaveLength(1);
  });
  // The seek has stopped the flight and waits for it to give the camera back.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  controller.pause();
  settle.open();
  await first;
  expect(await seeking).toEqual({ ok: true });

  reached = gate();
  const playing = controller.play();
  await reached.wait;
  controller.stop();
  await playing;

  const whole = held[0] ?? [];
  expect(held[1]).toEqual(whole.slice(Math.round(0.25 * (whole.length - 1))));
});
