import type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/rules/camera.js";
import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import type { UnitFormatOptions } from "../../profile/rules/units.js";
import { notifyListeners } from "../../rules/listeners.js";
import { type CameraPlan, type RouteGeometry, refuseUnplannablePlan } from "../rules/plan.js";
import { type CameraPlanner, synchronousCameraPlanner } from "../rules/planner.js";
import type { ProfileSource } from "../rules/profileSamples.js";
import { continuousLine } from "../rules/route.js";
import { holdsRouteContent, type RouteContent, routeContentOf } from "../rules/routeContent.js";
import { planDurationMs } from "../rules/spline.js";
import { capturesSweptViewports } from "../rules/sweptViewports.js";
import { clearanceStrideFor, posePlanSignature, resolveRouteMarkers } from "../rules/track.js";
import type { ProfileDesign, VideoRecordingPhase } from "../rules/vocabulary.js";

// Published from here, where a flight takes and answers them, and declared beside the recorder,
// the bounds and the unit options they describe. A consumer of the camera entry names them in a
// flight's signatures, and reaches them without the editor's renderer.
export type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/rules/camera.js";
export type { BoundingBox } from "../../geo/rules/types.js";
export type { UnitFormatOptions } from "../../profile/rules/units.js";

/**
 * Authoring and running one fly-through, with no product around it.
 *
 * This is the orchestration between a camera plan and a map: resolve the plan to poses against
 * whatever terrain is loaded, warm the tiles the flight will cross, fly it live, capture it, and
 * report progress while that happens. `VideoRunEngine` of `@mountaya/elements/video` owns a
 * single RUN (the abort signal, the camera it restores to, the moving dot). This owns the SESSION: the plan being
 * authored, the route it is anchored to, the overlay settings, the progress a UI reads, and the
 * resolved-pose cache that makes a burst of plan edits cheap. It is a fly-through over a route a
 * host holds, with no product around it: no itinerary id, no entitlement, no store, no bus.
 *
 * It names no renderer: the map is declared structurally and every type it reads is
 * renderer-free, so `@mountaya/elements/camera` publishes it. A consumer recording with MapLibre
 * builds the map from `@mountaya/elements/video`, and `@mountaya/studio` flies its video wizard
 * on it with no renderer in its graph.
 *
 * **State, subscribe, commands, teardown**, in that order, because it is the contract a
 * binding is written against. `getSnapshot` and `subscribe` are `useSyncExternalStore`'s two
 * arguments exactly, so a React binding is a few lines; they are equally a Vue `shallowRef` or a
 * Svelte store, which is the property that makes this the layer a second framework binds to rather
 * than a layer it reimplements. Nothing here imports React.
 */

/**
 * The map surface a flight drives, declared structurally.
 *
 * Structural rather than `MapClient`, for the same reason `CollabDispatch` is: a flight needs a
 * few methods, and a consumer driving their own renderer should be able to satisfy it without
 * adopting a platform-agnostic command interface built for a tool bus. `MapLibreClient` satisfies
 * it by having the right shape, and so does a test double.
 *
 * `prewarmTerrain` and `warmPoses` are two warms and not one, which looks redundant until the
 * failure is named. `prewarmTerrain` frames the route's bounds and settles the DEM, so the
 * clearance pass reads real peak heights rather than null: without it a flight plans through a
 * mountain. `warmPoses` jumps the camera through the flight's own viewports at the flight's own
 * ZOOM, so the capture loop films loaded tiles rather than black ones. The first is about the
 * plan; the second is about the picture.
 */
export interface VideoFlightMap {
  /**
   * jumpToPose lands the camera on one full pose immediately, with no animation.
   *
   * The full pose and not a centre: a scrubbed frame has to match the pitch and bearing the flight
   * would be at that fraction, or the scrubber shows a picture the video never contains.
   */
  jumpToPose: (pose: RecordingCamera) => void;
  /**
   * prewarmTerrain frames the route's bounds and resolves once the DEM under them has settled.
   *
   * The box of a route across the antimeridian runs past 180 or below -180, the form a
   * renderer frames across the line.
   */
  prewarmTerrain: (bounds: BoundingBox) => Promise<void>;
  previewPoses: (
    poses: RecordingCamera[],
    options: {
      focusGlyphUrl?: string | undefined;
      markers?: [number, number][] | undefined;
      onProgress?: ((progress: VideoProgress) => void) | undefined;
      planDurationMs?: number | undefined;
      signal: AbortSignal;
    },
  ) => Promise<void>;
  recordPoses: (
    poses: readonly RecordingCamera[],
    output: RecordOutput,
    options: {
      focusGlyphUrl?: string | undefined;
      markers?: [number, number][] | undefined;
      onProgress?: ((progress: VideoProgress) => void) | undefined;
      profile?: RecordProfile | undefined;
      signal: AbortSignal;
      /**
       * Whether the caller has just warmed these very poses' viewports, every frame's zoom and
       * pitch included, so the recorder captures without a warm pass of its own. Absent or
       * false, the recorder warms them first.
       */
      warmed?: boolean | undefined;
      /** Whether the brand mark is composited into each frame. Absent, the recorder decides. */
      watermark?: boolean | undefined;
    },
  ) => Promise<VideoRecordingResult>;
  sampleTerrainElevation: (lngLat: [number, number]) => number | null;
  warmPoses: (poses: readonly RecordingCamera[], signal?: AbortSignal) => Promise<void>;
}

/**
 * The elevation overlay burnt into the frame, and the units it is written in.
 *
 * The units are the FLIGHT's rather than the surrounding application's, which is the whole reason
 * they are here: a video is shared with people who are not the author, so a French creator
 * exporting for an American audience states imperial on the export without touching what their own
 * screen reads in. `language` doubles as the BCP 47 locale the numbers are formatted with.
 */
export interface VideoFlightProfile {
  readonly design: ProfileDesign;
  readonly enabled: boolean;
  readonly language: UnitFormatOptions["language"];
  readonly length: UnitFormatOptions["length"];
  readonly pace: UnitFormatOptions["pace"];
  readonly slope: UnitFormatOptions["slope"];
}

/**
 * The overlay a flight opens with: off, the graph design, metric, degrees and a speed
 * stated per unit of time, in English.
 */
export const defaultVideoFlightProfile: VideoFlightProfile = {
  design: "graph",
  enabled: false,
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
};

/**
 * What a flight is doing, as a subscriber reads it.
 *
 * A discriminated union rather than a pair of booleans and a number, because the states carry
 * different payloads: idle carries none, a preview carries how far through it is, a parked camera
 * carries where it rests, and a recording carries how far through it is plus which phase the
 * work is in. A progress bar at 100% during `encoding` is a muxer finalising a long file, and a
 * readout that could not say so reads as a hang.
 *
 * `parked` is the camera at rest on a frame of the flight, where a {@link VideoFlightEngine.seek}
 * left it: `fraction` is how far through the flight that frame is, between 0 and 1. It is a kind
 * of its own, apart from `previewing`, so a transport draws Play over a parked camera and Pause
 * over a preview under way, and a scrubber reads its position off either.
 */
export type VideoFlightStatus =
  | { readonly kind: "idle" }
  | { readonly fraction: number; readonly kind: "parked" }
  | { readonly fraction: number; readonly kind: "previewing" }
  | { readonly fraction: number; readonly kind: "recording"; readonly phase: VideoRecordingPhase };

/** Everything a UI renders from, and the whole of what `subscribe` announces a change to. */
export interface VideoFlight {
  /**
   * The activity silhouette the moving focus dot masks over its white disc, or null for a plain
   * disc. A URL rather than a glyph name: what artwork an activity has is the caller's vocabulary.
   */
  readonly activityGlyphUrl: string | null;
  readonly plan: CameraPlan;
  readonly profile: VideoFlightProfile;
  /**
   * Where the overlay's per-frame readouts are resolved from. Null leaves the overlay unpainted.
   */
  readonly profileSource: ProfileSource | null;
  /** The flattened route the plan is anchored to. Null until a caller supplies one. */
  readonly route: RouteGeometry | null;
  readonly status: VideoFlightStatus;
}

