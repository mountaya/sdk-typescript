// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { cameraPlanGenerators, type RouteGeometry } from "@mountaya/elements/camera";
import { createUiStore, type UiStoreApi, type VideoExport } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Slider reads matchMedia; happy-dom omits it.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

// A spy captures the preview tools the transport dispatches. The controls read their dispatch
// through useStudioDispatch, which is stubbed below to hand back the spy.
const dispatch = vi.fn(async () => ({ ok: true as const, summary: "" }));

/** observe is the bus's observation half: it records each listener the transport puts on it. */
const observe = vi.fn(() => () => {});

/** bus is the provider's bus: the spy, and an observation half that records who listens. */
const bus = { dispatch, dispatchUnsafe: dispatch, observe };

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
const { PreviewControls } = await import("./PreviewControls.js");

const route: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

/** plan is a stable Smart plan whose duration the readout maps the scrubber fraction onto. */
const plan = cameraPlanGenerators.smart(route, { targetDurationMs: 20_000 });

/**
 * idleVideo seeds the wizard slice on an idle status, so the live preview fraction is
 * 0: the paused state, in which the thumb follows a drag from local state alone.
 */
const idleVideo = (): VideoExport => ({
  itineraryId: "itin-1",
  plan,
  route,
  segmentId: null,
  status: { kind: "idle" },
  step: "format",
});

const renderControls = (): UiStoreApi => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(idleVideo());

  render(
    <StudioProvider data={{ bus, store: uiStore }}>
      <MantineProvider>
        <PreviewControls plan={plan} />
      </MantineProvider>
    </StudioProvider>,
  );

  return uiStore;
};

beforeEach(() => {
  dispatch.mockClear();
  observe.mockClear();
});

/**
 * trackRect stubs the slider track's geometry so a pointer drag computes a real
 * fraction under happy-dom (which otherwise reports a zero-size rect): a 1000px-wide
 * track at the origin maps a clientX of N to the fraction N / 1000, i.e. slider value
 * N on the 0..1000 scale.
 */
const trackRect = (): DOMRect =>
  ({
    bottom: 10,
    height: 10,
    left: 0,
    right: 1_000,
    toJSON: () => ({}),
    top: 0,
    width: 1_000,
    x: 0,
    y: 0,
  }) as DOMRect;

test("dragging the scrubber moves the thumb without dispatching a seek per change", () => {
  // Mantine's slider drag debounces its onChange through requestAnimationFrame; drive
  // it synchronously so the move's effect is observable inline.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    callback(0);

    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});

  renderControls();

  // The scrubber starts at 0: the live fraction is 0 while idle/paused, so a thumb read off
  // the fraction alone would stay pinned through a drag.
  const slider = screen.getByRole("slider");
  expect(slider.getAttribute("aria-valuenow")).toBe("0");

  // A pointer drag: pressing the track container starts the scrub (it carries the
  // slider's move listener), then a document move (with no release) drives the
  // slider's onChange. Stub the container geometry so the move maps to a real fraction
  // under happy-dom (a zero-size rect would short-circuit the drag).
  const track = slider
    .closest(".mantine-Slider-root")
    ?.querySelector(".mantine-Slider-trackContainer");
  if (!track) {
    throw new Error("expected the slider to render a track container");
  }

  vi.spyOn(track, "getBoundingClientRect").mockReturnValue(trackRect());

  fireEvent.mouseDown(track, { clientX: 0, clientY: 5 });
  fireEvent.mouseMove(document, { clientX: 500, clientY: 5 });

  // The thumb followed the cursor to the mid-point from local drag state, even though
  // the live fraction is still 0, so the drag value drives the thumb.
  expect(slider.getAttribute("aria-valuenow")).toBe("500");

  // No seek is dispatched while the drag is in flight: only the release commits.
  expect(dispatch).not.toHaveBeenCalled();
});

test("releasing the scrubber dispatches a single seek for the chosen fraction", () => {
  renderControls();

  // A keyboard nudge is the deterministic release gesture: ArrowRight commits the
  // slider's onChangeEnd synchronously, which is the only path that dispatches a seek.
  const slider = screen.getByRole("slider");
  slider.focus();
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  fireEvent.keyUp(slider, { key: "ArrowRight" });

  // The release is the only dispatch, carrying the chosen fraction (one step of 1000)
  // mapped back to 0..1; the drag itself never dispatches per change.
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.seek", { fraction: 1 / 1000 });
});

/** starts are the flights the transport has started from the first frame. */
const starts = () =>
  dispatch.mock.calls.filter(
    (call: readonly unknown[]) => call[0] === "studio.video.preview.start",
  );

/**
 * loopOn renders the transport with Loop pressed and a flight in the air at `fraction`, as the
 * preview handler states one.
 */
const loopOn = (fraction: number): UiStoreApi => {
  const ui = renderControls();
  fireEvent.click(screen.getByRole("button", { name: "Loop preview" }));
  act(() => ui.getState().setVideoExportStatus({ fraction, kind: "previewing" }));
  dispatch.mockClear();

  return ui;
};

