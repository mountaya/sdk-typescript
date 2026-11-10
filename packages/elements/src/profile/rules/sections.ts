/**
 * Cutting an itinerary's distance axis at the places along it, and stating each stretch.
 *
 * **A row is a segment.** The itinerary's own authored legs, in chain order, each with the
 * figures the server computed for it. One array, two renderings: a strip of chips under a chart
 * and a table of rows beside it, so a leg stated in one and the same leg stated in the other
 * cannot disagree, which is the reason the derivation lives here rather than in either element.
 *
 * A row is never cut at a PROJECTED WAYPOINT. That would fail in three ways at once: it would
 * re-derive, from a DEM-sampled hysteresis walk, figures the API already stores per segment; it
 * would need a proximity radius to place a boundary, which on a loop puts the start and the
 * finish at the same meter; and it would name a leg after the place that ends it. A segment
 * carries its own name, its own colour, and a duration no projection could ever answer.
 *
 * **The waypoints mark the itinerary rather than divide it.** {@link resolveWaypoints} and
 * {@link dividesRoute} place the pins on the curve, the names under the distance axis, and the
 * drop lines between the two. A place marks the itinerary; a segment divides it.
 *
 * Nothing here fetches, and nothing here names a wire type. A caller holding an itinerary maps
 * its segments onto {@link ItinerarySegmentInput} at the edge (`itinerarySegments` on
 * `@mountaya/elements/data` is that mapping), and a caller holding nothing but GeoJSON states
 * the same shape by hand.
 */

import type { GeometryCollection } from "geojson";

import type { WaypointPropertyFormat } from "../../icons/rules/amenities.js";
import {
  type CumulativeElevation,
  type ElevationSeries,
  elevationAt,
  geometriesOf,
  MARKER_BELONGING_METERS,
  MARKER_PROXIMITY_METERS,
  type MarkerPass,
  type MarkerToProject,
  markerPasses,
  type ProfileInput,
  type ProfileTotals,
  profileLength,
  projectMarkers,
  rangeTotals,
} from "./elevation.js";

/**
 * What one stretch of itinerary measures. Meters throughout, and every field nullable, because an
 * itinerary with no third coordinate has a length and nothing else.
 */
export interface ItinerarySegmentRowMetrics {
  /** Meters from the start of the itinerary to the end of this leg. */
  readonly distance: number | null;
  /** Meters covered by this leg alone. */
  readonly sectionDistance: number | null;
  /** Meters climbed from the start of the itinerary to the end of this leg. */
  readonly ascent: number | null;
  /** Meters lost from the start of the itinerary to the end of this leg, stated positive. */
  readonly descent: number | null;
  /** Meters climbed by this leg alone. */
  readonly sectionAscent: number | null;
  /**
   * Meters lost by this leg alone, stated POSITIVE.
   *
   * The wire's convention, and the renderer's business: a cell showing `+595 m | -34 m` writes
   * the minus itself, and a value that arrived already negative would print two of them.
   */
  readonly sectionDescent: number | null;
  /**
   * The leg's altitude band, in meters above sea level.
   *
   * A RANGE rather than a single elevation at the place the leg ends. A leg has no one altitude,
   * and the pair is what a reader wants: how low it drops and how high it climbs, which two
   * numbers answer and one cannot.
   */
  readonly altitudeMin: number | null;
  readonly altitudeMax: number | null;
  /**
   * Seconds the leg is expected to take.
   *
   * Stated, never derived: a duration is a speed decision (the activity, the athlete, the
   * surface), and geometry implies none of it. The API stores one per segment.
   */
  readonly duration: number | null;
  /**
   * The leg's terrain grade, as the caller's taxonomy spells it.
   *
   * Stated, never derived, for the reason {@link ItineraryCharacteristics} gives for the
   * itinerary-wide pair: reducing a leg's difficulty spans to one grade means RANKING them, and
   * ranking needs a taxonomy this entry point deliberately does not carry. A consumer who holds
   * one states the answer here.
   */
  readonly difficulty: string | null;
}

/**
 * Authoritative figures for one section, overriding the ones derived from the geometry.
 *
 * The same shape and the same reason as the itinerary-level override: ascent summed from
 * DEM-sampled coordinates over-reports, because every meter of sampling noise is counted once
 * going up and once coming back down. The derived figures apply a hysteresis and are still an
 * estimate, so an application holding server-computed metrics states those here and its table
 * agrees with the rest of its product. Anything omitted stays derived.
 *
 * A stated CUMULATIVE resets the running total, so the rows after it follow the figure you
 * stated rather than drifting back to the derived one.
 */
export type ItinerarySegmentRowOverride = {
  readonly [K in keyof ItinerarySegmentRowMetrics]?: ItinerarySegmentRowMetrics[K];
};

/**
 * Cut-off and stop timing for a place, as an element reads it.
 *
 * A cut-off is an absolute instant and nothing else: one spelling of one rule, so no renderer
 * decides between two of them.
 */