/**
 * Why a flight did not run, as a value rather than a throw.
 *
 * `recordPoses` already resolves rather than rejecting, and a preview that was cancelled is the
 * normal case rather than an error, so the whole surface answers the same way. `aborted` covers a
 * caller's cancel, a newer run replacing this one and a dispose, whenever each lands, the terrain
 * warm-up included: they are indistinguishable to the run that stopped, and a caller that needs
 * to tell them apart knows which one it asked for.
 *
 * `failed` is the one refusal that carries a payload, the `error` the flight stopped on: a throw
 * from the map or the planner, or a fraction that is no number. A thrown value that is no
 * `Error` arrives wrapped in a `MountayaElementsRejectionError` that holds it as the cause. A
 * subscriber that throws is no failure of the flight, and never arrives here.
 */
export type VideoFlightOutcome =
  | { readonly ok: true }
  | { readonly error: Error; readonly ok: false; readonly reason: "failed" }
  | { readonly ok: false; readonly reason: "aborted" | "no-map" | "no-route" };

/**
 * A finished recording, or why there is not one.
 *
 * `failed` is the one refusal that carries a payload, the `error` the run stopped on, because a
 * caller has something to tell its user there: the recorder's own (a missing `mediabunny`, a
 * surface, frame capture or encoder that could not be built, a capture or encode that threw), or
 * a throw from the map or the planner before the first frame. `aborted` is a cancel, as in
 * {@link VideoFlightOutcome}. `unavailable` is a recording that could not start, which nobody
 * cancelled: no recorder wired to the map, no drawing buffer to read, a canvas under the minimum
 * size, no 2D context to composite in, a first frame that read black. `no-frames` is a result with
 * no blob, no cancel and no error, which the shipped recorder never resolves and a map a host
 * supplies may.
 */
export type VideoFlightRecording =
  | { readonly blob: Blob; readonly extension: string; readonly ok: true }
  | { readonly error: Error; readonly ok: false; readonly reason: "failed" }
  | {
      readonly ok: false;
      readonly reason: "aborted" | "no-frames" | "no-map" | "no-route" | "unavailable";
    };

/**
 * VideoFlightOptions is what a {@link VideoFlightEngine} is built with: the plan it opens on, and
 * optionally the map it drives, where the plan is resolved, how many resolved flights it keeps
 * and whether a recording carries the brand mark.
 */
export interface VideoFlightOptions {
  /**
   * The plan a flight opens on. Required, because there is no default worth inventing: a plan
   * names a mode, an output and a keyframe list, and `cameraPlanGenerators` builds one from a
   * route in a line.
   */
  readonly plan: CameraPlan;
  /**
   * The map the flight drives. Omitted or null, every run answers `no-map` and the state still
   * works, which is what lets a caller author a plan before a canvas exists.
   */
  readonly map?: VideoFlightMap | null | undefined;
  /**
   * Where a plan is turned into per-frame poses. Defaults to resolving on the calling thread,
   * which is what the studio does; `measuredCameraPlanner` answers whether anything else is
   * warranted.
   */
  readonly planner?: CameraPlanner | undefined;
  /**
   * How many resolved flights to memoize. Four covers a session's working set (the current
   * preview, the record's full-density resolve, and a recent edit or two) while keeping the
   * retained per-frame pose arrays to a handful.
   *
   * A whole number, 0 or more. At 0 no flight is kept and every run resolves again.
   *
   * @default 4
   */
  readonly poseCacheSize?: number | undefined;
  /**
   * Whether a recording carries the brand mark, handed to the map's `recordPoses` as it is.
   * `false` takes the mark off every frame. Left out, nothing is handed over and the recorder
   * behind the map decides, which composites the mark.
   *
   * It governs the mark and nothing else: tile attribution is the renderer's to draw, and no
   * value here removes it. The file the mark is read from is stated where the recorder is built,
   * on `VideoRunEngine`. {@link VideoFlightEngine.setWatermark} states it again later.
   */
  readonly watermark?: boolean | undefined;
}

/** The command a failure is named after when what was thrown is no `Error`. */
type VideoFlightCommand = "Preview" | "Recording" | "Seek";

/** The resolved flight one cache entry holds, with the plan and the route it was resolved for. */
interface ResolvedFlight {
  readonly markers: [number, number][];
  readonly plan: CameraPlan;
  readonly planDurationMs: number;
  readonly poses: RecordingCamera[];
  readonly route: RouteGeometry;
}

/** A warm in progress: the route revision it is for, and what every flight that wants it awaits. */
interface TerrainWarm {
  readonly revision: number;
  settled: Promise<void>;
}

/**
 * A flight warm in progress: a {@link TerrainWarm} with the handle that ends its sweep early, and
 * the flights waiting on it, each as the answer to whether it has let go of the camera: a preview
 * whose run was stopped, a seek a newer flight overtook. A sweep every one of them has left moves
 * the camera for nobody, and a pause or a stop ends it.
 */
interface FlightWarm extends TerrainWarm {
  readonly controller: AbortController;
  readonly waiters: Set<() => boolean>;
}

/**
 * The run a preview or a record holds: the handle that stops it, which of the two it is, and
 * whether a preview's flight has begun.
 */
interface FlightRun {
  readonly controller: AbortController;
  /**
   * Whether the preview has stated its first `previewing` status. A run that replaced a flight in
   * the air keeps the status that flight left until it flies, so the status alone does not say
   * the flight is this run's.
   */
  flying: boolean;
  readonly kind: "preview" | "record";
  readonly signal: AbortSignal;
}

/** A record's own sweep in progress: a {@link TerrainWarm} with the run's signal it ends on. */
interface RecordWarm extends TerrainWarm {
  readonly signal: AbortSignal;
}

const DEFAULT_POSE_CACHE_SIZE = 4;

/** The fewest vertices a line a flight follows holds: one vertex has no direction to fly in. */
const ROUTE_VERTICES_MIN = 2;

/**
 * A route's bounding box, or null when it has no usable coordinates.
 *
 * Read off the route as one continuous line, so a route across the antimeridian is boxed the
 * short way round, with `east` past 180 or `west` below -180: the box of its longitudes as
 * written is the whole world's width, and a warm that frames it settles no tile the flight
 * crosses.
 */
const routeBounds = (route: RouteGeometry): BoundingBox | null => {
  let west = Number.POSITIVE_INFINITY;
  let south = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;

  for (const [lng, lat] of continuousLine(route.line)) {
    if (lng === undefined || lat === undefined) {
      continue;
    }

    west = Math.min(west, lng);
    south = Math.min(south, lat);
    east = Math.max(east, lng);
    north = Math.max(north, lat);
  }

  return Number.isFinite(west) ? [west, south, east, north] : null;
};

/**
 * flightError is the error a `failed` outcome carries: what the map or the planner threw, as
 * {@link errorFrom} turns a caught value into an `Error`. A value that is no `Error` arrives as
 * a `MountayaElementsRejectionError` holding it as its cause, so the field always has a message a
 * caller can show, whatever was thrown.
 */
const flightError = (flight: VideoFlightCommand, cause: unknown): Error =>
  errorFrom(cause, `${flight} failed.`);

/**
 * poseCacheSizeFrom reads how many flights the engine memoizes, refusing a count no cache keeps.
 *
 * @throws {MountayaElementsError} When the size is not a whole number, 0 or more. `NaN` never
 * trims the cache and a negative evicts every flight as it is stored, so either would read as a
 * setting while holding nothing to it.
 */
const poseCacheSizeFrom = (size: number | undefined): number => {
  if (size === undefined) {
    return DEFAULT_POSE_CACHE_SIZE;
  }

  if (!Number.isInteger(size) || size < 0) {
    throw new MountayaElementsError(
      `VideoFlightEngine: poseCacheSize is ${String(size)}; pass a whole number of flights, 0 ` +
        `or more, or omit it for ${DEFAULT_POSE_CACHE_SIZE}.`,
    );
  }

  return size;
};

