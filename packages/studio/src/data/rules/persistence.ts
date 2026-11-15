import type { Geometry, LineString, Position } from "geojson";

import type {
  ItineraryCreateParams,
  ItineraryDuplicateParams,
  ItinerarySegment,
  ItineraryUpdateParams,
  ItineraryWaypoint,
  ItineraryWithDetails,
  Mountaya,
  SegmentConvertParams,
  SegmentCreateParams,
  SegmentGroupCreateParams,
  SegmentGroupUpdateParams,
  SegmentSplitParams,
  SegmentUpdateParams,
  ShareLink,
  WaypointCreateParams,
  WaypointUpdateParams,
} from "@mountaya/client";
import { MountayaElementsError, MountayaElementsNotFoundError } from "@mountaya/elements/errors";
import { buildGeometryCollection, extractLines, extractVias } from "@mountaya/elements/geo";
import { durationForSpeed, resolveSpeedKmh } from "@mountaya/elements/profile";

import {
  convertSegment,
  createItinerary,
  createSegment,
  createSegmentGroup,
  createWaypoint,
  deleteItinerary,
  deleteSegment,
  deleteSegmentGroup,
  deleteWaypoint,
  disableItineraryShareLink,
  duplicateItinerary,
  fetchItineraryShareLink,
  mergeSegment,
  mintItineraryShareLink,
  publishItinerary,
  rotateItineraryShareLink,
  splitSegment,
  unpublishItinerary,
  updateItinerary,
  updateSegment,
  updateSegmentGroup,
  updateWaypoint,
} from "../../itinerary/handlers/restItineraries.js";
import { fetchItineraryRecord } from "../../itinerary/handlers/restItineraryRecord.js";
import { withItineraryAnalysis, withSegmentAnalysis } from "../../itinerary/rules/analysis.js";
import type { ItinerarySurface } from "../../itinerary/rules/export.js";
import type { Activity } from "../../rules/types.js";
import type { Clock } from "../../seams/rules/clock.js";
import type { StudioIds } from "../../seams/rules/ids.js";
import {
  localPersistenceDrawer,
  memoryPersistenceDrawer,
  type StudioPersistenceDrawer,
} from "../../seams/rules/persistenceDrawer.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import { segmentLengthMeters } from "../../segments/rules/metrics.js";
import { SegmentDeleteNotEdgeError } from "./restErrors.js";

/**
 * StudioPersistence is where a committed write goes.
 *
 * A host mounting the studio can hand it preferences with nowhere to put them
 * ({@link createMemoryViewer}), a storage that keeps nothing ({@link memoryStudioStorage}) and a
 * save-file that refuses ({@link inertStudioSaveFile}), and a write has the same seam in front of
 * it. A demo, a docs example, a sandbox inside somebody else's Embedded Studio and a
 * preview of an itinerary the reader may not edit all need the same thing: an editor whose verbs
 * WORK, writing somewhere that is not a customer's itinerary.
 *
 * **Domain level, not wire level.** Every method speaks {@link ItineraryWithDetails},
 * {@link ItinerarySegment} and {@link ItineraryWaypoint}, exactly as the functions in
 * `itinerary/handlers/restItineraries.ts` and `itinerary/handlers/restItineraryRecord.ts` do, and
 * the member names are those functions' names minus their `client` argument. A wire-level seam (a fetch, a transport, a URL matcher)
 * would put every caller's knowledge of the REST surface into the implementation of the null
 * object, so a second implementation would have to reproduce the API rather than the behaviour.
 *
 * **The whole seam is one object and not one method per capability.** A host is choosing where
 * writes go, once, for the mount, and not per verb. A per-verb override would let a studio persist
 * segments to a customer's itinerary and waypoints to a sandbox, which is not a state any product
 * wants and is the kind of half-wiring that is discovered in the data rather than in the code.
 *
 * `restStudioPersistence` is the default and is what an unset seam resolves to.
 */
