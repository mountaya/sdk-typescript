/**
 * `@mountaya/elements/camera` plans a flight over a route, with nothing to draw it on.
 *
 * A camera plan is a value: a mode, an encoder output, a list of keyframes anchored by progress
 * along the route rather than by wall-clock time, and the maths that turns those into one pose per
 * frame. None of it touches a renderer, a store, a bus or a tool context, so a consumer building
 * their own flythrough over their own GeoJSON gets the same generators, the same resolved track,
 * the same terrain-clearance pass and the same profile overlay samples that the studio's video
 * wizard runs on.
 *
 * **Opt-in, and renderer-free.** The root barrel does not mirror it: a consumer drawing a map has
 * no use for a bitrate table, and the trajectory maths is not something an elevation chart should
 * carry. Importing this entry is the decision to plan a flight.
 *
 * **It carries no zod.** Every closed vocabulary here is an `as const` tuple in
 * `./rules/vocabulary.ts` and every shape is an interface; `@mountaya/studio` builds the schemas
 * from them for the one place a plan is untrusted: arriving over the tool seam from a control, a
 * generator or an agent. A Dart or Swift port keeps the same direction, since a vocabulary that
 * exists only inside a schema is one every other language retypes by hand.
 *
 * {@link VideoFlightEngine} flies a plan over a map it is handed through a structural interface,
 * and names no renderer. The MapLibre client it drives, the recorder and the overlay are
 * `@mountaya/elements/video`, which needs a canvas and an encoder. This is the half that needs
 * neither.
 */

export {
  type BoundingBox,
  defaultVideoFlightProfile,
  type RecordingCamera,
  type RecordOutput,
  type RecordProfile,
  type UnitFormatOptions,
  type VideoFlight,
  VideoFlightEngine,
  type VideoFlightMap,
  type VideoFlightOptions,
  type VideoFlightOutcome,
  type VideoFlightProfile,
  type VideoFlightRecording,
  type VideoFlightStatus,
  type VideoProgress,
  type VideoRecordingResult,
} from "./engines/videoFlight.js";
export {
  type ClearanceAdjustment,
  type ClearanceFrame,
  type ClearanceOptions,
  resolveClearanceAdjustments,
  type TerrainSampler,
} from "./rules/clearance.js";
export { type BoundsCamera, type BoundsCameraOptions, cameraForBounds } from "./rules/fit.js";
export {
  type CameraPlanGenerator,
  cameraPlanGenerators,
  type GeneratorParams,
  generateChasePlan,
  generateCinematicPlan,
  generateDronePlan,
  generateHelicopterPlan,
  generateOverviewPlan,
  generateSmartPlan,
  modeEyeHeightMeters,
  neutralDirectorPlan,
} from "./rules/modes.js";
export {
  type CameraOutput,
  type CameraPlan,
  type CameraPlanInput,
  type CameraShot,
  createCameraPlan,
  DEFAULT_TARGET_DURATION_MS,
  defaultCameraOutput,
  defaultCameraShot,
  insertShotSorted,
  type RouteGeometry,
  type ShotCamera,
} from "./rules/plan.js";
export {
  type CameraPlanner,
  measuredCameraPlanner,
  synchronousCameraPlanner,
} from "./rules/planner.js";
export {
  aspectRatio,
  BITRATE_MBPS_MAX,
  BITRATE_MBPS_MIN,
  bitrateForOutput,
  estimatedVideoSizeMb,
  suggestVideoLengthMs,
  type VideoPresetTemplate,
  videoPresets,
} from "./rules/presets.js";
export {
  type ProfileSample,
  type ProfileSource,
  resolveProfileSamples,
  type SegmentSpan,
} from "./rules/profileSamples.js";
export {
  bearingDegBetween,
  cumulativeMeters,
  cursorAtFraction,
  elevationAtFraction,
  itineraryToRouteGeometry,
  type LngLat,
  pointAtMeters,
  type RouteCursor,
  routeLengthMeters,
  slopeDegAtFraction,
  tangentBearingAtMeters,
} from "./rules/route.js";
export { sameRouteContent } from "./rules/routeContent.js";
export { planDurationMs } from "./rules/spline.js";
export { capturesSweptViewports } from "./rules/sweptViewports.js";
export {
  clearanceStrideFor,
  posePlanSignature,
  representativeStillFraction,
  resolveCameraTrack,
  resolveFrameProgressions,
  resolveRouteMarkers,
} from "./rules/track.js";
export {
  CAMERA_ASPECTS,
  CAMERA_BEARING_MODES,
  CAMERA_FPS,
  CAMERA_MODES,
  CAMERA_OUTPUT_FORMATS,
  CAMERA_RESOLUTIONS,
  type CameraAspect,
  type CameraBearingMode,
  type CameraFps,
  type CameraMode,
  type CameraOutputFormat,
  type CameraResolution,
  PROFILE_DESIGNS,
  type ProfileDesign,
  QUALITY_TIERS,
  type Quality,
  VIDEO_PRESETS_AVAILABLE,
  VIDEO_RECORDING_PHASES,
  type VideoPreset,
  type VideoRecordingPhase,
} from "./rules/vocabulary.js";
export {
  altitudeToZoom,
  CINEMATIC_EYE_HEIGHT_METERS,
  DEFAULT_VIEWPORT_HEIGHT_PX,
  groundMetersPerPixel,
  POINT_ZOOM,
  viewportGroundSpanMeters,
  type ZoomLimitReached,
  zoomControlsDisabled,
  zoomLimitReached,
  zoomToAltitude,
} from "./rules/zoom.js";