/**
 * planFrom reads a plan a caller hands over, refusing the members no flight can be planned with.
 *
 * The compiler holds each of them for a caller it type-checks, and `createCameraPlan` refuses the
 * same members as it builds a plan, through the one rule both read
 * ({@link refuseUnplannablePlan}). This is for the plans neither saw: one read back from storage,
 * or composed in JavaScript. A bitrate above 0 and outside the encoder's window is taken as it
 * is, because the recorder clamps it.
 *
 * @throws {MountayaElementsError} Naming `plan`, when it is no object, as a key never written
 * reads back `null`. Naming the member as `plan.member`, when `output` is no object, `shots`
 * no array or an entry of `shots` no object, when `version` is not 1, when
 * `targetDurationMs` is not a finite number above 0, when `output.fps` is not one of the frame
 * rates a plan records at, when a stated `output.bitrateMbps` is not a finite number above 0, or
 * when a shot holds a number that is not finite, a `holdMs` below 0 or a `speedScale` at or
 * below 0.
 */
const planFrom = (plan: CameraPlan): CameraPlan => {
  refuseUnplannablePlan("VideoFlightEngine", plan, "plan");

  return plan;
};

/**
 * Whether a recording result states that the run could not start, as opposed to a cancel. A
 * result that states no `reason` beside its `cancelled` is a cancel.
 */
const couldNotStart = (result: VideoRecordingResult): boolean => result.reason === "unavailable";

/**
 * VideoFlightEngine authors and runs one fly-through over a route a host holds: it holds the
 * plan, the route and the overlay settings, previews the flight on the map, pauses and plays it
 * on, records it to a video file, and parks the camera at any point of it.
 *
 * The contract a binding is written against is state, subscribe, commands, teardown.
 * {@link getSnapshot} answers the state, the same object until something changes, and
 * {@link subscribe} hears every change, so the two are `useSyncExternalStore`'s arguments as they
 * are. The commands (`setPlan`, `setRoute`, `setProfile`, `preview`, `play`, `pause`, `seek`,
 * `stop`, `record`, `abort`) write it, and a run answers an outcome rather than rejecting.
 * {@link dispose} ends every run and lets go of the map, which the engine never owns.
 *
 * Recording needs a map built with `preserveDrawingBuffer` and the `mediabunny` peer, which
 * `@mountaya/elements/video` loads only when a recording starts.
 *
 * @example
 * ```ts
 * import { MountayaMap } from "@mountaya/elements";
 * import {
 *   cameraPlanGenerators,
 *   type RouteGeometry,
 *   VideoFlightEngine,
 * } from "@mountaya/elements/camera";
 * import { MapLibreViewClient, VideoRunEngine } from "@mountaya/elements/video";
 *
 * declare const map: MountayaMap;
 * declare const route: RouteGeometry;
 *
 * const flight = new VideoFlightEngine({
 *   map: new MapLibreViewClient(map, { video: new VideoRunEngine(map.raw, map.events) }),
 *   plan: cameraPlanGenerators.overview(route, { targetDurationMs: 20_000 }),
 * });
 * flight.setRoute(route);
 * flight.subscribe(() => console.log(flight.getSnapshot().status.kind));
 *
 * const result = await flight.record();
 * if (result.ok) {
 *   console.log(`flight.${result.extension}`, result.blob.size);
 * }
 * flight.dispose();
 * ```
 */
export class VideoFlightEngine {
  private flight: VideoFlight;
  private readonly listeners = new Set<() => void>();
  private readonly map: VideoFlightMap | null;
  private readonly planner: CameraPlanner;
  private readonly poseCacheSize: number;
  private watermark: boolean | undefined;

  /**
   * The run in flight. One at a time: every preview and record stops the run before it as it
   * starts, because two flights over one map would fight for the camera.
   */
  private run: FlightRun | null = null;

  /**
   * How far through the flight a preview that {@link pause} stopped in the air had flown, which
   * {@link play} flies on from. Null when no flight is paused.
   */
  private pausedAt: number | null = null;

  /**
   * The memoized flights, an insertion-ordered LRU. Keyed on the pose-affecting plan fields, the
   * route's revision, whether this is the full-density record resolve or a decimated preview one,
   * and the DEM epoch, so a format-only edit collapses onto the same key and reuses the flight,
   * while a resolve cached against a cold DEM is dropped once the flight warm lands.
   */
  private readonly poseCache = new Map<string, ResolvedFlight>();

  /** Bumped when the flight terrain warms, which is what invalidates a cold-DEM resolve. */
  private demEpoch = 0;

  /**
   * Advanced each time the route's content is read and differs from {@link routeContent}: as
   * {@link setRoute} is handed a route, and as a flight begins. The warm guards and the pose
   * cache name a route by it, so telling two routes apart costs one walk per `setRoute` and one
   * per flight, each ending at the first difference.
   */
  private routeRevision = 0;

  /** What the held route held when it was last read, or null while no route is held. */
  private routeContent: RouteContent | null = null;

  /** The route revision each warm has already run for, so neither repeats. */
  private terrainWarmedRevision: number | null = null;
  private flightWarmedRevision: number | null = null;

  /** The terrain warm in progress, which a flight asked for meanwhile over the same route joins. */
  private terrainWarm: TerrainWarm | null = null;

  /**
   * The flight warm in progress, shared the same way. One sweep at a time moves the camera, and
   * the engine holds the handle that ends it: {@link abort}, {@link dispose}, another route and
   * a record, which sweeps for itself, each end it.
   */
  private flightWarm: FlightWarm | null = null;

  /**
   * The sweep a record makes for itself, while it is in progress. It is the flight's sweep over
   * that route, so a flight asked for meanwhile joins it and starts none of its own. It ends on
   * the record's run and on nothing else, which is why it is held apart from
   * {@link flightWarm}: another route set meanwhile ends a shared sweep, and leaves a record on
   * the route it began with.
   */
  private recordWarm: RecordWarm | null = null;

  /**
   * The settling of every map call that still holds the camera: the run in flight's, and that of
   * each flight stopped since whose `previewPoses` or `recordPoses` has yet to settle. A seek
   * parks the camera once all of them have let go of it.
   */
  private readonly landings = new Set<Promise<void>>();

  /**
   * Whether a seek stopped a flight and no status has replaced the one that flight left. A
   * stopped flight's own exit commits nothing, so its status is settled by the seek that
   * stopped it or, when that seek was overtaken, by the one that parks or fails in its place.
   * {@link commit} clears it on every status it states.
   */
  private seekStoppedFlight = false;

  /** The last encoded recording, so a save does not re-encode. */
  private lastRecording: { blob: Blob; extension: string } | null = null;

  /** Aborted by {@link dispose}, and the signal a seek resolves under, since it holds no run. */
  private readonly disposal = new AbortController();

  /** Whether {@link dispose} has run, read off the one signal it aborts. */
  private get disposed(): boolean {
    return this.disposal.signal.aborted;
  }

  /**
   * Advanced by every flight asked for, a seek included, and by {@link abort}. A seek holds no
   * run, so it reads this after each of its awaits to learn whether a newer preview, record or
   * seek was asked for since it began, or an abort, and leaves the camera alone when one was.
   */
  private flightSequence = 0;

  /**
   * @throws {MountayaElementsError} When `poseCacheSize` is not a whole number, 0 or more, when
   * the plan is no object, or when it holds a member no flight can be planned with.
   * {@link setPlan} lists them.
   */
  constructor(options: VideoFlightOptions) {
    this.map = options.map ?? null;
    this.planner = options.planner ?? synchronousCameraPlanner();
    this.poseCacheSize = poseCacheSizeFrom(options.poseCacheSize);
    this.watermark = options.watermark;
    this.flight = {
      activityGlyphUrl: null,
      plan: planFrom(options.plan),
      profile: defaultVideoFlightProfile,
      profileSource: null,
      route: null,
      status: { kind: "idle" },
    };
  }

  // -----------------------------------------------------------------------------------------
  // State
  // -----------------------------------------------------------------------------------------

  /**
   * getSnapshot returns the current flight, by reference.
   *
   * Stable between changes, deliberately: it is `useSyncExternalStore`'s second argument, and a
   * fresh object per call makes React's own tearing check loop forever. Every command below
   * replaces the object rather than mutating it, so identity IS the change signal.
   */
  getSnapshot(): VideoFlight {
    return this.flight;
  }

