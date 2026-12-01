import { describe, expect, it, vi } from "vite-plus/test";

import type { UnitFormatOptions } from "./contract.js";
import { overlayPalette } from "./draw.js";
import {
  acquireBandBar,
  acquireCurveLayers,
  bakeCurveLayers,
  type CanvasFactory,
  type CurveRect,
  paintSummitMarker,
  traceCurvePath,
} from "./staticLayer.js";
import type { NormalizedPoint, ProfileCurve } from "./types.js";

/**
 * staticLayer bakes the elevation curve's two layers (dim "ahead" and bright "covered",
 * the dim one additionally carrying the static km axis and the summit marker) onto
 * offscreen canvases once per curve, so the per-frame graph composite blits them
 * instead of re-painting the slope-banded columns. These tests run in a node
 * environment (no document), which is itself one of the cases the bake must handle:
 * it returns null so the graph renderer falls back to painting vectorially. To
 * exercise the bake and the memo, the document global is stubbed so `typeof document`
 * reports defined, and a fake canvas factory hands back canvases with recording 2D
 * contexts (a node canvas has no real one); the un-stubbed case verifies the null
 * fallback path directly.
 */

/**
 * FakeCanvas is a minimal HTMLCanvasElement stand-in: a settable width/height, a
 * getContext that returns the recording 2D stub (or null when the test asks for the
 * "no 2D context" path), and the recorded calls and texts so a test can assert what
 * each layer painted. The cast at use narrows it to HTMLCanvasElement for the
 * factory signature.
 */
interface FakeCanvas {
  calls: string[];
  context: CanvasRenderingContext2D | null;
  getContext: () => CanvasRenderingContext2D | null;
  height: number;
  texts: string[];
  width: number;
}

/**
 * createRecordingContext returns a 2D-context stub that records the operations the
 * bake drives (the slope-banded fill: save/clip/fillRect/restore; the ridge stroke:
 * moveTo/lineTo/stroke; and the axis/summit text: fillText), so a test can assert
 * each layer painted what it should and nothing more.
 */
const createRecordingContext = (): {
  calls: string[];
  context: CanvasRenderingContext2D;
  texts: string[];
} => {
  const calls: string[] = [];
  const texts: string[] = [];
  const record =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push(name);
      if (name === "fillText" && typeof args[0] === "string") {
        texts.push(args[0]);
      }
    };

  const stub = {
    arcTo: record("arcTo"),
    beginPath: record("beginPath"),
    clip: record("clip"),
    closePath: record("closePath"),
    fill: record("fill"),
    fillRect: record("fillRect"),
    fillStyle: "" as string | CanvasGradient,
    fillText: record("fillText"),
    font: "",
    globalAlpha: 1,
    lineJoin: "round" as CanvasLineJoin,
    lineTo: record("lineTo"),
    lineWidth: 1,
    moveTo: record("moveTo"),
    restore: record("restore"),
    save: record("save"),
    stroke: record("stroke"),
    strokeStyle: "",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
  };

  return { calls, context: stub as unknown as CanvasRenderingContext2D, texts };
};

/**
 * fakeCanvasFactory builds a fresh FakeCanvas per call, each carrying its own recording
 * context, and records the canvases it produced so a test can read their dimensions,
 * count how many were baked, and inspect what each painted. `nullContext` makes every
 * canvas return null from getContext to exercise the "no 2D context" fallback.
 */
const fakeCanvasFactory = (produced: FakeCanvas[], nullContext = false): CanvasFactory => {
  return (): HTMLCanvasElement => {
    const recording = nullContext ? null : createRecordingContext();
    const canvas: FakeCanvas = {
      calls: recording?.calls ?? [],
      context: recording?.context ?? null,
      getContext: () => recording?.context ?? null,
      height: 0,
      texts: recording?.texts ?? [],
      width: 0,
    };
    produced.push(canvas);

    return canvas as unknown as HTMLCanvasElement;
  };
};

