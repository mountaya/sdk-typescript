import { afterEach, expect, test, vi } from "vite-plus/test";

import type { RouteGeometry } from "@mountaya/elements/camera";
import { createCameraPlan } from "@mountaya/elements/camera";

import {
  createDefaultStudioSeams,
  createInertStudioSeams,
  localStudioStorage,
  manualClock,
  memoryStudioStorage,
  systemClock,
} from "../index.js";
import { studioSeamAbsences } from "./seams.js";

/**
 * The capabilities the studio takes from its host, held to the three properties that make them
 * a seam rather than a bag of options.
 *
 * **Framework-free** is held by `boundary.test.ts`, which refuses React anywhere in this package.
 * **A defined absence** and **totality** are held here, and they are the two a reader is most
 * likely to break: an inert implementation that answered a NEW state would need a new branch in
 * every surface, and a method that threw would take a panel down over a preference.
 */

const originalLocalStorage = globalThis.localStorage;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("localStorage", originalLocalStorage);
  vi.useRealTimers();
});

test("the system clock schedules and cancels", () => {
  vi.useFakeTimers();
  const clock = systemClock();
  const ran = vi.fn();

  const cancel = clock.after(1_000, ran);
  vi.advanceTimersByTime(999);
  expect(ran).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(ran).toHaveBeenCalledTimes(1);

  // Cancelling an already-fired timer is not an error. Every caller is an effect cleanup, which
  // runs whether or not the timer got there first.
  expect(() => {
    cancel();
  }).not.toThrow();
});

test("a cancelled timer never runs", () => {
  vi.useFakeTimers();
  const ran = vi.fn();

  systemClock().after(1_000, ran)();
  vi.advanceTimersByTime(5_000);

  expect(ran).not.toHaveBeenCalled();
});

test("the manual clock fires timers in DUE order, not in armed order", () => {
  // The property a naive array gets wrong, and the one that matters: a four-second banner armed
  // before a one-second rename must not clear the banner first.
  const clock = manualClock();
  const order: string[] = [];

  clock.after(4_000, () => order.push("banner"));
  clock.after(1_000, () => order.push("rename"));

  clock.advance(5_000);

  expect(order).toEqual(["rename", "banner"]);
  expect(clock.now()).toBe(5_000);
});

test("a timer armed from inside a timer waits for the next advance", () => {
  // A hint that re-arms itself each minute would otherwise loop forever the moment a caller
  // advanced by an hour.
  const clock = manualClock();
  let ticks = 0;
  const tick = () => {
    ticks += 1;
    clock.after(60_000, tick);
  };

  clock.after(60_000, tick);
  clock.advance(600_000);

  expect(ticks).toBe(1);
});

test("local storage namespaces what it writes", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    removeItem: (key: string) => store.delete(key),
    setItem: (key: string, value: string) => store.set(key, value),
  });

  const storage = localStudioStorage();
  storage.write("import.routingGuideSeen", "yes");

  // A studio shares a storage area with everything else the host keeps in it. The prefix is the
  // same `mtya` the stylesheet's custom properties and the DOM's data attributes carry.
  expect([...store.keys()]).toEqual(["mtya:import.routingGuideSeen"]);
  expect(storage.read("import.routingGuideSeen")).toBe("yes");

  storage.remove("import.routingGuideSeen");
  expect(storage.read("import.routingGuideSeen")).toBeNull();
});

test("storage that refuses is storage that forgets, not storage that throws", () => {
  // A private-mode Safari window HAS `localStorage` and throws on access; a full quota throws on
  // write. Both are a panel that fails to render, where the read sits in a component body.
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
  });

  const storage = localStudioStorage();

  expect(() => {
    storage.write("import.routingGuideSeen", "yes");
  }).not.toThrow();
  expect(storage.read("import.routingGuideSeen")).toBeNull();
  expect(() => {
    storage.remove("import.routingGuideSeen");
  }).not.toThrow();
});

test("an environment with no storage at all answers the same way", () => {
  vi.stubGlobal("localStorage", undefined);

  const storage = localStudioStorage();
  storage.write("import.routingGuideSeen", "yes");

  expect(storage.read("import.routingGuideSeen")).toBeNull();
});

test("memory storage remembers for its own lifetime and no longer", () => {
  const storage = memoryStudioStorage();
  storage.write("import.routingGuideSeen", "yes");

  expect(storage.read("import.routingGuideSeen")).toBe("yes");
  // A second one is a second session: the point of wiring it is that nothing persists.
  expect(memoryStudioStorage().read("import.routingGuideSeen")).toBeNull();
});

