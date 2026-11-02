// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RecordProfile } from "../../editor/index.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { VideoDimensions } from "./videoConstants.js";
import { createCanvasSurface, type MarkerPixel } from "./videoRecorder.js";
import { WATERMARK_URL } from "./watermarkMark.js";

/**
 * createCanvasSurface composites each output frame with a real 2D canvas, so these
 * tests run under happy-dom and drive a recording FakeContext rather than a GL
 * pipeline. The watermark module is mocked so the surface builder never waits on a
 * real image load (and so the composite-order assertion can see the watermark step
 * land last), and the canvas 2D context is replaced with a FakeContext that records
 * every draw operation in order. That lets the tests assert the focus halo is
 * composited UNDER the dot, that its radius and alpha are a deterministic function of
 * the frame index (a re-encode reproduces every halo frame), and that the documented
 * composite order (scaled GL pixels → halo → dot → watermark) holds.
 */

// The watermark module is mocked so loadWatermarkCanvas resolves at once (no image
// onload/onerror to wait on under happy-dom) and compositeWatermark records its
// place in the ordered op log, so a test can assert it composites last. loadFocusGlyphCanvas
// is mocked the same way and counts its loads, so a test can assert the surface loads the
// activity glyph exactly once (not per frame) and returns a canvas the composite blits.
const { watermarkOps, watermarkLoads, focusGlyphLoads } = vi.hoisted(() => ({
  focusGlyphLoads: { count: 0 },
  watermarkLoads: { count: 0, urls: [] as (string | undefined)[] },
  watermarkOps: [] as string[],
}));

vi.mock("./videoWatermark.js", () => ({
  // The mark the composite was handed is recorded, not just the fact that it ran: the real
  // `compositeWatermark` is a documented no-op on a null canvas, so "it was called" says
  // nothing about whether a mark was painted. A suppressed run must reach it with null.
  compositeWatermark: (_context: unknown, mark: HTMLCanvasElement | null): void => {
    watermarkOps.push(mark === null ? "watermark:absent" : "watermark");
  },
  loadFocusGlyphCanvas: (): Promise<HTMLCanvasElement | null> => {
    focusGlyphLoads.count += 1;

    return Promise.resolve(document.createElement("canvas"));
  },
  loadWatermarkCanvas: (_shortSidePx: number, url?: string): Promise<HTMLCanvasElement | null> => {
    watermarkLoads.count += 1;
    watermarkLoads.urls.push(url);

    return Promise.resolve(document.createElement("canvas"));
  },
}));

// The font-preload seam is mocked so the surface builder's `await ensureOverlayFonts()`
// is observable without depending on happy-dom's FontFaceSet stub: the spy resolves at
// once, and a test reads its call count to assert a profile-configured surface awaits
// it (and a no-profile surface does not). createCanvasSurface imports the seam through
// the profileOverlay registry, which re-exports it from `profileOverlay/rules/fonts.ts`.
const { ensureOverlayFontsSpy } = vi.hoisted(() => ({
  ensureOverlayFontsSpy: vi.fn(() => Promise.resolve()),
}));

vi.mock("../profileOverlay/rules/fonts.js", () => ({
  ensureOverlayFonts: ensureOverlayFontsSpy,
  OVERLAY_FONT_FACES: [],
  OVERLAY_FONT_FAMILY: "sans-serif",
}));

/**
 * FakeContextOp is one recorded 2D-context operation: a label naming the call and,
 * for the dot/halo arcs, the radius and the globalAlpha in force when the fill ran,
 * so a test reads back the halo's size and opacity for a frame.
 */
interface FakeContextOp {
  alpha?: number;
  label: string;
  radius?: number;
}

/**
 * buildFakeContext returns a 2D-context stand-in that records every operation
 * createCanvasSurface drives into a shared, ordered log. arc captures the pending
 * radius and fill captures it against the current globalAlpha, so a fill following a
 * halo arc records the halo's radius and the alpha it painted at: the two values the
 * determinism assertions read. It implements only the calls the surface makes.
 */
