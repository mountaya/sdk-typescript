import { Mp4OutputFormat, WebMOutputFormat } from "mediabunny";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { defaultCameraOutput } from "../../camera/rules/plan.js";
import { containerExtension } from "../../camera/rules/presets.js";
import { CAMERA_ASPECTS, CAMERA_FPS, CAMERA_RESOLUTIONS } from "../../camera/rules/vocabulary.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { resolveDimensions, type VideoDimensions } from "./videoConstants.js";
import { codecFor, containerFor, resolveHardwareAcceleration } from "./videoEncoder.js";

const dimensions: VideoDimensions = { height: 1_080, width: 1_920 };

describe("codecFor", () => {
  it("maps the mp4 container to H.264 (avc)", () => {
    expect(codecFor("mp4")).toBe("avc");
  });

  it("maps the WebM containers to their VP codec", () => {
    expect(codecFor("webm-vp9")).toBe("vp9");
    expect(codecFor("webm-vp8")).toBe("vp8");
  });
});

describe("containerFor", () => {
  it("resolves mp4 to an ISO BMFF output and the .mp4 extension", async () => {
    const container = await containerFor("mp4");

    expect(container.extension).toBe("mp4");
    expect(container.format).toBeInstanceOf(Mp4OutputFormat);
  });

  it("resolves both VP codecs to a WebM output and the .webm extension", async () => {
    for (const format of ["webm-vp9", "webm-vp8"] as const) {
      const container = await containerFor(format);

      expect(container.extension).toBe("webm");
      expect(container.format).toBeInstanceOf(WebMOutputFormat);
    }
  });
});

describe("the extension a container carries", () => {
  it("is the one rule a run answers by before any encoder exists", async () => {
    // The container an encoder opens and the result of a cancel before the first frame read
    // `containerExtension`, so both name the file the run would write.
    for (const format of ["mp4", "webm-vp9", "webm-vp8"] as const) {
      expect((await containerFor(format)).extension).toBe(containerExtension(format));
    }
  });
});

describe("the optional peer that does not load", () => {
  afterEach(() => {
    vi.doUnmock("mediabunny");
    vi.resetModules();
  });

  it("is refused in the package's family, with what the import threw as the cause", async () => {
    // An install that is missing, a chunk that failed to load and a peer that threw while it
    // evaluated all arrive here. Reported as a missing install with no cause, the last two send
    // a reader to reinstall a package that is installed.
    const thrown = new Error("the mediabunny chunk failed to load");
    vi.resetModules();
    vi.doMock("mediabunny", () => {
      throw thrown;
    });
    const fresh = await import("./videoEncoder.js");

    const refused = await fresh.containerFor("mp4").then(
      () => null,
      (error: unknown) => error,
    );

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).name).toBe(MountayaElementsError.name);
    expect((refused as Error).message).toContain("mediabunny");
    expect((refused as Error).message).toContain("encoderFactory");
    // The runner wraps what a mocked module's factory throws, and keeps it as its own cause.
    const causes: unknown[] = [];
    for (let cause = (refused as Error).cause; cause instanceof Error; cause = cause.cause) {
      causes.push(cause);
    }
    expect(causes).toContain(thrown);
  });
});

