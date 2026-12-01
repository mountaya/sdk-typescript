import { describe, expect, it, vi } from "vite-plus/test";

import type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/index.js";
import {
  MountayaElementsError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import { BLACK_FRAME_MAX_RETRIES } from "./videoConstants.js";
import { createVideoEncoder, type VideoEncoderHandle } from "./videoEncoder.js";
import type { FrameCapture } from "./videoFrames.js";
import {
  type MarkerPixel,
  type RecorderSeams,
  type RecorderSurface,
  type RecordingMap,
  recordPoses,
} from "./videoRecorder.js";

/**
 * The recorder is exercised with fully injected seams: a fake encoder, a fake
 * frame capture, a fake composite surface, and a fake map. A real WebGL
 * frozen-clock capture cannot run headless, so these tests assert the
 * orchestration alone (frame scheduling, progress, cancellation, and pose order),
 * independent of the renderer and codec.
 */

const output: RecordOutput = {
  aspect: "16:9",
  format: "mp4",
  fps: 30,
  resolution: "1080p",
};

/**
 * makePoses builds `count` distinct poses whose center longitude encodes the
 * index, so a test can assert the poses reached the map (and the encoder) in
 * order.
 */
const makePoses = (count: number): RecordingCamera[] =>
  Array.from({ length: count }, (_unused, index) => ({
    bearing: 0,
    center: [index, 0] as [number, number],
    pitch: 60,
    zoom: 14,
  }));

/**
 * FakeEncoder records every frame timestamp it was handed and whether it was
 * finalized or cancelled, so a test can assert frame count, encode order, and
 * that a cancellation skips finalize.
 */
interface FakeEncoder extends VideoEncoderHandle {
  cancelled: boolean;
  finalized: boolean;
  frameTimestamps: number[];
}

/**
 * RecorderHarness bundles the fake map, the shared ordered event log, the fake
 * encoder, and the seams wired to them, so each test reads back what the recorder
 * drove. `projectedMarkers` records every [lng, lat] the recorder projected for a
 * frame, and `paintedMarkers` the per-frame dot pixel handed to paintFrame, so a
 * test asserts the dot was composited (not placed as a map marker) at the projected
 * pixel.
 */
interface RecorderHarness {
  encoder: FakeEncoder;
  events: string[];
  jumpedCenters: number[];
  map: RecordingMap;
  paintedIndices: number[];
  paintedMarkers: ({ x: number; y: number } | null)[];
  projectedMarkers: [number, number][];
  seams: RecorderSeams;
  surfaceFps: (number | undefined)[];
  surfaceProfiles: (RecordProfile | undefined)[];
  surfaceWatermarks: (boolean | undefined)[];
}

/**
 * buildHarness wires a fake map, encoder, capture and surface that all push into
 * one ordered event log. `failCaptureBlackFirstFrame` makes the capture return an
 * all-zero buffer so the first-frame black-buffer guard can be exercised.
 */
const buildHarness = (options?: { failCaptureBlackFirstFrame?: boolean }): RecorderHarness => {
  const events: string[] = [];
  const jumpedCenters: number[] = [];
  const projectedMarkers: [number, number][] = [];
  const paintedMarkers: ({ x: number; y: number } | null)[] = [];
  const paintedIndices: number[] = [];
  const surfaceProfiles: (RecordProfile | undefined)[] = [];
  const surfaceFps: (number | undefined)[] = [];
  const surfaceWatermarks: (boolean | undefined)[] = [];
  let frameIndex = 0;

  const encoder: FakeEncoder = {
    addFrame: (timestampSeconds: number): Promise<void> => {
      events.push(`encode:${encoder.frameTimestamps.length}`);
      encoder.frameTimestamps.push(timestampSeconds);

      return Promise.resolve();
    },
    cancel: (): Promise<void> => {
      encoder.cancelled = true;

      return Promise.resolve();
    },
    cancelled: false,
    extension: "mp4",
    finalize: (): Promise<Blob> => {
      encoder.finalized = true;

      return Promise.resolve(new Blob(["x"], { type: "video/mp4" }));
    },
    finalized: false,
    frameTimestamps: [],
  };

  const map: RecordingMap = {
    captureCanvasSize: () => ({ height: 720, width: 1_280 }),
    freezeClock: () => {},
    isDrawingBufferPreserved: () => true,
    jumpTo: (pose) => {
      jumpedCenters.push(pose.center[0]);
    },
    // Model a fixed lng/lat → capture-pixel mapping (scale the degrees up) so a test
    // can assert the dot was composited at the projected pixel, and record every
    // coordinate the recorder projected for a frame.
    project: (lngLat) => {
      projectedMarkers.push(lngLat);

      return [lngLat[0] * 10, lngLat[1] * 10];
    },
    restoreClock: () => {
      events.push("restoreClock");
    },
    waitForFrame: (): Promise<void> => {
      events.push(`render:${frameIndex}`);

      return Promise.resolve();
    },
  };

  const capture: FrameCapture = {
    capture: (out: Uint8Array) => {
      events.push(`capture:${frameIndex}`);
      // A non-black byte so the first-frame black guard passes, unless the test
      // asked for an all-black capture.
      if (!options?.failCaptureBlackFirstFrame) {
        out[0] = 255;
      }

      frameIndex += 1;
    },
  };

  const surface: RecorderSurface = {
    canvas: {} as HTMLCanvasElement,
    paintFrame: (_pixels: Uint8Array, marker: MarkerPixel | null, index: number) => {
      events.push("paint");
      paintedMarkers.push(marker);
      paintedIndices.push(index);
    },
  };

  const seams: RecorderSeams = {
    createCapture: () => capture,
    // Record the profile config and the fps the recorder forwards so a test can
    // assert the overlay and the halo cadence are threaded through to the surface
    // builder.
    createSurface: ({ fps, profile, watermark }) => {
      surfaceProfiles.push(profile);
      surfaceFps.push(fps);
      surfaceWatermarks.push(watermark);

      return Promise.resolve(surface);
    },
    encoderFactory: () => Promise.resolve(encoder),
  };

  return {
    encoder,
    events,
    jumpedCenters,
    map,
    paintedIndices,
    paintedMarkers,
    projectedMarkers,
    seams,
    surfaceFps,
    surfaceProfiles,
    surfaceWatermarks,
  };
};

/** The organization most runs record for: one without white label, whose frames carry the mark. */
const plainOrganization = () => Promise.resolve({ white_label: false });

describe("recordPoses orchestration", () => {
  it("encodes one frame per pose", async () => {
    const harness = buildHarness();
    const result = await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(5),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    expect(result.cancelled).toBe(false);
    expect(result.blob).not.toBeNull();
    expect(harness.encoder.frameTimestamps).toHaveLength(5);
    expect(harness.encoder.finalized).toBe(true);
  });

  it("advances the frozen clock by one frame of the output rate per pose", async () => {
    // At 30 fps a frame lasts 1000 / 30 ms, so pose k renders k frames into the flight, after
    // the clock is first frozen at zero.
    const harness = buildHarness();
    const clocks: number[] = [];
    harness.map.freezeClock = (timeMs) => {
      clocks.push(timeMs);
    };

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(4),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    const frameMs = 1_000 / 30;
    expect(clocks).toEqual([0, 0, frameMs, 2 * frameMs, 3 * frameMs]);
  });

  it("awaits the render of each frame before capturing it", async () => {
    const harness = buildHarness();
    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(3),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // For each frame the render wait must precede the capture, which must precede
    // the encode: the ordering that guarantees the back buffer holds the frame
    // before it is read.
    for (let frame = 0; frame < 3; frame += 1) {
      const renderAt = harness.events.indexOf(`render:${frame}`);
      const captureAt = harness.events.indexOf(`capture:${frame}`);
      const encodeAt = harness.events.indexOf(`encode:${frame}`);
      expect(renderAt).toBeGreaterThanOrEqual(0);
      expect(renderAt).toBeLessThan(captureAt);
      expect(captureAt).toBeLessThan(encodeAt);
    }
  });

  it("reports monotonic progress from 0 to 1 ending in the encoding phase", async () => {
    const harness = buildHarness();
    const progress: VideoProgress[] = [];
    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      onProgress: (value) => progress.push(value),
      output,
      poses: makePoses(4),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    expect(progress[0]).toEqual({ fraction: 0, phase: "preparing" });
    const fractions = progress.map((value) => value.fraction);
    for (let index = 1; index < fractions.length; index += 1) {
      expect(fractions[index]).toBeGreaterThanOrEqual(fractions[index - 1] ?? 0);
    }

    const last = progress[progress.length - 1];
    expect(last).toEqual({ fraction: 1, phase: "encoding" });
  });

  it("encodes the poses in order", async () => {
    const harness = buildHarness();
    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(4),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // The map was jumped to each pose in array order (the center longitude
    // encodes the index).
    expect(harness.jumpedCenters).toEqual([0, 1, 2, 3]);
    expect(harness.encoder.frameTimestamps).toEqual([0, 1 / 30, 2 / 30, 3 / 30]);
  });

  it("stops capturing and encoding when aborted mid-run and never finalizes", async () => {
    const harness = buildHarness();
    const controller = new AbortController();

    // Abort after the second frame's capture by hooking the shared event log:
    // once two captures have run, trip the signal so the loop bails at the top of
    // the third iteration.
    const originalCapture = harness.seams.createCapture;
    harness.seams.createCapture = () => {
      const inner = originalCapture();

      return {
        capture: (out: Uint8Array, width: number, height: number) => {
          inner.capture(out, width, height);
          if (harness.encoder.frameTimestamps.length === 1) {
            controller.abort();
          }
        },
      };
    };

    const result = await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(6),
      seams: harness.seams,
      signal: controller.signal,
    });

    expect(result.cancelled).toBe(true);
    expect(result.blob).toBeNull();
    // The third capture never ran: only the first two frames were encoded.
    expect(harness.encoder.frameTimestamps.length).toBeLessThanOrEqual(2);
    expect(harness.encoder.finalized).toBe(false);
    expect(harness.encoder.cancelled).toBe(true);
  });

  it("restores the clock even when aborted", async () => {
    const harness = buildHarness();
    const controller = new AbortController();
    controller.abort();

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(3),
      seams: harness.seams,
      signal: controller.signal,
    });

    // An already-aborted run bails before the loop, so the clock is never frozen
    // and restoreClock is not reached, but a run that started and then aborted
    // restores it. Verify the started-then-aborted path below.
    const second = buildHarness();
    const lateController = new AbortController();
    const originalCapture = second.seams.createCapture;
    second.seams.createCapture = () => {
      const inner = originalCapture();

      return {
        capture: (out: Uint8Array, width: number, height: number) => {
          inner.capture(out, width, height);
          lateController.abort();
        },
      };
    };

    await recordPoses({
      organization: plainOrganization,
      map: second.map,
      output,
      poses: makePoses(3),
      seams: second.seams,
      signal: lateController.signal,
    });

    expect(second.events).toContain("restoreClock");
  });

  it("bails with an unavailable result and skips finalize on an all-black first frame after retries", async () => {
    vi.useFakeTimers();
    try {
      const harness = buildHarness({ failCaptureBlackFirstFrame: true });
      // Every capture comes back black, so the first frame exhausts its retries and
      // still reads black: the preserveDrawingBuffer failure mode. Fake timers fast-
      // forward the between-retry settle delays so the test does not wait real time.
      const run = recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: makePoses(4),
        seams: harness.seams,
        signal: new AbortController().signal,
      });
      await vi.runAllTimersAsync();
      const result = await run;

      expect(result.cancelled).toBe(true);
      expect(result.blob).toBeNull();
      expect(harness.encoder.finalized).toBe(false);
      expect(harness.encoder.cancelled).toBe(true);
      // No frame was encoded: the guard fired after the first frame's retries were
      // exhausted, before any paint/encode.
      expect(harness.encoder.frameTimestamps).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recaptures a mid-run black frame up to the retry cap and encodes the non-black recapture", async () => {
    vi.useFakeTimers();
    try {
      const harness = buildHarness();
      // The recorder jumps to a frame's pose before capturing it, so jumpedCenters
      // length identifies the frame under capture; count attempts per frame so frame
      // 2 reads black on its first attempt and non-black on the retry.
      const attempts = new Map<number, number>();
      const originalCapture = harness.seams.createCapture;
      harness.seams.createCapture = () => {
        const inner = originalCapture();

        return {
          capture: (out: Uint8Array, width: number, height: number) => {
            inner.capture(out, width, height);
            const frame = harness.jumpedCenters.length - 1;
            const attempt = attempts.get(frame) ?? 0;
            attempts.set(frame, attempt + 1);
            // Frame 2's first read is all-black (tiles still in flight); the retry
            // reads the non-black buffer inner.capture wrote.
            if (frame === 2 && attempt === 0) {
              out.fill(0);
            }
          },
        };
      };

      const run = recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: makePoses(5),
        seams: harness.seams,
        signal: new AbortController().signal,
      });
      await vi.runAllTimersAsync();
      const result = await run;

      // The run completed: the black mid-run frame was recovered by the retry rather
      // than aborting the whole export.
      expect(result.cancelled).toBe(false);
      expect(harness.encoder.finalized).toBe(true);
      // Every frame was encoded, including the recovered one.
      expect(harness.encoder.frameTimestamps).toHaveLength(5);
      // Frame 2 was captured exactly twice (one black read plus one retry) within
      // the retry cap; every other frame was captured once (no retry needed).
      expect(attempts.get(2)).toBe(2);
      expect(attempts.get(2)).toBeLessThanOrEqual(1 + BLACK_FRAME_MAX_RETRIES);
      expect(attempts.get(0)).toBe(1);
      expect(attempts.get(1)).toBe(1);
      expect(attempts.get(3)).toBe(1);
      expect(attempts.get(4)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("encodes a residual non-first black frame anyway rather than aborting the export", async () => {
    vi.useFakeTimers();
    try {
      const harness = buildHarness();
      // Frame 3 stays black through every retry (a stubborn viewport): the recorder
      // must encode it anyway rather than discarding a long export over one dark
      // frame. Frame 0 is never black, so the preserveDrawingBuffer guard never fires.
      const originalCapture = harness.seams.createCapture;
      harness.seams.createCapture = () => {
        const inner = originalCapture();

        return {
          capture: (out: Uint8Array, width: number, height: number) => {
            inner.capture(out, width, height);
            if (harness.jumpedCenters.length - 1 === 3) {
              out.fill(0);
            }
          },
        };
      };

      const run = recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: makePoses(5),
        seams: harness.seams,
        signal: new AbortController().signal,
      });
      await vi.runAllTimersAsync();
      const result = await run;

      // A residual non-first black frame does not cancel the run: all five frames
      // are encoded and the output finalizes.
      expect(result.cancelled).toBe(false);
      expect(harness.encoder.finalized).toBe(true);
      expect(harness.encoder.frameTimestamps).toHaveLength(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves an unavailable result when the map does not preserve its drawing buffer", async () => {
    const harness = buildHarness();
    harness.map.isDrawingBufferPreserved = () => false;

    const result = await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(3),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    expect(result.cancelled).toBe(true);
    expect(result.blob).toBeNull();
    expect(harness.encoder.frameTimestamps).toHaveLength(0);
  });

  it("composites the moving dot at each frame's projected pixel in pose order", async () => {
    const harness = buildHarness();
    // Marker positions align to the poses by index, so frame i composites marker i.
    const markers: [number, number][] = makePoses(4).map((pose) => pose.center);

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      markers,
      output,
      poses: makePoses(4),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // Each route point was projected in array order (the projection reflects that
    // frame's camera, taken after the jump)...
    expect(harness.projectedMarkers).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
    // ...and the dot was handed to paintFrame at the projected pixel (the fake
    // project scales the degrees by 10), so it is composited onto the frame rather
    // than placed as a map marker.
    expect(harness.paintedMarkers).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 },
    ]);
  });

  it("composites no dot when no markers are supplied", async () => {
    const harness = buildHarness();

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(4),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // Without a markers array the recorder never projects a point and every frame is
    // painted with a null dot.
    expect(harness.projectedMarkers).toHaveLength(0);
    expect(harness.paintedMarkers).toEqual([null, null, null, null]);
  });

  it("never places a map marker during a record", async () => {
    const harness = buildHarness();
    const markers: [number, number][] = makePoses(4).map((pose) => pose.center);

    // The RecordingMap exposes no setMarker (the dot is a frame composite, not a map
    // marker), so the recorder cannot drive one. Pin that by asserting the seam is
    // absent on the contract the recorder is handed.
    expect("setMarker" in harness.map).toBe(false);

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      markers,
      output,
      poses: makePoses(4),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    expect(harness.paintedMarkers).toHaveLength(4);
  });

  it("paints each frame with its own index so the overlay reads the matching sample", async () => {
    const harness = buildHarness();

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(5),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // paintFrame receives the running frame index, in order, so a profile overlay
    // composites samples[i] onto frame i.
    expect(harness.paintedIndices).toEqual([0, 1, 2, 3, 4]);
  });

  it("records with no profile (the surface receives undefined) and is unaffected", async () => {
    const harness = buildHarness();

    const result = await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(3),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // The recorder built the surface with no profile and the run completed exactly
    // as a recording without an overlay does.
    expect(harness.surfaceProfiles).toEqual([undefined]);
    expect(result.cancelled).toBe(false);
    expect(harness.encoder.frameTimestamps).toHaveLength(3);
  });

  it("forwards the profile overlay config to the surface builder when present", async () => {
    const harness = buildHarness();
    const profile: RecordProfile = {
      design: "graph",
      format: {
        language: "en-US",
        length: "metric",
        pace: "per-time",
        slope: "degrees",
        temperature: "celsius",
      },
      samples: [],
    };

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(2),
      profile,
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // The same profile reference reaches createSurface, where the production builder
    // resolves its renderer and precomputes the series once.
    expect(harness.surfaceProfiles).toEqual([profile]);
  });

  it("threads the output fps to the surface builder for the halo pulse cadence", async () => {
    const harness = buildHarness();

    await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output: { ...output, fps: 24 },
      poses: makePoses(2),
      seams: harness.seams,
      signal: new AbortController().signal,
    });

    // The output fps reaches createSurface, where the surface derives the focus
    // halo's frame-index-deterministic pulse phase from it.
    expect(harness.surfaceFps).toEqual([24]);
  });

  it.each([
    ["an organization without white label", () => Promise.resolve({ white_label: false }), true],
    ["an organization holding white label", () => Promise.resolve({ white_label: true }), false],
    ["a read of the organization that fails", () => Promise.reject(new Error("refused")), true],
  ] as const)(
    "hands the surface builder the mark %s answers",
    async (_name, organization, mark) => {
      // `geo.organization.watermark`: the organization decides, once, at the surface builder, so
      // the per-frame composite stays a draw; a read that fails keeps the mark, the direction it
      // is safe to be wrong in, since a file once exported cannot be un-exported.
      const harness = buildHarness();

      await recordPoses({
        map: harness.map,
        organization,
        output,
        poses: makePoses(2),
        seams: harness.seams,
        signal: new AbortController().signal,
      });

      expect(harness.surfaceWatermarks).toEqual([mark]);
    },
  );
});

