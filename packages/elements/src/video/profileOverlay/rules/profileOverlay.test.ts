import { describe, expect, it } from "vite-plus/test";

import type { ProfileSample } from "../../../camera/rules/profileSamples.js";
import type { UnitFormatOptions } from "../../../profile/index.js";
import { profileDomain } from "../../../profile/rules/scale.js";
import type { VideoDimensions } from "../../rules/videoConstants.js";
import { buildProfileCurve } from "./curve.js";
import { overlayScale } from "./draw.js";
import { profileOverlayDesigns } from "./registry.js";
import type { ProfileCurve } from "./types.js";

/**
 * The renderers are pure Canvas2D, so a hand-rolled fake context (no DOM, node
 * environment) records the draw calls a real 2D context would receive. Each design is
 * driven over a few samples (full, then degraded: no elevation, ascent, surface,
 * speed, or segment name), and the assertions check that it draws (a panel fill plus
 * readout text) without throwing on any field being null, that an absent field prints
 * no "null"/"NaN" placeholder, that the micro-labels render uppercase, that the
 * progress-dimmed curve makes its two passes (a clip between the ahead and covered
 * layers), and that every drawn coordinate lands inside the frame across the full
 * span of output aspects and resolutions (720p up to 2160p, portrait/landscape/
 * square). In a node environment `document` is undefined, so the graph draws its curve
 * vectorially rather than blitting a baked layer: the same pixels, exercised here.
 */

/**
 * Vec2 is a recorded coordinate (a fill rect's corner, a text baseline, an arc center,
 * a path vertex, a blit origin), collected so a per-aspect test can assert nothing was
 * drawn outside the frame.
 */
interface Vec2 {
  x: number;
  y: number;
}

/**
 * FakeContext records every draw call and the coordinates the renderers pass, plus the
 * fillText strings and a flag for whether a clip ran. It implements only the subset of
 * CanvasRenderingContext2D the overlay touches; the cast at construction narrows it to
 * the full type for the renderer signature, which never reaches the unimplemented
 * members. createLinearGradient returns a minimal gradient stub (the area fills set one
 * as fillStyle), letterSpacing is a settable string (the micro-labels write it), and
 * clip/rect/drawImage are recorded so the curve's two-pass reveal and any blit are
 * observable.
 */
interface FakeContext {
  calls: string[];
  context: CanvasRenderingContext2D;
  coordinates: Vec2[];
  fillTexts: string[];
}

/**
 * createFakeContext builds a recording 2D-context stub. measureText returns a width
 * proportional to the string length so the renderers' left-to-right layout and
 * measure-and-trim math run on real numbers; every method pushes its name into `calls`
 * (and every fillText its string into `fillTexts`) and every positional call records
 * its coordinate(s) into `coordinates`, so a test can assert a design drew the panel
 * and readouts, that no readout printed a placeholder, that the curve clipped between
 * its two passes, and that every coordinate stayed inside the frame.
 */
const createFakeContext = (): FakeContext => {
  const calls: string[] = [];
  const fillTexts: string[] = [];
  const coordinates: Vec2[] = [];

  const record =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push(name);

      // Capture the leading numeric coordinate pair the positional ops carry, so the
      // per-aspect bounds test can verify nothing drew outside the frame. fillText's
      // coords are args[1]/args[2] (text first); the path/arc/rect ops lead with x/y;
      // drawImage's destination origin is args[1]/args[2] (the image first).
      if (name === "fillText" && typeof args[0] === "string") {
        fillTexts.push(args[0]);
        if (typeof args[1] === "number" && typeof args[2] === "number") {
          coordinates.push({ x: args[1], y: args[2] });
        }

        return;
      }

      if (name === "drawImage") {
        if (typeof args[1] === "number" && typeof args[2] === "number") {
          coordinates.push({ x: args[1], y: args[2] });
        }

        return;
      }

      if (typeof args[0] === "number" && typeof args[1] === "number") {
        coordinates.push({ x: args[0], y: args[1] });
      }
    };

  const stub = {
    arc: record("arc"),
    arcTo: record("arcTo"),
    beginPath: record("beginPath"),
    clip: record("clip"),
    closePath: record("closePath"),
    createLinearGradient: () => ({ addColorStop: (): void => {} }),
    drawImage: record("drawImage"),
    fill: record("fill"),
    fillRect: record("fillRect"),
    fillStyle: "" as string | CanvasGradient,
    fillText: record("fillText"),
    font: "",
    letterSpacing: "0px",
    lineJoin: "round" as CanvasLineJoin,
    lineTo: record("lineTo"),
    lineWidth: 1,
    measureText: (text: string) => ({ width: text.length * 8 }) as TextMetrics,
    moveTo: record("moveTo"),
    rect: record("rect"),
    restore: record("restore"),
    save: record("save"),
    stroke: record("stroke"),
    strokeStyle: "",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
  };

  return {
    calls,
    context: stub as unknown as CanvasRenderingContext2D,
    coordinates,
    fillTexts,
  };
};

const dims: VideoDimensions = { height: 1_920, width: 1_080 };

