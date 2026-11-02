import { upperCase } from "../../../profile/rules/intl.js";
import { classifySteepness, STEEPNESS_THRESHOLDS } from "../../../profile/rules/steepness.js";
import { OVERLAY_FONT_FAMILY } from "./fonts.js";

/**
 * OVERLAY_REFERENCE_SHORT_SIDE anchors the overlay's layout sizing the way the
 * watermark anchors its own: every panel inset, font size, and corner radius below
 * is authored at this 1080 px short side, and overlayScale rescales them to the
 * frame's actual short side so the overlay reads at a constant proportion across
 * resolutions and aspects (a 720p portrait and a 2160p landscape carry the same
 * relative panel).
 */
const OVERLAY_REFERENCE_SHORT_SIDE = 1_080;

/**
 * overlayScale derives the overlay's render scale from a frame's short side
 * relative to the 1080 px reference, floored so a small output keeps a legible
 * panel. The single multiplier every authored length below is multiplied by, so
 * the layout scales as one piece.
 */
export const overlayScale = (width: number, height: number): number =>
  Math.max(0.5, Math.min(width, height) / OVERLAY_REFERENCE_SHORT_SIDE);

/**
 * OverlayPalette is the overlay's fixed color set, tuned to read against any
 * basemap (snow, forest, rock) at the tilted flight angle: a translucent dark panel
 * the readouts sit on, a near-white primary text, a dimmer secondary/label text and
 * a fainter axis-tick text, a faint hairline for dividers (with a stronger variant
 * for the curve baseline and the progress bar's ticks), the brand accent for the
 * moving dot and progress readouts (with dimmed variants for the "ahead" ridge and
 * the riding dot's halo), and the climb-badge fills (the roadbook red for HC and
 * Cat 1, a light chip for Cat 2–4), with the dark text light chips carry. The curve
 * area itself is slope-banded (each column tinted by the local grade through
 * slopeBandColor), so the palette carries the two fill alphas rather than gradient
 * stops. Held as one object so a renderer pulls a consistent set and a future theme
 * is a single swap.
 */
export interface OverlayPalette {
  accent: string;
  accentDim: string;
  accentHalo: string;
  axisText: string;
  badgeCat: string;
  badgeDarkText: string;
  badgeHc: string;
  hairline: string;
  hairlineStrong: string;
  labelText: string;
  panel: string;
  primaryText: string;
  secondaryText: string;
}

/**
 * overlayPalette is the production palette. The panel is a heavy translucent black
 * so text stays legible over bright terrain; the accent is the Mountaya brand blue
 * (#3b82f6), so the overlay reads as part of the product; the HC badge is the
 * Tour-de-France roadbook red. This package imports no theme, so a change to the
 * brand blue is made here by hand.
 */
export const overlayPalette: OverlayPalette = {
  accent: "#3b82f6",
  accentDim: "rgba(59, 130, 246, 0.35)",
  accentHalo: "rgba(59, 130, 246, 0.22)",
  axisText: "rgba(245, 247, 250, 0.45)",
  badgeCat: "#f5f7fa",
  badgeDarkText: "#0b0e11",
  badgeHc: "#dc2626",
  hairline: "rgba(255, 255, 255, 0.18)",
  hairlineStrong: "rgba(255, 255, 255, 0.35)",
  labelText: "rgba(245, 247, 250, 0.55)",
  panel: "rgba(15, 18, 22, 0.72)",
  primaryText: "#f5f7fa",
  secondaryText: "rgba(245, 247, 250, 0.66)",
};

/**
 * CURVE_COVERED_FILL_ALPHA is the area-fill opacity of the slope-banded elevation curve's
 * covered (already ridden) layer: its grade colors paint near-solid so the climb structure reads
 * like a roadbook profile. The ridge strokes on top keep the accent/dim split, so progress still
 * reads at a glance.
 */