test("the default seams link out and the inert ones do not", () => {
  const defaults = createDefaultStudioSeams();
  const inert = createInertStudioSeams();

  expect(defaults.links.placeAt([6.88, 45.85], "Refuge du Goûter")).toContain(
    "Refuge%20du%20Go%C3%BBter",
  );
  // The stated absence, and the reason it is null rather than an empty string: a surface that
  // gets null renders no row, where a URL that opens nothing is a worse affordance than none.
  expect(inert.links.placeAt([6.88, 45.85])).toBeNull();
});

test("every inert seam answers a state a surface already renders", async () => {
  const inert = createInertStudioSeams();

  // `no_api` rather than a new reason: every surface already handles the browser that cannot,
  // so switching geolocation off needs no new branch anywhere.
  await expect(inert.geolocation.locate()).resolves.toEqual({ ok: false, reason: "no_api" });
  expect(inert.storage.read("import.routingGuideSeen")).toBeNull();
  expect(inert.links.placeAt([0, 0])).toBeNull();
});

test("the inert clock still moves", () => {
  vi.useFakeTimers();
  const ran = vi.fn();

  // A studio whose timers never fire is a studio whose alerts never clear. "Inert" is about
  // capabilities the host may not want, and time is not one of them.
  createInertStudioSeams().clock.after(10, ran);
  vi.advanceTimersByTime(10);

  expect(ran).toHaveBeenCalledTimes(1);
});

test("a seam a tool context leaves out is answered once, by studioSeamAbsences", async () => {
  vi.stubGlobal("crypto", { randomUUID: () => "11111111-2222-3333-4444-555555555555" });
  vi.useFakeTimers();
  const ran = vi.fn();

  // The platform's UUID, never a counter: a predictable id is a choice a test or a replay
  // makes, and a handler that got one by default would mint the same ids in two sessions.
  expect(studioSeamAbsences.ids.next()).toBe("11111111-2222-3333-4444-555555555555");
  // The inert form: a host that named no geolocation is not located through the page.
  await expect(studioSeamAbsences.geolocation.locate()).resolves.toEqual({
    ok: false,
    reason: "no_api",
  });
  await expect(studioSeamAbsences.geolocation.permission()).resolves.toBe("denied");

  studioSeamAbsences.clock.after(10, ran);
  vi.advanceTimersByTime(10);
  expect(ran).toHaveBeenCalledTimes(1);
});

test("the inert assembly holds the same absences, so the two cannot disagree", () => {
  vi.stubGlobal("crypto", { randomUUID: () => "11111111-2222-3333-4444-555555555555" });
  const inert = createInertStudioSeams();

  expect(inert.ids).toBe(studioSeamAbsences.ids);
  expect(inert.ids.next()).toBe("11111111-2222-3333-4444-555555555555");
  expect(inert.geolocation).toBe(studioSeamAbsences.geolocation);
  // The clock and the planner are stateless and built per assembly, so what is compared is the
  // set of members a context may leave out.
  expect(Object.keys(studioSeamAbsences).sort()).toEqual([
    "cameraPlanner",
    "clock",
    "geolocation",
    "ids",
  ]);
  expect(Object.isFrozen(studioSeamAbsences)).toBe(true);
});

test("the formatters follow the locale, which is not the language", () => {
  // The whole reason `locale` is a separate decision: a Swiss French product reads French words
  // and writes Swiss numbers, and one choice cannot express both.
  const swiss = createDefaultStudioSeams("de-CH").formatters.formatNumber(1234.5);
  const french = createDefaultStudioSeams("fr-FR").formatters.formatNumber(1234.5);

  expect(swiss).not.toBe(french);
  expect(createDefaultStudioSeams("en").formatters.formatRelativeTime(-2, "day")).toBe(
    "2 days ago",
  );
});

test("both assemblies resolve a flight, because declining to is not a state a surface renders", () => {
  // Every other seam has an inert twin that answers a state some surface already draws. This one
  // does not, and that asymmetry is the claim worth pinning: a studio with no camera planner
  // would be a preview with a blank canvas, not a capability switched off. What a host varies
  // here is the thread the work runs on.
  const route: RouteGeometry = {
    line: [
      [0, 0],
      [1, 0],
      [2, 0],
    ],
  };
  const plan = createCameraPlan({ mode: "cinematic", shots: [] });

  expect(createDefaultStudioSeams().cameraPlanner.resolveTrack(plan, route).length).toBeGreaterThan(
    0,
  );
  expect(createInertStudioSeams().cameraPlanner.resolveTrack(plan, route).length).toBeGreaterThan(
    0,
  );
});