export interface StudioPersistence {
  /**
   * Whether a record this seam persisted can be read back from the itinerary vector tiles.
   *
   * An EXPLICIT fact rather than an inference, because the alternative is a renderer deciding
   * "this client looks local", which is the kind of magic that is wrong once and then impossible
   * to find. It is on the seam rather than on the host config because it is a property OF the
   * seam: whoever wrote the implementation knows whether their writes reach the tile server, and
   * nobody above them does.
   *
   * What reads it: `useStudioPreviewSync` in `@mountaya/studio-react`, and {@link writeThrough},
   * which reads an untiled seam's record back after a write. A persisted itinerary is
   * normally painted by the always-on `itinerary_lines` / `itinerary_points` tiles and repainted
   * by busting that cache, which is a server round trip. False, that round trip answers with the
   * itinerary as the server still has it, so the hook suppresses the tile copy and paints the
   * active itinerary out of the store instead. Without it a locally committed segment is drawn by
   * the edit engine and then vanishes the moment the engine tears down, while still showing in the
   * segment list and the elevation profile.
   */
  readonly tiled: boolean;
  /**
   * Switches which engine defines a segment's geometry, and answers the itinerary as the switch
   * left it: a re-derived geometry moves the boundaries the segment shares with its neighbours.
   */
  convertSegment: (
    itineraryId: string,
    segmentId: string,
    params: SegmentConvertParams,
  ) => Promise<ItineraryWithDetails>;
  /**
   * Creates the itinerary shell and answers it, or null for one that was saved and that this seam
   * cannot name: the API made the create and could not answer it again, with no `Location` to
   * read the itinerary at. The caller then reads its listings again and never sends the create a
   * second time. A seam that always knows what it made never answers null.
   */
  createItinerary: (params: ItineraryCreateParams) => Promise<ItineraryWithDetails | null>;
  /**
   * Adds a segment and answers it: appended at the tail of the chain, or, where `params` names
   * `before_segment_id`, inserted ahead of that segment, the chain renumbering behind it.
   */
  createSegment: (itineraryId: string, params: SegmentCreateParams) => Promise<ItinerarySegment>;
  createSegmentGroup: (
    itineraryId: string,
    params: SegmentGroupCreateParams,
  ) => Promise<ItineraryWithDetails>;
  createWaypoint: (itineraryId: string, params: WaypointCreateParams) => Promise<ItineraryWaypoint>;
  deleteItinerary: (itineraryId: string) => Promise<void>;
  deleteSegment: (itineraryId: string, segmentId: string) => Promise<void>;
  deleteSegmentGroup: (itineraryId: string, groupId: string) => Promise<ItineraryWithDetails>;
  deleteWaypoint: (itineraryId: string, waypointId: string) => Promise<void>;
  disableItineraryShareLink: (itineraryId: string) => Promise<void>;
  /**
   * Copies an itinerary and answers the copy, or null for a copy that was saved and that this seam
   * cannot name, as {@link StudioPersistence.createItinerary} answers it.
   */
  duplicateItinerary: (
    itineraryId: string,
    params: ItineraryDuplicateParams,
  ) => Promise<ItineraryWithDetails | null>;
  fetchItineraryRecord: (
    itineraryId: string,
    surface?: ItinerarySurface,
  ) => Promise<ItineraryWithDetails>;
  /**
   * Reads the itinerary's share link without setting one, and answers it, or `null` where none is
   * set. The share dialog asks it when it opens, so opening the dialog creates nothing.
   */
  fetchItineraryShareLink: (itineraryId: string) => Promise<ShareLink | null>;
  mergeSegment: (itineraryId: string, segmentId: string) => Promise<ItineraryWithDetails>;
  mintItineraryShareLink: (itineraryId: string) => Promise<ShareLink>;
  publishItinerary: (itineraryId: string) => Promise<ItineraryWithDetails>;
  rotateItineraryShareLink: (itineraryId: string) => Promise<ShareLink>;
  splitSegment: (
    itineraryId: string,
    segmentId: string,
    params: SegmentSplitParams,
  ) => Promise<ItineraryWithDetails>;
  unpublishItinerary: (itineraryId: string) => Promise<ItineraryWithDetails>;
  updateItinerary: (
    itineraryId: string,
    params: ItineraryUpdateParams,
  ) => Promise<ItineraryWithDetails>;
  updateSegment: (
    itineraryId: string,
    segmentId: string,
    params: SegmentUpdateParams,
  ) => Promise<ItinerarySegment>;
  updateSegmentGroup: (
    itineraryId: string,
    groupId: string,
    params: SegmentGroupUpdateParams,
  ) => Promise<ItineraryWithDetails>;
  updateWaypoint: (
    itineraryId: string,
    waypointId: string,
    params: WaypointUpdateParams,
  ) => Promise<ItineraryWaypoint>;
}

/**
 * restStudioPersistence writes through the Mountaya API, which is what every mount that does not
 * set a persistence does.
 *
 * A one-to-one binding and nothing else: each member is the function of the same name with the
 * client already applied. There is deliberately no logic here: a decision made in this wrapper
 * would be a decision the two null objects below could not see, and the point of the seam is that
 * the three are interchangeable from above.
 */
export const restStudioPersistence = (client: Mountaya): StudioPersistence => ({
  tiled: true,
  convertSegment: (itineraryId, segmentId, params) =>
    convertSegment(client, itineraryId, segmentId, params),
  createItinerary: (params) => createItinerary(client, params),
  createSegment: (itineraryId, params) => createSegment(client, itineraryId, params),
  createSegmentGroup: (itineraryId, params) => createSegmentGroup(client, itineraryId, params),
  createWaypoint: (itineraryId, params) => createWaypoint(client, itineraryId, params),
  deleteItinerary: (itineraryId) => deleteItinerary(client, itineraryId),
  deleteSegment: (itineraryId, segmentId) => deleteSegment(client, itineraryId, segmentId),
  deleteSegmentGroup: (itineraryId, groupId) => deleteSegmentGroup(client, itineraryId, groupId),
  deleteWaypoint: (itineraryId, waypointId) => deleteWaypoint(client, itineraryId, waypointId),
  disableItineraryShareLink: (itineraryId) => disableItineraryShareLink(client, itineraryId),
  duplicateItinerary: (itineraryId, params) => duplicateItinerary(client, itineraryId, params),
  fetchItineraryRecord: (itineraryId, surface) =>
    fetchItineraryRecord(client, itineraryId, surface),
  fetchItineraryShareLink: (itineraryId) => fetchItineraryShareLink(client, itineraryId),
  mergeSegment: (itineraryId, segmentId) => mergeSegment(client, itineraryId, segmentId),
  mintItineraryShareLink: (itineraryId) => mintItineraryShareLink(client, itineraryId),
  publishItinerary: (itineraryId) => publishItinerary(client, itineraryId),
  rotateItineraryShareLink: (itineraryId) => rotateItineraryShareLink(client, itineraryId),
  splitSegment: (itineraryId, segmentId, params) =>
    splitSegment(client, itineraryId, segmentId, params),
  unpublishItinerary: (itineraryId) => unpublishItinerary(client, itineraryId),
  updateItinerary: (itineraryId, params) => updateItinerary(client, itineraryId, params),
  updateSegment: (itineraryId, segmentId, params) =>
    updateSegment(client, itineraryId, segmentId, params),
  updateSegmentGroup: (itineraryId, groupId, params) =>
    updateSegmentGroup(client, itineraryId, groupId, params),
  updateWaypoint: (itineraryId, waypointId, params) =>
    updateWaypoint(client, itineraryId, waypointId, params),
});