  /**
   * subscribe registers a listener for every change, and returns its own unsubscribe.
   *
   * A listener that throws keeps no other listener from being told and changes no command's
   * answer: a setter, {@link abort} and {@link reset} throw nothing, and a preview, a record or
   * a seek answers for the flight alone. What the listener threw is the subscribing program's
   * own fault, and it reaches the runtime as an uncaught error on a microtask, once per change
   * the listener threw at.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The last encoded recording, or null. Held so a save does not re-encode what was just made. */
  get recording(): { blob: Blob; extension: string } | null {
    return this.lastRecording;
  }

  // -----------------------------------------------------------------------------------------
  // Commands
  // -----------------------------------------------------------------------------------------

  /**
   * setPlan replaces the plan. Does not abort a run: a plan edit mid-preview takes on the next.
   *
   * @throws {MountayaElementsError} Naming `plan`, when it is no object. Naming the member,
   * when `output` is no object, `shots` no array or an entry of `shots` no object, when
   * `version` is not 1, when `targetDurationMs` is
   * not a finite number above 0, when `output.fps` is not 24, 30 or 60, when a stated
   * `output.bitrateMbps` is not a finite number above 0, or when a shot holds a number that is
   * not finite, a `holdMs` below 0 or a `speedScale` at or below 0: what `createCameraPlan`
   * refuses, by the same rule. The plan the engine held stands.
   */
  setPlan(plan: CameraPlan): void {
    this.commit({ plan: planFrom(plan) });
  }

  /**
   * setRoute anchors the flight to a route, and resets both warm guards when it changes.
   *
   * Reset on CONTENT, so a re-supplied identical route keeps its warms. A different route has
   * different terrain under it and different tiles to settle, so neither warm carries over, and
   * a flight warm still sweeping the route before it ends at its next stop.
   *
   * The route is held as the object it is given, never copied for a reader, and its content is
   * read here and again as each preview, record and seek begins. So a route edited in place (a
   * track that grows by a push) is flown as it stands when the next flight is asked for, with
   * its warms run again, whether or not it is handed over a second time.
   *
   * A line of fewer than two vertices is held as it is given and flown as no route: every run
   * over it answers `no-route`.
   *
   * Another route stops a preview flying the one before it, and lands a `previewing` or a
   * `parked` status on idle: the camera would fly, or rest on, a route the engine has let go
   * of, under a status that says otherwise. It forgets a paused flight as well, so the next
   * {@link play} flies the route that arrived from its first frame. A preview still in its
   * warm-up flies the route that arrived, and a record flies the route it began with.
   */
  setRoute(route: RouteGeometry | null): void {
    const content = this.routeContent;
    const changed =
      route === null || content === null
        ? (route === null) !== (content === null)
        : !holdsRouteContent(route, content);

    if (!changed) {
      this.commit({ route });

      return;
    }

    this.routeChanged(route);
    const status = this.flight.status.kind;
    if (status !== "previewing" && status !== "parked") {
      this.commit({ route });

      return;
    }

    // A preview in the air flies poses of the route that leaves. One still in its warm-up has
    // flown nothing, and flies the route that arrived.
    if (status === "previewing" && this.run?.kind === "preview" && this.run.flying) {
      this.run.controller.abort();
      this.run = null;
    }

    this.commit({ route, status: { kind: "idle" } });
  }

  /**
   * setProfile merges a partial overlay update over the current one.
   *
   * A merge rather than a replacement, because every caller changes one field (the enable flag, a
   * unit, the design), and a replacement would make each of those restate the others.
   */
  setProfile(profile: Partial<VideoFlightProfile>): void {
    this.commit({ profile: { ...this.flight.profile, ...profile } });
  }

  /** setProfileSource sets where the overlay's per-frame readouts are resolved from. */
  setProfileSource(profileSource: ProfileSource | null): void {
    this.commit({ profileSource });
  }

  /**
   * setWatermark sets whether a recording carries the brand mark, as the `watermark` option
   * states it: `false` takes the mark off every frame, and `undefined` leaves the recorder to
   * decide.
   *
   * A record reads it as its capture begins, so one still in its warm-up takes the value set
   * meanwhile. It changes no flight, warm or memoized pose, and announces nothing: the mark is
   * no part of the snapshot.
   */
  setWatermark(watermark: boolean | undefined): void {
    this.watermark = watermark;
  }

  /** setActivityGlyph sets the silhouette the moving focus dot masks, or null for a plain disc. */
  setActivityGlyph(activityGlyphUrl: string | null): void {
    this.commit({ activityGlyphUrl });
  }

  // -----------------------------------------------------------------------------------------
  // Running
  // -----------------------------------------------------------------------------------------

  /**
   * preview flies the plan live over the map from its first frame, encoding nothing, and reports
   * progress. It forgets a flight {@link pause} stopped.
   *
   * Paced to the plan's own wall-clock so the rehearsal runs at the speed the recording will and
   * dwells on holds: a preview that ran at frame rate would mislead about both.
   *
   * The run opens before the two warms rather than after them. Both warms move the camera and can
   * take seconds on a cold cache, which is when a caller reaches for {@link pause}: a run opened
   * after them would leave a pause, an abort, a dispose or a newer flight during the warm with
   * nothing to stop, and the fly would start anyway. A stop there answers `aborted`, starts no
   * further warm and flies no frame.
   *
   * The flight is of the plan and the route the engine holds once both warms have settled. A
   * route set during a warm is warmed in turn, the DEM over its bounds and then its viewports,
   * before any pose is resolved over it.
   *
   * It never rejects. A map or a planner that throws answers `failed` with the error it stopped
   * on. A throw that follows a stop answers `aborted`, because the caller asked the run to
   * stop. A subscriber that throws changes neither ({@link subscribe}). Every exit ends the run
   * and lands on idle unless a newer one holds it by then.
   */
  preview(): Promise<VideoFlightOutcome> {
    return this.startPreview(false);
  }

  /**
   * play flies the plan on from where a flight was stopped, as {@link preview} flies it.
   *
   * It resumes a preview {@link pause} stopped in the air, from the frame nearest where it was and
   * over the rest of the plan's wall-clock. Over a `parked` status it flies on from the frame
   * {@link seek} parked the camera on, as a player plays on from where its reader put the head.
   * It flies from the first frame when there is neither, and when nothing is left to fly past the
   * frame it would start on. A play stopped in its warm-up flies nothing, and keeps where it was
   * to fly on from for the next one.
   */
  play(): Promise<VideoFlightOutcome> {
    return this.startPreview(true);
  }

  /**
   * startPreview is {@link preview} and {@link play}: it opens the run, reads where the flight
   * flies on from, and answers what the fly settled on.
   */
  private async startPreview(resume: boolean): Promise<VideoFlightOutcome> {
    const map = this.map;
    if (!map) {
      return { ok: false, reason: "no-map" };
    }

    const run = this.beginRun("preview");
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    this.readRoute();
    const status = this.flight.status;
    if (!resume) {
      this.pausedAt = null;
    } else if (this.pausedAt === null && status.kind === "parked") {
      // Read as the play is asked for: the status moves once the flight begins, and a play
      // stopped in its warm-up keeps the frame for the next.
      this.pausedAt = status.fraction;
    }

    let outcome: VideoFlightOutcome;
    try {
      outcome = await this.flyPreview(map, run);
    } catch (cause) {
      // A map may end a warm or a fly on its signal by rejecting, and the run stopped then
      // because the caller asked it to.
      outcome = run.signal.aborted
        ? { ok: false, reason: "aborted" }
        : { error: flightError("Preview", cause), ok: false, reason: "failed" };
    }

    return this.endRun(run, outcome);
  }

