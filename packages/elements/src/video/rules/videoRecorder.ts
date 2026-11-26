import { containerExtension } from "../../camera/rules/presets.js";
import type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/index.js";
import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
import { MILLISECONDS_PER_SECOND } from "../../units/rules/conversions.js";
import {
  buildProfileCurve,
  ensureOverlayFonts,
  type ProfileCurve,
  profileOverlayDesigns,
} from "../profileOverlay/rules/registry.js";
import {
  BLACK_FRAME_EXTRA_SETTLE_MS,
  BLACK_FRAME_MAX_RETRIES,
  MIN_CANVAS_DIMENSION,
  resolveDimensions,
  VIDEO_FOCUS_MARKER_FILL,
  VIDEO_FOCUS_MARKER_GLYPH_RATIO,
  VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX,
  VIDEO_FOCUS_MARKER_HALO_OPACITY,
  VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS,
  VIDEO_FOCUS_MARKER_RADIUS_PX,
  VIDEO_FOCUS_MARKER_STROKE,
  VIDEO_FOCUS_MARKER_STROKE_WIDTH,
  type VideoDimensions,
  watermarkScale,
} from "./videoConstants.js";
import {
  createVideoEncoder,
  type EncoderFactory,
  type VideoEncoderHandle,
} from "./videoEncoder.js";
import type { FrameCapture } from "./videoFrames.js";
import { isBufferAllBlack } from "./videoFrames.js";
import { compositeWatermark, loadFocusGlyphCanvas, loadWatermarkCanvas } from "./videoWatermark.js";
import { WATERMARK_URL } from "./watermarkMark.js";

/**
 * RecordingMap is the recorder's render-side view of the map: the few operations
 * a frozen-clock capture drives, abstracted behind an interface so the
 * orchestration runs against a fake in a unit test (a real WebGL frozen-clock
 * capture cannot run headless). The real MapLibre client adapts itself to this
 * shape; every method maps to one renderer operation.
 */
export interface RecordingMap {
  /**
   * captureCanvasSize returns the WebGL canvas's pixel dimensions, the source
   * resolution the back buffer is read at before scaling onto the output frame.
   */
  captureCanvasSize: () => { height: number; width: number };
  /**
   * freezeClock pins the renderer's clock to `timeMs` so tile/terrain/sprite
   * animations resolve deterministically for the frame about to be captured. The
   * camera motion is driven by jumpTo, not the clock, so a frozen clock never
   * stalls the camera.
   */
  freezeClock: (timeMs: number) => void;
  /**
   * isDrawingBufferPreserved reports whether the map was built with
   * preserveDrawingBuffer. The recorder asserts it before the loop: without it the
   * back buffer is cleared after the present step and every read returns black.
   */
  isDrawingBufferPreserved: () => boolean;
  /** jumpTo snaps the camera to the given fully-resolved pose with no animation. */
  jumpTo: (pose: RecordingCamera) => void;
  /**
   * project converts a [lng, lat] to its pixel in the CAPTURE buffer's coordinate
   * space (the device-pixel back buffer the frame is read from), so the recorder can
   * composite the moving "you are here" dot onto each frame at the right place. It is
   * read AFTER jumpTo for a frame, so the projection reflects that frame's camera.
   * The recorder scales the returned pixel onto the output frame the same way it
   * scales the captured pixels (captureSize → output dimensions); the dot is a 2D
   * composite, not a map marker, because a DOM marker is outside gl.readPixels.
   */
  project: (lngLat: [number, number]) => [number, number];
  /**
   * restoreClock resumes normal time flow after the loop, undoing freezeClock so
   * the map's animations run live again.
   */
  restoreClock: () => void;
  /**
   * waitForFrame triggers a repaint and resolves once the renderer has drawn the
   * frame (so the back buffer is ready to read), or once a timeout elapses, or
   * immediately if `signal` is already aborted. It never rejects: the recorder
   * checks the signal itself between frames.
   */
  waitForFrame: (signal: AbortSignal) => Promise<void>;
}

