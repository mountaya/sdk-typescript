import { METERS_PER_KILOMETER } from "../../../units/rules/conversions.js";
import { axisDistanceTicks, formatAxisDistance, type UnitFormatOptions } from "./contract.js";
import {
  CURVE_AHEAD_FILL_ALPHA,
  CURVE_COVERED_FILL_ALPHA,
  type OverlayPalette,
  overlayFont,
  slopeBandColor,
} from "./draw.js";
import type { NormalizedPoint, ProfileCurve } from "./types.js";

/**
 * The elevation curve is static across a whole record run (built once from the
 * per-frame samples, which is the invariant the renderers rely on), yet its
 * slope-banded area fill and ridge stroke are the most
 * expensive draw in the per-frame composite: hundreds of tinted columns clipped to a
 * few hundred line segments. This module bakes those layers onto offscreen canvases
 * once (along with the equally-static km axis strip and summit marker on the dim
 * layer), so the per-frame graph renderer blits them (a `drawImage`) instead of
 * re-tracing everything each frame, and reveals the "covered" layer by clipping the
 * blit to the progress width. The bake is an idempotent draw-acceleration memo: the
 * pixels it produces match drawing the layers vectorially, so the renderer's
 * observable output is identical whether it blits the cache or (when no document/2D
 * context is available, as in a node test) draws the same geometry through the
 * shared painters. The ProfileRenderer contract stays pure. The strip
 * design's slope-banded progress bar gets the same treatment through acquireBandBar.
 */

/**
 * CurveRect is the curve's drawing rectangle within the graph panel, in frame pixels:
 * its top-left (`x`, `y`) and its `w`idth and `h`eight. The baked layers are sized to
 * it (plus a stroke bleed above and the axis strip below) and the graph renderer
 * blits them at this origin, so the cache key folds these four numbers: a resolution
 * or aspect change moves/resizes the rect and rebakes.
 */
export interface CurveRect {
  h: number;
  w: number;
  x: number;
  y: number;
}

/**
 * CurveLayers is the pair of baked curve canvases: `dim` is the "ahead" (not yet
 * covered) layer (the faint slope-banded area fill under a dim accent ridge, PLUS
 * the static km axis strip and the summit marker, which never vary with progress and
 * so ride the layer blitted un-clipped), and `bright` is the "covered" layer (the
 * near-solid slope-banded fill under a bright accent ridge, curve only, so the
 * progress clip reveals exactly the ridden part). The graph renderer draws `dim`
 * across the whole curve, then clips to the covered width and draws `bright`.
 * `bleed` is the pixels reserved above the curve top for the ridge stroke's
 * half-width; `axisStrip` the pixels reserved below the curve bottom for the axis:
 * the layers are blitted at `(rect.x, rect.y - bleed)` and simply extend lower.
 */
interface CurveLayers {
  axisStrip: number;
  bleed: number;
  bright: HTMLCanvasElement;
  dim: HTMLCanvasElement;
}

/** CanvasFactory builds a blank canvas; injected so a test can bake against a fake. */
export type CanvasFactory = () => HTMLCanvasElement;

/**
 * CURVE_STROKE_BLEED_PX is the vertical padding reserved above the curve top (at the
 * 1080 reference) so the ridge stroke's half-width is not clipped at the canvas edge
 * where the curve touches its maximum. The layers are sized taller by this amount and
 * blitted shifted up by it, so a peak that reaches the rect top keeps its full stroke.
 */
const CURVE_STROKE_BLEED_PX = 6;

/**
 * AXIS_STRIP_PX is the height (at the 1080 reference) of the km-axis strip baked
 * under the curve on the dim layer: the tick marks off the baseline plus the
 * centered tick labels.
 */
const AXIS_STRIP_PX = 24;

/**
 * REFERENCE_CURVE_HEIGHT is the curve rect height at the 1080 reference the bake
 * derives its stroke scale from, so the baked ridge width and bleed track the panel's
 * scale the same way the graph renderer's authored widths do.
 */
const REFERENCE_CURVE_HEIGHT = 108;

/**
 * BAND_BAR_DIM_ALPHA is the "ahead" opacity of the strip design's slope-banded
 * progress bar; the covered part paints the same colors at full opacity through the
 * clip reveal. Exported so the strip's vector fallback paints the identical bar.
 */
export const BAND_BAR_DIM_ALPHA = 0.35;