export interface WaypointTimingDetail {
  /** RFC 3339 instant by which the place must be left. */
  readonly cutoffAt?: string | undefined;
  /** Seconds expected to be spent here. */
  readonly stopDuration?: number | undefined;
}

/** How to reach a place. Flat and single-line. */
export interface WaypointContactDetail {
  readonly website?: string | undefined;
  readonly phone?: string | undefined;
  readonly email?: string | undefined;
  readonly address?: string | undefined;
  readonly openingHours?: string | undefined;
  readonly bookingUrl?: string | undefined;
}

/** A photograph of a place, referenced by URL. */
export interface WaypointPhotoDetail {
  readonly url: string;
  readonly caption?: string | undefined;
}

/** A labelled external link attached to a place. */
export interface WaypointLinkDetail {
  readonly label: string;
  readonly url: string;
}

/** Photos and links attached to a place. Each list is absent rather than empty. */
export interface WaypointMediaDetail {
  readonly photos?: readonly WaypointPhotoDetail[] | undefined;
  readonly links?: readonly WaypointLinkDetail[] | undefined;
}

/**
 * How a custom field's value should be rendered, so a renderer never guesses from content.
 *
 * The vocabulary `WAYPOINT_PROPERTY_FORMATS` lists, read from it and not restated: a format a
 * field picker offers is a format a row can state.
 */
export type WaypointPropertyFormatDetail = WaypointPropertyFormat;

/** A customer-defined fact about a place: a machine key, a reader's label, and a value. */
export interface WaypointPropertyDetail {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  /** Absent is equivalent to `text`. */
  readonly format?: WaypointPropertyFormatDetail | undefined;
}

/**
 * What a waypoint says about the PLACE it marks, as an element reads it.
 *
 * Distinct from the wire's own five fields, and structural rather than aliased onto them: the
 * same rule the rest of this module keeps, and for a reason beyond tidiness. The wire spells
 * "nothing here" four different ways: an absent key, an explicit null, an empty array, and an
 * object whose every member is null, which is what a partial write actually stores. An element
 * that had to handle all four at every badge would be handling one of them wrong. Here,
 * everything is optional and, where present, non-empty: a renderer asks whether the key is
 * there and has its answer.
 *
 * `itineraryWaypoints` on `@mountaya/elements/data` is the one mapping between the two, which
 * is also where a wire change that this shape cannot absorb fails to compile.
 *
 * `amenities` stays a list of plain strings for the same reason {@link WaypointBase.glyph}
 * does: this layer names glyphs and vocabularies, it does not close them. `amenityGlyph` on
 * `@mountaya/elements/icons` turns one into the glyph an installed set answers, and holds the
 * closed vocabulary against the API on its own.
 */
export interface WaypointDetails {
  /** Services available at the place. Present only when non-empty. */
  readonly amenities?: readonly string[] | undefined;
  /** The author's free-text note about the place. */
  readonly description?: string | undefined;
  /** Cut-off and stop timing. */
  readonly timing?: WaypointTimingDetail | undefined;
  /** How to reach the place. */
  readonly contact?: WaypointContactDetail | undefined;
  /** Photos and links attached to the place. */
  readonly media?: WaypointMediaDetail | undefined;
  /** Customer-defined fields, in the order they should be shown. */
  readonly properties?: readonly WaypointPropertyDetail[] | undefined;
}

interface WaypointBase {
  readonly id: string;
  /**
   * The place's name.
   *
   * Also the default answer to whether this waypoint divides the itinerary: a named place ends
   * a section, an unnamed one is decoration. That is what lets an itinerary carry twenty service
   * pins and seven rows with no flags anywhere, and it matches what an itinerary stores,
   * where a point of interest has a name and a bare marker usually does not.
   */
  readonly name?: string | undefined;
  /** Any CSS colour, painted as given. This is data, not a theme token. */
  readonly color?: string | undefined;
  /** Names a glyph in the icon provider, for the pin drawn on the curve. */
  readonly glyph?: string | undefined;
  /**
   * Whether this waypoint ends a section: the axis label, the chip boundary, the table row.
   *
   * Defaults to whether it has a name. Set it to override that in either direction: a named
   * service point that should not make a row, or an unnamed one that should.
   */
  readonly divides?: boolean | undefined;
  /** Whether a pin is drawn on the curve. Defaults to true. */
  readonly pin?: boolean | undefined;
  /**
   * Authoritative figures for the section ending here. Ignored unless it divides.
   *
   * {@link itineraryWaypointRows} states them over the derived ones, field by field: the section's
   * `sectionDistance`, `sectionAscent` and `sectionDescent`, and the running `distance`, `ascent`
   * and `descent`. A stated figure carries into the running totals of the rows after it. The
   * altitude band, the duration and the difficulty have no cell on a place's row, which states
   * one altitude, so they are not read.
   *
   * A place the route passes more than once takes a row per pass and states these figures on
   * one of them: its primary pass, the one the authored order gives it in
   * {@link resolveWaypoints}. Every other row of the place reads the derived figures.
   */
  readonly metrics?: ItinerarySegmentRowOverride | undefined;
  /**
   * What this waypoint says about the place it marks.
   *
   * Absent for a waypoint that is only a mark on the curve, which is every waypoint a caller
   * builds by hand. `itineraryWaypoints` fills it from the stored record.
   */
  readonly details?: WaypointDetails | undefined;
}