/**
 * MarkerPixel is the moving "you are here" dot's position for one frame, in the
 * CAPTURE buffer's pixel space (the same coordinate space the captured RGBA pixels
 * are in). The surface scales it onto the output frame the same way it scales those
 * pixels, then fills the dot there.
 */
export interface MarkerPixel {
  x: number;
  y: number;
}

/**
 * RecorderSurface is the 2D composite the recorder paints each frame onto before
 * the encoder reads it: a frame `canvas` (the encoder's source) and a `paintFrame`
 * that scales the captured back-buffer pixels onto it, draws the moving dot, draws
 * the live profile overlay (when configured), and composites the watermark. It is
 * built once per run behind a seam so the GL-free orchestration test can inject a
 * fake without a real 2D canvas.
 */
export interface RecorderSurface {
  /** canvas is the output frame canvas the encoder captures from. */
  canvas: HTMLCanvasElement;
  /**
   * paintFrame paints the captured top-down RGBA `pixels` (at the source capture
   * size the surface was built for) onto the frame canvas, scaled to the output
   * dimensions, draws the moving "you are here" dot at `marker` (when present, in
   * capture-buffer pixels, scaled onto the frame the same way the pixels are) with the
   * activity glyph stamped on it when one was loaded, draws the profile overlay for
   * frame `index` (when a profile was configured), then composites the watermark on
   * top. A null `marker` draws no dot (and no glyph) for that frame; a frame `index`
   * with no matching sample (a length mismatch) skips the overlay rather than throwing.
   */
  paintFrame: (pixels: Uint8Array, marker: MarkerPixel | null, index: number) => void;
}

/**
 * RecorderSeams are the injected collaborators the recorder orchestrates: the
 * encoder factory, the frame-capture builder, and the composite-surface builder.
 * The surface builder and the encoder factory default to their production
 * implementations. The capture has no default, because it is bound to the canvas of
 * the caller's own renderer: `createCanvasFrameCapture` builds one over a WebGL
 * canvas. A unit test passes fakes to assert the capture/encode ordering and
 * cancellation without a real GL context, codec, or 2D canvas.
 */
export interface RecorderSeams {
  /**
   * createCapture builds the FrameCapture bound to the map's WebGL canvas. The
   * recorder calls it once before the loop; the production builder resolves the GL
   * context and reads the back buffer, a fake returns a deterministic buffer.
   */
  createCapture: () => FrameCapture;
  /**
   * createSurface builds the 2D composite surface for the given output dimensions
   * and source capture size, optionally wiring the live profile overlay (the surface
   * resolves its renderer and precomputes the elevation curve once), or resolves
   * null when a 2D context is unavailable. `fps` is the output frame rate the surface
   * uses to derive the focus halo's frame-index-deterministic pulse phase, so
   * re-encoding the same plan yields identical halo frames. `focusGlyphUrl`, when set,
   * is the activity silhouette the surface loads and tints once and stamps on the moving
   * dot each frame (absent, the dot stays a plain disc). `watermark` is the answer
   * {@link recordPoses} reads off the recording's organization; it does NOT touch tile
   * attribution, which is a licence obligation the map carries on its own. Defaults to the
   * document-backed builder; a node test injects a fake.
   *
   * @default createCanvasSurface
   */
  createSurface?: ((options: CanvasSurfaceOptions) => Promise<RecorderSurface | null>) | undefined;
  /**
   * encoderFactory builds the encoder bound to the frame canvas.
   *
   * @default The shipped encoder, which muxes through the optional peer `mediabunny` and
   * fails the run with an error naming the install when the peer is absent.
   */
  encoderFactory?: EncoderFactory | undefined;
}

/**
 * RecordPosesArgs bundle one recording run: the map to capture, the resolved
 * poses (one per frame), the optional per-frame route-marker positions aligned to
 * the poses (marker[i] for pose i, composited onto the frame as the moving dot; an
 * empty/absent array draws no dot), the optional live profile overlay (its samples
 * index-aligned with the poses too), the optional `focusGlyphUrl` the moving dot masks
 * (absent = a plain disc), the output configuration, the injected seams, and the
 * caller's progress and abort options.
 */