const format: UnitFormatOptions = {
  language: "en-US",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * makeSamples builds `count` rising-elevation samples spanning the full progress
 * range, each carrying a slope, a surface, a way type, a speed, a running ascent, and
 * one of two segment names so the curve reports multiple segments and the readout
 * exercises every channel.
 */
const makeSamples = (count: number): ProfileSample[] =>
  Array.from({ length: count }, (_unused, index) => {
    const progress = count > 1 ? index / (count - 1) : 0;

    return {
      ascentM: index * 50,
      climbAvgGradePercent: null,
      climbCategory: null,
      climbEndKm: null,
      distanceKm: progress * 12,
      elevation: 800 + index * 50,
      progress,
      segmentName: index < count / 2 ? "Approach" : "Summit push",
      slopeDeg: 6 + index * 4,
      speed: 1.4 + index * 0.2,
      surface: "asphalt",
      waytype: "track grade2",
    } satisfies ProfileSample;
  });

/**
 * climbSample is a full sample sitting on a categorized climb: the Cat 2 badge,
 * its average grade, and a summit 2.5 km ahead, the frame the climb-badge and
 * "to summit" assertions read.
 */
const climbSample: ProfileSample = {
  ascentM: 620,
  climbAvgGradePercent: 7.4,
  climbCategory: "2",
  climbEndKm: 9,
  distanceKm: 6.5,
  elevation: 1_450,
  progress: 0.54,
  segmentName: "Summit push",
  slopeDeg: 8,
  speed: 1.2,
  surface: "asphalt",
  waytype: "track grade2",
};

/**
 * A degraded sample: a 2D route point with no elevation, no ascent, no slope, no
 * surface, no way type, no speed, no segment name, and no climb, every nullable
 * channel absent. The renderers must drop each affected piece and still draw the
 * panel.
 */
const bareSample: ProfileSample = {
  ascentM: null,
  climbAvgGradePercent: null,
  climbCategory: null,
  climbEndKm: null,
  distanceKm: 3.5,
  elevation: null,
  progress: 0.4,
  segmentName: null,
  slopeDeg: null,
  speed: null,
  surface: null,
  waytype: null,
};

describe("buildProfileCurve", () => {
  it("derives a sane elevation band and normalized points from rising samples", () => {
    const curve = buildProfileCurve(makeSamples(6));

    expect(curve.minElevation).toBe(800);
    expect(curve.maxElevation).toBe(1_050);
    expect(curve.points).toHaveLength(6);
    // Normalized y runs 0 at the minimum elevation to 1 at the maximum.
    expect(curve.points[0]?.y).toBeCloseTo(0);
    expect(curve.points[curve.points.length - 1]?.y).toBeCloseTo(1);
    // x tracks each sample's progress across the flight.
    expect(curve.points[0]?.x).toBeCloseTo(0);
    expect(curve.points[curve.points.length - 1]?.x).toBeCloseTo(1);
    expect(curve.hasMultipleSegments).toBe(true);
  });

  it("reports the flight's distance extent as the largest sample distance", () => {
    // The samples rise to distanceKm 12 (progress 1 × 12), so totalKm is 12.
    expect(buildProfileCurve(makeSamples(6)).totalKm).toBeCloseTo(12);
  });

  it("returns a null distance extent for an empty sample set", () => {
    expect(buildProfileCurve([]).totalKm).toBeNull();
  });

  it("keeps the distance extent even when no sample carries elevation", () => {
    // A 2D route has no elevation curve but still advances in distance, so the band's
    // "TO GO" readout must still resolve from totalKm.
    const curve = buildProfileCurve([
      { ...bareSample, distanceKm: 0, progress: 0 },
      { ...bareSample, distanceKm: 8.2, progress: 1 },
    ]);

    expect(curve.points).toHaveLength(0);
    expect(curve.minElevation).toBeNull();
    expect(curve.totalKm).toBeCloseTo(8.2);
  });

  it("returns an empty curve with null bounds when no sample carries elevation", () => {
    const curve = buildProfileCurve([bareSample, { ...bareSample, progress: 0.8 }]);

    expect(curve.points).toHaveLength(0);
    expect(curve.minElevation).toBeNull();
    expect(curve.maxElevation).toBeNull();
    expect(curve.hasMultipleSegments).toBe(false);
  });

  it("pins a flat route's vertices to the mid-line rather than dividing by zero", () => {
    const flat = makeSamples(4).map((sample) => ({ ...sample, elevation: 1_000 }));
    const curve = buildProfileCurve(flat);

    expect(curve.minElevation).toBe(1_000);
    expect(curve.maxElevation).toBe(1_000);
    for (const point of curve.points) {
      expect(point.y).toBeCloseTo(0.5);
    }
  });

  /**
   * The curve is normalized against the published elevation domain, not against the band
   * its own samples measured. That is the same policy the studio's profile panel draws
   * with, so the burned-in frame and the panel show a route the same shape, and since it
   * is a policy, it is asserted against the function that owns it rather than against
   * numbers copied out of it, which would pass a domain change on either side.
   */
  describe("normalizes against the published elevation domain", () => {
    const domainFor = (min: number, max: number) =>
      profileDomain({
        hasElevation: true,
        maxElevation: max,
        minElevation: min,
        points: [],
        totalDistance: 0,
      });

    /** yFor projects an elevation exactly as the curve builder does, from the domain. */
    const yFor = (elevation: number, min: number, max: number): number => {
      const domain = domainFor(min, max);

      return (elevation - domain.min) / (domain.max - domain.min);
    };

    it("draws an alpine route against the domain its band rounds out to", () => {
      // 800 m to 1,050 m: a 250 m band, wide enough to need no padding, whose ends already
      // sit on the fifty-meter step the domain rounds to.
      const samples = makeSamples(6);
      const curve = buildProfileCurve(samples);

      expect(domainFor(800, 1_050)).toEqual({ max: 1_050, min: 800 });
      expect(curve.points.map((point) => point.y)).toEqual(
        samples.map((sample) => yFor(sample.elevation as number, 800, 1_050)),
      );
    });

    it("gives a narrow band the domain's breathing room rather than filling the plot", () => {
      // A 6 m rise over the whole flight. Against its own band every vertex would spread
      // across the full height and a stroll would draw like an ascent; against the domain
      // the padding floor keeps it flat, which is what it is.
      const samples = makeSamples(5).map((sample, index) => ({
        ...sample,
        elevation: 1_200 + index * 1.5,
      }));
      const curve = buildProfileCurve(samples);

      expect(curve.minElevation).toBe(1_200);
      expect(curve.maxElevation).toBe(1_206);
      expect(curve.points.map((point) => point.y)).toEqual(
        samples.map((sample) => yFor(sample.elevation as number, 1_200, 1_206)),
      );
      // The whole curve occupies a narrow strip near the middle instead of the full height.
      const ys = curve.points.map((point) => point.y);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.2);
      for (const y of ys) {
        expect(y).toBeGreaterThan(0.3);
        expect(y).toBeLessThan(0.7);
      }
    });

    it("keeps every vertex inside the plot for a below-sea-level band", () => {
      // A domain that straddles zero rounds outward in both directions, so the vertices
      // stay in the unit square rather than clamping or running off the top.
      const samples = makeSamples(4).map((sample, index) => ({
        ...sample,
        elevation: -410 + index * 130,
      }));
      const curve = buildProfileCurve(samples);

      expect(curve.minElevation).toBe(-410);
      expect(curve.maxElevation).toBe(-20);
      for (const point of curve.points) {
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeLessThanOrEqual(1);
      }
      expect(curve.points.map((point) => point.y)).toEqual(
        samples.map((sample) => yFor(sample.elevation as number, -410, -20)),
      );
    });

    it("centres a flat route on the mid-line through the padded domain", () => {
      // The padding is applied evenly around a zero-span band, so the one elevation lands
      // at the middle of the drawn range rather than on its floor.
      const flat = makeSamples(4).map((sample) => ({ ...sample, elevation: 1_000 }));

      expect(yFor(1_000, 1_000, 1_000)).toBeCloseTo(0.5, 10);
      for (const point of buildProfileCurve(flat).points) {
        expect(point.y).toBeCloseTo(0.5, 10);
      }
    });

    it("reports the band the route reached, not the range it is drawn against", () => {
      // The readout states a measurement. A padded domain is a drawing choice, and a D+
      // strip that stated it would be reporting an altitude the route never touched.
      const samples = makeSamples(5).map((sample, index) => ({
        ...sample,
        elevation: 1_200 + index * 1.5,
      }));
      const curve = buildProfileCurve(samples);
      const domain = domainFor(1_200, 1_206);

      expect(curve.minElevation).toBe(1_200);
      expect(curve.maxElevation).toBe(1_206);
      expect(domain.min).toBeLessThan(1_200);
      expect(domain.max).toBeGreaterThan(1_206);
    });

    it("leaves a route with no elevation without a curve to normalize", () => {
      // The published domain has a nominal branch for a series with no elevation; the
      // overlay never reaches it, because a flight with nothing to plot returns before
      // the domain is asked for and the readout band draws alone.
      const curve = buildProfileCurve([bareSample, { ...bareSample, progress: 0.8 }]);

      expect(curve.points).toEqual([]);
      expect(curve.minElevation).toBeNull();
      expect(curve.maxElevation).toBeNull();
    });
  });

  it("reports a single segment when every sample shares one name", () => {
    const single = makeSamples(4).map((sample) => ({ ...sample, segmentName: "Loop" }));

    expect(buildProfileCurve(single).hasMultipleSegments).toBe(false);
  });

  it("handles an empty sample set without throwing", () => {
    const curve = buildProfileCurve([]);

    expect(curve.points).toHaveLength(0);
    expect(curve.minElevation).toBeNull();
  });
});