/**
 * A waypoint given as a coordinate, projected onto the itinerary.
 *
 * Projected rather than snapped, so a hut beside the path rather than exactly on it still
 * finds its place, and an itinerary that doubles back past one is marked at each close pass.
 */
export interface WaypointAt extends WaypointBase {
  readonly lngLat: readonly [number, number];
}

/**
 * A waypoint given directly at a distance in meters from the itinerary's start.
 *
 * Exact by construction, where a coordinate has to be projected. An official kilometer marker
 * is this arm; a place on the map is the other.
 */
export interface WaypointOn extends WaypointBase {
  readonly distance: number;
}

/**
 * A place on an itinerary, as an element draws it.
 *
 * Distinct from the wire's own waypoint record, which is what an itinerary STORES (a nullable
 * name, a nullable point, an ordinal position, an icon and a revision). This is what an element
 * needs to draw one, and it accepts a distance as well as a coordinate because the two arms
 * answer different questions.
 */
export type Waypoint = WaypointAt | WaypointOn;

/** A waypoint resolved to one pass along the itinerary. */
export interface PlacedWaypoint {
  /**
   * Unique per row: `id#pass`, counting the passes of the waypoint's id from zero, across every
   * waypoint given that id.
   */
  readonly key: string;
  readonly waypoint: Waypoint;
  /** Meters from the start of the itinerary. */
  readonly distance: number;
}

/** One table row, and one chip under a chart: the stretch ending at a dividing waypoint. */
export interface ItinerarySegmentRow {
  readonly key: string;
  /** The segment's own id, as the caller gave it. */
  readonly id: string;
  /** The ids this row stands in for, when it is a collapsed group. Carried through from the leg. */
  readonly memberIds?: readonly string[] | undefined;
  readonly name: string;
  readonly color?: string | undefined;
  /** The row's position in the table, from zero. */
  readonly index: number;
  /**
   * Where the leg starts and ends on the itinerary's distance axis, in meters.
   *
   * Always DERIVED from the leg's own geometry, never overridden: these are the drawing
   * inputs. `metrics.sectionDistance` is what a cell states, and a caller stating an official
   * figure there must not slide the sparkline's highlight off the curve it is drawn over.
   */
  readonly from: number;
  readonly to: number;
  readonly metrics: ItinerarySegmentRowMetrics;
}

/** Reads the placement arm a waypoint was given as. */
const distanceOf = (waypoint: Waypoint): number | null =>
  "distance" in waypoint ? waypoint.distance : null;

/** A waypoint divides unless it says otherwise; unnamed, it does not unless it says so. */
export const dividesRoute = (waypoint: Waypoint): boolean =>
  waypoint.divides ?? waypoint.name !== undefined;

/**
 * resolveWaypoints places a caller's waypoints on the itinerary's distance axis, in itinerary
 * order.
 *
 * Coordinates go through ONE walk of the geometry rather than one per waypoint: the walk is
 * the expensive half, and an itinerary with twenty places would otherwise be walked twenty times.
 * Distances pass straight through, because they are already on the axis.
 *
 * **A place the route genuinely passes twice is marked twice, and a loop's start and finish are
 * not that.** Those are the two cases this has to tell apart, and the projection alone cannot:
 * on a circular itinerary the first and last waypoints sit within meters of each other, so EACH
 * projects to both zero and the total, and drawing all four placements labels a loop
 * `Chamonix (Finish)` at 0 km.
 *
 * The authored order is what separates them, and it separates them in two steps:
 *
 * 1. **A primary pass per waypoint, assigned by a forward sweep.** Walking the waypoints in the
 *    order the author listed them, each takes the first of its own passes at or after the one
 *    before it took. That is how a roadbook is read (the places come in order, and each is the
 *    next time the route reaches it), and it puts the finish at the total rather than at zero
 *    without a radius to tune or a tie to break.
 * 2. **Extra rows only for a pass no waypoint claimed.** A lone hut on a lollipop's stem projects
 *    twice and no second waypoint stands at either, so its second pass survives as its own row.
 *    The loop's spare placements do not: each sits on a pass another waypoint took as its primary.
 *
 * A waypoint whose every pass lies behind the sweep falls back to its last one rather than
 * vanishing, and the sweep never moves backwards.
 *
 * Each waypoint is the one at its place in the list: two given the same id are two waypoints,
 * each placed on its own, and their keys count that id's passes across both, so no two keys are
 * alike. A distance that is not a number places nothing.
 *
 * @param input The itinerary's geometry, which a coordinate is projected onto.
 * @param waypoints The waypoints, in the order their author listed them.
 * @param proximityMeters How near the itinerary must pass a place for the approach to count.
 * @default proximityMeters {@link MARKER_PROXIMITY_METERS}
 * @returns One placement per pass, in itinerary order.
 */
