import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { BoundingBox, FitBoundsPadding, MapClient } from "@mountaya/elements/editor";
import type { EmbedProfileSections } from "@mountaya/elements/profile";
import type { EmbedCanvasSize, EmbedZoomRange } from "@mountaya/studio";
import {
  type EmbedFramingCollection,
  type EmbedFramingConfig,
  EmbedFramingEngine,
} from "@mountaya/studio/engines";

import { useUiStore } from "../../headless/hooks/useUiStore.js";

/**
 * EmbedFramingOptions carry the cold-load framing coordination the hook needs to hold an opaque
 * loading cover over the surface until the initial view has painted, so a visitor never sees
 * the map's default (off-route) center before it re-centers.
 *
 * `expectsItinerary` is whether the surface is configured with an itinerary that will frame the
 * route (the route's id is set AND its detail has not failed to load). While it holds, the cover
 * waits for the route's framed fit; otherwise (a base-map-only embed, or a failed itinerary load)
 * the cover reveals on the map's first settle. It is a flag the host states, not one derived from
 * the store, so the moment between the itinerary query resolving and the activate tool mirroring
 * it into the store never reveals the cover early.
 *
 * `measuredPanelHeight` is the docked elevation panel's real rendered box height (CSS pixels),
 * measured by a ResizeObserver on its anchor container, or null before the observer fires or
 * when no panel is mounted. It drives the fit's bottom inset (embedFitPadding) so the framed
 * route clears the ACTUAL panel rather than a constant estimate; a change before the initial
 * framing settles re-fits with it.
 *
 * `canvasRef` is the element the map canvas fills, which the hook measures itself: once when it
 * mounts, and again whenever the element resizes. With the canvas measured, the pan lock holds
 * the whole view the embed opens on, so MapLibre never zooms a fitted route in past its framing,
 * nor a publisher's `#view` in past the zoom the publisher set; without it the lock is grown from
 * the route and the fit's padding, which covers that view along the fit's constraining axis only.
 * A resize widens the lock ahead of the renderer, whatever stands on the map. One that lands
 * before a fitted view has settled also fits again once the renderer has resized, and the view
 * settles on that fit; one that lands after moves no camera. Neither renders anything. The
 * element is read when the hook mounts, so it is one that stays mounted for the surface's life,
 * and the hook is mounted before the map is built (see {@link useEmbedConstraints}).
 *
 * `canvasSize` is the same size measured by the host (CSS pixels), or null (or omitted) while it
 * is unmeasured, for a host with no element to hand over. It is read when `canvasRef` is absent,
 * and reaches the engine when the host renders, which is neither ahead of the renderer nor
 * behind it by any rule: a renderer that resized before that render has already zoomed a grown
 * canvas in, and the lock is widened under it; one that resizes after it leaves a fit asked for
 * at that render framing the canvas as it was.
 *
 * `configuredItineraryId` is the id of the itinerary the surface is configured with, or null for
 * the base map alone; omitted, no id is stated. A change of it while no itinerary is active is a
 * content switch, settled and reported like any other, also when `expectsItinerary` never holds
 * for it: a switch to an itinerary whose failed load the surface already holds. The id's change
 * and `expectsItinerary` each signal a switch, and they are one report only when one render
 * brings both. An expectation that rises at a later render is reported in its own right, so a
 * surface whose data layer shows the failure it holds and then fetches again hears a report for
 * each, unless it raises `expectsItinerary` at the render that brings the id (see
 * `EmbedFramingConfig.configuredItineraryId`).
 *
 * `collection`, `expectsCollection` and `fitCollection` frame an embed of a collection while no
 * itinerary is active or expected: the collection's extent (the `bbox` its specification answers),
 * whether that specification is still to answer, and the fit that frames the extent through the
 * bus. The extent is framed, locked and reported as a route is, once per collection, and an
 * answer with no extent leaves the base map alone. All three are omitted for a surface that
 * frames no collection (see `EmbedFramingConfig.collection`).
 *
 * `onFramed` reveals the loading cover and reports the framed route's or collection's geographic
 * bounds ([west, south, east, north]), or null when no bounds are available (a base-map-only
 * embed, a collection whose tiles draw no itinerary, or a 2D or empty itinerary that yields no
 * extent). The hook calls it each time an initial view settles, the cold load's and each content
 * switch's: after the framed fit paints, or after the base map or a genuine publisher `#view`
 * paints when there is no fit to run, so the surface can post the framed bounds to its host on
 * the ready event.
 */