export interface RecordPosesArgs {
  focusGlyphUrl?: string | undefined;
  map: RecordingMap;
  markers?: [number, number][] | undefined;
  onProgress?: ((progress: VideoProgress) => void) | undefined;
  output: RecordOutput;
  poses: readonly RecordingCamera[];
  profile?: RecordProfile | undefined;
  seams: RecorderSeams;
  signal: AbortSignal;
  /**
   * The organization the recording is made for, as `MountayaMap.loadOrganization` reads it
   * (`geo.organization.watermark`): every frame carries the Mountaya watermark unless it answers
   * white label, and a read that fails leaves the mark on, the direction it is safe to be wrong
   * in, since a frame that should have carried it and did not is unrecoverable once the file is
   * out. No member of a recording takes the mark off.
   *
   * It governs the MARK and nothing else. Tile attribution (the basemap's, the overlays') is a
   * licence obligation of the sources the map draws, it is composited by the renderer rather
   * than by this loop, and no organization removes it.
   */
  organization: () => Promise<{ readonly white_label: boolean }>;
}

/**
 * cancelledResult is the resolved outcome of a cancelled run: no blob,
 * cancelled true, carrying the container extension so the caller still knows the
 * format that was targeted. The recorder resolves this rather than rejecting, so
 * a cancel is a clean branch for the caller.
 */
const cancelledResult = (extension: string): VideoRecordingResult => ({
  blob: null,
  cancelled: true,
  extension,
});

/**
 * cancelledRecording is the cancel a run answers for an output before any of it began, for a
 * caller that stops short of the recorder: an engine disposed before it was asked to record.
 */
export const cancelledRecording = (output: RecordOutput): VideoRecordingResult =>
  cancelledResult(containerExtension(output.format));

/**
 * unavailableResult is the resolved outcome of a run that could not start, which nobody
 * cancelled: no pose to capture, no drawing buffer to read, a canvas under the minimum
 * size, no 2D context to composite in, a first frame that read black. It keeps the
 * cancel's shape, no blob and `cancelled` true, so a caller that branches on `blob`
 * alone needs no other branch, and adds `reason: "unavailable"` for the one that
 * tells "nothing can record here" from a cancel.
 */
const unavailableResult = (extension: string): VideoRecordingResult => ({
  blob: null,
  cancelled: true,
  extension,
  reason: "unavailable",
});

/**
 * failedResult is the resolved outcome of a run that failed rather than was cancelled: no
 * blob, `cancelled` false, and the `error` it stopped on. A thrown value that is no `Error`
 * arrives as a `MountayaElementsRejectionError` holding it as its cause ({@link errorFrom}), so
 * the field always has a message a caller can show, whatever was thrown.
 */
const failedResult = (extension: string, cause: unknown): VideoRecordingResult => ({
  blob: null,
  cancelled: false,
  error: errorFrom(cause, "Recording failed."),
  extension,
});

/**
 * discardPartial cancels the encoder's output, the step every early exit takes so no
 * truncated file escapes, and does nothing when no encoder was built. It never throws.
 */
const discardPartial = async (encoder: VideoEncoderHandle | null): Promise<void> => {
  try {
    await encoder?.cancel();
  } catch {
    // A discard that fails leaves a partial buffer nobody reads, which is nothing a caller can
    // act on. The outcome the caller hears about is the one that ended the run, and a second
    // failure reported in its place would hide it.
  }
};

/**
 * assertPixelCount holds one side of a canvas the surface builds to a size a canvas takes.
 *
 * @throws {MountayaElementsError} When the side is not a whole number of pixels, 1 or more.
 */
const assertPixelCount = (member: string, pixels: number): void => {
  if (!Number.isInteger(pixels) || pixels < 1) {
    throw new MountayaElementsError(
      `createCanvasSurface: ${member} is ${String(pixels)}; pass a whole number of pixels, ` +
        "1 or more.",
    );
  }
};