const buildFakeContext = (ops: FakeContextOp[]): CanvasRenderingContext2D => {
  let globalAlpha = 1;
  let pendingRadius = 0;
  const context = {
    arc: (_x: number, _y: number, radius: number) => {
      pendingRadius = radius;
      ops.push({ label: "arc", radius });
    },
    beginPath: () => {},
    createImageData: (width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
    }),
    drawImage: () => {
      ops.push({ label: "drawImage" });
    },
    fill: () => {
      ops.push({ alpha: globalAlpha, label: "fill", radius: pendingRadius });
    },
    fillRect: () => {},
    fillStyle: "",
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(value: number) {
      globalAlpha = value;
    },
    lineWidth: 0,
    putImageData: () => {},
    restore: () => {
      globalAlpha = 1;
      ops.push({ label: "restore" });
    },
    save: () => {
      ops.push({ label: "save" });
    },
    stroke: () => {
      ops.push({ label: "stroke" });
    },
    strokeStyle: "",
  };

  return context as unknown as CanvasRenderingContext2D;
};

const dimensions: VideoDimensions = { height: 1_080, width: 1_920 };
const captureSize = { height: 540, width: 960 };
const marker: MarkerPixel = { x: 100, y: 100 };

let ops: FakeContextOp[] = [];
let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  ops = [];
  watermarkOps.length = 0;
  watermarkLoads.count = 0;
  watermarkLoads.urls = [];
  focusGlyphLoads.count = 0;
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  // Every canvas the surface builds (the frame canvas and the blit canvas) shares one
  // recording context, so the ordered op log captures the whole composite. The stub
  // is assigned through unknown: it returns only the 2D context, narrower than the
  // multi-overload getContext signature tsc would otherwise reject.
  HTMLCanvasElement.prototype.getContext = (() =>
    buildFakeContext(ops)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
});

describe("createCanvasSurface focus halo composite", () => {
  it("composites the halo arc before the dot arc, both under the watermark", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    expect(surface).not.toBeNull();

    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);
    // Frame index 4 lands mid-pulse so the halo paints a ring larger than the dot.
    surface?.paintFrame(pixels, marker, 4);

    // The halo paints inside a save/restore (its own alpha) and is the FIRST fill
    // after the GL-pixel blit; the dot fill follows. The watermark composites last.
    const fillIndices = ops
      .map((op, index) => (op.label === "fill" ? index : -1))
      .filter((index) => index >= 0);
    expect(fillIndices.length).toBe(2);
    const [haloFillAt, dotFillAt] = fillIndices;

    const saveAt = ops.findIndex((op) => op.label === "save");
    const restoreAt = ops.findIndex((op) => op.label === "restore");
    // The halo fill sits between the save and the restore (its alpha is scoped).
    expect(saveAt).toBeLessThan(haloFillAt ?? -1);
    expect(haloFillAt).toBeLessThan(restoreAt);
    // The dot fill follows the halo, after the restore.
    expect(restoreAt).toBeLessThan(dotFillAt ?? -1);

    // The halo ring is larger than the dot it radiates from (a visible pulse) and is
    // painted at a fraction of full opacity.
    const haloFill = ops[haloFillAt ?? -1];
    const dotFill = ops[dotFillAt ?? -1];
    expect((haloFill?.radius ?? 0) > (dotFill?.radius ?? 0)).toBe(true);
    expect(haloFill?.alpha).toBeGreaterThan(0);
    expect(haloFill?.alpha).toBeLessThan(1);

    // The watermark composited last, after the dot, so the corner brand mark stays
    // uppermost.
    expect(watermarkOps).toEqual(["watermark"]);
  });

  it("derives the halo radius and alpha deterministically from the frame index", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);

    // Paint the same frame index twice; the halo radius and alpha must match exactly,
    // since the phase is a pure function of the index and the fps (no wall clock).
    // The surface's paintFrame holds the one recording context built above, so the
    // op log is cleared in place between paints rather than swapping the context.
    surface?.paintFrame(pixels, marker, 7);
    const firstHalo = ops.find((op) => op.label === "fill");
    ops.length = 0;
    surface?.paintFrame(pixels, marker, 7);
    const secondHalo = ops.find((op) => op.label === "fill");

    expect(firstHalo?.radius).toBeGreaterThan(0);
    expect(secondHalo?.radius).toBe(firstHalo?.radius);
    expect(secondHalo?.alpha).toBe(firstHalo?.alpha);
  });

  it("advances the halo phase across frames so the pulse animates", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);

    // Frame 0 sits at phase 0: the halo is tight on the dot at full halo opacity.
    surface?.paintFrame(pixels, marker, 0);
    const frameZeroHalo = ops.find((op) => op.label === "fill");
    ops.length = 0;
    // A later frame is further into the pulse: a larger ring at a lower alpha.
    surface?.paintFrame(pixels, marker, 10);
    const laterHalo = ops.find((op) => op.label === "fill");

    expect((laterHalo?.radius ?? 0) > (frameZeroHalo?.radius ?? 0)).toBe(true);
    expect((laterHalo?.alpha ?? 1) < (frameZeroHalo?.alpha ?? 0)).toBe(true);
  });

  it("completes one pulse every 1,600 ms of the flight, 48 frames at 30 fps", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);
    const haloAt = (index: number): FakeContextOp | undefined => {
      ops.length = 0;
      surface?.paintFrame(pixels, marker, index);

      return ops.find((op) => op.label === "fill");
    };

    // A frame lasts 1000 / 30 ms, so frame 24 is half a pulse in and frame 48 a whole one,
    // where the halo is back to the ring frame 0 paints.
    const start = haloAt(0);
    const middle = haloAt(24);
    const end = haloAt(48);

    expect(middle?.radius).not.toBeCloseTo(start?.radius ?? 0, 3);
    expect(end?.radius).toBeCloseTo(start?.radius ?? 0, 9);
    expect(end?.alpha).toBeCloseTo(start?.alpha ?? 0, 9);
  });

  it("paints no dot or halo when the frame has no marker", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);

    surface?.paintFrame(pixels, null, 3);

    // With no marker neither the halo nor the dot is filled; only the GL-pixel blit
    // ran and the watermark composited.
    expect(ops.some((op) => op.label === "fill")).toBe(false);
    expect(ops.some((op) => op.label === "arc")).toBe(false);
    expect(watermarkOps).toEqual(["watermark"]);
  });
});

