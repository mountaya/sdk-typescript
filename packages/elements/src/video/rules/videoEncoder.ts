import type { OutputFormat, VideoCodec } from "mediabunny";

import { containerExtension } from "../../camera/rules/presets.js";
import { CAMERA_FPS } from "../../camera/rules/vocabulary.js";
import type { RecordOutput } from "../../editor/index.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { resolveBitrateBps, type VideoDimensions } from "./videoConstants.js";

/**
 * This module is the ONLY place mediabunny is reached, and it reaches it DYNAMICALLY.
 *
 * mediabunny is an optional peer, and an optional peer imported statically is not optional in
 * practice: the build emits one file per entry over the whole reachable graph and hoists every bare
 * import to the top of it, so a static import here would put `import … from "mediabunny"` at
 * the top of `dist/video/index.js`, resolvable or the build fails, for anyone who imported that
 * entry at all. A consumer's Vite build of `<MountayaStudio>` then fails with
 * `[MISSING_EXPORT] "WebMOutputFormat" is not exported by "__vite-optional-peer-dep:mediabunny"`,
 * which `optionalPeers.test.ts` holds against.
 *
 * The type imports stay static and erase; only the constructors are loaded at call time.
 *
 * It wraps the muxer and encoder behind `VideoEncoderHandle` so the recorder orchestration
 * depends on a small interface (exercised in a unit test with a fake) rather than on the
 * library directly.
 */

/**
 * loadMediabunny resolves the optional peer, or explains which install is missing.
 *
 * A bare module-resolution failure at this point reads as a bundler error in a file the consumer
 * has never opened; naming the install is the difference between a dead end and a next step.
 *
 * @throws {MountayaElementsError} When the import throws, for whatever reason, with what it
 * threw as the cause: the install may be missing, or present and failing to load.
 *
 * The `import()` sits inside a `try` block, and that is load-bearing. webpack and Turbopack
 * resolve its specifier as they build and fail the build where the package is absent, unless
 * the import is inside a `try`, which both read as optional. A `.catch()` on the promise is the
 * same program at run time and a failed `next build` for an application that hands the
 * recorder its own encoder. `boundary.test.ts` holds that shape ("asks for the muxer inside a
 * try block").
 */
const loadMediabunny = async (): Promise<typeof import("mediabunny")> => {
  try {
    return await import("mediabunny");
  } catch (cause) {
    // What the import threw is kept: a missing install, a chunk that failed to load and a peer
    // that threw while it evaluated all arrive here, and only the first is fixed by installing.
    throw new MountayaElementsError(
      "Recording needs the optional peer mediabunny, and it did not load. Install it if it is missing, or pass your own encoderFactory to the recorder. What the import threw is this error's cause.",
      { cause },
    );
  }
};

/**
 * VideoEncoderHandle is the recorder's view of an open encoder: it accepts the
 * canvas frames in order, finalizes to a single Blob, and can be cancelled to
 * discard a partial output. The recorder owns one per run; injecting it (with the
 * real factory as the default) lets a unit test assert the orchestration drives
 * the encoder correctly without a real codec.
 */
export interface VideoEncoderHandle {
  /**
   * addFrame captures the bound canvas's current pixels as the frame at
   * `timestampSeconds` lasting `durationSeconds`, encodes it, and resolves once
   * the encoder is ready for more. Frames must be added in ascending timestamp
   * order: the recorder steps the timeline forward one frame at a time.
   */
  addFrame: (timestampSeconds: number, durationSeconds: number) => Promise<void>;
  /**
   * cancel discards the in-progress output without producing a Blob, the path a
   * cancelled recording takes so the muxer never emits a truncated file.
   * Idempotent and safe to call after a partial frame sequence.
   */
  cancel: () => Promise<void>;
  /** extension is the file extension the chosen container resolves to (e.g. "mp4"). */
  extension: string;
  /**
   * finalize flushes the muxer and resolves to the encoded video Blob. Called
   * once after the last frame; the encoder is spent afterward.
   */
  finalize: () => Promise<Blob>;
}

