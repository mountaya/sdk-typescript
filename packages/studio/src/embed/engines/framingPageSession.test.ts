import { expect, test, vi } from "vite-plus/test";

import { SessionTokenEngine } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { systemClock } from "@mountaya/elements/seams";

import { manualClock } from "../../seams/rules/clock.js";
import {
  REQUEST_SESSION_TOKEN_MESSAGE,
  SET_ITINERARY_MESSAGE,
  SET_SESSION_TOKEN_MESSAGE,
} from "../rules/bridgeMessages.js";
import {
  askFramingPageForSession,
  FRAMING_PAGE_SESSION_TIMEOUT_MS,
  type FramingPageMessage,
  type FramingPageWindow,
} from "./framingPageSession.js";

const TOKEN = "sess_eyJzdXJmYWNlIjoiYXBpIn0.c2lnbmF0dXJl";

const answer = {
  expiresAt: "2026-10-27T12:05:00Z",
  token: TOKEN,
  type: SET_SESSION_TOKEN_MESSAGE,
};

/**
 * framedWindow is an embed's window inside a page: the parent records what it is posted, and
 * `deliver` hands the embed a message as the browser would, from the window named.
 */
const framedWindow = () => {
  const listeners = new Set<(event: FramingPageMessage) => void>();
  const parent = { postMessage: vi.fn() };
  const window: FramingPageWindow = {
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    parent,
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
  };

  return {
    deliver: (data: unknown, source: unknown = parent) => {
      for (const listener of [...listeners]) {
        listener({ data, source });
      }
    },
    listeners,
    parent,
    window,
  };
};

test("an ask posts the request to the framing page and resolves with its answer", async () => {
  const frame = framedWindow();
  const asked = askFramingPageForSession({ clock: manualClock(), embed: frame.window });

  expect(frame.parent.postMessage).toHaveBeenCalledWith(
    { type: REQUEST_SESSION_TOKEN_MESSAGE },
    "*",
  );

  frame.deliver(answer);

  await expect(asked).resolves.toEqual({
    expires_at: new Date("2026-10-27T12:05:00Z"),
    token: TOKEN,
    user_id: null,
  });
  // The listener goes with the answer.
  expect(frame.listeners.size).toBe(0);
});

test("an ask hears the framing page alone", async () => {
  const frame = framedWindow();
  const clock = manualClock();
  const asked = askFramingPageForSession({ clock, embed: frame.window });

  // A frame beside the embed, a popup, a frame inside it: none of them is the framing page.
  frame.deliver(answer, { postMessage: vi.fn() });
  frame.deliver(answer, null);
  clock.advance(FRAMING_PAGE_SESSION_TIMEOUT_MS);

  await expect(asked).rejects.toThrow(MountayaElementsError);
});

test("an ask passes over a message that is not a session token and waits on", async () => {
  const frame = framedWindow();
  const asked = askFramingPageForSession({ clock: manualClock(), embed: frame.window });

  frame.deliver({ itineraryId: "itin-1", type: SET_ITINERARY_MESSAGE });
  frame.deliver({ ...answer, token: "pk_test_123" });
  frame.deliver("mountaya:setSessionToken");
  expect(frame.listeners.size).toBe(1);

  frame.deliver(answer);

  await expect(asked).resolves.toMatchObject({ token: TOKEN });
});

test("an ask the framing page does not answer rejects at its deadline and holds nothing", async () => {
  const frame = framedWindow();
  const clock = manualClock();
  const asked = askFramingPageForSession({ clock, timeoutMs: 2_000, embed: frame.window });

  clock.advance(1_999);
  expect(frame.listeners.size).toBe(1);
  clock.advance(1);

  await expect(asked).rejects.toThrow("answered no session token within 2000 ms");
  expect(frame.listeners.size).toBe(0);

  // An answer that arrives late settles nothing.
  frame.deliver(answer);
  await expect(asked).rejects.toThrow(MountayaElementsError);
});

test("an answer cancels the deadline", async () => {
  const frame = framedWindow();
  const clock = manualClock();
  const asked = askFramingPageForSession({ clock, embed: frame.window });

  frame.deliver(answer);
  clock.advance(FRAMING_PAGE_SESSION_TIMEOUT_MS);

  await expect(asked).resolves.toMatchObject({ token: TOKEN });
});

test("an embed that is not framed is refused, with nothing posted and nothing heard", async () => {
  // A top-level page is its own parent, so the request would reach only itself.
  interface TopWindow extends FramingPageWindow {
    readonly postMessage: (message: unknown, targetOrigin: string) => void;
  }

  const listeners = new Set<(event: FramingPageMessage) => void>();
  const postMessage = vi.fn();
  const top: TopWindow = {
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    get parent() {
      return top;
    },
    postMessage,
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
  };

  await expect(askFramingPageForSession({ clock: manualClock(), embed: top })).rejects.toThrow(
    "the embed is not framed",
  );
  expect(postMessage).not.toHaveBeenCalled();
  expect(listeners.size).toBe(0);
});

test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])(
  "an ask refuses a timeoutMs of %s",
  (timeoutMs) => {
    expect(() =>
      askFramingPageForSession({ clock: manualClock(), timeoutMs, embed: framedWindow().window }),
    ).toThrow(MountayaElementsError);
  },
);

test("a SessionTokenEngine over the ask asks the framing page again a minute before the answer expires", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-27T12:00:00Z") });
  try {
    const frame = framedWindow();
    const engine = new SessionTokenEngine({
      mint: () => askFramingPageForSession({ clock: systemClock(), embed: frame.window }),
    });
    const unsubscribe = engine.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(0);
    expect(frame.parent.postMessage).toHaveBeenCalledTimes(1);

    // The page's endpoint answered a token with five minutes left.
    frame.deliver(answer);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot()).toMatchObject({ isLoading: false, token: TOKEN });

    // Not at a fixed interval, and not after the token is spent: a minute before its expiry.
    await vi.advanceTimersByTimeAsync(3 * 60_000 + 59_000);
    expect(frame.parent.postMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(frame.parent.postMessage).toHaveBeenCalledTimes(2);

    // The renewal lands in place, and the engine holds the newer token.
    const renewed = "sess_eyJzdXJmYWNlIjoiYXBpIn0.cmVuZXdlZA";
    frame.deliver({ ...answer, expiresAt: "2026-10-27T12:09:00Z", token: renewed });
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().token).toBe(renewed);

    unsubscribe();
    engine.dispose();
  } finally {
    vi.useRealTimers();
  }
});

test("a SessionTokenEngine over an ask the page never answers keeps its token and tries again", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-27T12:00:00Z") });
  try {
    const frame = framedWindow();
    const engine = new SessionTokenEngine({
      mint: () => askFramingPageForSession({ clock: systemClock(), embed: frame.window }),
    });
    const unsubscribe = engine.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(FRAMING_PAGE_SESSION_TIMEOUT_MS);
    expect(engine.getSnapshot().error).toBeInstanceOf(MountayaElementsError);
    // The unanswered ask left no listener behind.
    expect(frame.listeners.size).toBe(0);

    // The engine asks again on its own schedule, and the answer then lands.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(frame.parent.postMessage.mock.calls.length).toBeGreaterThan(1);
    frame.deliver(answer);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().token).toBe(TOKEN);

    unsubscribe();
    engine.dispose();
  } finally {
    vi.useRealTimers();
  }
});
