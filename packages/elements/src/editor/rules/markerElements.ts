import { appendGlyph, paintAttributes } from "../../compose/rules/glyphNode.js";
import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";
import type { IconProvider } from "../../icons/index.js";
import { glyphPaint } from "../../icons/rules/paint.js";
import type { ProfileMarkerIcon } from "./contract.js";

/**
 * The DOM the map client's two markers are drawn with: the Street View mini-map's bearing arrow
 * and the elevation profile's follow pin. Each is built whole, its styles inline, so the element
 * ships with everything it needs and the map stays free of a stylesheet of its own.
 */

/**
 * MINI_BEARING_MARKER_SIZE_PX sizes the square wrapper that holds the rotating
 * arrow on the Street View mini-map. Wide enough to read as a directional cue
 * without obscuring the bottom-left corner of the panorama modal.
 */
const MINI_BEARING_MARKER_SIZE_PX = 28;

/**
 * MINI_BEARING_ROTATOR_DATA marks the inner rotator element so
 * setMiniBearingMarker can target it without disturbing the root translate that
 * MapLibre's Marker manages.
 */
export const MINI_BEARING_ROTATOR_DATA = "data-mountaya-mini-bearing-rotator";

/**
 * buildMiniBearingMarkerElement returns the marker container the Street View
 * mini-map drops at the panorama position: a transparent positioned root with a
 * blue rotating arrow inside it. The root carries MapLibre's translate (the
 * marker library writes the transform there each frame), and a dedicated child
 * holds the heading rotation so the two transforms never collide. The styles
 * live inline so the element ships with everything it needs to render.
 */
export const buildMiniBearingMarkerElement = (): HTMLDivElement => {
  const root = document.createElement("div");
  root.setAttribute("data-mountaya-mini-bearing-marker", "");
  root.setAttribute("aria-hidden", "true");
  root.style.height = `${MINI_BEARING_MARKER_SIZE_PX}px`;
  root.style.pointerEvents = "none";
  root.style.width = `${MINI_BEARING_MARKER_SIZE_PX}px`;

  const rotator = document.createElement("div");
  rotator.setAttribute(MINI_BEARING_ROTATOR_DATA, "");
  rotator.style.alignItems = "center";
  // The disc takes the accent the map is drawn under, `--mtya-accent`, the one token every
  // element of the rendering family reads, inherited from whichever ancestor of the map a host
  // themes. The fallback is that token's own default, and it is not decoration: this package
  // ships no design system, so a host that themes nothing resolves the variable to nothing, the
  // declaration is invalid, and the marker is a transparent disc (an invisible drag handle, with
  // the literal white glyph inside it still drawn on whatever is behind). The literal `color`
  // two lines down already made that point.
  rotator.style.backgroundColor = `var(--mtya-accent, ${DEFAULT_ACCENT})`;
  rotator.style.borderRadius = "50%";
  rotator.style.boxShadow = "0 1px 3px rgba(0, 0, 0, 0.35)";
  rotator.style.color = "#fff";
  rotator.style.display = "flex";
  rotator.style.height = "100%";
  rotator.style.justifyContent = "center";
  rotator.style.transformOrigin = "center center";
  rotator.style.transition = "transform 0.2s ease";
  rotator.style.width = "100%";

  // The arrow is a compass needle: an isoceles triangle with its tip at the top
  // center of the 24×24 viewBox and a small notch at the base, so it reads as a
  // directional arrow at every rotation. Apex at (12, 3) = top-center is the
  // load-bearing contract: the wrapping rotator's rotate(headingDeg) puts the
  // tip exactly at the heading direction, with heading 0 (north) pointing
  // straight up the SVG y axis.
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("height", "16");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  path.setAttribute("points", "12,3 19,21 12,17 5,21");
  svg.appendChild(path);
  rotator.appendChild(svg);

  root.appendChild(rotator);

  return root;
};

/**
 * PROFILE_MARKER_WIDTH_PX is the teardrop pin's rendered width; its height is
 * PROFILE_MARKER_HEIGHT_PX. The two drive the SVG box and the head-glyph overlay
 * geometry so the pin reads ~44px tall with its tip at the bottom-center. The
 * pair keeps the 24×33 viewBox ratio so the path renders undistorted.
 */
const PROFILE_MARKER_WIDTH_PX = 32;

/** PROFILE_MARKER_HEIGHT_PX is the teardrop pin's rendered height (tip included). */
const PROFILE_MARKER_HEIGHT_PX = 44;

/**
 * buildProfileMarkerElement returns the element the elevation profile's follow
 * marker renders: a classic white teardrop map-pin whose tip sits at the bottom
 * center (the Marker is added with anchor "bottom", so the tip marks the exact
 * coordinate). The pin is an inline SVG (a white teardrop with a thin neutral
 * stroke for definition and a soft drop-shadow), so the element ships with
 * everything it needs and the map leaf stays CSS-module-free. When `icon` is
 * supplied, a round head overlay paints the badge background over the white pin
 * and its glyph is stamped over that in the badge's glyph color; when it is null,
 * the plain white pin renders with no glyph. The whole element is
 * pointer-transparent so it never intercepts a map gesture.
 *
 * The two glyph sources render the same way for the same reason they exist
 * separately: a `url` silhouette is an imported asset the app already ships and is
 * painted through a CSS mask (the vanilla-DOM twin of ActivityIcon), while a
 * `glyph` names generated marker markup this package already holds and is inlined
 * as SVG. Inlining is preferred where it is available (no network fetch, no mask
 * compositing), but the activity silhouettes live in the app, not here.
 */