/**
 * stubDocumentWithCanvases makes `typeof document` report defined and its
 * `createElement("canvas")` hand back fresh FakeCanvas objects with recording 2D
 * contexts, so acquireCurveLayers (which bakes through the default document-backed
 * factory) runs its full bake and memo path in a node environment. Returns the array
 * of canvases produced so a test can inspect them.
 */
const stubDocumentWithCanvases = (): FakeCanvas[] => {
  const produced: FakeCanvas[] = [];
  const factory = fakeCanvasFactory(produced);
  vi.stubGlobal("document", { createElement: () => factory() });

  return produced;
};

const rect: CurveRect = { h: 108, w: 540, x: 24, y: 50 };
const format: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};
const SCALE = 1;
const SUMMIT_LABEL = "1,400 m";

/** risingCurve builds a curve with a simple rising curve so the bake has real points. */
const risingCurve = (): ProfileCurve => {
  const points: NormalizedPoint[] = Array.from({ length: 8 }, (_unused, index) => ({
    slopeDeg: 4 + index * 3,
    x: index / 7,
    y: index / 7,
  }));

  return {
    hasMultipleSegments: false,
    highPointX: 1,
    maxElevation: 1_400,
    minElevation: 1_000,
    points,
    totalAscentM: 400,
    totalKm: 12,
  };
};

describe("bakeCurveLayers", () => {
  it("returns null when no document is available (the node fallback path)", () => {
    // node has no document global, so the bake short-circuits and the graph renderer
    // paints the layers vectorially instead.
    expect(typeof document).toBe("undefined");
    expect(
      bakeCurveLayers(risingCurve(), rect, overlayPalette, format, SCALE, SUMMIT_LABEL),
    ).toBeNull();
  });

  it("bakes two sized canvases, each slope-banded with a ridge stroke", () => {
    vi.stubGlobal("document", {});
    const produced: FakeCanvas[] = [];
    const layers = bakeCurveLayers(
      risingCurve(),
      rect,
      overlayPalette,
      format,
      SCALE,
      SUMMIT_LABEL,
      fakeCanvasFactory(produced),
    );

    expect(layers).not.toBeNull();
    // Two canvases were produced (the dim layer and the bright layer), each sized to
    // the curve width and the curve height plus the stroke bleed above and the axis
    // strip below.
    expect(produced).toHaveLength(2);
    for (const canvas of produced) {
      expect(canvas.width).toBe(Math.ceil(rect.w));
      expect(canvas.height).toBeGreaterThan(rect.h + (layers?.axisStrip ?? 0));
      // The slope-banded fill: a clip to the curve area, then per-column fillRects,
      // then the ridge stroke.
      expect(canvas.calls).toContain("clip");
      expect(canvas.calls.filter((call) => call === "fillRect").length).toBeGreaterThan(2);
      expect(canvas.calls).toContain("stroke");
    }

    expect(layers?.bleed).toBeGreaterThan(0);
    expect(layers?.axisStrip).toBeGreaterThan(0);
  });

  it("paints the axis labels and the summit mark into the dim layer only", () => {
    vi.stubGlobal("document", {});
    const produced: FakeCanvas[] = [];
    bakeCurveLayers(
      risingCurve(),
      rect,
      overlayPalette,
      format,
      SCALE,
      SUMMIT_LABEL,
      fakeCanvasFactory(produced),
    );

    const [dim, bright] = produced;
    // The dim layer (blitted un-clipped across the whole curve) carries the static
    // text: the km tick labels and the summit elevation. The bright layer stays
    // curve-only so the progress clip reveals nothing but ridden curve.
    expect(dim?.texts.length ?? 0).toBeGreaterThan(0);
    expect(dim?.texts).toContain(SUMMIT_LABEL);
    expect(bright?.texts).toHaveLength(0);
  });

  it("returns null when a canvas yields no 2D context", () => {
    vi.stubGlobal("document", {});
    const produced: FakeCanvas[] = [];
    const layers = bakeCurveLayers(
      risingCurve(),
      rect,
      overlayPalette,
      format,
      SCALE,
      SUMMIT_LABEL,
      fakeCanvasFactory(produced, true),
    );

    expect(layers).toBeNull();
  });
});

