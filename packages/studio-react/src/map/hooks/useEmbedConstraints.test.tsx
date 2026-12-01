// @vitest-environment happy-dom

import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements";
import type {
  BoundingBox,
  MapClient,
  MapConstraints,
  MapViewport,
} from "@mountaya/elements/editor";
import {
  boundsWithPixelPadding,
  effectiveZoomBounds,
  paddedMaxBounds,
} from "@mountaya/elements/geo";
import { embedFitPadding } from "@mountaya/elements/profile";
import { createMapClientSpy } from "@mountaya/elements/testing";
import { createUiStore, type EmbedZoomRange, type UiStoreApi } from "@mountaya/studio";
import { EmbedFramingEngine } from "@mountaya/studio/engines";

import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture, makeLineSegment } from "../../testing/itinerary.js";
import { useEmbedConstraints } from "./useEmbedConstraints.js";

/**
 * recorder captures every constraint pushed onto the map so a test can assert the
 * embed applied the zoom range and the padded lock-to-route box.
 */
interface Recorder {
  constraints: MapConstraints[];
}

/**
 * FakeClientOptions tune the fake's camera seam. `fitZoom` is the zoom cameraForBounds resolves for
 * the route (left undefined, the seam returns null, so the zoom floor is not relaxed), and
 * `hadInitialViewHash` is the genuine default-view presence the hook reads to decide whether to
 * frame (default false: the preview case that always frames).
 */
interface FakeClientOptions {
  fitZoom?: number;
  hadInitialViewHash?: boolean;
  /** The camera the map shows, which a publisher's own view is locked from. */
  viewport?: MapViewport;
  /** The paint the settle waits on; omitted, it has already happened. */
  waitForRender?: () => Promise<void>;
}

/**
 * rendererReports are the listeners every map double holds on the renderer's resize: a case
 * tells them through {@link MeasuredCanvas.rendererResized}.
 */
const rendererReports = new Set<() => void>();

afterEach(() => {
  rendererReports.clear();
});

/**
 * fakeClient is the published map double whose onResize hands its listener to
 * {@link rendererReports}, whose setConstraints records its argument, whose
 * cameraForBounds resolves the seeded fit zoom (or null), whose hadInitialViewHash
 * reports the seeded genuine-view presence, and whose waitForRender resolves at once (so
 * the cover-reveal chain the hook runs after a fit settles synchronously in the test).
 * Every other member is the double's own, which the hook does not exercise.
 */
const fakeClient = (recorder: Recorder, options: FakeClientOptions = {}): MapClient =>
  createMapClientSpy(vi.fn, {
    onResize: (listener: () => void) => {
      rendererReports.add(listener);

      return () => {
        rendererReports.delete(listener);
      };
    },
    cameraForBounds: (): MapViewport | null =>
      options.fitZoom === undefined ? null : { center: [6.5, 45.5], zoom: options.fitZoom },
    getViewport: (): MapViewport => options.viewport ?? { center: [0, 0], zoom: 0 },
    hadInitialViewHash: () => options.hadInitialViewHash ?? false,
    setConstraints: (constraints: MapConstraints) => {
      recorder.constraints.push(constraints);
    },
    waitForRender: options.waitForRender ?? (() => Promise.resolve()),
  });

/**
 * lineSegment builds a whole segment whose line runs from [6,45] to [7,46], so boundsOf
 * yields the [6,45,7,46] extent the lock box is padded from.
 */
const lineSegment = (id: string): ItinerarySegment =>
  makeLineSegment({
    color: "#1c7ed6",
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    id,
    name: id,
  });

/**
 * itineraryWith builds the active itinerary the hook reads, a whole one under `id` holding
 * `segments` and no waypoint.
 */
const itineraryWith = (id: string, segments: ItinerarySegment[]): ItineraryWithDetails => ({
  ...makeItineraryFixture(),
  id,
  segments,
  waypoints: [],
});

const newRecorder = (): Recorder => ({ constraints: [] });

const wrap = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ store: store }}>{children}</StudioProvider>
  );
};

const zoom = { zoomMax: 14, zoomMin: 9 };

/**
 * sections is the enabled-profile-sections input the fit padding is derived from. Every
 * section on, so the bottom inset reserves the full docked panel; the padding the fit
 * dispatches with is embedFitPadding(sections, measuredPanelHeight).
 */
const sections = { showAnalysis: true, showCharacteristics: true, showElevation: true };

/**
 * framingOf builds the cold-load framing options the hook takes, defaulting to an
 * itinerary-bearing preview with no measurement yet. A test overrides expectsItinerary /
 * measuredPanelHeight per its scenario and passes its own onFramed spy.
 */
const framingOf = (
  onFramed: (bounds: BoundingBox | null) => void,
  overrides: {
    canvasSize?: { height: number; width: number } | null;
    expectsItinerary?: boolean;
    measuredPanelHeight?: number | null;
  } = {},
) => ({
  canvasSize: overrides.canvasSize ?? null,
  expectsItinerary: overrides.expectsItinerary ?? true,
  measuredPanelHeight: overrides.measuredPanelHeight ?? null,
  onFramed,
});

// The fit defers to the publisher's `#view` hash, which the hook reads off the URL at
// mount. Reset it after each test so a hash one test sets never leaks into the next.
afterEach(() => {
  window.location.hash = "";
});

