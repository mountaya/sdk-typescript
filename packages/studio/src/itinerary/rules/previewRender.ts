/**
 * Turning a non-persisted itinerary into the shapes a map should paint.
 *
 * An itinerary that exists only as a draft or as a suggestion has no tiles behind it, so a
 * studio paints it as a read-only overlay. What goes into that overlay is a projection: which
 * of a draft segment's two candidate geometries is the chosen one and which is the muted
 * alternative, where the start and finish pins go, which entity is excluded because it is
 * under a live geometry edit, and what colour a zone band carries. Every one of those is a
 * decision about the itinerary rather than about the renderer.
 *
 * The projection names no React, so it lives here and not in `useStudioPreviewSync` of
 * `@mountaya/studio-react`, which keeps the effect: read the store, call the projection, hand
 * the result to `setItineraryPreview`, frame a fresh draft once. That is the split `AGENTS.md`
 * describes for `useSearch` and `SearchEngine`: a binding that has to re-derive the projection
 * to draw a preview is a binding that will derive it slightly differently.
 *
 * `ItineraryPreviewRender` and its parts are named from `@mountaya/elements/map-client`, which
 * publishes them as types with no renderer in their declarations, so nothing here resolves a
 * renderer at runtime or at type-check. The shapes are a contract about what to paint; the
 * painting is the binding's.
 */

import type { Geometry } from "geojson";

import type { ItineraryWithDetails } from "@mountaya/client";
import { extractLines, extractPoint } from "@mountaya/elements/geo";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import { ITINERARY_ENDPOINT_ICONS, zoneLevelColors } from "@mountaya/elements/layers";
import type {
  ItineraryPreviewLine,
  ItineraryPreviewRender,
  ItineraryPreviewWaypoint,
} from "@mountaya/elements/map-client";
import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";

import type { ZonePreview } from "../../zones/stores/zoneEdit.js";
import { chosenCandidate, type ItineraryDraft, type ItineraryDraftSegment } from "./import.js";
import { lngLatOf } from "./lngLat.js";

/**
 * PreviewGlyphs is the marker vocabulary the preview projection paints with: the icon an
 * activity is drawn as, and the icon a waypoint falls back to when it names none.
 *
 * Injected rather than imported, because the glyph set is the host's. Mountaya's own is
 * licensed and cannot ship inside a package a customer installs, so the projection names the
 * two answers it needs and a host supplies them from whatever family it owns.
 *
 * The fallback COLOUR is deliberately not among them. It is not a glyph and not the host's to
 * choose: the tile server coalesces an uncoloured waypoint to `DEFAULT_WAYPOINT_COLOR`, so a
 * host that supplied a different one would paint the same waypoint two colours, which is what a
 * second constant here (purple, say) buys.
 */
export interface PreviewGlyphs {
  activityMarkerIcon: (activity: string | null | undefined) => string | null;
  WAYPOINT_FALLBACK_ICON: string;
}

/**
 * chosenAndOther splits a draft segment's two candidate geometries into the
 * CHOSEN one (the geometry the segment's mode names, painted solid) and the
 * non-chosen OTHER (painted dashed/muted as the "theirs" alternative). The chosen
 * candidate is the one {@link chosenCandidate} answers: the directions candidate when the
 * segment is in directions mode AND that candidate exists, otherwise the
 * always-present linestring. `other` is the candidate NOT chosen, present only
 * when the segment carries both a directions and a linestring candidate, so a
 * directions-less segment renders its single line with no muted twin. Returns the
 * other's geometry or null.
 */
export const chosenAndOther = (
  segment: ItineraryDraftSegment,
): { chosen: Geometry; other: Geometry | null } => {
  // Which candidate is chosen is decided once, by the rule the draft's list and its confirm
  // read. The other is whichever of the two it is not: the freehand line under a chosen
  // route, the route under a chosen line, and nothing where the segment cannot route.
  const chosen = chosenCandidate(segment);
  const other = chosen === segment.linestring ? segment.directions : segment.linestring;

  return { chosen: chosen.geojson, other: other?.geojson ?? null };
};

/**
 * ActiveEditIds names the entities under an active geometry edit, so the preview
 * paint can EXCLUDE them: the segment whose geometry edit is armed and the waypoint
 * whose session is armed. The edited entity is drawn by the engine handles, not the
 * GeoJSON overlay, so painting its preview line/marker too would double-render it
 * under the handles: the same de-emphasis the persisted tile copy gets inside
 * beginSegmentEdit. Every OTHER entity still paints normally.
 */
