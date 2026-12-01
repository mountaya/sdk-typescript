import { describe, expect, it } from "vite-plus/test";

import {
  aspectRatio,
  BITRATE_MBPS_MAX,
  BITRATE_MBPS_MIN,
  bitrateForOutput,
} from "../../camera/rules/presets.js";
import type { RecordOutput } from "../../editor/index.js";
import { PREFLIGHT_WARM_MAX_STOPS } from "../../editor/rules/tileWarm.js";
import {
  BLACK_FRAME_EXTRA_SETTLE_MS,
  BLACK_FRAME_MAX_RETRIES,
  MAX_TILE_CACHE_SIZE,
  resolveBitrateBps,
  resolveDimensions,
  VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX,
  VIDEO_FOCUS_MARKER_HALO_OPACITY,
  VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS,
  VIDEO_FOCUS_MARKER_RADIUS_PX,
  watermarkScale,
} from "./videoConstants.js";

const baseOutput: RecordOutput = {
  aspect: "16:9",
  format: "mp4",
  fps: 30,
  resolution: "1080p",
};

describe("resolveDimensions", () => {
  it("maps a landscape resolution to a wider-than-tall even frame", () => {
    expect(resolveDimensions({ ...baseOutput, aspect: "16:9", resolution: "1080p" })).toEqual({
      height: 1_080,
      width: 1_920,
    });
  });

  it("maps a portrait aspect to a taller-than-wide frame on the same short side", () => {
    // 9:16 keeps the 1080 short side as the width and derives a taller height.
    expect(resolveDimensions({ ...baseOutput, aspect: "9:16", resolution: "1080p" })).toEqual({
      height: 1_920,
      width: 1_080,
    });
  });

  it("maps a square aspect to equal sides", () => {
    expect(resolveDimensions({ ...baseOutput, aspect: "1:1", resolution: "720p" })).toEqual({
      height: 720,
      width: 720,
    });
  });

  it("returns even dimensions for every resolution (H.264 requires even sides)", () => {
    const resolutions: RecordOutput["resolution"][] = ["720p", "1080p", "1440p", "2160p"];
    const aspects: RecordOutput["aspect"][] = ["16:9", "9:16", "1:1"];
    for (const resolution of resolutions) {
      for (const aspect of aspects) {
        const { height, width } = resolveDimensions({ ...baseOutput, aspect, resolution });
        expect(width % 2).toBe(0);
        expect(height % 2).toBe(0);
      }
    }
  });

  it("frames each aspect at the published ratio", () => {
    // The recorded frame and the React preview that frames the map for it read one
    // function. A second table here would have let a portrait export record 16:9 while the
    // preview showed 9:16, which looks like a preview bug and is not one.
    for (const aspect of ["16:9", "9:16", "1:1"] as const) {
      const { height, width } = resolveDimensions({ ...baseOutput, aspect });

      expect(width / height).toBeCloseTo(aspectRatio(aspect), 2);
    }
  });
});