export const resolveWaypoints = (
  input: ProfileInput | null | undefined,
  waypoints: readonly Waypoint[],
  proximityMeters: number = MARKER_PROXIMITY_METERS,
): PlacedWaypoint[] =>
  placeWaypointPasses(input, waypoints, proximityMeters).map(({ distance, key, waypoint }) => ({
    distance,
    key,
    waypoint,
  }));

/** A placement, and whether it is the pass the authored order gives its waypoint. */
interface PlacedWaypointPass extends PlacedWaypoint {
  /**
   * Whether this is the waypoint's primary pass, the one the forward sweep assigns it. Every
   * other placement of the waypoint is a pass no waypoint claimed.
   */
  readonly primary: boolean;
}

/**
 * placeWaypointPasses places a caller's waypoints as {@link resolveWaypoints} states, and says of
 * each placement whether it is its waypoint's primary pass.
 *
 * The flag stays inside this module. A waypoint's stated figures belong to one pass of the place,
 * the one its author listed it for, and {@link itineraryWaypointRows} reads it here to tell that
 * pass from a spare one.
 */
const placeWaypointPasses = (
  input: ProfileInput | null | undefined,
  waypoints: readonly Waypoint[],
  proximityMeters: number,
): PlacedWaypointPass[] => {
  // A waypoint is the one at its place in the list, never the one its id names: two given one id
  // are two waypoints, each placed by its own arm, and only their keys count passes of the id
  // across both, so every key stays unique. A marker is projected under its place in the list,
  // written as a string because that is what a marker's id is.
  const markerOf = (waypoint: WaypointAt, index: number): MarkerToProject => ({
    id: String(index),
    lngLat: waypoint.lngLat,
  });

  // Every distance each waypoint could sit at, in itinerary order. A stated distance is already
  // on the axis and admits exactly one, and one that is no number admits none; a coordinate
  // admits one per close approach.
  const candidates: number[][] = waypoints.map((waypoint) => {
    const distance = distanceOf(waypoint);

    return distance === null || Number.isNaN(distance) ? [] : [distance];
  });

  const toProject = waypoints.flatMap((waypoint, index) =>
    "lngLat" in waypoint ? [markerOf(waypoint, index)] : [],
  );
  for (const projection of projectMarkers(input, toProject, proximityMeters)) {
    candidates[Number(projection.id)]?.push(projection.distance);
  }

  // A place the tight radius found no pass for, placed at the single nearest point on the line.
  //
  // The radius says how many times the itinerary passes a place, not whether the place is one of
  // its own, and read as the latter it drops real aid stations, because an aid station is a
  // building in a village and the trail goes past the village. Four of the Tour du Mont-Blanc's
  // seventeen sit 105 to 254 meters out, and no surface would draw them. The second, far wider
  // pass runs only for the ones that came back empty, so every other place keeps its passes,
  // and it takes the nearest approach ALONE: a place this far off the line has one sensible
  // position, not two.
  const orphans = waypoints.flatMap((waypoint, index) =>
    "lngLat" in waypoint && candidates[index]?.length === 0 ? [markerOf(waypoint, index)] : [],
  );
  // Every wide pass is weighed by how near it came, and the nearest one is the candidate. The
  // first one the route reaches may run kilometers earlier, along the far side of a valley.
  const nearest = new Map<string, MarkerPass>();
  for (const pass of markerPasses(input, orphans, MARKER_BELONGING_METERS)) {
    const held = nearest.get(pass.id);
    if (held === undefined || pass.meters < held.meters) {
      nearest.set(pass.id, pass);
    }
  }
  for (const pass of nearest.values()) {
    candidates[Number(pass.id)]?.push(pass.distance);
  }

  for (const list of candidates) {
    list.sort((a, b) => a - b);
  }

  // Step 1: the forward sweep. `reached` is how far the itinerary has been read to, so a place
  // listed after another cannot be placed before it while it has a later pass to take.
  const primaries: (number | undefined)[] = [];
  let reached = Number.NEGATIVE_INFINITY;
  for (const list of candidates) {
    const primary = list.find((distance) => distance >= reached) ?? list[list.length - 1];
    primaries.push(primary);
    if (primary !== undefined) {
      reached = Math.max(reached, primary);
    }
  }

  const claimed = primaries.filter((primary) => primary !== undefined);
  const isClaimed = (distance: number): boolean =>
    claimed.some((primary) => Math.abs(primary - distance) <= proximityMeters);

  // Step 2: primaries, plus any pass no waypoint claimed. Both go through one list so the sort
  // below orders them together, each placement carrying its waypoint's place in the list.
  const placed: (Omit<PlacedWaypointPass, "key"> & { readonly listed: number })[] = [];
  for (const [listed, waypoint] of waypoints.entries()) {
    const primary = primaries[listed];
    if (primary === undefined) {
      continue;
    }

    placed.push({ distance: primary, listed, primary: true, waypoint });

    // A place the wide pass placed holds one candidate, its nearest approach, so it takes one
    // row here by construction.
    for (const distance of candidates[listed] ?? []) {
      if (distance !== primary && !isClaimed(distance)) {
        placed.push({ distance, listed, primary: false, waypoint });
      }
    }
  }

  placed.sort((a, b) => a.distance - b.distance || a.listed - b.listed);

  const passes = new Map<string, number>();

  return placed.map(({ distance, primary, waypoint }) => {
    const pass = passes.get(waypoint.id) ?? 0;
    passes.set(waypoint.id, pass + 1);

    return { distance, key: `${waypoint.id}#${pass}`, primary, waypoint };
  });
};