describe("profile overlay designs", () => {
  const designs = Object.keys(profileOverlayDesigns) as (keyof typeof profileOverlayDesigns)[];

  it("registers the graph, strip, and minimal designs", () => {
    expect(designs.sort()).toEqual(["graph", "minimal", "strip"]);
  });

  for (const design of designs) {
    const renderer = profileOverlayDesigns[design];

    it(`${design} badges a categorized climb and never badges off one`, () => {
      // On a climb every design draws the roadbook badge ("CAT 2 · 7.4%"); off a
      // climb (the plain samples) no text mentions a category at all.
      const curve = buildProfileCurve(makeSamples(8));
      const onClimb = createFakeContext();
      renderer(onClimb.context, climbSample, curve, dims, format);
      expect(onClimb.fillTexts.some((text) => text.includes("CAT 2"))).toBe(true);

      const offClimb = createFakeContext();
      renderer(offClimb.context, makeSamples(8)[3] ?? bareSample, curve, dims, format);
      expect(offClimb.fillTexts.some((text) => text.includes("CAT"))).toBe(false);
      expect(offClimb.fillTexts.some((text) => text.includes("HC"))).toBe(false);
    });

    it(`${design} localizes its micro labels through the video language`, () => {
      // A French export burns French labels into the frames: the video-scoped
      // language, not the app UI language. "PENTE" is the French gradient label
      // (graph, strip); "RESTANT" the remaining-distance label (all designs;
      // minimal's only label).
      const curve = buildProfileCurve(makeSamples(8));
      const fake = createFakeContext();
      const frFormat: UnitFormatOptions = { ...format, language: "fr" };

      renderer(fake.context, makeSamples(8)[3] ?? bareSample, curve, dims, frFormat);

      expect(
        fake.fillTexts.some((text) => text.includes("PENTE") || text.includes("RESTANT")),
      ).toBe(true);
      expect(fake.fillTexts.some((text) => text === "GRADIENT" || text.includes("TO GO"))).toBe(
        false,
      );
    });
  }

  for (const design of designs) {
    const renderer = profileOverlayDesigns[design];

    it(`${design} draws a panel and readouts for a full sample without throwing`, () => {
      const samples = makeSamples(8);
      const curve = buildProfileCurve(samples);
      const sample = samples[3] ?? bareSample;
      const fake = createFakeContext();

      expect(() => renderer(fake.context, sample, curve, dims, format)).not.toThrow();

      // The panel (a filled rounded-rect path) and at least one readout label were
      // drawn. The panel is a path fill, not a fillRect, so assert on `fill`.
      expect(fake.calls).toContain("fill");
      expect(fake.calls).toContain("fillText");
      expect(fake.fillTexts.length).toBeGreaterThan(0);
      // The context state was isolated behind a save/restore pair.
      expect(fake.calls).toContain("save");
      expect(fake.calls).toContain("restore");
    });

    it(`${design} draws its field labels in uppercase`, () => {
      const samples = makeSamples(8);
      const curve = buildProfileCurve(samples);
      const sample = samples[3] ?? bareSample;
      const fake = createFakeContext();

      renderer(fake.context, sample, curve, dims, format);

      // The micro-labels (ALTITUDE, GRADIENT, D+, TO GO, …) are uppercased by
      // drawMicroLabel; at least one all-caps label must have been drawn. The run
      // floor is two capitals so minimal's lone "TO GO" label counts.
      const upperLabels = fake.fillTexts.filter(
        (text) => /[A-Z]/.test(text) && text === text.toUpperCase() && /[A-Z]{2,}/.test(text),
      );
      expect(upperLabels.length).toBeGreaterThan(0);
    });

    it(`${design} drops every absent field for a bare sample without throwing`, () => {
      const curve = buildProfileCurve([bareSample, { ...bareSample, progress: 0.9 }]);
      const fake = createFakeContext();

      expect(() => renderer(fake.context, bareSample, curve, dims, format)).not.toThrow();

      // The panel still draws; no readout references a missing metric.
      expect(fake.calls).toContain("fill");
      for (const text of fake.fillTexts) {
        expect(text).not.toContain("null");
        expect(text).not.toContain("undefined");
        expect(text).not.toContain("NaN");
      }
    });

    it(`${design} prints no D+ value when the sample carries no ascent`, () => {
      // ascentM null (a 2D route) must drop the D+ value, never print "+" with an empty
      // or placeholder elevation.
      const curve = buildProfileCurve([bareSample, { ...bareSample, progress: 0.9 }]);
      const fake = createFakeContext();

      renderer(fake.context, bareSample, curve, dims, format);

      for (const text of fake.fillTexts) {
        // A lone "+" or "+null"/"+NaN" would be a leaked ascent value.
        expect(text).not.toMatch(/^\+\s*$/);
        expect(text).not.toContain("+null");
        expect(text).not.toContain("+NaN");
      }
    });

    it(`${design} prints no "TO GO" readout when the curve has no distance extent`, () => {
      // An empty curve carries totalKm null, so the remaining-distance readout must be
      // dropped entirely rather than printing a distance of "0 km" or a placeholder.
      const curve = buildProfileCurve([]);
      const fake = createFakeContext();

      renderer(fake.context, bareSample, curve, dims, format);

      for (const text of fake.fillTexts) {
        expect(text).not.toContain("TO GO");
        expect(text).not.toContain("null");
        expect(text).not.toContain("NaN");
      }
    });

    it(`${design} draws every frame across the flight without throwing`, () => {
      const samples = makeSamples(10);
      const curve = buildProfileCurve(samples);

      for (const sample of samples) {
        const fake = createFakeContext();
        expect(() => renderer(fake.context, sample, curve, dims, format)).not.toThrow();
        expect(fake.calls).toContain("restore");
      }
    });

    it(`${design} renders in percentage slope units without throwing`, () => {
      const samples = makeSamples(5);
      const curve = buildProfileCurve(samples);
      const sample = samples[2] ?? bareSample;
      const fake = createFakeContext();
      const percentFormat: UnitFormatOptions = { ...format, slope: "percentage" };

      expect(() => renderer(fake.context, sample, curve, dims, percentFormat)).not.toThrow();
      expect(fake.calls).toContain("fillText");
    });
  }

  it("graph reveals the covered curve with a clip pass over the dimmed ahead layer", () => {
    // With a real elevation curve the graph draws the dim "ahead" layer, then clips to
    // the covered width and draws the bright "covered" layer, so a clip must run.
    const samples = makeSamples(8);
    const curve = buildProfileCurve(samples);
    const sample = samples[4] ?? bareSample;
    const fake = createFakeContext();

    profileOverlayDesigns.graph(fake.context, sample, curve, dims, format);

    expect(fake.calls.filter((call) => call === "clip").length).toBeGreaterThan(0);
  });

  /**
   * GRAPH_MARGIN_REF / GRAPH_PAD_REF / GRAPH_SLOT2_FRACTION / GRAPH_SLOT3_FRACTION
   * mirror the band geometry the graph renderer authors at the 1080 reference (its
   * outer margin, its inner padding, and the two fractional readout anchors), so the
   * tests below can reconstruct the band's right edge and slot x-anchors at any aspect
   * and assert the band spans the full width and no anchor escapes the band.
   */
  const GRAPH_MARGIN_REF = 28;
  const GRAPH_PAD_REF = 24;
  const GRAPH_SLOT2_FRACTION = 0.34;
  const GRAPH_SLOT3_FRACTION = 0.6;

  it("graph spans the full frame width at a landscape dimension", () => {
    // The band has no landscape width cap, so on a wide frame it fills the width
    // (panelW ≈ frame width − the two outer margins) rather than pinning a narrow panel
    // to the lower-left. The widest drawn coordinate, the band's right corner, must
    // reach the frame's right margin.
    const landscape: VideoDimensions = { height: 1_080, width: 1_920 };
    const scale = overlayScale(landscape.width, landscape.height);
    const marginX = GRAPH_MARGIN_REF * scale;
    const expectedPanelW = landscape.width - marginX * 2;
    const expectedRightCorner = marginX + expectedPanelW;

    const samples = makeSamples(12);
    const curve = buildProfileCurve(samples);
    const sample = samples[samples.length - 1] ?? bareSample;
    const fake = createFakeContext();

    profileOverlayDesigns.graph(fake.context, sample, curve, landscape, format);

    const maxX = Math.max(...fake.coordinates.map((point) => point.x));
    // The band reaches the frame's right margin (its width is the full inner width),
    // leaving no gap on the right.
    expect(maxX).toBeCloseTo(expectedRightCorner, 0);
    expect(expectedPanelW).toBeGreaterThan(landscape.width * 0.9);
  });

  /**
   * GRAPH_SLOT_BOUNDS spans the resolution floor and ceiling so the slot-anchor
   * assertion catches a fractional readout anchor that drifts past the band's padded
   * inner edge at either extreme (a small frame crowds the anchors, a large frame
   * scales them up).
   */
  const GRAPH_SLOT_BOUNDS: ReadonlyArray<{ label: string; dims: VideoDimensions }> = [
    { dims: { height: 720, width: 1_280 }, label: "720p landscape" },
    { dims: { height: 2_160, width: 3_840 }, label: "2160p landscape" },
  ];

  for (const aspect of GRAPH_SLOT_BOUNDS) {
    it(`graph keeps its readout slot anchors inside the band at ${aspect.label}`, () => {
      // Reconstruct the band's padded interior and the two fractional row-1 anchors
      // (slope, speed) from the renderer's authored constants, and assert both land
      // inside [panelX + pad, panelX + panelW − pad] so neither readout overruns the
      // band on the way to full width.
      const scale = overlayScale(aspect.dims.width, aspect.dims.height);
      const marginX = GRAPH_MARGIN_REF * scale;
      const pad = GRAPH_PAD_REF * scale;
      const panelX = marginX;
      const panelW = aspect.dims.width - marginX * 2;
      const left = panelX + pad;
      const innerW = panelW - pad * 2;
      const slotLo = panelX + pad;
      const slotHi = panelX + panelW - pad;

      const slotSlope = left + GRAPH_SLOT2_FRACTION * innerW;
      const slotSpeed = left + GRAPH_SLOT3_FRACTION * innerW;

      expect(slotSlope).toBeGreaterThanOrEqual(slotLo);
      expect(slotSlope).toBeLessThanOrEqual(slotHi);
      expect(slotSpeed).toBeGreaterThanOrEqual(slotLo);
      expect(slotSpeed).toBeLessThanOrEqual(slotHi);
      // The anchors stay ordered and distinct so the readouts never collapse onto each
      // other as the band widens.
      expect(slotSpeed).toBeGreaterThan(slotSlope);
    });
  }

  /**
   * ASPECTS spans the output frame sizes the wizard records at (landscape, portrait,
   * and square at the 720p floor, the 1080 reference proxy, and the 2160p ceiling), so
   * the bounds assertion catches a panel that overflows a small frame or drifts off a
   * large one. Each renderer must keep every drawn coordinate inside its frame.
   */
  const ASPECTS: ReadonlyArray<{ label: string; dims: VideoDimensions }> = [
    { dims: { height: 720, width: 1_280 }, label: "720p landscape" },
    { dims: { height: 1_280, width: 720 }, label: "720p portrait" },
    { dims: { height: 720, width: 720 }, label: "720p square" },
    { dims: { height: 2_160, width: 3_840 }, label: "2160p landscape" },
    { dims: { height: 3_840, width: 2_160 }, label: "2160p portrait" },
    { dims: { height: 2_160, width: 2_160 }, label: "2160p square" },
  ];

  for (const design of designs) {
    const renderer = profileOverlayDesigns[design];

    for (const aspect of ASPECTS) {
      it(`${design} draws inside the frame at ${aspect.label}`, () => {
        const samples = makeSamples(12);
        const curve = buildProfileCurve(samples);
        // The last frame (progress 1) pushes the riding dot to the curve's right end, the
        // worst case for an overflow off the panel's right edge.
        const sample = samples[samples.length - 1] ?? bareSample;
        const fake = createFakeContext();

        renderer(fake.context, sample, curve, aspect.dims, format);

        for (const point of fake.coordinates) {
          expect(point.x).toBeGreaterThanOrEqual(0);
          expect(point.x).toBeLessThanOrEqual(aspect.dims.width);
          expect(point.y).toBeGreaterThanOrEqual(0);
          expect(point.y).toBeLessThanOrEqual(aspect.dims.height);
        }
      });
    }
  }
});

