/**
 * The studio's snapshot: the schemas of the state an agent run is seeded with, which the chrome
 * reads answer whole (`studio.state.get`) and member by member (`studio.itinerary.getActive`,
 * `studio.overlay.getActive`, `studio.overlay.listAvailable`, `studio.selection.get`).
 *
 * It declares no tool, so it is no namespace module: the tables beside it read their `output`
 * from here. The schemas sit under `contracts/` because they state what the topic answers, and a
 * listing of this directory is where a port learns it. `handlers/snapshot.ts` builds the value.
 *
 * Every object here is strict. The compiler takes a handler's answer that holds a member more
 * than its output states, and an open object strips that member in silence, so only a strict one
 * lets the testing bus refuse it. `buildStudioSnapshot` builds each member it states for the same
 * reason: nothing it did not write reaches these schemas.
 */

import type { Polygon } from "geojson";
import * as z from "zod";

import { zoneEditLevelSchema, zoneEditModeSchema } from "../../zones/stores/zoneEdit.js";

/**
 * overlayKindSchema is how an overlay's data is read, which the inspection tools branch on:
 *
 * - `vector`: feature properties a tool can query (weather, snow, points of interest), sampled
 *   through the rendered vector tiles.
 * - `dem-surface`: an overlay of the `surface` category (steepness, aspect and slope). It draws
 *   as a raster tile, and its numbers (elevation, slope, aspect, steepness) are read from the
 *   client's elevation model and never from the overlay's tiles.
 * - `raster-visual`: display only, with nothing to query (hillshade).
 */
const overlayKindSchema = z.enum(["vector", "dem-surface", "raster-visual"]);

/** OverlayKind names how an overlay's data is read, inferred from {@link overlayKindSchema}. */
export type OverlayKind = z.infer<typeof overlayKindSchema>;

/**
 * catalogOverlaySchema is one classified overlay of the snapshot's catalog: its slug, the
 * manifest category that owns it, its inspection `kind`, whether it is timestamp-aware (a weather
 * or snow forecast, which a timestamp is set on before it is sampled), and the zoom range it
 * paints at (the lowest and the highest zoom across the overlay's layers).
 *
 * A model reads it to pick an inspection tool: a `vector` overlay is sampled with
 * `studio.overlay.sampleAt`, a `dem-surface` one with the `studio.terrain` tools, and a
 * `raster-visual` one is display only.
 */
const catalogOverlaySchema = z.strictObject({
  category: z.string(),
  kind: overlayKindSchema,
  maxzoom: z.number(),
  minzoom: z.number(),
  slug: z.string(),
  timestampAware: z.boolean(),
});

/** CatalogOverlay is one classified overlay of the catalog, inferred from its schema. */
export type CatalogOverlay = z.infer<typeof catalogOverlaySchema>;

/**
 * snapshotElevationSchema is a segment's stored elevation profile, as the backend computed it
 * from the elevation model: total ascent and descent in meters, the lowest and the highest
 * altitude in meters, and the steepest climb and descent as `gradientMax` and `gradientMin`, in
 * degrees. They are the numbers the elevation profile panel folds, so a model reads the profile
 * with no tool call and quotes what the panel shows.
 *
 * Every member is a number or null. A segment with no altitude, or one whose elevation is not
 * computed yet, holds no value, and null says so where a zero would read as flat ground.
 */
const snapshotElevationSchema = z.strictObject({
  altitudeMax: z.number().nullable(),
  altitudeMin: z.number().nullable(),
  ascent: z.number().nullable(),
  descent: z.number().nullable(),
  gradientMax: z.number().nullable(),
  gradientMin: z.number().nullable(),
});

/**
 * snapshotSegmentSchema summarizes one segment: its id, its display name, its authoring mode
 * (`directions` or `linestring`), its great-circle length in kilometers (0 while the segment
 * holds no line), its two endpoints, and its stored elevation profile.
 *
 * The line itself never crosses the boundary: a model reasons over the summary and asks a
 * dedicated tool for coordinates. The endpoints do, because where a route starts is a fact about
 * the itinerary and nothing else in the snapshot holds a coordinate: a waypoint's `position` is
 * its index in the list, and no place.
 */
