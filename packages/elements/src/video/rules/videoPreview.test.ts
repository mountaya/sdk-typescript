import { describe, expect, it, vi } from "vite-plus/test";

import type { RecordingCamera } from "../../editor/index.js";
import { type PreviewMap, previewPoses } from "./videoPreview.js";

/**
 * The preview loop is driven through an injected requestAnimationFrame so the
 * tests step it deterministically: each scheduled callback is queued and a manual
 * clock advances the time the callback reads. This exercises the pose stepping,
 * progress reporting, and abort handling without a real rAF or a real map.
 */

const makePoses = (count: number): RecordingCamera[] =>
  Array.from({ length: count }, (_unused, index) => ({
    bearing: 0,
    center: [index, 0] as [number, number],
    pitch: 60,
    zoom: 14,
  }));

/**
 * FrameDriver is a manual requestAnimationFrame: scheduled callbacks queue, and
 * `tick(timeMs)` runs the next one with the supplied timestamp, so a test controls
 * the elapsed time the loop maps to a pose.
 */
interface FrameDriver {
  cancelFrame: (handle: number) => void;
  pending: () => number;
  requestFrame: (callback: (timeMs: number) => void) => number;
  tick: (timeMs: number) => void;
}

const buildFrameDriver = (): FrameDriver => {
  const queue = new Map<number, (timeMs: number) => void>();
  let nextHandle = 1;

  return {
    cancelFrame: (handle) => {
      queue.delete(handle);
    },
    pending: () => queue.size,
    requestFrame: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      queue.set(handle, callback);

      return handle;
    },
    tick: (timeMs) => {
      const entry = [...queue.entries()][0];
      if (!entry) {
        return;
      }

      queue.delete(entry[0]);
      entry[1](timeMs);
    },
  };
};

describe("previewPoses", () => {
  it("resolves immediately for an empty pose array", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };

    await previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      poses: [],
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    expect(jumped).toHaveLength(0);
  });

  it("flies the camera across the poses and resolves at the end", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };

    // 60 poses at the 60 fps preview cadence span exactly 1000 ms.
    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    driver.tick(0);
    driver.tick(500);
    driver.tick(1_000);
    await promise;

    // First frame lands on pose 0, the mid frame near the middle, the final frame
    // on the last pose.
    expect(jumped[0]).toBe(0);
    expect(jumped[jumped.length - 1]).toBe(59);
    expect(driver.pending()).toBe(0);
  });

  it("paces the poses at 60 a second when no plan duration is supplied", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };

    // 60 poses at the fallback cadence span 1000 ms, so the frame 500 ms in lands on the middle
    // pose with the flight still running, and the frame 1000 ms in ends it on the last pose.
    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    driver.tick(0);
    driver.tick(500);
    expect(driver.pending()).toBe(1);
    driver.tick(1_000);
    await promise;

    expect(jumped).toEqual([0, 30, 59]);
  });

  it("restores nothing itself but stops scheduling once aborted mid-flight", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };
    const controller = new AbortController();

    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: controller.signal,
    });

    driver.tick(0);
    driver.tick(200);
    const jumpedBeforeAbort = jumped.length;
    controller.abort();
    await promise;

    // After abort the loop schedules no further frames, so a stray tick does not
    // advance the camera.
    driver.tick(400);
    expect(jumped.length).toBe(jumpedBeforeAbort);
    expect(driver.pending()).toBe(0);
  });

  it("resolves immediately when the signal is already aborted", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };
    const controller = new AbortController();
    controller.abort();

    await previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      poses: makePoses(10),
      requestFrame: driver.requestFrame,
      signal: controller.signal,
    });

    expect(jumped).toHaveLength(0);
    expect(driver.pending()).toBe(0);
  });

  it("sets the moving marker per frame and clears it on completion", async () => {
    const driver = buildFrameDriver();
    const markerCalls: ([number, number] | null)[] = [];
    const map: PreviewMap = {
      jumpTo: () => {},
      setMarker: (lngLat) => markerCalls.push(lngLat),
    };
    // The marker positions align to the poses by index, so frame 0 sets marker 0
    // and the final frame sets the last marker.
    const markers: [number, number][] = Array.from(
      { length: 60 },
      (_unused, index) => [index, 0] as [number, number],
    );

    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      markers,
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    driver.tick(0);
    driver.tick(500);
    driver.tick(1_000);
    await promise;

    // The first frame set marker 0, the last frame set the last marker, and the
    // final call cleared the dot so it never outlives the rehearsal.
    expect(markerCalls[0]).toEqual([0, 0]);
    expect(markerCalls[markerCalls.length - 1]).toBeNull();
    expect(markerCalls[markerCalls.length - 2]).toEqual([59, 0]);
  });

  it("clears the moving marker when aborted mid-flight", async () => {
    const driver = buildFrameDriver();
    const markerCalls: ([number, number] | null)[] = [];
    const map: PreviewMap = {
      jumpTo: () => {},
      setMarker: (lngLat) => markerCalls.push(lngLat),
    };
    const controller = new AbortController();
    const markers: [number, number][] = Array.from(
      { length: 60 },
      (_unused, index) => [index, 0] as [number, number],
    );

    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      markers,
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: controller.signal,
    });

    driver.tick(0);
    driver.tick(200);
    controller.abort();
    await promise;

    // The abort path cleared the dot too.
    expect(markerCalls[markerCalls.length - 1]).toBeNull();
  });

  it("paces the flight by the plan's wall-clock, not the pose-grid cadence", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };

    // 60 poses span 1000 ms at the fallback 60 fps grid cadence, but a 30 fps plan's
    // poses span twice that wall-clock. Supplying planDurationMs = 2000 makes the
    // rehearsal last 2000 ms: at 1000 ms it is only halfway, not finished.
    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      planDurationMs: 2_000,
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    driver.tick(0);
    driver.tick(1_000);
    // Halfway through the wall-clock the camera sits near the middle pose and the
    // flight is still scheduling: it has not raced to the end the way the
    // grid-cadence pacing would.
    expect(jumped[jumped.length - 1]).toBe(30);
    expect(driver.pending()).toBe(1);

    // The flight completes only at the full wall-clock duration.
    driver.tick(2_000);
    await promise;
    expect(jumped[jumped.length - 1]).toBe(59);
    expect(driver.pending()).toBe(0);
  });

  it("dwells on a hold for its real duration rather than racing past it", async () => {
    const driver = buildFrameDriver();
    const jumped: number[] = [];
    const map: PreviewMap = { jumpTo: (pose) => jumped.push(pose.center[0]), setMarker: () => {} };

    // A pose grid with a hold baked in: the middle third of the frames repeat the
    // same pose (center 100), the way the track resolver freezes progress during a
    // hold. With the plan's wall-clock supplied, the rehearsal should sit on that
    // repeated pose across the hold's time window instead of skipping through it.
    const poses: RecordingCamera[] = Array.from({ length: 30 }, (_unused, index) => {
      const center = index < 10 ? index : index < 20 ? 100 : index;

      return { bearing: 0, center: [center, 0] as [number, number], pitch: 60, zoom: 14 };
    });

    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      planDurationMs: 3_000,
      poses,
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    // Tick through the hold window (the middle third of the 3000 ms flight, ~1000 ms
    // to ~2000 ms): every frame there lands on the held pose (center 100).
    driver.tick(0);
    driver.tick(1_100);
    driver.tick(1_500);
    driver.tick(1_900);
    const heldJumps = jumped.slice(1);
    expect(heldJumps.every((center) => center === 100)).toBe(true);
    expect(heldJumps.length).toBe(3);

    driver.tick(3_000);
    await promise;
    // After the hold the flight resumes and lands on the final pose.
    expect(jumped[jumped.length - 1]).toBe(29);
  });
});