test("frames the active itinerary once and locks panning to a padded route box", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  // No `#view` hash, so the whole itinerary is framed through the bus exactly once
  // (segmentId null), with the profile-aware padding the enabled sections derive.
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(dispatchFit).toHaveBeenCalledWith(null, embedFitPadding(sections));

  // The zoom range is applied (effective bounds: max pulled in by the buffer, min at
  // the floor), and the lock box is the route extent grown by paddedMaxBounds.
  const zoomCall = recorder.constraints.find((c) => c.minZoom !== undefined);
  expect(zoomCall).toMatchObject(effectiveZoomBounds(zoom));

  const boundsCall = recorder.constraints.find((c) => c.maxBounds !== undefined);
  expect(boundsCall?.maxBounds).toEqual(paddedMaxBounds([6, 45, 7, 46]));
});

test("frames with the measured panel height when the observer has reported one", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  // The docked panel measured 150px, so the fit's bottom inset tracks the real panel box
  // rather than the constant section estimate.
  renderHook(
    () =>
      useEmbedConstraints(
        client,
        zoom,
        dispatchFit,
        sections,
        framingOf(onFramed, { measuredPanelHeight: 150 }),
      ),
    { wrapper: wrap(store) },
  );

  expect(dispatchFit).toHaveBeenCalledWith(null, embedFitPadding(sections, 150));
});

test("re-fits with the measured height when it arrives before the cover reveals", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  // First the panel height is unknown (the observer has not fired), then it arrives at 150
  // before the initial framing settles: the hook re-fits with the measured padding, and the
  // cover reveals on the FINAL (measured) frame: onFramed fires once, not per fit.
  const { rerender } = renderHook(
    ({ height }: { height: number | null }) =>
      useEmbedConstraints(
        client,
        zoom,
        dispatchFit,
        sections,
        framingOf(onFramed, { measuredPanelHeight: height }),
      ),
    { initialProps: { height: null as number | null }, wrapper: wrap(store) },
  );

  rerender({ height: 150 });

  expect(dispatchFit).toHaveBeenNthCalledWith(1, null, embedFitPadding(sections, null));
  expect(dispatchFit).toHaveBeenNthCalledWith(2, null, embedFitPadding(sections, 150));

  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
});

test("reveals the cover once the route's framed fit settles", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  // The cover is held until the framed fit paints (waitForRender resolves after the jump),
  // then revealed exactly once with the framed route's geographic bounds.
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
});

test("does not re-frame on a re-render with the same itinerary", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  const { rerender } = renderHook(
    () => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)),
    { wrapper: wrap(store) },
  );

  rerender();
  rerender();

  // The stable client + unchanged inputs keep a re-render (or a second activate pass) from
  // yanking a visitor's panned/tilted camera back to the route.
  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("re-frames when the active itinerary changes (a content switch)", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  const { rerender } = renderHook(
    () => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)),
    { wrapper: wrap(store) },
  );

  // A parent content switch (the embed bridge) activates a different itinerary.
  store.getState().setActiveItinerary(itineraryWith("itin-2", [lineSegment("seg-b")]));
  rerender();

  expect(dispatchFit).toHaveBeenCalledTimes(2);
});

test("reports nothing for an itinerary cleared before its fit painted", async () => {
  // A content switch clears the outgoing itinerary while the next one's detail loads. A fit still
  // on its way for the cleared itinerary answers for nothing active, so the host hears nothing.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const client = fakeClient(newRecorder());
  let land: () => void = () => undefined;
  const dispatchFit = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        land = resolve;
      }),
  );
  const onFramed = vi.fn();

  const { rerender } = renderHook(
    () => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)),
    { wrapper: wrap(store) },
  );

  store.getState().setActiveItinerary(null);
  rerender();
  land();
  // The fit and the paint after it have landed once every queued continuation has run.
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(onFramed).not.toHaveBeenCalled();
});

test("applies the zoom range but no fit or lock box without an itinerary, and reveals the cover", async () => {
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  // A base-map-only embed (expectsItinerary false) still gets the zoom range, has nothing
  // to frame or lock to, and reveals the cover on the map's first settle.
  renderHook(
    () =>
      useEmbedConstraints(
        client,
        zoom,
        dispatchFit,
        sections,
        framingOf(onFramed, { expectsItinerary: false }),
      ),
    { wrapper: wrap(store) },
  );

  expect(dispatchFit).not.toHaveBeenCalled();
  expect(recorder.constraints).toEqual([effectiveZoomBounds(zoom)]);
  expect(recorder.constraints.some((c) => c.maxBounds !== undefined)).toBe(false);
  // No route framed the base-map-only view, so the cover reveals with null bounds.
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  expect(onFramed).toHaveBeenCalledWith(null);
});

test("keeps the cover up while a configured itinerary is still loading", async () => {
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  // The embed expects an itinerary but its detail has not resolved yet (no active
  // itinerary in the store): the cover stays up (no reveal) so the eventual framed fit is
  // never preceded by an off-route flash.
  renderHook(
    () =>
      useEmbedConstraints(
        client,
        zoom,
        dispatchFit,
        sections,
        framingOf(onFramed, { expectsItinerary: true }),
      ),
    { wrapper: wrap(store) },
  );

  expect(dispatchFit).not.toHaveBeenCalled();
  // Give the (never-scheduled) reveal chain a chance to run, then assert it did not.
  await Promise.resolve();
  expect(onFramed).not.toHaveBeenCalled();
});

test("applies the fit but no lock box for a 2D-only itinerary with no boundable geometry", () => {
  const store = createUiStore();
  // A segment with empty geometry yields no bounds, so the box is skipped while the
  // fit still runs (fitBoundsToSegment no-ops gracefully on no geometry).
  const emptySegment: ItinerarySegment = { ...lineSegment("seg-empty"), geojson: null };
  store.getState().setActiveItinerary(itineraryWith("itin-1", [emptySegment]));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(recorder.constraints.some((c) => c.maxBounds !== undefined)).toBe(false);
});

