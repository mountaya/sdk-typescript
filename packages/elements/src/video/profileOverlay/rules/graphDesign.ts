import type { ProfileSample } from "../../../camera/rules/profileSamples.js";
import type { VideoOverlayStrings } from "../../../i18n/rules/videoOverlay.js";
import { formatProportion } from "../../../profile/rules/units.js";
import { METERS_PER_KILOMETER } from "../../../units/rules/conversions.js";
import {
  formatClimbBadge,
  formatDistance,
  formatElevation,
  formatSlope,
  formatSpeed,
  joinCategories,
  speedKilometersPerHour,
  type UnitFormatOptions,
  videoOverlayStringsFor,
} from "./contract.js";
import { alongFlight } from "./curve.js";
import {
  type ChipSpec,
  CURVE_AHEAD_FILL_ALPHA,
  CURVE_COVERED_FILL_ALPHA,
  drawChip,
  drawMicroLabel,
  drawText,
  fillRoundedRect,
  measureMicroLabel,
  measureTextWidth,
  overlayFont,
  overlayPalette,
  overlayScale,
  roundedRectPath,
  slopeBandColor,
  slopeBandTextColor,
} from "./draw.js";
import {
  acquireCurveLayers,
  type CurveRect,
  paintAxisStrip,
  paintCurveLayer,
  paintSummitMarker,
} from "./staticLayer.js";
import { clamp01, type ProfileCurve, type ProfileRenderer } from "./types.js";

/**
 * ridgeYAt finds the normalized curve height at a progress fraction by binary-search
 * over the points (sorted ascending by x), returning the y of the nearest vertex. The
 * graph reads it for the riding dot's height and for the bright-clip handoff, so the
 * dot sits on the ridge and the covered fill ends where the dot is. O(log N) per frame
 * rather than the full scan a naive dot lookup does.
 */
const ridgeYAt = (points: ProfileCurve["points"], fraction: number): number => {
  if (points.length === 0) {
    return 0;
  }

  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((points[mid]?.x ?? 0) < fraction) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const after = low;
  const before = low > 0 ? low - 1 : 0;
  const afterGap = Math.abs((points[after]?.x ?? 0) - fraction);
  const beforeGap = Math.abs((points[before]?.x ?? 0) - fraction);

  return (beforeGap <= afterGap ? points[before]?.y : points[after]?.y) ?? 0;
};

/**
 * The zero-width joiner (U+200D), which ties the code points of one emoji sequence together.
 * Written as an escape, because the character shows in no editor.
 */
const ZERO_WIDTH_JOINER = "\u200d";

/**
 * ellipsize trims `text` to fit `maxWidth` in `font`, appending an ellipsis when it
 * must cut, so a long segment name or surface caption never overruns its slot. It
 * measures progressively shorter prefixes; an already-fitting string is returned
 * unchanged. Used for the overline segment pill and the surface caption, both of which
 * share a row with a right-anchored field.
 *
 * The cut falls between code points, never inside one: a name is shortened a code point
 * at a time, so an emoji or any other character outside the basic plane leaves whole. A
 * zero-width joiner the cut leaves last ties nothing, and leaves too.
 *
 * A character several code points make is cut between them: a family tied by joiners loses
 * its last member, and a letter loses a combining mark. A selector that follows the last code
 * point kept stays, because it completes that character. Whole clusters are found by
 * `Intl.Segmenter`, and the package builds no segmenter.
 */
const ellipsize = (
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  maxWidth: number,
): string => {
  if (maxWidth <= 0) {
    return "";
  }

  // A name and its slot are the same for every frame of a segment, and a cut measures once per
  // character removed, so each context keeps the answers it found.
  let cuts = ellipsizedCuts.get(ctx);
  if (cuts === undefined) {
    cuts = new Map();
    ellipsizedCuts.set(ctx, cuts);
  }

  const key = `${font}\u0000${maxWidth}\u0000${text}`;
  const known = cuts.get(key);
  if (known !== undefined) {
    return known;
  }

  if (cuts.size >= ELLIPSIZED_CUTS_MAX) {
    cuts.clear();
  }

  const cut = cutToFit(ctx, text, font, maxWidth);
  cuts.set(key, cut);

  return cut;
};

/**
 * ELLIPSIZED_CUTS_MAX bounds the answers one context keeps: a flight names a handful of
 * segments and categories, and a session that draws past the bound starts over.
 */