/**
 * One authored leg, in the vocabulary an element draws in.
 *
 * Deliberately NOT the wire type. `ItinerarySegment` carries many snake_case columns, an
 * ordinal `position`, a revision and turn-by-turn steps; a chart needs four things. Mapping at
 * the edge (`itinerarySegments` on `@mountaya/elements/data`) is what keeps the API's shape out
 * of a component's props, and what lets a caller with no Mountaya itinerary at all state these
 * four fields by hand and get the same table.
 */
export interface ItinerarySegmentInput {
  /** The caller's own id. Reported by `onSegmentClick`, and what `highlighted` matches. */
  readonly id: string;
  /**
   * The ids this leg stands in for, when it stands in for several.
   *
   * A collapsed group is ONE row carrying the group's own synthetic id, which is not an id
   * anything outside this vocabulary has heard of, so a map reporting the leg under its cursor
   * names a member, and a row matched on `id` alone never lights. Listing the members is what
   * closes that: `highlighted` and the map's own hover both match here as well as on `id`.
   *
   * Absent on an ordinary leg, which stands in for nothing but itself.
   */
  readonly memberIds?: readonly string[] | undefined;
  readonly name?: string | undefined;
  /** Any CSS colour. Paints this leg's stretch of the sparkline. */
  readonly color?: string | undefined;
  /**
   * The leg's own geometry.
   *
   * What makes its span on the distance axis EXACT rather than projected: the axis is the legs
   * concatenated head-to-tail, so a leg's stretch is the length of its own lines, measured by
   * the same rule. A leg without geometry occupies no distance and states only what it is given.
   */
  readonly geojson?: ProfileInput | null | undefined;
  /**
   * The server's figures for this leg, overriding what the geometry implies.
   *
   * This is the usual case rather than the exception, and it is the whole reason a segment beats
   * a projected waypoint: `distance`, `ascent`, `descent` and the altitude band are computed
   * server-side and stored per segment, where the geometry can only estimate them from a DEM.
   */
  readonly metrics?: ItinerarySegmentRowOverride | undefined;
}

/**
 * chainGeometry concatenates a chain's legs into the one geometry a profile walks.
 *
 * The chain is the itinerary, so it is also the curve. A caller holding legs (an editor whose
 * geometry changes as it is drawn, a chain assembled from directions) hands them over once and
 * gets the sections AND the line they belong to, measured off the same array. Deriving the two
 * from separate inputs would let a chart's chips sit over a curve they do not describe.
 *
 * In chain order and head-to-tail, matching what {@link itinerarySegmentRows} measures: a leg's
 * stretch on the axis is the length of its own lines, and the jump between two legs costs no
 * distance. A leg carrying a `Feature` or a `FeatureCollection` is unwrapped rather than
 * rejected, for the reason `geometriesOf` states.
 *
 * @returns The chain's geometry, or `null` when no leg carries geometry, so a caller renders
 * the same empty state a missing itinerary gets rather than an empty collection that reads as
 * a zero-length one.
 */
export const chainGeometry = (
  segments: readonly ItinerarySegmentInput[],
): GeometryCollection | null => {
  const geometries = segments.flatMap((segment) => geometriesOf(segment.geojson));

  return geometries.length === 0 ? null : { geometries, type: "GeometryCollection" };
};

/**
 * itinerarySegmentRows states each of the itinerary's legs, in chain order.
 *
 * **Two answers per figure, and they are kept apart on purpose.** `from`/`to` are DERIVED from
 * each leg's own geometry and are never overridable: they are the drawing inputs, and a
 * sparkline highlight that moved because someone stated an official distance would light the
 * wrong stretch of curve. `metrics.*` are STATED, falling back to the geometry only where the
 * caller gave nothing. So a leg whose stored distance disagrees with its geometry by a few
 * meters prints the server's number and still lights exactly its own stretch.
 *
 * The derived half is read off ONE continuous cumulative scan, never by measuring each leg on
 * its own. The elevation hysteresis carries a reference elevation forward across samples;
 * restarting it at every boundary clips the threshold off each end of every leg, and the legs
 * then sum to less than the itinerary does. One scan is what makes the last row's cumulative
 * ascent equal the itinerary's, which is the only reason a table and the chart above it agree.
 *
 * Cumulatives are CARRIED rather than re-read, so a stated figure resets the running total for
 * every row after it instead of the next row drifting back to the derived one.
 */
