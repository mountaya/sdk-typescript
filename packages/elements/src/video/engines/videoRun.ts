import { LngLat, type Map as MapLibreMap, Marker, restoreNow, setNow } from "maplibre-gl";

import type { MapEvents } from "../../compose/engines/events.js";
import type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/index.js";
import { PER_FRAME_IDLE_TIMEOUT_MS, warmPosesThrough } from "../../editor/rules/tileWarm.js";
import {
  VIDEO_FOCUS_MARKER_FILL,
  VIDEO_FOCUS_MARKER_GLYPH_COLOR,
  VIDEO_FOCUS_MARKER_GLYPH_RATIO,
  VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX,
  VIDEO_FOCUS_MARKER_HALO_OPACITY,
  VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS,
  VIDEO_FOCUS_MARKER_RADIUS_PX,
  VIDEO_FOCUS_MARKER_STROKE,
  VIDEO_FOCUS_MARKER_STROKE_WIDTH,
} from "../rules/videoConstants.js";
import { createCanvasFrameCapture } from "../rules/videoFrames.js";
import { previewPoses } from "../rules/videoPreview.js";
import {
  cancelledRecording,
  createCanvasSurface,
  type RecordingMap,
  recordPoses,
} from "../rules/videoRecorder.js";

/**
 * buildVideoFocusMarkerElement returns the small centered dot the live preview
 * drops as a DOM Marker at the moving route point: a white disc with a dark ring,
 * sized to VIDEO_FOCUS_MARKER_RADIUS_PX, with a soft accent halo pulsing behind it.
 * A DOM marker is GPU-composited and moved with setLngLat (cheap, smooth) rather
 * than a per-frame GeoJSON setData round-trip through MapLibre's worker, so the live
 * dot glides instead of stuttering. The dot is not drawn into the WebGL back buffer,
 * so the recorder composites its own copy (dot and halo) onto each output frame (see
 * videoRecorder) to match this look. The styles live inline so the element ships
 * with everything it needs to render, and pointer-events are off so the marker never
 * intercepts a map interaction.
 *
 * The halo is a sibling sized to the halo's full diameter, centered behind the dot
 * and animated with element.animate(): each cycle scales it from the dot's radius
 * out to the halo's max radius while its opacity fades to zero, looping forever over
 * VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS. The animation runs off the wall clock here,
 * which is visually equivalent to the recorder's frame-index-deterministic pulse:
 * a live rehearsal does not need frame-exact phase, only the same look.
 *
 * When `glyphUrl` is supplied, a centered glyph div is stamped over the dot: the
 * activity silhouette masked in VIDEO_FOCUS_MARKER_GLYPH_COLOR, the vanilla-DOM twin
 * of the recorder's tinted composite (buildProfileMarkerElement uses the same mask
 * idiom). Absent (null/undefined) the dot renders plain, so an itinerary with no
 * activity keeps the white disc.
 */