const snapshotSegmentSchema = z.strictObject({
  elevation: snapshotElevationSchema,
  /**
   * The segment's last [longitude, latitude], or null for a segment with no line. Without the two
   * endpoints a caller asks the reader for a coordinate the studio already holds, on an itinerary
   * of one segment with no waypoint to read a place from.
   */
  end: z.tuple([z.number(), z.number()]).nullable(),
  id: z.string(),
  lengthKm: z.number(),
  mode: z.string(),
  name: z.string(),
  /** The segment's first [longitude, latitude], or null for a segment with no line. */
  start: z.tuple([z.number(), z.number()]).nullable(),
});

/**
 * snapshotWaypointSchema summarizes one waypoint: its id, its display name (null when it has
 * none), its zero-based position in the itinerary, and its mode (`poi` or `point`). It holds no
 * geometry, for the reason the segment's summary holds no line.
 */
const snapshotWaypointSchema = z.strictObject({
  id: z.string(),
  mode: z.string(),
  name: z.string().nullable(),
  position: z.number(),
});

/**
 * snapshotItinerarySchema is the active itinerary's summary: its id, its name, and the summary of
 * each segment and each waypoint. It is null when no itinerary is open, which tells a model
 * whether "this segment" or "the route" names anything.
 */
const snapshotItinerarySchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    segments: z.array(snapshotSegmentSchema),
    waypoints: z.array(snapshotWaypointSchema),
  })
  .nullable();

/**
 * snapshotZoneSchema is the open zone's summary: its id, its name, its description (null when it
 * has none), its severity, its shape mode and, for a computed zone, the reachability query its
 * polygon is generated from (null for one drawn by hand). It is null when no zone is open.
 *
 * The source is what answers the two requests a reader makes of a computed zone: "make this
 * thirty minutes" needs the budget to change, and "refresh this" needs to know a query exists to
 * run again. A zone opened for viewing arms no edit, so nothing else in the snapshot names it.
 *
 * It holds no geometry, as the rest of the snapshot holds none: a shape is read through the
 * geometry tools.
 */
const snapshotZoneSchema = z
  .strictObject({
    description: z.string().nullable(),
    id: z.string(),
    level: zoneEditLevelSchema,
    mode: zoneEditModeSchema,
    name: z.string(),
    source: z
      .strictObject({
        activity: z.string(),
        kind: z.string(),
        range: z.number(),
        range_type: z.string(),
        speed: z.number().optional(),
      })
      .nullable(),
  })
  .nullable();

/**
 * snapshotSelectionSchema is the studio's selection: the focused segment or waypoint by id, or
 * null when nothing is focused and the whole itinerary shows.
 *
 * It states the union the UI store holds (`itinerarySelectionSchema`) a second time, and strict.
 * The store's schema is also the input of the select tools, where a member it does not state is
 * stripped, and an answer is held to the members it states and no other. A probe in
 * `outputs.test.ts` holds the two to one type.
 */
const snapshotSelectionSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({ id: z.string(), kind: z.literal("segment") }),
    z.strictObject({ id: z.string(), kind: z.literal("waypoint") }),
  ])
  .nullable();

/**
 * snapshotEditSessionSchema is the open authoring session with its current draft, or null when
 * nothing is armed. At most one family is armed at a time, and each has its variant:
 *
 * - `segment`: the coordinates of the editable handles, which are the vias of a routed segment
 *   and the vertices of a drawn one. They are read from the draft once it holds a line and from
 *   the armed seed before that, and an edit from scratch with no point yet holds an empty list.
 * - `waypoint`: the position the marker was dropped at, null before the first placement.
 * - `zone`: the drawn geometry, null before the first draw gesture, with the severity level.
 *
 * It is what lets a co-pilot iterate on a proposal it handed off: after an `editPropose` opens a
 * draft, the model reads the handles, the position or the shape here and proposes a refinement,
 * with no save in between. The zone's geometry is the Polygon as drawn, checked for its `type`
 * alone, which is the check the zone tools make at the same boundary.
 */
const snapshotEditSessionSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      id: z.string(),
      kind: z.literal("segment"),
      mode: z.string(),
      vias: z.array(z.tuple([z.number(), z.number()])),
    }),
    z.strictObject({
      id: z.string(),
      kind: z.literal("waypoint"),
      lngLat: z.tuple([z.number(), z.number()]).nullable(),
      mode: z.string(),
    }),
    z.strictObject({
      geometry: z
        .custom<Polygon>(
          (value) =>
            typeof value === "object" &&
            value !== null &&
            "type" in value &&
            value.type === "Polygon",
        )
        .nullable(),
      id: z.string(),
      kind: z.literal("zone"),
      level: z.string(),
      mode: z.string(),
    }),
  ])
  .nullable();

