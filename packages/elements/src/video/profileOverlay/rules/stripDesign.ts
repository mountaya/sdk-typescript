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
import { acquireBandBar, BAND_BAR_DIM_ALPHA, paintBandBar } from "./staticLayer.js";
import { clamp01, type ProfileCurve, type ProfileRenderer } from "./types.js";

/**
 * StripBand is what the strip's three rows draw from: the context and the frame's scale,
 * the band's top, its left and right anchors and the width between them, the frame's
 * sample and curve, the video's units and language, and the labels in that language.
 */
interface StripBand {
  readonly bandY: number;
  readonly ctx: CanvasRenderingContext2D;
  readonly curve: ProfileCurve;
  readonly format: UnitFormatOptions;
  readonly innerW: number;
  readonly labels: VideoOverlayStrings;
  readonly left: number;
  readonly right: number;
  readonly sample: ProfileSample;
  readonly scale: number;
}

/**
 * drawValueRow draws the strip's cells: DISTANCE, D+, ALTITUDE, the GRADIENT chip and, at
 * the right edge, SPEED, each a micro label over its value. The anchors are fractions of
 * the inner width, so the five cells spread evenly at any aspect. A metric the sample does
 * not hold draws neither its label nor its value: D+ and ALTITUDE on a 2D route, SPEED on
 * a span with none.
 */
const drawValueRow = (band: StripBand): void => {
  const { bandY, ctx, format, innerW, labels, left, right, sample, scale } = band;
  const labelRow = bandY + 26 * scale;
  const valueRow = bandY + 56 * scale;
  const valueFont = overlayFont(700, 22, scale);

  /** cell draws one label over its value at an anchor, or nothing for an empty value. */
  const cell = (label: string, value: string, x: number, align: "left" | "right"): void => {
    if (value.length === 0) {
      return;
    }

    drawMicroLabel(ctx, label, x, labelRow, scale, overlayPalette.labelText, align);
    drawText(ctx, value, x, valueRow, {
      align,
      color: overlayPalette.primaryText,
      font: valueFont,
    });
  };

  const ascentText = formatElevation(sample.ascentM, format);
  cell(
    labels.distance,
    formatDistance(sample.distanceKm * METERS_PER_KILOMETER, format),
    left,
    "left",
  );
  cell(labels.dPlus, ascentText.length > 0 ? `+${ascentText}` : "", left + 0.22 * innerW, "left");
  cell(labels.altitude, formatElevation(sample.elevation, format), left + 0.42 * innerW, "left");

  // Gradient: a slope-colored chip carrying the value, its text flipped dark on the
  // light gentle/moderate fills: the same chip grammar the graph design leads with.
  const slopeText = formatSlope(sample.slopeDeg, format);
  if (slopeText.length > 0) {
    const slotSlope = left + 0.62 * innerW;
    drawMicroLabel(ctx, labels.gradient, slotSlope, labelRow, scale, overlayPalette.labelText);
    drawChip(ctx, slopeText, slotSlope, valueRow - 19 * scale, scale, {
      bg: slopeBandColor(sample.slopeDeg),
      fg: slopeBandTextColor(sample.slopeDeg),
      fontPx: 16,
      heightPx: 28,
      padPx: 10,
    });
  }

  cell(labels.speed, formatSpeed(speedKilometersPerHour(sample.speed), format), right, "right");
};

/**
 * drawProgressBar draws the slope-banded track (dim ahead, full-opacity covered through a
 * clip reveal, a summit tick at the high point) with start and finish ticks and a rider
 * dot at the fill end. Baked once per curve, size and palette; the vector fallback paints
 * the identical geometry when no bake is available. `covered` is the frame's place along
 * the flight's extent, the axis the bar's columns are laid on.
 */