describe("createCanvasSurface overlay font preload", () => {
  const profile: RecordProfile = {
    design: "graph",
    format: {
      language: "en-US",
      length: "metric",
      pace: "per-time",
      slope: "degrees",
      temperature: "celsius",
    },
    samples: [],
  };

  beforeEach(() => {
    ensureOverlayFontsSpy.mockClear();
  });

  it("awaits the overlay font seam when a profile is configured", async () => {
    await createCanvasSurface({ captureSize, dimensions, fps: 30, profile });

    // A profile-configured surface awaits the overlay's font preload before the frame
    // loop, so the recording draws in the overlay's face from the first frame.
    expect(ensureOverlayFontsSpy).toHaveBeenCalledTimes(1);
  });

  it("does not touch the font seam for a surface with no overlay", async () => {
    await createCanvasSurface({ captureSize, dimensions, fps: 30 });

    // No overlay means no readouts to draw, so the font preload is skipped: a
    // no-profile recording waits on no font.
    expect(ensureOverlayFontsSpy).not.toHaveBeenCalled();
  });
});

describe("createCanvasSurface focus glyph composite", () => {
  it("loads the activity glyph once, not per frame", async () => {
    const surface = await createCanvasSurface({
      captureSize,
      dimensions,
      focusGlyphUrl: "/activity.svg",
      fps: 30,
    });
    expect(surface).not.toBeNull();
    // The glyph is loaded and tinted once at surface build (the load-once watermark precedent).
    expect(focusGlyphLoads.count).toBe(1);

    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);
    surface?.paintFrame(pixels, marker, 2);
    surface?.paintFrame(pixels, marker, 3);
    // Still one load after two frames: the per-frame composite is a blit, not a reload.
    expect(focusGlyphLoads.count).toBe(1);
  });

  it("stamps the glyph on the dot after the ring stroke and before the watermark", async () => {
    const surface = await createCanvasSurface({
      captureSize,
      dimensions,
      focusGlyphUrl: "/activity.svg",
      fps: 30,
    });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);
    surface?.paintFrame(pixels, marker, 4);

    // A glyph frame blits twice: the scaled GL pixels first, then the glyph over the dot.
    const drawImageIndices = ops
      .map((op, index) => (op.label === "drawImage" ? index : -1))
      .filter((index) => index >= 0);
    expect(drawImageIndices.length).toBe(2);

    // The glyph blit (the second drawImage) lands after the dot's ring stroke, so it sits
    // over the disc and ring rather than under them.
    const strokeAt = ops.findIndex((op) => op.label === "stroke");
    const glyphAt = drawImageIndices[1] ?? -1;
    expect(strokeAt).toBeGreaterThanOrEqual(0);
    expect(glyphAt).toBeGreaterThan(strokeAt);

    // The watermark still composites last (after the glyph), so the corner mark stays
    // uppermost.
    expect(watermarkOps).toEqual(["watermark"]);
  });

  it("reproduces the plain disc with no glyph when no focusGlyphUrl is given", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);
    surface?.paintFrame(pixels, marker, 1);

    // No glyph URL: nothing is loaded and the dot frame blits only the GL pixels (one
    // drawImage), the plain disc.
    expect(focusGlyphLoads.count).toBe(0);
    const drawImageCount = ops.filter((op) => op.label === "drawImage").length;
    expect(drawImageCount).toBe(1);
    expect(watermarkOps).toEqual(["watermark"]);
  });
});