const ELLIPSIZED_CUTS_MAX = 256;

/** The answers {@link ellipsize} found, per context, so a context let go takes its own along. */
const ellipsizedCuts = new WeakMap<CanvasRenderingContext2D, Map<string, string>>();

/** cutToFit is {@link ellipsize}'s measurement, made once per name, font and slot. */
const cutToFit = (
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  maxWidth: number,
): string => {
  if (measureTextWidth(ctx, text, font) <= maxWidth) {
    return text;
  }

  const ellipsis = "…";
  const characters = Array.from(text);
  let trimmed = text;
  while (characters.length > 1 && measureTextWidth(ctx, `${trimmed}${ellipsis}`, font) > maxWidth) {
    characters.pop();
    while (characters.length > 1 && characters.at(-1) === ZERO_WIDTH_JOINER) {
      characters.pop();
    }
    trimmed = characters.join("");
  }

  return `${trimmed}${ellipsis}`;
};

/**
 * BADGE_CHIP_HEIGHT_PX / GRADIENT_CHIP_HEIGHT_PX size the two chip tiers at the
 * 1080 reference: the compact overline chips (segment pill, climb badge) and the
 * hero gradient chip in the readout row, the TdF piece, tall enough that its
 * slope-banded fill reads from the couch.
 */
const BADGE_CHIP_HEIGHT_PX = 24;
const GRADIENT_CHIP_HEIGHT_PX = 34;

/** climbBadgeSpec styles the overline climb badge: roadbook red for HC and Cat 1, a light chip for Cat 2–4. */
const climbBadgeSpec = (category: ProfileSample["climbCategory"]): ChipSpec => {
  const severe = category === "hc" || category === "1";

  return {
    bg: severe ? overlayPalette.badgeHc : overlayPalette.badgeCat,
    fg: severe ? overlayPalette.primaryText : overlayPalette.badgeDarkText,
    fontPx: 13,
    heightPx: BADGE_CHIP_HEIGHT_PX,
    padPx: 10,
  };
};

/**
 * drawCurve paints the elevation curve's two progress-dimmed layers into the curve
 * rectangle (each a slope-banded area fill under an accent ridge), plus the static
 * km axis under it and the summit marker on it: the dim "ahead" layer across the
 * whole curve, then the bright "covered" layer clipped to the progress width, then
 * the baseline hairline and the riding dot. When the static-layer bake is available
 * (a real document and a 2D context) it blits the two pre-baked canvases, and the
 * per-frame cost is two drawImage calls and a clip; when it is not (a node test, an
 * exotic context) it draws the identical layers through the shared painters, so the
 * observable pixels match either way.
 *
 * `covered` is how far along the flight's extent the frame sits, the axis the vertices
 * are placed on.
 */
const drawCurve = (
  ctx: CanvasRenderingContext2D,
  covered: number,
  curve: ProfileCurve,
  rect: CurveRect,
  format: UnitFormatOptions,
  scale: number,
): void => {
  const points = curve.points;
  const coveredWidth = covered * rect.w;
  const summitLabel = formatElevation(curve.maxElevation, format);
  const layers = acquireCurveLayers(curve, rect, overlayPalette, format, scale, summitLabel);

  if (layers) {
    // Blit the dim layer (curve, axis and summit) across the whole width, then reveal
    // the bright curve up to the covered width via a clip. The layers were baked with
    // a top stroke bleed, so they blit shifted up by it to align with the rect.
    const top = rect.y - layers.bleed;
    ctx.drawImage(layers.dim, rect.x, top);

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y - 6 * scale, coveredWidth, rect.h + 12 * scale);
    ctx.clip();
    ctx.drawImage(layers.bright, rect.x, top);
    ctx.restore();
  } else {
    // No bake available: draw the same geometry through the shared painters. The dim
    // pass adds the axis and summit exactly as the bake would; the bright pass is
    // clipped to the covered width.
    paintCurveLayer(
      ctx,
      points,
      rect,
      rect.x,
      rect.y,
      CURVE_AHEAD_FILL_ALPHA,
      overlayPalette.accentDim,
      Math.max(1, 3 * scale),
    );
    paintAxisStrip(ctx, curve, rect, rect.x, rect.y + rect.h, format, overlayPalette, scale);
    paintSummitMarker(ctx, curve, rect, rect.x, rect.y, overlayPalette, scale, summitLabel);

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y - 6 * scale, coveredWidth, rect.h + 12 * scale);
    ctx.clip();
    paintCurveLayer(
      ctx,
      points,
      rect,
      rect.x,
      rect.y,
      CURVE_COVERED_FILL_ALPHA,
      overlayPalette.accent,
      Math.max(1, 3.5 * scale),
    );
    ctx.restore();
  }

  // Baseline hairline across the curve bottom, lifting the silhouette off the panel.
  ctx.beginPath();
  ctx.moveTo(rect.x, rect.y + rect.h);
  ctx.lineTo(rect.x + rect.w, rect.y + rect.h);
  ctx.lineWidth = Math.max(1, 1 * scale);
  ctx.strokeStyle = overlayPalette.hairlineStrong;
  ctx.stroke();

  // Riding dot at the covered end, sitting on the ridge: a soft halo behind, the accent
  // core, and a light ring so it reads against the curve.
  const dotX = rect.x + covered * rect.w;
  const dotY = rect.y + rect.h - ridgeYAt(points, covered) * rect.h;

  ctx.beginPath();
  ctx.arc(dotX, dotY, Math.max(2, 11 * scale), 0, Math.PI * 2);
  ctx.fillStyle = overlayPalette.accentHalo;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(dotX, dotY, Math.max(1.5, 5.5 * scale), 0, Math.PI * 2);
  ctx.fillStyle = overlayPalette.accent;
  ctx.fill();
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.strokeStyle = overlayPalette.primaryText;
  ctx.stroke();
};

