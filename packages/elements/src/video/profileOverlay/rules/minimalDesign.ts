import { METERS_PER_KILOMETER } from "../../../units/rules/conversions.js";
import {
  formatClimbBadge,
  formatDistance,
  formatSlope,
  videoOverlayStringsFor,
} from "./contract.js";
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
import type { ProfileRenderer } from "./types.js";

/**
 * MINIMAL_PANEL_HEIGHT_PX is the pill's height at the 1080 reference: one row,
 * just tall enough for the gradient chip and the distance value to breathe.
 */
const MINIMAL_PANEL_HEIGHT_PX = 56;

/**
 * minimal is the aesthetic-first renderer: a single bottom-LEFT pill (clear of the
 * top-left watermark and of the frame's subject) carrying the slope-colored
 * GRADIENT chip, the emphasized remaining distance with its TO GO micro label, and,
 * while the frame sits on a categorized climb, the roadbook badge. Nothing
 * else: no curve, no grid, the map stays the star. When the flight has no distance
 * extent the covered distance (and its label) stands in so the pill never reads
 * empty. Sized to its content, localized through the export's video language, and
 * tolerant of a partial sample by dropping the absent piece. Pure Canvas2D.
 */
export const minimal: ProfileRenderer = (ctx, sample, curve, dims, format) => {
  const scale = overlayScale(dims.width, dims.height);
  const portrait = dims.height > dims.width;
  const square = dims.width === dims.height;
  const labels = videoOverlayStringsFor(format.language);

  const marginX = 28 * scale;
  const marginBottom = (portrait ? 64 : square ? 36 : 24) * scale;
  const panelH = MINIMAL_PANEL_HEIGHT_PX * scale;
  const panelY = dims.height - marginBottom - panelH;
  const pad = 16 * scale;
  const gap = 12 * scale;

  // The headline distance: remaining when the flight has an extent, covered
  // otherwise, with the matching micro label.
  const remaining =
    curve.totalKm !== null
      ? formatDistance(
          Math.max(0, curve.totalKm - sample.distanceKm) * METERS_PER_KILOMETER,
          format,
        )
      : "";
  const valueText =
    remaining.length > 0
      ? remaining
      : formatDistance(sample.distanceKm * METERS_PER_KILOMETER, format);
  const valueLabel = remaining.length > 0 ? labels.toGo : labels.distance;
  const valueFont = overlayFont(700, 24, scale);

  const slopeText = formatSlope(sample.slopeDeg, format);
  const badgeText =
    sample.climbCategory !== null
      ? formatClimbBadge(sample.climbCategory, sample.climbAvgGradePercent, format)
      : "";

  // Measure the row to size the pill to its content: [gradient chip] [value]
  // [label] [climb badge]. Chip widths mirror drawChip's sizing (text + 2 × pad).
  const chipFont = overlayFont(700, 16, scale);
  const chipWidth =
    slopeText.length > 0 ? measureTextWidth(ctx, slopeText, chipFont) + 2 * 10 * scale : 0;
  const badgeFont = overlayFont(700, 12, scale);
  const badgeWidth =
    badgeText.length > 0 ? measureTextWidth(ctx, badgeText, badgeFont) + 2 * 8 * scale : 0;
  const valueWidth = measureTextWidth(ctx, valueText, valueFont);
  // The label as it is drawn, tracking included: measured bare, it is narrower than the slot
  // the pill keeps for it, and the badge after it starts under its last letters.
  const labelWidth = measureMicroLabel(ctx, valueLabel, scale);

  let contentWidth = valueWidth + gap * 0.7 + labelWidth;
  if (chipWidth > 0) {
    contentWidth += chipWidth + gap;
  }
  if (badgeWidth > 0) {
    contentWidth += badgeWidth + gap;
  }

  const panelW = contentWidth + pad * 2;
  const panelX = marginX;
  const radius = panelH / 2;

  ctx.save();

  fillRoundedRect(ctx, panelX, panelY, panelW, panelH, radius, overlayPalette.panel);
  roundedRectPath(ctx, panelX, panelY, panelW, panelH, radius);
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.strokeStyle = overlayPalette.hairline;
  ctx.stroke();

  const baseline = panelY + panelH * 0.66;
  let cursor = panelX + pad;

  if (slopeText.length > 0) {
    cursor +=
      drawChip(ctx, slopeText, cursor, panelY + (panelH - 28 * scale) / 2, scale, {
        bg: slopeBandColor(sample.slopeDeg),
        fg: slopeBandTextColor(sample.slopeDeg),
        fontPx: 16,
        heightPx: 28,
        padPx: 10,
      }) + gap;
  }

  drawText(ctx, valueText, cursor, baseline, {
    align: "left",
    color: overlayPalette.primaryText,
    font: valueFont,
  });
  cursor += valueWidth + gap * 0.7;

  drawMicroLabel(ctx, valueLabel, cursor, baseline, scale, overlayPalette.labelText);
  cursor += labelWidth + gap;

  if (badgeText.length > 0) {
    const severe = sample.climbCategory === "hc" || sample.climbCategory === "1";
    drawChip(ctx, badgeText, cursor, panelY + (panelH - 20 * scale) / 2, scale, {
      bg: severe ? overlayPalette.badgeHc : overlayPalette.badgeCat,
      fg: severe ? overlayPalette.primaryText : overlayPalette.badgeDarkText,
      fontPx: 12,
      heightPx: 20,
      padPx: 8,
    });
  }

  ctx.restore();
};