export const itinerarySegmentRows = (
  series: ElevationSeries,
  cumulative: CumulativeElevation,
  segments: readonly ItinerarySegmentInput[],
): ItinerarySegmentRow[] => {
  const rows: ItinerarySegmentRow[] = [];
  let from = 0;
  let travelled = 0;
  let climbed: number | null = null;
  let dropped: number | null = null;

  for (const segment of segments) {
    // Clamped to the series' own total: a chain whose stored geometry runs slightly past what
    // the profile walked would otherwise put the last row's highlight off the end of the curve.
    const length = profileLength(segment.geojson);
    const to = Math.min(series.totalDistance, from + length);
    // A leg with no geometry has no stretch to measure, so it derives nothing: a `0 m` of
    // distance or climb is a number a reader will believe, and the altitude where the leg
    // before it ended is not this leg's.
    const legTotals: ProfileTotals | null =
      length > 0 ? rangeTotals(series, cumulative, { from, to }) : null;
    const stated = segment.metrics;

    // The leg's own figures, stated over derived.
    const sectionDistance = stated?.sectionDistance ?? (legTotals === null ? null : to - from);
    const sectionAscent = stated?.sectionAscent ?? legTotals?.ascent ?? null;
    const sectionDescent = stated?.sectionDescent ?? legTotals?.descent ?? null;

    // **The running totals carry the EFFECTIVE figures, not the derived ones.** A cumulative
    // column has to be the sum of the deltas printed beside it; carrying the geometry's answer
    // while printing the server's makes the two columns of one row contradict each other, and
    // the last row then states a total the table itself disagrees with. Server-stored distances
    // routinely exceed what a simplified geometry measures, so this is the common case rather
    // than the edge one.
    travelled += sectionDistance ?? 0;
    // Null until something contributes, so a 2D itinerary keeps having no ascent rather than
    // reporting 0 m: a number a reader will believe.
    climbed = sectionAscent === null ? climbed : (climbed ?? 0) + sectionAscent;
    dropped = sectionDescent === null ? dropped : (dropped ?? 0) + sectionDescent;

    // **Field by field, never a spread.** `{ ...derived, ...stated }` lets an explicitly-absent
    // key overwrite a derived figure with `undefined`, and the symptom is a cell that silently
    // disappears when a caller passes a partially-filled object.
    //
    // A stated cumulative wins outright and RESETS the running total, so the rows after an
    // official figure follow it rather than drifting back.
    const metrics: ItinerarySegmentRowMetrics = {
      altitudeMax: stated?.altitudeMax ?? legTotals?.elevationMax ?? null,
      altitudeMin: stated?.altitudeMin ?? legTotals?.elevationMin ?? null,
      ascent: stated?.ascent ?? climbed,
      descent: stated?.descent ?? dropped,
      // Neither has a derived counterpart: a duration is a speed decision, and a difficulty
      // needs a taxonomy this entry point deliberately does not carry.
      difficulty: stated?.difficulty ?? null,
      distance: stated?.distance ?? travelled,
      duration: stated?.duration ?? null,
      sectionAscent,
      sectionDescent,
      sectionDistance,
    };

    travelled = metrics.distance ?? travelled;
    climbed = metrics.ascent ?? climbed;
    dropped = metrics.descent ?? dropped;

    rows.push({
      color: segment.color,
      from,
      id: segment.id,
      index: rows.length,
      // The caller's id, unmodified. A chain has each leg once, so there is no pass to fold in
      // the way a doubling-back waypoint needs, and a stable key is what lets a memoized row
      // survive a hover.
      key: segment.id,
      ...(segment.memberIds === undefined ? {} : { memberIds: segment.memberIds }),
      metrics,
      name: segment.name ?? "",
      to,
    });

    from = to;
  }

  return rows;
};

/**
 * The figures an itinerary states about itself as a whole, each one the caller's to give or leave
 * out.
 */
export interface ItineraryCharacteristics {
  /** Meters, along the ground. */
  readonly distance?: number | null | undefined;
  /** Seconds. */
  readonly duration?: number | null | undefined;
  /** Meters climbed, positive. */
  readonly ascent?: number | null | undefined;
  /** Meters lost, stated positive: the wire's convention. */
  readonly descent?: number | null | undefined;
  /** Meters above sea level. */
  readonly altitudeMin?: number | null | undefined;
  readonly altitudeMax?: number | null | undefined;
  /** Degrees, negative: the steepest descending gradient. */
  readonly slopeMin?: number | null | undefined;
  /** Degrees, positive: the steepest ascending gradient. */
  readonly slopeMax?: number | null | undefined;
  /**
   * The itinerary's easiest and hardest terrain.
   *
   * A free string rather than a union, because the taxonomy is the caller's: SAC hiking
   * grades, an MTB scale, a race's own colour bands. The elements state it and never rank it.
   */
  readonly trailDifficultyMin?: string | null | undefined;
  readonly trailDifficultyMax?: string | null | undefined;
}

