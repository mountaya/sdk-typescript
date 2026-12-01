// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  type CameraPlan,
  cameraPlanGenerators,
  type RouteGeometry,
  representativeStillFraction,
} from "@mountaya/elements/camera";
import type { MapClient } from "@mountaya/elements/editor";
import { createUiStore, type UiStoreApi, type VideoExport } from "@mountaya/studio";

// A dispatch spy captures the preview verbs the hook sends; the hook reads the live status
// off the studio's store at the debounce's fire time, so the stand-in hands back a real UI
// store each test seeds with the transport state under test.
//
// It answers as the tools do: a seek says whether it parked the camera, and every other verb
// answers no data.
const seekParks = { current: true };
const dispatch = vi.fn(async (name: string, _input: unknown) =>
  name === "studio.video.preview.seek"
    ? { data: { parked: seekParks.current }, ok: true as const, summary: "" }
    : { ok: true as const, summary: "" },
);
const uiStore: UiStoreApi = createUiStore();

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // Both published seams the hook reads, stubbed together: the studio's own dispatcher, so
  // the spy records `(name, input)`, and the store handle it reads the live status off.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStoreApi: () => uiStore,
}));
const { usePreviewPlanRefresh } = await import("./usePreviewPlanRefresh.js");

// A short two-point route so the Smart/Drone generators yield a real plan with an intro
// establishing beat, so representativeStillFraction lands inside the travel (not 0).
const route: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

// A placeholder is enough: the hook reads the client for its truthiness gate (a live wizard
// map) and for identity in its effect, and never calls a method on it.
const liveClient = {} as MapClient;

const smartPlan = (targetDurationMs: number): CameraPlan =>
  cameraPlanGenerators.smart(route, { targetDurationMs });

const dronePlan = (targetDurationMs: number): CameraPlan =>
  cameraPlanGenerators.drone(route, { targetDurationMs });

/** seededVideo opens the wizard slice on the given transport status the fire-time read observes. */
const seededVideo = (status: VideoExport["status"]): VideoExport => ({
  itineraryId: "itin-1",
  plan: smartPlan(20_000),
  route,
  segmentId: null,
  status,
  step: "format",
});

// The spy is typed off a zero-arg factory, so its recorded calls are read through this
// call shape (tool name, input) rather than the empty tuple TS infers.
type DispatchCall = [name: string, input: { fraction: number }];

/** seekCalls returns the payloads of every preview.seek the spy bus captured. */
const seekCalls = (): { fraction: number }[] =>
  (dispatch.mock.calls as unknown as DispatchCall[])
    .filter((call) => call[0] === "studio.video.preview.seek")
    .map((call) => call[1]);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  dispatch.mockClear();
  seekParks.current = true;
});

test("a burst of parked plan edits coalesces into one re-park at the latest plan's fraction", async () => {
  vi.useFakeTimers();
  uiStore.getState().setVideoExport(seededVideo({ kind: "idle" }));
  const first = smartPlan(20_000);
  const second = smartPlan(30_000);
  const third = smartPlan(40_000);

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(liveClient, plan), {
    initialProps: { plan: first },
  });
  // The first plan with a live map is the baseline PreviewMap already parked, so it never
  // dispatches; clear anything before exercising the edits.
  dispatch.mockClear();

  // Two edits inside the debounce window collapse to a single refresh.
  rerender({ plan: second });
  await vi.advanceTimersByTimeAsync(100);
  rerender({ plan: third });
  await vi.advanceTimersByTimeAsync(300);

  const seeks = seekCalls();
  expect(seeks).toHaveLength(1);
  // The one re-park parks at the LATEST plan's representative fraction, then pauses, and
  // never starts a flight while parked.
  expect(seeks[0]).toEqual({ fraction: representativeStillFraction(third) });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.pause", {});
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.start", {});
});

