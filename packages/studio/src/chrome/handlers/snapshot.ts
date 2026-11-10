import type { Position } from "geojson";

import type {
  CategoryOverlays,
  DataSchema,
  ItinerarySegment,
  ItineraryWithDetails,
  Overlay,
  Zone,
} from "@mountaya/client";
import { segmentGeometries, segmentsForSelection } from "@mountaya/elements/data";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { boundsOf, extractVias, segmentLineCoordinates } from "@mountaya/elements/geo";
import { paintZoomRange } from "@mountaya/elements/layers";
import { METERS_PER_KILOMETER } from "@mountaya/elements/units";

import { restActivitySlugSchema, toDataActivity } from "../../itinerary/rules/activity.js";
import { fetchLayers } from "../../layers/handlers/restLayers.js";
import { segmentLengthMeters } from "../../segments/rules/metrics.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { activeStudioScope } from "../../viewer/rules/scope.js";
import {
  type CatalogOverlay,
  type OverlayKind,
  type StudioSnapshot,
  studioSnapshotSchema,
} from "../contracts/snapshot.js";
import type { UiState } from "../stores/uiStore.js";

/**
 * catalogActivities is the studio's activity vocabulary in the Data API form the agent's routing
 * and analysis tools accept: `directions.compute` and the `data.query` operations both take the
 * UPPER_SNAKE enum, not the lowercase REST slug.
 *
 * The snapshot publishes it as the catalog's `activities` so the model both knows the set a route
 * can be planned for AND passes a slug the tools can resolve: the itinerary itself carries only
 * the immutable activity_id, never a slug.
 *
 * READ from the activity catalog the platform serves, never from the contract's `ActivitySlug`
 * members. The contract keeps a member for an activity the platform has switched off (gravel and
 * mountain biking today, until they can be routed), and the catalog is where switching off shows:
 * offering the model every member would have it plan for an activity every tool then refuses.
 * The pickers read the same catalog, so the model and the person are offered one set.
 *
 * Empty when the context holds no `api` or the catalog has not loaded, as the overlays are: a
 * run can start without it, and an empty list claims nothing. A catalog slug this build does not
 * know is left out rather than failing the snapshot.
 */
const catalogActivities = (ctx: StudioToolContext): DataSchema.ActivitySlug[] =>
  (ctx.api?.cache.get({ kind: "activities" }) ?? []).flatMap((category) =>
    category.children.flatMap((activity) => {
      const slug = restActivitySlugSchema.safeParse(activity.slug);

      return slug.success ? [toDataActivity(slug.data)] : [];
    }),
  );

/**
 * OVERLAY_SURFACE_CATEGORY_SLUG is the manifest category whose raster overlays are
 * `dem-surface` (steepness, aspectslope): a raster tile visually, while the numeric data
 * (elevation, slope, aspect, steepness) comes from the client DEM, not the overlay tiles.
 * {@link classifyOverlay} reads it; `overlayKindSchema` states the whole taxonomy.
 */
const OVERLAY_SURFACE_CATEGORY_SLUG = "surface";
const OVERLAY_VECTOR_CONTENT_TYPE = "application/x-protobuf";

/**
 * SnapshotSegment is one segment's summary, read off the snapshot's own type so the summarizer
 * below answers the members the schema states.
 */
type SnapshotSegment = NonNullable<StudioSnapshot["itinerary"]>["segments"][number];

/** SnapshotWaypoint is one waypoint's summary, read off the snapshot's own type as well. */
type SnapshotWaypoint = NonNullable<StudioSnapshot["itinerary"]>["waypoints"][number];

/**
 * classifyOverlay maps a manifest overlay to its inspection kind, applying the
 * authoritative taxonomy: a vector content type (`application/x-protobuf`) is
 * `vector`; otherwise an overlay in the `surface` category is `dem-surface` (its
 * numbers come from the client DEM, not the overlay tiles); otherwise it is
 * `raster-visual` (display only, e.g. hillshade). The category slug is passed in
 * because the overlay itself does not carry it: the manifest groups overlays
 * under a CategoryOverlays slug.
 */
const classifyOverlay = (overlay: Overlay, categorySlug: string): OverlayKind => {
  if (overlay.content_type === OVERLAY_VECTOR_CONTENT_TYPE) {
    return "vector";
  }

  if (categorySlug === OVERLAY_SURFACE_CATEGORY_SLUG) {
    return "dem-surface";
  }

  return "raster-visual";
};