test("does nothing without a map client", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(null, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  expect(dispatchFit).not.toHaveBeenCalled();
});

test("skips the zoom range when the org leaves it unset", () => {
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(
    () =>
      useEmbedConstraints(
        client,
        { zoomMax: undefined, zoomMin: undefined },
        dispatchFit,
        sections,
        framingOf(onFramed, { expectsItinerary: false }),
      ),
    { wrapper: wrap(store) },
  );

  // With neither end resolved the hook applies no zoom constraint at all (the route
  // normally backstops the range, so this is the defensive path).
  expect(recorder.constraints).toEqual([]);
});

test("skips the fit when the publisher captured a default view, but still locks panning and reveals the cover", async () => {
  // A captured default view rides the URL as MapLibre's `#view` hash (which the embed map reads on
  // load to frame itself). The hook reads its GENUINE presence off the client (hadInitialViewHash),
  // so it defers: the fit is SKIPPED so it does not fight the hash, but the pan-lock box and the
  // zoom range still apply and the cover reveals on the map's first settle. The zoom floor is NOT
  // relaxed here: there is no fit whose framing to protect.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 5, hadInitialViewHash: true });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  expect(dispatchFit).not.toHaveBeenCalled();

  // The organization's floor is applied unrelaxed (minZoom 9), NOT the fit zoom 5: with the fit
  // skipped there is no short-viewport framing to keep, so the publisher's captured view keeps the
  // organization's zoom floor.
  const zoomCall = recorder.constraints.find((c) => c.minZoom !== undefined);
  expect(zoomCall).toMatchObject(effectiveZoomBounds(zoom));
  const boundsCall = recorder.constraints.find((c) => c.maxBounds !== undefined);
  expect(boundsCall?.maxBounds).toEqual(paddedMaxBounds([6, 45, 7, 46]));

  // The fit is skipped, but the deferred-`#view` reveal still reports the route's bounds so
  // the host learns the framed extent even when the publisher's captured camera drives it.
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
});

test("reports a content switch under a publisher's view, with no fit and the new route's bounds", async () => {
  // A publisher's `#view` runs no fit, so each itinerary settles on the map's next render: the
  // switch is reported in its turn, as a fitted one is, and the host learns what settled.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { hadInitialViewHash: true });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  const { rerender } = renderHook(
    () => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  store.getState().setActiveItinerary(itineraryWith("itin-2", [lineSegment("seg-b")]));
  rerender();

  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(2));
  expect(onFramed).toHaveBeenLastCalledWith([6, 45, 7, 46]);
  expect(dispatchFit).not.toHaveBeenCalled();
});

test("reports a switch to an itinerary whose failure is already held, from the configured id alone", async () => {
  // No itinerary is active before or after the switch, and none is expected at any render of
  // it: the configured id is all that says the host asked for something else, and the settle it
  // is owed is the one a host hears `not_found` from.
  const store = createUiStore();
  const client = fakeClient(newRecorder());
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  const { rerender } = renderHook(
    ({ configuredItineraryId }: { configuredItineraryId: string | null }) =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed, { expectsItinerary: false }),
        configuredItineraryId,
      }),
    { initialProps: { configuredItineraryId: null as string | null }, wrapper: wrap(store) },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  rerender({ configuredItineraryId: "gone" });
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(2));

  // A render that restates the id reports nothing more.
  rerender({ configuredItineraryId: "gone" });
  rerender({ configuredItineraryId: "gone-too" });
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(3));

  expect(onFramed.mock.calls).toEqual([[null], [null], [null]]);
  expect(dispatchFit).not.toHaveBeenCalled();
});

test("relaxes the pan-floor to the route's fit zoom so a short viewport is never clamped", () => {
  // In a short viewport (the 480px preview with a heavy bottom inset) the route's fit zoom can fall
  // BELOW the organization's zoom floor. The hook computes that fit zoom via the client and floors
  // the applied minZoom to it, so fitBounds can zoom out far enough to frame the whole route rather
  // than being clamped at the organization's floor and overflowing.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 5 });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  // The route fits at zoom 5 in this viewport, below the organization's effective floor (9).
  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  // The applied minZoom is relaxed DOWN to the fit zoom (5), not the organization's floor (9),
  // while maxZoom stays at the organization's effective ceiling.
  const zoomCall = recorder.constraints.find((c) => c.minZoom !== undefined);
  expect(zoomCall?.minZoom).toBe(5);
  expect(zoomCall?.maxZoom).toBe(effectiveZoomBounds(zoom).maxZoom);

  // The fit still runs (no captured view), framing the whole itinerary.
  expect(dispatchFit).toHaveBeenCalledWith(null, embedFitPadding(sections));
});

test("keeps the org floor when the route's fit zoom is already above it", () => {
  // A roomy embed frames the route at a zoom ABOVE the organization's floor, so there is nothing to
  // relax: the applied minZoom stays the organization's floor, not the (higher) fit zoom.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 12 });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  const zoomCall = recorder.constraints.find((c) => c.minZoom !== undefined);
  expect(zoomCall).toMatchObject(effectiveZoomBounds(zoom));
});