describe("profile overlay readouts", () => {
  // climbSample sits 6.5 km into a 12 km flight, 2.5 km short of its summit at 9 km, moving at
  // 1.2 m/s; the flight is the curve of makeSamples(8) unless a test draws on its own. Distances
  // arrive in kilometers and reach the formatter in meters, and the speed arrives in meters per
  // second and reads as 4.3 km/h, or 2.7 mph.
  const drawn = (
    design: keyof typeof profileOverlayDesigns,
    imperial: boolean,
    curve: ProfileCurve = buildProfileCurve(makeSamples(8)),
  ): string[] => {
    const fake = createFakeContext();
    const length = imperial ? "imperial" : "metric";

    profileOverlayDesigns[design](fake.context, climbSample, curve, dims, { ...format, length });

    return fake.fillTexts;
  };

  it("graph states where the flight is, what is left and the way to the summit", () => {
    // The axis under the curve ticks every 2 km up to 10 km, or every 2 miles up to 6.
    expect(drawn("graph", false)).toEqual(
      expect.arrayContaining(["2", "10 km", "6.5 km", "5.5 km", "2.5 km"]),
    );
    expect(drawn("graph", true)).toEqual(
      expect.arrayContaining(["2", "6 mi", "4 mi", "3.4 mi", "1.6 mi"]),
    );
  });

  it("graph states the segment speed in the reader's unit, from meters per second", () => {
    expect(drawn("graph", false)).toContain("4.3 km/h");
    expect(drawn("graph", true)).toContain("2.7 mph");
  });

  it("strip states where the flight is, what is left, the way to the summit and the speed", () => {
    expect(drawn("strip", false)).toEqual(
      expect.arrayContaining(["6.5 km", "TO GO", "5.5 km", "TO SUMMIT", "2.5 km", "4.3 km/h"]),
    );
    expect(drawn("strip", true)).toEqual(
      expect.arrayContaining(["4 mi", "TO GO", "3.4 mi", "TO SUMMIT", "1.6 mi", "2.7 mph"]),
    );
  });

  it("graph and strip state the flight's progress as the video language writes a percent", () => {
    // climbSample is 54 percent through the flight. English sets the sign against the figure,
    // French puts a no-break space before it (regular or narrow, as the runtime's locale data
    // has it), and Turkish writes the sign first, so a figure written before a bare sign is
    // right in the first of the three alone.
    const frenchPercent = /^54[\u00a0\u202f]%$/u;
    const drawnIn = (
      design: "graph" | "strip",
      language: string,
      curve: ProfileCurve = buildProfileCurve(makeSamples(8)),
    ): string[] => {
      const fake = createFakeContext();

      profileOverlayDesigns[design](fake.context, climbSample, curve, dims, {
        ...format,
        language,
      });

      return fake.fillTexts;
    };

    for (const design of ["graph", "strip"] as const) {
      expect(drawnIn(design, "en")).toContain("54%");
      expect(drawnIn(design, "fr").filter((text) => frenchPercent.test(text))).toHaveLength(1);
      expect(drawnIn(design, "fr")).not.toContain("54%");
      expect(drawnIn(design, "tr")).toContain("%54");
    }

    // The strip's other branch: a flight with no distance extent states the percent alone.
    expect(
      drawnIn("strip", "fr", buildProfileCurve([])).filter((text) => frenchPercent.test(text)),
    ).toHaveLength(1);
  });

  it("graph and strip clamp a frame past either end of the flight before stating it", () => {
    // The flight of makeSamples(8) is 12 km long, and a frame's place along it is its distance
    // over that extent. A curve with no extent has the frame's own progress to read.
    const ends = (
      design: "graph" | "strip",
      progress: number,
      curve: ProfileCurve = buildProfileCurve(makeSamples(8)),
    ): string[] => {
      const fake = createFakeContext();

      profileOverlayDesigns[design](
        fake.context,
        { ...climbSample, distanceKm: progress * 12, progress },
        curve,
        dims,
        format,
      );

      return fake.fillTexts;
    };

    for (const design of ["graph", "strip"] as const) {
      expect(ends(design, 1.02)).toContain("100%");
      expect(ends(design, -0.02)).toContain("0%");
      expect(ends(design, 1.02, buildProfileCurve([]))).toContain("100%");
      expect(ends(design, -0.02, buildProfileCurve([]))).toContain("0%");
    }
  });

  it("minimal states what is left", () => {
    expect(drawn("minimal", false)).toContain("5.5 km");
    expect(drawn("minimal", true)).toContain("3.4 mi");
  });

  it("minimal states the distance covered when the flight has no extent", () => {
    // An empty curve carries totalKm null, so nothing is left to state and the headline reads
    // the 6.5 km climbSample has covered, or 4 mi.
    const noExtent = buildProfileCurve([]);

    expect(drawn("minimal", false, noExtent)).toContain("6.5 km");
    expect(drawn("minimal", true, noExtent)).toContain("4 mi");
  });
});

