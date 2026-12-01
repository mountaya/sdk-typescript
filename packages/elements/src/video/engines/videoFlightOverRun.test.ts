// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { VideoFlightEngine, type VideoFlightMap } from "../../camera/engines/videoFlight.js";
import type { CameraPlan, RouteGeometry } from "../../camera/index.js";
import { cameraPlanGenerators } from "../../camera/index.js";
import type { MapEventEngine } from "../../compose/engines/events.js";
import type { RecordingCamera } from "../../editor/index.js";
import type { VideoEncoderHandle } from "../rules/videoEncoder.js";
import { type RecordingMap, recordPoses } from "../rules/videoRecorder.js";
import { VideoRunEngine } from "./videoRun.js";

/**
 * `VideoFlightEngine` over the shipped run engine, where `camera/engines/videoFlight.test.ts`
 * holds it over a double.
 *
 * A double answers what the test wrote it to answer, so it cannot show what the shipped loops do
 * around an abort: the recorder reports a frame after the abort that landed inside it, and the run
 * engine restores the camera it found one turn after its flight was stopped. These cases put the
 * shipped preview loop, the shipped recorder loop and the shipped run engine behind the engine's
 * map, over a map and an encoder that draw nothing.
 *
 * The run engine's own record reads a WebGL canvas, which this runtime has none of. For the cases
 * that hold it on a frame, the recorder rule under it is a stand-in that does the one thing they
 * are about: it finishes the frame in flight after its signal aborts, and only then answers.
 */

// The run engine reaches MapLibre for the moving dot and the render clock alone.
vi.mock("maplibre-gl", () => ({
  LngLat: class {
    constructor(
      readonly lng: number,
      readonly lat: number,
    ) {}
  },
  Marker: class {
    addTo(): this {
      return this;
    }
    remove(): void {}
    setLngLat(): this {
      return this;
    }
  },
  restoreNow: () => {},
  setNow: () => {},
}));

/**
 * The frame the run engine's record is held on. While `wait` is set, the recorder rule holds its
 * frame until `wait` settles, whatever its signal says, and answers a cancel. Unset, the shipped
 * loop runs.
 */
const { heldFrame } = vi.hoisted(() => ({
  heldFrame: { started: false, wait: null as Promise<void> | null },
}));

vi.mock("../rules/videoRecorder.js", async (original) => {
  const actual = await original<typeof import("../rules/videoRecorder.js")>();

  return {
    ...actual,
    recordPoses: async (args: Parameters<typeof actual.recordPoses>[0]) => {
      if (heldFrame.wait === null) {
        return actual.recordPoses(args);
      }

      heldFrame.started = true;
      await heldFrame.wait;

      return actual.cancelledRecording(args.output);
    },
  };
});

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

/** Where the camera rests before any flight. */
const startPose: RecordingCamera = { bearing: 30, center: [6.5, 45.2], pitch: 50, zoom: 12 };

/** A promise a test holds open until it says otherwise. */
const gate = (): { open: () => void; wait: Promise<void> } => {
  let open = (): void => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { open, wait };
};

/** The slice of a MapLibre map the run engine reads and writes: a camera that remembers its pose. */
const buildMap = () => {
  let pose: RecordingCamera = startPose;
  let failure: Error | null = null;

  return {
    /** Makes the next jump throw, once, as a renderer handed a pose it cannot take does. */
    failNextJump: (error: Error): void => {
      failure = error;
    },
    getBearing: () => pose.bearing,
    getCenter: () => ({ lat: pose.center[1], lng: pose.center[0] }),
    getPitch: () => pose.pitch,
    getZoom: () => pose.zoom,
    jumpTo: (next: RecordingCamera) => {
      if (failure) {
        const thrown = failure;
        failure = null;
        throw thrown;
      }

      pose = next;
    },
    loaded: () => true,
    pose: () => pose,
  };
};

/** The animation frames the preview loop asked for, run when a test pumps them. */
let frames: ((timeMs: number) => void)[] = [];

const pump = (timeMs: number): void => {
  const due = frames;
  frames = [];
  for (const frame of due) {
    frame(timeMs);
  }
};

let engines: VideoFlightEngine[] = [];

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: (timeMs: number) => void): number => {
    frames.push(callback);

    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (): void => {
    frames = [];
  });
});

afterEach(() => {
  for (const engine of engines) {
    engine.dispose();
  }
  engines = [];
  heldFrame.started = false;
  heldFrame.wait = null;
  vi.unstubAllGlobals();
});