interface EmbedFramingOptions {
  canvasRef?: RefObject<HTMLElement | null> | undefined;
  canvasSize?: EmbedCanvasSize | null | undefined;
  collection?: EmbedFramingCollection | null | undefined;
  configuredItineraryId?: string | null | undefined;
  expectsCollection?: boolean | undefined;
  expectsItinerary: boolean;
  fitCollection?:
    | ((bounds: BoundingBox, padding: FitBoundsPadding, maxZoom: number) => Promise<void>)
    | undefined;
  measuredPanelHeight: number | null;
  onFramed: (bounds: BoundingBox | null) => void;
}

/** inertListener is the listener the hook's own subscription holds the engine's lifecycle with. */
const inertListener = (): void => {};

/**
 * RenderInputs is everything a render decides of the engine's configuration: all but the two
 * sizes of the canvas, which the hook measures between renders.
 */
type RenderInputs = Omit<EmbedFramingConfig, "canvasSize" | "lockCanvasSize">;

/**
 * Handover is what the hook configures the engine with between two renders: the last render's
 * inputs, and the canvas as the page and as the renderer hold it.
 */
interface Handover {
  /** The last committed render's inputs. */
  inputs: RenderInputs;
  /**
   * The canvas as the hook last measured it, or null before it has: the size the pan lock is
   * widened from, ahead of the renderer.
   */
  measured: EmbedCanvasSize | null;
  /**
   * The canvas the renderer has resized to, or null before the hook has measured one: the size a
   * fit frames. It follows `measured` as the renderer reports a resize, and at once while no
   * client reports one.
   */
  resized: EmbedCanvasSize | null;
  /** Whether a map client reports the renderer's resizes to the hook. */
  reporting: boolean;
}

/** sizeOf measures the box the page lays `element` out in. */
const sizeOf = (element: HTMLElement): EmbedCanvasSize => ({
  height: element.clientHeight,
  width: element.clientWidth,
});

/**
 * handOver configures `engine` with the latest inputs and both sizes of the canvas. While the
 * two differ the engine knows a resize is under way: it widens the pan lock and starts no fit.
 */
const handOver = (engine: EmbedFramingEngine, state: Handover): void => {
  engine.configure({ ...state.inputs, canvasSize: state.resized, lockCanvasSize: state.measured });
};