describe("profile overlay pairs", () => {
  const frames = {
    landscape: { height: 1_080, width: 1_920 },
    portrait: { height: 1_920, width: 1_080 },
  } as const;
  // A 2D route: it advances in distance and holds no elevation, slope, ascent or speed.
  const flatCurve = buildProfileCurve([
    { ...bareSample, distanceKm: 0, progress: 0 },
    { ...bareSample, distanceKm: 8.2, progress: 1 },
  ]);

  for (const design of ["graph", "strip"] as const) {
    for (const orientation of ["landscape", "portrait"] as const) {
      it(`${design} draws no label over a metric the sample does not hold, in ${orientation}`, () => {
        const fake = createFakeContext();

        profileOverlayDesigns[design](
          fake.context,
          bareSample,
          flatCurve,
          frames[orientation],
          format,
        );

        for (const label of ["ALTITUDE", "GRADIENT", "D+", "SPEED", "TO SUMMIT"]) {
          expect(fake.fillTexts).not.toContain(label);
        }
        // The two the sample does hold keep their pair.
        expect(fake.fillTexts).toContain("DISTANCE");
        expect(fake.fillTexts).toContain("3.5 km");
        expect(fake.fillTexts).toContain("TO GO");
      });

      it(`${design} drops the speed pair alone for a span with no speed, in ${orientation}`, () => {
        const samples = makeSamples(8);
        const fake = createFakeContext();

        profileOverlayDesigns[design](
          fake.context,
          { ...(samples[3] ?? bareSample), speed: null },
          buildProfileCurve(samples),
          frames[orientation],
          format,
        );

        expect(fake.fillTexts).not.toContain("SPEED");
        for (const label of ["ALTITUDE", "GRADIENT", "D+", "DISTANCE"]) {
          expect(fake.fillTexts).toContain(label);
        }
      });
    }
  }
});