/** A flight engine whose preview is the shipped run engine's, over a map that remembers its pose. */
const overRunEngine = () => {
  const map = buildMap();
  const run = new VideoRunEngine(
    map as unknown as ConstructorParameters<typeof VideoRunEngine>[0],
    { on: () => () => {} } as unknown as MapEventEngine,
    () => Promise.resolve({ white_label: false }),
  );
  const parked: RecordingCamera[] = [];
  const flightMap: VideoFlightMap = {
    jumpToPose: (pose) => {
      parked.push(pose);
      map.jumpTo(pose);
    },
    prewarmTerrain: () => Promise.resolve(),
    previewPoses: (poses, options) => run.previewPoses(poses, options),
    recordPoses: (poses, output, options) => run.recordPoses(poses, output, options),
    sampleTerrainElevation: () => 1200,
    warmPoses: () => Promise.resolve(),
  };
  const engine = new VideoFlightEngine({ map: flightMap, plan: plan() });
  engine.setRoute(route());
  engines.push(engine);

  return { engine, map, parked };
};

/**
 * A flight engine whose record is the shipped recorder loop, over seams that draw nothing. Each
 * frame's render waits on `frame`, and the encoder fails on the frame `failsAt` names.
 */
const overRecorderLoop = (options: { failsAt?: number; frame?: Promise<void> } = {}) => {
  const waits: number[] = [];
  const encoded: number[] = [];
  let discarded = false;
  const encoder: VideoEncoderHandle = {
    addFrame: (timestampSeconds) => {
      if (encoded.length === options.failsAt) {
        return Promise.reject(new Error("the encoder closed"));
      }

      encoded.push(timestampSeconds);

      return Promise.resolve();
    },
    cancel: () => {
      discarded = true;

      return Promise.resolve();
    },
    extension: "mp4",
    finalize: () => Promise.resolve(new Blob(["mp4"])),
  };
  const recordingMap: RecordingMap = {
    captureCanvasSize: () => ({ height: 720, width: 1_280 }),
    freezeClock: () => {},
    isDrawingBufferPreserved: () => true,
    jumpTo: () => {},
    project: () => [0, 0],
    restoreClock: () => {},
    waitForFrame: async () => {
      waits.push(waits.length);
      await options.frame;
    },
  };
  const flightMap: VideoFlightMap = {
    jumpToPose: () => {},
    prewarmTerrain: () => Promise.resolve(),
    previewPoses: () => Promise.resolve(),
    recordPoses: (poses, output, record) =>
      recordPoses({
        map: recordingMap,
        markers: record.markers,
        organization: () => Promise.resolve({ white_label: false }),
        onProgress: record.onProgress,
        output,
        poses,
        seams: {
          createCapture: () => ({
            capture: (pixels) => {
              pixels[0] = 255;
            },
          }),
          createSurface: () =>
            Promise.resolve({ canvas: document.createElement("canvas"), paintFrame: () => {} }),
          encoderFactory: () => Promise.resolve(encoder),
        },
        signal: record.signal,
      }),
    sampleTerrainElevation: () => 1200,
    warmPoses: () => Promise.resolve(),
  };
  const engine = new VideoFlightEngine({ map: flightMap, plan: plan() });
  engine.setRoute(route());
  engines.push(engine);

  return { discarded: () => discarded, encoded, engine, waits };
};

test("a seek made while the shipped preview flies leaves the camera on the pose it parked", async () => {
  const { engine, map, parked } = overRunEngine();

  const flying = engine.preview();
  await vi.waitFor(() => {
    expect(frames).toHaveLength(1);
  });
  pump(0);
  pump(2_000);

  // The flight has moved the camera off the pose the run engine restores to.
  expect(map.pose()).not.toEqual(startPose);

  expect(await engine.seek(0.25)).toEqual({ ok: true });
  expect(await flying).toEqual({ ok: false, reason: "aborted" });

  expect(parked).toHaveLength(1);
  expect(map.pose()).toEqual(parked[0]);
  expect(engine.getSnapshot().status).toEqual({ fraction: 0.25, kind: "parked" });
});

/** A turn of the event loop, so every microtask a call queued has run. */
const turn = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Starts a record over the shipped run engine and waits until its recorder holds a frame. */
const recordUntilHeld = async (
  engine: VideoFlightEngine,
  frame: Promise<void>,
): Promise<{ recording: ReturnType<VideoFlightEngine["record"]> }> => {
  heldFrame.wait = frame;
  const recording = engine.record();
  await vi.waitFor(() => {
    expect(heldFrame.started).toBe(true);
  });

  return { recording };
};

test("a seek that stops a record of the shipped run engine leaves the camera on the pose it parked", async () => {
  const frame = gate();
  const { engine, map, parked } = overRunEngine();

  const { recording } = await recordUntilHeld(engine, frame.wait);
  const seeking = engine.seek(0.25);
  await turn();
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(parked).toHaveLength(1);
  expect(map.pose()).toEqual(parked[0]);
});