/**
 * snapshotOverlaysSchema is which layers are on: the one base overlay (null for none), the
 * stacked enrichment slugs (hillshade among them), the base terrain's slug, and the timestamp the
 * time-aware overlays read at (RFC 3339, null for now).
 *
 * `terrain` is never null: the layers store holds a terrain at every instant, the default one
 * from the start.
 */
const snapshotOverlaysSchema = z.strictObject({
  active: z.string().nullable(),
  enrichments: z.array(z.string()),
  terrain: z.string(),
  timestamp: z.string().nullable(),
});

/**
 * snapshotViewSchema is the live map camera: its center [longitude, latitude], its zoom, its
 * bearing in degrees, and `bounds` as [west, south, east, north]. The center, the zoom and the
 * bearing are read off the map client. The whole is null when no map is mounted, which tells a
 * model the viewport is unavailable where a zeroed camera would read as a place.
 *
 * `bounds` is the open itinerary's extent and never the box the map shows: it is the box the
 * geometry a model reasons about fits in. With no itinerary open, or one that holds no line, it
 * is the center point written as a box of no area.
 */
const snapshotViewSchema = z
  .strictObject({
    bearing: z.number(),
    bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    center: z.tuple([z.number(), z.number()]),
    zoom: z.number(),
  })
  .nullable();

/**
 * snapshotPreferencesSchema is the display preferences a model honors when it words a distance,
 * a travel rate, a slope or a temperature: the unit choices and the interface language code.
 *
 * Each is a string as the viewer holds it ("metric" or "imperial", "per-time" or
 * "per-distance", "degrees" or "percentage", "celsius" or "fahrenheit"), and empty where the
 * viewer has no preferences yet.
 */
const snapshotPreferencesSchema = z.strictObject({
  language: z.string(),
  units: z.strictObject({
    length: z.string(),
    pace: z.string(),
    slope: z.string(),
    temperature: z.string(),
  }),
});

/**
 * snapshotCatalogSchema is what exists to choose from: the classified overlays, which decide the
 * inspection tool a model reaches for, and the activities a route can be planned for.
 *
 * The overlays are the layers manifest's for the scope the studio is in, requested for each
 * snapshot, and empty for a viewer who does not hold `map-overlays` in that scope (whose answer
 * follows the organization's agreement and, under a publishable key, its safety rules), when that
 * request fails, or when the context holds no `api`.
 *
 * The activities are the activity catalog's, in the Data API spelling: what the platform serves,
 * which leaves out a contract member it has switched off. Empty when the catalog has not loaded or
 * the context holds no `api`.
 */
const snapshotCatalogSchema = z.strictObject({
  activities: z.array(z.string()),
  overlays: z.array(catalogOverlaySchema),
});

/**
 * studioSnapshotSchema is the studio's state at one instant: the capabilities granted, the
 * overlay and activity catalog, the open edit, the active itinerary, the layers that are on, the
 * reader's units and language, the selection, the map camera and the open zone.
 *
 * It is what an agent run is seeded with when it starts and what `studio.state.get` answers
 * later, so a model acts on "this segment" knowing what "this" is. The wire types the run's
 * context (`AgentRunCreateParams.context`) as an opaque object, and this schema is the one
 * statement of what it holds.
 *
 * `buildStudioSnapshot` holds its answer to this schema before it hands it on. Strict at every
 * depth: a member no schema here states is refused, never stripped.
 */
export const studioSnapshotSchema = z.strictObject({
  capabilities: z.array(z.string()),
  catalog: snapshotCatalogSchema,
  editSession: snapshotEditSessionSchema,
  itinerary: snapshotItinerarySchema,
  overlays: snapshotOverlaysSchema,
  preferences: snapshotPreferencesSchema,
  selection: snapshotSelectionSchema,
  view: snapshotViewSchema,
  zone: snapshotZoneSchema,
});

/** StudioSnapshot is the studio's state at one instant, inferred from its schema. */
export type StudioSnapshot = z.infer<typeof studioSnapshotSchema>;