describe("profile overlay over a flight that ends before its route", () => {
  // A director flight over the first 16 km of a 20 km route: the sample resolver states each
  // frame's progress as its fraction of the route, so the last frame reads 0.8.
  const partial = Array.from({ length: 9 }, (_unused, index) => ({
    ...(makeSamples(9)[index] ?? bareSample),
    distanceKm: index * 2,
    progress: index / 10,
  }));
  const curve = buildProfileCurve(partial);

  it("places each vertex at its distance over the flight's extent, where the axis ticks it", () => {
    expect(curve.totalKm).toBe(16);
    // The vertex 10 km along sits at 10 of 16, which is where the axis writes 10 km.
    expect(curve.points[5]?.x).toBeCloseTo(0.625);
    expect(curve.points[0]?.x).toBe(0);
    expect(curve.points.at(-1)?.x).toBe(1);
    // The summit is the last vertex, and its mark rides the same axis.
    expect(curve.highPointX).toBe(1);
  });

  for (const design of ["graph", "strip"] as const) {
    it(`${design} ends on a whole flight and nothing left to go`, () => {
      const fake = createFakeContext();

      profileOverlayDesigns[design](fake.context, partial[8] ?? bareSample, curve, dims, format);

      expect(fake.fillTexts).toContain("100%");
      expect(fake.fillTexts).not.toContain("80%");
      expect(fake.fillTexts).toContain("0 km");
    });

    it(`${design} states the half-way frame as half the flight`, () => {
      const fake = createFakeContext();

      profileOverlayDesigns[design](fake.context, partial[4] ?? bareSample, curve, dims, format);

      // 8 km of 16: half the flight, where the frame's route progress reads 0.4.
      expect(fake.fillTexts).toContain("50%");
      expect(fake.fillTexts).toContain("8 km");
    });
  }
});