test("frames the preview even when the URL hash carries a self-written view=", () => {
  // The embed map writes its own `#view` hash after load, so the live URL carries `view=`
  // even in a preview (whose src carried none). The hook reads the GENUINE presence off
  // the client, not the live hash, so a self-written or remount-polluted hash never
  // suppresses the framing: the preview always frames the route.
  window.location.hash = "#view=11/45.850000/6.880000/0/0";

  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  // hadInitialViewHash false: the map was constructed with no `#view` (the preview case),
  // even though the live hash now carries one.
  const client = fakeClient(recorder, { hadInitialViewHash: false });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    wrapper: wrap(store),
  });

  expect(dispatchFit).toHaveBeenCalledWith(null, embedFitPadding(sections));
});

test("frames once and settles once under StrictMode's double mount", async () => {
  // `reactStrictMode` is renderHook's root-level StrictMode, the one that replays effects: the
  // mount, unmount and mount it plays before the fit lands parks the engine and resumes it, and
  // the fit already on its way answers the resumed engine too.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const client = fakeClient(newRecorder());
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const subscribe = vi.spyOn(EmbedFramingEngine.prototype, "subscribe");

  renderHook(() => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)), {
    reactStrictMode: true,
    wrapper: wrap(store),
  });

  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  // The doubled effect this case is named for did happen: subscribed, released, subscribed.
  expect(subscribe).toHaveBeenCalledTimes(2);
});

test("subscribes once across five re-renders", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const client = fakeClient(newRecorder());
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const subscribe = vi.spyOn(EmbedFramingEngine.prototype, "subscribe");

  const { rerender } = renderHook(
    () => useEmbedConstraints(client, zoom, dispatchFit, sections, framingOf(onFramed)),
    { wrapper: wrap(store) },
  );
  for (let render = 0; render < 5; render += 1) {
    rerender();
  }

  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("frames once when every render hands over a fresh fit and settle handler", async () => {
  // A host that builds its callbacks inline hands over new functions on every render. They are
  // read when they are used, so none of those renders fits again before the cover lifts.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const client = fakeClient(newRecorder());
  const fits: string[] = [];
  const onFramed = vi.fn();

  const { rerender } = renderHook(
    ({ render }: { render: number }) =>
      useEmbedConstraints(
        client,
        zoom,
        () => {
          fits.push(`render ${render}`);

          return new Promise<void>(() => undefined);
        },
        sections,
        framingOf((bounds) => onFramed(render, bounds)),
      ),
    { initialProps: { render: 0 }, wrapper: wrap(store) },
  );
  rerender({ render: 1 });
  rerender({ render: 2 });

  expect(fits).toEqual(["render 0"]);
});

test("locks panning to the whole framed view once the canvas is measured", () => {
  // A route framed in a wide canvas fills it along one axis only; a lock grown from the route and
  // the fit's padding is narrower than the view along the other, and MapLibre zooms the framing
  // in past the route. With the canvas measured, the lock holds the view the framing shows.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => Promise.resolve());

  renderHook(
    () =>
      useEmbedConstraints(
        client,
        zoom,
        dispatchFit,
        sections,
        framingOf(vi.fn(), { canvasSize: { height: 500, width: 1000 } }),
      ),
    { wrapper: wrap(store) },
  );

  const boundsCall = recorder.constraints.find((c) => c.maxBounds !== undefined);
  expect(boundsCall?.maxBounds).toEqual(
    paddedMaxBounds(
      boundsWithPixelPadding(
        [6.5, 45.5, 6.5, 45.5],
        { bottom: 250, left: 500, right: 500, top: 250 },
        8,
        45.5,
      ),
    ),
  );
});

/** shownBy is the ground a camera shows on a canvas: its centre grown by half the canvas each way. */
const shownBy = (camera: MapViewport, canvas: { height: number; width: number }): BoundingBox => {
  const [longitude, latitude] = camera.center;

  return boundsWithPixelPadding(
    [longitude, latitude, longitude, latitude],
    {
      bottom: canvas.height / 2,
      left: canvas.width / 2,
      right: canvas.width / 2,
      top: canvas.height / 2,
    },
    camera.zoom,
    latitude,
  );
};

test("locks a publisher's view to the route and the view the map shows, once the canvas is measured", () => {
  // No fit runs under a publisher's `#view`, so the lock is sized from the camera the map shows:
  // grown from the route alone, it is narrower than a view framed from further out, and MapLibre
  // zooms the publisher's view in.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
  const client = fakeClient(recorder, { hadInitialViewHash: true, viewport });
  const canvasSize = { height: 480, width: 800 };

  renderHook(
    () => useEmbedConstraints(client, zoom, vi.fn(), sections, framingOf(vi.fn(), { canvasSize })),
    { wrapper: wrap(store) },
  );

  const shown = shownBy(viewport, canvasSize);
  const boundsCall = recorder.constraints.find((c) => c.maxBounds !== undefined);
  expect(boundsCall?.maxBounds).toEqual(
    paddedMaxBounds([
      Math.min(6, shown[0]),
      Math.min(45, shown[1]),
      Math.max(7, shown[2]),
      Math.max(46, shown[3]),
    ]),
  );
});

/**
 * A canvas a case sizes by hand, and the resize observer the hook put on it: `resize` sets the
 * element's size and tells the observer, the way a host page resizing its iframe does.
 */
interface MeasuredCanvas {
  readonly canvasRef: { current: HTMLElement | null };
  /**
   * Sets the element's size and tells no observer: a size the page has laid out and has not told
   * its resize observers of yet, which the renderer reading the element already sees.
   */
  readonly layOut: (size: { height: number; width: number }) => void;
  /** How many observers are watching the element. */
  readonly observing: () => number;
  /** Reports that the renderer has resized its canvas to the element, as the map client does. */
  readonly rendererResized: () => void;
  readonly resize: (size: { height: number; width: number }) => void;
}

/** measuredCanvas builds an element of `size` and stands in for the page's resize observer. */
const measuredCanvas = (size: { height: number; width: number }): MeasuredCanvas => {
  const element = document.createElement("div");
  let current = size;
  Object.defineProperty(element, "clientHeight", { configurable: true, get: () => current.height });
  Object.defineProperty(element, "clientWidth", { configurable: true, get: () => current.width });

  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: () => void;

      constructor(callback: () => void) {
        this.callback = callback;
      }

      disconnect(): void {
        observers.delete(this.callback);
      }

      observe(): void {
        observers.add(this.callback);
      }

      unobserve(): void {}
    },
  );

  return {
    canvasRef: { current: element },
    layOut: (next) => {
      current = next;
    },
    observing: () => observers.size,
    rendererResized: () => {
      for (const report of [...rendererReports]) {
        report();
      }
    },
    resize: (next) => {
      current = next;
      for (const observer of [...observers]) {
        observer();
      }
    },
  };
};