export const CURVE_COVERED_FILL_ALPHA = 0.55;

/**
 * CURVE_AHEAD_FILL_ALPHA is the area-fill opacity of the curve's ahead layer, a faint preview
 * of what is coming beside {@link CURVE_COVERED_FILL_ALPHA}.
 */
export const CURVE_AHEAD_FILL_ALPHA = 0.18;

/**
 * steepnessBandColors maps a slope band to the color the slope readout (and the
 * graph's gradient-tinted curve fill) paints. The steep end mirrors the avalanche
 * steepness classifier's bands (25/30/35/40/45°) so a slope the surface overlay
 * would flag reads in the same family of warnings; the gentle end below 25° (where
 * the classifier returns null) gets its own green→amber ramp so a rolling profile
 * is still color-coded rather than flat. Keyed by the classifier's labels plus a
 * "gentle"/"moderate" pair the local band lookup adds below the lowest threshold.
 */
const steepnessBandColors = {
  "25-30": "#f97316",
  "30-35": "#ea580c",
  "35-40": "#dc2626",
  "40-45": "#b91c1c",
  "45+": "#7f1d1d",
  gentle: "#22c55e",
  moderate: "#eab308",
} as const;

/**
 * GENTLE_SLOPE_DEGREES splits the sub-25° range the steepness classifier ignores
 * into a flat/rolling "gentle" band and a steeper "moderate" band, so the gentle
 * end of the ramp has two stops rather than one flat color. Authored below the
 * classifier's lowest threshold; the band lookup folds the slope's magnitude
 * against it before deferring to the classifier.
 */
const GENTLE_SLOPE_DEGREES = 12;

/**
 * slopeBandColor maps a slope angle in degrees to its readout color. The sign is
 * dropped first (a 30° descent is as steep as a 30° climb), then the magnitude is
 * bucketed: below the gentle cutoff is flat green, between it and the classifier's
 * floor is amber, and at or above the floor the avalanche steepness classifier
 * picks the warning band. A null or non-finite slope falls back to the secondary
 * text color so the readout still draws something neutral. Pure so the curve fill
 * and the readout swatch share one source of truth.
 */
export const slopeBandColor = (degrees: number | null): string => {
  if (degrees === null || !Number.isFinite(degrees)) {
    return overlayPalette.secondaryText;
  }

  const magnitude = Math.abs(degrees);
  if (magnitude < GENTLE_SLOPE_DEGREES) {
    return steepnessBandColors.gentle;
  }
  if (magnitude < STEEPNESS_THRESHOLDS[0]) {
    return steepnessBandColors.moderate;
  }

  const band = classifySteepness(magnitude);

  return band ? steepnessBandColors[band] : steepnessBandColors.gentle;
};

/**
 * slopeBandTextColor picks the text color that reads on a slope-colored chip: the
 * gentle/moderate bands (green, amber, and the neutral gray a null slope falls
 * back to) are light fills that want dark text, while the ≥25° warning reds carry
 * the near-white primary text. Keyed off the same thresholds as slopeBandColor so the
 * chip's fill and its text never disagree.
 */
export const slopeBandTextColor = (degrees: number | null): string => {
  if (degrees === null || !Number.isFinite(degrees)) {
    return overlayPalette.badgeDarkText;
  }

  return Math.abs(degrees) < STEEPNESS_THRESHOLDS[0]
    ? overlayPalette.badgeDarkText
    : overlayPalette.primaryText;
};

/**
 * ChipSpec sizes one rounded pill the overlay draws a short caption in: the fill
 * `bg`, the text `fg`, the caption's `fontPx` and the pill's `heightPx` (both
 * authored at the 1080 reference), and the horizontal `padPx` on each side of the
 * caption. Two recurring chips read from it (the small overline badge and the
 * larger gradient chip), so the pill geometry lives in one place.
 */
export interface ChipSpec {
  bg: string;
  fg: string;
  fontPx: number;
  heightPx: number;
  padPx: number;
}