/**
 * The `name` every {@link StudioPersistenceRefusedError} carries, so a log line says which
 * refusal it is.
 */
const PERSISTENCE_REFUSED_NAME = "StudioPersistenceRefusedError";

/**
 * StudioPersistenceRefusedError is a verb a local session cannot answer, said out loud.
 *
 * Thrown rather than returned, because that is how the layer above already works: `writeThrough`
 * rolls its optimistic patch back and re-throws anything it does not recognize, and the bus's
 * dispatch boundary classifies the throw into the failing `ToolResult` a surface renders. A
 * silent no-op would instead report success and change nothing, which is the one outcome a reader
 * cannot tell from a bug.
 *
 * The refusals are a decision, not a gap: publishing, sharing and duplicating are the verbs whose
 * whole meaning is an organization's real catalogue, and merge, split, a conversion and the
 * segment groups re-route neighbours server-side against terrain a local seam has never read.
 * Saying so is the same posture {@link createStaticViewer} takes.
 */
export class StudioPersistenceRefusedError extends MountayaElementsError {
  override readonly name: string = PERSISTENCE_REFUSED_NAME;
}

/** refusedError names the verb in the sentence a surface will render. */
const refusedError = (verb: string) =>
  new StudioPersistenceRefusedError(`${verb} is not available in a local studio session`);

/**
 * LocalPersistenceOptions seed a session and name the drawer it is kept in.
 *
 * `seed` is the fixture the session opens on, which is what makes a demo a demo rather than an
 * empty editor: a host hands over the records it wants read back, and every write lands on a copy
 * of them. `namespace` separates one session's drawer from another's under the same origin.
 *
 * `clock` and `ids` are the two determinism seams every rule in this package takes rather than
 * reaching for the platform: a studio rendered into a video frame twice must mint the same ids and
 * stamp the same instants twice. One left out is answered as an absent seam is everywhere in the
 * package: by the system clock and by the platform's UUID.
 */
export interface LocalPersistenceOptions {
  /**
   * Where the instant a write is stamped with comes from: a new record's `created_at` and the
   * itinerary's `updated_at`. A write under a clock that reads no instant rejects.
   *
   * @default The system clock.
   */
  clock?: Clock | undefined;
  /**
   * The default travel speed of an activity, in kilometers per hour, or null for an activity
   * the host holds none for.
   *
   * A segment whose `speed` is null travels at its activity's default, a figure of the activity
   * catalog that no record carries. Supplied, a speed write resolves the speed the segment held
   * and the one it takes through this read, as the API resolves them, so the stored `duration`
   * follows a change to or from the default as it follows a change between two speeds of the
   * segment's own. It is read for a write that carries a `speed`, with the itinerary's activity.
   *
   * A host wires it from the catalog it already holds, as it wires `route` from its client:
   * `defaultSpeedForActivity` over the capabilities of the activity of that id. An answer that
   * is no positive number, and a read that throws, are read as null.
   *
   * @default No read: a change to or from the activity's default leaves the `duration` the
   * segment holds.
   */
  defaultSpeed?: ((activityId: Activity["id"]) => number | null) | undefined;
  /**
   * Where the id of a new segment or waypoint comes from, behind the `local-` prefix.
   *
   * @default The platform's UUID.
   */
  ids?: StudioIds | undefined;
  /**
   * The name of the drawer, which separates one session's document from another's under the
   * same origin. A page showing three tenants' studios names three.
   *
   * @default "studio"
   */
  namespace?: string | undefined;
  /**
   * How to route a directions segment, for a session that wants its lines drawn.
   *
   * The one thing a local seam genuinely cannot do on its own, and the reason it is a seam of its
   * own rather than something this file reaches for. A directions segment's wire geometry is the
   * VIAS, not a line: the backend routes between them on write and echoes the routed LineString
   * back. Persist what the editor hands over and the segment lands with no line at all: it is in
   * the rail, in the count and nowhere on the map.
   *
   * Supplied, a directions write is routed first and the routed line is stored beside the vias,
   * which is the geometry the wire contract carries and the shape `draftSink` already builds for
   * an import draft. Unsupplied, or failing, the vias are persisted as handed over: a local
   * session does not invent a line it did not measure.
   *
   * A host wires this from the client it already holds: routing is a READ, and the whole point of
   * this seam is that only writes are local. It is not on {@link StudioPersistence} because it is
   * not a verb anything above dispatches; it is how this implementation answers one of them.
   */
  route?:
    | ((input: { activityId: string; vias: Position[] }) => Promise<LineString | null>)
    | undefined;
  /**
   * The itineraries the session opens on.
   *
   * A record is read from the drawer's document when the session wrote to it and from the seed
   * otherwise, the document winning for an id both hold. So a seed that gains an itinerary, or
   * rewords one nobody edited, reaches a visitor whose browser already holds a document, while
   * an itinerary the visitor changed stays theirs. A new `namespace` starts every visitor from
   * the seed again.
   *
   * @default No itinerary: every read rejects with a `MountayaElementsNotFoundError`.
   */
  seed?: ReadonlyArray<ItineraryWithDetails> | undefined;
}