describe("acquireCurveLayers memo", () => {
  it("returns null in a node environment so the renderer falls back to vector drawing", () => {
    // With no document the bake is unavailable; acquireCurveLayers returns null and
    // caches it, so the graph renderer paints through the shared painters.
    const curve = risingCurve();
    expect(acquireCurveLayers(curve, rect, overlayPalette, format, SCALE, SUMMIT_LABEL)).toBeNull();
  });

  it("bakes once per curve + rect + format and returns the same canvases on a repeat call", () => {
    stubDocumentWithCanvases();
    const curve = risingCurve();

    const first = acquireCurveLayers(curve, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);
    const second = acquireCurveLayers(curve, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);

    expect(first).not.toBeNull();
    // The same curve, rect and format reuse the cached layers: the identical
    // canvas objects.
    expect(second).toBe(first);
  });

  it("rebakes when the rect changes for the same curve", () => {
    stubDocumentWithCanvases();
    const curve = risingCurve();

    const first = acquireCurveLayers(curve, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);
    // A different rect (a resolution/aspect change moves and resizes the curve) forces
    // a rebake, so the layers are a fresh pair rather than the cached one.
    const resized = acquireCurveLayers(
      curve,
      { ...rect, w: rect.w + 40 },
      overlayPalette,
      format,
      SCALE,
      SUMMIT_LABEL,
    );

    expect(resized).not.toBe(first);
  });

  it("rebakes when the format changes for the same curve", () => {
    stubDocumentWithCanvases();
    const curve = risingCurve();

    const metric = acquireCurveLayers(curve, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);
    // An imperial export relabels the axis in miles, so the baked pixels change and
    // the memo must not serve the metric layers.
    const imperial = acquireCurveLayers(
      curve,
      rect,
      overlayPalette,
      { ...format, length: "imperial" },
      SCALE,
      SUMMIT_LABEL,
    );

    expect(imperial).not.toBe(metric);
  });

  it("keeps separate layers per curve", () => {
    stubDocumentWithCanvases();
    const curveA = risingCurve();
    const curveB = risingCurve();

    const layersA = acquireCurveLayers(curveA, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);
    const layersB = acquireCurveLayers(curveB, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);

    // Two distinct curve objects bake independently (the cache is keyed by curve
    // identity), so their layers are not shared.
    expect(layersA).not.toBe(layersB);
    // ...and each curve still returns its own cached layers on a repeat call.
    expect(acquireCurveLayers(curveA, rect, overlayPalette, format, SCALE, SUMMIT_LABEL)).toBe(
      layersA,
    );
  });
});

describe("acquireBandBar memo", () => {
  it("returns null in a node environment so the strip falls back to vector painting", () => {
    expect(acquireBandBar(risingCurve(), 500, 6, overlayPalette)).toBeNull();
  });

  it("bakes the dim and bright bars once per curve + size", () => {
    const produced = stubDocumentWithCanvases();
    const curve = risingCurve();

    const first = acquireBandBar(curve, 500, 6, overlayPalette);
    const second = acquireBandBar(curve, 500, 6, overlayPalette);

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    // One dim and one bright canvas, each slope-banded (clip and column fills) with the
    // summit tick.
    expect(produced).toHaveLength(2);
    for (const canvas of produced) {
      expect(canvas.calls).toContain("clip");
      expect(canvas.calls.filter((call) => call === "fillRect").length).toBeGreaterThan(2);
    }
  });

  it("rebakes when the bar size changes for the same curve", () => {
    stubDocumentWithCanvases();
    const curve = risingCurve();

    const first = acquireBandBar(curve, 500, 6, overlayPalette);
    const resized = acquireBandBar(curve, 640, 6, overlayPalette);

    expect(resized).not.toBe(first);
  });

  it("keeps separate bars per curve", () => {
    stubDocumentWithCanvases();
    const curveA = risingCurve();
    const curveB = risingCurve();

    const barsA = acquireBandBar(curveA, 500, 6, overlayPalette);
    const barsB = acquireBandBar(curveB, 500, 6, overlayPalette);

    expect(barsA).not.toBe(barsB);
    expect(acquireBandBar(curveA, 500, 6, overlayPalette)).toBe(barsA);
  });
});