/**
 * The whole itinerary's figures, derived and stated together.
 *
 * The bridge between what the geometry implies and what an application knows. `ProfileTotals`
 * is what `profileTotals` computes and keeps its own six field names; this is what a surface
 * renders, and it carries the three quantities no geometry can answer.
 */
export interface ResolvedCharacteristics extends ItineraryCharacteristics {
  readonly distance: number | null;
  readonly ascent: number | null;
  readonly descent: number | null;
  readonly altitudeMin: number | null;
  readonly altitudeMax: number | null;
  readonly slopeMax: number | null;
}

/**
 * resolveCharacteristics folds a caller's stated figures over the derived ones.
 *
 * Field by field, never a spread, for the reason a segment row's figures are folded that way: a
 * key a caller holds as `undefined` would overwrite a derived figure with nothing. It maps the two
 * vocabularies in exactly one place: `elevationMin` is `altitudeMin`, `gradeMax` is `slopeMax`,
 * and nothing else in the package has to know that they were ever spelled twice.
 *
 * @param derived The figures the series implies, as {@link profileTotals} states them.
 * @param stated The figures an application holds, or nothing.
 * @returns Every figure, stated over derived. The duration, the steepest descent and the terrain
 *   grades have no derived counterpart, so each is the stated one or null.
 */
export const resolveCharacteristics = (
  derived: ProfileTotals,
  stated: ItineraryCharacteristics | undefined,
): ResolvedCharacteristics => ({
  altitudeMax: stated?.altitudeMax ?? derived.elevationMax,
  altitudeMin: stated?.altitudeMin ?? derived.elevationMin,
  ascent: stated?.ascent ?? derived.ascent,
  descent: stated?.descent ?? derived.descent,
  distance: stated?.distance ?? derived.distance,
  duration: stated?.duration ?? null,
  slopeMax: stated?.slopeMax ?? derived.gradeMax,
  slopeMin: stated?.slopeMin ?? null,
  trailDifficultyMax: stated?.trailDifficultyMax ?? null,
  trailDifficultyMin: stated?.trailDifficultyMin ?? null,
});

/** What one waypoint row states, as figures rather than as strings. */
export interface ItineraryWaypointRowMetrics {
  /** Meters from the start of the itinerary to this place. */
  readonly distance: number;
  /**
   * Meters covered since the previous place, or since the start for the first row.
   *
   * Nullable for the same reason the distance on a segment row is: an itinerary with no
   * geometry has no length to measure a stretch of.
   */
  readonly sectionDistance: number | null;
  /** Meters climbed from the start of the itinerary to this place. */
  readonly ascent: number | null;
  /** Meters lost from the start of the itinerary to this place, stated positive. */
  readonly descent: number | null;
  /** Meters climbed since the previous place. */
  readonly sectionAscent: number | null;
  /** Meters lost since the previous place, stated POSITIVE: the wire's convention. */
  readonly sectionDescent: number | null;
  /**
   * Altitude AT the place, in meters above sea level.
   *
   * A single reading, where a segment row states a band. A place is a point: "how high is the
   * refuge" has one answer, and a min/max pair over the leg that reaches it would answer a
   * different question.
   */
  readonly altitude: number | null;
}

/** One row of a waypoint-first table: the place, and the stretch that reaches it. */
export interface ItineraryWaypointRow {
  /** Unique per row: `id#pass`, counting this waypoint's passes from zero. */
  readonly key: string;
  /** The waypoint's own id, as the caller gave it. Not unique across rows on a loop. */
  readonly id: string;
  readonly name?: string | undefined;
  readonly color?: string | undefined;
  readonly glyph?: string | undefined;
  /** The row's position in the table, from zero. */
  readonly index: number;
  /** Where the reaching stretch starts on the distance axis, in meters. */
  readonly from: number;
  /** Where it ends, which is where the place sits. */
  readonly to: number;
  /** What the place says about itself. */
  readonly details?: WaypointDetails | undefined;
  readonly metrics: ItineraryWaypointRowMetrics;
}

/**
 * The figures a waypoint's stated metrics and a waypoint row share, which are the ones a stated
 * figure reaches a row through.
 */
const WAYPOINT_ROW_FIGURES = [
  "ascent",
  "descent",
  "distance",
  "sectionAscent",
  "sectionDescent",
  "sectionDistance",
] as const satisfies readonly (keyof ItinerarySegmentRowOverride &
  keyof ItineraryWaypointRowMetrics)[];

/** Whether a waypoint's stated metrics hold a figure a waypoint row has a cell for. */
const statesRowFigure = (stated: ItinerarySegmentRowOverride | undefined): boolean =>
  stated !== undefined && WAYPOINT_ROW_FIGURES.some((figure) => (stated[figure] ?? null) !== null);

/** Adds a section's figure to a running total, keeping an absent figure absent. */
const carry = (total: number | null, section: number | null): number | null =>
  section === null ? total : (total ?? 0) + section;