describe("the level a hardware probe asks about", () => {
  /** The codec string each probe named, for a recording of each size. */
  const probed = async (dimensions: VideoDimensions): Promise<string | undefined> => {
    const isConfigSupported = vi.fn(async (_config: { codec: string }) => ({ supported: true }));
    vi.stubGlobal("VideoEncoder", { isConfigSupported });
    await resolveHardwareAcceleration("mp4", dimensions);

    return isConfigSupported.mock.calls[0]?.[0].codec;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** How many macroblocks a frame of a size is cut into, the unit a level's limits are counted in. */
  const macroblocksOf = ({ height, width }: VideoDimensions): number =>
    Math.ceil(width / 16) * Math.ceil(height / 16);

  it("is the lowest High-profile level that holds the recording's frame at sixty a second", async () => {
    expect(await probed({ height: 720, width: 1_280 })).toBe("avc1.64002a");
    expect(await probed({ height: 1_080, width: 1_920 })).toBe("avc1.64002a");
    expect(await probed({ height: 1_920, width: 1_080 })).toBe("avc1.64002a");
    // Level 4.2 holds 8,704 macroblocks a frame at that rate: 1440p is 14,400 and 2160p 32,400.
    expect(await probed({ height: 1_440, width: 2_560 })).toBe("avc1.640033");
    expect(await probed({ height: 2_160, width: 3_840 })).toBe("avc1.640034");
    expect(await probed({ height: 3_840, width: 2_160 })).toBe("avc1.640034");
  });

  it("reads a square frame by its own count, which is not its resolution's", async () => {
    // 1440p at 1:1 is 8,100 macroblocks, a frame level 4.2 holds at sixty a second. 2160p at
    // 1:1 is 18,225: level 5.1 takes a frame that size and decodes 983,040 macroblocks a second,
    // which is fifty-three of them.
    expect(await probed({ height: 1_440, width: 1_440 })).toBe("avc1.64002a");
    expect(await probed({ height: 2_160, width: 2_160 })).toBe("avc1.640034");
  });

  it("names a level up to the frame its macroblock rate holds at sixty a second, and the last one past it", async () => {
    // A level's macroblocks a second over sixty: 8,704 for 4.2, 16,384 for 5.1, 34,560 for 5.2.
    expect(macroblocksOf({ height: 1_088, width: 2_048 })).toBe(8_704);
    expect(await probed({ height: 1_088, width: 2_048 })).toBe("avc1.64002a");
    expect(await probed({ height: 1_104, width: 2_048 })).toBe("avc1.640033");
    expect(macroblocksOf({ height: 2_048, width: 2_048 })).toBe(16_384);
    expect(await probed({ height: 2_048, width: 2_048 })).toBe("avc1.640033");
    expect(await probed({ height: 2_064, width: 2_048 })).toBe("avc1.640034");
    expect(macroblocksOf({ height: 2_160, width: 4_096 })).toBe(34_560);
    expect(await probed({ height: 2_160, width: 4_096 })).toBe("avc1.640034");
    // No level of the three holds an 8K frame, and the probe still asks about one.
    expect(await probed({ height: 4_320, width: 7_680 })).toBe("avc1.640034");
  });

  /** Every size a plan records at: each resolution in each aspect. */
  const shippedSizes = CAMERA_RESOLUTIONS.flatMap((resolution) =>
    CAMERA_ASPECTS.map((aspect) =>
      resolveDimensions({ ...defaultCameraOutput, aspect, resolution }),
    ),
  );

  it("keeps the hardware hint at every size a plan records at on an engine that holds a level to its frame size", async () => {
    // The largest frame each level takes, in macroblocks: what an engine that reads the level
    // checks a frame against.
    const frameLimit: Record<string, number> = {
      "avc1.64002a": 8_704,
      "avc1.640033": 36_864,
      "avc1.640034": 36_864,
    };
    const isConfigSupported = vi.fn(
      async (config: { codec: string; height: number; width: number }) => ({
        supported: macroblocksOf(config) <= (frameLimit[config.codec] ?? 0),
      }),
    );
    vi.stubGlobal("VideoEncoder", { isConfigSupported });

    expect(shippedSizes).toContainEqual({ height: 2_160, width: 2_160 });
    for (const dimensions of shippedSizes) {
      await expect(resolveHardwareAcceleration("mp4", dimensions)).resolves.toBe("prefer-hardware");
    }
  });

  it("keeps the hardware hint at every size a plan records at on an engine that holds a level to its rate", async () => {
    // The macroblocks each level decodes in a second, which an engine may hold a frame to at
    // the highest rate a plan records at.
    const macroblocksPerSecond: Record<string, number> = {
      "avc1.64002a": 522_240,
      "avc1.640033": 983_040,
      "avc1.640034": 2_073_600,
    };
    const highestFps = Math.max(...CAMERA_FPS);
    const isConfigSupported = vi.fn(
      async (config: { codec: string; height: number; width: number }) => ({
        supported: macroblocksOf(config) * highestFps <= (macroblocksPerSecond[config.codec] ?? 0),
      }),
    );
    vi.stubGlobal("VideoEncoder", { isConfigSupported });

    for (const dimensions of shippedSizes) {
      await expect(resolveHardwareAcceleration("mp4", dimensions)).resolves.toBe("prefer-hardware");
    }
  });
});

describe("resolveHardwareAcceleration", () => {
  it("falls back to no-preference when WebCodecs is unavailable", async () => {
    // Node has no VideoEncoder global, so the probe cannot run and the encode
    // proceeds without the hardware hint.
    await expect(resolveHardwareAcceleration("mp4", dimensions)).resolves.toBe("no-preference");
  });

  it("never probes for the VP codecs, since hardware VP9/VP8 is rare", async () => {
    const isConfigSupported = vi.fn();
    vi.stubGlobal("VideoEncoder", { isConfigSupported });

    await expect(resolveHardwareAcceleration("webm-vp9", dimensions)).resolves.toBe(
      "no-preference",
    );
    // The codec gate short-circuits before the probe for anything but avc.
    expect(isConfigSupported).not.toHaveBeenCalled();
  });

  it("prefers hardware for avc when the probe reports the config supported", async () => {
    const isConfigSupported = vi.fn(async () => ({ supported: true }));
    vi.stubGlobal("VideoEncoder", { isConfigSupported });

    await expect(resolveHardwareAcceleration("mp4", dimensions)).resolves.toBe("prefer-hardware");
    expect(isConfigSupported).toHaveBeenCalledWith(
      expect.objectContaining({ hardwareAcceleration: "prefer-hardware" }),
    );
  });

  it("falls back to no-preference when the probe reports unsupported", async () => {
    const isConfigSupported = vi.fn(async () => ({ supported: false }));
    vi.stubGlobal("VideoEncoder", { isConfigSupported });

    await expect(resolveHardwareAcceleration("mp4", dimensions)).resolves.toBe("no-preference");
  });

  it("falls back to no-preference when the probe rejects on an old engine", async () => {
    const isConfigSupported = vi.fn(async () => {
      throw new Error("isConfigSupported is not available");
    });
    vi.stubGlobal("VideoEncoder", { isConfigSupported });

    await expect(resolveHardwareAcceleration("mp4", dimensions)).resolves.toBe("no-preference");
  });
});

// codecFor / containerFor cover the pure config mapping, and
// resolveHardwareAcceleration covers the probe. createVideoEncoder is the thin
// assembly of those over a live mediabunny Output + CanvasSource and is exercised
// end to end through the recorder's injected EncoderFactory seam
// (videoRecorder.test.ts), so it is not re-driven against the real codec here.
