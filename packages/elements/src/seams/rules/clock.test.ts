import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { manualClock, repeatEvery, systemClock } from "./clock.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("systemClock", () => {
  test("reads the platform's clock and arms the platform's timers, and cancels them", () => {
    vi.useFakeTimers({ now: 1_000 });
    const clock = systemClock();
    const ran = vi.fn();
    const kept = vi.fn();

    expect(clock.now()).toBe(1_000);

    const cancel = clock.after(500, ran);
    clock.after(500, kept);
    cancel();
    cancel();
    vi.advanceTimersByTime(500);

    expect(ran).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledTimes(1);
    expect(clock.now()).toBe(1_500);
  });
});

describe("manualClock", () => {
  test("reads the instant it was advanced to", () => {
    const clock = manualClock(1_000);

    clock.advance(250);

    expect(clock.now()).toBe(1_250);
  });

  test("never runs a timer cancelled before its instant", () => {
    const clock = manualClock();
    const ran = vi.fn();

    clock.after(1_000, ran)();
    clock.advance(5_000);

    expect(ran).not.toHaveBeenCalled();
  });

  test("runs timers in the order they fall due, not the order they were armed", () => {
    const clock = manualClock();
    const order: string[] = [];

    clock.after(4_000, () => order.push("banner"));
    clock.after(1_000, () => order.push("rename"));
    clock.advance(5_000);

    expect(order).toEqual(["rename", "banner"]);
  });

  test("never runs a timer that an earlier timer of the same advance cancelled", () => {
    // A cleared timer never fires on a real timer queue, whichever task cleared it. A snapshot
    // of the due timers that is run without asking again would fire this one.
    const clock = manualClock();
    const cancelled = vi.fn();
    let cancelLater: () => void = () => undefined;

    clock.after(1_000, () => {
      cancelLater();
    });
    cancelLater = clock.after(2_000, cancelled);

    clock.advance(3_000);

    expect(cancelled).not.toHaveBeenCalled();
  });

  test("leaves a timer armed during an advance for the next one", () => {
    // What keeps a self-rescheduling hint from looping inside one advance.
    const clock = manualClock();
    const order: string[] = [];

    clock.after(1_000, () => {
      order.push("first");
      clock.after(0, () => order.push("armed inside"));
    });

    clock.advance(5_000);
    expect(order).toEqual(["first"]);

    clock.advance(0);
    expect(order).toEqual(["first", "armed inside"]);
  });

  test("cancels safely twice, and after the timer ran", () => {
    const clock = manualClock();
    const ran = vi.fn();
    const cancel = clock.after(10, ran);

    clock.advance(10);
    cancel();
    cancel();

    expect(ran).toHaveBeenCalledTimes(1);
  });
});

describe("repeatEvery", () => {
  test("runs once per interval until its cancel is called", () => {
    const clock = manualClock();
    const ran = vi.fn();
    const cancel = repeatEvery(clock, 1_000, ran);

    clock.advance(999);
    expect(ran).not.toHaveBeenCalled();

    clock.advance(1);
    clock.advance(1_000);
    clock.advance(1_000);
    expect(ran).toHaveBeenCalledTimes(3);

    cancel();
    clock.advance(10_000);
    expect(ran).toHaveBeenCalledTimes(3);
  });

  test("arms the next run after the body, so a slow body never stacks runs behind itself", () => {
    const clock = manualClock();
    const instants: number[] = [];

    repeatEvery(clock, 1_000, () => {
      instants.push(clock.now());
    });

    // One advance past several intervals runs the body once: the next run is armed by the run
    // that just ended, from the instant it ended at.
    clock.advance(3_500);
    clock.advance(1_000);

    expect(instants).toEqual([3_500, 4_500]);
  });

  test("stops when its cancel is called from inside the body", () => {
    const clock = manualClock();
    const ran = vi.fn();
    let cancel: () => void = () => undefined;

    cancel = repeatEvery(clock, 1_000, () => {
      ran();
      cancel();
    });

    clock.advance(1_000);
    clock.advance(1_000);
    clock.advance(1_000);

    expect(ran).toHaveBeenCalledTimes(1);
  });
});