  /**
   * flyPreview is {@link preview} and {@link play} from their first warm to the end of their
   * fly, under the run they opened. It throws what the map or the planner threw, which they
   * answer.
   */
  private async flyPreview(map: VideoFlightMap, run: FlightRun): Promise<VideoFlightOutcome> {
    await this.warmRoute(() => run.signal.aborted);
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    const resolved = await this.resolve({ pass: "preview", signal: run.signal });
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    if (!resolved) {
      return { ok: false, reason: "no-route" };
    }

    const lastIndex = Math.max(0, resolved.poses.length - 1);
    const resumeAt = Math.min(lastIndex, Math.round((this.pausedAt ?? 0) * lastIndex));
    // Nothing is left to fly past the last frame, so a flight that would start there starts over.
    const from = resumeAt === lastIndex ? 0 : resumeAt;
    const startFraction = lastIndex === 0 ? 0 : from / lastIndex;
    this.pausedAt = null;
    run.flying = true;
    this.commit({ status: { fraction: startFraction, kind: "previewing" } });
    await this.fly(
      map.previewPoses(from === 0 ? resolved.poses : resolved.poses.slice(from), {
        ...(this.flight.activityGlyphUrl === null
          ? {}
          : { focusGlyphUrl: this.flight.activityGlyphUrl }),
        markers: from === 0 ? resolved.markers : resolved.markers.slice(from),
        onProgress: (progress) => {
          // A frame reported after the run was stopped is not this flight's to state.
          if (this.run === run) {
            this.commit({
              status: {
                fraction: startFraction + progress.fraction * (1 - startFraction),
                kind: "previewing",
              },
            });
          }
        },
        planDurationMs: resolved.planDurationMs * (1 - startFraction),
        signal: run.signal,
      }),
    );

    return run.signal.aborted ? { ok: false, reason: "aborted" } : { ok: true };
  }

  /**
   * record captures one frame per pose and encodes them, reporting progress with its phase.
   *
   * Resolved at full density (stride 1), where a preview resolves at the decimated clearance
   * stride, so the artifact is what the plan describes rather than what was cheap to rehearse.
   *
   * The run opens before the terrain warm, for the reason {@link preview} gives, and the flight
   * warm inside the resolve takes its signal: a stop, an abort or a dispose during either warm
   * answers `aborted`, starts no further warm and captures no frame. Over a route a flight can
   * follow, the status reads `recording` in its `preparing` phase from the moment the run opens,
   * so a reader sees the press land while the terrain warms.
   *
   * A run stopped before the recorder answers keeps nothing: it answers `aborted`, whatever the
   * map resolved, since a recorder a host supplies may finish a file after its signal aborted.
   *
   * It never rejects. A recorder that fails, or a map or planner that throws on the way to the
   * first frame, answers `failed` with the error it stopped on, and a throw that follows an abort
   * answers `aborted`, because the caller asked the run to stop. A subscriber that throws
   * changes neither ({@link subscribe}). A recording
   * the map could not start answers `unavailable`, which is no cancel: the result states
   * `reason: "unavailable"` beside its `cancelled`. Every exit ends the run and lands on idle
   * unless a newer run holds it by then, so a caller holding a recording state always has an
   * outcome to settle it on.
   *
   * The record flies the plan and the route it began with. One set while it warms takes on the
   * next flight, so the poses, the encoder's output and the overlay's samples stay those of one
   * plan. The brand mark is the one {@link setWatermark} or the `watermark` option last stated,
   * read as the capture begins.
   */
  async record(): Promise<VideoFlightRecording> {
    const map = this.map;
    if (!map) {
      return { ok: false, reason: "no-map" };
    }

    const run = this.beginRun("record");
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    this.readRoute();

    // A record sweeps the flight for itself, under its own signal, so a sweep an earlier flight
    // left running ends here: two would fight for the camera.
    this.endFlightWarm();

    if (this.flyableRoute()) {
      this.commit({ status: { fraction: 0, kind: "recording", phase: "preparing" } });
    }

    let outcome: VideoFlightRecording;
    try {
      outcome = await this.flyRecording(map, run);
    } catch (cause) {
      // A map may end a warm or a capture on its signal by rejecting, and the run stopped then
      // because the caller asked it to.
      outcome = run.signal.aborted
        ? { ok: false, reason: "aborted" }
        : { error: flightError("Recording", cause), ok: false, reason: "failed" };
    }

    return this.endRun(run, outcome);
  }

  /**
   * flyRecording is {@link record} from its terrain warm to the recorder's answer, under the run
   * it opened. It throws what the map or the planner threw, which `record` answers.
   */
  private async flyRecording(map: VideoFlightMap, run: FlightRun): Promise<VideoFlightRecording> {
    // A subscriber told of `preparing` may have stopped the run already.
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    await this.prewarmRoute();
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    // Whether this record swept, for itself, the very viewports it captures: the recorder then
    // captures without a second sweep. Poses from the cache were swept by nobody this time, and a
    // frame the clearance pass moved shows ground the sweep never framed.
    let swept = false;
    const resolved = await this.resolve({
      onSwept: () => {
        swept = true;
      },
      pass: "record",
      signal: run.signal,
    });
    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    if (!resolved) {
      return { ok: false, reason: "no-route" };
    }

    const profile = this.recordProfile(resolved);
    const result = await this.fly(
      map.recordPoses(resolved.poses, resolved.plan.output, {
        ...(this.flight.activityGlyphUrl === null
          ? {}
          : { focusGlyphUrl: this.flight.activityGlyphUrl }),
        markers: resolved.markers,
        onProgress: (progress) => {
          // The recorder reports a frame once it is encoded and reads its signal at the top of
          // the next one, so a frame in flight when the run was stopped still reports.
          if (this.run === run) {
            this.commit({
              status: { fraction: progress.fraction, kind: "recording", phase: progress.phase },
            });
          }
        },
        ...(profile === undefined ? {} : { profile }),
        signal: run.signal,
        ...(swept ? { warmed: true } : {}),
        ...(this.watermark === undefined ? {} : { watermark: this.watermark }),
      }),
    );

    if (run.signal.aborted) {
      return { ok: false, reason: "aborted" };
    }

    if (result.error !== undefined) {
      return { error: result.error, ok: false, reason: "failed" };
    }

    if (couldNotStart(result)) {
      return { ok: false, reason: "unavailable" };
    }

    if (result.cancelled) {
      return { ok: false, reason: "aborted" };
    }

    if (!result.blob) {
      return { ok: false, reason: "no-frames" };
    }

    this.lastRecording = { blob: result.blob, extension: result.extension };

    return { blob: result.blob, extension: result.extension, ok: true };
  }