/**
 * drawChip draws a measured rounded pill with a centered caption at (x, topY):
 * the pill is sized to the caption plus the spec's padding, filled with the spec's
 * background, and the caption drawn in its foreground at 700 weight. `align`
 * anchors the pill's left or right edge at `x`, so a right-anchored cluster can
 * compose chips right-to-left. Returns the pill's rendered width so the caller
 * advances its cursor past it.
 */
export const drawChip = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  topY: number,
  scale: number,
  spec: ChipSpec,
  align: "left" | "right" = "left",
): number => {
  const font = overlayFont(700, spec.fontPx, scale);
  const pad = spec.padPx * scale;
  const height = spec.heightPx * scale;
  const width = measureTextWidth(ctx, text, font) + pad * 2;
  const left = align === "left" ? x : x - width;

  fillRoundedRect(ctx, left, topY, width, height, height / 2, spec.bg);
  // The caption baseline sits ~70 % down the pill: the visual center for the
  // overlay face across both chip sizes.
  drawText(ctx, text, left + pad, topY + height * 0.7, {
    align: "left",
    color: spec.fg,
    font,
  });

  return width;
};

/**
 * roundedRectPath traces a rounded rectangle sub-path on the context (it does not
 * fill or stroke: the caller chooses). The radius is clamped to half the shorter
 * side so a small panel cannot invert its corners. Shared by every panel and pill
 * the designs draw.
 */
export const roundedRectPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
};

/**
 * fillRoundedRect fills a rounded rectangle in one call, the common panel/pill
 * paint. It sets the fill style itself so the caller's prior fillStyle is not a
 * hidden dependency.
 */
export const fillRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  color: string,
): void => {
  roundedRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = color;
  ctx.fill();
};

/**
 * TextStyle is the styling a label draws with: the `font` (a full CSS font
 * shorthand the caller composes from the scaled size), the text `color`, and the
 * horizontal `align`. Passed per-label so a row can mix a bright value and a dim
 * unit without re-reading context state.
 */
interface TextStyle {
  align: CanvasTextAlign;
  color: string;
  font: string;
}

/**
 * drawText draws a single baseline-aligned label at (x, y) in the given style,
 * leaving the context's transform untouched. It pins textBaseline to "alphabetic"
 * so callers position by a stable baseline regardless of prior state. The thin
 * wrapper exists so every label in both designs sets font/color/align the same way
 * and a test's fake context sees one fillText per label.
 */
export const drawText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: TextStyle,
): void => {
  ctx.font = style.font;
  ctx.fillStyle = style.color;
  ctx.textAlign = style.align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, y);
};

/**
 * measureTextWidth returns the rendered width of `text` in the given font, used to
 * lay rows out left-to-right (place the next label past the last one) and to size a
 * pill to its caption. It sets the font before measuring so the width matches what
 * drawText will render. A fake 2D context in a test returns a deterministic width
 * from its own measureText stub.
 */
export const measureTextWidth = (
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
): number => {
  ctx.font = font;

  return ctx.measureText(text).width;
};

/**
 * overlayFont composes the CSS font shorthand the overlay draws a label with: a
 * weight (400 for captions, 700 for values and micro-labels), a pixel size authored
 * at the 1080 reference and scaled to the frame, and the shared overlay font stack.
 * The single place the overlay's font shorthand is built, so every label renders in
 * the same family and only the weight and size vary.
 */
export const overlayFont = (weight: 400 | 700, px: number, scale: number): string =>
  `${weight} ${Math.round(px * scale)}px ${OVERLAY_FONT_FAMILY}`;

/** The tracking a micro label is set with, in pixels at the 1080 reference. */
const MICRO_LABEL_TRACKING_PX = 1.4;

/** microLabelFont is the face every micro label is drawn and measured in. */
const microLabelFont = (scale: number): string => overlayFont(700, 12, scale);

