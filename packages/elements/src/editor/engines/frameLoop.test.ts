// @vitest-environment happy-dom

import { describe, expect, test } from "vite-plus/test";

import { FrameLoopEngine, type FrameScheduler } from "./frameLoop.js";

/** steppedFrames is a scheduler a test runs by hand, at the timestamps it names. */
const steppedFrames = (): FrameScheduler & {
  pending: () => number;
  run: (timeMs: number) => void;
} => {
  const callbacks = new Map<number, (timeMs: number) => void>();
  let lastHandle = 0;

  return {
    cancelFrame: (handle) => {
      callbacks.delete(handle);
    },
    pending: () => callbacks.size,
    requestFrame: (callback) => {
      lastHandle += 1;
      callbacks.set(lastHandle, callback);

      return lastHandle;
    },
    run: (timeMs) => {
      const due = [...callbacks.values()];
      callbacks.clear();
      for (const callback of due) {
        callback(timeMs);
      }
    },
  };
};

/** hide sets whether the document reads as hidden, and tells its listeners. */
const hide = (hidden: boolean): void => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("a frame loop", () => {
  test("hands every frame one callback, built once for the life of the loop", () => {
    const frames = steppedFrames();
    const handed = new Set<(timeMs: number) => void>();
    const requestFrame = frames.requestFrame;
    frames.requestFrame = (callback) => {
      handed.add(callback);

      return requestFrame(callback);
    };
    const loop = new FrameLoopEngine(
      () => {},
      () => true,
      { fps: 60, scheduler: frames },
    );

    loop.ensure();
    for (const timeMs of [0, 16, 33, 50]) {
      frames.run(timeMs);
    }
    loop.stop();
    loop.ensure();

    expect(handed.size).toBe(1);
    loop.dispose();
  });

  test("steps once an interval has passed on the frames' own timestamps, and no sooner", () => {
    const frames = steppedFrames();
    const steps: number[] = [];
    const loop = new FrameLoopEngine(
      (timeMs) => steps.push(timeMs),
      () => true,
      {
        fps: 10,
        scheduler: frames,
      },
    );

    loop.ensure();
    for (const timeMs of [0, 40, 99, 100, 150, 230]) {
      frames.run(timeMs);
    }

    expect(steps).toEqual([0, 100, 230]);
    loop.dispose();
  });

  test("schedules no frame with nothing to animate, and ends at the frame that finds nothing", () => {
    const frames = steppedFrames();
    let wanted = false;
    const loop = new FrameLoopEngine(
      () => {},
      () => wanted,
      { fps: 10, scheduler: frames },
    );

    loop.ensure();
    expect(frames.pending()).toBe(0);

    wanted = true;
    loop.ensure();
    expect(frames.pending()).toBe(1);
    wanted = false;
    frames.run(0);

    expect(frames.pending()).toBe(0);
    loop.dispose();
  });

  test("pauses while the document is hidden and steps on the first frame once it shows", () => {
    const frames = steppedFrames();
    const steps: number[] = [];
    const loop = new FrameLoopEngine(
      (timeMs) => steps.push(timeMs),
      () => true,
      {
        fps: 10,
        scheduler: frames,
      },
    );
    loop.ensure();
    frames.run(0);

    hide(true);
    expect(frames.pending()).toBe(0);
    hide(false);
    frames.run(20);

    expect(steps).toEqual([0, 20]);
    loop.dispose();
  });

  test("never starts for a user who asked for reduced motion", () => {
    const frames = steppedFrames();
    const loop = new FrameLoopEngine(
      () => {},
      () => true,
      {
        fps: 10,
        prefersReducedMotion: () => true,
        scheduler: frames,
      },
    );

    loop.ensure();

    expect(frames.pending()).toBe(0);
    loop.dispose();
  });

  test("disposed, leaves no frame and starts no other, a document that shows again included", () => {
    const frames = steppedFrames();
    const loop = new FrameLoopEngine(
      () => {},
      () => true,
      { fps: 10, scheduler: frames },
    );
    loop.ensure();

    loop.dispose();
    hide(false);
    loop.ensure();

    expect(frames.pending()).toBe(0);
  });
});
