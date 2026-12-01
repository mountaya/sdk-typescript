import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { manualClock } from "../../seams/rules/clock.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";

const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("studio.alert.show stores the alert in the ui store", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.alert.show", {
    level: "warning",
    message: "Street View isn't available here",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().mapAlert).toEqual({
    level: "warning",
    message: "Street View isn't available here",
  });
});

test("studio.alert.show auto-dismisses after the 4-second window", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.alert.show", { level: "info", message: "Heads up" });
  expect(ctx.ui.getState().mapAlert).not.toBeNull();

  // Advance just past the dismiss window so the timer fires.
  vi.advanceTimersByTime(4000);
  expect(ctx.ui.getState().mapAlert).toBeNull();
});

test("studio.alert.show replaces an in-flight alert without stacking timers", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.alert.show", { level: "info", message: "First" });
  // Halfway into the window, raise a fresh alert; the new one should clear the
  // previous timer so the visible window restarts from this dispatch.
  vi.advanceTimersByTime(2000);
  await bus.dispatch(ctx, "studio.alert.show", { level: "error", message: "Second" });
  expect(ctx.ui.getState().mapAlert).toEqual({ level: "error", message: "Second" });

  // Two more seconds is past the first timer's would-have-been firing point;
  // the alert must still be visible because the timer was reset.
  vi.advanceTimersByTime(2000);
  expect(ctx.ui.getState().mapAlert).toEqual({ level: "error", message: "Second" });

  // Another two seconds carries this dispatch past its own window; the alert
  // now clears.
  vi.advanceTimersByTime(2000);
  expect(ctx.ui.getState().mapAlert).toBeNull();
});

test("studio.alert.show rejects an unknown level at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.alert.show", {
    level: "success",
    message: "Heads up",
  });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().mapAlert).toBeNull();
});

test("studio.alert.show rejects an empty message", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.alert.show", { level: "info", message: "" });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().mapAlert).toBeNull();
});

test("two studios on one page each clear their own alert, whatever the other shows", async () => {
  const bus = studioToolBus();
  const first = { ...makeCtx(), clock: manualClock() };
  const second = { ...makeCtx(), clock: manualClock() };

  await bus.dispatch(first, "studio.alert.show", { level: "info", message: "from the first" });
  await bus.dispatch(second, "studio.alert.show", { level: "info", message: "from the second" });
  first.clock.advance(4000);
  second.clock.advance(4000);

  expect(first.ui.getState().mapAlert).toBeNull();
  expect(second.ui.getState().mapAlert).toBeNull();
});

test("a dismiss in one studio leaves the other studio's alert to clear on its own time", async () => {
  const bus = studioToolBus();
  const first = { ...makeCtx(), clock: manualClock() };
  const second = { ...makeCtx(), clock: manualClock() };

  await bus.dispatch(first, "studio.alert.show", { level: "warning", message: "still up" });
  await bus.dispatch(second, "studio.alert.dismiss", {});
  expect(first.ui.getState().mapAlert).not.toBeNull();

  first.clock.advance(4000);
  expect(first.ui.getState().mapAlert).toBeNull();
});

test("one studio's pending dismiss follows its store across the contexts a host builds per dispatch", async () => {
  const bus = studioToolBus();
  const clock = manualClock();
  const shown = { ...makeCtx(), clock };
  // A host is free to assemble a context per dispatch: the store is what the two share.
  const later = { ...shown };

  await bus.dispatch(shown, "studio.alert.show", { level: "info", message: "First" });
  clock.advance(2000);
  await bus.dispatch(later, "studio.alert.show", { level: "error", message: "Second" });
  clock.advance(2000);
  expect(shown.ui.getState().mapAlert).toEqual({ level: "error", message: "Second" });

  clock.advance(2000);
  expect(shown.ui.getState().mapAlert).toBeNull();
});

test("a context that names no clock waits on the absence the seams state, and on no clock of the handler's own", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const after = vi.spyOn(studioSeamAbsences.clock, "after");

  await bus.dispatch(ctx, "studio.alert.show", { level: "info", message: "Heads up" });

  expect(after).toHaveBeenCalledTimes(1);
  expect(after).toHaveBeenCalledWith(4000, expect.any(Function));
  after.mockRestore();
});

test("studio.alert.dismiss clears the visible alert and cancels its timer", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.alert.show", { level: "warning", message: "Heads up" });
  await bus.dispatch(ctx, "studio.alert.dismiss", {});
  expect(ctx.ui.getState().mapAlert).toBeNull();

  // The dismiss must have cancelled the pending timer; advancing past the
  // window must not re-clear (and must not set anything else).
  vi.advanceTimersByTime(4000);
  expect(ctx.ui.getState().mapAlert).toBeNull();
});
