import { afterEach, expect, test, vi } from "vite-plus/test";

import { browserGeolocation, inertGeolocation } from "./geolocation.js";

/**
 * The seam that decides where a device fix comes from, held to the one property everything
 * above it is built on: **it never throws and never rejects.**
 *
 * Three different things go wrong when a map asks for a position (the viewer refuses, the
 * sensor does not answer, the environment has no such API), and a surface answers each of them
 * differently. A rejected promise collapses all three into one `catch` that has to read a
 * message to tell them apart, which is how "this browser cannot" ends up reported to people
 * who had simply pressed "block".
 */

const originalNavigator = globalThis.navigator;

afterEach(() => {
  vi.stubGlobal("navigator", originalNavigator);
});

test("an environment with no navigator answers no_api rather than throwing", async () => {
  // Server-side rendering and a worker both land here. Read directly, the missing API is a
  // thrown ReferenceError from inside a camera method, which is not something a caller can
  // branch on.
  vi.stubGlobal("navigator", undefined);

  await expect(browserGeolocation().locate()).resolves.toEqual({ ok: false, reason: "no_api" });
});

test("a browser without the capability answers no_api too", async () => {
  vi.stubGlobal("navigator", {});

  await expect(browserGeolocation().locate()).resolves.toEqual({ ok: false, reason: "no_api" });
});

test("a fix carries the coordinate and how precise it is", async () => {
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (success: (position: unknown) => void) => {
        success({ coords: { accuracy: 25, latitude: 45.85, longitude: 6.88 } });
      },
    },
  });

  // The accuracy travels WITH the position because framing a camera needs both: a coarse
  // network fix zoomed to street level would claim a precision it does not have.
  await expect(browserGeolocation().locate()).resolves.toEqual({
    accuracyMeters: 25,
    ok: true,
    position: [6.88, 45.85],
  });
});

test("a refusal and a silent sensor are two different answers", async () => {
  const fail = (code: number) => ({
    geolocation: {
      getCurrentPosition: (_success: unknown, error: (failure: unknown) => void) => {
        error({ PERMISSION_DENIED: 1, code });
      },
    },
  });

  vi.stubGlobal("navigator", fail(1));
  await expect(browserGeolocation().locate()).resolves.toEqual({ ok: false, reason: "denied" });

  // POSITION_UNAVAILABLE and TIMEOUT are both "ask again later"; a refusal is not.
  vi.stubGlobal("navigator", fail(3));
  await expect(browserGeolocation().locate()).resolves.toEqual({
    ok: false,
    reason: "unavailable",
  });
});

test("a fix is asked for coarse, cached and bounded", async () => {
  const getCurrentPosition = vi.fn();
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

  void browserGeolocation().locate();

  // A coarse fix arrives in seconds and is enough to frame a camera; the high-accuracy GPS
  // fallback would slow the move with no visible benefit, and an unbounded wait leaves a
  // control spinning over a sensor that will never answer.
  expect(getCurrentPosition.mock.calls[0]?.[2]).toEqual({
    enableHighAccuracy: false,
    maximumAge: 60_000,
    timeout: 10_000,
  });
});

test("the caller can widen the wait and the cache", async () => {
  const getCurrentPosition = vi.fn();
  vi.stubGlobal("navigator", { geolocation: { geolocation: {}, getCurrentPosition } });

  void browserGeolocation().locate({ maximumAgeMs: 0, timeoutMs: 30_000 });

  expect(getCurrentPosition.mock.calls[0]?.[2]).toEqual({
    enableHighAccuracy: false,
    maximumAge: 0,
    timeout: 30_000,
  });
});

test("the permission question costs nothing and answers unknown when it cannot be asked", async () => {
  vi.stubGlobal("navigator", {});
  await expect(browserGeolocation().permission()).resolves.toBe("unknown");

  // A browser that HAS the Permissions API may still refuse the descriptor. That is not
  // "prompt": a surface that read it as one would front a prompt the browser will not raise.
  vi.stubGlobal("navigator", {
    permissions: {
      query: () => {
        throw new Error("unsupported descriptor");
      },
    },
  });
  await expect(browserGeolocation().permission()).resolves.toBe("unknown");

  vi.stubGlobal("navigator", { permissions: { query: async () => ({ state: "granted" }) } });
  await expect(browserGeolocation().permission()).resolves.toBe("granted");
});

test("neither member of the browser's seam rejects, whatever the environment does", async () => {
  // The contract a seam of the host's own is held to, kept by the default one: a Permissions
  // API whose query rejects, and a geolocation API that reports an error of an unknown code.
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (_fix: unknown, refuse: (error: unknown) => void) => {
        refuse({ code: 99, PERMISSION_DENIED: 1 });
      },
    },
    permissions: { query: () => Promise.reject(new Error("no such descriptor")) },
  });

  await expect(browserGeolocation().permission()).resolves.toBe("unknown");
  await expect(browserGeolocation().locate()).resolves.toEqual({
    ok: false,
    reason: "unavailable",
  });
});

test("the inert seam answers exactly as a browser with no capability does", async () => {
  // The whole reason it answers `no_api` rather than a new reason: switching geolocation off is
  // a decision a consumer makes, and it must not need a new branch in any surface. Every one of
  // them already handles the browser that cannot.
  await expect(inertGeolocation.locate()).resolves.toEqual({ ok: false, reason: "no_api" });
  await expect(inertGeolocation.permission()).resolves.toBe("denied");
});