test("switching the camera mode while parked re-parks at the representative fraction, not frame 0", async () => {
  vi.useFakeTimers();
  uiStore.getState().setVideoExport(seededVideo({ kind: "idle" }));
  const smart = smartPlan(20_000);
  const drone = dronePlan(20_000);

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(liveClient, plan), {
    initialProps: { plan: smart },
  });
  dispatch.mockClear();

  rerender({ plan: drone });
  await vi.advanceTimersByTimeAsync(300);

  const seeks = seekCalls();
  expect(seeks).toHaveLength(1);
  // The parked seek lands on the new mode's representative travelling fraction (strictly
  // past frame 0), so the preview shows the selected style rather than the opening reveal.
  expect(seeks[0]?.fraction).toBe(representativeStillFraction(drone));
  expect(seeks[0]?.fraction).toBeGreaterThan(0);
});

test("a plan change over a preview its reader parked parks again on the new plan, and pauses so Play starts it over", async () => {
  vi.useFakeTimers();
  // The reader scrubbed: the camera rests on a frame of the plan as it was.
  uiStore.getState().setVideoExport(seededVideo({ fraction: 0.7, kind: "parked" }));
  const first = smartPlan(20_000);
  const second = dronePlan(20_000);

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(liveClient, plan), {
    initialProps: { plan: first },
  });
  dispatch.mockClear();

  rerender({ plan: second });
  await vi.advanceTimersByTimeAsync(300);

  // The frame parked on belonged to the plan that left, so the park is the new plan's own
  // still, and the pause after it lands the status on idle: the next Play flies the whole plan.
  expect(seekCalls()).toEqual([{ fraction: representativeStillFraction(second) }]);
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.pause", {});
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.start", {});
});

test("a plan change while previewing restarts the flight from the beginning", async () => {
  vi.useFakeTimers();
  uiStore.getState().setVideoExport(seededVideo({ fraction: 0.4, kind: "previewing" }));
  const first = smartPlan(20_000);
  const second = smartPlan(30_000);

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(liveClient, plan), {
    initialProps: { plan: first },
  });
  dispatch.mockClear();

  rerender({ plan: second });
  await vi.advanceTimersByTimeAsync(300);

  // While a rehearsal is playing a plan edit restarts the flight (frame 0), never a
  // parked re-seek.
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.start", {});
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.seek", expect.anything());
});

test("no refresh fires until the wizard map is live", async () => {
  vi.useFakeTimers();
  uiStore.getState().setVideoExport(seededVideo({ kind: "idle" }));
  const first = smartPlan(20_000);
  const second = smartPlan(30_000);

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(null, plan), {
    initialProps: { plan: first },
  });
  dispatch.mockClear();

  rerender({ plan: second });
  await vi.advanceTimersByTimeAsync(300);

  // A null client means there is no map to fly, so the plan is only recorded as the
  // baseline and nothing is dispatched.
  expect(dispatch).not.toHaveBeenCalled();
});

test("a re-park a newer command overtook is not paused, since the pause would stop that command", async () => {
  // The reader presses Play while the re-park's seek still warms. The seek then answers that it
  // parked nothing, and the flight that overtook it is left running.
  vi.useFakeTimers();
  uiStore.getState().setVideoExport(seededVideo({ kind: "idle" }));
  seekParks.current = false;

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(liveClient, plan), {
    initialProps: { plan: smartPlan(20_000) },
  });
  dispatch.mockClear();

  rerender({ plan: smartPlan(30_000) });
  await vi.advanceTimersByTimeAsync(300);

  expect(seekCalls()).toHaveLength(1);
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.pause", {});
});

test("a plan change while a recording runs leaves the camera to the recording", async () => {
  // A seek is refused while a recording runs, and its camera is the recording's.
  vi.useFakeTimers();
  uiStore
    .getState()
    .setVideoExport(seededVideo({ fraction: 0.4, kind: "recording", phase: "recording" }));

  const { rerender } = renderHook(({ plan }) => usePreviewPlanRefresh(liveClient, plan), {
    initialProps: { plan: smartPlan(20_000) },
  });
  dispatch.mockClear();

  rerender({ plan: smartPlan(30_000) });
  await vi.advanceTimersByTimeAsync(300);

  expect(dispatch).not.toHaveBeenCalled();
});