test("a second seek made while the record of the shipped run engine settles leaves the camera where it parked", async () => {
  const frame = gate();
  const { engine, map, parked } = overRunEngine();

  const { recording } = await recordUntilHeld(engine, frame.wait);
  const first = engine.seek(0.25);
  await turn();
  const second = engine.seek(0.5);
  await turn();
  frame.open();

  expect(await first).toEqual({ ok: false, reason: "aborted" });
  expect(await second).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(engine.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
  expect(parked).toHaveLength(1);
  expect(map.pose()).toEqual(parked[0]);
});

test("a seek after an abort, while the record of the shipped run engine settles, leaves the camera where it parked", async () => {
  const frame = gate();
  const { engine, map, parked } = overRunEngine();

  const { recording } = await recordUntilHeld(engine, frame.wait);
  engine.abort();
  const seeking = engine.seek(0.5);
  await turn();
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(engine.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
  expect(parked).toHaveLength(1);
  expect(map.pose()).toEqual(parked[0]);
});

test("a subscriber that throws inside a progress commit of the shipped preview stops no frame of it", async () => {
  const { engine, map } = overRunEngine();
  const error = new Error("a subscriber threw");
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  const fractions: number[] = [];
  engine.subscribe(() => {
    const status = engine.getSnapshot().status;
    if (status.kind === "previewing" && status.fraction > 0) {
      throw error;
    }
  });
  engine.subscribe(() => {
    const status = engine.getSnapshot().status;
    if (status.kind === "previewing") {
      fractions.push(status.fraction);
    }
  });

  const flying = engine.preview();
  await vi.waitFor(() => {
    expect(frames).toHaveLength(1);
  });
  // The plan runs twenty seconds: pumped past its end, the loop asks for no further frame.
  for (let timeMs = 0; frames.length > 0 && timeMs <= 60_000; timeMs += 2_000) {
    pump(timeMs);
  }

  // The fault is the subscribing program's: the preview flies to its end and answers for itself.
  expect(await flying).toEqual({ ok: true });
  expect(fractions.at(-1)).toBe(1);
  expect(engine.getSnapshot().status).toEqual({ kind: "idle" });
  expect(map.pose()).toEqual(startPose);
  expect(frames).toHaveLength(0);
  // Each throw reached the runtime as an uncaught error of its own, on a microtask.
  expect(surfaced.length).toBeGreaterThan(1);
  for (const task of surfaced) {
    expect(task).toThrow(error);
  }
});

test("a throw inside a frame of the shipped preview answers failed and frees the camera", async () => {
  const { engine, map, parked } = overRunEngine();
  const error = new Error("Invalid LngLat object: (NaN, NaN)");

  const flying = engine.preview();
  await vi.waitFor(() => {
    expect(frames).toHaveLength(1);
  });
  pump(0);
  map.failNextJump(error);
  pump(2_000);

  expect(await flying).toEqual({ error, ok: false, reason: "failed" });
  expect(engine.getSnapshot().status).toEqual({ kind: "idle" });
  // The run engine restored the camera it found, and scheduled no further frame.
  expect(map.pose()).toEqual(startPose);
  expect(frames).toHaveLength(0);

  // A seek afterwards finds no flight still holding the camera, and parks.
  expect(await engine.seek(0.5)).toEqual({ ok: true });
  expect(map.pose()).toEqual(parked[0]);
});

test("a record aborted inside a frame of the shipped recorder loop lands on idle and stays there", async () => {
  const frame = gate();
  const { engine, waits } = overRecorderLoop({ frame: frame.wait });

  const recording = engine.record();
  await vi.waitFor(() => {
    expect(waits).toHaveLength(1);
  });
  engine.abort();
  frame.open();

  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(engine.getSnapshot().status).toEqual({ kind: "idle" });
});

test("a seek that lands inside a frame of the shipped recorder loop reads where it parked", async () => {
  const frame = gate();
  const { engine, waits } = overRecorderLoop({ frame: frame.wait });

  const recording = engine.record();
  await vi.waitFor(() => {
    expect(waits).toHaveLength(1);
  });
  const seeking = engine.seek(0.5);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  frame.open();

  expect(await seeking).toEqual({ ok: true });
  expect(await recording).toEqual({ ok: false, reason: "aborted" });
  expect(engine.getSnapshot().status).toEqual({ fraction: 0.5, kind: "parked" });
});

test("an encoder that fails mid-record answers failed, keeps no recording and lands on idle", async () => {
  const { discarded, encoded, engine } = overRecorderLoop({ failsAt: 2 });
  const phases: string[] = [];
  engine.subscribe(() => {
    const status = engine.getSnapshot().status;
    phases.push(status.kind === "recording" ? status.phase : status.kind);
  });

  const outcome = await engine.record();

  expect(outcome).toMatchObject({ ok: false, reason: "failed" });
  expect(outcome.ok || outcome.reason !== "failed" ? null : outcome.error.message).toBe(
    "the encoder closed",
  );
  // Two frames went in before the third failed, and the partial output was discarded.
  expect(encoded).toHaveLength(2);
  expect(discarded()).toBe(true);
  expect(engine.recording).toBeNull();
  expect(phases).not.toContain("encoding");
  expect(phases.at(-1)).toBe("idle");
});