describe("previewPoses failures", () => {
  /** settledWithin answers how a promise settled, or `pending` when it has not after a turn. */
  const settledWithin = (promise: Promise<void>): Promise<string> =>
    Promise.race([
      promise.then(
        () => "resolved",
        (cause: unknown) => `rejected: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), 20)),
    ]);

  it("ends on the first throw of the map: the marker is cleared and the promise rejects with it", async () => {
    const driver = buildFrameDriver();
    const markers: ([number, number] | null)[] = [];
    let jumps = 0;
    const map: PreviewMap = {
      jumpTo: () => {
        jumps += 1;
        if (jumps === 2) {
          throw new Error("Invalid LngLat object: (NaN, NaN)");
        }
      },
      setMarker: (lngLat) => markers.push(lngLat),
    };
    const controller = new AbortController();
    const removed = vi.spyOn(controller.signal, "removeEventListener");

    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map,
      markers: makePoses(60).map((pose) => pose.center),
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: controller.signal,
    });

    driver.tick(0);
    // The frame's own throw reaches whoever ran the frame, as a throw inside a real animation
    // frame reaches the page's error handler, and the flight ends there.
    expect(() => driver.tick(200)).not.toThrow();

    expect(await settledWithin(promise)).toBe("rejected: Invalid LngLat object: (NaN, NaN)");
    expect(markers.at(-1)).toBeNull();
    expect(removed.mock.calls.filter(([type]) => type === "abort")).toHaveLength(1);
    expect(driver.pending()).toBe(0);
  });

  it("ends on a throw of the progress callback", async () => {
    const driver = buildFrameDriver();
    const markers: ([number, number] | null)[] = [];

    const promise = previewPoses({
      cancelFrame: driver.cancelFrame,
      map: { jumpTo: () => {}, setMarker: (lngLat) => markers.push(lngLat) },
      onProgress: () => {
        throw new Error("a subscriber threw");
      },
      poses: makePoses(60),
      requestFrame: driver.requestFrame,
      signal: new AbortController().signal,
    });

    driver.tick(0);

    expect(await settledWithin(promise)).toBe("rejected: a subscriber threw");
    expect(markers.at(-1)).toBeNull();
  });

  it("rejects, holding no listener, where no frame can be scheduled", async () => {
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");

    const promise = previewPoses({
      map: { jumpTo: () => {}, setMarker: () => {} },
      poses: makePoses(3),
      requestFrame: () => {
        throw new ReferenceError("requestAnimationFrame is not defined");
      },
      signal: controller.signal,
    });

    expect(await settledWithin(promise)).toBe("rejected: requestAnimationFrame is not defined");
    expect(removed.mock.calls.filter(([type]) => type === "abort")).toHaveLength(
      added.mock.calls.filter(([type]) => type === "abort").length,
    );
  });
});