/**
 * EncoderFactory builds a VideoEncoderHandle bound to the given frame canvas at
 * the given dimensions, for the given output configuration. The recorder takes it
 * as an injected parameter (defaulting to createVideoEncoder) so a test can pass a
 * fake encoder and assert the capture/encode ordering without mediabunny.
 */
export type EncoderFactory = (
  canvas: HTMLCanvasElement,
  dimensions: VideoDimensions,
  output: RecordOutput,
) => Promise<VideoEncoderHandle>;

/**
 * codecFor maps an output format to the mediabunny video codec id: H.264 ("avc") for the MP4
 * container, VP9 or VP8 for the WebM container.
 */
export const codecFor = (format: RecordOutput["format"]): VideoCodec => {
  switch (format) {
    case "webm-vp9":
      return "vp9";
    case "webm-vp8":
      return "vp8";
    default:
      return "avc";
  }
};

/**
 * ContainerSpec pairs a mediabunny output format with the file extension it
 * produces, the two values containerFor resolves together so the encoder and the
 * recording result speak the same container.
 */
interface ContainerSpec {
  extension: string;
  format: OutputFormat;
}

/**
 * containerFor maps an output format to its mediabunny container and file extension: an ISO BMFF
 * MP4 for "mp4", a WebM for the two VP codecs.
 *
 * Async because it CONSTRUCTS a container, which is the one thing here that needs the library
 * rather than its types.
 */
export const containerFor = async (format: RecordOutput["format"]): Promise<ContainerSpec> => {
  const { Mp4OutputFormat, WebMOutputFormat } = await loadMediabunny();

  const extension = containerExtension(format);

  return {
    extension,
    format: extension === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat(),
  };
};

/** The side of an H.264 macroblock, in pixels: a level's limits are counted in macroblocks. */
const AVC_MACROBLOCK_PX = 16;

/**
 * The highest rate a plan records at, in frames a second: the rate a probe's level is chosen
 * for.
 */
const AVC_PROBE_FPS = Math.max(...CAMERA_FPS);

/** AvcLevel is one H.264 level a probe names. */
interface AvcLevel {
  /** The codec string that names the level, High profile. */
  readonly codec: string;
  /** The macroblocks the level decodes in a second: the standard's MaxMBPS. */
  readonly macroblocksPerSecond: number;
}

/**
 * The High-profile H.264 levels a probe names, lowest first.
 *
 * A level holds a frame at a rate where the frame's macroblocks times the rate come to no more
 * than the level decodes in a second. At {@link AVC_PROBE_FPS} each of the three allows a frame
 * within its own frame limit (MaxFS), so the rate is the one bound to read. Level 4.2 holds
 * 1080p at that rate, 5.1 holds 1440p (5.0 takes that frame and not that rate) and 5.2 holds
 * 2160p, the square 2160p frame included, which 5.1 takes at a lower rate only.
 */
const AVC_HIGH_LEVELS: readonly AvcLevel[] = [
  { codec: "avc1.64002a", macroblocksPerSecond: 522_240 },
  { codec: "avc1.640033", macroblocksPerSecond: 983_040 },
  { codec: "avc1.640034", macroblocksPerSecond: 2_073_600 },
];

/**
 * avcProbeCodec is the codec string a hardware probe asks about for a frame of a given size:
 * High profile, at the lowest level that holds the frame at the highest rate a plan records at.
 *
 * An engine may hold a level to its limits. Asked about level 4.2 at 1440p or 2160p, such an
 * engine answers unsupported for a size it encodes in hardware, and the hint is lost at the
 * sizes where a software encode costs most. A frame past the last level is asked at the last.
 */