export const buildVideoFocusMarkerElement = (glyphUrl?: string | null): HTMLDivElement => {
  const dotDiameter = VIDEO_FOCUS_MARKER_RADIUS_PX * 2;
  const haloDiameter = VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX * 2;

  // The container centers on the route point (the Marker anchor is "center"); the
  // dot and the halo are both centered within it so the pulse radiates from the dot.
  const container = document.createElement("div");
  container.setAttribute("data-mountaya-video-focus-marker", "");
  container.setAttribute("aria-hidden", "true");
  container.style.alignItems = "center";
  container.style.display = "flex";
  container.style.height = `${dotDiameter}px`;
  container.style.justifyContent = "center";
  container.style.pointerEvents = "none";
  container.style.position = "relative";
  container.style.width = `${dotDiameter}px`;

  // The halo sits behind the dot at the halo's full size; the animation scales it
  // down to the dot's footprint at the start of each pulse and back out to full as
  // it fades, so the ring appears to bloom from under the dot.
  const halo = document.createElement("div");
  halo.style.backgroundColor = VIDEO_FOCUS_MARKER_FILL;
  halo.style.borderRadius = "50%";
  halo.style.height = `${haloDiameter}px`;
  halo.style.left = "50%";
  halo.style.marginLeft = `${-VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX}px`;
  halo.style.marginTop = `${-VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX}px`;
  halo.style.position = "absolute";
  halo.style.top = "50%";
  halo.style.width = `${haloDiameter}px`;
  // The pulse starts tight on the dot (scaled down to the dot's radius) and expands
  // to the full halo radius (scale 1) as it fades, looping over the period. The Web
  // Animations API drives it off the wall clock; guarded so a host without
  // element.animate still mounts a (static) halo rather than throwing.
  const startScale = VIDEO_FOCUS_MARKER_RADIUS_PX / VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX;
  if (typeof halo.animate === "function") {
    halo.animate(
      [
        { opacity: VIDEO_FOCUS_MARKER_HALO_OPACITY, transform: `scale(${startScale})` },
        { opacity: 0, transform: "scale(1)" },
      ],
      {
        duration: VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS,
        easing: "ease-out",
        iterations: Number.POSITIVE_INFINITY,
      },
    );
  }

  const dot = document.createElement("div");
  dot.style.backgroundColor = VIDEO_FOCUS_MARKER_FILL;
  dot.style.border = `${VIDEO_FOCUS_MARKER_STROKE_WIDTH}px solid ${VIDEO_FOCUS_MARKER_STROKE}`;
  dot.style.borderRadius = "50%";
  dot.style.boxSizing = "content-box";
  dot.style.height = `${dotDiameter}px`;
  dot.style.position = "relative";
  dot.style.width = `${dotDiameter}px`;

  container.append(halo, dot);

  // The activity glyph, when present: a silhouette masked in the glyph color, absolutely
  // centered over the dot (like the halo) so it sits on the white disc. Sized to a
  // fraction of the dot diameter so it clears the ring. The mask idiom mirrors
  // buildProfileMarkerElement; absent, the disc stays plain white.
  if (glyphUrl) {
    const glyphSize = dotDiameter * VIDEO_FOCUS_MARKER_GLYPH_RATIO;
    const glyph = document.createElement("div");
    glyph.style.backgroundColor = VIDEO_FOCUS_MARKER_GLYPH_COLOR;
    glyph.style.height = `${glyphSize}px`;
    glyph.style.left = "50%";
    glyph.style.marginLeft = `${-glyphSize / 2}px`;
    glyph.style.marginTop = `${-glyphSize / 2}px`;
    glyph.style.position = "absolute";
    glyph.style.top = "50%";
    glyph.style.width = `${glyphSize}px`;
    const maskUrl = `url("${glyphUrl}")`;
    glyph.style.maskImage = maskUrl;
    glyph.style.webkitMaskImage = maskUrl;
    glyph.style.maskRepeat = "no-repeat";
    glyph.style.webkitMaskRepeat = "no-repeat";
    glyph.style.maskPosition = "center";
    glyph.style.webkitMaskPosition = "center";
    glyph.style.maskSize = "contain";
    glyph.style.webkitMaskSize = "contain";
    container.append(glyph);
  }

  return container;
};

/**
 * VideoRun is one preview or record in flight: the `controller` its pipeline honors, the
 * `restorePose` the camera returns to when it settles, and `release`, which takes its
 * listener back off the caller's signal.
 */
interface VideoRun {
  readonly controller: AbortController;
  readonly release: () => void;
  readonly restorePose: RecordingCamera;
}

/**
 * VideoRunEngine orchestrates a single video run (a live preview flight or a
 * frame-capturing record) over a map. It owns the run lifecycle (snapshot the
 * camera, link the caller's abort signal, restore the camera and the renderer
 * clock when the loop settles) and the moving "you are here" dot the flight drives
 * along the route. The lower-level frame loops (videoPreview, videoRecorder) do
 * the per-frame stepping and encoding; this orchestrates them and adapts the map
 * to the seams they need.
 *
 * It holds no back-reference to a map client: it takes the map and the map's
 * {@link MapEvents} (so the recorder's render-wait listener is swept with the map's own) and
 * nothing else. The one camera read it needs, the pre-run pose it restores to, it
 * takes from the map it already holds. The dependency direction stays one-way,
 * mirroring CursorEngine, MapLockGuard, and SearchHighlightLayer, and it is what
 * lets a client take this as an optional seam rather than construct it.
 *
 * After {@link VideoRunEngine.dispose} it touches the map no more: a preview resolves without
 * flying, a record answers a cancel without warming or capturing, and the focus dot is not placed.
 */