  /**
   * seek parks the camera on the pose the flight is at, a fraction of the way through.
   *
   * It aborts any live fly first (a seek that did not would be overwritten by the next preview
   * frame), resolves the flight, and jumps to the nearest frame's FULL pose. The status is left
   * reading `parked` at the requested fraction rather than idle, because that is what a
   * scrubber reads to position itself: the camera is parked mid-flight, not stopped.
   *
   * The pose is of the plan and the route the engine holds as the camera lands. One set while
   * the seek waits, on a warm or on a stopped flight that still holds the camera, is warmed and
   * resolved before the seek parks.
   *
   * The fraction is clamped rather than validated, so a scrubber dragged past its own track is a
   * camera at an endpoint instead of a failure a UI has to render. A fraction that is no number
   * (`NaN`, or a value of another type from a caller the compiler does not check) has no end to
   * clamp to: the seek answers `failed` and touches nothing.
   *
   * A seek waits on the warms like any flight and starts neither twice: one asked for while a
   * warm over the same route is in progress joins it, so a scrubber dragged on a cold route sweeps
   * the camera once. A {@link pause} or a {@link stop} takes no camera, so a seek in its warm-up
   * goes on to park, and the sweep it waits on goes on with it. A seek that parks forgets a
   * paused flight: the next {@link play} flies on from the frame it parked on.
   *
   * A stopped flight lets go of the camera before the seek parks it, whoever stopped it: this
   * seek, a seek before it, an {@link abort} or a newer flight. The seek waits for the map's
   * `previewPoses` or `recordPoses` to settle on the aborted signal, because a run restores the
   * camera it found as it settles, which for a record is once the frame in flight has ended, and
   * that restore would land on top of the parked pose.
   *
   * A seek after {@link dispose}, or one whose warms a dispose overtook, answers `aborted` and
   * leaves the camera where it is: a disposed engine does not move the map it let go of. A dispose
   * during the terrain warm starts no flight warm, and one during the flight warm ends its sweep
   * at the next stop, as an {@link abort} does. A seek a newer preview, record or seek overtook
   * during its warms answers `aborted` as well and leaves the camera to the newer one, so a scrub
   * that lands late never aborts a flight asked for after it, nor parks the camera over a later
   * scrub.
   *
   * It never rejects. A map or a planner that throws answers `failed` with the error it stopped
   * on and leaves the status as it was, or on idle when a seek had stopped a flight whose status
   * nothing had replaced: this seek, or one it overtook before that one parked. A seek that
   * answers `no-route` settles such a status the same way. A subscriber that throws changes
   * none of it ({@link subscribe}).
   */
  async seek(fraction: number): Promise<VideoFlightOutcome> {
    const map = this.map;
    if (!map) {
      return { ok: false, reason: "no-map" };
    }

    if (this.disposed) {
      return { ok: false, reason: "aborted" };
    }

    // Refused before it counts as a flight asked for, so it overtakes no seek still warming.
    // The kind is read for a caller the compiler does not check: `Math.max` turns what is no
    // number into NaN, which would park nothing and state a fraction of NaN.
    if (typeof fraction !== "number" || Number.isNaN(fraction)) {
      return {
        error: new MountayaElementsError(
          `VideoFlightEngine: seek's fraction is ${String(fraction)}; pass a number, which is ` +
            "held between 0 and 1.",
        ),
        ok: false,
        reason: "failed",
      };
    }

    this.readRoute();
    this.flightSequence += 1;
    const sequence = this.flightSequence;
    // A seek installs no run of its own, so it is overtaken rather than aborted: by a dispose, by
    // an abort, or by a newer preview, record or seek asked for while it warms.
    const overtaken = (): boolean => this.disposed || this.flightSequence !== sequence;

    let outcome: VideoFlightOutcome;
    try {
      outcome = await this.park(map, fraction, overtaken);
    } catch (cause) {
      outcome = overtaken()
        ? { ok: false, reason: "aborted" }
        : { error: flightError("Seek", cause), ok: false, reason: "failed" };
    }

    // A parked seek has stated where the camera rests, and an overtaken one leaves the status to
    // what overtook it. Any other exit settles the status of a flight a seek stopped: that
    // flight's own exit commits nothing, and no run is held to land it on idle.
    if (outcome.ok || overtaken() || !this.seekStoppedFlight) {
      return outcome;
    }

    return this.land(outcome);
  }

  /**
   * park is {@link seek} from its first warm to the pose it lands on. `overtaken` answers
   * whether a dispose, an abort or a newer flight has taken the camera since the seek began. It
   * throws what the map or the planner threw, which `seek` answers.
   */
  private async park(
    map: VideoFlightMap,
    fraction: number,
    overtaken: () => boolean,
  ): Promise<VideoFlightOutcome> {
    for (;;) {
      await this.warmRoute(overtaken);
      if (overtaken()) {
        return { ok: false, reason: "aborted" };
      }

      const plan = this.flight.plan;
      const revision = this.routeRevision;

      const resolved = await this.resolve({ pass: "preview", signal: this.disposal.signal });
      if (overtaken()) {
        return { ok: false, reason: "aborted" };
      }

      if (!resolved) {
        return { ok: false, reason: "no-route" };
      }

      // Any run still held began before this seek, and its next frame would overwrite the pose.
      // One stopped in its warm-up had stated no status, so it leaves none to settle.
      if (this.run) {
        this.run.controller.abort();
        this.run = null;
        this.seekStoppedFlight ||= this.flight.status.kind !== "idle";
      }

      this.pausedAt = null;

      // A stopped flight holds the camera until its map call settles, and restores the pose it
      // found as it does. That holds for the run stopped above and for one stopped earlier.
      if (this.landings.size > 0) {
        await Promise.all(this.landings);
        if (overtaken()) {
          return { ok: false, reason: "aborted" };
        }
      }

      // A plan or a route set while the seek waited is the one the engine holds, and the pose
      // resolved before it belongs to a flight the engine has let go of: the seek warms and
      // resolves again, over what it holds now.
      this.readRoute();
      if (plan !== this.flight.plan || revision !== this.routeRevision) {
        continue;
      }

      const at = Math.min(1, Math.max(0, fraction));
      const pose = resolved.poses[Math.round(at * Math.max(0, resolved.poses.length - 1))];
      if (pose) {
        map.jumpToPose(pose);
      }

      this.commit({ status: { fraction: at, kind: "parked" } });

      return { ok: true };
    }
  }

  /**
   * invalidatePoses drops the memoized flights without touching the terrain warms.
   *
   * What a PLAN edit needs, and the distinction from {@link reset} is the expensive half: a new
   * plan resolves to different poses over the same ground, so the pose cache is stale and the
   * warms are not. Clearing both would re-run a visible multi-second camera sweep on every shot
   * nudge.
   */
  invalidatePoses(): void {
    this.poseCache.clear();
  }

  /**
   * reset returns the engine to the state a fresh session starts in: no run, no caches, no
   * warms, no recording, no paused flight, status idle. The plan and the route are left alone:
   * a caller that wants those changed says so.
   *
   * It throws nothing, whatever a subscriber throws as the idle is announced
   * ({@link subscribe}).
   */
  reset(): void {
    this.abort();
    this.poseCache.clear();
    this.terrainWarmedRevision = null;
    this.flightWarmedRevision = null;
    this.demEpoch = 0;
    this.lastRecording = null;
  }

  /**
   * pause stops the run in flight and lands on idle, remembering how far a preview in the air
   * had flown, which {@link play} flies on from.
   *
   * A preview stopped in its warm-up had flown nothing, so the flight paused before it stays
   * paused. It takes no camera: a {@link seek} in its warm-up goes on to park, and a flight warm
   * it waits on goes on sweeping. A sweep only stopped flights wait on ends at its next stop.
   * With nothing running it lands a `parked` status on idle. Idempotent.
   */
  pause(): void {
    // A `previewing` status with no run held is a flight a seek stopped, whose frame the seek
    // parks on in its place, and one under a run still in its warm-up is the flight that run
    // replaced.
    const status = this.flight.status;
    if (
      this.run?.kind === "preview" &&
      this.run.flying &&
      status.kind === "previewing" &&
      Number.isFinite(status.fraction)
    ) {
      this.pausedAt = Math.min(1, Math.max(0, status.fraction));
    }

    this.stopRun();
  }

  /**
   * stop stops the run in flight, forgets a paused flight and lands on idle, and answers which
   * run it stopped: `"preview"` for a preview or a play in the air or in its warm-up,
   * `"record"` for a recording, and null when nothing was running.
   *
   * Like {@link pause} it takes no camera: a {@link seek} in its warm-up goes on to park. The run
   * a stop ends answers `aborted`. Idempotent, and safe with nothing running.
   */
  stop(): "preview" | "record" | null {
    const stopped = this.run?.kind ?? null;
    this.pausedAt = null;
    this.stopRun();

    return stopped;
  }

  /**
   * abort stops whatever is running, a seek in its warm-up included, forgets a paused flight and
   * lands on idle.
   *
   * Idempotent, and safe with nothing running, which is what lets a UI wire it to a close button
   * and an unmount without either of them checking first.
   *
   * A seek still in its warm-up holds no run, so the abort overtakes it the way a newer flight
   * does: it answers `aborted` when its warm settles and parks no camera. A flight warm in
   * progress ends its sweep at the next stop, whichever flight began it.
   */
  abort(): void {
    this.flightSequence += 1;
    this.endFlightWarm();
    this.pausedAt = null;

    if (this.run) {
      this.run.controller.abort();
      this.run = null;
    }

    if (this.flight.status.kind !== "idle") {
      this.commit({ status: { kind: "idle" } });
    }
  }