test("with Loop on, a pause and a stop leave the flight stopped", () => {
  // A pause and a stop land the status on idle from wherever the flight was, which is the
  // status a finished flight lands on too. Only a flight that ran to its end replays.
  const ui = loopOn(0.4);

  act(() => ui.getState().setVideoExportStatus({ kind: "idle" }));

  expect(starts()).toEqual([]);
});

test("with Loop on, a park that seeks and then pauses replays nothing", () => {
  // A plan edit re-parks the preview: a seek parks on a fraction, and the pause after it lands
  // on idle. Nothing flew, so there is nothing to replay.
  const ui = loopOn(0.4);

  act(() => {
    ui.getState().setVideoExportStatus({ fraction: 0.12, kind: "parked" });
    ui.getState().setVideoExportStatus({ kind: "idle" });
  });

  expect(starts()).toEqual([]);
});

test("with Loop on, a flight that ran to its end replays from the first frame", () => {
  // The handler states the last frame, the whole of the flight, and then idle, back to back:
  // the transport reads the store's own changes, so no render between the two is needed.
  const ui = loopOn(0.98);

  act(() => {
    ui.getState().setVideoExportStatus({ fraction: 1, kind: "previewing" });
    ui.getState().setVideoExportStatus({ kind: "idle" });
  });

  expect(starts()).toHaveLength(1);
});

/** seekTo states what `studio.video.preview.seek` writes: the camera parked on `fraction`. */
const seekTo = (ui: UiStoreApi, fraction: number): void => {
  ui.getState().setVideoExportStatus({ fraction, kind: "parked" });
};

test("with Loop on, a seek parked on the last frame and then paused replays nothing", () => {
  // A seek parks the camera and states `parked` at the fraction it parked on, which a flight
  // never states. The pause or the stop after it lands on idle, and nothing flew to its end.
  const ui = loopOn(0.4);

  act(() => seekTo(ui, 1));
  act(() => ui.getState().setVideoExportStatus({ kind: "idle" }));

  expect(starts()).toEqual([]);
});

test("with Loop on, a seek to the last frame from rest and then a stop replays nothing", () => {
  const ui = renderControls();
  fireEvent.click(screen.getByRole("button", { name: "Loop preview" }));
  dispatch.mockClear();

  act(() => seekTo(ui, 1));
  act(() => ui.getState().setVideoExportStatus({ kind: "idle" }));

  expect(starts()).toEqual([]);
});

test("with Loop on, a flight that ends after a seek parked on the last frame replays", () => {
  // The seek's own status is the one that replays nothing. A flight played after it states
  // its own last frame, and that one is a flight's end.
  const ui = loopOn(0.4);

  act(() => seekTo(ui, 1));
  act(() => ui.getState().setVideoExportStatus({ kind: "idle" }));
  act(() => {
    ui.getState().setVideoExportStatus({ fraction: 0, kind: "previewing" });
    ui.getState().setVideoExportStatus({ fraction: 1, kind: "previewing" });
    ui.getState().setVideoExportStatus({ kind: "idle" });
  });

  expect(starts()).toHaveLength(1);
});

test("the transport reads a park off the store, and holds no listener on the bus's reports", () => {
  // `parked` is a status of its own, so nothing has to be heard from the bus to tell a seek
  // parked on the last frame from a flight's end: a bus with no observation half reads the same.
  const ui = renderControls();
  fireEvent.click(screen.getByRole("button", { name: "Loop preview" }));

  act(() => seekTo(ui, 1));
  act(() => ui.getState().setVideoExportStatus({ kind: "idle" }));

  expect(observe).not.toHaveBeenCalled();
  expect(starts()).toEqual([]);
});

test("after a scrub the transport reads as parked, and Play flies on from the frame", () => {
  const ui = renderControls();

  // What the seek a released scrub dispatches writes.
  act(() => seekTo(ui, 0.4));

  // The thumb and the readout stay on the frame the camera rests on, and the button offers Play.
  expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("400");
  expect(screen.getByText(/ \/ /).textContent).toBe("0:09 / 0:22");
  expect(screen.queryByRole("button", { name: "Pause preview" })).toBeNull();

  dispatch.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Play preview" }));

  // `studio.video.preview.play` over `parked` flies on from the parked frame: the studio's verb.
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.play", {});
});

test("a flight in the air offers Pause, and its thumb follows the flight", () => {
  const ui = renderControls();

  act(() => ui.getState().setVideoExportStatus({ fraction: 0.25, kind: "previewing" }));

  expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("250");
  fireEvent.click(screen.getByRole("button", { name: "Pause preview" }));
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.pause", {});
});

test("with Loop off, a flight that ran to its end stays at rest", () => {
  const ui = renderControls();
  act(() => ui.getState().setVideoExportStatus({ fraction: 0.98, kind: "previewing" }));
  dispatch.mockClear();

  act(() => {
    ui.getState().setVideoExportStatus({ fraction: 1, kind: "previewing" });
    ui.getState().setVideoExportStatus({ kind: "idle" });
  });

  expect(starts()).toEqual([]);
});
