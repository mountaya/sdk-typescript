import { inflateSync } from "node:zlib";

/**
 * Reads the pixels of a screenshot Playwright took, for a case about what the browser painted
 * where no canvas holds the frame: an SVG, a gradient, a stylesheet rule.
 *
 * A screenshot is a PNG, and Playwright publishes no reader for one. The reader here takes the
 * one shape Chromium writes, eight bits a channel, truecolour with or without alpha and no
 * interlacing, and refuses any other by name.
 */

/** One pixel as red, green, blue and alpha, each from 0 to 255. */
export type ScreenshotPixel = readonly [number, number, number, number];

/** A decoded screenshot. */
interface ScreenshotPixels {
  readonly height: number;
  readonly width: number;
  /**
   * The pixel at a position, in the screenshot's own pixels from its top-left corner.
   *
   * @throws {RangeError} When the position lies outside the screenshot.
   */
  readonly at: (x: number, y: number) => ScreenshotPixel;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The PNG colour types the reader takes, with the bytes each writes per pixel. */
const bytesPerPixelOf: ReadonlyMap<number, number> = new Map([
  [2, 3],
  [6, 4],
]);

/** The Paeth predictor of the PNG specification: the neighbour nearest to `left + up - corner`. */
const paeth = (left: number, up: number, corner: number): number => {
  const estimate = left + up - corner;
  const fromLeft = Math.abs(estimate - left);
  const fromUp = Math.abs(estimate - up);
  const fromCorner = Math.abs(estimate - corner);
  if (fromLeft <= fromUp && fromLeft <= fromCorner) {
    return left;
  }

  return fromUp <= fromCorner ? up : corner;
};

/**
 * Decodes a screenshot into its pixels.
 *
 * @param png The bytes `page.screenshot()` or `locator.screenshot()` answers.
 * @returns The screenshot's size and a reader of one pixel.
 * @throws {Error} When the bytes are no PNG, or a PNG in a shape other than eight-bit truecolour
 *   without interlacing.
 */
export const readScreenshot = (png: Buffer): ScreenshotPixels => {
  if (!PNG_SIGNATURE.every((byte, index) => png[index] === byte)) {
    throw new Error("readScreenshot: the bytes do not open with the PNG signature.");
  }

  let width = 0;
  let height = 0;
  let bytesPerPixel = 0;
  const data: Buffer[] = [];

  for (let offset = PNG_SIGNATURE.length; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, colourType, , , interlace] = body.subarray(8);
      const bytes = bytesPerPixelOf.get(colourType ?? -1);
      if (depth !== 8 || bytes === undefined || interlace !== 0) {
        throw new Error(
          `readScreenshot: a PNG of bit depth ${String(depth)}, colour type ${String(colourType)} and interlace ${String(interlace)} is not read; expected eight-bit truecolour, not interlaced.`,
        );
      }

      bytesPerPixel = bytes;
    } else if (type === "IDAT") {
      data.push(body);
    }

    // The length, the type and the checksum frame every chunk.
    offset += 12 + length;
  }

  const raw = inflateSync(Buffer.concat(data));
  const stride = width * bytesPerPixel;
  const pixels = Buffer.alloc(height * stride);

  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)] ?? 0;
    for (let column = 0; column < stride; column += 1) {
      const value = raw[row * (stride + 1) + 1 + column] ?? 0;
      const left =
        column >= bytesPerPixel ? (pixels[row * stride + column - bytesPerPixel] ?? 0) : 0;
      const up = row > 0 ? (pixels[(row - 1) * stride + column] ?? 0) : 0;
      const corner =
        row > 0 && column >= bytesPerPixel
          ? (pixels[(row - 1) * stride + column - bytesPerPixel] ?? 0)
          : 0;
      const predicted =
        filter === 1
          ? left
          : filter === 2
            ? up
            : filter === 3
              ? Math.floor((left + up) / 2)
              : filter === 4
                ? paeth(left, up, corner)
                : 0;
      pixels[row * stride + column] = (value + predicted) & 0xff;
    }
  }

  return {
    at: (x, y) => {
      if (
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= width ||
        y >= height
      ) {
        throw new RangeError(
          `readScreenshot: (${String(x)}, ${String(y)}) lies outside a screenshot ${String(width)} by ${String(height)}.`,
        );
      }

      const start = y * stride + x * bytesPerPixel;

      return [
        pixels[start] ?? 0,
        pixels[start + 1] ?? 0,
        pixels[start + 2] ?? 0,
        bytesPerPixel === 4 ? (pixels[start + 3] ?? 0) : 255,
      ];
    },
    height,
    width,
  };
};
