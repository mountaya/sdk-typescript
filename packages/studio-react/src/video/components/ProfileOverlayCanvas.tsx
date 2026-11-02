import { useEffect, useMemo, useRef } from "react";

import { resolveProfileSamples } from "@mountaya/elements/camera";
import {
  buildProfileCurve,
  ensureOverlayFonts,
  profileOverlayDesigns,
} from "@mountaya/elements/video";
import {
  selectVideoExportPlan,
  selectVideoExportRoute,
  selectVideoExportStatus,
  type UiStore,
} from "@mountaya/studio";

import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";

/**
 * overlayStyle pins the overlay canvas over the preview map: it fills the framed map
 * box and ignores pointer events so the transport beneath it (and the map) stay
 * reachable through the transparent overlay. The data band paints onto the canvas's
 * own backing store; this only sizes and positions the element in CSS pixels.
 */
const overlayStyle = {
  height: "100%",
  inset: 0,
  pointerEvents: "none",
  position: "absolute",
  width: "100%",
} as const;

/**
 * fractionOf reads the preview/recording progress off the wizard status, or 0 when
 * the status is idle or absent (the overlay parks the band at the route start). It
 * is the value the imperative store subscription watches: a per-frame progress tick
 * repaints the band through this without the draw effect re-running, so no new
 * ResizeObserver is constructed and the font promise is not re-chained each frame.
 */
const fractionOf = (state: UiStore): number => {
  const status = selectVideoExportStatus(state);
  // The idle status carries no fraction; park the overlay at the route start (0)
  // until a preview/record run reports progress.
  return status && status.kind !== "idle" ? status.fraction : 0;
};

/**
 * ProfileOverlayCanvas paints the live profile data band over the preview map,
 * mirroring the recorder composite so the preview is WYSIWYG. It mounts only while
 * the overlay is enabled (the surface gates it), then resolves the per-frame samples
 * from the wizard's plan + route + profile source and the static elevation curve once
 * (the same render-free values the recorder reads) and draws the chosen design's
 * renderer onto a 2D canvas each time the preview's progress fraction advances. The
 * canvas is a sibling over the map box, not a map marker, exactly as the recorder
 * composites the band over the captured frame (a DOM marker would fall outside the
 * recorder's gl.readPixels), so the same renderer drives both surfaces.
 *
 * It draws against the canvas's device-pixel backing store (the renderer sizes its
 * panel relative to the pixel dims it is handed), scaling the backing store by the
 * device pixel ratio and re-fitting it through a ResizeObserver so the band stays
 * crisp as the modal's open animation settles the framed box. Each draw clears the
 * frame first, picks the sample nearest the fraction (round to the closest index), and
 * delegates to the design's pure Canvas2D renderer with the video-scoped units +
 * language. With no usable analysis (no route or source yet, or an empty sample set)
 * it renders nothing and leaves the canvas clear.
 */
export const ProfileOverlayCanvas = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const store = useUiStoreApi();

  // Narrow subscriptions for the rarely-changing renderer inputs: the plan + route +
  // source feed the resolved samples, and the design/units/language feed the
  // renderer. The per-frame progress fraction is NOT read as reactive state here (it
  // would re-render the tree every rAF tick): it drives the redraw through the
  // imperative store subscription in the draw effect below.
  const plan = useUiStore(selectVideoExportPlan);
  const route = useUiStore(selectVideoExportRoute);
  const profileSource = useUiStore((state) => state.videoExport?.profileSource ?? null);
  const design = useUiStore((state) => state.videoExport?.profile?.design ?? "graph");
  const length = useUiStore((state) => state.videoExport?.profile?.length ?? "metric");
  const pace = useUiStore((state) => state.videoExport?.profile?.pace ?? "per-time");
  const slope = useUiStore((state) => state.videoExport?.profile?.slope ?? "degrees");
  const language = useUiStore((state) => state.videoExport?.profile?.language ?? "en");

  // Resolve the per-frame samples once from (plan, route, source), the identical
  // render-free value the recorder composite reads, guarding the null inputs so an
  // unloaded route or source yields an empty set and the overlay simply draws nothing.
  const samples = useMemo(() => {
    if (!plan || !route || !profileSource) {
      return [];
    }

    return resolveProfileSamples(plan, route, profileSource);
  }, [plan, route, profileSource]);

  // The static elevation curve is derived once from the samples, before the per-frame
  // draws, so a fraction tick is a draw rather than a recompute.
  const curve = useMemo(() => buildProfileCurve(samples), [samples]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    // draw fits the backing store to the element's CSS box at the device pixel ratio,
    // clears it, and paints the design's renderer for the sample nearest the fraction.
    // An empty sample set leaves the cleared canvas, so a route/source still loading
    // shows no band rather than a stale one.
    const draw = (): void => {
      const ratio = window.devicePixelRatio || 1;
      const cssWidth = canvas.clientWidth;
      const cssHeight = canvas.clientHeight;
      const pixelWidth = Math.max(1, Math.round(cssWidth * ratio));
      const pixelHeight = Math.max(1, Math.round(cssHeight * ratio));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }

      context.clearRect(0, 0, canvas.width, canvas.height);
      if (samples.length === 0) {
        return;
      }

      // Pick the sample nearest the fraction by rounding to the closest index, the
      // same index the recorder draws for that frame; clamp to the last index.
      const fraction = fractionOf(store.getState());
      const lastIndex = samples.length - 1;
      const index = Math.min(lastIndex, Math.max(0, Math.round(fraction * lastIndex)));
      const sample = samples[index];
      if (!sample) {
        return;
      }

      profileOverlayDesigns[design](
        context,
        sample,
        curve,
        { height: canvas.height, width: canvas.width },
        {
          language,
          length,
          pace,
          slope,
          // The overlay burns no temperature, so the scale is pinned rather than carried
          // on the wizard's profile: a setting with nothing to set.
          temperature: "celsius",
        },
      );
    };

    draw();

    // The overlay's condensed faces may still be loading on the first draw (the
    // canvas paints in the fallback font until then). When they resolve, redraw once
    // so the preview matches the recording's broadcast face; the seam is guarded and
    // never rejects, and a redraw after unmount is harmless (it paints a detached
    // canvas). A disposed flag skips the redraw once the effect has torn down.
    let disposed = false;
    void ensureOverlayFonts().then(() => {
      if (!disposed) {
        draw();
      }
    });

    // Re-fit + redraw when the framed box resizes (the modal's open animation, an
    // aspect change resizing the parent), so the band tracks the canvas size.
    const observer = new ResizeObserver(() => draw());
    observer.observe(canvas);

    // Redraw on each progress tick by subscribing to the store imperatively rather
    // than reading the fraction as reactive state: the listener repaints only when the
    // fraction actually changes, so a preview/record run advancing frame-by-frame is a
    // single canvas paint per frame, never a full effect teardown that would
    // reconstruct the ResizeObserver and re-chain the font promise every frame.
    const unsubscribe = store.subscribe((state, previous) => {
      if (fractionOf(state) !== fractionOf(previous)) {
        draw();
      }
    });

    return () => {
      disposed = true;
      observer.disconnect();
      unsubscribe();
    };
  }, [store, samples, curve, design, length, pace, slope, language]);

  return <canvas ref={canvasRef} style={overlayStyle} />;
};