export class VideoRunEngine {
  // The in-flight video run (preview or record): its AbortController, the camera
  // pose the user left before it (or before the run it superseded) started, and
  // the release for its listener on the caller's signal, so a new run, a dispose,
  // or an external abort can stop the loop and restore the pre-run view. Only one
  // run is ever active at a time (previewPoses and recordPoses abort any prior run
  // before starting), so a single field holds it. Null when no run is active.
  private videoRun: VideoRun | null = null;
  // The moving "you are here" dot the live preview shows, a DOM Marker positioned at
  // the route point under the camera each frame. Held so a per-frame move reuses the
  // one marker (setLngLat, GPU-composited, smooth) rather than stacking, and a null
  // frame or dispose removes it. Null between flights. The recorder does NOT use this
  // marker (a DOM overlay is outside gl.readPixels): it composites its own dot onto
  // each output frame instead.
  private videoFocusMarker: Marker | null = null;
  // The activity glyph URL the moving dot masks over its white disc, set from the
  // preview/record options at the start of a run and read when setVideoFocusMarker
  // builds the marker element (preview) and forwarded into the recorder (record). Null
  // when the itinerary carries no activity, which reproduces the plain-disc marker.
  private focusGlyphUrl: string | null = null;
  // Whether dispose has run. The engine was handed its map and let go of it then, so every entry
  // point reads this before it touches the map.
  private disposed = false;
  private readonly watermarkUrl: string | undefined;

  /**
   * @param map The MapLibre map a run flies and captures.
   * @param events The map's events (`MountayaMap.events`), which the recorder's render waits
   * listen through.
   * @param options `watermarkUrl` is the file the brand mark of a recording is read from, for a
   * host that records under a mark of its own; absent, the recording carries `WATERMARK_URL`, the
   * mark this package holds. A file that does not load leaves the frames without a mark. Whether
   * a recording carries the mark at all is `recordPoses`'s `watermark` option.
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly events: MapEvents,
    options: { readonly watermarkUrl?: string | undefined } = {},
  ) {
    this.watermarkUrl = options.watermarkUrl;
  }

  /**
   * getCameraPose reads the map's current camera as a fully-resolved pose, the snapshot
   * a run restores to when its loop settles or aborts.
   */
  private getCameraPose(): RecordingCamera {
    const center = this.map.getCenter();

    return {
      bearing: this.map.getBearing(),
      center: [center.lng, center.lat],
      pitch: this.map.getPitch(),
      zoom: this.map.getZoom(),
    };
  }