describe("resolveBitrateBps", () => {
  it("defaults to the published high tier for every resolution and frame rate", () => {
    // The whole matrix, because a table indexed on resolution alone answers every 60 fps
    // row with the 30 fps figure, and a soft encode is not a symptom anyone traces back to
    // a lookup key. Asserting against `bitrateForOutput` rather than against literals is
    // what makes the table the single source: a value restated here would be a second copy.
    for (const resolution of ["720p", "1080p", "1440p", "2160p"] as const) {
      for (const fps of [24, 30, 60] as const) {
        expect(resolveBitrateBps({ ...baseOutput, fps, resolution })).toBe(
          bitrateForOutput(resolution, fps, "high") * 1_000_000,
        );
      }
    }
  });

  it("reads the frame rate, which a 60 fps recording is the only proof of", () => {
    // The assertion a table indexed on resolution alone could not pass. 1080p/60 wants
    // half again the 1080p/30 budget for twice the frames.
    expect(resolveBitrateBps({ ...baseOutput, fps: 60, resolution: "1080p" })).toBeGreaterThan(
      resolveBitrateBps({ ...baseOutput, fps: 30, resolution: "1080p" }),
    );
  });

  it("honors an explicit override", () => {
    expect(resolveBitrateBps({ ...baseOutput, bitrateMbps: 8 })).toBe(8_000_000);
  });

  it("states a fractional override in whole bits per second, bit for bit", () => {
    // Pinned on the encoder's arithmetic: a million bits to the megabit, then the nearest whole
    // bit. The clamp holds on both sides of the window.
    for (const [megabits, bits] of [
      [12.345678, 12_345_678],
      [7.0000005, 7_000_001],
      [1.1, 1_100_000],
      [33.3333333, 33_333_333],
      [44.9999999, 45_000_000],
      [0.5, 1_000_000],
    ] as const) {
      expect(resolveBitrateBps({ ...baseOutput, bitrateMbps: megabits }), String(megabits)).toBe(
        bits,
      );
    }
  });

  it("admits the ceiling the quality matrix exposes", () => {
    // The bound and the matrix are one value: the ceiling IS the table's top cell, so
    // a bitrate the wizard offers is one the encoder honors rather than silently clamping
    // below what the review step already quoted.
    expect(BITRATE_MBPS_MAX).toBe(bitrateForOutput("2160p", 60, "high"));
    expect(resolveBitrateBps({ ...baseOutput, bitrateMbps: BITRATE_MBPS_MAX })).toBe(
      BITRATE_MBPS_MAX * 1_000_000,
    );
  });

  it("clamps an override outside the published window", () => {
    expect(resolveBitrateBps({ ...baseOutput, bitrateMbps: 999 })).toBe(
      BITRATE_MBPS_MAX * 1_000_000,
    );
    expect(resolveBitrateBps({ ...baseOutput, bitrateMbps: 0 })).toBe(BITRATE_MBPS_MIN * 1_000_000);
  });
});

describe("focus marker halo constants", () => {
  it("are positive and the halo expands beyond the dot", () => {
    expect(VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX).toBeGreaterThan(0);
    expect(VIDEO_FOCUS_MARKER_PULSE_PERIOD_MS).toBeGreaterThan(0);
    // The pulse only reads if the halo grows past the dot it radiates from.
    expect(VIDEO_FOCUS_MARKER_HALO_MAX_RADIUS_PX).toBeGreaterThan(VIDEO_FOCUS_MARKER_RADIUS_PX);
  });

  it("keeps the halo opacity a soft fraction so the dot is never washed out", () => {
    expect(VIDEO_FOCUS_MARKER_HALO_OPACITY).toBeGreaterThan(0);
    expect(VIDEO_FOCUS_MARKER_HALO_OPACITY).toBeLessThan(1);
  });
});

describe("black-frame retry + tile cache constants", () => {
  it("allows at least one black-frame retry with a positive settle delay", () => {
    expect(BLACK_FRAME_MAX_RETRIES).toBeGreaterThan(0);
    expect(BLACK_FRAME_EXTRA_SETTLE_MS).toBeGreaterThan(0);
  });

  it("sets a resident tile cache generous enough to keep warmed flight tiles", () => {
    // The warm pass loads many flight-zoom viewports; the cache must hold well more
    // than a handful of tiles or the warmed tiles evict before the flight reaches
    // them and a frame captures black.
    expect(MAX_TILE_CACHE_SIZE).toBeGreaterThan(PREFLIGHT_WARM_MAX_STOPS);
  });
});

describe("watermarkScale", () => {
  it("scales by the short side relative to the 1080 reference", () => {
    expect(watermarkScale(1_920, 1_080)).toBeCloseTo(1, 5);
    expect(watermarkScale(3_840, 2_160)).toBeCloseTo(2, 5);
  });

  it("floors a small frame at the minimum scale", () => {
    // A 360-short-side frame would scale to 0.33 but is floored.
    expect(watermarkScale(640, 360)).toBe(0.5);
  });
});