/**
 * overlayZoomRange is the single [minzoom, maxzoom] span an overlay paints across: its LAYERS'
 * window, from the lowest layer zoom_min to the highest layer zoom_max. A source's own zoom_max
 * is where its tiles stop being served, and the map overzooms past it, so reading it would tell
 * the model a points-of-interest overlay served to 15 cannot be seen at 18, where its layers
 * still draw. An overlay with no layer reports a 0–0 range (a degenerate but valid window), so
 * the catalog entry always carries a concrete pair the model can reason about.
 */
const overlayZoomRange = (overlay: Overlay): { maxzoom: number; minzoom: number } =>
  paintZoomRange(overlay.sources) ?? { maxzoom: 0, minzoom: 0 };

/**
 * buildOverlayCatalog walks every manifest category and its overlays into the
 * flat classified catalog the snapshot publishes: each entry pairs the overlay
 * slug with its owning category slug, its inspection kind, its timestamp
 * awareness (the client capability flag the time-aware overlays set), and its
 * zoom range. It is the manifest walk reused so the snapshot and the
 * listAvailable tool classify overlays identically.
 */
export const buildOverlayCatalog = (categories: CategoryOverlays[]): CatalogOverlay[] => {
  const catalog: CatalogOverlay[] = [];
  for (const category of categories) {
    for (const overlay of category.children) {
      const { maxzoom, minzoom } = overlayZoomRange(overlay);
      catalog.push({
        category: category.slug,
        kind: classifyOverlay(overlay, category.slug),
        maxzoom,
        minzoom,
        slug: overlay.slug,
        timestampAware: overlay.capabilities.client.timestamp,
      });
    }
  }

  return catalog;
};

/**
 * segmentElevation reads a segment's stored, backend-computed elevation profile
 * into the snapshot's elevation shape: ascent/descent (m), altitude min/max (m),
 * and the steepest up/down gradient (degrees). The fields are read straight off
 * the segment (the server computes and stores them from its elevation model), so
 * the numbers match the elevation-profile panel, which folds the very same fields,
 * exactly. A 2D segment or one with no computed elevation carries nulls.
 */
const segmentElevation = (segment: ItinerarySegment): SnapshotSegment["elevation"] => ({
  altitudeMax: segment.altitude_max,
  altitudeMin: segment.altitude_min,
  ascent: segment.ascent,
  descent: segment.descent,
  gradientMax: segment.gradient_max,
  gradientMin: segment.gradient_min,
});

/**
 * lngLatOf reads the [longitude, latitude] a position leads with, or null for no position and
 * for one that holds fewer than two numbers. An altitude after the pair is left out.
 */
const lngLatOf = (position: Position | undefined): [number, number] | null => {
  if (position === undefined) {
    return null;
  }

  const [longitude, latitude] = position;

  return longitude === undefined || latitude === undefined ? null : [longitude, latitude];
};

/**
 * summarizeSegment projects one segment into its snapshot summary: id, name,
 * authoring mode, great-circle length (km), and the stored elevation profile. It
 * is the single segment summarizer the snapshot and studio.itinerary.getActive
 * both reuse, so the model reads the same enriched shape whether it reads the
 * start-of-run snapshot or refreshes the itinerary mid-run. Reuses
 * segmentLengthMeters so the length matches studio.segment.length exactly.
 */
const summarizeSegment = (segment: ItinerarySegment): SnapshotSegment => {
  const line = segmentLineCoordinates(segment.geojson);

  return {
    elevation: segmentElevation(segment),
    // Endpoints only. The full line stays behind a dedicated tool, but where a
    // route begins and ends is a fact about the itinerary rather than its
    // geometry, and it is the fact every "start from here" flow needs.
    end: lngLatOf(line.at(-1)),
    id: segment.id,
    lengthKm: segmentLengthMeters(segment.geojson) / METERS_PER_KILOMETER,
    mode: segment.mode,
    name: segment.name,
    start: lngLatOf(line[0]),
  };
};

/**
 * summarizeWaypoint projects one waypoint into its snapshot summary: id, name,
 * position, mode. Paired with summarizeSegment as the single waypoint summarizer
 * the snapshot and studio.itinerary.getActive both reuse.
 */
const summarizeWaypoint = (
  waypoint: ItineraryWithDetails["waypoints"][number],
): SnapshotWaypoint => ({
  id: waypoint.id,
  mode: waypoint.mode,
  name: waypoint.name,
  position: waypoint.position,
});

