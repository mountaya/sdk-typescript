import {
  convertDataSize,
  METERS_PER_KILOMETER,
  MILLISECONDS_PER_SECOND,
} from "../../units/rules/conversions.js";
import type {
  CameraAspect,
  CameraFps,
  CameraOutputFormat,
  CameraResolution,
  Quality,
  VideoPreset,
} from "./vocabulary.js";

/**
 * The encoder vocabulary, read from `./vocabulary` rather than restated: the vocabulary is a
 * leaf both this module and the plan import DOWNWARD, so there is nothing to keep in step by
 * hand.
 */
type VideoResolution = CameraResolution;
type VideoFps = CameraFps;
type VideoFormat = CameraOutputFormat;

/**
 * VideoPresetTemplate is the encoder-output seed a ready-made preset stamps onto
 * a camera plan's output: the container `format`, the vertical `resolution`, the
 * frame `aspect`, the `fps`, and the `bitrateMbps` the preset hard-codes (a preset
 * is a fixed recipe, so its bitrate is fixed rather than derived from a quality
 * tier). The fields are exactly the `CameraOutput` fields a preset sets, so applying a
 * template is a single spread over the plan's output.
 */
export interface VideoPresetTemplate {
  readonly aspect: CameraAspect;
  readonly bitrateMbps: number;
  readonly format: VideoFormat;
  readonly fps: VideoFps;
  readonly resolution: VideoResolution;
}

/**
 * videoPresets holds the ready-made templates for the platforms a video is posted to, keyed by
 * every member of {@link VideoPreset} but `custom`, so the keys follow the vocabulary. Every
 * template is the same broadcast-ready recipe (1080p H.264 at 30 fps, 12 Mbps: the
 * 1080p/30/high row of bitrateTableMbps), differing only in frame shape: `vertical` 9:16
 * (Stories, Reels, Shorts, TikTok), `widescreen` 16:9 (YouTube and the web), and `square` 1:1
 * (feed posts). `custom` carries no template (it reveals the full matrix instead), so only the
 * platform presets appear here. Applying one spreads its template over the plan's output and
 * names the preset.
 */
export const videoPresets: Readonly<Record<Exclude<VideoPreset, "custom">, VideoPresetTemplate>> = {
  square: { aspect: "1:1", bitrateMbps: 12, format: "mp4", fps: 30, resolution: "1080p" },
  vertical: { aspect: "9:16", bitrateMbps: 12, format: "mp4", fps: 30, resolution: "1080p" },
  widescreen: { aspect: "16:9", bitrateMbps: 12, format: "mp4", fps: 30, resolution: "1080p" },
};

/**
 * bitrateTableMbps maps each resolution+fps combination to its [low, medium,
 * high] bitrate tier in Mbps. The values rise with resolution, frame rate, and
 * quality; 2160p/60/high tops out at 45 Mbps, which is {@link BITRATE_MBPS_MAX}. Held as a
 * const lookup so bitrateForOutput is a single
 * indexed read rather than a branch ladder.
 */
const bitrateTableMbps: Record<VideoResolution, Record<VideoFps, [number, number, number]>> = {
  "720p": { 24: [2, 4, 6], 30: [2, 4, 6], 60: [3, 6, 9] },
  "1080p": { 24: [4, 8, 12], 30: [4, 8, 12], 60: [6, 12, 18] },
  "1440p": { 24: [8, 16, 20], 30: [8, 16, 20], 60: [12, 24, 30] },
  "2160p": { 24: [14, 22, 32], 30: [14, 22, 32], 60: [20, 32, 45] },
};

/**
 * qualityTierIndex maps a quality tier to its column in bitrateTableMbps's
 * [low, medium, high] triple, so bitrateForOutput resolves the bitrate without a
 * per-tier branch.
 */
const qualityTierIndex: Record<Quality, 0 | 1 | 2> = { high: 2, low: 0, medium: 1 };

/**
 * BITRATE_MBPS_MIN and BITRATE_MBPS_MAX bound an encoder bitrate override.
 *
 * Below ~1 Mbps the output looks muddy; above ~45 Mbps the file grows for negligible visual
 * gain. The ceiling is bitrateTableMbps's own top cell (2160p/60/high) rather than a
 * separate judgement, so a value the quality matrix offers is always one the bound accepts:
 * two numbers that agree by maintenance is how a UI comes to quote a bitrate a validator
 * then rejects. A validator of a plan's output reads them, and so does any encoder clamping a
 * caller-supplied override before handing it to the codec.
 */