test("measures the canvas it is handed a ref to, so the first framing locks the whole framed view", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const canvas = measuredCanvas({ height: 500, width: 1000 });

  renderHook(
    () =>
      useEmbedConstraints(
        client,
        zoom,
        vi.fn(() => Promise.resolve()),
        sections,
        {
          ...framingOf(vi.fn()),
          canvasRef: canvas.canvasRef,
        },
      ),
    { wrapper: wrap(store) },
  );

  const boundsCall = recorder.constraints.find((c) => c.maxBounds !== undefined);
  expect(boundsCall?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 500, width: 1000 })),
  );
});

test("widens a settled framing's lock in the resize observer's own turn, and renders nothing", async () => {
  // MapLibre resizes its canvas inside its own resize observer, and keeps the canvas inside the
  // lock as it does: a lock widened a frame later is widened under a camera the renderer has
  // already zoomed in. The hook's observer is made before the map's, so it is told first, and
  // the lock is sized for the grown canvas before the renderer reads it.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });
  let renders = 0;

  renderHook(
    () => {
      renders += 1;
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      });
    },
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  const applied = recorder.constraints.length;
  const rendered = renders;

  canvas.resize({ height: 900, width: 1400 });

  // At once: the renderer's report is not waited for, and no render is asked for.
  expect(recorder.constraints).toHaveLength(applied + 1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds(
      shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 }),
    ),
  });
  canvas.rendererResized();
  expect(renders).toBe(rendered);
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(onFramed).toHaveBeenCalledTimes(1);
});

test("frames again once the renderer reports its resize, one fit for a burst it takes in one resize", () => {
  // The fit reads the renderer's canvas, so it waits for the renderer to say it has resized.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const client = fakeClient(newRecorder(), { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  expect(dispatchFit).toHaveBeenCalledTimes(1);

  canvas.resize({ height: 900, width: 1400 });
  expect(dispatchFit).toHaveBeenCalledTimes(1);

  // A second resize before the renderer's: the burst shares one fit.
  canvas.resize({ height: 910, width: 1410 });
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  canvas.rendererResized();
  expect(dispatchFit).toHaveBeenCalledTimes(2);

  // A report with nothing new to hand over asks for nothing.
  canvas.rendererResized();
  expect(dispatchFit).toHaveBeenCalledTimes(2);
});

/** afterPendingWork waits until every continuation already queued has run. */
const afterPendingWork = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/** A map whose paints wait for the case, beside what it recorded. */
interface HeldPaints {
  readonly client: MapClient;
  /** Releases every paint the engine is waiting on. */
  readonly paint: () => void;
  readonly recorder: Recorder;
  readonly waits: () => number;
}

/** heldPaints builds a client whose fit lands on zoom 8 and whose paints a case releases by hand. */
const heldPaints = (): HeldPaints => {
  const recorder = newRecorder();
  const paints: Array<() => void> = [];
  const client = fakeClient(recorder, {
    fitZoom: 8,
    waitForRender: () =>
      new Promise<void>((resolve) => {
        paints.push(resolve);
      }),
  });

  return {
    client,
    paint: () => {
      for (const paint of paints.splice(0)) {
        paint();
      }
    },
    recorder,
    waits: () => paints.length,
  };
};

test("reports the configured id's change and an expectation that rises at a later render each in its own right", async () => {
  // A data layer that shows the failure it holds and then fetches again states one switch over
  // one render after another: the id first, the expectation next. The id's change starts the
  // base map's settle, so the expectation that rises after it is a wait of its own, reported at
  // its end. One render that brings both is one report, which is how `MountayaStudioViewer`
  // hands them over.
  const framed = async (inOneRender: boolean): Promise<number> => {
    const store = createUiStore();
    const { client, paint } = heldPaints();
    const dispatchFit = vi.fn(() => Promise.resolve());
    const onFramed = vi.fn();
    interface Props {
      configuredItineraryId: string | null;
      expectsItinerary: boolean;
    }
    const initialProps: Props = { configuredItineraryId: null, expectsItinerary: false };

    const { rerender, unmount } = renderHook(
      ({ configuredItineraryId, expectsItinerary }: Props) =>
        useEmbedConstraints(client, zoom, dispatchFit, sections, {
          ...framingOf(onFramed, { expectsItinerary }),
          configuredItineraryId,
        }),
      { initialProps, wrapper: wrap(store) },
    );
    paint();
    await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

    if (!inOneRender) {
      rerender({ configuredItineraryId: "gone", expectsItinerary: false });
    }
    rerender({ configuredItineraryId: "gone", expectsItinerary: true });
    paint();
    await afterPendingWork();
    rerender({ configuredItineraryId: "gone", expectsItinerary: false });
    paint();
    await afterPendingWork();

    expect(dispatchFit).not.toHaveBeenCalled();
    unmount();

    return onFramed.mock.calls.length;
  };

  expect(await framed(false)).toBe(3);
  expect(await framed(true)).toBe(2);
});