/**
 * CanvasSurfaceOptions is what a recorder surface is built from: the output frame's
 * `dimensions`, the `captureSize` the map's back buffer is read at, and what the frames carry
 * beyond the map. The recorder hands the {@link RecorderSeams.createSurface} seam every member.
 */
export interface CanvasSurfaceOptions {
  /** The pixel size the map's back buffer is read at, before it is scaled to the frame. */
  readonly captureSize: { readonly height: number; readonly width: number };
  /** The output frame's pixel size. */
  readonly dimensions: VideoDimensions;
  /** The activity silhouette stamped on the moving dot. Absent, the dot stays a plain disc. */
  readonly focusGlyphUrl?: string | undefined;
  /** The output frame rate, which paces the focus halo. Absent, the halo holds still. */
  readonly fps?: number | undefined;
  /** The live profile overlay. Absent, the frames carry none. */
  readonly profile?: RecordProfile | undefined;
  /**
   * Whether the brand mark is composited into each frame: the answer {@link recordPoses} reads
   * off the recording's organization.
   *
   * @default true
   */
  readonly watermark?: boolean | undefined;
}

/**
 * createCanvasSurface is the production RecorderSurface builder: it creates the
 * output frame canvas (filled solid black up front so any uncovered region
 * encodes as black rather than uninitialized memory), an intermediate canvas the
 * raw back-buffer bytes are painted into at the source resolution before scaling,
 * loads the brand watermark once, loads and tints the activity focus glyph once when
 * `focusGlyphUrl` is set (the same load-once precedent), and, when a profile is
 * configured, resolves its design renderer, precomputes the static elevation curve
 * from the samples once (mirroring the load-once watermark, so the per-frame composite
 * is a draw, not a recompute), and awaits the overlay's faces so the readouts draw in
 * the intended face from the first frame (the await is guarded and never throws, so an
 * absent face resolves at once). paintFrame then blits source → scaled frame → halo →
 * dot → glyph → profile overlay → watermark each call. `fps` sets the focus halo's
 * pulse cadence: the halo
 * phase is derived from the frame index and the fps, never a wall clock, so
 * re-encoding the same plan yields byte-identical halo frames. `watermark` defaults to
 * true and, false for an organization holding white label, skips the mark's load so every
 * frame is composited without it: the brand mark only, never the tile attribution the renderer
 * draws. The mark is {@link WATERMARK_URL}, the one this package holds. Resolves null when a
 * 2D context is unavailable.
 *
 * @throws {MountayaElementsError} Naming the member, when a side of `dimensions` or of
 * `captureSize` is not a whole number of pixels, 1 or more, or when a stated `fps` is not a
 * finite number above 0. A canvas takes such a side as zero and an image buffer refuses
 * it, so the run would end on an error of the browser's own or film nothing. The promise
 * rejects before anything is built or fetched.
 *
 * It is one function on purpose. `paintFrame` draws from every canvas, image and size built
 * above it, each loaded once, and held apart those would be an argument list as long as the
 * function.
 */
