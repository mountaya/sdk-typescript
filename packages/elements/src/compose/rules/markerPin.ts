import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";

/**
 * The pin a marker is drawn as when its caller hands no element of its own: a disc in the
 * marker's colour with a white border and a soft shadow, the marker's glyph in white on it, or a
 * white dot at its centre when it has none. It is the same disc the map's sprite markers are
 * (a point of interest, a waypoint), so a marker reads as one of them.
 *
 * Every style is inline: this package ships no stylesheet beside the renderer's own, so a class
 * alone would draw an empty box.
 */

/** The disc's diameter, border included, in CSS pixels. */
const MARKER_PIN_PX = 28;

/** The glyph's square inside the disc, in CSS pixels. */
const MARKER_PIN_GLYPH_PX = 16;

/** The dot a pin with no glyph shows at its centre, in CSS pixels. */
const MARKER_PIN_DOT_PX = 8;

/**
 * markerPinColor is the colour a marker's pin takes: the caller's, or the accent the map is drawn
 * under, `--mtya-accent`, with that token's own default as the fallback a page that themes
 * nothing resolves to.
 */
export const markerPinColor = (color: string | undefined): string =>
  color ?? `var(--mtya-accent, ${DEFAULT_ACCENT})`;

/**
 * styleMarkerPin draws `element` as a marker's pin, in the colour its `--mountaya-marker-color`
 * property holds, and sizes the glyph `svg` inside it when there is one, or adds the centre dot
 * when there is none. `clickable` gives it the pointer cursor.
 */
export const styleMarkerPin = (
  element: HTMLElement,
  svg: SVGSVGElement | null,
  clickable: boolean,
): void => {
  const { style } = element;
  style.alignItems = "center";
  style.backgroundColor = "var(--mountaya-marker-color)";
  style.border = "3px solid #fff";
  style.borderRadius = "50%";
  style.boxShadow = "0 1px 4px rgba(0, 0, 0, 0.35)";
  style.boxSizing = "border-box";
  style.color = "#fff";
  style.cursor = clickable ? "pointer" : "";
  style.display = "flex";
  style.height = `${MARKER_PIN_PX}px`;
  style.justifyContent = "center";
  style.width = `${MARKER_PIN_PX}px`;

  if (svg !== null) {
    svg.setAttribute("height", String(MARKER_PIN_GLYPH_PX));
    svg.setAttribute("width", String(MARKER_PIN_GLYPH_PX));

    return;
  }

  const dot = document.createElement("span");
  dot.style.backgroundColor = "#fff";
  dot.style.borderRadius = "50%";
  dot.style.height = `${MARKER_PIN_DOT_PX}px`;
  dot.style.width = `${MARKER_PIN_DOT_PX}px`;
  element.append(dot);
};