/**
 * useEmbedConstraints frames the embed, locks panning to the route, and coordinates the
 * cold-load loading cover so a visitor never sees the map's default (off-route) center before it
 * re-centers. A publisher's captured camera is not framed here: it rides the iframe URL as
 * MapLibre's `#view` hash, which the embed map reads on load and frames itself off, so this hook
 * only DEFERS to it (read off the client, `hadInitialViewHash`, never off the live URL). It
 * applies the organization's zoom range as soon as the client is ready, even for a base-map-only
 * embed, and, keyed to the active itinerary:
 *   - fits the camera to the whole itinerary through `dispatchFit` (segment id null), instantly,
 *     with the profile-aware padding (`embedFitPadding`, sized to the MEASURED docked panel when
 *     known) so the route clears the docked elevation panel, unless the map carries a genuine
 *     publisher `#view`;
 *   - lowers the zoom floor for that framing to the zoom the fit lands on when the route cannot
 *     fit at the organization's floor (a short 480-pixel preview), so the fit is never clamped
 *     above the route;
 *   - locks panning to the view the embed opens on (`embedConstraintsFor`), grown generously,
 *     through the client's `setConstraints` seam, so a visitor pans around the route and still
 *     tilts and rotates freely: the framed view under a fit, and the route and the view the map
 *     shows together under a publisher's `#view`, so the lock never zooms that view in.
 *
 * With no itinerary active or expected, an embed of a collection is framed the same way on the
 * collection's extent, through `framing.fitCollection` rather than `dispatchFit`, and reported on
 * that extent.
 *
 * The loading cover is held until the initial view has PAINTED, then revealed through `onFramed`:
 * after the route's framed fit settles (`waitForRender` resolves on a drawing AFTER the instant
 * jump, read again in the next frame), or, with no fit to run, after the map's first settle. The
 * framing is the INITIAL view only: it re-fits while the measured panel height or the canvas is
 * still settling, before the cover reveals, and never after, so a visitor's panned or tilted camera
 * is never pulled back to the route. A content switch (another active itinerary, or the same one
 * activated again after it was cleared) frames, locks and reports again; under a publisher's
 * `#view` it locks and reports without a fit. While the next itinerary loads, the outgoing
 * framing's constraints stay as they are. An embed left with no itinerary or collection to frame
 * and none expected is the base map alone: its pan lock is released, the organization's zoom range
 * applies as it is, and the view is reported once more, which is the settle a host hears a failed
 * itinerary from. A switch to
 * an itinerary whose failed load is already held changes nothing of that but
 * `configuredItineraryId`, and is reported from it, on the base map's next paint.
 *
 * The machine is `EmbedFramingEngine` in `@mountaya/studio/engines`, and the constraints are
 * `embedConstraintsFor` on `@mountaya/studio`. This binding does only what React must: read the
 * active itinerary from the store (the single source of truth the activate tool populates, never
 * mutated here), hand the engine the render's inputs after every render, measure the canvas, and
 * keep the engine subscribed while mounted. `dispatchFit` and `onFramed` are read when they are
 * used, so a fresh closure per render frames nothing again. The camera moves through the bus and
 * the constraints through the client seam, so the tool bus stays the one mutation surface.
 *
 * WHEN a measured size reaches the engine is this binding's to get right, because it is a fact
 * about the page. The renderer enforces the pan lock as it resizes its canvas, zooming in when
 * the lock is narrower than the canvas it grew to, and a fit frames the canvas the renderer
 * holds. So a lock is widened BEFORE the renderer resizes, and a fit is asked for AFTER it has.
 * The engine takes the two as two sizes, `lockCanvasSize` and `canvasSize`, and this binding
 * hands each over at its moment.
 *
 * The renderer resizes its canvas from its own resize observer, and tells the map client each
 * time it has (`MapClient.onResize`). A page tells its resize observers in the order they were
 * made, and this hook makes its own in a layout effect, which runs before the passive effect a
 * map is built in: mounted in the component that renders the map, or above it, the hook is told
 * of a resize first.
 *
 *   - **The size the lock is widened from** reaches the engine in the observer's own turn, ahead
 *     of MapLibre's observer, whatever stands on the map: a settled view, a publisher's `#view`,
 *     the lock an outgoing itinerary left, or the lock of a fit still on its way.
 *   - **The size a fit frames** reaches the engine when the renderer reports its resize: the
 *     element is measured again then, which is the size the renderer has just read, so the steps of
 *     a burst the renderer takes as one resize share one fit, and that fit frames the canvas the
 *     renderer holds. Until then the engine knows from the two sizes that a resize is under way: it
 *     starts no fit, a render that brings the itinerary included, and a fit that paints meanwhile
 *     settles nothing, so the view settles on the fit of the last canvas and never on an earlier
 *     one. The renderer draws as it resizes, between two frames, and a fit's paint is read again in
 *     the next frame (`MapClient.waitForRender`): under an iframe resized at every animation frame,
 *     a paint the next step has already resized away from settles nothing either. A canvas measured
 *     back at the size the renderer last reported has nothing to wait for. An embed whose frame
 *     never stops resizing never settles a fitted view, and the surface's own deadline is what
 *     lifts its cover.
 *
 * Before the client is ready nothing reports a resize, so a measurement is the size a fit frames
 * as soon as it is taken. A client arrives once its style has loaded, over a renderer that has
 * followed its container since it was built, so the canvas measured then is the one it holds.
 *
 * The sizes are held in a ref, never in state, so a resize renders nothing.
 *
 * Nothing is disposed on unmount: unsubscribing parks the engine, which drops a settle still on
 * its way and survives StrictMode tearing an effect down and setting it up again with the same
 * object, framing once.
 *
 * @param client The map the embed shows, or null before it is ready; nothing is framed or
 *   locked until it is.
 * @param config The organization's zoom range, applied as soon as the client is ready.
 * @param dispatchFit Fits the camera to a segment, or to the whole itinerary for a null id,
 *   with the given padding, through the bus. Read when it is used.
 * @param profileSections The docked elevation panel's enabled sections, which size the fit's
 *   bottom inset until the panel is measured.
 * @param framing The cold-load coordination: the loading cover, the canvas, the configured
 *   itinerary and the collection, as {@link EmbedFramingOptions} states.
 */