/**
 * GraphReadouts are the texts one frame's readout grid states. A metric the sample does
 * not hold reads as an empty string, and `category` as null, so a layout drops the
 * metric's label with its value.
 */
interface GraphReadouts {
  readonly ascent: string;
  readonly category: string | null;
  readonly distance: string;
  readonly elevation: string;
  readonly remaining: string;
  readonly slope: string;
  readonly speed: string;
  readonly toSummit: string;
  readonly totalAscent: string;
}

/** graphReadouts formats every readout of a frame once, through the video's units and language. */
const graphReadouts = (
  sample: ProfileSample,
  curve: ProfileCurve,
  format: UnitFormatOptions,
): GraphReadouts => ({
  ascent: formatElevation(sample.ascentM, format),
  category: joinCategories(sample.surface, sample.waytype),
  distance: formatDistance(sample.distanceKm * METERS_PER_KILOMETER, format),
  elevation: formatElevation(sample.elevation, format),
  remaining:
    curve.totalKm !== null
      ? formatDistance(
          Math.max(0, curve.totalKm - sample.distanceKm) * METERS_PER_KILOMETER,
          format,
        )
      : "",
  slope: formatSlope(sample.slopeDeg, format),
  speed: formatSpeed(speedKilometersPerHour(sample.speed), format),
  toSummit:
    sample.climbEndKm !== null
      ? formatDistance(
          Math.max(0, sample.climbEndKm - sample.distanceKm) * METERS_PER_KILOMETER,
          format,
        )
      : "",
  totalAscent: formatElevation(curve.totalAscentM, format),
});

/**
 * GraphGrid is what the two grid layouts draw from: the context and the frame's scale,
 * the grid's top, its left and right anchors and the width between them, the frame's
 * readouts, the slope its gradient chip is tinted by, and the labels in the video's
 * language.
 */
interface GraphGrid {
  readonly ctx: CanvasRenderingContext2D;
  readonly gridTop: number;
  readonly innerW: number;
  readonly labels: VideoOverlayStrings;
  readonly left: number;
  readonly rightEdge: number;
  readonly scale: number;
  readonly slopeDeg: number | null;
  readonly texts: GraphReadouts;
}

/** gridLabel draws one micro label of the grid at a left or right anchor. */
const gridLabel = (
  grid: GraphGrid,
  text: string,
  x: number,
  baseline: number,
  align: "left" | "right" = "left",
): void => {
  drawMicroLabel(grid.ctx, text, x, baseline, grid.scale, overlayPalette.labelText, align);
};

/** gridValue draws a readout value at a left or right anchor, the hero ALTITUDE at 30 px. */
const gridValue = (
  grid: GraphGrid,
  text: string,
  x: number,
  baseline: number,
  align: "left" | "right",
  px = 22,
): void => {
  drawText(grid.ctx, text, x, baseline, {
    align,
    color: overlayPalette.primaryText,
    font: overlayFont(700, px, grid.scale),
  });
};