test("fits the canvas a map holds as it arrives after a resize, within the organization's zoom range", () => {
  // A client arrives over a renderer that has followed its container since it was built, so
  // the canvas measured as it arrives is the one a fit frames.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    ({ map }: { map: MapClient | null }) =>
      useEmbedConstraints(map, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { initialProps: { map: null as MapClient | null }, wrapper: wrap(store) },
  );

  canvas.resize({ height: 900, width: 1400 });
  rerender({ map: client });

  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds(
      shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 }),
    ),
    maxZoom: effectiveZoomBounds(zoom).maxZoom,
    minZoom: 8,
  });
});

test("widens the lock of a fit on its way in the resize observer's own turn, and asks for no fit", async () => {
  // The renderer keeps its canvas inside the lock as it resizes. A fit on its way cannot be
  // asked for again yet, since the renderer still holds the earlier canvas, but its lock can
  // be widened ahead of the renderer, so the camera is never zoomed in under the loading cover.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const { client, recorder, waits } = heldPaints();
  const dispatchFit = vi.fn(() => Promise.resolve());
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(waits()).toBe(1));
  const applied = recorder.constraints.length;

  canvas.resize({ height: 900, width: 1400 });

  expect(recorder.constraints).toHaveLength(applied + 1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds(
      shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 }),
    ),
  });
  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("asks again, on the resized canvas, for a fit that paints while a resize waits for the renderer", async () => {
  // The fit framed the 480 by 300 canvas, and it paints before the renderer has resized. Settled
  // there, the view would keep that camera for good: nothing reframes a settled itinerary. The
  // paint settles nothing, and the fit of the resized canvas is the one reported.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const { client, paint, recorder, waits } = heldPaints();
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(waits()).toBe(1));

  // The frame grows while the fit is on its way.
  canvas.resize({ height: 900, width: 1400 });
  const lockedFor = recorder.constraints.filter((c) => c.maxBounds !== undefined).length;
  // The fit of the 480 by 300 canvas paints before the renderer has resized.
  paint();
  await afterPendingWork();
  expect(onFramed).not.toHaveBeenCalled();

  // The renderer reports its resize.
  canvas.rendererResized();
  expect(dispatchFit).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(waits()).toBe(1));
  paint();
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  const locks = recorder.constraints.filter((c) => c.maxBounds !== undefined);
  // The lock was widened for the grown frame as the page laid it out. The framing of the
  // resized canvas decides that same lock, which is not written a second time.
  expect({
    fits: dispatchFit.mock.calls.length,
    locksSince: locks.length - lockedFor,
    settles: onFramed.mock.calls.length,
  }).toEqual({ fits: 2, locksSince: 0, settles: 1 });
  expect(locks.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 })),
  );
});

test("ends a burst of resizes that outlasts the fit's paint on the fit of the last canvas", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const { client, paint, recorder, waits } = heldPaints();
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(waits()).toBe(1));

  // Steps the page lays out that the renderer takes as one resize, and the first fit paints between
  // two of them.
  canvas.resize({ height: 500, width: 800 });
  canvas.resize({ height: 700, width: 1100 });
  paint();
  await afterPendingWork();
  canvas.resize({ height: 900, width: 1400 });
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(onFramed).not.toHaveBeenCalled();

  canvas.rendererResized();
  expect(dispatchFit).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(waits()).toBe(1));
  paint();
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  // The lock the view settles under covers the canvas the burst ended on.
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 })),
  );
});

test("settles a canvas back at the size the renderer holds on the fit of that canvas", async () => {
  // The frame grows and returns to the size it opened in while the fit is on its way, and the
  // renderer reports no resize in between: it holds the opening canvas, the one the fit framed.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const { client, paint, recorder, waits } = heldPaints();
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(waits()).toBe(1));

  canvas.resize({ height: 900, width: 1400 });
  canvas.resize({ height: 300, width: 480 });
  // No resize is under way once the canvas is back, and the fit is asked for on it at once.
  expect(dispatchFit).toHaveBeenCalledTimes(2);
  paint();
  await waitFor(() => expect(waits()).toBe(1));
  paint();
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  // The renderer's own resize, once it comes, finds the canvas it already holds.
  canvas.rendererResized();
  expect(dispatchFit).toHaveBeenCalledTimes(2);
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 300, width: 480 })),
  );
});

test("holds the settle of a canvas whose return no observer has heard, until the renderer reports", async () => {
  // The page lays the frame back out at its opening size and no observer has heard of it: the
  // hook still reads a resize under way, so the fit's paint settles nothing until the renderer
  // reports the canvas it read.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const { client, paint, recorder, waits } = heldPaints();
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(waits()).toBe(1));

  canvas.resize({ height: 900, width: 1400 });
  canvas.layOut({ height: 300, width: 480 });
  paint();
  await afterPendingWork();
  expect(onFramed).not.toHaveBeenCalled();

  canvas.rendererResized();
  await afterPendingWork();
  paint();
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 300, width: 480 })),
  );
});

test("holds a fit a render asks for while a resize is under way, until the renderer has resized", () => {
  // The itinerary lands between a resize and the renderer's: a fit asked for at that render
  // would frame the canvas the renderer still holds, and no later resize would ask for it again.
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );

  canvas.resize({ height: 900, width: 1400 });
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  rerender();
  expect(dispatchFit).not.toHaveBeenCalled();
  expect(recorder.constraints.some((applied) => applied.maxBounds !== undefined)).toBe(false);

  canvas.rendererResized();
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 })),
  );
});