/**
 * summarizeItinerary projects the active itinerary into the snapshot summary:
 * id, name, each segment's id/name/mode/length-km/elevation, each waypoint's
 * id/name/position/mode. Returns null when no itinerary is open. Reuses
 * summarizeSegment/summarizeWaypoint so the snapshot and studio.itinerary.getActive
 * publish the same per-entry shape.
 */
export const summarizeItinerary = (
  itinerary: ItineraryWithDetails | null,
): StudioSnapshot["itinerary"] => {
  if (!itinerary) {
    return null;
  }

  return {
    id: itinerary.id,
    name: itinerary.name,
    segments: itinerary.segments.map(summarizeSegment),
    waypoints: itinerary.waypoints.map(summarizeWaypoint),
  };
};

/**
 * buildView reads the live map camera into the snapshot view (center, zoom,
 * bounds, bearing). It frames the active itinerary's bounds when one is open so
 * the reported [west, south, east, north] matches the geometry the model is
 * reasoning about, falling back to a point-bounds around the center otherwise.
 * Returns null when no map is mounted so the model sees the viewport as
 * unavailable rather than a zeroed default.
 */
const buildView = (
  ctx: StudioToolContext,
  itinerary: ItineraryWithDetails | null,
): StudioSnapshot["view"] => {
  const { map } = ctx;
  if (!map) {
    return null;
  }

  const viewport = map.getViewport();
  const itineraryBounds = itinerary
    ? boundsOf(segmentGeometries(segmentsForSelection(itinerary, null)))
    : null;
  const bounds = itineraryBounds ?? [
    viewport.center[0],
    viewport.center[1],
    viewport.center[0],
    viewport.center[1],
  ];

  return {
    bearing: map.getBearing(),
    bounds,
    center: viewport.center,
    zoom: viewport.zoom,
  };
};

/**
 * summarizeZone projects the open zone into the snapshot summary: id, name,
 * description, severity, shape mode, and the reachability query a COMPUTED zone
 * is generated from (null for one drawn by hand). Returns null when no zone is
 * open.
 *
 * The source is the load-bearing part. A computed zone's shape is a function of
 * that query, so "make this thirty minutes instead" and "is this still current"
 * are both unanswerable without it, and a zone opened for viewing or for a
 * parameter edit arms no session, so nothing else in the snapshot would mention
 * the zone at all.
 */
const summarizeZone = (zone: Zone | null): StudioSnapshot["zone"] => {
  if (!zone) {
    return null;
  }

  const source = zone.source ?? null;

  return {
    description: zone.description,
    id: zone.id,
    level: zone.level,
    mode: zone.mode,
    name: zone.name,
    source: source
      ? {
          activity: source.activity,
          kind: source.kind,
          range: source.range,
          range_type: source.range_type,
          speed: source.speed,
        }
      : null,
  };
};

/**
 * buildEditSession reports the open authoring session (if any) and its CURRENT
 * draft, so the co-pilot can read the live handles / position / shape of a
 * proposal it just handed off and iterate on it without a save. It reads the three
 * edit-session slices in priority order (mutual exclusion means at most one is
 * ever armed) and returns null when nothing is armed. A segment yields its
 * editable handle coordinates (the in-flight draft's vias or line vertices, else
 * the armed seed), a waypoint its current dropped position, a zone its drawn
 * geometry + severity level. It takes the state its caller read, so the session it
 * reports is of the same instant as the rest of the snapshot.
 */
const buildEditSession = (ui: UiState): StudioSnapshot["editSession"] => {
  const segment = ui.segmentEditSession;
  if (segment) {
    // The editable handles: the in-flight draft's vias (directions) or line
    // vertices (freehand) when a draft exists, else the armed seed; a from-scratch
    // edit before the first point lands has neither, yielding an empty list. The
    // vertices are every line the draft holds, end to end, so a draft drawn as tracks
    // (a `MultiLineString`) reads as the path it is walked along.
    const draftVias = extractVias(segment.draft);
    const draftLine = segmentLineCoordinates(segment.draft);
    const handles =
      draftVias.length > 0 ? draftVias : draftLine.length > 0 ? draftLine : segment.seedVias;

    return {
      id: segment.segmentId,
      kind: "segment",
      mode: segment.mode,
      // A position that holds no pair names no place, so it is no handle.
      vias: handles.flatMap((via) => {
        const lngLat = lngLatOf(via);

        return lngLat === null ? [] : [lngLat];
      }),
    };
  }

  const waypoint = ui.waypointEditSession;
  if (waypoint) {
    return {
      id: waypoint.waypointId,
      kind: "waypoint",
      lngLat: waypoint.draft.lngLat,
      mode: waypoint.mode,
    };
  }

  const zone = ui.zoneEditSession;
  if (zone) {
    return {
      geometry: zone.draft,
      id: zone.zoneId,
      kind: "zone",
      level: zone.level,
      mode: zone.mode,
    };
  }

  return null;
};

