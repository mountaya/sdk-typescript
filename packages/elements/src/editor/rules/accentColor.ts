import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";

/**
 * Reading the accent a map is drawn under as a colour its paint can take.
 *
 * MapLibre paint reads no CSS custom property, and a sprite's image id carries its colour as hex
 * digits, so the accent a host themes (`--mtya-accent`, inherited by the map's container) is
 * read once where it is drawn and handed over as `#rrggbb`.
 */

/** A six-digit hex colour, captured. */
const sixDigitHex = /^#([0-9a-f]{6})$/i;

/** A three-digit hex colour, each digit captured. */
const threeDigitHex = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;

/** An `rgb()` or `rgba()` colour as a browser computes it, its three channels captured. */
const rgbFunction = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i;

/**
 * A `color(srgb …)` a browser computes a later colour function to, its three channels captured.
 */
const srgbFunction = /^color\(\s*srgb\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)/i;

/** The largest value of one 8-bit colour channel. */
const CHANNEL_MAX = 255;

/** channelHex writes one 0 to 255 channel as two lower-case hex digits. */
const channelHex = (channel: string | number): string =>
  Math.max(0, Math.min(CHANNEL_MAX, Math.round(Number(channel))))
    .toString(16)
    .padStart(2, "0");

/**
 * hexColorOf reads a colour as `#rrggbb` in lower case: a six-digit hex as it is, a three-digit
 * one widened, and the `rgb()`, `rgba()` or `color(srgb …)` a browser computes a colour to by its
 * channels, its alpha dropped. Anything else (a keyword, `oklch()`) answers null.
 */
export const hexColorOf = (value: string): string | null => {
  const trimmed = value.trim();

  const six = sixDigitHex.exec(trimmed);
  if (six?.[1] !== undefined) {
    return `#${six[1].toLowerCase()}`;
  }

  const three = threeDigitHex.exec(trimmed);
  if (three !== null) {
    return `#${three
      .slice(1, 4)
      .map((digit) => `${digit}${digit}`)
      .join("")
      .toLowerCase()}`;
  }

  const rgb = rgbFunction.exec(trimmed);
  if (rgb?.[1] !== undefined && rgb[2] !== undefined && rgb[3] !== undefined) {
    return `#${channelHex(rgb[1])}${channelHex(rgb[2])}${channelHex(rgb[3])}`;
  }

  const srgb = srgbFunction.exec(trimmed);
  if (srgb?.[1] !== undefined && srgb[2] !== undefined && srgb[3] !== undefined) {
    const scale = (channel: string): number => Number(channel) * CHANNEL_MAX;

    return `#${channelHex(scale(srgb[1]))}${channelHex(scale(srgb[2]))}${channelHex(scale(srgb[3]))}`;
  }

  return null;
};

/**
 * paintedHexOf reads any colour a canvas can paint as `#rrggbb`, by painting one pixel with it and
 * reading the pixel back: the way a colour of a later CSS level (`oklch()`, `color-mix()`) becomes
 * channels. Null where no 2D canvas is to be had.
 */
const paintedHexOf = (value: string, document: Document): string | null => {
  const context = document.createElement("canvas").getContext("2d");
  if (context === null) {
    return null;
  }

  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;

  return `#${channelHex(r)}${channelHex(g)}${channelHex(b)}`;
};

/**
 * accentHexAt reads the accent in effect at `element` as `#rrggbb`.
 *
 * The custom property is read first, which is where a host's theme, an element root's default
 * and an inline style all land. A value written in another form is resolved once more through
 * the `color` of a hidden probe inside the element, which the browser computes to `rgb()`. A
 * property nothing declares, or one no reading resolves, is the token's default.
 */
export const accentHexAt = (element: HTMLElement): string => {
  const declared = getComputedStyle(element).getPropertyValue("--mtya-accent").trim();
  if (declared === "") {
    return DEFAULT_ACCENT;
  }

  const direct = hexColorOf(declared);
  if (direct !== null) {
    return direct;
  }

  const probe = element.ownerDocument.createElement("span");
  probe.hidden = true;
  probe.style.color = "var(--mtya-accent)";
  element.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();

  return hexColorOf(computed) ?? paintedHexOf(computed, element.ownerDocument) ?? DEFAULT_ACCENT;
};