test("asks for a fit at the render that brings the itinerary when no resize is under way", () => {
  const store = createUiStore();
  const client = fakeClient(newRecorder(), { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );

  // A resize the renderer has reported holds nothing back.
  canvas.resize({ height: 900, width: 1400 });
  canvas.rendererResized();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  rerender();

  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("locks a publisher's view at the render that brings the itinerary, a resize under way or not", () => {
  // No fit runs under a publisher's `#view`, so nothing waits for the renderer: the lock is
  // sized for the canvas as it was last measured, ahead of the renderer's own resize.
  const store = createUiStore();
  const recorder = newRecorder();
  const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
  const client = fakeClient(recorder, { hadInitialViewHash: true, viewport });
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    () =>
      useEmbedConstraints(client, zoom, vi.fn(), sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );

  canvas.resize({ height: 900, width: 1400 });
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  rerender();

  const shown = shownBy(viewport, { height: 900, width: 1400 });
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds([
      Math.min(6, shown[0]),
      Math.min(45, shown[1]),
      Math.max(7, shown[2]),
      Math.max(46, shown[3]),
    ]),
  );
});

test("fits a replaced client's canvas as it arrives, after a resize the client it replaces had not reported", async () => {
  // The settle the engine answers with was made on the client it replaces: on the new one a fit
  // starts over, on the canvas the new client's renderer holds.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    ({ client }: { client: MapClient }) =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    {
      initialProps: { client: fakeClient(newRecorder(), { fitZoom: 8 }) },
      wrapper: wrap(store),
    },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  canvas.resize({ height: 900, width: 1400 });
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  rerender({ client: fakeClient(newRecorder(), { fitZoom: 8 }) });
  expect(dispatchFit).toHaveBeenCalledTimes(2);
});

test("holds no fit back for a canvas whose observer was replaced mid-resize", () => {
  // The wait belongs to the canvas that started it: another canvas is measured afresh, and a fit
  // waits for no report about the canvas that is gone.
  const store = createUiStore();
  const client = fakeClient(newRecorder(), { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const first = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    ({ canvasRef }: { canvasRef: { current: HTMLElement | null } }) =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef,
      }),
    { initialProps: { canvasRef: first.canvasRef }, wrapper: wrap(store) },
  );

  first.resize({ height: 900, width: 1400 });
  const second = measuredCanvas({ height: 900, width: 1400 });
  rerender({ canvasRef: second.canvasRef });
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  rerender({ canvasRef: second.canvasRef });

  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("reads the canvas as unmeasured once its ref is replaced by one with no element", () => {
  // A size measured on an element that is gone is no size of the canvas: a framing asked for
  // after the ref was replaced is locked as an unmeasured canvas is, from the route and the
  // fit's padding, and not from the element that was there.
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const first = measuredCanvas({ height: 500, width: 1000 });
  const gone: { current: HTMLElement | null } = { current: null };

  const { rerender } = renderHook(
    ({ canvasRef }: { canvasRef: { current: HTMLElement | null } }) =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef,
      }),
    { initialProps: { canvasRef: first.canvasRef }, wrapper: wrap(store) },
  );

  rerender({ canvasRef: gone });
  expect(first.observing()).toBe(0);
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  rerender({ canvasRef: gone });

  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(boundsWithPixelPadding([6, 45, 7, 46], embedFitPadding(sections), 8, 45.5)),
  );
});

test("widens a publisher's view's lock in the observer's own turn, before the map has painted", () => {
  // No fit is on its way under a publisher's `#view`, so nothing reads the renderer's canvas:
  // the lock is widened at once, settled or not.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
  const client = fakeClient(recorder, {
    hadInitialViewHash: true,
    viewport,
    waitForRender: () => new Promise<void>(() => undefined),
  });
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, vi.fn(), sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  const applied = recorder.constraints.length;

  canvas.resize({ height: 900, width: 1400 });

  const shown = shownBy(viewport, { height: 900, width: 1400 });
  expect(recorder.constraints).toHaveLength(applied + 1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds([
      Math.min(6, shown[0]),
      Math.min(45, shown[1]),
      Math.max(7, shown[2]),
      Math.max(46, shown[3]),
    ]),
  });
});

test("measures a settled canvas again when the renderer reports its resize", async () => {
  // The renderer reads the container as it is laid out when it resizes: a size that lands after
  // the observers ran reaches the renderer before any observer hears of it, and the report is
  // when the hook measures the element again.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  // A small step the observers are told of, then a large one they are not told of yet.
  canvas.resize({ height: 310, width: 500 });
  const applied = recorder.constraints.length;
  canvas.layOut({ height: 900, width: 1400 });
  canvas.rendererResized();

  expect(recorder.constraints).toHaveLength(applied + 1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds(
      shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 }),
    ),
  });
  expect(dispatchFit).toHaveBeenCalledTimes(1);
  expect(onFramed).toHaveBeenCalledTimes(1);
});