/**
 * selectionOf reads the store's selection into the two members the snapshot states, or null
 * when nothing is selected. Shared by the snapshot and `studio.selection.get`, so both answer
 * the selection alike.
 */
export const selectionOf = (ui: Pick<UiState, "selection">): StudioSnapshot["selection"] =>
  ui.selection === null ? null : { id: ui.selection.id, kind: ui.selection.kind };

/**
 * buildStudioSnapshot assembles the point-in-time studio state the agent run
 * starts with, from the ui store (active itinerary, selection, overlays,
 * enrichments, terrain, timestamp), the live map (the viewport), the viewer
 * (units + language), the granted capabilities, and the layers manifest
 * (the classified overlay catalog). It tolerates an absent map (the view is
 * null) and an absent api seam (the catalog falls back to empty) so it works on
 * a render-free or embed surface as well as the studio.
 *
 * For a viewer who does not hold `map-overlays` in the scope in view, an answer that follows the
 * organization's agreement and, under a publishable key, its safety rules, the catalog is empty
 * and the manifest is not requested. It is the manifest of the scope the studio is in
 * ({@link activeStudioScope}).
 *
 * The manifest is the one request, made on every call the catalog needs it, and it is awaited
 * first. The store, the map and the viewer are then read in one synchronous pass, so the
 * snapshot describes one instant: a write that lands while the manifest is pending
 * is in it, for every member. A manifest request that fails answers an empty
 * catalog with the rest of the state, as an absent api seam does;
 * `studio.overlay.listAvailable` is where that failure is reported.
 *
 * Every object of the answer is built here, member by member, and none is handed on as the
 * store holds it: the schema is strict, so a member a store's object holds beyond the ones the
 * snapshot states would otherwise refuse the whole snapshot.
 *
 * @throws MountayaElementsError when the assembled state does not validate against
 * {@link studioSnapshotSchema}, with the schema's own error as `cause`: a camera
 * number that is not finite, or a member the store holds outside its vocabulary.
 * A malformed snapshot fails here and never seeds a run.
 */
export const buildStudioSnapshot = async (ctx: StudioToolContext): Promise<StudioSnapshot> => {
  // The catalog is context a run can start without, so a failed request costs the run its
  // overlay list and nothing else. The tool that lists the overlays reports the failure.
  const layers =
    ctx.api && ctx.viewer.hasEntitlement("map-overlays")
      ? await fetchLayers(ctx.api.client, ctx.api.cache, activeStudioScope(ctx)).catch(() => null)
      : null;
  const overlays = buildOverlayCatalog(layers?.overlays ?? []);

  // Every read below this line is synchronous, and the store is read once.
  const ui = ctx.ui.getState();
  const preferences = ctx.viewer.getPreferences();

  const snapshot: StudioSnapshot = {
    capabilities: [...ctx.capabilities],
    catalog: {
      activities: catalogActivities(ctx),
      overlays,
    },
    editSession: buildEditSession(ui),
    itinerary: summarizeItinerary(ui.activeItinerary),
    overlays: {
      active: ui.activeOverlay,
      enrichments: [...ui.activeEnrichments],
      terrain: ui.terrain,
      timestamp: ui.overlayTimestamp,
    },
    preferences: {
      language: preferences?.language ?? "",
      units: {
        length: preferences?.length ?? "",
        pace: preferences?.pace ?? "",
        slope: preferences?.slope ?? "",
        temperature: preferences?.temperature ?? "",
      },
    },
    selection: selectionOf(ui),
    view: buildView(ctx, ui.activeItinerary),
    zone: summarizeZone(ui.activeZone),
  };

  const parsed = studioSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    throw new MountayaElementsError(
      "buildStudioSnapshot: the studio state does not validate against studioSnapshotSchema. " +
        "Read `cause` for the member that failed, then correct what answered it: the UI store, " +
        "the map client or the viewer seam.",
      { cause: parsed.error },
    );
  }

  return parsed.data;
};