  /**
   * previewPoses flies the camera along the given fully-resolved poses on the map
   * with no frame capture: the live rehearsal of a recording. It snapshots the
   * camera and opens a run linked to the caller's signal, steps the poses through
   * the videoPreview loop, and restores the pre-preview camera when the fly
   * settles. A cancelled preview resolves cleanly. A preview that fails inside a frame,
   * on a throw of the map or of the progress callback, rejects with what was thrown,
   * once the camera is restored.
   *
   * `options.planDurationMs`, when supplied, is the plan's wall-clock length (its
   * base duration plus every hold), so the rehearsal lasts the same time as the
   * recording and dwells correctly on holds: the pose count alone undercounts the
   * holds, which extend the wall-clock the frames span but not their number. Absent,
   * the preview falls back to pacing the grid at its own fixed cadence.
   */
  async previewPoses(
    poses: readonly RecordingCamera[],
    options: {
      focusGlyphUrl?: string | undefined;
      markers?: [number, number][] | undefined;
      onProgress?: ((progress: VideoProgress) => void) | undefined;
      planDurationMs?: number | undefined;
      signal: AbortSignal;
    },
  ): Promise<void> {
    if (this.disposed) {
      return;
    }

    // Store the activity glyph the moving dot masks for this run, so each per-frame
    // setVideoFocusMarker rebuilds the marker with the resolved URL. Null when the
    // itinerary carries no activity, which yields the plain white disc.
    this.focusGlyphUrl = options.focusGlyphUrl ?? null;

    // Snapshot the camera and open a run linked to the caller's signal: a fresh
    // preview/record aborts any prior run, and dispose can abort this one. The
    // pre-preview pose is restored when the fly settles, so the rehearsal always
    // returns the map to where the user left it.
    const run = this.beginVideoRun(options.signal);

    try {
      await previewPoses({
        map: {
          jumpTo: (pose) => this.map.jumpTo(pose),
          setMarker: (lngLat) => this.setVideoFocusMarker(lngLat),
        },
        markers: options.markers,
        onProgress: options.onProgress,
        planDurationMs: options.planDurationMs,
        poses,
        signal: run.controller.signal,
      });
    } finally {
      this.endVideoRun(run);
    }
  }

  /**
   * recordPoses captures and encodes the given fully-resolved poses into a video
   * on the map, one frame per pose, through the videoRecorder loop. Same run
   * lifecycle as previewPoses; the recorder asserts preserveDrawingBuffer and
   * resolves a structured result rather than throwing, so this never rejects.
   *
   * Before the capture loop it runs a pre-flight warm pass over the poses (a
   * strided jump through the flight viewports, awaiting tile-idle at each stop) so
   * the flight-zoom basemap, itinerary, and DEM tiles are loaded and resident
   * before any frame is captured. Without it the loop captures empty/black tiles
   * for the closer flight zoom, whose tiles prewarmTerrain (which warms only the
   * fit zoom) never requested. The enlarged map tile cache keeps the warmed tiles
   * from being evicted as the camera flies on. A caller that has just swept these very
   * poses, every frame's zoom and pitch included, passes `warmed: true`, and the capture
   * loop starts with no warm pass.
   */
  async recordPoses(
    poses: readonly RecordingCamera[],
    output: RecordOutput,
    options: {
      focusGlyphUrl?: string | undefined;
      markers?: [number, number][] | undefined;
      onProgress?: ((progress: VideoProgress) => void) | undefined;
      profile?: RecordProfile | undefined;
      signal: AbortSignal;
      /**
       * Whether the caller has just warmed these very poses' viewports, every frame's zoom and
       * pitch included, so no warm pass runs.
       */
      warmed?: boolean | undefined;
      watermark?: boolean | undefined;
    },
  ): Promise<VideoRecordingResult> {
    if (this.disposed) {
      return cancelledRecording(output);
    }

    // Store the activity glyph for this run so it is forwarded into the recorder's
    // composite surface below (the record path draws its own dot into each frame and
    // does not use the DOM marker). Null when the itinerary carries no activity.
    this.focusGlyphUrl = options.focusGlyphUrl ?? null;

    // Same run lifecycle as previewPoses: snapshot the camera, link the signal,
    // restore the camera (and the renderer clock, which the recorder restores
    // internally) when the loop settles. The recorder asserts preserveDrawingBuffer
    // and resolves a structured result rather than throwing, so this never rejects.
    const run = this.beginVideoRun(options.signal);

    try {
      // Warm the flight-zoom tiles before the capture loop so frames read complete
      // viewports rather than black tiles still in flight. The pass honors the run
      // signal, so a cancel during warming bails before any capture. It leaves the
      // camera on the last warmed viewport; the loop's first jumpTo lands frame 0's
      // pose, and endVideoRun restores the pre-run camera afterward.
      if (options.warmed !== true) {
        await this.warmPosesForRecording(poses, run.controller.signal);
      }

      return await recordPoses({
        focusGlyphUrl: this.focusGlyphUrl ?? undefined,
        map: this.buildRecordingMap(),
        markers: options.markers,
        onProgress: options.onProgress,
        output,
        poses,
        profile: options.profile,
        seams: {
          createCapture: () => createCanvasFrameCapture(this.map.getCanvas()),
          // The shipped surface, reading the mark from the file the host stated. Unstated, the
          // builder's own default stands.
          createSurface: (surfaceOptions) =>
            createCanvasSurface({ ...surfaceOptions, watermarkUrl: this.watermarkUrl }),
        },
        signal: run.controller.signal,
        watermark: options.watermark,
      });
    } finally {
      this.endVideoRun(run);
    }
  }