/** defaultCanvasFactory builds a real document-backed canvas for the production bake. */
const defaultCanvasFactory: CanvasFactory = () => document.createElement("canvas");

/**
 * traceCurvePath traces the closed area path of the elevation curve onto a context:
 * from the first point's x along the curve bottom, up to each ridge vertex, then down
 * to the last point's x and closed along the bottom. `originY` shifts the whole path
 * down (the bake reserves a stroke bleed above the curve), so the same builder serves
 * both the offscreen bake (originY = bleed) and the in-frame vector fallback
 * (originY = rect.y). Shared by the fill and the stroke so they trace the identical
 * geometry. The points are normalized to the unit square; x maps across the width and
 * y is inverted (a high elevation sits near the top).
 */
export const traceCurvePath = (
  ctx: CanvasRenderingContext2D,
  points: NormalizedPoint[],
  rect: CurveRect,
  originX = 0,
  originY = 0,
): void => {
  const toX = (fraction: number): number => originX + fraction * rect.w;
  const toY = (normalized: number): number => originY + rect.h - normalized * rect.h;

  ctx.beginPath();
  ctx.moveTo(toX(points[0]?.x ?? 0), originY + rect.h);
  for (const point of points) {
    ctx.lineTo(toX(point.x), toY(point.y));
  }

  ctx.lineTo(toX(points[points.length - 1]?.x ?? 1), originY + rect.h);
  ctx.closePath();
};

/**
 * traceRidgePath traces only the open ridge line of the curve (no bottom edge), so a
 * stroke follows the silhouette without a baseline segment. Same mapping as
 * traceCurvePath; used for the accent ridge over the area fill.
 */
const traceRidgePath = (
  ctx: CanvasRenderingContext2D,
  points: NormalizedPoint[],
  rect: CurveRect,
  originX: number,
  originY: number,
): void => {
  const toX = (fraction: number): number => originX + fraction * rect.w;
  const toY = (normalized: number): number => originY + rect.h - normalized * rect.h;

  ctx.beginPath();
  ctx.moveTo(toX(points[0]?.x ?? 0), toY(points[0]?.y ?? 0));
  for (const point of points) {
    ctx.lineTo(toX(point.x), toY(point.y));
  }
};

/**
 * paintCurveLayer paints one curve layer (the slope-banded area fill at
 * `fillAlpha`, then the ridge stroke) onto a context at the given origin. The fill
 * clips to the curve's closed area path and tints the column between each adjacent
 * vertex pair by the leading vertex's grade through slopeBandColor, so the profile
 * reads like a roadbook: green flats, amber grades, the warning ramp on the steeps.
 * Columns overlap by half a pixel so no hairline seams show between them. Shared by
 * the offscreen bake and the in-frame vector fallback so both produce the same
 * pixels.
 */
export const paintCurveLayer = (
  ctx: CanvasRenderingContext2D,
  points: NormalizedPoint[],
  rect: CurveRect,
  originX: number,
  originY: number,
  fillAlpha: number,
  ridgeColor: string,
  ridgeWidth: number,
): void => {
  ctx.save();
  traceCurvePath(ctx, points, rect, originX, originY);
  ctx.clip();
  ctx.globalAlpha = fillAlpha;
  for (let index = 0; index < points.length - 1; index += 1) {
    const point = points[index];
    const next = points[index + 1];
    if (!point || !next) {
      continue;
    }

    const x0 = originX + point.x * rect.w;
    const x1 = originX + next.x * rect.w;
    if (x1 <= x0) {
      continue;
    }

    ctx.fillStyle = slopeBandColor(point.slopeDeg);
    ctx.fillRect(x0, originY, x1 - x0 + 0.5, rect.h);
  }

  ctx.restore();

  traceRidgePath(ctx, points, rect, originX, originY);
  ctx.lineJoin = "round";
  ctx.lineWidth = ridgeWidth;
  ctx.strokeStyle = ridgeColor;
  ctx.stroke();
};

/**
 * paintAxisStrip paints the static km axis under the curve: a short tick off the
 * curve baseline at each nice distance step (chosen in the display unit, so an
 * imperial export ticks whole miles) and its centered label, the unit suffix only
 * on the last tick. Each vertex sits at its distance over the flight's extent (the
 * curve's `totalKm`), so a tick at m meters sits at `m / total` of the width, under
 * the vertex it labels.
 * Painted into the DIM layer only: the axis never varies with progress, and the
 * bright layer must stay curve-only so the progress clip reveals nothing but ridden
 * curve.
 */