/** The drawer a host that named none writes to. */
const DEFAULT_NAMESPACE = "studio";

/**
 * instantOf reads the clock as a `Date`, and refuses a reading that is no instant.
 *
 * A clock built on a start it could not parse reads `NaN`. A record stamped with it would hold
 * an Invalid Date, which the drawer stores as `null` and the first formatter downstream throws
 * on, far from the clock that caused it. So the reading is refused here, where the seam builds
 * the date.
 *
 * @throws {MountayaElementsError} When `clock.now()` answers no instant: `NaN`, an infinite
 * number, or one past the range a `Date` holds.
 */
const instantOf = (clock: Clock): Date => {
  const reading = clock.now();
  const instant = new Date(reading);
  if (Number.isNaN(instant.getTime())) {
    throw new MountayaElementsError(
      `local studio session: the clock seam reads no instant (${String(reading)}), so the write ` +
        "has no time to carry. Hand the session a clock whose now() answers epoch milliseconds.",
    );
  }

  return instant;
};

/**
 * withLocalMetrics fills in the numbers the backend computes, for the ones that can be computed
 * from the geometry alone.
 *
 * Distance and the four elevation readings, and no more. `gradient_*`, `speed_info` and the five
 * analysis bands are terrain reads: the server samples a DEM along the line to produce them, and
 * a client that invented them would be publishing a number with nothing behind it. They stay
 * null, which is the wire's own spelling for "not computed" and what every reader downstream
 * already renders as a blank.
 *
 * The elevation four are computed only when the geometry carries a z, which a routed line does
 * and a freehand line drawn on a 2D basemap does not. Same rule: measured or absent.
 *
 * Every line the geometry holds is measured, the lines of a `MultiLineString` included
 * ({@link extractLines}), and each by itself: the gap between the end of one line and the start
 * of the next is no distance travelled and no climb. The distance of a line is the great-circle
 * length the segment rail reads ({@link segmentLengthMeters}), and it is null when no line holds
 * two positions.
 */
const withLocalMetrics = (segment: ItinerarySegment): ItinerarySegment => {
  // Folded in one pass and never spread into Math.min and Math.max: a recorded track holds more
  // readings than a call takes arguments, and a spread past that throws a RangeError.
  let ascent = 0;
  let descent = 0;
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  let readings = 0;
  let distance: number | null = null;

  for (const line of extractLines(segment.geojson)) {
    if (line.coordinates.length > 1) {
      distance = (distance ?? 0) + segmentLengthMeters(line);
    }

    let previous: number | null = null;
    for (const position of line.coordinates) {
      const elevation = position[2];
      if (typeof elevation !== "number") continue;

      if (previous !== null) {
        const step = elevation - previous;
        if (step > 0) ascent += step;
        else descent -= step;
      }
      lowest = Math.min(lowest, elevation);
      highest = Math.max(highest, elevation);
      previous = elevation;
      readings += 1;
    }
  }

  const has3d = readings > 1;

  return withSegmentAnalysis({
    ...segment,
    altitude_max: has3d ? highest : null,
    altitude_min: has3d ? lowest : null,
    ascent: has3d ? ascent : null,
    descent: has3d ? descent : null,
    distance,
  });
};

/**
 * routedGeometry folds a routed line in beside the vias, or hands the geometry back untouched.
 *
 * Only for a directions write that arrived as vias alone, which is what the wire contract sends:
 * a geometry that already carries a line ({@link extractLines}, so a `MultiLineString` counts) has
 * been routed by whoever built it, and a linestring-mode segment IS its line. The result is the
 * single-level GeometryCollection the contract uses (the routed LineString and a MultiPoint of
 * the committed vias), which is the shape `draftSink` builds for the same case and the shape the
 * backend echoes.
 *
 * Best effort in both directions: no router, no vias, or a router that refuses, and the geometry
 * is persisted exactly as it came. The segment then has no line, which is the truth about it.
 */
const routedGeometry = async (
  geojson: Geometry | null | undefined,
  mode: string,
  activityId: string,
  route: LocalPersistenceOptions["route"],
): Promise<Geometry | null | undefined> => {
  if (!route || mode !== "directions" || !geojson) return geojson;
  if (extractLines(geojson).length > 0) return geojson;

  const vias = extractVias(geojson);
  if (vias.length < 2) return geojson;

  try {
    const line = await route({ activityId, vias: vias.map((via) => [...via]) });

    return line
      ? buildGeometryCollection([line, { coordinates: vias, type: "MultiPoint" }])
      : geojson;
  } catch {
    // A routing failure is not a reason to refuse the write: the reader drew something and it is
    // theirs, line or no line.
    return geojson;
  }
};

/** sum adds the present values and answers null when every one of them was absent. */
const sum = (values: ReadonlyArray<number | null>): number | null => {
  const present = values.filter((value): value is number => value !== null);

  return present.length ? present.reduce((total, value) => total + value, 0) : null;
};