  /**
   * setVideoFocusMarker drops (or, with null, clears) the moving "you are here" dot
   * the video preview/record drives along the route: the point on the trail under
   * the camera for the current frame.
   */
  setVideoFocusMarker(lngLat: [number, number] | null): void {
    if (this.disposed) {
      return;
    }

    // The dot is a DOM Marker the live preview moves with setLngLat: a per-frame
    // GeoJSON setData round-trips through MapLibre's worker and stutters, whereas a
    // DOM marker is GPU-composited and glides. previewPoses drives this each frame,
    // so the cheap move matters. It aligns to the trail because the container
    // ResizeObserver keeps the canvas matched to its box (so the projection the
    // marker rides is correct). The recorder does NOT use this marker (a DOM overlay
    // is outside gl.readPixels): it composites its own dot onto each output frame. A
    // dedicated seam rather than reusing setProfileMarker: the profile marker is
    // MapLibre's teardrop pin (anchored at its tip, it reads as pointing down, which is
    // wrong for the video run's tilted near-overhead camera), and this dot stays
    // independent of the profile/search/mini markers so it neither begins nor
    // disturbs any of them.
    if (!lngLat) {
      this.videoFocusMarker?.remove();
      this.videoFocusMarker = null;

      return;
    }

    const center = new LngLat(lngLat[0], lngLat[1]);

    // Fast path: the marker is already up, so a per-frame move is a single setLngLat
    // on the existing marker, never a re-create.
    if (this.videoFocusMarker) {
      this.videoFocusMarker.setLngLat(center);

      return;
    }

    // First frame of the flight: build the dot centered on the route point. anchor
    // "center" puts the disc's centre on the coordinate (unlike a teardrop pin) so it
    // reads as a position cursor under the tilted camera.
    this.videoFocusMarker = new Marker({
      anchor: "center",
      element: buildVideoFocusMarkerElement(this.focusGlyphUrl),
    })
      .setLngLat(center)
      .addTo(this.map);
  }

  /**
   * dispose aborts an in-flight video run and restores its pre-run camera and clock,
   * then sweeps a lingering focus dot. The run teardown runs in one fixed order
   * (abort, endVideoRun, restoreNow), and the client
   * calls this BEFORE the event engine's own dispose so the recorder's render-wait
   * listener (held by the event engine) lets its loop bail and its finally restore
   * the clock before the listener is detached. restoreNow is a no-op when the clock
   * was never frozen (a preview, or a record already past its finally).
   */
  dispose(): void {
    // Abort an in-flight video run and restore its pre-run camera and clock before
    // the listener sweep, mirroring how the edit engines are torn down first: the
    // recorder's render-wait listener is held by the event engine, so the abort
    // lets its loop bail and its finally restore the clock before dispose detaches
    // the render listener. endVideoRun restores the camera; restoreNow is a no-op
    // when the clock was never frozen (a preview, or a record already past its
    // finally).
    if (this.videoRun) {
      const run = this.videoRun;
      run.controller.abort();
      this.endVideoRun(run);
      restoreNow();
    }

    this.videoFocusMarker?.remove();
    this.videoFocusMarker = null;
    this.disposed = true;
  }