const drawProgressBar = (band: StripBand, covered: number): void => {
  const { bandY, ctx, curve, innerW, left, scale } = band;
  const barY = bandY + 76 * scale;
  const barH = 6 * scale;
  const barW = innerW;
  const fillWidth = barW * covered;
  const bar = acquireBandBar(curve, barW, barH, overlayPalette);
  if (bar) {
    ctx.drawImage(bar.dim, left, barY);
    if (fillWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, barY, fillWidth, barH);
      ctx.clip();
      ctx.drawImage(bar.bright, left, barY);
      ctx.restore();
    }
  } else {
    paintBandBar(ctx, curve, left, barY, barW, barH, BAND_BAR_DIM_ALPHA, overlayPalette);
    if (fillWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, barY, fillWidth, barH);
      ctx.clip();
      paintBandBar(ctx, curve, left, barY, barW, barH, 1, overlayPalette);
      ctx.restore();
    }
  }

  const tickHeight = 12 * scale;
  const tickWidth = 2 * scale;
  const tickY = barY + barH / 2 - tickHeight / 2;
  for (const tickX of [left, left + barW]) {
    fillRoundedRect(
      ctx,
      tickX - tickWidth / 2,
      tickY,
      tickWidth,
      tickHeight,
      0,
      overlayPalette.hairlineStrong,
    );
  }

  const riderX = left + fillWidth;
  const riderY = barY + barH / 2;
  ctx.beginPath();
  ctx.arc(riderX, riderY, Math.max(2, 9 * scale), 0, Math.PI * 2);
  ctx.fillStyle = overlayPalette.accentHalo;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(riderX, riderY, Math.max(1.5, 5 * scale), 0, Math.PI * 2);
  ctx.fillStyle = overlayPalette.accent;
  ctx.fill();
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.strokeStyle = overlayPalette.primaryText;
  ctx.stroke();
};

/**
 * drawCaptionRow draws the row under the bar. On the left, while the frame sits on a
 * categorized climb, the roadbook badge and the distance to its summit; otherwise the
 * surface · way type. On the right, composed right-to-left so the row stays anchored at
 * the band's edge, the distance left to go, a middot and the progress percent.
 *
 * Each of the two distances is a micro label followed by its value, the pairing every
 * other cell of the overlay reads in. No phrase is composed around the number, so no
 * language's word order is assumed, and no label's case is folded outside the micro
 * label's own capitals: German keeps `ZUM GIPFEL`, and Japanese reads `山頂まで 2.5 km`.
 */
const drawCaptionRow = (band: StripBand, covered: number): void => {
  const { bandY, ctx, curve, format, labels, left, right, sample, scale } = band;
  const captionRow = bandY + 114 * scale;
  const captionFont = overlayFont(400, 14, scale);
  const labelGap = 6 * scale;

  if (sample.climbCategory !== null) {
    const severe = sample.climbCategory === "hc" || sample.climbCategory === "1";
    const badgeWidth = drawChip(
      ctx,
      formatClimbBadge(sample.climbCategory, sample.climbAvgGradePercent, format),
      left,
      captionRow - 15 * scale,
      scale,
      {
        bg: severe ? overlayPalette.badgeHc : overlayPalette.badgeCat,
        fg: severe ? overlayPalette.primaryText : overlayPalette.badgeDarkText,
        fontPx: 12,
        heightPx: 20,
        padPx: 8,
      },
    );

    if (sample.climbEndKm !== null) {
      const labelX = left + badgeWidth + 10 * scale;
      drawMicroLabel(ctx, labels.toSummit, labelX, captionRow, scale, overlayPalette.labelText);
      drawText(
        ctx,
        formatDistance(
          Math.max(0, sample.climbEndKm - sample.distanceKm) * METERS_PER_KILOMETER,
          format,
        ),
        labelX + measureMicroLabel(ctx, labels.toSummit, scale) + labelGap,
        captionRow,
        { align: "left", color: overlayPalette.secondaryText, font: captionFont },
      );
    }
  } else {
    const categoryText = joinCategories(sample.surface, sample.waytype);
    if (categoryText) {
      drawText(ctx, categoryText, left, captionRow, {
        align: "left",
        color: overlayPalette.secondaryText,
        font: captionFont,
      });
    }
  }

  const accentFont = overlayFont(700, 14, scale);
  let cursor = right;
  if (curve.totalKm !== null) {
    const remainingText = formatDistance(
      Math.max(0, curve.totalKm - sample.distanceKm) * METERS_PER_KILOMETER,
      format,
    );
    drawText(ctx, remainingText, cursor, captionRow, {
      align: "right",
      color: overlayPalette.primaryText,
      font: accentFont,
    });
    cursor -= measureTextWidth(ctx, remainingText, accentFont) + labelGap;

    drawMicroLabel(ctx, labels.toGo, cursor, captionRow, scale, overlayPalette.labelText, "right");
    cursor -= measureMicroLabel(ctx, labels.toGo, scale);

    const middot = " · ";
    drawText(ctx, middot, cursor, captionRow, {
      align: "right",
      color: overlayPalette.secondaryText,
      font: accentFont,
    });
    cursor -= measureTextWidth(ctx, middot, accentFont);
  }

  // With no distance extent the progress percent stands alone at the edge.
  drawText(ctx, formatProportion(covered, format), cursor, captionRow, {
    align: "right",
    color: overlayPalette.accent,
    font: accentFont,
  });
};