/** gradientChip draws the slope-colored hero chip with its band-aware text color. */
const gradientChip = (grid: GraphGrid, x: number, valueBaseline: number): void => {
  const { ctx, scale, slopeDeg, texts } = grid;

  drawChip(ctx, texts.slope, x, valueBaseline - GRADIENT_CHIP_HEIGHT_PX * 0.7 * scale, scale, {
    bg: slopeBandColor(slopeDeg),
    fg: slopeBandTextColor(slopeDeg),
    fontPx: 20,
    heightPx: GRADIENT_CHIP_HEIGHT_PX,
    padPx: 12,
  });
};

/** dPlusValue draws the running climb plus its dimmer " / total" suffix. */
const dPlusValue = (grid: GraphGrid, x: number, baseline: number): void => {
  const { ctx, scale, texts } = grid;
  const runFont = overlayFont(700, 20, scale);
  const run = `+${texts.ascent}`;

  drawText(ctx, run, x, baseline, {
    align: "left",
    color: overlayPalette.primaryText,
    font: runFont,
  });
  if (texts.totalAscent.length > 0) {
    drawText(ctx, ` / ${texts.totalAscent}`, x + measureTextWidth(ctx, run, runFont), baseline, {
      align: "left",
      color: overlayPalette.secondaryText,
      font: overlayFont(400, 15, scale),
    });
  }
};

/**
 * drawOverline draws the row above the curve: a segment pill on the left (only when the
 * route spans more than one named segment and this frame has a name); on the right,
 * composed right-to-left, the progress percent and, while the frame sits on a categorized
 * climb, the roadbook badge (`HC · 9%`, `CAT 2 · 7.4%`).
 */
const drawOverline = (
  ctx: CanvasRenderingContext2D,
  sample: ProfileSample,
  curve: ProfileCurve,
  format: UnitFormatOptions,
  row: {
    baseline: number;
    covered: number;
    left: number;
    panelW: number;
    rightEdge: number;
    scale: number;
  },
): void => {
  const { baseline, covered, left, panelW, rightEdge, scale } = row;
  const chipTop = baseline - 17 * scale;

  if (curve.hasMultipleSegments && sample.segmentName !== null) {
    const pillFont = overlayFont(700, 13, scale);
    const pillPad = 10 * scale;
    const label = ellipsize(ctx, sample.segmentName, pillFont, panelW / 2 - pillPad * 2);
    drawChip(ctx, label, left, chipTop, scale, {
      bg: overlayPalette.hairline,
      fg: overlayPalette.primaryText,
      fontPx: 13,
      heightPx: BADGE_CHIP_HEIGHT_PX,
      padPx: 10,
    });
  }

  const percentFont = overlayFont(700, 14, scale);
  const percentText = formatProportion(covered, format);
  drawText(ctx, percentText, rightEdge, baseline, {
    align: "right",
    color: overlayPalette.accent,
    font: percentFont,
  });

  if (sample.climbCategory !== null) {
    drawChip(
      ctx,
      formatClimbBadge(sample.climbCategory, sample.climbAvgGradePercent, format),
      rightEdge - measureTextWidth(ctx, percentText, percentFont) - 14 * scale,
      chipTop,
      scale,
      climbBadgeSpec(sample.climbCategory),
      "right",
    );
  }
};

/**
 * drawLandscapeGrid draws the landscape and square readout: two rows of four slots. Row 1
 * holds the ALTITUDE hero, the GRADIENT chip, SPEED and the right-anchored TO GO; row 2 the
 * D+ done and total, the climb's TO SUMMIT (or the surface caption off a climb) and the
 * DISTANCE covered. Each label is drawn with its value or not at all.
 */