/**
 * recordWith runs one three-pose recording over a harness whose seams the test has already
 * replaced, so each failure case below states only the seam it breaks.
 */
const recordWith = (harness: RecorderHarness): Promise<VideoRecordingResult> =>
  recordPoses({
    organization: plainOrganization,
    map: harness.map,
    output,
    poses: makePoses(3),
    seams: harness.seams,
    signal: new AbortController().signal,
  });

describe("recordPoses failures", () => {
  it("resolves a failed result rather than rejecting when mediabunny is missing", async () => {
    // The optional peer is absent: its import fails, and the production encoder factory turns
    // that into the error naming the install. A recorder that let it escape would leave every
    // caller's "recording" state waiting on a promise that rejected instead.
    vi.doMock("mediabunny", () => {
      throw new Error("Cannot find package 'mediabunny'");
    });
    try {
      const harness = buildHarness();
      harness.seams.encoderFactory = createVideoEncoder;

      const result = await recordWith(harness);

      expect(result).toEqual({
        blob: null,
        cancelled: false,
        error: expect.any(MountayaElementsError),
        extension: "mp4",
      });
      expect(result.error?.message).toContain("mediabunny");
      // The failure came before the loop, so no frame was captured and the clock never froze.
      expect(harness.events).toEqual([]);
    } finally {
      vi.doUnmock("mediabunny");
    }
  });

  it("resolves a failed result when the composite surface cannot be built", async () => {
    const harness = buildHarness();
    const cause = new Error("the 2D canvas refused its context");
    harness.seams.createSurface = () => Promise.reject(cause);

    expect(await recordWith(harness)).toEqual({
      blob: null,
      cancelled: false,
      error: cause,
      extension: "mp4",
    });
  });

  it("resolves a failed result when the frame capture cannot be built", async () => {
    // What the production capture does on a canvas with no WebGL context to read.
    const harness = buildHarness();
    const cause = new MountayaElementsError(
      "Video recorder: the map canvas exposes no WebGL context.",
    );
    harness.seams.createCapture = () => {
      throw cause;
    };

    expect(await recordWith(harness)).toEqual({
      blob: null,
      cancelled: false,
      error: cause,
      extension: "mp4",
    });
  });

  it("discards the partial output, restores the clock and reports the error when an encode throws", async () => {
    const harness = buildHarness();
    const cause = new Error("the encoder closed");
    const addFrame = harness.encoder.addFrame;
    harness.encoder.addFrame = (timestampSeconds, durationSeconds) =>
      harness.encoder.frameTimestamps.length === 1
        ? Promise.reject(cause)
        : addFrame(timestampSeconds, durationSeconds);

    const result = await recordWith(harness);

    // A failure mid-run is a failure, not a cancel: the user asked for nothing to stop.
    expect(result).toEqual({ blob: null, cancelled: false, error: cause, extension: "mp4" });
    expect(harness.encoder.cancelled).toBe(true);
    expect(harness.encoder.finalized).toBe(false);
    expect(harness.events).toContain("restoreClock");
  });

  it("still resolves when discarding the partial output throws as well", async () => {
    const harness = buildHarness();
    const cause = new Error("the encoder closed");
    harness.encoder.addFrame = () => Promise.reject(cause);
    harness.encoder.cancel = () => Promise.reject(new Error("the muxer is already closed"));

    // The failure the caller hears about is the one that stopped the run.
    expect(await recordWith(harness)).toEqual({
      blob: null,
      cancelled: false,
      error: cause,
      extension: "mp4",
    });
  });

  it("wraps a thrown value that is not an Error, so the field always carries a message", async () => {
    const harness = buildHarness();
    harness.seams.createSurface = () => Promise.reject("surface unavailable");

    const result = await recordWith(harness);

    expect(result.error).toBeInstanceOf(MountayaElementsError);
    expect(result.error?.message).toContain("surface unavailable");
    expect(result.error?.cause).toBe("surface unavailable");
  });

  it("resolves failed when a capture throws a value no string can be made of", async () => {
    // `String()` throws on an object with no `toString`: a wrap that printed the value that way
    // would turn a failed result into a rejection.
    const thrown: unknown = Object.create(null);
    const harness = buildHarness();
    harness.seams.encoderFactory = () => Promise.reject(thrown);

    const result = await recordWith(harness);

    expect(result.cancelled).toBe(false);
    expect(result.error).toBeInstanceOf(MountayaElementsRejectionError);
    expect(result.error?.cause).toBe(thrown);
  });
});