  /**
   * dispose aborts the run, drops every listener and forgets the caches.
   *
   * Idempotent. It does NOT dispose the map: the engine was handed one and does not own it,
   * which is the same one-way dependency `VideoRunEngine` keeps. For the same reason it starts
   * nothing on the map after it: a warm in progress holds a signal this aborts, which ends its
   * sweep at the next stop, and a preview, record or seek still in its warm-up, or asked for
   * later, answers `aborted` without warming again, flying, capturing or parking the camera.
   *
   * A disposed engine keeps the snapshot it showed. Nothing is announced after a dispose, so a
   * reader that still holds the engine reads the status it last saw, a flight in progress
   * included, and no later command changes it.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposal.abort();

    this.abort();
    this.listeners.clear();
    this.poseCache.clear();
    this.lastRecording = null;
  }

  // -----------------------------------------------------------------------------------------
  // Internals
  // -----------------------------------------------------------------------------------------

  /**
   * commit replaces the snapshot and announces it. A no-op after dispose.
   *
   * It never throws. Every listener is told through {@link notifyListeners}, one that throws
   * included, and the first thing a listener threw is surfaced once they all have been, so no
   * command has to decide what a listener's exception does to a flight. The snapshot is replaced
   * before anyone is told, so what a later reader holds is the change, whatever a listener did
   * with it.
   */
  private commit(patch: Partial<VideoFlight>): void {
    if (this.disposed) {
      return;
    }

    this.flight = { ...this.flight, ...patch };
    if (patch.status !== undefined) {
      // A status stated since a seek stopped a flight replaces the one that flight left.
      this.seekStoppedFlight = false;
    }

    notifyListeners(this.listeners);
  }

  /**
   * beginRun opens the one run a flight holds, aborting the one before it, and advances the
   * {@link flightSequence} a seek in its warm-up reads.
   *
   * After {@link dispose} the run is born aborted and is not held, so every entry point answers
   * `aborted` before it touches the map: a disposed engine was handed its map and let go of it.
   */
  private beginRun(kind: FlightRun["kind"]): FlightRun {
    const controller = new AbortController();
    const run: FlightRun = { controller, flying: false, kind, signal: controller.signal };
    if (this.disposed) {
      controller.abort();

      return run;
    }

    this.flightSequence += 1;
    this.run?.controller.abort();
    this.run = run;

    return run;
  }

  /**
   * stopRun is {@link pause} and {@link stop} past what each remembers: it stops the run in
   * flight, ends a flight warm only stopped flights wait on, and lands on idle. It advances no
   * {@link flightSequence}, so a seek in its warm-up goes on to park.
   */
  private stopRun(): void {
    if (this.run) {
      this.run.controller.abort();
      this.run = null;
    }

    const warm = this.flightWarm;
    if (warm && [...warm.waiters].every((stopped) => stopped())) {
      this.endFlightWarm();
    }

    if (this.flight.status.kind !== "idle") {
      this.commit({ status: { kind: "idle" } });
    }
  }

  /**
   * endRun lands on idle unless a newer run has already replaced this one, and answers the
   * outcome the run settled on, as {@link land} reads it.
   */
  private endRun<Outcome extends VideoFlightOutcome | VideoFlightRecording>(
    run: FlightRun,
    outcome: Outcome,
  ): Outcome {
    if (this.run !== run) {
      return outcome;
    }

    this.run = null;

    return this.land(outcome);
  }

  /** land commits idle and answers the outcome the flight settled on. */
  private land<Outcome extends VideoFlightOutcome | VideoFlightRecording>(
    outcome: Outcome,
  ): Outcome {
    this.commit({ status: { kind: "idle" } });

    return outcome;
  }

  /**
   * routeChanged names a route whose content differs from the one last read: it keeps the new
   * content, advances the revision the warms and the pose cache are keyed on, ends a flight warm
   * still sweeping the content before it, and forgets a flight paused over it.
   */
  private routeChanged(route: RouteGeometry | null): void {
    this.routeContent = route === null ? null : routeContentOf(route);
    this.routeRevision += 1;
    this.endFlightWarm();
    this.poseCache.clear();
    this.pausedAt = null;
  }

  /**
   * readRoute reads the held route against the content it held when it was last read, as a
   * flight begins: the route is the caller's own object, and one edited in place since is
   * another route. One walk that ends at the first difference, small beside a resolve.
   */
  private readRoute(): void {
    const route = this.flight.route;
    if (
      route !== null &&
      this.routeContent !== null &&
      !holdsRouteContent(route, this.routeContent)
    ) {
      this.routeChanged(route);
    }
  }

  /**
   * endFlightWarm ends the flight warm in progress at its next stop, and lets go of it so a flight
   * asked for afterwards sweeps for itself and does not wait on a sweep that is ending.
   */
  private endFlightWarm(): void {
    this.flightWarm?.controller.abort();
    this.flightWarm = null;
  }

  /**
   * fly awaits a map call that holds the camera, keeping its settling among the
   * {@link landings} until it has settled, a stop of its run in between or not.
   */
  private async fly<T>(flight: Promise<T>): Promise<T> {
    const landing = flight.then(
      () => undefined,
      () => undefined,
    );
    this.landings.add(landing);

    try {
      return await flight;
    } finally {
      this.landings.delete(landing);
    }
  }

  /**
   * flyableRoute is the route a flight can follow, or null: no route, or a line of fewer than
   * {@link ROUTE_VERTICES_MIN} vertices, which has no direction to fly in and whose bounds frame
   * nothing.
   */
  private flyableRoute(): RouteGeometry | null {
    const route = this.flight.route;

    return route && route.line.length >= ROUTE_VERTICES_MIN ? route : null;
  }

  /**
   * prewarmRoute settles the DEM over the route's bounds, once per route.
   *
   * Before any resolve, because the clearance pass samples terrain through the live map: without
   * this it reads null and the flight plans a camera straight through a ridge. Once per route
   * because it is a visible camera move that can take seconds on a cold cache, and repeating it on
   * every play would make each transport action drag.
   *
   * A flight asked for while the warm is in progress awaits the one in progress. A warm that
   * rejects is not recorded as done, and rejects for every flight that waited on it.
   */
  private prewarmRoute(): Promise<void> {
    const map = this.map;
    const route = this.flyableRoute();
    const revision = this.routeRevision;
    if (!map || !route || this.terrainWarmedRevision === revision) {
      return Promise.resolve();
    }

    if (this.terrainWarm?.revision === revision) {
      return this.terrainWarm.settled;
    }

    const bounds = routeBounds(route);
    if (!bounds) {
      return Promise.resolve();
    }

    // Held before the warm begins, so a map that throws as it is called still clears it.
    const warm: TerrainWarm = { revision, settled: Promise.resolve() };
    this.terrainWarm = warm;
    warm.settled = (async () => {
      try {
        await map.prewarmTerrain(bounds);
        // A warm that outlived its route says nothing about the one set since.
        if (this.routeRevision === revision) {
          this.terrainWarmedRevision = revision;
        }
      } finally {
        if (this.terrainWarm === warm) {
          this.terrainWarm = null;
        }
      }
    })();

    return warm.settled;
  }

  /**
   * warmRoute warms the route the engine holds as a preview or a seek takes it: the DEM over its
   * bounds ({@link prewarmRoute}), then its flight's viewports ({@link warmFlight}), each once per
   * route.
   *
   * The route is read again after each warm. One set while a warm ran is the route the flight is
   * of, so it is warmed in turn, the DEM before the sweep, and no pose is resolved over terrain a
   * warm of another route settled. It settles once the route it last warmed is the one held, or
   * as soon as `stopped` answers true after a warm.
   *
   * @param stopped Whether the flight has let go of the camera: its run was stopped, or a newer
   * flight overtook it. The flight warm reads it to tell a sweep somebody still waits on from
   * one nobody does.
   */
  private async warmRoute(stopped: () => boolean): Promise<void> {
    for (;;) {
      this.readRoute();
      const revision = this.routeRevision;

      await this.prewarmRoute();
      this.readRoute();
      if (stopped()) {
        return;
      }

      if (revision !== this.routeRevision) {
        continue;
      }

      await this.warmFlight(stopped);
      this.readRoute();
      if (stopped() || revision === this.routeRevision) {
        return;
      }
    }
  }