/** A context that measures the tracking a micro label is drawn with, as a browser does. */
const trackingContext = (): { fake: FakeContext; placed: { text: string; x: number }[] } => {
  const fake = createFakeContext();
  const placed: { text: string; x: number }[] = [];
  const context = fake.context;
  const fillText = context.fillText.bind(context);
  context.measureText = (text: string): TextMetrics =>
    ({ width: text.length * (8 + Number.parseFloat(context.letterSpacing)) }) as TextMetrics;
  context.fillText = (text: string, x: number, y: number): void => {
    placed.push({ text, x });
    fillText(text, x, y);
  };

  return { fake, placed };
};

describe("strip caption in the video language", () => {
  /** The strip's texts and where each was drawn, on the categorized climb of climbSample. */
  const captions = (language: string): { text: string; x: number }[] => {
    const placed: { text: string; x: number }[] = [];
    const fake = createFakeContext();
    const fillText = fake.context.fillText.bind(fake.context);
    fake.context.fillText = (text: string, x: number, y: number): void => {
      placed.push({ text, x });
      fillText(text, x, y);
    };

    profileOverlayDesigns.strip(
      fake.context,
      climbSample,
      buildProfileCurve(makeSamples(8)),
      dims,
      {
        ...format,
        language,
      },
    );

    return placed;
  };
  const at = (placed: { text: string; x: number }[], text: string): number =>
    placed.find((entry) => entry.text === text)?.x ?? Number.NaN;

  it("keeps the capital of a German noun: no label is folded to lower case", () => {
    const texts = captions("de").map((entry) => entry.text);

    expect(texts.some((text) => /gipfel/.test(text))).toBe(false);
    expect(texts).toContain("ZUM GIPFEL");
    expect(texts).toContain("2,5 km");
    expect(texts).toContain("VERBLEIBEND");
    expect(texts).toContain("5,5 km");
  });

  it.each([
    ["en", "TO SUMMIT", "2.5 km", "TO GO", "5.5 km"],
    ["de", "ZUM GIPFEL", "2,5 km", "VERBLEIBEND", "5,5 km"],
    ["ja", "山頂まで", "2.5 km", "残り", "5.5 km"],
    ["zh", "距山顶", "2.5公里", "剩余", "5.5公里"],
  ])(
    "states each distance as its label then its value in %s",
    (language, toSummit, summitValue, toGo, goValue) => {
      const placed = captions(language);

      // A label and its value, in the order every other cell of the overlay reads: no phrase is
      // composed around the number, so no language's word order is assumed.
      expect(at(placed, toSummit)).toBeLessThan(at(placed, summitValue));
      expect(at(placed, toGo)).toBeLessThan(at(placed, goValue));
      expect(placed.some((entry) => entry.text.includes(`${summitValue} `))).toBe(false);
      expect(placed.some((entry) => entry.text.includes(`${goValue} `))).toBe(false);
    },
  );

  it("starts the distance to the summit past the end of its tracked label", () => {
    const { fake, placed } = trackingContext();

    profileOverlayDesigns.strip(
      fake.context,
      climbSample,
      buildProfileCurve(makeSamples(8)),
      dims,
      {
        ...format,
        language: "de",
      },
    );

    const label = placed.find((entry) => entry.text === "ZUM GIPFEL");
    const value = placed.find((entry) => entry.text === "2,5 km");
    // Ten letters at 8 px and 1.4 px of tracking each, at the reference scale.
    const labelEnd = (label?.x ?? Number.NaN) + "ZUM GIPFEL".length * (8 + 1.4);

    expect(value?.x).toBeGreaterThanOrEqual(labelEnd);
  });
});