/**
 * withRollUp re-derives the itinerary's own totals from its segments and re-numbers the chain.
 *
 * The backend does this on every write and every reader above treats the itinerary's `distance`,
 * `ascent` and `count` as authoritative, so a local seam that only appended a segment would leave
 * the rail's header disagreeing with the rail's rows. `position` is the array order, which is the
 * one thing a local session can say with certainty about a chain it holds entirely.
 */
const withRollUp = (itinerary: ItineraryWithDetails): ItineraryWithDetails => {
  const segments = itinerary.segments.map((segment, index) => ({ ...segment, position: index }));

  return withItineraryAnalysis({
    ...itinerary,
    ascent: sum(segments.map((segment) => segment.ascent)),
    count: {
      ...itinerary.count,
      groups: itinerary.groups.length,
      segments: segments.length,
      waypoints: itinerary.waypoints.length,
    },
    distance: sum(segments.map((segment) => segment.distance)),
    segments,
  });
};

/**
 * clearedText reads a description as the API does: absent keeps what is held, and `null` or a
 * value that trims to nothing clears it.
 */
const clearedText = (sent: string | null | undefined, held: string | null): string | null => {
  if (sent === undefined) return held;

  return sent === null || sent.trim() === "" ? null : sent;
};

/**
 * segmentOf answers one segment of a record.
 *
 * @throws {MountayaElementsNotFoundError} When the record holds no segment of that id, which is
 * what the API answers an update or a delete of one.
 */
const segmentOf = (record: ItineraryWithDetails, segmentId: string): ItinerarySegment => {
  const segment = record.segments.find((candidate) => candidate.id === segmentId);
  if (!segment) {
    throw new MountayaElementsNotFoundError(`local studio session holds no segment ${segmentId}`);
  }

  return segment;
};

/** waypointOf is {@link segmentOf}'s twin, with the same miss. */
const waypointOf = (record: ItineraryWithDetails, waypointId: string): ItineraryWaypoint => {
  const waypoint = record.waypoints.find((candidate) => candidate.id === waypointId);
  if (!waypoint) {
    throw new MountayaElementsNotFoundError(`local studio session holds no waypoint ${waypointId}`);
  }

  return waypoint;
};

/**
 * activityDefaultSpeed reads an activity's default speed through the host's read, in kilometers
 * per hour.
 *
 * Null where the session was given no read, where the read answers none or no positive number,
 * and where it throws: a catalog read that fails is no reason to refuse the write it serves.
 */
const activityDefaultSpeed = (
  read: LocalPersistenceOptions["defaultSpeed"],
  activityId: Activity["id"],
): number | null => {
  if (!read) return null;

  try {
    const speed = read(activityId);

    return typeof speed === "number" && Number.isFinite(speed) && speed > 0 ? speed : null;
  } catch {
    return null;
  }
};

/**
 * rescaledDuration answers a segment's duration under a new speed.
 *
 * A duration over a fixed line is in inverse proportion to the speed ({@link durationForSpeed}).
 * Each of the two speeds is resolved as the API resolves it ({@link resolveSpeedKmh}): the
 * segment's own where it is set, and the activity's default otherwise. So with a default to
 * read, a change to or from it rescales as a change between two speeds of the segment's own
 * does. Where either speed resolves to nothing, a null speed with no default read, the duration
 * is left as it is held: a figure derived from a speed nobody read would be invented. A segment
 * that holds a distance and no duration takes the distance over the new speed, the figure the
 * editor's own patch shows.
 *
 * @param segment The segment as it is held, with the speed and the duration it has.
 * @param speed The speed the write sets, in kilometers per hour, or null for the default.
 * @param activityDefault The default speed of the itinerary's activity, or null where none
 * was read.
 */
const rescaledDuration = (
  segment: ItinerarySegment,
  speed: number | null,
  activityDefault: number | null,
): number | null => {
  const held = resolveSpeedKmh(segment.speed, activityDefault);
  const next = resolveSpeedKmh(speed, activityDefault);
  if (held === null || next === null) {
    return segment.duration;
  }

  return (
    durationForSpeed({
      baseDurationSeconds: segment.duration,
      baseSpeedKmh: held,
      distanceMeters: segment.distance,
      targetSpeedKmh: next,
    }) ?? segment.duration
  );
};

/**
 * updatedSegment projects an update over a segment, three-state member by member as the wire
 * reads them: absent keeps, `null` clears where the contract allows a clear.
 *
 * The metrics are measured again only when the update carries a geometry
 * ({@link withLocalMetrics}). A rename, a recolor or a new start leaves the numbers the segment
 * holds, which for a seeded segment are the server's: a second measure of a line with no z would
 * replace an ascent somebody computed with none. A new speed rescales the duration
 * ({@link rescaledDuration}), over `activityDefault` for a speed that is the activity's default.
 */
const updatedSegment = (
  segment: ItinerarySegment,
  params: SegmentUpdateParams,
  geojson: Geometry | null | undefined,
  activityDefault: number | null,
): ItinerarySegment => {
  const next: ItinerarySegment = {
    ...segment,
    color: params.color === undefined ? segment.color : params.color,
    description: clearedText(params.description, segment.description),
    duration:
      params.speed === undefined
        ? segment.duration
        : rescaledDuration(segment, params.speed, activityDefault),
    geojson: geojson ?? segment.geojson,
    name: params.name ?? segment.name,
    revision: segment.revision + 1,
    speed: params.speed === undefined ? segment.speed : params.speed,
    start_at: params.start_at === undefined ? segment.start_at : params.start_at,
  };

  return geojson ? withLocalMetrics(next) : next;
};