export const buildProfileMarkerElement = (
  icon: ProfileMarkerIcon | null,
  icons: IconProvider,
): HTMLDivElement => {
  const root = document.createElement("div");
  root.setAttribute("data-mountaya-profile-marker", "");
  root.setAttribute("aria-hidden", "true");
  root.style.height = `${PROFILE_MARKER_HEIGHT_PX}px`;
  root.style.pointerEvents = "none";
  root.style.position = "relative";
  root.style.width = `${PROFILE_MARKER_WIDTH_PX}px`;

  // The teardrop: a round head over a tapering tip, tip at the bottom-center of
  // the 24×33 viewBox so anchor "bottom" lands the point on the coordinate. White
  // fill with a thin neutral stroke reads as a crisp pin against any base map; the
  // drop-shadow is a filter on the path so it tracks the silhouette, not the box.
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 33");
  svg.setAttribute("width", `${PROFILE_MARKER_WIDTH_PX}px`);
  svg.setAttribute("height", `${PROFILE_MARKER_HEIGHT_PX}px`);
  svg.style.display = "block";
  svg.style.filter = "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35))";
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    "M12 1C6.2 1 1.5 5.7 1.5 11.5c0 7.9 9 19.4 10.5 21.5 1.5-2.1 10.5-13.6 10.5-21.5C22.5 5.7 17.8 1 12 1z",
  );
  path.setAttribute("fill", "#fff");
  path.setAttribute("stroke", "rgba(0, 0, 0, 0.25)");
  path.setAttribute("stroke-width", "1");
  svg.appendChild(path);
  root.appendChild(svg);

  if (icon) {
    // Center a round head over the pin's circular top (the viewBox head is centered
    // near y=11.5 of 33, so the overlay sits in the upper portion): the badge
    // background fills the head, and the glyph is stamped over it in the glyph color.
    const headDiameter = PROFILE_MARKER_WIDTH_PX - 6;
    const head = document.createElement("div");
    head.style.position = "absolute";
    head.style.top = "4px";
    head.style.left = "50%";
    head.style.width = `${headDiameter}px`;
    head.style.height = `${headDiameter}px`;
    head.style.transform = "translateX(-50%)";
    head.style.borderRadius = "50%";
    head.style.backgroundColor = icon.background;
    head.style.display = "flex";
    head.style.alignItems = "center";
    head.style.justifyContent = "center";

    const glyphSize = Math.round(headDiameter * 0.62);

    if ("glyph" in icon) {
      // A provider's markup, built inline: the shapes are drawn in the set's own view box and
      // carry no paint of their own, so the wrapping svg owns the color. An unknown glyph name
      // leaves the head a plain colored disc and throws nothing, as every other sprite path
      // does.
      const svgGlyph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svgGlyph.setAttribute("viewBox", `0 0 ${icons.viewBox} ${icons.viewBox}`);
      svgGlyph.setAttribute("width", `${glyphSize}px`);
      svgGlyph.setAttribute("height", `${glyphSize}px`);
      // The set states how its glyphs are painted: an outline filled draws nothing or a blob,
      // and a solid stroked doubles its weight. Its caps and joins are round, so a dot drawn as a
      // stroke a hundredth of a unit long is a dot and not nothing.
      for (const [name, value] of Object.entries(paintAttributes(glyphPaint(icons), icon.color))) {
        svgGlyph.setAttribute(name, value);
      }
      // A shape may fill with `currentColor` whatever the set's paint, the dots of a stroke set
      // for one, so the svg states the colour that keyword resolves to.
      svgGlyph.setAttribute("color", icon.color);
      // The markup is a provider's, and a host can build a provider from a source it does not
      // control. It is parsed into the shapes a glyph may hold and built node by node, so a
      // handler, a script or an element off the allowlist never reaches the page.
      const markup = icons.markup(icon.glyph);
      if (markup !== undefined) {
        appendGlyph(svgGlyph, markup);
      }
      // The turn is a CSS transform on the wrapping svg rather than an SVG `transform`
      // on its contents: the box is square and already centred in the head, so the
      // browser rotates about that centre with no translate to compute, and the
      // compiled glyph markup stays exactly as the generator emitted it.
      if (icon.rotate) {
        svgGlyph.style.transform = `rotate(${icon.rotate}deg)`;
      }
      head.appendChild(svgGlyph);
    } else {
      const glyph = document.createElement("div");
      glyph.style.width = `${glyphSize}px`;
      glyph.style.height = `${glyphSize}px`;
      glyph.style.backgroundColor = icon.color;
      const maskUrl = `url("${icon.url}")`;
      glyph.style.maskImage = maskUrl;
      glyph.style.webkitMaskImage = maskUrl;
      glyph.style.maskRepeat = "no-repeat";
      glyph.style.webkitMaskRepeat = "no-repeat";
      glyph.style.maskPosition = "center";
      glyph.style.webkitMaskPosition = "center";
      glyph.style.maskSize = "contain";
      glyph.style.webkitMaskSize = "contain";
      head.appendChild(glyph);
    }

    root.appendChild(head);
  }

  return root;
};

/**
 * profileMarkerIconKey reduces a head descriptor to a value the renderer can
 * compare, so setProfileMarker can tell "the same pin moved" from "a different pin
 * belongs here". Null (the plain white pin) is its own key rather than an absence,
 * so clearing the icon repaints too.
 */
export const profileMarkerIconKey = (icon: ProfileMarkerIcon | null): string => {
  if (!icon) {
    return "plain";
  }

  // The rotation rides the key: it changes what is painted, so two descriptors that
  // differ only by it are two different pins and the second has to repaint.
  const source = "glyph" in icon ? `glyph:${icon.glyph}@${icon.rotate ?? 0}` : `url:${icon.url}`;

  return `${source}|${icon.background}|${icon.color}`;
};
