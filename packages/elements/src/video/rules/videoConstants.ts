import {
  aspectRatio,
  BITRATE_MBPS_MAX,
  BITRATE_MBPS_MIN,
  bitrateForOutput,
} from "../../camera/rules/presets.js";
import type { RecordOutput } from "../../editor/index.js";
import { convertDataSize } from "../../units/rules/conversions.js";

/**
 * MIN_CANVAS_DIMENSION rejects a map canvas too small to be worth recording: the
 * guard against a collapsed container yielding a single-pixel-tall video.
 * The recorder asserts the source canvas clears this floor before the frame loop.
 */
export const MIN_CANVAS_DIMENSION = 100;

/**
 * BLACK_FRAME_EXTRA_SETTLE_MS is the additional settle delay the recorder waits
 * after a black capture, before re-waiting for the frame and recapturing. A black
 * capture mid-run signals a viewport whose tiles had not finished painting when
 * the read ran; a brief extra pause gives a near-complete tile fetch time to land
 * before the retry, so the recapture reads pixels rather than the same black
 * buffer. Short enough that a residual black frame's retries add only a fraction
 * of a second to the run.
 */
export const BLACK_FRAME_EXTRA_SETTLE_MS = 400;

/**
 * BLACK_FRAME_MAX_RETRIES caps how many times the recorder re-settles and
 * recaptures a single frame that read back all-black before it gives up on that
 * frame. It bounds the worst-case extra time a stubborn frame adds to the run
 * (each retry costs one settle plus one frame wait), so a pathological viewport
 * cannot stall a long export. The first frame still hard-bails after the retries
 * (an all-black first frame is the preserveDrawingBuffer failure mode); a residual
 * non-first black frame is encoded anyway rather than aborting the whole export.
 */
export const BLACK_FRAME_MAX_RETRIES = 2;

/**
 * MAX_TILE_CACHE_SIZE is the tile cache size (in tiles) the recording/preview
 * wizard map is built with, well above MapLibre's small adaptive default. Without
 * it the tiles the pre-flight warm pass loads at the flight zoom get evicted as
 * the camera flies on, so a later frame re-requests a tile that was already warm
 * and captures black while it refetches. A generous resident cache keeps the
 * warmed flight-zoom basemap, itinerary and DEM tiles in memory for the whole
 * flight. The always-on studio map leaves this unset (the adaptive default): only
 * the wizard map, which warms then immediately replays the same viewports, needs
 * the enlarged cache.
 */
export const MAX_TILE_CACHE_SIZE = 2_048;

/**
 * VIDEO_FOCUS_MARKER_RADIUS_PX is the radius of the moving "you are here" dot, at
 * the 1080 px reference short side. Sized to carry the activity glyph legibly on the
 * white disc while staying small enough not to hide the trail under it at flight
 * scale. The live DOM marker sizes its element from it directly; the recorder scales
 * it by the frame's short side (so the composited dot reads the same proportion at
 * every resolution) before drawing.
 */
export const VIDEO_FOCUS_MARKER_RADIUS_PX = 15;

/**
 * VIDEO_FOCUS_MARKER_FILL is the dot's fill color. A white fill with a dark stroke reads
 * against any basemap (snow, forest, rock) at the tilted near-overhead angle the video run's
 * camera films from. The live DOM marker and the recorder's composited dot share it so the
 * preview and the recording match.
 */
export const VIDEO_FOCUS_MARKER_FILL = "#ffffff";

/**
 * VIDEO_FOCUS_MARKER_STROKE is the dot's ring color, the edge that keeps it from melting into
 * a light slope. Shared by the live DOM marker and the recorder's composited dot, as
 * {@link VIDEO_FOCUS_MARKER_FILL} is.
 */
export const VIDEO_FOCUS_MARKER_STROKE = "#1a1a1a";

/**
 * VIDEO_FOCUS_MARKER_STROKE_WIDTH is the dot's ring width in pixels at the 1080 px
 * reference short side: a thin ring, enough to separate the fill from the terrain
 * without bulking the dot up. The recorder scales it by the frame's short side like
 * the radius.
 */
