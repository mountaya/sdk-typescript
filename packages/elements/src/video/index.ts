/**
 * Recording a map, and the elevation profile burnt into the frame.
 *
 * A camera plan in, an MP4 or WebM out: the run engine drives the map through each pose,
 * the frame capture reads pixels off the canvas, the encoder muxes them, and the profile
 * overlay and watermark are composited on the way past. It is the half of the studio that a
 * consumer either wants entirely or not at all, which is why it is an entry of its own.
 *
 * **`VideoFlightEngine` of `@mountaya/elements/camera` is the one to start from**, and its
 * docblock is the account of it. `VideoRunEngine` is one run under it; over the
 * `MapLibreViewClient` this entry publishes, the two are a whole fly-through, as
 * `examples/elements-video` shows.
 *
 * **This is the seam `@mountaya/elements/editor` cut rather than the code it cut it for.** The
 * facade holds `VideoSeam | undefined` and answers "unsupported" without one, so a
 * consumer drawing a route with the map elements never installs an encoder: `mediabunny` is
 * reached only from here, and only if this entry is imported. `VideoRunEngine` is what fills
 * that seam; a host constructs one and passes it to the client.
 *
 * **`videoEncoder.ts` is deliberately NOT on this barrel**, and what that buys is the
 * DECLARATIONS rather than the bundle. Its surface is typed in `mediabunny`'s own vocabulary
 * (`VideoCodec`, `OutputFormat`), so re-exporting it would put that package in this entry's
 * published `.d.ts`, and a consumer who imports the recorder would have to install the encoder's
 * TYPES whether or not they ever resolve its runtime. Off the barrel, `./video` type-checks with
 * the peer absent, which the consumer install matrix compiles.
 *
 * **The BUNDLE is kept clear of it separately**, because a barrel does not govern that half.
 * `videoRecorder.ts` defaults its `encoderFactory` to `createVideoEncoder`, so the module is
 * reachable; the build bundles the whole reachable graph into one file per entry and hoists every
 * static bare import to the top of it. So `createVideoEncoder` **awaits `import("mediabunny")`**
 * rather than importing it, and answers a `MountayaElementsError` naming the peer when it is
 * absent: `./video` builds with the encoder uninstalled, and only a consumer who actually starts
 * a recording resolves it. Unlike `terra-draw` under `./editor`, the muxer is this entry's DEFAULT
 * rather than its engine: a host that passes its own factory as the recorder's `encoderFactory`
 * seam, typed `RecorderSeams["encoderFactory"]`, never asks for it at all.
 * `@mountaya/studio-react` assembles a studio that records, so it declares the encoder outright.
 * `optionalPeers.test.ts` holds all three halves apart (hoisted, deferred, declared) for each
 * of this package's optional peers.
 *
 * The overlay a live surface draws is published in its own right rather than as recorder
 * internals: the studio renders the SAME designs through the SAME registry into a React canvas
 * beside the map, so a consumer showing an elevation strip without ever recording anything reads
 * the registry, the curve and the font loader here too. Its renderers take a 2D context and know
 * nothing about frames. The canvas primitives the shipped designs paint with are theirs, and stay
 * inside the package.
 */

export { buildVideoFocusMarkerElement, VideoRunEngine } from "./engines/videoRun.js";
export { type MapLibreClientOptions, MapLibreViewClient } from "./engines/viewClient.js";
export {
  type VideoOverlayStrings,
  videoOverlayStringsFor,
} from "./profileOverlay/rules/contract.js";
export { alongFlight, buildProfileCurve } from "./profileOverlay/rules/curve.js";
export { ensureOverlayFonts, OVERLAY_FONT_FAMILY } from "./profileOverlay/rules/fonts.js";
export { profileOverlayDesigns } from "./profileOverlay/rules/registry.js";
export type {
  NormalizedPoint,
  ProfileCurve,
  ProfileRenderer,
} from "./profileOverlay/rules/types.js";
export {
  MAX_TILE_CACHE_SIZE,
  resolveBitrateBps,
  resolveDimensions,
  type VideoDimensions,
  WATERMARK_INSET_PX,
  WATERMARK_REFERENCE_SHORT_SIDE,
  WATERMARK_WIDTH_PX,
} from "./rules/videoConstants.js";
export { createCanvasFrameCapture, type FrameCapture } from "./rules/videoFrames.js";
export { type PreviewMap, type PreviewPosesArgs, previewPoses } from "./rules/videoPreview.js";
export {
  type CanvasSurfaceOptions,
  createCanvasSurface,
  type MarkerPixel,
  type RecorderSeams,
  type RecorderSurface,
  type RecordingMap,
  type RecordPosesArgs,
  recordPoses,
} from "./rules/videoRecorder.js";
export { WATERMARK_URL } from "./rules/watermarkMark.js";