  /**
   * warmFlight jumps the camera through the flight's own viewports, once per route.
   *
   * The sampler-free resolve is used for the warm pass (its centers and bearings match the final
   * poses, so warming against it loads exactly the tiles the flight crosses), and the DEM epoch is
   * bumped afterwards, which drops any resolve cached against the colder terrain.
   *
   * A flight asked for while the sweep is in progress awaits the one in progress, a record's own
   * sweep included ({@link sweepForRecord}): two sweeps over one route would fight for the
   * camera. The sweep takes a signal of its own, which {@link endFlightWarm} aborts. A warm cut
   * short covered part of the flight, so it is not recorded as done and the next flight warms
   * again.
   *
   * @param stopped Whether the waiting flight has let go of the camera, held among the sweep's
   * waiters while it waits.
   */
  private async warmFlight(stopped: () => boolean): Promise<void> {
    const map = this.map;
    const route = this.flyableRoute();
    const revision = this.routeRevision;
    if (!map || !route || this.flightWarmedRevision === revision) {
      return;
    }

    // A record's sweep over this route is the one in progress, unless its run was stopped: a
    // sweep that is ending covers part of the flight, and is not waited on. It ends on the
    // record's run alone.
    const recording = this.recordWarm;
    if (this.flightWarm?.revision !== revision && recording?.revision === revision) {
      if (!recording.signal.aborted) {
        await recording.settled;

        return;
      }
    }

    let warm = this.flightWarm;
    if (warm?.revision !== revision) {
      const controller = new AbortController();
      // Held before the sweep begins, so a planner or a map that throws as it is called clears it.
      const begun: FlightWarm = {
        controller,
        revision,
        settled: Promise.resolve(),
        waiters: new Set(),
      };
      this.flightWarm = begun;
      begun.settled = (async () => {
        try {
          await map.warmPoses(
            this.planner.resolveTrack(this.flight.plan, route),
            controller.signal,
          );
          if (!controller.signal.aborted) {
            this.flightWarmedRevision = revision;
            this.demEpoch += 1;
          }
        } finally {
          if (this.flightWarm === begun) {
            this.flightWarm = null;
          }
        }
      })();
      warm = begun;
    }

    warm.waiters.add(stopped);
    try {
      await warm.settled;
    } finally {
      warm.waiters.delete(stopped);
    }
  }

  /**
   * sweepForRecord jumps the camera through the sampler-free viewports of the flight a record is
   * about to capture, under the record's own run.
   *
   * It settles the DEM at flight zoom before the full-density resolve samples clearance. The
   * recorder skips its own warm pass only where the clearance pass moved no frame
   * ({@link capturesSweptViewports}): a frame it widened or tilted frames ground this sweep never
   * did.
   *
   * A record sweeps whenever its poses are not cached, whatever was warmed before, so the capture
   * never films a tile that has been let go since. The sweep is the flight's own over that
   * route, so it is held where {@link warmFlight} finds it: a seek asked for meanwhile waits on
   * it and starts no second sweep. One that runs to its end counts as the route's flight warm,
   * with the DEM epoch moved as `warmFlight` moves it. One its run cut short counts for nothing.
   *
   * @param track The sampler-free track of the plan and the route the record began with.
   * @param revision The route's revision as the record began.
   * @param signal The record's run.
   */
  private sweepForRecord(
    track: readonly RecordingCamera[],
    revision: number,
    signal: AbortSignal,
  ): Promise<void> {
    const map = this.map;
    if (!map) {
      return Promise.resolve();
    }

    // Held before the sweep begins, so a map that throws as it is called clears it.
    const warm: RecordWarm = { revision, settled: Promise.resolve(), signal };
    this.recordWarm = warm;
    warm.settled = (async () => {
      try {
        await map.warmPoses(track, signal);
        // A sweep that outlived its route says nothing about the one set since.
        if (!signal.aborted && this.routeRevision === revision) {
          this.flightWarmedRevision = revision;
          this.demEpoch += 1;
        }
      } finally {
        if (this.recordWarm === warm) {
          this.recordWarm = null;
        }
      }
    })();

    return warm.settled;
  }

  /**
   * resolve turns the plan into poses, markers and a duration, memoized.
   *
   * Returns null when there is no route a flight can follow, which is the one input a flight
   * cannot be invented without. The record pass warms the flight-zoom tiles first so the capture
   * never films an unloaded tile and the clearance sampler reads real peak heights; the preview
   * pass skips that internal warm because `preview` already ran it once per route.
   *
   * It also returns null when `signal` aborted before or during that warm, which its caller reads
   * off the signal: a warm never starts on a dead signal, because the sweep moves the camera and a
   * map a host supplies need not honour one; and the full-density resolve after it is the costliest
   * step a record takes before its first frame, so poses sampled against a half-warmed DEM do not
   * belong in the cache.
   *
   * The plan and the route are read once, as the resolve begins, and the flight it answers names
   * both. A plan or a route set while the record pass warms takes on the next flight: the one in
   * progress is resolved, stored and recorded for what it began with.
   */
  private async resolve(options: {
    /**
     * Told when the record pass swept the flight's viewports to their end and the poses it
     * resolved frame exactly the viewports swept.
     */
    onSwept?: (() => void) | undefined;
    pass: "preview" | "record";
    signal: AbortSignal;
  }): Promise<ResolvedFlight | null> {
    const route = this.flyableRoute();
    if (!route) {
      return null;
    }

    const plan = this.flight.plan;
    const revision = this.routeRevision;
    // Read again once the warm has settled: a flight warm that lands meanwhile moves the epoch.
    const key = (): string =>
      [posePlanSignature(plan), revision, options.pass, this.demEpoch].join("|");

    const cached = this.poseCache.get(key());
    if (cached) {
      // Refresh recency so the cap evicts the genuinely-oldest entry rather than this one.
      this.poseCache.delete(key());
      this.poseCache.set(key(), cached);

      return cached;
    }

    // The track the record pass swept, which the poses it resolves are compared against.
    let swept: readonly RecordingCamera[] | null = null;
    if (options.pass === "record") {
      if (options.signal.aborted) {
        return null;
      }

      swept = this.planner.resolveTrack(plan, route);
      await this.sweepForRecord(swept, revision, options.signal);
      if (options.signal.aborted) {
        return null;
      }
    }

    const resolved: ResolvedFlight = {
      markers: resolveRouteMarkers(plan, route),
      plan,
      planDurationMs: planDurationMs(plan),
      // A copy, once per resolve: the planner answers a readonly track, and the map's
      // `previewPoses` and `recordPoses` take the array a run hands them.
      poses: [
        ...this.planner.resolveTrack(
          plan,
          route,
          (lngLat) => this.map?.sampleTerrainElevation(lngLat) ?? null,
          options.pass === "record" ? 1 : clearanceStrideFor(plan, route),
        ),
      ],
      route,
    };

    if (swept !== null && capturesSweptViewports(swept, resolved.poses)) {
      options.onSwept?.();
    }

    // A route set during the warm cleared the cache for the route after it, and this flight is
    // over the one before.
    if (revision !== this.routeRevision) {
      return resolved;
    }

    this.poseCache.set(key(), resolved);
    if (this.poseCache.size > this.poseCacheSize) {
      const oldest = this.poseCache.keys().next().value;
      if (oldest !== undefined) {
        this.poseCache.delete(oldest);
      }
    }

    return resolved;
  }

  /**
   * recordProfile builds the overlay's recording input for a resolved flight, or nothing.
   *
   * All three inputs or none: the overlay is composited only when a caller enabled it AND both the
   * route and the profile source are present. The samples are resolved through the same planner and
   * the same frame progression as the poses, over the plan and the route the poses were resolved
   * for, so the readout on frame N describes the place frame N is looking at: index alignment is
   * the whole correctness condition here.
   */
  private recordProfile(resolved: ResolvedFlight): RecordProfile | undefined {
    const { profile, profileSource } = this.flight;
    if (!profile.enabled || !profileSource) {
      return undefined;
    }

    return {
      design: profile.design,
      format: {
        language: profile.language,
        length: profile.length,
        pace: profile.pace,
        slope: profile.slope,
        // The overlay states distance, elevation, grade and speed, and never a temperature,
        // so there is no scale here for a viewer to have chosen. Pinned rather than
        // carried on VideoFlightProfile, which would publish a setting with nothing to set.
        temperature: "celsius",
      },
      samples: this.planner.resolveSamples(resolved.plan, resolved.route, profileSource),
    };
  }
}