const avcProbeCodec = (dimensions: VideoDimensions): string => {
  const macroblocks =
    Math.ceil(dimensions.width / AVC_MACROBLOCK_PX) *
    Math.ceil(dimensions.height / AVC_MACROBLOCK_PX);
  const level =
    AVC_HIGH_LEVELS.find(
      ({ macroblocksPerSecond }) => macroblocks * AVC_PROBE_FPS <= macroblocksPerSecond,
    ) ?? AVC_HIGH_LEVELS.at(-1);

  return level?.codec ?? "avc1.640034";
};

/**
 * resolveHardwareAcceleration probes WebCodecs for a hardware H.264 encoder and
 * returns the prefer-hardware hint when one is available, falling back to
 * no-preference (software) otherwise. The hint is only worth passing for "avc":
 * modern browsers reliably ship hardware H.264 (VideoToolbox / Media Foundation /
 * VA-API) but rarely hardware VP9/VP8, so the other codecs always take the
 * library default. The probe never throws: a rejection from an old engine
 * resolves to no-preference so the encode still proceeds in software.
 */
export const resolveHardwareAcceleration = async (
  format: RecordOutput["format"],
  dimensions: VideoDimensions,
): Promise<"no-preference" | "prefer-hardware"> => {
  if (typeof VideoEncoder === "undefined" || codecFor(format) !== "avc") {
    return "no-preference";
  }

  try {
    const support = await VideoEncoder.isConfigSupported({
      // The level that holds this frame: the probe asks whether the hardware path is offered
      // for the recording's own size.
      codec: avcProbeCodec(dimensions),
      hardwareAcceleration: "prefer-hardware",
      height: dimensions.height,
      width: dimensions.width,
    });

    return support.supported === true ? "prefer-hardware" : "no-preference";
  } catch {
    // isConfigSupported can reject on an old engine; fall back to the library
    // default rather than failing the recording over a missing hint.
    return "no-preference";
  }
};

/**
 * createVideoEncoder is the production EncoderFactory: it builds a mediabunny
 * Output writing into a memory buffer, adds a single video track in the format's codec
 * ({@link codecFor}) sourced from the frame canvas at the requested fps and bitrate
 * (preferring a hardware encoder when available), and starts the muxer so it is ready to
 * receive frames. The returned handle's addFrame captures the canvas per frame, finalize
 * flushes the buffer into a typed Blob, and cancel discards a partial run. The bitrate is
 * resolved and clamped from the output config; the key-frame interval is left at
 * the library default tuned for seekable playback.
 */
export const createVideoEncoder: EncoderFactory = async (
  canvas: HTMLCanvasElement,
  dimensions: VideoDimensions,
  output: RecordOutput,
): Promise<VideoEncoderHandle> => {
  const { BufferTarget, CanvasSource, Output } = await loadMediabunny();

  const container = await containerFor(output.format);
  const target = new BufferTarget();
  const muxer = new Output({ format: container.format, target });

  const hardwareAcceleration = await resolveHardwareAcceleration(output.format, dimensions);

  const source = new CanvasSource(canvas, {
    bitrate: resolveBitrateBps(output),
    bitrateMode: "variable",
    codec: codecFor(output.format),
    hardwareAcceleration,
    latencyMode: "quality",
  });

  // Snap every frame's timing to the target fps so a float-rounded timestamp
  // never collides with the previous frame's, which the muxer rejects.
  muxer.addVideoTrack(source, { frameRate: output.fps });
  await muxer.start();

  return {
    addFrame: (timestampSeconds: number, durationSeconds: number): Promise<void> =>
      source.add(timestampSeconds, durationSeconds),
    cancel: (): Promise<void> => muxer.cancel(),
    extension: container.extension,
    finalize: async (): Promise<Blob> => {
      await muxer.finalize();
      const buffer = target.buffer ?? new ArrayBuffer(0);
      const mimeType = await muxer.getMimeType();

      return new Blob([buffer], { type: mimeType });
    },
  };
};
