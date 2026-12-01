// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { loadWatermarkCanvas } from "./videoWatermark.js";
import { WATERMARK_URL } from "./watermarkMark.js";

/**
 * The mark's load, over an image double: happy-dom fetches nothing, so the double records the
 * source it was given and settles the way the case says the file does.
 */

/** Every source an image was pointed at, in order. */
let sources: string[] = [];
/** Whether the next images load or fail. */
let loads = true;

class ImageDouble {
  crossOrigin: string | null = null;
  naturalHeight = 58;
  naturalWidth = 138;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  set src(value: string) {
    sources.push(value);
    queueMicrotask(() => (loads ? this.onload?.() : this.onerror?.()));
  }
}

let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  sources = [];
  loads = true;
  vi.stubGlobal("Image", ImageDouble);
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  // The stub answers the 2D context alone, narrower than the overloads of getContext.
  HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage: () => {},
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  vi.unstubAllGlobals();
});

describe("loadWatermarkCanvas", () => {
  it("reads the mark the package holds when no file is stated, wherever the page is served", async () => {
    const canvas = await loadWatermarkCanvas(1_080);

    expect(sources).toEqual([WATERMARK_URL]);
    // A path would resolve against the host's own origin, where no mark is served.
    expect(sources[0]).toMatch(/^data:image\/svg\+xml,%3Csvg /);
    // 480 px wide at the 1080 reference, the height following the mark's own proportions.
    expect(canvas?.width).toBe(480);
    expect(canvas?.height).toBe(202);
  });

  it("reads the mark from the file a host states", async () => {
    await loadWatermarkCanvas(1_080, "https://assets.example.test/mark.svg");

    expect(sources).toEqual(["https://assets.example.test/mark.svg"]);
  });

  it("resolves null, and never rejects, when the file does not load", async () => {
    loads = false;

    expect(await loadWatermarkCanvas(1_080, "https://assets.example.test/missing.svg")).toBeNull();
  });
});