export const paintAxisStrip = (
  ctx: CanvasRenderingContext2D,
  curve: ProfileCurve,
  rect: CurveRect,
  originX: number,
  baselineY: number,
  format: UnitFormatOptions,
  palette: OverlayPalette,
  scale: number,
): void => {
  if (curve.totalKm === null || curve.totalKm <= 0) {
    return;
  }

  const totalMeters = curve.totalKm * METERS_PER_KILOMETER;
  const ticks = axisDistanceTicks(totalMeters, format.length);
  const labelFont = overlayFont(400, 11, scale);
  for (let index = 0; index < ticks.length; index += 1) {
    const meters = ticks[index] ?? 0;
    const x = originX + (meters / totalMeters) * rect.w;

    ctx.fillStyle = palette.hairline;
    ctx.fillRect(x - Math.max(0.5, 0.5 * scale), baselineY, Math.max(1, 1 * scale), 6 * scale);

    ctx.font = labelFont;
    ctx.fillStyle = palette.axisText;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(
      formatAxisDistance(meters, format, index === ticks.length - 1),
      x,
      baselineY + 18 * scale,
    );
  }
};

/**
 * paintSummitMarker paints the static summit mark at the curve's high point: a
 * short tick dropping from the ridge and the summit elevation beside it, flipped to
 * the left of the tick when the summit sits near the right edge so the label stays
 * inside the curve. Painted into the DIM layer only (it never varies with
 * progress); the bright reveal passes over it, which reads as the badge lighting up
 * once ridden past.
 *
 * The tick hangs from the ridge and not from the rectangle's top. The curve is drawn
 * inside a padded elevation domain, so its highest vertex sits below the top by that
 * padding, by half the rectangle on a route with a narrow elevation band.
 */
export const paintSummitMarker = (
  ctx: CanvasRenderingContext2D,
  curve: ProfileCurve,
  rect: CurveRect,
  originX: number,
  originY: number,
  palette: OverlayPalette,
  scale: number,
  summitLabel: string,
): void => {
  if (curve.highPointX === null || summitLabel.length === 0) {
    return;
  }

  const x = originX + curve.highPointX * rect.w;
  // The summit is the curve's highest vertex: the tick drops from the ridge there into
  // the fill, and the label hangs just under it. A curve with no vertex has no ridge to
  // read, and its mark hangs from the rectangle's top.
  let summitY = curve.points.length === 0 ? 1 : 0;
  for (const point of curve.points) {
    summitY = Math.max(summitY, point.y);
  }

  const ridgeY = originY + rect.h - summitY * rect.h;
  ctx.fillStyle = palette.primaryText;
  ctx.fillRect(x - Math.max(0.5, 1 * scale), ridgeY, Math.max(1, 2 * scale), 10 * scale);

  const flip = curve.highPointX > 0.82;
  ctx.font = overlayFont(700, 13, scale);
  ctx.fillStyle = palette.primaryText;
  ctx.textAlign = flip ? "right" : "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(summitLabel, x + (flip ? -8 : 8) * scale, ridgeY + 16 * scale);
};

/**
 * bakeCurveLayers renders the two curve layers (the dim "ahead" layer, with the
 * static axis strip and summit marker, and the bright "covered" layer) onto a pair
 * of offscreen canvases sized to the curve rect plus the stroke bleed above and the
 * axis strip below. It resolves null when no document is available (a node test,
 * where the renderer falls back to the vector painters) or a 2D context cannot be
 * obtained, so the caller can branch to the fallback. `createCanvas` builds the
 * offscreen canvases, defaulting to the document factory; a test injects a fake.
 * The ridge widths mirror the graph renderer's authored widths so the baked stroke
 * matches what the vector path would draw.
 */