export const BITRATE_MBPS_MIN = 1;
/** The highest encoder bitrate an override may state, in Mbps. */
export const BITRATE_MBPS_MAX = bitrateTableMbps["2160p"][60][qualityTierIndex.high];

/**
 * bitrateForOutput returns the recommended encoder bitrate in Mbps for a
 * resolution + frame rate + quality tier, read straight from bitrateTableMbps.
 * A custom output shows this derived value (rather than letting the user type a
 * raw Mbps) so the bitrate always matches the chosen fidelity; 24 fps shares the
 * 30 fps row (the encoder treats the two as one rate tier). The returned value
 * stays within {@link BITRATE_MBPS_MIN} and {@link BITRATE_MBPS_MAX}, with 2160p/60/high at
 * the 45 Mbps ceiling.
 *
 * @param resolution The output's vertical resolution.
 * @param fps The output's frame rate; 24 fps takes the 30 fps figures.
 * @param quality The quality tier: the column of the row read.
 * @returns The bitrate, in Mbps.
 */
export const bitrateForOutput = (
  resolution: VideoResolution,
  fps: VideoFps,
  quality: Quality,
): number => bitrateTableMbps[resolution][fps][qualityTierIndex[quality]];

/**
 * estimatedVideoSizeMb estimates the encoded file size in decimal megabytes for a
 * constant-bitrate recording: the megabits the bitrate carries over the flight's length, stated
 * in megabytes through {@link convertDataSize}, eight bits to a byte.
 *
 * It is the figure the review step shows beside the chosen encoder settings, a rough "this clip
 * is about N MB" rather than a byte-exact prediction: the variable-bitrate encoder lands close to
 * its target, not on it. Pure, so the review surface recomputes it from the plan alone.
 *
 * @param bitrateMbps The encoder's target bitrate, in Mbps.
 * @param durationMs The recording's length, in milliseconds.
 * @returns The size, in decimal megabytes.
 */
export const estimatedVideoSizeMb = (bitrateMbps: number, durationMs: number): number =>
  convertDataSize(bitrateMbps * (durationMs / MILLISECONDS_PER_SECOND), "megabit", "megabyte");

/**
 * containerExtension is the file extension the container of an output format carries: `mp4` for
 * "mp4", `webm` for the two VP codecs.
 *
 * The one statement of it, in a module that reaches no encoder and no renderer. An encoder reads
 * it for the container it opens, and a run reads it for the result it answers before any encoder
 * exists (a cancel, a map with no recorder, a recording that could not start), so each names the
 * file the run writes.
 */
export const containerExtension = (format: CameraOutputFormat): "mp4" | "webm" =>
  format === "mp4" ? "mp4" : "webm";

/**
 * aspectRatio returns the numeric width/height ratio for a frame aspect (16:9
 * landscape, 9:16 portrait, or 1:1 square), so a preview surface can size its box to
 * whatever the plan's output targets (a portrait preset frames the map 9:16, not the
 * landscape default). A pure mapping with no encoder side, kept beside the presets that
 * set the aspect.
 */
export const aspectRatio = (aspect: CameraAspect): number => {
  if (aspect === "9:16") {
    return 9 / 16;
  }

  if (aspect === "1:1") {
    return 1;
  }

  return 16 / 9;
};

/**
 * SUGGESTED_LENGTH_MIN_MS and SUGGESTED_LENGTH_MAX_MS bound the suggested flight
 * length to 20 s to 120 s, the window a plan's target duration is taken in.
 * suggestVideoLengthMs clamps to this
 * range so a very short or very long itinerary never proposes a duration the plan would
 * reject.
 */
const SUGGESTED_LENGTH_MIN_MS = 20_000;
const SUGGESTED_LENGTH_MAX_MS = 120_000;

/**
 * suggestVideoLengthMs proposes a flight duration (ms) for an itinerary from its length:
 * roughly one second per kilometer plus a 10 s establishing cushion, rounded to
 * whole seconds, then clamped to the slider window [20 s, 120 s]. It is the
 * "Suggested" default the length control seeds: a 30 km itinerary lands near 40 s, a
 * 200 km itinerary saturates at the 120 s ceiling, and any sub-10 km itinerary floors at
 * 20 s. Pure, so the control and any preview can recompute it from the itinerary alone.
 *
 * @param routeLengthMeters The itinerary's length, in meters.
 */
export const suggestVideoLengthMs = (routeLengthMeters: number): number => {
  const seconds = Math.round(routeLengthMeters / METERS_PER_KILOMETER + 10);

  return Math.min(
    Math.max(seconds * MILLISECONDS_PER_SECOND, SUGGESTED_LENGTH_MIN_MS),
    SUGGESTED_LENGTH_MAX_MS,
  );
};