/**
 * updatedWaypoint projects an update over a waypoint, three-state member by member as the wire
 * reads them. `amenities` clears to an empty list on `null`, and `geojson`, `icon` and
 * `position` have no clear: absent keeps them.
 */
const updatedWaypoint = (
  waypoint: ItineraryWaypoint,
  params: WaypointUpdateParams,
): ItineraryWaypoint => ({
  ...waypoint,
  amenities: params.amenities === undefined ? waypoint.amenities : (params.amenities ?? []),
  color: params.color === undefined ? waypoint.color : params.color,
  contact: params.contact === undefined ? waypoint.contact : params.contact,
  description: clearedText(params.description, waypoint.description),
  geojson: params.geojson ?? waypoint.geojson,
  icon: params.icon ?? waypoint.icon,
  media: params.media === undefined ? waypoint.media : params.media,
  name: params.name === undefined ? waypoint.name : params.name,
  position: params.position ?? waypoint.position,
  properties: params.properties === undefined ? waypoint.properties : params.properties,
  revision: waypoint.revision + 1,
  timing: params.timing === undefined ? waypoint.timing : params.timing,
});

/**
 * LocalRecords is a local session's records over its drawer: what every verb reads, and the one
 * way a verb saves.
 */
interface LocalRecords {
  /**
   * Applies `change` to one record, stamps it `updated_at` with the instant `change` is handed,
   * rolls its totals up, saves it and answers the saved copy. Nothing is saved when the clock
   * reads no instant or `change` throws.
   */
  readonly commit: (
    itineraryId: string,
    change: (record: ItineraryWithDetails, stamp: Date) => ItineraryWithDetails,
  ) => ItineraryWithDetails;
  /**
   * The record of that id.
   *
   * @throws {MountayaElementsNotFoundError} When neither the document nor the seed holds it.
   */
  readonly recordOf: (itineraryId: string) => ItineraryWithDetails;
}

/**
 * sameRecord reports whether the drawer answered the record it was just handed.
 *
 * The memory drawer hands back the object it was given. The local one hands back a parse of what
 * the storage kept, so the two are compared as the documents they serialize to: an instant is its
 * ISO form on both sides, as the drawer writes it.
 */
const sameRecord = (kept: ItineraryWithDetails | undefined, written: ItineraryWithDetails) =>
  kept === written || (kept !== undefined && JSON.stringify(kept) === JSON.stringify(written));

/**
 * createLocalRecords reads and saves a session's records over a drawer and a seed.
 *
 * **The document holds what the session wrote, and the seed answers the rest.** A record is read
 * from the document when it holds one of that id and from the seed otherwise, so a seed that
 * gains an itinerary reaches a visitor whose browser already holds a document, and a seeded
 * itinerary nobody wrote to is read as the seed states it today. A read writes nothing.
 *
 * **The drawer is read on every call and never cached,** which is what makes two mounts sharing
 * a namespace agree, and what makes a reload pick up where the reader left off.
 *
 * **A write the drawer did not keep is kept here.** A drawer over a storage that is absent,
 * blocked or full takes a write and holds something else afterwards. Each save is read back, and
 * while the drawer does not answer what it was handed, the session reads the document it last
 * wrote: a write that answered as done is in the next read, for the life of the object. The first
 * save the drawer keeps hands the reads back to it.
 */
const createLocalRecords = (
  drawer: StudioPersistenceDrawer,
  clock: Clock,
  seed: ReadonlyArray<ItineraryWithDetails>,
): LocalRecords => {
  let seeded: Record<string, ItineraryWithDetails> | null = null;
  let unkept: Record<string, ItineraryWithDetails> | null = null;

  const seedRecords = (): Record<string, ItineraryWithDetails> => {
    seeded ??= Object.fromEntries(
      seed.map((itinerary) => [itinerary.id, withRollUp(itinerary)] as const),
    );

    return seeded;
  };

  const written = (): Record<string, ItineraryWithDetails> => unkept ?? drawer.read() ?? {};

  /** The record of that id in a document, or the seed's, or a thrown miss. */
  const recordIn = (
    document: Record<string, ItineraryWithDetails>,
    itineraryId: string,
  ): ItineraryWithDetails => {
    const record = document[itineraryId] ?? seedRecords()[itineraryId];
    if (!record) {
      throw new MountayaElementsNotFoundError(
        `local studio session holds no itinerary ${itineraryId}`,
      );
    }

    return record;
  };

  return {
    commit: (itineraryId, change) => {
      // One read serves the record and the document it is saved into.
      const held = written();
      const current = recordIn(held, itineraryId);
      const stamp = instantOf(clock);
      const next = withRollUp({ ...change(current, stamp), updated_at: stamp });
      const document = { ...held, [next.id]: next };

      drawer.write(document);
      unkept = sameRecord(drawer.read()?.[next.id], next) ? null : document;

      return next;
    },
    recordOf: (itineraryId) => recordIn(written(), itineraryId),
  };
};

/**
 * createLocalPersistence is both null objects: the arithmetic, over a drawer.
 *
 * Every verb it implements is the one the editor dispatches while a reader is drawing:
 * segment create, update and delete, waypoint create, update and delete, and the itinerary's own
 * rename. Every other verb refuses out loud; see {@link StudioPersistenceRefusedError}. The rules
 * a verb shares with the API are stated once, on {@link localStudioPersistence}, and where the
 * records are read and saved on {@link createLocalRecords}.
 */
