import { deflateSync } from "node:zlib";

import { expect, test } from "../../pageErrors.js";
import { readScreenshot } from "../../screenshotPixels.js";

/**
 * The screenshot reader, held against images written here by the PNG specification's own rules:
 * a reader that unfilters a row wrongly answers colours that are near enough to pass a loose
 * comparison and wrong enough to fail a case about the page, so each of the five row filters is
 * written and read back.
 */

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One chunk: its length, its type, its body and a checksum the reader does not read. */
const chunk = (type: string, body: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);

  return Buffer.concat([length, Buffer.from(type, "latin1"), body, Buffer.alloc(4)]);
};

const header = (width: number, height: number, colourType: number, interlace = 0): Buffer => {
  const body = Buffer.alloc(13);
  body.writeUInt32BE(width, 0);
  body.writeUInt32BE(height, 4);
  body.set([8, colourType, 0, 0, interlace], 8);

  return chunk("IHDR", body);
};

/** The Paeth predictor, as the specification states it. */
const paeth = (left: number, up: number, corner: number): number => {
  const estimate = left + up - corner;
  const distances = [left, up, corner].map((value) => Math.abs(estimate - value));
  const nearest = Math.min(...distances);

  return [left, up, corner][distances.indexOf(nearest)] ?? 0;
};

/**
 * Writes rows of pixels as a PNG, each row under the filter of its index, so an image five rows
 * tall holds every filter the format has.
 */
const pngOf = (rows: number[][][], bytesPerPixel: 3 | 4, split = false): Buffer => {
  const width = rows[0]?.length ?? 0;
  const raw = rows.map((row) => row.flat());
  const filtered = raw.map((bytes, rowIndex) => {
    const filter = rowIndex % 5;
    const above = raw[rowIndex - 1];
    const line = bytes.map((value, column) => {
      const left = column >= bytesPerPixel ? (bytes[column - bytesPerPixel] ?? 0) : 0;
      const up = above?.[column] ?? 0;
      const corner = column >= bytesPerPixel ? (above?.[column - bytesPerPixel] ?? 0) : 0;
      const predicted = [0, left, up, Math.floor((left + up) / 2), paeth(left, up, corner)][filter];

      return (value - (predicted ?? 0)) & 0xff;
    });

    return [filter, ...line];
  });
  const data = deflateSync(Buffer.from(filtered.flat()));
  // An encoder may spread the compressed stream over several chunks.
  const parts = split ? [data.subarray(0, 5), data.subarray(5)] : [data];

  return Buffer.concat([
    pngSignature,
    header(width, rows.length, bytesPerPixel === 4 ? 6 : 2),
    ...parts.map((part) => chunk("IDAT", part)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

/** An image whose every channel differs from pixel to pixel, so a wrong neighbour shows. */
const gradient = (width: number, height: number, bytesPerPixel: 3 | 4): number[][][] =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_unused, x) =>
      Array.from(
        { length: bytesPerPixel },
        (_also, channel) => (x * 37 + y * 91 + channel * 53) % 256,
      ),
    ),
  );

for (const bytesPerPixel of [3, 4] as const) {
  test(`an image of ${bytesPerPixel} bytes a pixel is read back under each of the five row filters`, () => {
    const rows = gradient(7, 10, bytesPerPixel);
    const shot = readScreenshot(pngOf(rows, bytesPerPixel));

    expect([shot.width, shot.height]).toEqual([7, 10]);
    for (const [y, row] of rows.entries()) {
      for (const [x, pixel] of row.entries()) {
        expect(shot.at(x, y), `the pixel at ${x}, ${y}`).toEqual(
          bytesPerPixel === 4 ? pixel : [...pixel, 255],
        );
      }
    }
  });
}

test("an image whose data is spread over two chunks reads as one stream", () => {
  const rows = gradient(4, 5, 4);

  expect(readScreenshot(pngOf(rows, 4, true)).at(3, 4)).toEqual(rows[4]?.[3]);
});

test("a position outside the image is refused by its coordinates", () => {
  const shot = readScreenshot(pngOf(gradient(2, 2, 4), 4));

  expect(() => shot.at(2, 0)).toThrow(RangeError);
  expect(() => shot.at(0, -1)).toThrow("(0, -1) lies outside a screenshot 2 by 2");
  expect(() => shot.at(0.5, 0)).toThrow(RangeError);
});

test("bytes that are no PNG, and a PNG in a shape the reader does not take, are refused by name", () => {
  expect(() => readScreenshot(Buffer.from("not a png at all"))).toThrow("PNG signature");

  const palette = Buffer.concat([pngSignature, header(1, 1, 3), chunk("IEND", Buffer.alloc(0))]);
  const interlaced = Buffer.concat([
    pngSignature,
    header(1, 1, 6, 1),
    chunk("IEND", Buffer.alloc(0)),
  ]);

  expect(() => readScreenshot(palette)).toThrow("colour type 3");
  expect(() => readScreenshot(interlaced)).toThrow("interlace 1");
});