  /**
   * beginVideoRun opens a video run (preview or record): it aborts any run
   * already in flight, takes the pose to restore, and returns the run, whose
   * controller aborts when the caller's signal does (so one signal drives both the
   * caller's cancel and the internal teardown). The run's controller signal is the
   * one the pipeline honors.
   *
   * The pose to restore is the camera the user left, which is not always the camera
   * now. A run that supersedes one still in flight finds the camera on a pose of that
   * flight, and the superseded run hands its restore over rather than performing it,
   * so the new run inherits the pose the superseded one took. Snapshotting the camera
   * here instead would park the map on a frame of a flight nobody is watching once
   * the new run settles.
   *
   * The listener on the caller's signal leaves with the run ({@link endVideoRun}
   * releases it). A caller that keeps one signal for a whole session would otherwise
   * hold a closure per run it ever started, each keeping its controller alive.
   */
  private beginVideoRun(signal: AbortSignal): VideoRun {
    // A new run supersedes any prior one: abort it so its loop stops. Its own
    // restore finds the session field already on this run and stands down, so this
    // run takes over the pose that restore would have landed.
    const superseded = this.videoRun;
    superseded?.controller.abort();

    const controller = new AbortController();
    const abort = (): void => {
      controller.abort();
    };
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", abort, { once: true });
    }

    const run: VideoRun = {
      controller,
      release: () => {
        signal.removeEventListener("abort", abort);
      },
      restorePose: superseded?.restorePose ?? this.getCameraPose(),
    };
    this.videoRun = run;