/**
 * strip is the compact broadcast renderer: a slim band pinned to the frame's bottom
 * edge with a micro-labeled value row (DISTANCE / D+ / ALTITUDE / GRADIENT chip /
 * SPEED), a slope-banded progress bar (each column tinted by the local grade, the
 * covered part revealed at full opacity, a summit tick at the high point) with
 * start/finish ticks and a rider dot riding the fill end, and a caption row reading
 * the climb badge and the distance to its summit while on a categorized climb (the
 * surface · way type otherwise) on the left and the progress and remaining distance on
 * the right. It is the low-footprint alternative to the graph design: no curve, just
 * the live readout band. Every micro label localizes through the export's video
 * language, every value sits at a fixed anchor so a fallback font shifts only a
 * string's free end, every number formats through `format`, and a partial sample drops
 * the absent cell's pair rather than throwing. Pure Canvas2D.
 *
 * The progress percent, the rider dot and the covered bar all read the frame's place
 * along the flight's extent, the extent the distance left to go is read against.
 */
export const strip: ProfileRenderer = (ctx, sample, curve, dims, format) => {
  const scale = overlayScale(dims.width, dims.height);
  const portrait = dims.height > dims.width;
  const square = dims.width === dims.height;

  const marginX = 24 * scale;
  const marginBottom = (portrait ? 64 : square ? 36 : 24) * scale;
  const bandW = dims.width - marginX * 2;
  const bandH = 132 * scale;
  const bandX = marginX;
  const bandY = dims.height - marginBottom - bandH;
  const radius = 16 * scale;
  const pad = 22 * scale;
  const covered = clamp01(alongFlight(sample, curve.totalKm));

  ctx.save();

  fillRoundedRect(ctx, bandX, bandY, bandW, bandH, radius, overlayPalette.panel);

  const band: StripBand = {
    bandY,
    ctx,
    curve,
    format,
    innerW: bandW - pad * 2,
    labels: videoOverlayStringsFor(format.language),
    left: bandX + pad,
    right: bandX + bandW - pad,
    sample,
    scale,
  };

  drawValueRow(band);
  drawProgressBar(band, covered);
  drawCaptionRow(band, covered);

  // A hairline frame around the band lifts it off bright terrain; drawn LAST so it
  // sits over the panel fill and every readout.
  roundedRectPath(ctx, bandX, bandY, bandW, bandH, radius);
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.strokeStyle = overlayPalette.hairline;
  ctx.stroke();

  ctx.restore();
};