export const createCanvasSurface = async (
  options: CanvasSurfaceOptions,
): Promise<RecorderSurface | null> => {
  const { captureSize, dimensions, focusGlyphUrl, fps, profile, watermark = true } = options;
  assertPixelCount("dimensions.width", dimensions.width);
  assertPixelCount("dimensions.height", dimensions.height);
  assertPixelCount("captureSize.width", captureSize.width);
  assertPixelCount("captureSize.height", captureSize.height);
  if (fps !== undefined && (!Number.isFinite(fps) || fps <= 0)) {
    throw new MountayaElementsError(
      `createCanvasSurface: fps is ${String(fps)}; pass a number of frames per second above ` +
        "0, or omit it for a halo that holds still.",
    );
  }

  const canvas = document.createElement("canvas");
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) {
    return null;
  }

  context.fillStyle = "#000000";
  context.fillRect(0, 0, dimensions.width, dimensions.height);

  const blit = document.createElement("canvas");
  blit.width = captureSize.width;
  blit.height = captureSize.height;
  const blitContext = blit.getContext("2d", { alpha: true });
  if (!blitContext) {
    return null;
  }

  const frameImage = blitContext.createImageData(captureSize.width, captureSize.height);

  // ONE decision point for the mark, taken here rather than at the per-frame composite.
  // `compositeWatermark` is already a documented no-op on a null canvas, so a suppressed
  // mark is a mark that was never rasterized, which also spares a suppressed run the
  // asset fetch. A second guard at the paint site would be a second thing to keep in
  // agreement with this one.
  const watermarkCanvas = watermark
    ? await loadWatermarkCanvas(Math.min(dimensions.width, dimensions.height), WATERMARK_URL)
    : null;

  // Resolve the profile overlay once: pick the design's renderer and precompute the
  // static elevation curve from the samples up front (the watermark precedent:
  // load-once, draw-per-frame), so paintFrame only looks up this frame's sample.
  // Absent profile leaves both null and the overlay step is skipped, so a no-profile
  // recording composites nothing more than the map, the dot and the mark.
  const profileRenderer = profile ? profileOverlayDesigns[profile.design] : null;
  const profileCurve: ProfileCurve | null = profile ? buildProfileCurve(profile.samples) : null;

  // Ensure any overlay font faces are ready before the frame loop so the readouts draw
  // in the intended face from the very first frame rather than swapping fonts a few
  // frames in. The overlay draws in the always-available system-ui stack, so this
  // resolves at once; the guarded, never-throwing await is kept as the seam for a
  // future self-hosted brand face. Only awaited when an overlay is configured: a
  // no-profile recording waits on no font.
  if (profile) {
    await ensureOverlayFonts();
  }

  // The capture buffer is scaled onto the output frame by these per-axis factors;
  // the dot's capture-space pixel is scaled by the same ones so it lands where the
  // map drew the route point.
  const scaleX = dimensions.width / captureSize.width;
  const scaleY = dimensions.height / captureSize.height;
  // The dot radius/stroke and the halo's max radius are authored at the 1080 px
  // reference short side; scale them by this frame's short side so the composited dot
  // and its pulse read at the same proportion as the live DOM marker across
  // resolutions.
  const dotScale = watermarkScale(dimensions.width, dimensions.height);
  const dotRadius = VIDEO_FOCUS_MARKER_RADIUS_PX * dotScale;
  const dotStrokeWidth = VIDEO_FOCUS_MARKER_STROKE_WIDTH * dotScale;
  const haloMaxRadius = VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX * dotScale;
  // The activity glyph, loaded and tinted ONCE at the dot's on-frame size (the watermark
  // precedent: load once, blit per frame), then drawn centered on the dot each frame.
  // Null when no activity was threaded, so the dot stays a plain disc.
  const focusGlyphSize = Math.max(1, Math.round(dotRadius * 2 * VIDEO_FOCUS_MARKER_GLYPH_RATIO));
  const focusGlyph = focusGlyphUrl
    ? await loadFocusGlyphCanvas(focusGlyphUrl, focusGlyphSize)
    : null;
  // The halo phase advances by one frame's wall-clock share of the pulse period each
  // frame. Deriving the per-frame step from the index and the fps (rather than a wall
  // clock) keeps the pulse deterministic: re-encoding the same plan at the same fps
  // reproduces every halo frame exactly. With no fps stated the halo holds still, at
  // phase 0.
  const frameMs = fps === undefined ? 0 : MILLISECONDS_PER_SECOND / fps;

  return {
    canvas,
    paintFrame: (pixels: Uint8Array, marker: MarkerPixel | null, index: number): void => {
      frameImage.data.set(pixels);
      blitContext.putImageData(frameImage, 0, 0);
      context.drawImage(blit, 0, 0, dimensions.width, dimensions.height);

      // Draw the moving dot on top of the map, before the overlay and watermark so
      // the corner brand mark stays uppermost. The halo goes UNDER the dot so the dot
      // never washes out, and both match the live DOM marker, so the preview and the
      // recording read identically.
      if (marker) {
        const x = marker.x * scaleX;
        const y = marker.y * scaleY;

        // The halo pulse: a frame-index-deterministic phase 0..1 over the period
        // grows the ring from the dot's radius out to the halo's max radius while its
        // alpha fades to zero. The same index always yields the same radius and alpha,
        // so the recorded pulse is reproducible.
        const phase =
          ((index * frameMs) % VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS) /
          VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS;
        const haloRadius = dotRadius + (haloMaxRadius - dotRadius) * phase;
        const haloAlpha = VIDEO_FOCUS_MARKER_HALO_OPACITY * (1 - phase);
        context.save();
        context.globalAlpha = haloAlpha;
        context.beginPath();
        context.arc(x, y, haloRadius, 0, Math.PI * 2);
        context.fillStyle = VIDEO_FOCUS_MARKER_FILL;
        context.fill();
        context.restore();

        context.beginPath();
        context.arc(x, y, dotRadius, 0, Math.PI * 2);
        context.fillStyle = VIDEO_FOCUS_MARKER_FILL;
        context.fill();
        context.lineWidth = dotStrokeWidth;
        context.strokeStyle = VIDEO_FOCUS_MARKER_STROKE;
        context.stroke();

        // Stamp the activity glyph centered on the dot, over the disc and ring so it reads
        // on the white fill: the composited twin of the live DOM marker's masked glyph.
        // Skipped when no glyph loaded, leaving the plain disc.
        if (focusGlyph) {
          context.drawImage(focusGlyph, x - focusGlyph.width / 2, y - focusGlyph.height / 2);
        }
      }

      // Draw the live profile overlay for this frame after the dot, before the
      // watermark, so it sits over the map but under the corner brand mark. A frame
      // whose index has no matching sample (a length mismatch between samples and
      // poses) is skipped rather than throwing, so the run survives a short curve.
      if (profile && profileRenderer && profileCurve) {
        const sample = profile.samples[index];
        if (sample) {
          profileRenderer(context, sample, profileCurve, dimensions, profile.format);
        }
      }

      compositeWatermark(context, watermarkCanvas, dimensions.width, dimensions.height);
    },
  };
};