export const bakeCurveLayers = (
  curve: ProfileCurve,
  rect: CurveRect,
  palette: OverlayPalette,
  format: UnitFormatOptions,
  scale: number,
  summitLabel: string,
  createCanvas: CanvasFactory = defaultCanvasFactory,
): CurveLayers | null => {
  if (typeof document === "undefined") {
    return null;
  }

  const strokeScale = rect.h > 0 ? rect.h / REFERENCE_CURVE_HEIGHT : 1;
  const bleed = Math.ceil(CURVE_STROKE_BLEED_PX * strokeScale);
  const axisStrip = Math.ceil(AXIS_STRIP_PX * scale);
  const layerHeight = Math.max(1, Math.ceil(rect.h + bleed + axisStrip));
  const layerWidth = Math.max(1, Math.ceil(rect.w));

  const dim = createCanvas();
  dim.width = layerWidth;
  dim.height = layerHeight;
  const dimContext = dim.getContext("2d");

  const bright = createCanvas();
  bright.width = layerWidth;
  bright.height = layerHeight;
  const brightContext = bright.getContext("2d");

  if (!dimContext || !brightContext) {
    return null;
  }

  const ridgeWidth = Math.max(1, 3 * strokeScale);
  const brightRidgeWidth = Math.max(1, 3.5 * strokeScale);

  paintCurveLayer(
    dimContext,
    curve.points,
    rect,
    0,
    bleed,
    CURVE_AHEAD_FILL_ALPHA,
    palette.accentDim,
    ridgeWidth,
  );
  // The axis and the summit mark are static, so they ride the un-clipped dim layer;
  // the bright layer stays curve-only for the progress reveal.
  paintAxisStrip(dimContext, curve, rect, 0, bleed + rect.h, format, palette, scale);
  paintSummitMarker(dimContext, curve, rect, 0, bleed, palette, scale, summitLabel);

  paintCurveLayer(
    brightContext,
    curve.points,
    rect,
    0,
    bleed,
    CURVE_COVERED_FILL_ALPHA,
    palette.accent,
    brightRidgeWidth,
  );

  return { axisStrip, bleed, bright, dim };
};

/**
 * BakedPalette is the palette a bake was painted with, by reference and by its colours.
 * A host that hands the same palette object each frame is answered on the reference, and
 * one that rebuilds an equal palette each frame is answered on the colours, so neither
 * rebakes per frame. A palette with another colour rebakes.
 */
interface BakedPalette {
  colours: string;
  palette: OverlayPalette;
}

/** coloursOf folds a palette's members into one string, whatever order they were written in. */
const coloursOf = (palette: OverlayPalette): string =>
  Object.entries(palette)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .join("|");

/** Whether a bake was painted with this palette, or with one of the same colours. */
const paintedWith = (baked: BakedPalette, palette: OverlayPalette): boolean =>
  baked.palette === palette || baked.colours === coloursOf(palette);

/**
 * CachedLayers pairs the baked layers with the key and the palette they were baked for,
 * so the memo can detect a rect / format change (a resolution or aspect switch resizes
 * the curve; a unit or language switch relabels the axis) or another palette, and
 * rebake rather than blitting stale layers.
 */
interface CachedLayers extends BakedPalette {
  key: string;
  layers: CurveLayers | null;
}

/**
 * layerCache memoizes the baked curve layers per ProfileCurve. Keyed by the curve
 * object identity (a WeakMap, so a curve that falls out of scope releases its
 * canvases), with the rect and format key and the palette stored alongside so a
 * dims/unit change or another palette for the same curve triggers a rebake. The curve
 * is built once per record run, so in steady state every frame after the first reads
 * the cached layers and blits them.
 */
const layerCache = new WeakMap<ProfileCurve, CachedLayers>();

/**
 * layersKey folds the curve rect's four numbers and the format axes that change
 * the baked pixels (units relabel the axis, the locale reformats its numbers) into
 * the cache key. An identical key reuses the layers; any change rebakes.
 */
const layersKey = (rect: CurveRect, format: UnitFormatOptions): string =>
  `${rect.x}x${rect.y}x${rect.w}x${rect.h}|${format.length}|${format.slope}|${format.language}`;

/**
 * acquireCurveLayers returns the baked curve layers for a curve, its rectangle, a
 * palette and a format, baking them on the first call (or after the rectangle, the
 * format or the palette's colours change) and returning the cached pair thereafter. It
 * resolves null when the bake cannot run (no document or 2D context), which the graph
 * renderer reads as "draw the layers vectorially", the same pixels via the shared
 * painters. The rectangle is the whole of the frame box the bake reads: a resolution or
 * an aspect that changes moves or resizes it.
 */
export const acquireCurveLayers = (
  curve: ProfileCurve,
  rect: CurveRect,
  palette: OverlayPalette,
  format: UnitFormatOptions,
  scale: number,
  summitLabel: string,
): CurveLayers | null => {
  const key = layersKey(rect, format);
  const cached = layerCache.get(curve);
  if (cached && cached.key === key && paintedWith(cached, palette)) {
    return cached.layers;
  }

  const layers = bakeCurveLayers(curve, rect, palette, format, scale, summitLabel);
  layerCache.set(curve, { colours: coloursOf(palette), key, layers, palette });

  return layers;
};