describe("minimal pill fitting", () => {
  it("starts the climb badge past the end of the tracked label before it, and sizes the pill for both", () => {
    const { fake, placed } = trackingContext();
    const panels: { width: number; x: number }[] = [];
    const context = fake.context;
    // The pill is the first rounded rectangle the design fills: its path opens at the left edge
    // plus the radius and its first corner is drawn to the right edge.
    const arcTo = context.arcTo.bind(context);
    context.arcTo = (x1: number, y1: number, x2: number, y2: number, radius: number): void => {
      panels.push({ width: x1, x: x2 });
      arcTo(x1, y1, x2, y2, radius);
    };

    profileOverlayDesigns.minimal(context, climbSample, buildProfileCurve(makeSamples(8)), dims, {
      ...format,
      language: "de",
    });

    const label = placed.find((entry) => entry.text === "VERBLEIBEND");
    const badge = placed.find((entry) => entry.text.startsWith("CAT 2"));
    // Eleven letters at 8 px and 1.4 px of tracking each, at the reference scale. The badge's
    // text is drawn a chip's padding inside its pill, which starts a gap past the label.
    const labelEnd = (label?.x ?? Number.NaN) + "VERBLEIBEND".length * (8 + 1.4);

    // Measured bare, the label is narrower than it is drawn by its tracking, and the badge
    // starts under its last letters.
    expect((badge?.x ?? Number.NaN) - 8).toBeGreaterThanOrEqual(labelEnd);
    // The pill's right edge clears the badge's own text.
    const rightEdge = Math.max(...panels.map((panel) => panel.width));
    expect(rightEdge).toBeGreaterThanOrEqual(
      (badge?.x ?? Number.NaN) + (badge?.text.length ?? 0) * 8,
    );
  });

  it.each(["strip", "graph", "minimal"] as const)(
    "the %s design folds its own labels by no language's rules, whatever language is asked for",
    (design) => {
      const fake = createFakeContext();

      // Turkish is no shipped language, so the labels are the English ones. Folded by the rules
      // of the language asked for, their capitals would take Turkish dots: ALTİTUDE, DİSTANCE.
      profileOverlayDesigns[design](
        fake.context,
        climbSample,
        buildProfileCurve(makeSamples(8)),
        dims,
        { ...format, language: "tr" },
      );

      expect(fake.fillTexts.some((text) => text.includes("İ"))).toBe(false);
      expect(fake.fillTexts.some((text) => /^[A-Z+ ]{2,}$/.test(text))).toBe(true);
    },
  );
});

describe("graph text fitting", () => {
  it("starts the portrait caption's value past the end of its tracked label", () => {
    const { fake, placed } = trackingContext();

    profileOverlayDesigns.graph(
      fake.context,
      climbSample,
      buildProfileCurve(makeSamples(8)),
      dims,
      {
        ...format,
        language: "de",
      },
    );

    const label = placed.find((entry) => entry.text === "ZUM GIPFEL");
    const value = placed.find((entry) => entry.text === "2,5 km");
    // Ten letters at 8 px and 1.4 px of tracking each, at the reference scale.
    const labelEnd = (label?.x ?? Number.NaN) + "ZUM GIPFEL".length * (8 + 1.4);

    expect(value?.x).toBeGreaterThanOrEqual(labelEnd);
  });

  it.each(["", "a"])(
    "cuts a long segment name between characters, never inside one (lead %o)",
    (lead) => {
      // Each mountain is one character and two UTF-16 units, so a cut by units lands inside one for
      // one of the two leads.
      const name = `${lead}${"\u{1F3D4}".repeat(80)}`;
      const fake = createFakeContext();

      profileOverlayDesigns.graph(
        fake.context,
        { ...climbSample, segmentName: name },
        buildProfileCurve(makeSamples(8)),
        dims,
        format,
      );

      const pill = fake.fillTexts.find((text) => text.endsWith("…") && text.includes("\u{1F3D4}"));

      expect(pill).toBeDefined();
      // Half of a pair with no other half beside it: a character cut in two.
      expect(pill).not.toMatch(
        /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/,
      );
    },
  );

  /** The segment pill the graph draws for `name`: the text that holds `mark` and ends cut. */
  const pillFor = (name: string, mark: string): string | undefined => {
    const fake = createFakeContext();

    profileOverlayDesigns.graph(
      fake.context,
      { ...climbSample, segmentName: name },
      buildProfileCurve(makeSamples(8)),
      dims,
      format,
    );

    return fake.fillTexts.find((text) => text.endsWith("…") && text.includes(mark));
  };

  // A family is three people tied by two zero-width joiners: five code points and eight units, so
  // these leads move the cut through every place inside one.
  it.each(["", "a", "ab", "abc", "abcd", "abcde", "abcdef", "abcdefg"])(
    "drops a joiner the cut leaves at the end of a segment name (lead %o)",
    (lead) => {
      const pill = pillFor(
        `${lead}${"\u{1F468}\u200D\u{1F469}\u200D\u{1F467}".repeat(40)}`,
        "\u{1F468}",
      );

      expect(pill).toBeDefined();
      // A joiner with nothing after it ties nothing.
      expect(pill).not.toMatch(/\u200d…$/u);
    },
  );

  it("keeps the selector of the character a cut ends on", () => {
    // A mountain with the selector that asks for its emoji form is three units, so of three leads
    // the cut lands right after a selector for at least one. That selector completes the mountain
    // before it and stays: without it the mountain is drawn as text.
    const pills = ["", "a", "ab"].map((lead) =>
      pillFor(`${lead}${"\u{1F3D4}\uFE0F".repeat(60)}`, "\u{1F3D4}"),
    );

    for (const pill of pills) {
      expect(pill).toMatch(/\u{1F3D4}\uFE0F?…$/u);
    }
    expect(pills.some((pill) => pill?.endsWith("\u{1F3D4}\uFE0F…"))).toBe(true);
  });
});
