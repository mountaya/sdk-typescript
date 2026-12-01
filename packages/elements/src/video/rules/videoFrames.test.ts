import { describe, expect, it } from "vite-plus/test";

import { flipRowsInPlace, isBufferAllBlack } from "./videoFrames.js";

describe("flipRowsInPlace", () => {
  it("swaps a buffer from bottom-up to top-down in place", () => {
    // A 1×2 RGBA image: top row red, bottom row blue. gl.readPixels returns it
    // bottom-up (blue first), so the flip must put red first.
    const width = 1;
    const height = 2;
    const red = [255, 0, 0, 255];
    const blue = [0, 0, 255, 255];
    const pixels = new Uint8Array([...blue, ...red]);
    const scratch = new Uint8Array(width * 4);

    flipRowsInPlace(pixels, width, height, scratch);

    expect([...pixels.subarray(0, 4)]).toEqual(red);
    expect([...pixels.subarray(4, 8)]).toEqual(blue);
  });

  it("leaves a single-row buffer untouched", () => {
    const pixels = new Uint8Array([1, 2, 3, 4]);
    const scratch = new Uint8Array(4);

    flipRowsInPlace(pixels, 1, 1, scratch);

    expect([...pixels]).toEqual([1, 2, 3, 4]);
  });
});

describe("isBufferAllBlack", () => {
  it("returns true for an all-zero RGB buffer regardless of alpha", () => {
    const pixels = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]);
    expect(isBufferAllBlack(pixels)).toBe(true);
  });

  it("returns false when any pixel has a non-zero color channel", () => {
    const pixels = new Uint8Array([0, 0, 0, 255, 0, 1, 0, 255]);
    expect(isBufferAllBlack(pixels)).toBe(false);
  });
});