describe("recordPoses refusals", () => {
  // A run that could not start is no cancel: nobody asked it to stop. It keeps the cancel's shape,
  // no blob and `cancelled` true, and says which it is.
  const unavailable = { blob: null, cancelled: true, extension: "mp4", reason: "unavailable" };

  it("answers unavailable when the map does not preserve its drawing buffer", async () => {
    const harness = buildHarness();
    harness.map.isDrawingBufferPreserved = () => false;

    expect(await recordWith(harness)).toEqual(unavailable);
  });

  it("answers unavailable when the canvas is under the minimum size", async () => {
    const harness = buildHarness();
    harness.map.captureCanvasSize = () => ({ height: 40, width: 1_280 });

    expect(await recordWith(harness)).toEqual(unavailable);
    expect(harness.events).toEqual([]);
  });

  it("answers unavailable when there is no 2D context to composite in", async () => {
    const harness = buildHarness();
    harness.seams.createSurface = () => Promise.resolve(null);

    expect(await recordWith(harness)).toEqual(unavailable);
    expect(harness.events).toEqual([]);
  });

  it("answers unavailable when there is no pose to capture", async () => {
    const harness = buildHarness();

    expect(
      await recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: [],
        seams: harness.seams,
        signal: new AbortController().signal,
      }),
    ).toEqual(unavailable);
  });

  it("answers unavailable when the first frame reads black after every retry", async () => {
    vi.useFakeTimers();
    try {
      const harness = buildHarness({ failCaptureBlackFirstFrame: true });
      const run = recordWith(harness);
      await vi.runAllTimersAsync();

      expect(await run).toEqual(unavailable);
      expect(harness.encoder.cancelled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers a plain cancel, with no reason, when the signal was aborted before the run", async () => {
    const harness = buildHarness();
    const controller = new AbortController();
    controller.abort();

    expect(
      await recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: makePoses(3),
        seams: harness.seams,
        signal: controller.signal,
      }),
    ).toEqual({ blob: null, cancelled: true, extension: "mp4" });
  });

  it("answers a plain cancel, with no reason, when the signal was aborted before a run with no pose", async () => {
    // A cancel is read first, so a caller that asked the run to stop hears its own cancel
    // whatever else is missing.
    const harness = buildHarness();
    const controller = new AbortController();
    controller.abort();

    expect(
      await recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: [],
        seams: harness.seams,
        signal: controller.signal,
      }),
    ).toEqual({ blob: null, cancelled: true, extension: "mp4" });
  });

  it("answers a plain cancel, with no reason, when aborted between two frames", async () => {
    const harness = buildHarness();
    const controller = new AbortController();
    const addFrame = harness.encoder.addFrame;
    harness.encoder.addFrame = (timestampSeconds, durationSeconds) => {
      controller.abort();

      return addFrame(timestampSeconds, durationSeconds);
    };

    expect(
      await recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: makePoses(3),
        seams: harness.seams,
        signal: controller.signal,
      }),
    ).toEqual({ blob: null, cancelled: true, extension: "mp4" });
  });
});