/**
 * itineraryWaypointRows cuts an itinerary at its places, one row per place per pass.
 *
 * The twin of {@link itinerarySegmentRows}, and deliberately NOT a replacement for it. A segment
 * is what the itinerary's author drew; a waypoint is what they marked. A roadbook wants the
 * first, a race course wants the second, and one table cannot be both: rows cut at projected
 * waypoints need a proximity radius to place a boundary, and on a loop that radius puts the
 * start and the finish at the same meter.
 *
 * **Passes are what make that safe here.** `resolveWaypoints` already keys a placement
 * `id#pass`, so a loop passing Chamonix twice yields two rows by construction rather than
 * by tuning a threshold. There is nothing to collapse and no radius to choose.
 *
 * **The figures come off ONE cumulative scan**, through the same `rangeTotals` the segment rows
 * read. That is what keeps a table and the chart above it in agreement: the last row's cumulative
 * ascent equals `profileTotals(series).ascent` exactly, because both are differences of readings
 * taken from one hysteresis walk rather than sums of independently-measured stretches.
 *
 * **A dividing waypoint's stated `metrics` win over the scan, field by field**, for the six
 * figures the two shapes share. From the first row that states one, the running totals are
 * carried as {@link itinerarySegmentRows} carries them: each is the row before's total plus this
 * row's section, and a stated cumulative resets it, so the rows after an official figure follow
 * it. `from` and `to` stay where the place stands on the curve. The rows before the first stated
 * figure read the scan digit for digit.
 *
 * **A place the route passes more than once states its `metrics` on one row**: its primary pass,
 * the one the authored order gives it in {@link resolveWaypoints}. Every other row of the place
 * reads the scan, or the carry after a stated figure, as a waypoint with no `metrics` does. So an
 * official cumulative resets the running totals once, and a finish that shares its place with
 * the start states its total on the finish row.
 *
 * A place's `altitude` is the curve's at its distance, read between the two samples either side.
 *
 * Every placed waypoint becomes a row, including the ones that do not divide the itinerary. A
 * table whose rows ARE the places has no second class of place to hide: `dividesRoute` answers
 * which of them cut the SEGMENT chain, which is a different question and not this one.
 */
export const itineraryWaypointRows = (
  geojson: ProfileInput | null | undefined,
  series: ElevationSeries,
  cumulative: CumulativeElevation,
  waypoints: readonly Waypoint[],
): ItineraryWaypointRow[] => {
  const placed = placeWaypointPasses(geojson, waypoints, MARKER_PROXIMITY_METERS);

  // Where the previous row ended, which is where this one's reaching stretch begins. The first
  // row reaches from the itinerary's start, so a table's first figure is the distance to the
  // first place rather than zero.
  let previous = 0;
  // The running totals the row before stated, and whether a stated figure stands at or before
  // the row being built. Until one does, every row reads the scan.
  let before: Pick<ItineraryWaypointRowMetrics, "ascent" | "descent" | "distance"> = {
    ascent: null,
    descent: null,
    distance: 0,
  };
  let follows = false;

  return placed.map((entry, index) => {
    const to = entry.distance;
    const from = previous;
    previous = to;

    // Two readings off ONE scan: the stretch that reaches this place, and everything up to it.
    // `rangeTotals` is the same reader `itinerarySegmentRows` uses, which is what makes the last
    // row's running ascent equal `profileTotals(series).ascent` exactly.
    const reaching = rangeTotals(series, cumulative, { from, to });
    const running = rangeTotals(series, cumulative, { from: 0, to });
    const { waypoint } = entry;
    // One row per place states its figures: the primary pass. A spare pass of the same place
    // reads the scan or the carry, so an official cumulative resets the totals once.
    const stated = entry.primary && dividesRoute(waypoint) ? waypoint.metrics : undefined;
    follows ||= statesRowFigure(stated);

    // The section's own figures, stated over derived.
    const sectionDistance = stated?.sectionDistance ?? reaching.distance;
    const sectionAscent = stated?.sectionAscent ?? reaching.ascent;
    const sectionDescent = stated?.sectionDescent ?? reaching.descent;

    before = follows
      ? {
          ascent: stated?.ascent ?? carry(before.ascent, sectionAscent),
          descent: stated?.descent ?? carry(before.descent, sectionDescent),
          distance: stated?.distance ?? before.distance + (sectionDistance ?? 0),
        }
      : { ascent: running.ascent, descent: running.descent, distance: to };

    return {
      ...(waypoint.color === undefined ? {} : { color: waypoint.color }),
      ...(waypoint.details === undefined ? {} : { details: waypoint.details }),
      from,
      ...(waypoint.glyph === undefined ? {} : { glyph: waypoint.glyph }),
      id: waypoint.id,
      index,
      key: entry.key,
      metrics: {
        altitude: elevationAt(series.points, to),
        ascent: before.ascent,
        descent: before.descent,
        distance: before.distance,
        sectionAscent,
        sectionDescent,
        sectionDistance,
      },
      ...(waypoint.name === undefined ? {} : { name: waypoint.name }),
      to,
    };
  });
};