describe("traceCurvePath", () => {
  it("traces a closed area path from the curve bottom up over every vertex", () => {
    const { calls, context } = createRecordingContext();
    const points: NormalizedPoint[] = [
      { slopeDeg: 2, x: 0, y: 0 },
      { slopeDeg: 20, x: 0.5, y: 1 },
      { slopeDeg: -5, x: 1, y: 0.2 },
    ];

    traceCurvePath(context, points, rect);

    // The path begins (moveTo), draws a line to each of the three vertices plus the two
    // closing baseline endpoints, and closes: the shared geometry both the bake and the
    // vector fallback trace.
    expect(calls[0]).toBe("beginPath");
    expect(calls.filter((call) => call === "lineTo").length).toBeGreaterThanOrEqual(points.length);
    expect(calls).toContain("closePath");
  });
});

describe("a second palette", () => {
  const night = { ...overlayPalette, accent: "#f59e0b", hairline: "rgba(0, 0, 0, 0.4)" };

  it("rebakes the curve layers, and a palette of the same colours does not", () => {
    stubDocumentWithCanvases();
    const curve = risingCurve();

    const first = acquireCurveLayers(curve, rect, overlayPalette, format, SCALE, SUMMIT_LABEL);
    const repainted = acquireCurveLayers(curve, rect, night, format, SCALE, SUMMIT_LABEL);

    expect(repainted).not.toBe(first);
    // Told apart by its colours, so a host that rebuilds its palette each frame bakes once.
    expect(acquireCurveLayers(curve, rect, { ...night }, format, SCALE, SUMMIT_LABEL)).toBe(
      repainted,
    );
  });

  it("rebakes the band bar, and a palette of the same colours does not", () => {
    stubDocumentWithCanvases();
    const curve = risingCurve();

    const first = acquireBandBar(curve, 500, 6, overlayPalette);
    const repainted = acquireBandBar(curve, 500, 6, night);

    expect(repainted).not.toBe(first);
    expect(acquireBandBar(curve, 500, 6, { ...night })).toBe(repainted);
  });
});

describe("paintSummitMarker", () => {
  it("drops its tick from the ridge at the summit, not from the top of the rectangle", () => {
    // A route with a narrow elevation band is drawn inside a padded domain, so its summit sits
    // below the rectangle's top: here at half its height.
    const rects: { height: number; y: number }[] = [];
    const texts: { text: string; y: number }[] = [];
    const { context } = createRecordingContext();
    context.fillRect = (_x: number, y: number, _width: number, height: number): void => {
      rects.push({ height, y });
    };
    context.fillText = (text: string, _x: number, y: number): void => {
      texts.push({ text, y });
    };
    const curve: ProfileCurve = {
      ...risingCurve(),
      highPointX: 0.5,
      points: [
        { slopeDeg: 2, x: 0, y: 0.4 },
        { slopeDeg: 2, x: 0.5, y: 0.5 },
        { slopeDeg: -2, x: 1, y: 0.45 },
      ],
    };

    paintSummitMarker(context, curve, rect, 0, 0, overlayPalette, SCALE, SUMMIT_LABEL);

    expect(rects).toEqual([{ height: 10, y: rect.h / 2 }]);
    expect(texts).toEqual([{ text: SUMMIT_LABEL, y: rect.h / 2 + 16 }]);
  });
});
