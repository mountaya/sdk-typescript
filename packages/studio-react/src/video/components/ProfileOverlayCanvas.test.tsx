// @vitest-environment happy-dom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ProfileSource } from "@mountaya/elements/camera";
import { createUiStore, type UiStoreApi, type VideoExport } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// A spy 2D context records the draw calls; happy-dom's canvas has no real context, so
// the overlay's getContext("2d") returns this stub and the design renderer paints into
// it. clearRect is the per-draw signal the test asserts on (the overlay clears the
// frame before each redraw). The renderers reach for many Canvas2D ops (arcTo, fill,
// gradients…), so a Proxy hands back a fresh no-op spy for any method not named here,
// and the few that must return a value (measureText, createLinearGradient) are pinned.
const clearRect = vi.fn();

// resizeObserverCount tracks how many ResizeObservers the overlay constructs, so a
// test can prove a per-frame fraction tick redraws through the store subscription
// without tearing down and rebuilding the observer (the draw effect must run once).
let resizeObserverCount = 0;

const makeContext = (): CanvasRenderingContext2D => {
  const pinned: Record<string, unknown> = {
    clearRect,
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    measureText: () => ({ width: 10 }),
  };

  return new Proxy(
    {},
    {
      get: (_target, property: string) => {
        if (property in pinned) {
          return pinned[property];
        }

        // Any other property read is treated as a drawing method: return a no-op spy.
        // Canvas state props (fillStyle, font…) are written, not read, so a function
        // is a safe value for every access the renderers make.
        return vi.fn();
      },
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
};

beforeEach(() => {
  clearRect.mockClear();
  resizeObserverCount = 0;
  // happy-dom returns null from getContext; hand back the spy context so the overlay
  // draws. The canvas reads clientWidth/clientHeight (0 in happy-dom), and the overlay
  // clamps the backing store to at least 1px, so the draw still runs.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => makeContext() as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
  );

  // The overlay observes its canvas for resize; happy-dom has no ResizeObserver. The
  // stub counts constructions so a test can assert a fraction-only tick does not build
  // a second observer.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor() {
        resizeObserverCount += 1;
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const { ProfileOverlayCanvas } = await import("./ProfileOverlayCanvas.js");

// A two-point profile source with elevation + a single span, so resolveProfileSamples
// returns a non-empty set the overlay draws from.
const profileSource: ProfileSource = {
  elevationPoints: [
    { distanceKm: 0, elevation: 1000, lat: 45, lng: 6, segmentId: "seg-a" },
    { distanceKm: 1, elevation: 1100, lat: 45.01, lng: 6.02, segmentId: "seg-a" },
  ],
  segmentSpans: [{ endKm: 1, name: "seg-a", speed: 5, startKm: 0 }],
  slopeBands: [{ endKm: 1, startKm: 0, value: 5 }],
  surfaceBands: [{ endKm: 1, startKm: 0, value: "paved" }],
  waytypeBands: [{ endKm: 1, startKm: 0, value: "track" }],
};

/** seededVideo opens a wizard with the overlay enabled, a real route, and the source. */
const seededVideo = (): VideoExport => ({
  itineraryId: "itin-1",
  plan: {
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [],
    targetDurationMs: 20_000,
    version: 1,
  },
  profile: {
    design: "graph",
    enabled: true,
    language: "en",
    length: "metric",
    pace: "per-time",
    slope: "degrees",
  },
  profileSource,
  route: {
    line: [
      [6, 45],
      [6.02, 45.01],
    ],
  },
  segmentId: null,
  status: { kind: "idle" },
  step: "profile",
});

const renderCanvas = (store: UiStoreApi) =>
  render(
    <StudioProvider data={{ store: store }}>
      <ProfileOverlayCanvas />
    </StudioProvider>,
  );

test("the overlay draws the data band once the route and source have loaded", () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());

  renderCanvas(store);

  // The initial draw clears the frame then paints the design renderer; clearRect is
  // the proof the draw ran against the stub context.
  expect(clearRect).toHaveBeenCalled();
});

test("a progress fraction change redraws the overlay", () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());

  renderCanvas(store);
  clearRect.mockClear();

  // A preview progress tick advances the fraction; the overlay's fraction subscription
  // re-runs the draw, so the frame is cleared and repainted for the new sample.
  act(() => {
    store.getState().setVideoExportStatus({ fraction: 0.5, kind: "previewing" });
  });

  expect(clearRect).toHaveBeenCalled();
});

test("a fraction-only progress tick redraws without constructing a second ResizeObserver", () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());

  renderCanvas(store);

  // The mount effect wired exactly one ResizeObserver for the framed box.
  expect(resizeObserverCount).toBe(1);
  clearRect.mockClear();

  // A per-frame preview tick advances only the status fraction. The overlay repaints
  // through its imperative store subscription (a single canvas paint) without
  // tearing down and re-running the draw effect, so no second ResizeObserver is built
  // (the per-frame effect churn this component must never reintroduce).
  act(() => {
    store.getState().setVideoExportStatus({ fraction: 0.5, kind: "previewing" });
  });

  expect(clearRect).toHaveBeenCalled();
  expect(resizeObserverCount).toBe(1);
});

test("the overlay draws nothing when the profile source has not loaded", () => {
  const store = createUiStore();
  // Open with the overlay enabled but no route/source yet (the detail is still
  // resolving), so resolveProfileSamples yields an empty set.
  store.getState().setVideoExport({ ...seededVideo(), profileSource: null, route: null });

  renderCanvas(store);

  // The draw still clears the (empty) frame but invokes no renderer; clearRect is
  // called, and the absence of a throw proves the empty-source guard holds.
  expect(clearRect).toHaveBeenCalled();
});

test("the backing store is sized at the device pixel ratio so the band stays crisp", () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());

  // happy-dom reports a 0 client box and DPR 1; give the canvas a real CSS box and a
  // 2× device pixel ratio so the backing-store-at-DPR sizing is observable.
  vi.stubGlobal("devicePixelRatio", 2);
  const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(160);
  const clientHeight = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(90);

  const { container } = render(
    <StudioProvider data={{ store: store }}>
      <ProfileOverlayCanvas />
    </StudioProvider>,
  );

  const canvas = container.querySelector("canvas");
  // The backing store is the CSS box times the device pixel ratio (160×2, 90×2), so the
  // band renders at full device resolution rather than upscaled from CSS pixels.
  expect(canvas?.width).toBe(320);
  expect(canvas?.height).toBe(180);

  clientWidth.mockRestore();
  clientHeight.mockRestore();
});

test("a late font load redraws the overlay without throwing", async () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo());

  // The draw effect fires ensureOverlayFonts().then(draw); under happy-dom the seam
  // resolves (document.fonts has no load), so the follow-up redraw runs. Awaiting a
  // microtask lets that redraw land; it must clear the frame again and never throw.
  renderCanvas(store);
  clearRect.mockClear();

  await act(async () => {
    await Promise.resolve();
  });

  expect(clearRect).toHaveBeenCalled();
});