const createLocalPersistence = (
  drawer: StudioPersistenceDrawer,
  options: LocalPersistenceOptions,
): StudioPersistence => {
  // A seam the options leave out is answered by the absence the seams module states, for this
  // session as for every handler: this module chooses no implementation of its own.
  const { clock = studioSeamAbsences.clock, ids = studioSeamAbsences.ids } = options;
  const { defaultSpeed, route, seed = [] } = options;
  const records = createLocalRecords(drawer, clock, seed);
  const refuse = (verb: string) => Promise.reject(refusedError(verb));

  return {
    tiled: false,
    convertSegment: () => refuse("Changing a segment's authoring mode"),
    createItinerary: () => refuse("Creating an itinerary"),
    createSegment: async (itineraryId, params) => {
      const { activity_id: activityId } = records.recordOf(itineraryId);
      const geojson = await routedGeometry(params.geojson, params.mode, activityId, route);
      const id = localId(ids);
      const saved = records.commit(itineraryId, (current, stamp) => {
        const segment = withLocalMetrics({
          ...blankSegment(current, stamp, id),
          color: params.color ?? null,
          description: params.description ?? null,
          geojson: geojson ?? null,
          mode: params.mode,
          name: params.name,
          speed: params.speed ?? null,
          start_at: params.start_at ?? null,
        });
        // Ahead of the segment `before_segment_id` names, or at the tail without one. A segment
        // the itinerary does not hold is the miss the API answers, and writes nothing.
        const before = params.before_segment_id;
        const at =
          before === undefined
            ? current.segments.length
            : current.segments.indexOf(segmentOf(current, before));

        return {
          ...current,
          segments: [...current.segments.slice(0, at), segment, ...current.segments.slice(at)],
        };
      });

      // The saved copy, whose `position` is the one the roll-up settled on.
      return segmentOf(saved, id);
    },
    createSegmentGroup: () => refuse("Creating a segment group"),
    createWaypoint: async (itineraryId, params) => {
      const id = localId(ids);
      const saved = records.commit(itineraryId, (current, stamp) => ({
        ...current,
        waypoints: [
          ...current.waypoints,
          {
            ...blankWaypoint(current, stamp, id),
            amenities: params.amenities ?? [],
            color: params.color ?? null,
            contact: params.contact ?? null,
            description: params.description ?? null,
            geojson: params.geojson ?? null,
            icon: params.icon ?? null,
            media: params.media ?? null,
            mode: params.mode,
            name: params.name ?? null,
            position: params.position,
            properties: params.properties ?? null,
            timing: params.timing ?? null,
          },
        ],
      }));

      return waypointOf(saved, id);
    },
    deleteItinerary: () => refuse("Deleting an itinerary"),
    deleteSegment: async (itineraryId, segmentId) => {
      records.commit(itineraryId, (current) => {
        // The chain shrinks from its ends only, the rule the API enforces on the same verb.
        const index = current.segments.indexOf(segmentOf(current, segmentId));
        if (index > 0 && index < current.segments.length - 1) {
          throw new SegmentDeleteNotEdgeError(
            `local studio session: segment ${segmentId} is neither the first nor the last of ` +
              "the chain, and a chain shrinks from its ends only",
          );
        }

        return {
          ...current,
          segments: current.segments.filter((segment) => segment.id !== segmentId),
        };
      });
    },
    deleteSegmentGroup: () => refuse("Deleting a segment group"),
    deleteWaypoint: async (itineraryId, waypointId) => {
      records.commit(itineraryId, (current) => {
        const removed = waypointOf(current, waypointId);

        return {
          ...current,
          waypoints: current.waypoints.filter((waypoint) => waypoint !== removed),
        };
      });
    },
    disableItineraryShareLink: () => refuse("Disabling a share link"),
    duplicateItinerary: () => refuse("Duplicating an itinerary"),
    fetchItineraryRecord: async (itineraryId) => records.recordOf(itineraryId),
    fetchItineraryShareLink: () => refuse("Reading a share link"),
    mergeSegment: () => refuse("Merging two segments"),
    mintItineraryShareLink: () => refuse("Minting a share link"),
    publishItinerary: () => refuse("Publishing an itinerary"),
    rotateItineraryShareLink: () => refuse("Rotating a share link"),
    splitSegment: () => refuse("Splitting a segment"),
    unpublishItinerary: () => refuse("Unpublishing an itinerary"),
    updateItinerary: async (itineraryId, params) =>
      records.commit(itineraryId, (current) => ({
        ...current,
        description: clearedText(params.description, current.description),
        is_private: params.is_private ?? current.is_private,
        name: params.name ?? current.name,
        revision: current.revision + 1,
      })),
    updateSegment: async (itineraryId, segmentId, params) => {
      const record = records.recordOf(itineraryId);
      const { mode } = segmentOf(record, segmentId);
      const geojson = await routedGeometry(params.geojson, mode, record.activity_id, route);
      const activityDefault =
        params.speed === undefined ? null : activityDefaultSpeed(defaultSpeed, record.activity_id);
      const saved = records.commit(itineraryId, (current) => {
        const held = segmentOf(current, segmentId);

        return {
          ...current,
          segments: current.segments.map((segment) =>
            segment === held ? updatedSegment(segment, params, geojson, activityDefault) : segment,
          ),
        };
      });

      return segmentOf(saved, segmentId);
    },
    updateSegmentGroup: () => refuse("Updating a segment group"),
    updateWaypoint: async (itineraryId, waypointId, params) => {
      const saved = records.commit(itineraryId, (current) => {
        const held = waypointOf(current, waypointId);

        return {
          ...current,
          waypoints: current.waypoints.map((waypoint) =>
            waypoint === held ? updatedWaypoint(waypoint, params) : waypoint,
          ),
        };
      });

      return waypointOf(saved, waypointId);
    },
  };
};