/**
 * settleDelay waits `ms` before resolving, or resolves at once if `signal` is
 * already aborted or aborts during the wait: the brief extra pause the recorder
 * takes before recapturing a black frame, so a near-complete tile fetch has time
 * to land. It never rejects (an abort is a clean early resolve); the caller checks
 * the signal between captures. A non-positive `ms` resolves on the next microtask.
 */
const settleDelay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (signal.aborted || ms <= 0) {
      resolve();

      return;
    }

    const onAbort = () => {
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

/**
 * captureSettledFrame waits for the frame to render, reads the back buffer into
 * `pixels`, and, when the read comes back all-black (tiles for this viewport had
 * not finished painting), re-settles and recaptures up to BLACK_FRAME_MAX_RETRIES
 * before giving up on the frame. Each retry pauses BLACK_FRAME_EXTRA_SETTLE_MS to
 * let a near-complete tile fetch land, re-waits for the frame, and re-reads. It
 * returns whether the final capture is still black, so the caller can hard-bail on
 * an all-black FIRST frame (the preserveDrawingBuffer failure mode) yet encode a
 * residual non-first black frame anyway rather than aborting a long export. It
 * bails early on an aborted signal, returning the last read's blackness; the
 * caller re-checks the signal itself.
 */
const captureSettledFrame = async (
  map: RecordingMap,
  capture: FrameCapture,
  pixels: Uint8Array,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<boolean> => {
  await map.waitForFrame(signal);
  capture.capture(pixels, width, height);

  let isBlack = isBufferAllBlack(pixels);
  // Each pass after the first is a retry: re-settle so late tiles can arrive, wait
  // for the next frame, and recapture. Stop as soon as a read is non-black or the
  // run aborts; a frame that stays black through every retry returns true.
  for (let retry = 0; isBlack && retry < BLACK_FRAME_MAX_RETRIES && !signal.aborted; retry += 1) {
    await settleDelay(BLACK_FRAME_EXTRA_SETTLE_MS, signal);
    await map.waitForFrame(signal);
    capture.capture(pixels, width, height);
    isBlack = isBufferAllBlack(pixels);
  }

  return isBlack;
};

/**
 * recordPoses runs the frozen-clock frame loop that turns a resolved pose array
 * into an encoded video. It asserts the map preserves its drawing buffer and that
 * its canvas clears the minimum dimension, builds the composite surface and sizes
 * the capture buffer once, freezes the renderer clock, and then for each pose:
 * advances the virtual clock, jumps the camera, projects that frame's route marker
 * to its capture pixel, waits for the render, captures the back buffer, composites
 * it (plus the moving dot, the live profile overlay when configured, and the
 * watermark) onto the output frame, and encodes that frame. It checks `signal`
 * between frames: an abort stops the loop, cancels the encoder, restores the
 * clock, and resolves to a cancelled result.
 * Each frame's read is re-settled and recaptured up to BLACK_FRAME_MAX_RETRIES
 * when it comes back all-black (tiles still in flight for that viewport); an
 * all-black FIRST frame after the retries is the preserveDrawingBuffer failure
 * mode, so it bails with an unavailable result rather than emitting a black video,
 * while a residual non-first black frame is encoded anyway rather than aborting a
 * long export. Progress walks preparing → recording → encoding. The encoder, frame
 * capture, and composite surface are injected through `seams` so the orchestration
 * is unit-testable; the clock, once frozen, is restored on every exit.
 *
 * A run that cannot start resolves `{ blob: null, cancelled: true, reason: "unavailable" }`:
 * no pose to capture, a map that does not preserve its drawing buffer, a canvas under
 * MIN_CANVAS_DIMENSION, no 2D context to composite in, or that black first frame. A
 * cancel resolves the same members with no `reason`.
 *
 * It never rejects. A failure anywhere, whether building the surface, the frame
 * capture or the encoder (a missing `mediabunny` included) or capturing and
 * encoding a frame, discards the partial output and resolves
 * `{ blob: null, cancelled: false, error }`. A caller holding a "recording" state
 * therefore always has an outcome to settle it on.
 *
 * It is one function on purpose. The encoder and the frozen clock are held across the whole
 * run, so one `catch` discards what the encoder wrote and one `finally` gives the clock back,
 * whichever step a run leaves by.
 */
export const recordPoses = async (args: RecordPosesArgs): Promise<VideoRecordingResult> => {
  const { map, markers, onProgress, output, poses, profile, seams, signal } = args;

  const extension = containerExtension(output.format);

  // Held outside the guarded block so the catch can discard what the encoder wrote, and so
  // the finally restores only a clock this run froze.
  let encoder: VideoEncoderHandle | null = null;
  let clockFrozen = false;

  // Setup sits inside the guarded block with the loop. Building the surface, the capture or
  // the encoder throws on a canvas with no context or a missing optional peer, and a throw
  // outside it would reject the promise every caller awaits to leave its recording state.
  try {
    const dimensions = resolveDimensions(output);

    // The run was cancelled before it began: resolve a cancelled result without
    // touching the renderer clock. A cancel is read first, so a caller that asked
    // the run to stop hears its own cancel whatever else is missing.
    if (signal.aborted) {
      return cancelledResult(extension);
    }

    // Nothing to capture.
    if (poses.length === 0) {
      return unavailableResult(extension);
    }

    // preserveDrawingBuffer must be on or every readPixels returns a cleared (black)
    // buffer. Assert it up front so the failure is a precise unavailable result, not a
    // silent black video.
    if (!map.isDrawingBufferPreserved()) {
      return unavailableResult(extension);
    }

    const captureSize = map.captureCanvasSize();
    if (captureSize.width < MIN_CANVAS_DIMENSION || captureSize.height < MIN_CANVAS_DIMENSION) {
      return unavailableResult(extension);
    }

    onProgress?.({ fraction: 0, phase: "preparing" });

    // Pass the output fps so the surface can derive the focus halo's pulse phase from
    // the frame index deterministically, keeping a re-encode of the same plan
    // byte-identical.
    // The mark is the organization's to answer, read once before the surface is built: white
    // label takes it off, and a read that fails leaves it on (`geo.organization.watermark`).
    const watermark = await args.organization().then(
      (organization) => organization.white_label !== true,
      () => true,
    );
    const createSurface = seams.createSurface ?? createCanvasSurface;
    const surface = await createSurface({
      captureSize,
      dimensions,
      focusGlyphUrl: args.focusGlyphUrl,
      fps: output.fps,
      profile,
      watermark,
    });
    if (!surface) {
      return unavailableResult(extension);
    }

    const capture = seams.createCapture();
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);

    const encoderFactory = seams.encoderFactory ?? createVideoEncoder;
    encoder = await encoderFactory(surface.canvas, dimensions, output);

    // Freeze the renderer clock for the whole loop so per-frame animations resolve
    // deterministically; restoreClock in the finally undoes it on every exit path.
    map.freezeClock(0);
    clockFrozen = true;

    const frameDurationSeconds = 1 / output.fps;
    const frameDurationMs = MILLISECONDS_PER_SECOND / output.fps;

    for (let index = 0; index < poses.length; index += 1) {
      // Bail before any work on this frame when the caller aborted, so a cancel
      // after frame k captures and encodes no further frames.
      if (signal.aborted) {
        await discardPartial(encoder);

        return cancelledResult(extension);
      }

      const pose = poses[index];
      if (!pose) {
        continue;
      }

      // Advance the virtual clock one frame's worth of wall-clock time, then jump
      // the camera to this frame's pose. The clock drives animations; the pose
      // drives the camera, so the two never fight.
      map.freezeClock(index * frameDurationMs);
      map.jumpTo(pose);

      // Project this frame's route marker to its capture-buffer pixel AFTER the jump,
      // so the projection reflects this frame's camera. It is composited onto the
      // frame below rather than placed as a map marker, because a DOM marker is outside
      // gl.readPixels. markers align to the poses by index; no marker for this frame
      // (or no markers at all) draws no dot.
      const markerLngLat = markers?.[index];
      let marker: MarkerPixel | null = null;
      if (markerLngLat) {
        const [x, y] = map.project(markerLngLat);
        marker = { x, y };
      }

      // Wait for the renderer to settle and read the back buffer. A black read
      // means tiles for this frame's viewport had not finished painting; re-settle
      // and recapture up to BLACK_FRAME_MAX_RETRIES so a complete frame is read.
      const isBlack = await captureSettledFrame(
        map,
        capture,
        pixels,
        captureSize.width,
        captureSize.height,
        signal,
      );

      // A fully black FIRST frame after the retries means the back buffer was
      // cleared before the read: the preserveDrawingBuffer failure mode. Bail with
      // an unavailable result rather than encoding a black video. A residual non-first
      // black frame (vanishingly rare once the pre-flight warm pass loaded the
      // flight-zoom tiles) is encoded anyway rather than aborting a long export: a
      // single dark frame mid-flight beats discarding the whole recording.
      if (index === 0 && isBlack) {
        await discardPartial(encoder);

        return unavailableResult(extension);
      }

      surface.paintFrame(pixels, marker, index);

      await encoder.addFrame(index * frameDurationSeconds, frameDurationSeconds);

      onProgress?.({ fraction: (index + 1) / poses.length, phase: "recording" });
    }

    // The frame loop is done; the muxer flush can take a moment on a long or
    // high-bitrate output, so report the encoding phase while it finalizes.
    onProgress?.({ fraction: 1, phase: "encoding" });
    const blob = await encoder.finalize();

    return { blob, cancelled: false, extension: encoder.extension };
  } catch (cause) {
    // A failure resolves to a failed result rather than rejecting: the caller branches on the
    // result, never a thrown error. It is not a cancel, because nobody asked the run to stop.
    // Discard the partial output so no truncated file escapes.
    await discardPartial(encoder);

    return failedResult(encoder?.extension ?? extension, cause);
  } finally {
    if (clockFrozen) {
      map.restoreClock();
    }
  }
};