export const useEmbedConstraints = (
  client: MapClient | null,
  config: EmbedZoomRange,
  dispatchFit: (segmentId: string | null, padding: FitBoundsPadding) => Promise<void>,
  profileSections: EmbedProfileSections,
  framing: EmbedFramingOptions,
): void => {
  const itinerary = useUiStore((state) => state.activeItinerary);
  const { canvasRef } = framing;
  const hostCanvasSize = framing.canvasSize ?? null;

  const inputs: RenderInputs = {
    client,
    collection: framing.collection,
    configuredItineraryId: framing.configuredItineraryId,
    expectsCollection: framing.expectsCollection,
    expectsItinerary: framing.expectsItinerary,
    fit: (padding) => dispatchFit(null, padding),
    fitCollection: framing.fitCollection,
    itinerary,
    measuredPanelHeight: framing.measuredPanelHeight,
    onFramed: framing.onFramed,
    sections: profileSections,
    zoomRange: config,
  };

  const [engine] = useState(
    () => new EmbedFramingEngine({ ...inputs, canvasSize: hostCanvasSize }),
  );
  const handover = useRef<Handover>({ inputs, measured: null, reporting: false, resized: null });
  // The element the canvas fills, as the measurement effect last read it.
  const canvasElement = useRef<HTMLElement | null>(null);

  // The canvas, measured where the page lays it out. A layout effect, so the first measurement is
  // in hand before the effects below frame anything, and so this observer is made before the
  // map's own (see the docblock above for why the order matters).
  useLayoutEffect(() => {
    const state = handover.current;
    const element = canvasRef?.current ?? null;
    canvasElement.current = element;
    if (element === null) {
      state.measured = null;
      state.resized = null;

      return;
    }

    // Nothing says the renderer is behind the first measurement: a map built after it reads the
    // element as it is by then.
    state.measured = sizeOf(element);
    state.resized = state.measured;

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      state.measured = sizeOf(element);
      // With no client to report the renderer's resize, there is none to wait for.
      if (!state.reporting) {
        state.resized = state.measured;
      }
      // In the observer's own turn: MapLibre's observer is told after this one.
      handOver(engine, state);
    });
    observer.observe(element);

    return () => {
      observer.disconnect();
      canvasElement.current = null;
    };
  }, [canvasRef, engine]);

  // The renderer's report of each resize, which is when the size a fit frames catches up. The
  // element is measured again: the renderer read it as it is laid out by now, and a framing the
  // engine held for the renderer runs on the canvas the renderer holds. Declared before the
  // effect below, so the client's arrival is in hand before the render's inputs are.
  useEffect(() => {
    if (client === null) {
      return;
    }

    const state = handover.current;
    const caughtUp = (): void => {
      const element = canvasElement.current;
      if (element === null) {
        return;
      }

      state.measured = sizeOf(element);
      state.resized = state.measured;
    };

    // The client arrives over a renderer that has followed its container since it was built.
    caughtUp();
    state.reporting = true;
    const stop = client.onResize(() => {
      caughtUp();
      handOver(engine, state);
    });

    return () => {
      state.reporting = false;
      stop();
    };
  }, [client, engine]);

  // After every render, with no dependency list: the engine is what knows which change frames
  // again, and an unchanged configuration costs it a comparison. Declared before the lifecycle
  // below, so the first subscriber frames the render's own inputs.
  useEffect(() => {
    const state = handover.current;
    state.inputs = inputs;

    if (canvasRef === undefined) {
      engine.configure({ ...inputs, canvasSize: hostCanvasSize });

      return;
    }

    // A fit this render could start waits in the engine while a resize is under way, which it
    // reads off the two sizes: the renderer's report that ends the resize hands over the size it
    // frames.
    handOver(engine, state);
  });

  // The engine's lifecycle is this subscription: the first one frames and unsubscribing on
  // unmount parks it.
  useEffect(() => engine.subscribe(inertListener), [engine]);
};