interface ActiveEditIds {
  segmentId: string | null;
  waypointId: string | null;
}

/**
 * The start and finish glyphs, read off the shared tile contract rather than
 * re-spelled, so the flags a draft paints and the ones the tiles stamp after it is
 * created can never drift apart.
 */
const [DRAFT_START_ICON, DRAFT_END_ICON] = ITINERARY_ENDPOINT_ICONS;

/**
 * endpointMarkers derives a draft's start and finish flags the way the tile server
 * derives the persisted ones: the head of the FIRST segment's chosen line and the
 * tail of the LAST segment's, each stamped in that segment's own color (the endpoint
 * rows take the segment's color, not a waypoint's). A staged draft has no tiles yet,
 * so nothing else would draw them, and a route under review would read as a bare
 * line with no beginning or end, then sprout flags the moment it was created.
 *
 * A segment under an active geometry edit is skipped exactly as its line is: the
 * engine handles own that segment's rendering, and a flag pinned to the geometry
 * being replaced would contradict what the reader is dragging.
 */
export const endpointMarkers = (
  draft: ItineraryDraft,
  active: ActiveEditIds,
): ItineraryPreviewWaypoint[] =>
  chainEndpointMarkers(
    draft.segments.map((segment) => ({
      color: segment.color,
      geometry: chosenAndOther(segment).chosen,
      id: segment.id,
    })),
    active,
  );

/**
 * ChainEntry is what the endpoint rule reads of one segment of a chain, drafted or persisted:
 * its id, the colour its flags take and the geometry it is drawn from, null for a persisted
 * segment that holds none.
 */
interface ChainEntry {
  color: string;
  geometry: Geometry | null;
  id: string;
}

/**
 * chainEndpointMarkers places the start and finish flags of a chain of segments: the head of
 * the first segment's first line and the tail of the last segment's last line, each in that
 * segment's colour.
 *
 * The one statement of the flag rule, read by the draft projection ({@link endpointMarkers})
 * and by the persisted one ({@link itineraryToPreviewRender}). Every line a segment holds
 * counts ({@link extractLines}), so a segment recorded as several tracks is flagged at the
 * start of its first and the end of its last. A segment under an active geometry edit takes no
 * flag, and neither does one whose geometry holds no line.
 */
const chainEndpointMarkers = (
  chain: readonly ChainEntry[],
  active: ActiveEditIds,
): ItineraryPreviewWaypoint[] => {
  const first = chain[0];
  const last = chain[chain.length - 1];
  if (!first || !last) {
    return [];
  }

  const markers: ItineraryPreviewWaypoint[] = [];

  if (first.id !== active.segmentId) {
    const head = lngLatOf(extractLines(first.geometry)[0]?.coordinates[0]);
    if (head) {
      markers.push({ color: first.color, icon: DRAFT_START_ICON, lngLat: head });
    }
  }

  if (last.id !== active.segmentId) {
    const tail = lngLatOf(extractLines(last.geometry).at(-1)?.coordinates.at(-1));
    if (tail) {
      markers.push({ color: last.color, icon: DRAFT_END_ICON, lngLat: tail });
    }
  }

  return markers;
};

/**
 * draftToPreviewRender builds the policy-bearing ItineraryPreviewRender from a draft.
 *
 * Each segment paints its CHOSEN candidate solid in the segment color and, when it carries both
 * candidates, the non-chosen one dashed in the same color (the ours-vs-theirs cue); each
 * waypoint paints at its point in its icon + a default color (the draft has no per-waypoint
 * color, so the renderer falls back to the activity-tint default the persisted markers use). The
 * DTO is the only place the ours-vs-theirs styling is decided: the map renderer paints exactly
 * what it is handed.
 *
 * The entity under an active geometry edit (`active`) is skipped so only the engine handles draw
 * it, exactly like the persisted edit hides the edited segment's tile copy, while every other
 * segment keeps its chosen-vs-other (solid + dashed) rendering, so a snapped track still shows
 * its original dashed.
 */