export const VIDEO_FOCUS_MARKER_STROKE_WIDTH = 2;

/**
 * VIDEO_FOCUS_MARKER_GLYPH_COLOR is the tint the activity silhouette is masked in on
 * top of the white disc. A dark slate, of the same slate family as the itinerary
 * activity badge's ACTIVITY_GLYPH_COLOR, darkened for legible contrast against the
 * white fill at flight scale (the badge's lighter slate reads on its own pale chip,
 * not on white). The live DOM marker masks the glyph in it and the recorder tints its
 * loaded copy to the same value, so the preview and the recording match.
 */
export const VIDEO_FOCUS_MARKER_GLYPH_COLOR = "#334155";

/**
 * VIDEO_FOCUS_MARKER_GLYPH_RATIO is the activity glyph's size as a fraction of the
 * dot's diameter, so the silhouette fills the disc without touching the ring. Both
 * twins derive the glyph size from the dot diameter times this ratio, so the preview
 * DOM marker and the recorder's composited glyph stay pixel-proportional.
 */
export const VIDEO_FOCUS_MARKER_GLYPH_RATIO = 0.62;

/**
 * VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX is the radius the pulsing halo behind the
 * focus dot expands to, at the 1080 px reference short side. The halo grows from
 * the dot's own radius out to this value and fades as it expands, so the moving
 * "you are here" position breathes a soft ring that draws the eye without hiding
 * the trail. The live DOM marker animates its halo to this size; the recorder
 * scales it by the frame's short side like the dot's radius, so the pulse reads at
 * the same proportion at every resolution. Scaled up in lockstep with the dot radius
 * so the halo keeps its proportional reach around the larger glyph-bearing dot.
 */
export const VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX = 34;

/**
 * VIDEO_FOCUS_MARKER_HALO_OPACITY is the halo's opacity at the start of a pulse,
 * when it sits tight on the dot. It eases to zero as the ring expands to
 * VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX, so each pulse fades out rather than
 * popping. The live DOM marker and the recorder's composited halo share it so the
 * preview and the recording pulse identically.
 */
export const VIDEO_FOCUS_MARKER_HALO_OPACITY = 0.35;

/**
 * VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS is the wall-clock duration of one halo pulse
 * cycle (expand-and-fade) before it repeats. The live DOM marker loops its
 * animation over this period; the recorder derives a frame-index-deterministic
 * phase from it (`(index * 1000 / fps) % PERIOD / PERIOD`) so re-encoding the same
 * plan yields identical halo frames.
 */
export const VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS = 1_600;

/**
 * WATERMARK_INSET_PX is the margin the watermark sits from the top-left corner,
 * measured at the 1080 px reference short side and scaled per output by
 * watermarkScale.
 */
export const WATERMARK_INSET_PX = 20;

/**
 * WATERMARK_WIDTH_PX is the watermark's display width at the 1080 px reference
 * short side. The SVG reserves horizontal room for its drop shadow, so the
 * visible wordmark fills less than this; the value is tuned so the mark reads as
 * a comfortable brand presence without dominating the frame.
 */
export const WATERMARK_WIDTH_PX = 480;

/**
 * WATERMARK_REFERENCE_SHORT_SIDE anchors the watermark sizing: every output
 * derives its scale from its own short side relative to this 1080 px reference,
 * so the mark renders at a proportional size across resolutions and aspects.
 */
export const WATERMARK_REFERENCE_SHORT_SIDE = 1_080;

/**
 * WATERMARK_MIN_SCALE bounds the watermark scale from below so a small output
 * (a 720p portrait frame) still renders a legible mark rather than shrinking it
 * to a few pixels.
 */
const WATERMARK_MIN_SCALE = 0.5;

