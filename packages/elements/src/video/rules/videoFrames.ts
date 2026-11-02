import { MountayaElementsError } from "../../errors/rules/errors.js";

/**
 * FrameCapture reads the rendered frame out of a WebGL canvas back buffer. It is
 * the single GL-touching seam in the recording pipeline: the recorder injects an
 * implementation (the real one here in production, a fake in a unit test) so the
 * orchestration can be exercised without a real GL context. `capture` reads the
 * current back buffer into the supplied row-major top-down RGBA buffer, ready to
 * blit onto a 2D canvas.
 */
export interface FrameCapture {
  /**
   * capture reads the canvas's current WebGL back buffer into `out` as top-down
   * row-major RGBA bytes (the order a 2D canvas's putImageData expects). `out`
   * must be sized width * height * 4; it is reused across frames so the caller
   * allocates it once.
   */
  capture: (out: Uint8Array, width: number, height: number) => void;
}

/**
 * flipRowsInPlace rewrites a WebGL RGBA pixel buffer from bottom-up (the order
 * gl.readPixels returns) to top-down (the order ImageData expects), swapping rows
 * in place so no second full-frame buffer is allocated per frame. `width` and
 * `height` are in pixels, so a row is width * 4 bytes. `rowScratch` is a caller-
 * owned single-row buffer (width * 4 bytes) reused across frames, so the flip
 * allocates nothing at 30/60 fps.
 */
export const flipRowsInPlace = (
  pixels: Uint8Array,
  width: number,
  height: number,
  rowScratch: Uint8Array,
): void => {
  const rowBytes = width * 4;
  const half = Math.floor(height / 2);
  for (let row = 0; row < half; row += 1) {
    const topStart = row * rowBytes;
    const bottomStart = (height - 1 - row) * rowBytes;
    // Save the top row, copy the bottom row up to the top, then write the saved
    // top row back into the bottom: a three-step swap through the one scratch row.
    rowScratch.set(pixels.subarray(topStart, topStart + rowBytes));
    pixels.copyWithin(topStart, bottomStart, bottomStart + rowBytes);
    pixels.set(rowScratch, bottomStart);
  }
};

/**
 * isBufferAllBlack reports whether every pixel in an RGBA byte buffer is black
 * (R=G=B=0), ignoring alpha so a transparent-but-rendered frame does not read as
 * black. The first-frame diagnostic uses it to catch a back buffer that captured
 * nothing, the signature of a map built without preserveDrawingBuffer.
 */
export const isBufferAllBlack = (buffer: Uint8Array): boolean => {
  for (let index = 0; index < buffer.length; index += 4) {
    if (buffer[index] !== 0 || buffer[index + 1] !== 0 || buffer[index + 2] !== 0) {
      return false;
    }
  }

  return true;
};

/**
 * createCanvasFrameCapture builds the production FrameCapture over a WebGL canvas:
 * it resolves the canvas's GL context once and, on each capture, reads the back
 * buffer with gl.readPixels (bottom-up) then flips it to top-down in place. The
 * read happens synchronously inside the recorder's render window (after the
 * frame is drawn, before the browser's present step), so preserveDrawingBuffer is
 * a belt-and-braces guard rather than the sole reason the read sees pixels. It
 * keeps its own scratch row so the flip allocates nothing per frame. It throws
 * only at construction if the canvas exposes no WebGL context (a misconfigured
 * surface), never per frame.
 *
 * @throws {MountayaElementsError} When the canvas exposes no WebGL context.
 */
export const createCanvasFrameCapture = (canvas: HTMLCanvasElement): FrameCapture => {
  const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!gl) {
    throw new MountayaElementsError(
      "Video recorder: the map canvas exposes no WebGL context to read frames from.",
    );
  }

  let scratchRow = new Uint8Array(0);

  return {
    capture: (out: Uint8Array, width: number, height: number): void => {
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);

      const rowBytes = width * 4;
      if (scratchRow.length !== rowBytes) {
        scratchRow = new Uint8Array(rowBytes);
      }

      flipRowsInPlace(out, width, height, scratchRow);
    },
  };
};