export const draftToPreviewRender = (
  glyphs: PreviewGlyphs,
  draft: ItineraryDraft,
  active: ActiveEditIds,
): ItineraryPreviewRender => {
  const lines: ItineraryPreviewLine[] = [];

  for (const segment of draft.segments) {
    // Skip the segment actively under geometry edit: the engine handles draw it, so
    // painting its preview line(s) here would double-render it. Other segments
    // (including snapped ones showing their original dashed) paint normally.
    if (segment.id === active.segmentId) {
      continue;
    }

    const { chosen, other } = chosenAndOther(segment);

    // The chosen candidate paints solid in the segment color. A candidate
    // geometry is a GeometryCollection (a directions candidate carries a routed
    // LineString plus a MultiPoint of vias), so extractLines pulls every line out,
    // the tracks of a MultiLineString included, and drops the vias.
    for (const line of extractLines(chosen)) {
      lines.push({ color: segment.color, coordinates: line.coordinates, dashed: false });
    }

    // The non-chosen candidate, when present, paints dashed in the same color so
    // "ours vs theirs" reads as one segment shown two ways rather than two
    // segments.
    if (other) {
      for (const line of extractLines(other)) {
        lines.push({ color: segment.color, coordinates: line.coordinates, dashed: true });
      }
    }
  }

  const waypoints: ItineraryPreviewWaypoint[] = [];
  for (const waypoint of draft.waypoints) {
    // Skip the waypoint actively under edit: the engine marker draws it, so the
    // overlay marker would double-render under it.
    if (waypoint.id === active.waypointId) {
      continue;
    }

    const lngLat = lngLatOf(extractPoint(waypoint.geojson)?.coordinates);
    if (!lngLat) {
      continue;
    }

    waypoints.push({
      // The draft carries no per-waypoint color, so fall back to the ONE default tint:
      // the same hex the tile builder coalesces to when a waypoint names none, so the
      // overlay marker and the tile marker for the same point are one colour. A null icon
      // falls back to the generic pin glyph, matching the persisted render.
      color: DEFAULT_WAYPOINT_COLOR,
      icon: waypoint.icon ?? glyphs.WAYPOINT_FALLBACK_ICON,
      lngLat,
    });
  }

  // The endpoints go last so they paint above the author's own pins: there are
  // exactly two, and a start flag buried under a trailhead POI would hide the one
  // marker that says where the route begins.
  waypoints.push(...endpointMarkers(draft, active));

  return { lines, waypoints };
};

/**
 * itineraryToPreviewRender projects a PERSISTED itinerary into the same overlay a draft paints.
 *
 * Normally nothing needs this: a persisted itinerary is drawn by the always-on vector tiles, and
 * the whole reason `setItineraryPreview` exists is the itineraries those tiles do not have. The
 * case that needs it is a studio whose writes never reach the tile server: a demo, a docs
 * example, a sandbox inside a host's own Embedded Studio, anything running on
 * {@link localStudioPersistence}. There, a committed segment is drawn by the edit engine while
 * the reader is drawing it and then VANISHES when the engine tears down, because the repaint is a
 * tile-cache bust and the tiles never learned about the edit. It still shows in the segment list
 * and in the elevation profile, so the editor looks broken in exactly one place.
 *
 * Every segment paints solid: there is no chosen-vs-other here, because a persisted segment has
 * one geometry rather than a pair of candidates. Waypoints keep their own colour and icon, which
 * a draft's cannot (it carries neither). The endpoint flags are derived the way the tile server
 * derives them and the way {@link endpointMarkers} does for a draft (the head of the first
 * segment and the tail of the last, each in that segment's colour), because the tile copy this
 * replaces would have stamped them.
 *
 * `active` excludes the entity under a live geometry edit, exactly as the draft projection does:
 * the engine handles draw it, and painting it here would double-render it.
 */