/**
 * localStudioPersistence keeps a session's writes in `localStorage`, namespaced, and never throws
 * on the storage itself.
 *
 * What it is FOR: a demo whose editor has to work, a docs example a reader can draw in, and a
 * sandbox a platform offers inside its own Embedded Studio. The reads that are not writes still
 * go to the real APIs: search, geocoding, points of interest, directions and tiles are the
 * client's, and this seam has no opinion about them. That split is the whole point: a sandbox
 * should route on real terrain and then keep the result to itself.
 *
 * Its verbs answer as {@link restStudioPersistence}'s do, rule by rule:
 *
 * - A segment created with `before_segment_id` is inserted ahead of that segment, and one created
 *   without it is appended; the chain renumbers either way.
 * - Deleting a segment that is neither end of its chain rejects with an error named
 *   `SegmentDeleteNotEdgeError` and leaves the chain whole, since a chain only shrinks from an
 *   end.
 * - An update or a delete of a segment or a waypoint the itinerary does not hold, and a create
 *   ahead of a segment it does not hold, rejects with a `MountayaElementsNotFoundError` and writes
 *   nothing.
 * - Every `updateItinerary` raises the itinerary's `revision`, one that changes nothing included.
 * - Every write moves the itinerary's `updated_at` to the clock's instant, a segment's and a
 *   waypoint's included.
 * - An update reads each member in the wire's three states: absent keeps what is held, and `null`
 *   clears where the contract allows a clear (a description that trims to nothing also clears,
 *   and a waypoint's `amenities` clear to an empty list).
 * - A segment is measured when its geometry is written and not otherwise: a rename or a recolor
 *   leaves the distance and the elevation readings it holds.
 *
 * A segment's `duration` follows its speed, a change to or from the activity's default (a `null`
 * speed) included, where the session reads that default through `options.defaultSpeed`. One
 * answer differs from the API's: with no such read, a change to or from the default leaves the
 * duration the segment holds.
 *
 * The records the session wrote live in the one document {@link localPersistenceDrawer} keeps
 * under `namespace`, and every other record is read from the `seed`. A stored document in any
 * other shape reads as empty. Where the storage is absent, blocked or full, the session keeps
 * its writes for the life of this object and forgets them on reload.
 *
 * The stated absence: the verbs a local session cannot mean. See
 * {@link StudioPersistenceRefusedError}.
 *
 * Each write rejects with a `MountayaElementsError` when `options.clock` reads no instant, with
 * nothing written.
 */
export const localStudioPersistence = (options: LocalPersistenceOptions = {}): StudioPersistence =>
  createLocalPersistence(localPersistenceDrawer(options.namespace ?? DEFAULT_NAMESPACE), options);

/**
 * memoryStudioPersistence keeps a session's writes for the lifetime of the object and no longer.
 *
 * The same distinction {@link memoryStudioStorage} draws against {@link localStudioStorage}: a
 * kiosk, a shared terminal, a server-side render and a test all want an editor whose verbs work
 * and whose writes are gone when the object is. Unlike omitting the seam, it is a decision a
 * reader of the host's code can see.
 *
 * Its verbs answer exactly as {@link localStudioPersistence}'s do, every rule that docblock
 * lists included; only where the records are kept differs.
 */
export const memoryStudioPersistence = (options: LocalPersistenceOptions = {}): StudioPersistence =>
  createLocalPersistence(memoryPersistenceDrawer(), options);

/**
 * blankSegment is the fields a new segment inherits from the itinerary it is being added to.
 *
 * Authorship and ownership come from the record rather than being invented: a local session has
 * no user of its own, and the reader drawing in it is, as far as anything rendering is concerned,
 * whoever the seeded itinerary says created it. Every metric opens null and
 * {@link withLocalMetrics} fills in the ones a geometry can answer.
 */
const blankSegment = (record: ItineraryWithDetails, stamp: Date, id: string): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: stamp,
  created_by: record.created_by,
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: null,
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: record.id,
  mode: "linestring",
  name: "",
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [],
  speed: null,
  speed_info: null,
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
});

/** blankWaypoint is {@link blankSegment}'s twin, for the other thing a reader drops on the map. */
const blankWaypoint = (
  record: ItineraryWithDetails,
  stamp: Date,
  id: string,
): ItineraryWaypoint => ({
  amenities: [],
  color: null,
  contact: null,
  created_at: stamp,
  created_by: record.created_by,
  description: null,
  geojson: null,
  icon: null,
  id,
  itinerary_id: record.id,
  media: null,
  mode: "point",
  name: null,
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
});

/**
 * localId mints an id for a record the backend will never see.
 *
 * Through {@link StudioIds} rather than the platform, which is the rule every other mint in this
 * package follows and the reason is determinism: a session replayed with `sequentialStudioIds`
 * produces the same records twice. The `local-` prefix is the fact worth being able to see in a
 * bug report: an id carrying it came from a session that wrote nowhere.
 */
const localId = (ids: StudioIds): string => `local-${ids.next()}`;