    return run;
  }

  /**
   * endVideoRun closes a video run started by beginVideoRun: it releases the run's
   * listener on the caller's signal whatever else happens, then restores the pre-run
   * camera and clears the session field, but only when the field still points at
   * this run. A superseding run already took the field and the pose to restore, so a
   * late teardown must not clobber it. Restoring through jumpTo lands the camera
   * exactly where the run began. Idempotent: dispose and the run's own settle may
   * both reach it.
   */
  private endVideoRun(run: VideoRun): void {
    run.release();

    if (this.videoRun !== run) {
      return;
    }

    this.map.jumpTo({
      bearing: run.restorePose.bearing,
      center: run.restorePose.center,
      pitch: run.restorePose.pitch,
      zoom: run.restorePose.zoom,
    });
    this.videoRun = null;
  }

  /**
   * buildRecordingMap adapts this MapLibre map to the RecordingMap the recorder
   * drives: the clock freeze/restore map onto maplibre's setNow/restoreNow, the
   * camera jump onto jumpTo, the canvas size onto the drawing buffer dimensions,
   * the preserve-buffer probe onto the WebGL context attribute, the coordinate→pixel
   * projection (so the recorder can composite the focus dot onto each frame after
   * the jump), and the per-frame wait onto waitForRecorderFrame. Built per record
   * call so it always reads the live map. There is no setMarker: the recorder draws
   * the dot into each output frame itself (a DOM marker is outside gl.readPixels), so
   * the map is never asked to place one during a record.
   */
  private buildRecordingMap(): RecordingMap {
    return {
      captureCanvasSize: () => {
        const canvas = this.map.getCanvas();

        return { height: canvas.height, width: canvas.width };
      },
      freezeClock: (timeMs: number) => setNow(timeMs),
      isDrawingBufferPreserved: () => {
        const context =
          this.map.getCanvas().getContext("webgl2") ?? this.map.getCanvas().getContext("webgl");

        return context?.getContextAttributes()?.preserveDrawingBuffer === true;
      },
      jumpTo: (pose) => this.map.jumpTo(pose),
      project: (lngLat) => this.projectToCaptureBuffer(lngLat),
      restoreClock: () => restoreNow(),
      waitForFrame: (signal) => this.waitForRecorderFrame(signal),
    };
  }

  /**
   * projectToCaptureBuffer projects a [lng, lat] to its pixel in the WebGL CAPTURE
   * buffer's coordinate space (canvas.width/height, the device-pixel back buffer the
   * recorder reads), so the recorder can scale it onto the output frame the same way
   * it scales the captured pixels (captureSize → output dimensions). map.project
   * returns CSS container pixels, so the result is multiplied by the buffer/CSS ratio
   * (the device-pixel ratio the renderer drew at) on each axis. The recorder needs
   * capture-space pixels because the dot is a 2D-canvas composite, not a map marker:
   * there is no DOM marker in the frame the recorder reads.
   */
  private projectToCaptureBuffer(lngLat: [number, number]): [number, number] {
    const point = this.map.project(lngLat);
    const canvas = this.map.getCanvas();
    // canvas.width/height are the device back-buffer pixels; clientWidth/Height are
    // the CSS box map.project measured against. Their ratio is the device-pixel ratio
    // the map rendered at; guard a zero CSS box (an unattached canvas) with a ratio
    // of 1 so the projection still lands somewhere finite.
    const scaleX = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1;
    const scaleY = canvas.clientHeight > 0 ? canvas.height / canvas.clientHeight : 1;

    return [point.x * scaleX, point.y * scaleY];
  }

  /**
   * waitForRecorderFrame triggers a repaint and resolves once the renderer has
   * reached tile-idle (every requested tile for this frame's viewport painted), so
   * the back buffer holds a complete frame before the recorder reads it, not a
   * partial frame with empty/black tiles still in flight. It is the per-frame
   * counterpart to waitForRender's idle gate: it resolves immediately when the map
   * already reports loaded() (the warm-tile fast path, and most frames take it, since the
   * pre-flight warm pass loaded the flight-zoom tiles and the enlarged cache keeps
   * them resident), else on the next "idle", else after PER_FRAME_IDLE_TIMEOUT_MS
   * so a stalled tile fetch cannot hang the run (a frame with a few late tiles
   * beats no recording). It resolves immediately if the signal is already aborted, and
   * at once on an abort made while it waits.
   * The idle listener is registered through the event engine (so dispose sweeps
   * it) and self-detaches on the first of idle/timeout; the wait never rejects.
   */
  private waitForRecorderFrame(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();

        return;
      }

      // Kick the renderer so a frame is drawn even when nothing else dirtied the
      // map (a jumpTo to an already-warmed viewport may not schedule a paint on its
      // own), then gate on tile-idle below.
      this.map.triggerRepaint();

      // Fast path: every tile for this frame's viewport is already painted (the
      // common case once the warm pass loaded the flight-zoom tiles), so the back
      // buffer is complete: resolve without waiting a frame.
      if (this.map.loaded()) {
        resolve();

        return;
      }

      let settled = false;
      let detach = () => {};
      // The first of the idle, the timeout and an abort ends the wait, and takes the other two
      // down with it: a Cancel on a slow frame stops the recording now.
      const finish = (): void => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timeout);
        detach();
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timeout = setTimeout(finish, PER_FRAME_IDLE_TIMEOUT_MS);
      signal.addEventListener("abort", finish, { once: true });

      // Resolve on the next idle (fired once the pending tile load for this frame's
      // viewport settles) through the dispose-swept event engine, so a teardown mid-run
      // detaches it rather than leaking.
      detach = this.events.on("idle", finish);
    });
  }

  /**
   * warmPosesForRecording jumps the camera through a STRIDED subset of the flight
   * poses before the capture loop, awaiting tile readiness at each stop, so the
   * flight-zoom basemap, itinerary-vector, and DEM tiles every frame will need are
   * loaded (and, with the enlarged map tile cache, resident) before the first
   * capture. It is the run engine's twin of MapLibreClient.warmPoses, working
   * over the live map the run owns: it strides the poses (every Nth, capped so a
   * long route warms at most PREFLIGHT_WARM_MAX_STOPS viewports) and waits for the
   * renderer to settle at each stop, bounded per stop so a stalled tile fetch
   * cannot hang the warm pass. It honors `signal`: an abort stops the pass at the
   * next stop and resolves. Best-effort: it never rejects, so a warm that cannot
   * complete still lets the capture loop run.
   */
  private async warmPosesForRecording(
    poses: readonly RecordingCamera[],
    signal: AbortSignal,
  ): Promise<void> {
    // The published warm pass, not a second copy of the stride. The map client runs the same
    // loop before a scripted camera tour; a stride fixed in one and not the other is a frame
    // that captures a half-loaded viewport, with nothing naming which copy was wrong.
    return warmPosesThrough(this.map, this.events, poses, signal);
  }
}