const drawLandscapeGrid = (grid: GraphGrid): void => {
  const { ctx, gridTop, innerW, labels, left, rightEdge, scale, texts } = grid;
  const slot2 = left + 0.34 * innerW;
  const slot3 = left + 0.6 * innerW;
  const labelRow1 = gridTop + 12 * scale;
  const valueRow1 = gridTop + 44 * scale;
  const labelRow2 = gridTop + 72 * scale;
  const valueRow2 = gridTop + 98 * scale;

  if (texts.elevation.length > 0) {
    gridLabel(grid, labels.altitude, left, labelRow1);
    gridValue(grid, texts.elevation, left, valueRow1, "left", 30);
  }
  if (texts.slope.length > 0) {
    gridLabel(grid, labels.gradient, slot2, labelRow1);
    gradientChip(grid, slot2, valueRow1);
  }
  if (texts.speed.length > 0) {
    gridLabel(grid, labels.speed, slot3, labelRow1);
    gridValue(grid, texts.speed, slot3, valueRow1, "left");
  }
  if (texts.remaining.length > 0) {
    gridLabel(grid, labels.toGo, rightEdge, labelRow1, "right");
    gridValue(grid, texts.remaining, rightEdge, valueRow1, "right");
  }

  if (texts.ascent.length > 0) {
    gridLabel(grid, labels.dPlus, left, labelRow2);
    dPlusValue(grid, left, valueRow2);
  }
  if (texts.distance.length > 0) {
    gridLabel(grid, labels.distance, rightEdge, labelRow2, "right");
    gridValue(grid, texts.distance, rightEdge, valueRow2, "right", 20);
  }

  // The middle of row 2: TO SUMMIT while climbing, else the surface · way type
  // caption, trimmed against the right-anchored distance.
  if (texts.toSummit.length > 0) {
    gridLabel(grid, labels.toSummit, slot2, labelRow2);
    gridValue(grid, texts.toSummit, slot2, valueRow2, "left", 20);
  } else if (texts.category) {
    const captionFont = overlayFont(400, 15, scale);
    const reserved =
      texts.distance.length > 0
        ? measureTextWidth(ctx, texts.distance, overlayFont(700, 20, scale))
        : 0;
    const captionMax = rightEdge - reserved - 16 * scale - slot2;
    drawText(ctx, ellipsize(ctx, texts.category, captionFont, captionMax), slot2, valueRow2, {
      align: "left",
      color: overlayPalette.secondaryText,
      font: captionFont,
    });
  }
};

/**
 * drawPortraitGrid draws the portrait readout: three slots per row on the narrow frame.
 * Row 1 holds the ALTITUDE hero, the GRADIENT chip and TO GO; row 2 D+, SPEED and DISTANCE;
 * the climb's TO SUMMIT, or the surface caption off a climb, takes a line of its own below.
 * Each label is drawn with its value or not at all.
 */
const drawPortraitGrid = (grid: GraphGrid): void => {
  const { ctx, gridTop, innerW, labels, left, rightEdge, scale, texts } = grid;
  const slot2 = left + 0.42 * innerW;
  const labelRow1 = gridTop + 12 * scale;
  const valueRow1 = gridTop + 44 * scale;
  const labelRow2 = gridTop + 72 * scale;
  const valueRow2 = gridTop + 98 * scale;
  const captionRow = gridTop + 126 * scale;

  if (texts.elevation.length > 0) {
    gridLabel(grid, labels.altitude, left, labelRow1);
    gridValue(grid, texts.elevation, left, valueRow1, "left", 30);
  }
  if (texts.slope.length > 0) {
    gridLabel(grid, labels.gradient, slot2, labelRow1);
    gradientChip(grid, slot2, valueRow1);
  }
  if (texts.remaining.length > 0) {
    gridLabel(grid, labels.toGo, rightEdge, labelRow1, "right");
    gridValue(grid, texts.remaining, rightEdge, valueRow1, "right");
  }

  if (texts.ascent.length > 0) {
    gridLabel(grid, labels.dPlus, left, labelRow2);
    dPlusValue(grid, left, valueRow2);
  }
  if (texts.speed.length > 0) {
    gridLabel(grid, labels.speed, slot2, labelRow2);
    gridValue(grid, texts.speed, slot2, valueRow2, "left", 20);
  }
  if (texts.distance.length > 0) {
    gridLabel(grid, labels.distance, rightEdge, labelRow2, "right");
    gridValue(grid, texts.distance, rightEdge, valueRow2, "right", 20);
  }

  // Caption line: TO SUMMIT while climbing (label and distance), else the surface
  // caption alone. The value starts past the label as it is drawn, tracking included.
  if (texts.toSummit.length > 0) {
    gridLabel(grid, labels.toSummit, left, captionRow);
    gridValue(
      grid,
      texts.toSummit,
      left + measureMicroLabel(ctx, labels.toSummit, scale) + 12 * scale,
      captionRow,
      "left",
      16,
    );
  } else if (texts.category) {
    const captionFont = overlayFont(400, 14, scale);
    drawText(ctx, ellipsize(ctx, texts.category, captionFont, rightEdge - left), left, captionRow, {
      align: "left",
      color: overlayPalette.secondaryText,
      font: captionFont,
    });
  }
};