/**
 * trackMicroLabel sets, or with `on` false clears, the letter spacing a micro label carries.
 * Guarded behind a feature check, because `letterSpacing` is a recent Canvas2D property that an
 * older browser and a node test's fake context may not hold.
 */
const trackMicroLabel = (ctx: CanvasRenderingContext2D, scale: number, on: boolean): void => {
  if ("letterSpacing" in ctx) {
    ctx.letterSpacing = on ? `${(MICRO_LABEL_TRACKING_PX * scale).toFixed(2)}px` : "0px";
  }
};

/**
 * microLabelText folds a micro label to the capitals it is drawn in: by the rules of `language`
 * where one is given ({@link upperCase}), and by no language's rules otherwise.
 */
const microLabelText = (text: string, language: string | undefined): string =>
  language === undefined ? text.toUpperCase() : upperCase(text, language);

/**
 * measureMicroLabel returns the width {@link drawMicroLabel} draws `text` at, in canvas pixels:
 * in capitals, in the micro face, with the label's tracking.
 *
 * A layout that places something after a micro label measures the label here. The bare text is
 * narrower than the tracked label by one tracking step a letter, so a slot sized from it is
 * overrun by the label drawn into it. The letter spacing is cleared before it returns, so the
 * next text measured or drawn is not spaced.
 *
 * @param ctx The 2D context the label is drawn in.
 * @param text The label as it is written, in any case.
 * @param scale The frame's scale against the 1080 reference, which `overlayScale` answers.
 * @param language The BCP 47 tag of the language the label is written in. Pass what is
 * handed to `drawMicroLabel`, so the text measured is the text drawn. Left out, the fold
 * follows no language's rules.
 * @returns The width, as the context's own `measureText` states it.
 */
export const measureMicroLabel = (
  ctx: CanvasRenderingContext2D,
  text: string,
  scale: number,
  language?: string,
): number => {
  trackMicroLabel(ctx, scale, true);
  const width = measureTextWidth(ctx, microLabelText(text, language), microLabelFont(scale));
  trackMicroLabel(ctx, scale, false);

  return width;
};

/**
 * drawMicroLabel draws one of the overlay's small field labels (ALTITUDE, SLOPE, D+, TO GO) at
 * `(x, y)`, in capitals, tracked, at the 700-weight 12 px micro size.
 *
 * The tracking is what makes the capitals read as a spaced label and not as cramped interface
 * text. It is set through the context's `letterSpacing` where the context has one, and reset to
 * `0px` afterwards so the next label is not spaced. A context with no `letterSpacing` (an older
 * browser, a test's double) draws the label untracked and throws nothing.
 *
 * @param ctx The 2D context to draw in.
 * @param text The label as it is written, in any case.
 * @param x Where the label is anchored, in canvas pixels, read by `align`.
 * @param y The label's alphabetic baseline, in canvas pixels.
 * @param scale The frame's scale against the 1080 reference, which `overlayScale` answers.
 * @param color The CSS colour the label is filled with.
 * @param align Which edge of the label `x` names.
 * @param language The BCP 47 tag of the language the label is written in, which it is folded
 * to capitals by: a Turkish `iptal` reads `İPTAL` under `tr`, with the dot its capital keeps.
 * Left out, the fold follows no language's rules, and that label reads `IPTAL`. It is the
 * text's own language and not the reader's: an English label folded under `tr` reads
 * `DİSTANCE`. The shipped designs pass none, since no language their labels ship in folds by a
 * rule of its own.
 */
export const drawMicroLabel = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  scale: number,
  color: string,
  align: CanvasTextAlign = "left",
  language?: string,
): void => {
  trackMicroLabel(ctx, scale, true);
  drawText(ctx, microLabelText(text, language), x, y, {
    align,
    color,
    font: microLabelFont(scale),
  });
  trackMicroLabel(ctx, scale, false);
};
