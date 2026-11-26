import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";
import type { IconProvider } from "../../icons/rules/provider.js";

/**
 * The pin a marker is drawn as when its caller hands no element of its own: a disc in the
 * marker's colour with a white border and a soft shadow, the marker's glyph in white on it, or a
 * white dot at its centre when it has none. It is the same disc the map's sprite markers are
 * (a point of interest, a waypoint), so a marker reads as one of them.
 *
 * The pin is described first ({@link markerPinSpec}) and drawn from its description, so its look
 * is a model a test and a second language read rather than a stylesheet. Every style is inline:
 * this package ships no stylesheet beside the renderer's own, so a class alone would draw an empty
 * box.
 */

/** The disc's diameter, border included, in CSS pixels. */
const MARKER_PIN_PX = 28;

/** The width of the white ring the disc is drawn inside, in CSS pixels. */
const MARKER_PIN_RING_PX = 3;

/** The glyph's square inside the disc, in CSS pixels. */
const MARKER_PIN_GLYPH_PX = 16;

/** The dot a pin with no glyph shows at its centre, in CSS pixels. */
const MARKER_PIN_DOT_PX = 8;

/** The colour of the ring and of what the disc carries at its centre. */
const MARKER_PIN_MARK_COLOR = "#ffffff";

/**
 * MarkerPinSpec describes a marker's pin: the disc's diameter, its fill, the ring around it, and
 * what it carries at its centre, a glyph or a dot.
 */
interface MarkerPinSpec {
  /** What the disc carries at its centre: the marker's glyph at a size, or a dot of a diameter. */
  readonly centre:
    | { readonly color: string; readonly glyph: string; readonly size: number }
    | { readonly color: string; readonly dot: number };
  /** The disc's diameter, its ring included, in pixels. */
  readonly diameter: number;
  /** The disc's colour: the marker's own, or null for the map's accent. */
  readonly fill: string | null;
  /** The ring around the disc. */
  readonly ring: { readonly color: string; readonly width: number };
}

/**
 * markerPinSpec describes the pin a marker given no element of its own is drawn as: a disc in its
 * colour, the map's accent where it names none, ringed in white, with its glyph drawn in white at
 * its centre, or a white dot where it names no glyph or the glyph set cannot draw the one it names.
 *
 * @param marker The marker's colour and glyph, as its caller wrote them.
 * @param icons The glyph set the map draws markers with.
 * @returns The pin's description.
 */
export const markerPinSpec = (
  marker: { readonly color?: string | undefined; readonly glyph?: string | undefined },
  icons: Pick<IconProvider, "has">,
): MarkerPinSpec => ({
  centre:
    marker.glyph !== undefined && icons.has(marker.glyph)
      ? { color: MARKER_PIN_MARK_COLOR, glyph: marker.glyph, size: MARKER_PIN_GLYPH_PX }
      : { color: MARKER_PIN_MARK_COLOR, dot: MARKER_PIN_DOT_PX },
  diameter: MARKER_PIN_PX,
  fill: marker.color ?? null,
  ring: { color: MARKER_PIN_MARK_COLOR, width: MARKER_PIN_RING_PX },
});

/**
 * markerPinColor is the colour a pin's disc takes: the marker's, or the accent the map is drawn
 * under, `--mtya-accent`, with that token's own default as the fallback a page that themes
 * nothing resolves to.
 */
export const markerPinColor = (fill: string | null): string =>
  fill ?? `var(--mtya-accent, ${DEFAULT_ACCENT})`;

/**
 * styleMarkerPin draws a pin on the element a marker is built from, as its description states:
 * the disc, sized and ringed, in the colour its `--mountaya-marker-color` property holds, and at
 * its centre the glyph's element where the description names a glyph, or a dot.
 *
 * @param element The marker's element.
 * @param spec The pin's description ({@link markerPinSpec}).
 * @param svg The glyph's element, already on the marker's element, or null where the pin carries
 *   a dot.
 * @param clickable Whether the marker answers a click, which the cursor says.
 */
export const styleMarkerPin = (
  element: HTMLElement,
  spec: MarkerPinSpec,
  svg: SVGSVGElement | null,
  clickable: boolean,
): void => {
  const { style } = element;
  style.alignItems = "center";
  style.backgroundColor = "var(--mountaya-marker-color)";
  style.border = `${spec.ring.width}px solid ${spec.ring.color}`;
  style.borderRadius = "50%";
  style.boxShadow = "0 1px 4px rgba(0, 0, 0, 0.35)";
  style.boxSizing = "border-box";
  style.color = spec.centre.color;
  style.cursor = clickable ? "pointer" : "";
  style.display = "flex";
  style.height = `${spec.diameter}px`;
  style.justifyContent = "center";
  style.width = `${spec.diameter}px`;

  if ("glyph" in spec.centre) {
    svg?.setAttribute("height", String(spec.centre.size));
    svg?.setAttribute("width", String(spec.centre.size));

    return;
  }

  const dot = document.createElement("span");
  dot.style.backgroundColor = spec.centre.color;
  dot.style.borderRadius = "50%";
  dot.style.height = `${spec.centre.dot}px`;
  dot.style.width = `${spec.centre.dot}px`;
  element.append(dot);
};