/**
 * resolutionShortSidePx maps an output resolution to the pixel length of the
 * frame's SHORT side. The aspect then derives the long side, so a portrait and a
 * landscape "1080p" share the same 1080 px short side (the social-clip
 * convention) rather than the same width. The values are the standard heights a
 * landscape video carries, reused as the short side for every aspect.
 */
const resolutionShortSidePx: Record<RecordOutput["resolution"], number> = {
  "720p": 720,
  "1080p": 1_080,
  "1440p": 1_440,
  "2160p": 2_160,
};

/**
 * VideoDimensions is the pixel size a recording encodes at: an even `width` and
 * `height` (H.264 requires even dimensions, so both are rounded to the nearest
 * even number).
 */
export interface VideoDimensions {
  height: number;
  width: number;
}

/**
 * toEven rounds a pixel length to the nearest even integer, with a floor of 2.
 * H.264 4:2:0 chroma subsampling requires even frame dimensions, so both the
 * width and height the encoder receives pass through it.
 */
const toEven = (value: number): number => {
  const rounded = Math.round(value);

  return Math.max(2, rounded % 2 === 0 ? rounded : rounded + 1);
};

/**
 * resolveDimensions maps an output's resolution and aspect to the even pixel
 * width/height the encoder records at. The resolution sets the short side; the
 * aspect derives the long side (a portrait 9:16 frame is taller than wide, a
 * landscape 16:9 wider than tall, a 1:1 square). Both dimensions are rounded to
 * an even number for the H.264 encoder.
 */
export const resolveDimensions = (output: RecordOutput): VideoDimensions => {
  const shortSide = resolutionShortSidePx[output.resolution];
  // The published ratio, so the recorded frame and the React preview that frames the map
  // for it are sized from one function rather than from two tables that agree.
  const ratio = aspectRatio(output.aspect);
  // ratio >= 1 (landscape or square): the short side is the height and the width
  // is the longer one. ratio < 1 (portrait): the short side is the width and the
  // height is the longer one.
  if (ratio >= 1) {
    return { height: toEven(shortSide), width: toEven(shortSide * ratio) };
  }

  return { height: toEven(shortSide / ratio), width: toEven(shortSide) };
};

/**
 * resolveBitrateBps returns the encoder bitrate in BITS per second for an output:
 * the explicit `bitrateMbps` when present, otherwise the published recommendation for
 * this resolution and frame rate, clamped into the
 * [{@link BITRATE_MBPS_MIN}, {@link BITRATE_MBPS_MAX}] window `@mountaya/elements/camera`
 * publishes and stated in whole bits through {@link convertDataSize}: a megabit per second
 * is a million bits per second, the second being the same on both sides. The codec receives
 * a concrete number rather than a subjective quality so the file size is predictable.
 *
 * Every value here is the published one. Bounds kept as a second pair of numbers would let a
 * bitrate the wizard's quality matrix offers be clamped below what the review step already
 * quoted, with neither side failing; a fallback table indexed on resolution alone would give a
 * 60 fps recording the 30 fps figure (twice the frames on the same budget), which reads as a
 * soft encode rather than as a misconfiguration. The tier is `high` because this is the
 * absent-override path: the wizard writes the tier the reader chose, so arriving here means
 * nobody chose one.
 */
export const resolveBitrateBps = (output: RecordOutput): number => {
  const requested = output.bitrateMbps ?? bitrateForOutput(output.resolution, output.fps, "high");
  const clamped = Math.min(BITRATE_MBPS_MAX, Math.max(BITRATE_MBPS_MIN, requested));

  return Math.round(convertDataSize(clamped, "megabit", "bit"));
};

/**
 * watermarkScale derives the watermark's render scale from an output frame's
 * short side relative to the 1080 px reference, floored at WATERMARK_MIN_SCALE so
 * a small frame keeps a legible mark. The single source of truth for the
 * watermark sizing so the inset and width scale together.
 */
export const watermarkScale = (width: number, height: number): number =>
  Math.max(WATERMARK_MIN_SCALE, Math.min(width, height) / WATERMARK_REFERENCE_SHORT_SIDE);