describe("recordPoses seams", () => {
  it("builds the shipped surface when the caller hands no surface builder", async () => {
    // This suite runs with no document, and the shipped builder is the only one that asks for
    // one: the failure the run stops on is the proof that the default was applied.
    expect(typeof document).toBe("undefined");
    const harness = buildHarness();

    const result = await recordPoses({
      organization: plainOrganization,
      map: harness.map,
      output,
      poses: makePoses(1),
      seams: {
        createCapture: harness.seams.createCapture,
        encoderFactory: harness.seams.encoderFactory,
      },
      signal: new AbortController().signal,
    });

    expect(result.cancelled).toBe(false);
    expect(result.blob).toBeNull();
    expect(result.error?.message).toMatch(/document/);
    expect(harness.encoder.frameTimestamps).toEqual([]);
  });

  it("applies the mediabunny encoder when the caller hands no encoder factory", async () => {
    // The absent peer is the observable: only the shipped factory asks for it, so the error that
    // names the install is the proof that the default was applied.
    vi.doMock("mediabunny", () => {
      throw new Error("Cannot find package 'mediabunny'");
    });
    try {
      const harness = buildHarness();

      const result = await recordPoses({
        organization: plainOrganization,
        map: harness.map,
        output,
        poses: makePoses(3),
        seams: {
          createCapture: harness.seams.createCapture,
          createSurface: harness.seams.createSurface,
        },
        signal: new AbortController().signal,
      });

      expect(result.error).toBeInstanceOf(MountayaElementsError);
      expect(result.error?.message).toContain("mediabunny");
    } finally {
      vi.doUnmock("mediabunny");
    }
  });
});