test("measures a publisher's view's canvas again when the renderer reports its resize", () => {
  // A cold load: a frame that grows after the first observation is read by the renderer first.
  // The view has not painted yet.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
  const client = fakeClient(recorder, {
    hadInitialViewHash: true,
    viewport,
    waitForRender: () => new Promise<void>(() => undefined),
  });
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, vi.fn(), sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );

  // The first observation reports the size the element already has.
  canvas.resize({ height: 300, width: 480 });
  const applied = recorder.constraints.length;
  canvas.layOut({ height: 900, width: 1400 });
  canvas.rendererResized();

  const shown = shownBy(viewport, { height: 900, width: 1400 });
  expect(recorder.constraints).toHaveLength(applied + 1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds([
      Math.min(6, shown[0]),
      Math.min(45, shown[1]),
      Math.max(7, shown[2]),
      Math.max(46, shown[3]),
    ]),
  });
});

test("locks a fit asked for after a resize for the canvas as it was last measured", () => {
  // The renderer's report measures the element again, so the size the renderer read is the one a
  // fit is asked for: the fit's lock covers it, whether or not an observer has been told of it.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const canvas = measuredCanvas({ height: 300, width: 480 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );

  canvas.resize({ height: 600, width: 900 });
  canvas.layOut({ height: 900, width: 1400 });
  canvas.rendererResized();

  expect(dispatchFit).toHaveBeenCalledTimes(2);
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 })),
  );
});

test("widens the outgoing lock in the observer's own turn while the next itinerary loads", async () => {
  // No itinerary is active, so handing a size over starts no fit: the lock the outgoing framing
  // left standing is widened ahead of the renderer, as a settled one is.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { rerender } = renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  // The switch clears the outgoing itinerary; the next one's detail is still loading.
  store.getState().setActiveItinerary(null);
  rerender();
  const applied = recorder.constraints.length;

  canvas.resize({ height: 900, width: 1400 });

  expect(recorder.constraints).toHaveLength(applied + 1);
  expect(recorder.constraints.at(-1)).toEqual({
    maxBounds: paddedMaxBounds(
      shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 900, width: 1400 }),
    ),
  });
  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("hears no resize the renderer reports after unmount", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { unmount } = renderHook(
    () =>
      useEmbedConstraints(
        client,
        zoom,
        vi.fn(() => Promise.resolve()),
        sections,
        {
          ...framingOf(onFramed),
          canvasRef: canvas.canvasRef,
        },
      ),
    { wrapper: wrap(store) },
  );
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));

  canvas.resize({ height: 310, width: 500 });
  const applied = recorder.constraints.length;
  unmount();
  canvas.layOut({ height: 900, width: 1400 });
  canvas.rendererResized();

  expect(recorder.constraints).toHaveLength(applied);
  expect(rendererReports.size).toBe(0);
});

test("stops measuring on unmount, and starts no fit for a resize it was waiting on", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const client = fakeClient(newRecorder(), { fitZoom: 8 });
  const dispatchFit = vi.fn(() => new Promise<void>(() => undefined));
  const canvas = measuredCanvas({ height: 300, width: 480 });

  const { unmount } = renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(vi.fn()),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  expect(canvas.observing()).toBe(1);

  canvas.resize({ height: 900, width: 1400 });
  unmount();
  canvas.rendererResized();

  expect(canvas.observing()).toBe(0);
  expect(dispatchFit).toHaveBeenCalledTimes(1);
});

test("an embed mounted with no area starts no fit and reports nothing, and is framed in the first canvas with an area", async () => {
  // A frame the page has laid out and not shown. A renderer gives such a container a canvas of
  // its own default size, so a fit asked for meanwhile would frame that canvas, and the ready
  // event would be posted while nobody can see the embed.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith("itin-1", [lineSegment("seg-a")]));
  const recorder = newRecorder();
  const client = fakeClient(recorder, { fitZoom: 8 });
  const dispatchFit = vi.fn(() => Promise.resolve());
  const onFramed = vi.fn();
  const canvas = measuredCanvas({ height: 0, width: 0 });

  renderHook(
    () =>
      useEmbedConstraints(client, zoom, dispatchFit, sections, {
        ...framingOf(onFramed),
        canvasRef: canvas.canvasRef,
      }),
    { wrapper: wrap(store) },
  );
  await afterPendingWork();

  // The organization's zoom range applies at once, and nothing else does.
  expect(dispatchFit).not.toHaveBeenCalled();
  expect(onFramed).not.toHaveBeenCalled();
  expect(recorder.constraints).toEqual([effectiveZoomBounds(zoom)]);

  // The frame is shown: the fit waits for the renderer to resize to it, and the view settles on
  // that fit.
  canvas.resize({ height: 400, width: 600 });
  expect(dispatchFit).not.toHaveBeenCalled();
  canvas.rendererResized();

  expect(dispatchFit).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(onFramed).toHaveBeenCalledTimes(1));
  expect(recorder.constraints.at(-1)?.maxBounds).toEqual(
    paddedMaxBounds(shownBy({ center: [6.5, 45.5], zoom: 8 }, { height: 400, width: 600 })),
  );
});

test("a zoom range that leaves the configuration releases the map's zoom window with null", () => {
  // An embed whose organization stops stating a range, or a surface that goes on to one with no
  // organization behind it. A range the map held and nobody released would stay on it.
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const dispatchFit = vi.fn(() => Promise.resolve());
  const framing = framingOf(vi.fn(), { expectsItinerary: false });
  const stated: EmbedZoomRange = zoom;
  const left: EmbedZoomRange = {};

  const { rerender } = renderHook(
    ({ range }) => useEmbedConstraints(client, range, dispatchFit, sections, framing),
    { initialProps: { range: stated }, wrapper: wrap(store) },
  );
  expect(recorder.constraints).toEqual([effectiveZoomBounds(zoom)]);

  rerender({ range: left });

  expect(recorder.constraints.at(-1)).toEqual({ maxZoom: null, minZoom: null });
});
