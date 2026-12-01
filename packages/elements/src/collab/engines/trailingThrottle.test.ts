import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { CollabSignal } from "@mountaya/client/events";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { CollabEngine, LIVE_SEGMENT_THROTTLE_MS } from "./session.js";
import { TrailingThrottle } from "./trailingThrottle.js";

/**
 * The throttle two callers share, under a fake clock.
 *
 * It paces a high-frequency local signal down to a network or a render cadence (a collaboration
 * session's selection and draft sends, and the segment editor's live elevation write), and the
 * property both callers need is the TRAILING one: the closing value of a burst lands inside the
 * final window, so a throttle without a guaranteed last flush drops precisely the value that
 * mattered.
 *
 * `leading` is the only thing they disagree about, so it is the only option, and both settings
 * are exercised here rather than only the default. An option with one tested branch is an option
 * whose other branch is a guess.
 */

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("without a leading edge, a burst flushes once, at the end of the window", () => {
  const flushed: string[] = [];
  const throttle = new TrailingThrottle<string>(100, (value) => flushed.push(value));

  throttle.push("a");
  throttle.push("b");
  throttle.push("c");

  // Nothing yet: the first push ARMS the window rather than firing in it, which is right for a
  // network cadence where the first move of a burst is no more urgent than the second.
  expect(flushed).toEqual([]);

  vi.advanceTimersByTime(100);

  // And the LAST value, not the first. A throttle that kept the first would pace a drag by
  // sending where the pointer was three frames ago rather than where it is.
  expect(flushed).toEqual(["c"]);
});

test("with a leading edge, the first push of an idle burst lands at once", () => {
  const flushed: string[] = [];
  const throttle = new TrailingThrottle<string>(100, (value) => flushed.push(value), {
    leading: true,
  });

  throttle.push("a");

  // The case this option exists for: the editor's first routed emit is the one the reader is
  // waiting on, and a profile that appears one window late reads as lag.
  expect(flushed).toEqual(["a"]);

  throttle.push("b");
  throttle.push("c");
  expect(flushed).toEqual(["a"]);

  vi.advanceTimersByTime(100);
  expect(flushed).toEqual(["a", "c"]);
});

test("a leading flush opens the window from itself, not a full interval later", () => {
  // The arithmetic a hand-rolled throttle gets wrong. After a leading flush the trailing timer
  // has to wait the REMAINDER of the window; waiting a fresh interval on top of the time already
  // spent reads as a pause rather than as a cadence, and compounds over a long drag.
  const flushed: string[] = [];
  const throttle = new TrailingThrottle<string>(100, (value) => flushed.push(value), {
    leading: true,
  });

  throttle.push("a");
  expect(flushed).toEqual(["a"]);

  vi.advanceTimersByTime(60);
  throttle.push("b");

  vi.advanceTimersByTime(40);
  expect(flushed).toEqual(["a", "b"]);
});

test("an idle throttle leads again, so two separate gestures both land immediately", () => {
  const flushed: string[] = [];
  const throttle = new TrailingThrottle<string>(100, (value) => flushed.push(value), {
    leading: true,
  });

  throttle.push("a");
  vi.advanceTimersByTime(500);
  throttle.push("b");

  expect(flushed).toEqual(["a", "b"]);
});

test("cancel drops the pending value and the window with it", () => {
  const flushed: string[] = [];
  const throttle = new TrailingThrottle<string>(100, (value) => flushed.push(value));

  throttle.push("a");
  throttle.cancel();
  vi.advanceTimersByTime(500);

  // A disposed session or a cleared draft leaves no trailing send to fire after teardown.
  expect(flushed).toEqual([]);

  // And the window is reset, not merely the timer: the next push starts a fresh burst, which is
  // what makes `cancel()` the right call when the SUBJECT changes rather than only at teardown.
  // The segment editor depends on exactly this: a route that resolves after a NoRoute must
  // reach the panel at once rather than waiting out a window nobody is in.
  const leading = new TrailingThrottle<string>(100, (value) => flushed.push(value), {
    leading: true,
  });
  leading.push("x");
  leading.cancel();
  leading.push("y");

  expect(flushed).toEqual(["x", "y"]);
});

test("a draft leaves on the wire at the published cadence", async () => {
  // The constant is published because a segment editor paces its own live writes on it: the
  // cadence a peer's preview advances at is the one the local editor renders at. What is read here
  // is the wire's half, that the session's draft send is paced by this number and no other.
  const sent: CollabSignal["type"][] = [];
  const session = new CollabEngine({
    bus: { dispatchUnsafe: () => undefined },
    ctx: { viewer: { getUserId: () => "me" } },
    resource: { id: "itin-1", kind: "itineraries" },
    tools: {
      changeApply: "host/changed",
      listApply: "host/listing-changed",
      lockClear: "host/lock-released",
      lockSet: "host/lock-taken",
      lockSnapshot: "host/locks-arrived",
      peerDraftClear: "host/sketch-ended",
      peerDraftSet: "host/sketch-advanced",
      peerSelectionSet: "host/selection-changed",
      presenceClear: "host/member-left",
      presenceSet: "host/member-joined",
      presenceSnapshot: "host/roster-arrived",
    },
    transport: {
      sendSignal: async (_resource, signal) => {
        sent.push(signal.type);

        return { ok: true };
      },
      subscribeEditor: () => () => {},
      subscribeList: () => () => {},
    },
  });

  session.sendDraft({ id: "seg-1", kind: "segment" }, { pts: 1 });
  await vi.advanceTimersByTimeAsync(LIVE_SEGMENT_THROTTLE_MS - 1);
  expect(sent).toEqual([]);

  await vi.advanceTimersByTimeAsync(1);
  expect(sent).toEqual(["draft.update"]);

  session.dispose();
});

test("a backward step of the wall clock holds back neither the next leading flush nor a trailing one", () => {
  // The window is kept by the timer that closes it. Measured instead by reading the wall clock at
  // two moments, a step backwards between them (a network time correction, a clock set by hand)
  // reads as a negative interval: the window looks unfinished, the leading flush is withheld, and
  // the trailing timer is armed for the whole step on top of the interval.
  const flushed: string[] = [];
  const throttle = new TrailingThrottle<string>(100, (value) => flushed.push(value), {
    leading: true,
  });

  throttle.push("a");
  vi.advanceTimersByTime(200);
  vi.setSystemTime(Date.now() - 3_600_000);

  throttle.push("b");
  expect(flushed).toEqual(["a", "b"]);

  throttle.push("c");
  vi.advanceTimersByTime(100);
  expect(flushed).toEqual(["a", "b", "c"]);
});

test.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
  "a window of %s milliseconds is refused at construction, by name",
  (intervalMs) => {
    // A timer handed any of these fires at once, so the throttle would pace nothing while reading as
    // a setting: every push would flush on the next turn of the event loop.
    const build = (): TrailingThrottle<string> =>
      new TrailingThrottle<string>(intervalMs, () => {});

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(`TrailingThrottle: intervalMs is ${String(intervalMs)}`);
  },
);

test.each([0, 0.5, 60, 2 ** 31 - 1])(
  "a window of %s milliseconds is one a timer keeps",
  (intervalMs) => {
    const flushed: string[] = [];
    const throttle = new TrailingThrottle<string>(intervalMs, (value) => flushed.push(value));

    throttle.push("a");
    vi.advanceTimersByTime(intervalMs);

    expect(flushed).toEqual(["a"]);
  },
);