/**
 * BandBarLayers is the strip design's baked slope-banded progress bar: `dim` is the
 * faint "ahead" bar (with the summit tick), `bright` the full-opacity covered bar
 * the renderer clip-reveals to the progress width. Both are exactly the bar's pixel
 * size.
 */
interface BandBarLayers {
  bright: HTMLCanvasElement;
  dim: HTMLCanvasElement;
}

/**
 * paintBandBar paints the slope-banded progress bar geometry at the given alpha:
 * a rounded-pill clip over per-column grade tints (the same slopeBandColor bands the
 * graph's curve fill uses), plus a short summit tick at the curve's high point.
 * Shared by the offscreen bake and the strip's vector fallback so both produce the
 * same pixels.
 */
export const paintBandBar = (
  ctx: CanvasRenderingContext2D,
  curve: ProfileCurve,
  x: number,
  y: number,
  width: number,
  height: number,
  alpha: number,
  palette: OverlayPalette,
): void => {
  ctx.save();
  // Rounded-pill clip so the banded columns keep the bar's capsule silhouette.
  const r = height / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
  ctx.clip();

  ctx.globalAlpha = alpha;
  const points = curve.points;
  if (points.length >= 2) {
    for (let index = 0; index < points.length - 1; index += 1) {
      const point = points[index];
      const next = points[index + 1];
      if (!point || !next) {
        continue;
      }

      const x0 = x + point.x * width;
      const x1 = x + next.x * width;
      if (x1 <= x0) {
        continue;
      }

      ctx.fillStyle = slopeBandColor(point.slopeDeg);
      ctx.fillRect(x0, y, x1 - x0 + 0.5, height);
    }
  } else {
    // No curve (a 2D route): a neutral hairline bar so the progress still reads.
    ctx.fillStyle = palette.hairline;
    ctx.fillRect(x, y, width, height);
  }

  ctx.globalAlpha = 1;
  if (curve.highPointX !== null) {
    ctx.fillStyle = palette.primaryText;
    ctx.fillRect(x + curve.highPointX * width - 1, y, 2, height);
  }

  ctx.restore();
};

/** CachedBandBar pairs the baked bar with the size and the palette it was baked for. */
interface CachedBandBar extends BakedPalette {
  key: string;
  layers: BandBarLayers | null;
}

/**
 * bandBarCache memoizes the strip's baked bar canvases per ProfileCurve, keyed
 * alongside by the bar's pixel size and its palette so a resolution/aspect change
 * or another palette rebakes. Same WeakMap lifetime pattern as the curve layers.
 */
const bandBarCache = new WeakMap<ProfileCurve, CachedBandBar>();

/**
 * acquireBandBar returns the strip design's baked slope-banded progress bar for a
 * curve, a bar size and a palette, baking the dim ("ahead", BAND_BAR_DIM_ALPHA) and
 * bright (covered, full opacity) canvases on the first call (or after the size or the
 * palette's colours change) and the cached pair thereafter. Resolves null when the
 * bake cannot run, which the strip reads as "paint the bar vectorially" through the
 * same paintBandBar.
 */
export const acquireBandBar = (
  curve: ProfileCurve,
  widthPx: number,
  heightPx: number,
  palette: OverlayPalette,
  createCanvas: CanvasFactory = defaultCanvasFactory,
): BandBarLayers | null => {
  if (typeof document === "undefined") {
    return null;
  }

  const key = `${Math.ceil(widthPx)}x${Math.ceil(heightPx)}`;
  const cached = bandBarCache.get(curve);
  if (cached && cached.key === key && paintedWith(cached, palette)) {
    return cached.layers;
  }

  const width = Math.max(1, Math.ceil(widthPx));
  const height = Math.max(1, Math.ceil(heightPx));
  const build = (alpha: number): HTMLCanvasElement | null => {
    const canvas = createCanvas();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return null;
    }

    paintBandBar(ctx, curve, 0, 0, width, height, alpha, palette);

    return canvas;
  };

  const dim = build(BAND_BAR_DIM_ALPHA);
  const bright = build(1);
  const layers = dim && bright ? { bright, dim } : null;
  bandBarCache.set(curve, { colours: coloursOf(palette), key, layers, palette });

  return layers;
};