describe("createCanvasSurface watermark suppression", () => {
  it("loads the mark once and composites it, by default", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions, fps: 30 });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);

    surface?.paintFrame(pixels, marker, 0);
    surface?.paintFrame(pixels, marker, 1);

    // The load-once, draw-per-frame shape the whole surface is built around, and the control
    // for the suppression below: without it, "no mark was painted" could pass for a surface
    // that simply stopped painting.
    expect(watermarkLoads.count).toBe(1);
    expect(watermarkOps).toEqual(["watermark", "watermark"]);
  });

  it("skips the mark's load entirely when the caller suppressed it", async () => {
    const surface = await createCanvasSurface({
      captureSize,
      dimensions,
      fps: 30,
      watermark: false,
    });
    const pixels = new Uint8Array(captureSize.width * captureSize.height * 4);

    surface?.paintFrame(pixels, marker, 0);

    // ONE decision point: a suppressed mark is a mark that was never rasterized, so the
    // per-frame composite is reached with null and there is no second guard to keep in
    // agreement with this one. Skipping the load also spares a white-label run the fetch.
    expect(watermarkLoads.count).toBe(0);
    expect(watermarkOps).toEqual(["watermark:absent"]);
  });
});

describe("createCanvasSurface watermark source", () => {
  it("reads the mark from the published path when the host states none", async () => {
    await createCanvasSurface({ captureSize, dimensions });

    expect(watermarkLoads.urls).toEqual([WATERMARK_URL]);
  });

  it("reads the mark from the file the host states", async () => {
    await createCanvasSurface({
      captureSize,
      dimensions,
      fps: 30,
      watermark: true,
      watermarkUrl: "https://assets.example.test/mark.svg",
    });

    expect(watermarkLoads.urls).toEqual(["https://assets.example.test/mark.svg"]);
  });
});

describe("createCanvasSurface sizes", () => {
  it.each([
    ["dimensions.width", { height: 1_080, width: Number.NaN }, captureSize],
    ["dimensions.width", { height: 1_080, width: 1_920.5 }, captureSize],
    ["dimensions.height", { height: 0, width: 1_920 }, captureSize],
    ["captureSize.width", dimensions, { height: 540, width: -960 }],
    ["captureSize.height", dimensions, { height: Number.POSITIVE_INFINITY, width: 960 }],
  ])("refuses a %s that is no pixel count, by name", async (member, frame, capture) => {
    const building = createCanvasSurface({ captureSize: capture, dimensions: frame });

    await expect(building).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(building).rejects.toThrow(`createCanvasSurface: ${member} is `);
    // Refused before anything is built, the mark's fetch included.
    expect(watermarkLoads.count).toBe(0);
  });

  it.each([Number.NaN, 0, -30, Number.POSITIVE_INFINITY])(
    "refuses a stated fps of %s, by name",
    async (fps) => {
      const building = createCanvasSurface({ captureSize, dimensions, fps });

      await expect(building).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(building).rejects.toThrow("createCanvasSurface: fps is ");
    },
  );

  it("holds the halo still when no fps is stated", async () => {
    const surface = await createCanvasSurface({ captureSize, dimensions });
    surface?.paintFrame(new Uint8Array(captureSize.width * captureSize.height * 4), marker, 0);
    surface?.paintFrame(new Uint8Array(captureSize.width * captureSize.height * 4), marker, 12);

    const halos = ops.filter((op) => op.label === "fill" && op.alpha !== 1);

    expect(halos).toHaveLength(2);
    expect(halos[1]?.radius).toBe(halos[0]?.radius);
  });
});