export const itineraryToPreviewRender = (
  glyphs: PreviewGlyphs,
  itinerary: ItineraryWithDetails,
  active: ActiveEditIds,
): ItineraryPreviewRender => {
  // A segment with no colour of its own draws in the default segment colour, the one its list
  // row and an armed edit of it show. The waypoint default below is a waypoint's alone.
  const chain: ChainEntry[] = (itinerary.segments ?? []).map((segment) => ({
    color: segment.color ?? DEFAULT_SEGMENT_COLOR,
    geometry: segment.geojson,
    id: segment.id,
  }));
  const lines: ItineraryPreviewLine[] = [];

  for (const segment of chain) {
    if (segment.id === active.segmentId) {
      continue;
    }

    for (const line of extractLines(segment.geometry)) {
      lines.push({ color: segment.color, coordinates: line.coordinates, dashed: false });
    }
  }

  const waypoints: ItineraryPreviewWaypoint[] = [];
  for (const waypoint of itinerary.waypoints ?? []) {
    if (waypoint.id === active.waypointId) {
      continue;
    }

    const lngLat = lngLatOf(extractPoint(waypoint.geojson)?.coordinates);
    if (!lngLat) {
      continue;
    }

    waypoints.push({
      // Its own colour, unlike a draft's: a persisted waypoint has one, and the fallback is the
      // hex the tile builder coalesces to so the overlay marker and the tile marker for the same
      // point are one colour.
      color: waypoint.color ?? DEFAULT_WAYPOINT_COLOR,
      icon: waypoint.icon ?? glyphs.WAYPOINT_FALLBACK_ICON,
      lngLat,
    });
  }

  // Last, so the flags paint above the author's own pins. Same reason as the draft projection:
  // a start flag buried under a trailhead POI hides the one marker that says where a route begins.
  waypoints.push(...chainEndpointMarkers(chain, active));

  return { lines, waypoints };
};

/**
 * itineraryExclusions is every feature of an itinerary, for the tile render to suppress.
 *
 * The other half of {@link itineraryToPreviewRender}. Painting a persisted itinerary as an
 * overlay is only correct if the tile copy is off: a fixture seeded into a local session has real
 * ids, so its tiles exist and carry the SERVER's version of the course, which is the one the
 * reader has just edited away from. Two copies of one itinerary disagreeing is worse than the
 * missing line this exists to fix.
 */
export const itineraryExclusions = (
  itinerary: ItineraryWithDetails,
): { segmentIds: string[]; waypointIds: string[] } => ({
  segmentIds: (itinerary.segments ?? []).map((segment) => segment.id),
  waypointIds: (itinerary.waypoints ?? []).map((waypoint) => waypoint.id),
});

/**
 * draftGeometries collects every geometry a draft contributes to its overall
 * bounds: each segment's CHOSEN candidate (the framing follows what the user
 * sees painted solid, not the muted alternative) and each waypoint's point. Fed
 * to `boundsOf` to derive the box the camera frames when a fresh draft lands.
 */
export const draftGeometries = (draft: ItineraryDraft): Geometry[] => {
  const geometries: Geometry[] = [];

  for (const segment of draft.segments) {
    geometries.push(chosenAndOther(segment).chosen);
  }

  for (const waypoint of draft.waypoints) {
    geometries.push(waypoint.geojson);
  }

  return geometries;
};

/**
 * zoneBandsToPreviewRender projects the zone panel's reachability preview into the
 * shared preview overlay: each band polygon's rings paint as solid outline lines in
 * the severity level color (resolved through zoneLevelColors), so the bands read
 * as reachability contours, and the origin paints as a single marker so the point
 * being configured is visible rather than merely implied by the shape around it.
 *
 * The render paints through the SAME `setItineraryPreview` sink the draft/suggest
 * sources use (not a second sink), so there is always exactly one writer and the
 * two preview families never contend; the zone preview is a distinct surface, so
 * when it is up no draft/suggest session is active and this render wins the
 * priority in the effect below.
 */
export const zoneBandsToPreviewRender = (
  glyphs: PreviewGlyphs,
  preview: ZonePreview,
): ItineraryPreviewRender => {
  const color = zoneLevelColors[preview.level];
  const lines: ItineraryPreviewLine[] = [];

  for (const band of preview.bands) {
    for (const ring of band.geometry.coordinates) {
      lines.push({ color, coordinates: ring, dashed: false });
    }
  }

  // The origin rides the waypoint channel (the same one the suggest endpoints paint
  // through), so it needs no second overlay: the glyph is resolved by name and the
  // generated marker table already carries every activity silhouette beside the
  // waypoint vocabulary.
  //
  // It draws the ACTIVITY, in white on the severity disc, because the activity is what
  // separates one band set from another: the same budget on foot and on a road bike
  // cover unlike ground, and the marker is the one place a reader sees which of the two
  // is on screen. An activity with no artwork falls back to the generic pin rather than
  // to a blank marker.
  const waypoints: ItineraryPreviewWaypoint[] = preview.origin
    ? [
        {
          color,
          icon: glyphs.activityMarkerIcon(preview.activity) ?? glyphs.WAYPOINT_FALLBACK_ICON,
          lngLat: preview.origin,
        },
      ]
    : [];

  return { lines, waypoints };
};