/**
 * graph is the broadcast-style elevation renderer, the full Tour-de-France lower
 * third: a translucent full-width band pinned to the frame's bottom holding an
 * overline row (segment pill on the left; climb badge and progress percent composed
 * right-to-left on the right), the slope-banded elevation curve with its km axis,
 * summit marker, and riding dot, and a two-row readout grid. Row 1 carries the
 * ALTITUDE hero, the slope-colored GRADIENT chip, SPEED, and the emphasized TO GO;
 * row 2 the D+ done / total, the climb's TO SUMMIT distance (or the surface · way
 * type caption off-climb), and the covered DISTANCE. A portrait frame narrows to
 * three slots per row (TO GO joins row 1's right edge, SPEED moves to row 2) with
 * the caption on its own line. Every micro label localizes through the export's
 * video language (videoOverlayStringsFor), every number through the `format`-aware
 * formatters, and every field is anchored to a left or right edge so a fallback
 * font shifts only a string's free end; an absent metric drops its label and value
 * together without reflowing its neighbors. Pure Canvas2D; tolerant of a partial
 * sample by dropping the affected piece rather than throwing.
 *
 * The progress percent, the riding dot and the covered curve all read the frame's place
 * along the flight's extent, the extent the distance left to go is read against.
 */
export const graph: ProfileRenderer = (ctx, sample, curve, dims, format) => {
  const scale = overlayScale(dims.width, dims.height);
  const portrait = dims.height > dims.width;
  const square = dims.width === dims.height;
  const covered = clamp01(alongFlight(sample, curve.totalKm));

  // Panel geometry, authored at the 1080 reference and scaled to this frame. Portrait
  // gets a larger bottom margin (the frame is tall, so the band sits higher off the
  // edge) and a deeper panel (its readout adds a caption line); the band fills the
  // full width at every aspect.
  const marginX = 28 * scale;
  const marginBottom = (portrait ? 72 : square ? 40 : 28) * scale;
  const panelW = dims.width - marginX * 2;
  const panelH = (portrait ? 326 : 300) * scale;
  const panelX = marginX;
  const panelY = dims.height - marginBottom - panelH;
  const radius = 20 * scale;
  const pad = 24 * scale;

  ctx.save();

  fillRoundedRect(ctx, panelX, panelY, panelW, panelH, radius, overlayPalette.panel);
  roundedRectPath(ctx, panelX, panelY, panelW, panelH, radius);
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.strokeStyle = overlayPalette.hairline;
  ctx.stroke();

  const left = panelX + pad;
  const rightEdge = panelX + panelW - pad;

  drawOverline(ctx, sample, curve, format, {
    baseline: panelY + pad + 14 * scale,
    covered,
    left,
    panelW,
    rightEdge,
    scale,
  });

  // Curve rectangle below the overline; the axis strip bakes under it.
  const curveTop = panelY + pad + 26 * scale;
  const curveH = 108 * scale;
  const curveRect: CurveRect = {
    h: curveH,
    w: panelW - pad * 2,
    x: panelX + pad,
    y: curveTop,
  };

  // The curve plots when there are at least two vertices; a 2D route (fewer points)
  // skips it and the readout grid stands alone, the panel height unchanged.
  if (curve.points.length >= 2) {
    drawCurve(ctx, covered, curve, curveRect, format, scale);
  }

  const grid: GraphGrid = {
    ctx,
    // The axis strip (baked under the curve) pushes the readout grid down by its
    // height, so the rows clear the tick labels at every scale.
    gridTop: curveTop + curveH + 24 * scale,
    innerW: panelW - pad * 2,
    labels: videoOverlayStringsFor(format.language),
    left,
    rightEdge,
    scale,
    slopeDeg: sample.slopeDeg,
    texts: graphReadouts(sample, curve, format),
  };

  if (portrait) {
    drawPortraitGrid(grid);
  } else {
    drawLandscapeGrid(grid);
  }

  // The save/restore pair isolates the style mutations above so the recorder's next
  // composite (the watermark) starts from a clean context.
  ctx.restore();
};
