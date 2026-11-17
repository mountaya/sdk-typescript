import type { Feature, FeatureCollection, Geometry, LineString, Polygon, Position } from "geojson";
import {
  type ErrorEvent,
  type ExpressionSpecification,
  LngLat,
  LngLatBounds,
  type MapGeoJSONFeature,
  type Map as MapLibreMap,
  type MapMouseEvent,
  type MapSourceDataEvent,
  Marker,
} from "maplibre-gl";

import type { TileSchema } from "@mountaya/client";

import { containerExtension } from "../../camera/rules/presets.js";
import { type MapEventEngine, mapEventEngineOf } from "../../compose/engines/events.js";
import type { MountayaMap } from "../../compose/engines/mountayaMap.js";
import { accessRefusalStatus } from "../../compose/rules/accessRefusal.js";
import { readBoxLock } from "../../compose/rules/panLock.js";
import type { CameraPose, Overlay } from "../../compose/rules/types.js";
import { MAP_ZOOM_DEFAULT_CEILING, MAP_ZOOM_FLOOR } from "../../compose/rules/viewOptions.js";
import { type RoadAccessKind, roadAccessFeatures } from "../../data/rules/roadAccess.js";
import { CursorEngine } from "../../editing/engines/cursor.js";
import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";
import type {
  BoundaryEditEngine,
  EmitBoundaryDraft,
  EmitSegmentDraft,
  EmitSegmentViaPrompt,
  EmitWaypointDraftChange,
  EmitZoneDraft,
  SegmentEditEngine,
  WaypointEditEngine,
  ZoneEditEngine,
} from "../../editing/rules/engine.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { isGeoJsonSource } from "../../editing/rules/sources.js";
import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
import { normalizeBoundingBox } from "../../geo/rules/camera.js";
import { geometriesEqual } from "../../geo/rules/geometry.js";
import { wrapLongitudePastRange } from "../../geo/rules/longitude.js";
import { groundMetersPerPixel } from "../../geo/rules/webMercator.js";
import type { IconProvider } from "../../icons/index.js";
import { LayerRank, poiSourceLayers } from "../../layers/rules/order.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import type { SegmentRoute } from "../../seams/rules/segmentRoute.js";
import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { accentHexAt } from "../rules/accentColor.js";
import type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../rules/camera.js";
import type {
  BaseTerrainConfig,
  BoundaryDraft,
  BoundaryEditOptions,
  BoundingBox,
  ContextMenuZone,
  FeatureHit,
  FeatureHoverHandlers,
  FeatureSubscriptionOptions,
  FitBoundsPadding,
  GeolocateResult,
  ItineraryEmphasis,
  ItineraryExclusions,
  ItineraryPreviewRender,
  MapClient,
  MapConstraints,
  MapContextMenuEvent,
  MapPointerMove,
  MapViewport,
  MapViewportChange,
  OverlayFeature,
  OverlayZoomRange,
  PeerDraftEntity,
  PoiInfo,
  PointPickChange,
  PointPickOptions,
  ProfileMarkerIcon,
  SearchHighlight,
  SegmentDraft,
  SegmentEditOptions,
  SegmentViaPromptEvent,
  VideoSeam,
  WaypointCursorOptions,
  WaypointDraftSnapshot,
  WaypointEditOptions,
  WaypointEngineDraftChange,
  ZoneDraft,
  ZoneEditOptions,
} from "../rules/contract.js";
import { MARKER_SPRITE_PX, prebakeMarkerIcons, refuseUndrawableProvider } from "../rules/icons.js";
import {
  buildMiniBearingMarkerElement,
  buildProfileMarkerElement,
  MINI_BEARING_ROTATOR_DATA,
  profileMarkerIconKey,
} from "../rules/markerElements.js";
import { bakeTerrain } from "../rules/style.js";
import { queryTerrainElevation, sampleTerrainAt } from "../rules/terrain.js";
import { warmPosesThrough } from "../rules/tileWarm.js";
import {
  DirectionArrowLayer,
  DirectionFlowAnimator,
  lineFromSegmentDraft,
} from "./directionArrows.js";
import { MapEventScopeEngine } from "./eventScope.js";
import { ItineraryPreviewLayer } from "./itineraryPreview.js";
import { MapLockGuard, type MapLockHolder } from "./mapLockGuard.js";
import { OverlayRenderer } from "./overlayRenderer.js";
import { PeerDraftLayer } from "./peerDraft.js";
import { PointPickEngine } from "./pointPick.js";
import type { MapClickQuery } from "./poiPick.js";
import { RoadAccessLineEngine } from "./roadAccessLine.js";
import { SearchHighlightLayer } from "./searchHighlight.js";

/**
 * The map client, as `MapLibreViewClient`: every command of `MapClient` over a MapLibre map,
 * with no edit engine.
 *
 * `MapClient` is declared in `map-client` as a contract with no renderer in it, so a component,
 * a tool handler and a test double all speak it without installing `maplibre-gl`; this module
 * and `editorClient.ts`, which adds the edit engines as `MapLibreClient`, implement it.
 *
 * What is here is what a published map cannot hold on its own. `MountayaMap` from
 * `@mountaya/elements` owns the parts a licensee also needs (the ranked layer registry, the
 * style swap and its replay, layer visibility, the map's language, and the exclusive category
 * overlay and stacking enrichment slots), and this delegates every one of them rather than
 * keeping a second answer. Around that sit the things that are a studio's rather than anyone's
 * map: the peer draft and itinerary preview layers, Street View coverage, and the cursor and
 * lock guards. The edit engines are not among them. They stand on `terra-draw` and the
 * directions plugin, and `editorClient.ts` gives them to `MapLibreClient`, so a host of this
 * module's `MapLibreViewClient` installs neither.
 *
 * Recording is NOT among them, and the difference is the point. It arrives as an optional
 * `VideoSeam` rather than a field, so the encoder is a dependency of whoever wants a video
 * and of nobody else: a map asked only to draw a route never loads one. The glyph set the
 * waypoint cursor is painted from is the map's own (`MountayaMap.icons`), because the markup
 * is licensed and cannot be redistributed. An absent recorder has a defined behavior, which is
 * what lets this class be mounted by a host that supplies none.
 *
 * Two collaborators carry state this file reads back rather than recomputing: the
 * `MapEventEngine` every listener is routed through, so a listener can be removed by
 * reference on dispose and deferred work lands on the style that survives a swap; and the
 * `OverlayRenderer`, which holds the desired ALWAYS-ON tile sources (the itineraries and
 * zones) so a terrain switch replays them onto the fresh style with their emphasis,
 * exclusions and edit styling intact. The overlays and enrichments beside them are the
 * façade's; what the renderer keeps for those is the studio's own paint, re-applied through
 * the mount hook so it survives the same switch.
 */

/**
 * MapLibreClientOptions is what the host supplies at construction: the recorder the map cannot
 * carry itself, and the one fact about the URL it cannot observe.
 *
 * Every field is optional and every absence has a defined behavior rather than a broken one: no
 * recorder means the recording methods report unsupported, and no hash means the map wrote its
 * own. That is what makes the map mountable by a consumer who wants a route on a page and
 * nothing else.
 */
export interface MapLibreClientOptions {
  /**
   * Whether the map was constructed with a MapLibre `#view` hash on the URL: a genuine
   * publisher default view, captured before the map writes its own `#view` on the first
   * move, so the embed can defer its fit to a real captured view.
   */
  initialViewHash?: boolean | undefined;
  /**
   * The recording subsystem. Absent, the map previews and records nothing and carries no
   * video encoder in its bundle.
   */
  video?: VideoSeam | undefined;
}

// The Street View coverage raster is the façade's: source id, layer id, tile URL and rank
// all live there, so nothing here names them.
//
// The Street View corridor band: a soft line drawn along the embedded itinerary
// during a pegman drag, marking the droppable zone where Street View is bounded to
// the route. It replaces the global coverage overlay on the embed surface.
const SV_CORRIDOR_SOURCE = "sv-corridor";
const SV_CORRIDOR_LAYER = "sv-corridor-layer";
// Google's coverage tiles are tinted with their brand blue (hue 217); the
// overlay rotates that hue toward the host's accent so it reads as ours.
const GOOGLE_BLUE_HUE = 217;
// The minimum per-side padding (in degrees) prewarmTerrain adds around a route's
// bounds before fitting, so a short route (whose bbox span is tiny) still frames
// enough surrounding terrain for the camera eye and its sightline samples to land
// on loaded tiles. ~0.02° is on the order of a kilometer, matching the eye's
// typical ground offset.
const TERRAIN_PREWARM_MIN_PAD_DEG = 0.02;

/**
 * poiCategory reads the OpenMapTiles class/subclass that names what a feature is.
 * `subclass` is the more specific value (e.g. "restaurant", "hotel") and is
 * preferred; `class` is the coarser fallback (e.g. "accommodation"). A feature
 * carrying neither (some `road`/`parking` geometries) yields an empty category,
 * which the caller drops so only nameable POIs surface.
 */
const poiCategory = (properties: Record<string, unknown>): string => {
  const subclass = properties.subclass;
  if (typeof subclass === "string" && subclass.length > 0) {
    return subclass;
  }

  const klass = properties.class;

  return typeof klass === "string" ? klass : "";
};

/**
 * featureToPoi maps a queried vector feature to the {@link PoiInfo} a POI query and a POI pick
 * read, or null when it carries neither a name nor a category: a bare road or parking polygon
 * names no place. The name is the feature's `name` string when present and null otherwise, so an
 * unnamed feature with a category, a viewpoint, still surfaces; the category comes from class or
 * subclass. The id is the tile feature's id written as a string, null when the tile carries none.
 */
const featureToPoi = (feature: MapGeoJSONFeature): PoiInfo | null => {
  const properties = feature.properties ?? {};
  const category = poiCategory(properties);
  const rawName = properties.name;
  const name = typeof rawName === "string" && rawName.length > 0 ? rawName : null;

  // A feature with no name and no category names nothing the popup can show, so
  // it is dropped rather than surfaced as an empty row.
  if (name === null && category === "") {
    return null;
  }

  return { category, id: feature.id === undefined ? null : String(feature.id), name };
};

/**
 * featureToHit maps a rendered tile feature to the platform-neutral FeatureHit
 * the layer-event seam emits: the feature's id (null when the tile carries none),
 * the source-layer it was drawn from when it has one, and a flat properties map of
 * its display primitives. It keeps string, number,
 * and boolean values (and explicit null), dropping nested-object values a vector
 * tile rarely carries, so every value matches the FeatureHit property union and
 * the raw renderer feature never crosses MapClient. The id is the tile feature
 * id (a segment or waypoint id on the itinerary layers), not a property.
 */
const featureToHit = (feature: MapGeoJSONFeature): FeatureHit => {
  const properties: FeatureHit["properties"] = {};
  for (const [key, value] of Object.entries(feature.properties ?? {})) {
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      properties[key] = value;
    }
  }

  return feature.sourceLayer === undefined
    ? { id: feature.id ?? null, properties }
    : { id: feature.id ?? null, properties, sourceLayer: feature.sourceLayer };
};

// The vector feature property keys the overlay-feature readout drops: the
// renderer's synthetic feature id (and the OpenMapTiles `_symbol` rank) name
// nothing the popup shows, so they are skipped rather than surfaced as rows.
const overlayInternalKeys = new Set<string>(["id", "_symbol"]);

/**
 * featureToOverlayFeature cleans a queried overlay vector feature's properties
 * into an OverlayFeature: it keeps the display primitives (string/number/boolean)
 * the popup can render, drops null/undefined values and the renderer's internal
 * keys (a synthetic feature id, the symbol rank), and returns null when nothing
 * displayable remains: a feature carrying only internal/empty keys names no
 * readout. Non-primitive property values (a nested object a vector tile rarely
 * carries) are dropped too, so every retained value is a primitive the popup
 * shows as text, as the tile states it, with no unit applied.
 */
const featureToOverlayFeature = (feature: MapGeoJSONFeature): OverlayFeature | null => {
  const properties = feature.properties ?? {};
  const cleaned: OverlayFeature = {};
  for (const [key, value] of Object.entries(properties)) {
    if (overlayInternalKeys.has(key) || value === null || value === undefined) {
      continue;
    }

    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      cleaned[key] = value;
    }
  }

  // A feature whose only properties were internal or empty names nothing the
  // popup can show, so it is dropped rather than surfaced as an empty row.
  return Object.keys(cleaned).length === 0 ? null : cleaned;
};

/**
 * zoneEpochProperty reads a zone tile feature's temporal-bound property as epoch
 * seconds, or null when the bound is unset. The zone tile emits start_at/end_at
 * as `extract(epoch from …)` (a number) and omits the key (or carries null) for an
 * unbounded zone, so a numeric value passes through and anything else maps to null,
 * the "no bound" the ContextMenuZone schema expects.
 */
const zoneEpochProperty = (properties: Record<string, unknown>, key: string): number | null => {
  const value = properties[key];

  return typeof value === "number" ? value : null;
};

/**
 * featureToContextMenuZone maps a queried zone tile feature to a ContextMenuZone,
 * or null when it carries no zone id (a non-zone feature that slipped through the
 * layer scope). The zone tile carries its UUID as the `id` PROPERTY (not the tile
 * feature id) alongside the name, level, description, the start_at/end_at
 * epoch-second window, and the owning organization_id: the properties the zone
 * tile specification documents and the popup shows. The name, description and
 * level fall back to empty strings so a feature missing one still renders the
 * rest; the organization_id is null when the tile omits it, which it does for a
 * personal zone.
 */
const featureToContextMenuZone = (feature: MapGeoJSONFeature): ContextMenuZone | null => {
  const properties = feature.properties ?? {};
  const rawId = properties.id;
  // The zone id property is the one indispensable field: without it the popup has
  // no zone to show, so a feature missing it is dropped (it is not a zone tile).
  if (typeof rawId !== "string" || rawId.length === 0) {
    return null;
  }

  const description = typeof properties.description === "string" ? properties.description : "";
  const level = typeof properties.level === "string" ? properties.level : "";
  const name = typeof properties.name === "string" ? properties.name : "";
  const organizationId =
    typeof properties.organization_id === "string" ? properties.organization_id : null;

  return {
    description,
    endAt: zoneEpochProperty(properties, "end_at"),
    id: rawId,
    level,
    name,
    organizationId,
    startAt: zoneEpochProperty(properties, "start_at"),
  };
};

/**
 * coordsEqual compares two [lng, lat(, …)] positions by value, element by
 * element. Two positions of a different length are unequal (a 2D vs 3D via).
 */
const coordsEqual = (a: Position, b: Position): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * segmentSeedsEqual reports whether two segment-edit seeds are value-equal: the
 * editable handle coordinates (seedVias) matched coordinate by coordinate and both
 * pinned boundaries matched (or both absent). beginSegmentEdit compares an incoming
 * re-arm against the last ARMED seed with it: SegmentDraftEngine, which the editing
 * hook drives, arms the edit again whenever an arming input changes and hands the
 * client a fresh copy of the seed each time, so an identity check would never hold
 * even for an unchanged seed, and a working engine must not churn on a re-arm. Comparing
 * against the armed seed (never the live draft) means a drag (which mutates the
 * draft but not the session's seed) never re-triggers arming, while the co-pilot
 * re-proposing new vias on the open edit does.
 */
const segmentSeedsEqual = (a: SegmentSeedRecord, b: SegmentSeedRecord): boolean => {
  const aVias = a.seedVias ?? [];
  const bVias = b.seedVias ?? [];
  if (aVias.length !== bVias.length) {
    return false;
  }

  for (const [index, via] of aVias.entries()) {
    const other = bVias[index];
    if (other === undefined || !coordsEqual(via, other)) {
      return false;
    }
  }

  return (
    pinsEqual(a.pinnedStart ?? null, b.pinnedStart ?? null) &&
    pinsEqual(a.pinnedEnd ?? null, b.pinnedEnd ?? null)
  );
};

/**
 * SegmentSeedRecord is the arming seed {@link segmentSeedsEqual} compares: the
 * editable handle coordinates plus the two optional pinned boundaries.
 */
interface SegmentSeedRecord {
  pinnedEnd?: Position | null | undefined;
  pinnedStart?: Position | null | undefined;
  seedVias?: Position[] | undefined;
}

/**
 * pinsEqual compares two optional pinned boundary coordinates by value, treating
 * an absent pin as equal only to another absent pin.
 */
const pinsEqual = (a: Position | null, b: Position | null): boolean =>
  a === null || b === null ? a === null && b === null : coordsEqual(a, b);

/**
 * refusedSourceOf reads the id of the source a failure came from, or `null` when it names none.
 *
 * MapLibre stamps `sourceId` on every event a source raises, a failed tile and a failed source
 * description alike, and declares it on none of them: its `ErrorEvent` type holds the error
 * alone. A style and a sprite are requested by no source, so their failures carry no id.
 */
const refusedSourceOf = (event: ErrorEvent): string | null =>
  "sourceId" in event && typeof event.sourceId === "string" ? event.sourceId : null;

/**
 * HoverSubscription is one `onFeatureHover` caller: the layers it reads, which of their features
 * it answers, the callbacks it fires, and whether the last hit-test found a feature it answers,
 * which is what makes the next miss a leave.
 */
interface HoverSubscription {
  readonly accepts: ((hit: FeatureHit) => boolean) | undefined;
  readonly handlers: FeatureHoverHandlers;
  inside: boolean;
  readonly layerIds: ReadonlySet<string>;
}

/**
 * EditEngineSeams is what the client hands an edit engine it asks for: the map the engine draws
 * on and the collaborators it shares with the client, so the engine's listeners, cursor writes
 * and layers are torn down and stacked with the client's own.
 */
interface EditEngineSeams {
  /** The cursor engine every edit pins and releases its cursor through. */
  readonly cursor: CursorEngine;
  /** The client's event scope, so the engine's listeners are swept with the client's. */
  readonly events: MapEventEngine;
  /** The MapLibre map the engine draws on. */
  readonly map: MapLibreMap;
  /** The map's one stacking registry, for an engine that adds a layer of its own. */
  readonly placement: LayerPlacement;
}

/** WaypointEngineSeams adds what a waypoint edit reads beside {@link EditEngineSeams}. */
interface WaypointEngineSeams extends EditEngineSeams {
  /** The glyph set and the canvas size the live cursor of a `point` edit is drawn with. */
  readonly cursorOptions: WaypointCursorOptions;
  /** The map reads a `poi-pick` edit makes: clicks, pointer moves and the POIs at a coordinate. */
  readonly pick: MapClickQuery;
  /** The active itinerary's lines a `point` edit snaps onto, read again on each click. */
  readonly snapSegments: () => readonly Position[][];
}

/**
 * AnyEditEngine is the engine of any edit family, as a base-map switch reads it:
 * a library stopped before the swap and started again on the incoming style.
 */
type AnyEditEngine = BoundaryEditEngine | SegmentEditEngine | WaypointEditEngine | ZoneEditEngine;

/**
 * EditEngineFactories builds the engine behind each edit family.
 *
 * It is a record the client is given and never imports. The engines stand on `terra-draw`, its
 * MapLibre adapter and `@maplibre/maplibre-gl-directions`, and a client that named them would
 * make every host of a map client install all three, a host that only shows a map included.
 * {@link MapLibreViewClient} holds no record and refuses an edit, and `MapLibreClient` from
 * `@mountaya/elements/editor` holds the one built from those engines.
 *
 * Each factory returns an engine that has attached and seeded itself, and each is handed the
 * sink the engine reports its draft through.
 */
export interface EditEngineFactories {
  /** Builds the engine of one boundary edit. */
  readonly boundary: (
    seams: EditEngineSeams,
    options: BoundaryEditOptions,
    emitDraft: EmitBoundaryDraft,
  ) => BoundaryEditEngine;
  /** Refuses a boundary edit whose engine would refuse to be built, and builds nothing. */
  readonly refuseBoundary: (options: BoundaryEditOptions) => void;
  /**
   * Refuses a segment edit whose engine would refuse to be built, and builds nothing.
   *
   * The client reads it, and its siblings, before it ends the edit a begin replaces, so a
   * refused begin leaves that edit open and drawing.
   */
  readonly refuseSegment: (options: SegmentEditOptions) => void;
  /** Refuses a waypoint edit whose engine would refuse to be built, and builds nothing. */
  readonly refuseWaypoint: (options: WaypointEditOptions) => void;
  /** Refuses a zone edit whose engine would refuse to be built, and builds nothing. */
  readonly refuseZone: (options: ZoneEditOptions) => void;
  /** Builds the engine of one segment edit, for the mode `options` names. */
  readonly segment: (
    seams: EditEngineSeams,
    options: SegmentEditOptions,
    emitDraft: EmitSegmentDraft,
    emitViaPrompt: EmitSegmentViaPrompt,
  ) => SegmentEditEngine;
  /** Builds the engine of one waypoint edit, for the mode `options` names. */
  readonly waypoint: (
    seams: WaypointEngineSeams,
    options: WaypointEditOptions,
    emitDraftChange: EmitWaypointDraftChange,
  ) => WaypointEditEngine;
  /** Builds the engine of one zone edit, for the mode `options` names. */
  readonly zone: (
    seams: EditEngineSeams,
    options: ZoneEditOptions,
    emitDraft: EmitZoneDraft,
  ) => ZoneEditEngine;
}

/**
 * The edit engine record bound to a client class's prototype, or to one client.
 *
 * It is a module-private table rather than a member a subclass overrides, so the declarations
 * of the published clients name no record type: the engines are built in, and no host supplies
 * one.
 */
const editEngineRecords = new WeakMap<object, EditEngineFactories>();

/**
 * bindEditEngines gives a client the factories its edits are built with: a class's prototype,
 * so every instance of the class edits, or one client.
 *
 * `MapLibreClient` binds its prototype in `editorClient.ts`, the one module that names the
 * drawing engines.
 */
export const bindEditEngines = (
  holder: MapLibreViewClient,
  factories: EditEngineFactories,
): void => {
  editEngineRecords.set(holder, factories);
};

/**
 * MapLibreViewClient is the MapLibre implementation of {@link MapClient} that holds no edit
 * engine: it draws, moves the camera, answers queries and drives a recording, and it refuses
 * an edit.
 *
 * It is the client of a host that shows a map and never edits one, such as a fly-through over a
 * line the host already holds, and `@mountaya/elements/view` publishes it
 * (`@mountaya/elements/video` publishes it again beside the flight). Its import graph reaches none
 * of `terra-draw`, `terra-draw-maplibre-gl-adapter` and `@maplibre/maplibre-gl-directions`, so that
 * host installs none of them. `MapLibreClient` from `@mountaya/elements/editor` is this class with
 * the edit engines built in, and every other member is the same.
 *
 * `beginSegmentEdit`, `beginWaypointEdit`, `beginZoneEdit` and `beginBoundaryEdit` throw a
 * {@link MountayaElementsError} that names `@mountaya/elements/editor`, and leave the client as
 * it was. A point pick draws nothing and works on both classes.
 *
 * Every listener the client attaches is held in a scope of its own over the map's events, so
 * `dispose()` removes each one by reference and leaves the map's, and a new client over the same
 * map listens. The always-on tile sources are tracked so a base-map switch replays them onto the
 * fresh style.
 *
 * @example
 * ```ts
 * import type { MountayaMap } from "@mountaya/elements";
 * import { MapLibreViewClient, VideoRunEngine } from "@mountaya/elements/video";
 *
 * declare const map: MountayaMap;
 *
 * const client = new MapLibreViewClient(map, {
 *   video: new VideoRunEngine(map.raw, map.events),
 * });
 * ```
 */
export class MapLibreViewClient implements MapClient {
  // The MapLibre map underneath, held directly because nearly every seam below
  // writes native style state MountayaMap does not wrap. Reaching for it is the
  // escape hatch the map names `raw`; what must NOT come through it is a layer
  // add or remove, because that steps outside the one rank registry: those go
  // through MountayaMap, via the overlay renderer.
  private readonly map: MapLibreMap;
  // The scope every listener the client and its engines attach is held in: dispose()
  // detaches those by reference and leaves the map's own, so the map outlives the client
  // and a new client over it listens. What a base-map switch decides (afterStyleLoad,
  // whenSettled, isStyleReloading) it reads from the map's engine, which announces every
  // switch. It reads as disposed once the client or the map is.
  private readonly events: MapEventEngine;
  // The map's own event engine, which outlives the client: dispose() hands it the one write that
  // must still land on a style that is loading, the indicator's removal.
  private readonly mapEvents: MapEventEngine;
  // Owns the canvas cursor and the lock an itinerary edit holds over it: every
  // cursor write funnels through it so a feature-hover leave cannot clear a
  // pinned edit cursor. Its mouseout re-assert listener is registered through
  // the same event engine, so dispose sweeps it.
  private readonly cursor: CursorEngine;
  // The tile-overlay + itinerary render surface: it owns the desired tile
  // sources, the drawn layer ids, the per-layer visibility, the deterministic
  // stacking-rank working set, and the itinerary emphasis/exclusion/edit state,
  // and exposes the commands that (re-)paint them. The itinerary is drawn by the
  // tile layers, so tiles + itinerary rendering are one collaborator.
  // Constructed with the map + the client's event scope; the missing-image resolver it
  // installs is cleared by the scope's dispose().
  private readonly overlay: OverlayRenderer;
  // The one stacking registry, handed to every renderer and edit engine that adds a
  // layer of its own. It is a callback pair over the overlay rather than the overlay
  // itself: the borrowers are constructed before it, and they only ever call during a
  // paint, by which point it exists.
  private readonly placement: LayerPlacement;
  // The last constraints applied via setConstraints. They are map-level (they
  // survive setStyle), but are re-asserted at the end of setBaseTerrain so a
  // terrain switch can never drop them.
  private lastConstraints: MapConstraints | null = null;
  // The active segment-edit engine (the directions SDK engine for a `directions`
  // edit, the freehand TerraDraw engine for a `linestring` edit), built per
  // edit on beginSegmentEdit and disposed on endSegmentEdit, so at most one
  // segment engine is ever attached and a client that never edits never
  // constructs either (nor pays their bundle). Null between edits.
  private segmentEditEngine: SegmentEditEngine | null = null;
  // The segment id and mode the active engine targets, tracked so beginSegmentEdit is idempotent
  // for a re-call with the same {segmentId, mode}: SegmentDraftEngine arms the edit again whenever
  // an arming input changes, and an unchanged session must NOT churn a working engine. A different
  // segment or mode disposes the existing engine before constructing the next.
  private segmentEditEngineSegmentId: string | null = null;
  private segmentEditEngineMode: SegmentEditOptions["mode"] | null = null;
  // The seed (editable handle coordinates + pinned boundaries) the active engine was
  // ARMED with, tracked so beginSegmentEdit's idempotency check can value-compare
  // it against a re-arm: an unchanged {segmentId, mode, seed} re-call leaves the
  // engine in place (a re-render must not churn a working edit), while a CHANGED
  // seed on the same segment + mode (the co-pilot re-proposing new vias on the
  // open edit) disposes and rebuilds so the engine re-seeds. Held here rather
  // than read off the live draft so a mid-edit drag (which mutates the draft, not
  // the armed seed) never trips the re-seed. Null between edits.
  private segmentEditEngineSeed: SegmentSeedRecord | null = null;
  // The active waypoint-edit engine (the TerraDraw point engine for a `point`
  // edit, the POI-pick engine for a `poi-pick` edit), built per edit on
  // beginWaypointEdit and disposed on endWaypointEdit. Mirrors the segment
  // family's lifecycle so the two engine groups read as parallel by
  // construction; mutual exclusion across families is enforced one level up
  // at the tool layer. Null between edits.
  private waypointEditEngine: WaypointEditEngine | null = null;
  // The waypoint id and mode the active waypoint engine targets, tracked for
  // the same idempotency reason as the segment fields above.
  private waypointEditEngineWaypointId: string | null = null;
  private waypointEditEngineMode: WaypointEditOptions["mode"] | null = null;
  // The segment-draft subscribers, held on the client (not the per-edit
  // engine) so the seam survives an engine swap between modes and outlives an
  // individual edit: the editor subscribes once for the whole session and
  // every engine emits into this one set. Detached on dispose.
  private readonly segmentDraftSubscribers = new Set<(draft: SegmentDraft) => void>();
  // The segment via-prompt subscribers, held on the client for the same reason as
  // the segment-draft subscribers. Fires discretely: once per gesture that landed
  // on an existing handle, which the engine hands over instead of acting on.
  private readonly segmentViaPromptSubscribers = new Set<(prompt: SegmentViaPromptEvent) => void>();
  // The waypoint-draft-change subscribers, held on the client for the same
  // reason as the segment-draft subscribers. Fires discretely (once per click
  // that produces a change). See WaypointEngineDraftChange.
  private readonly waypointDraftChangeSubscribers = new Set<
    (change: WaypointEngineDraftChange) => void
  >();
  // The active point-pick engine: the generic "click the map to pick a
  // coordinate" primitive built per pick on beginPointPick and disposed on
  // endPointPick. Mirrors the segment/waypoint engine lifecycle so the three
  // read as parallel by construction; mutual exclusion across families is
  // enforced one level up at the tool layer. Null between picks. The pick has
  // no id or mode to track (it is target-keyed only, and target rides on the
  // begin call, not the engine), so unlike the segment/waypoint fields there is
  // no idempotency key here: a repeated begin always replaces the prior pick.
  private pointPickEngine: PointPickEngine | null = null;
  // The point-pick-change subscribers, held on the client (not the per-pick
  // engine) for the same reason as the segment-/waypoint-draft subscribers: the
  // seam outlives an engine swap, so a caller subscribes once for the whole
  // session. Fires discretely (once per armed click). See PointPickChange.
  private readonly pointPickChangeSubscribers = new Set<(change: PointPickChange) => void>();
  // The active zone-edit engine: the TerraDraw zone engine built per edit on
  // beginZoneEdit and disposed on endZoneEdit, so at most one zone engine is ever
  // attached. Mirrors the segment/waypoint engine lifecycle so the authoring
  // families read as parallel by construction; mutual exclusion across families is
  // enforced one level up at the tool layer. Null between edits.
  private zoneEditEngine: ZoneEditEngine | null = null;
  // The zone id and mode the active zone engine targets, tracked for the same
  // idempotency reason as the segment/waypoint fields: the editing hook arms the
  // edit on every (client, session) change, and an unchanged session must not
  // churn a working engine. A different zone or mode disposes the active engine
  // before constructing the next.
  private zoneEditEngineZoneId: string | null = null;
  private zoneEditEngineMode: ZoneEditOptions["mode"] | null = null;
  // The colour the active zone engine draws in, so a begin that repeats the edit restyles it
  // only when the colour it states is another.
  private zoneEditEngineColor: string | null = null;
  // The zone-draft subscribers, held on the client (not the per-edit engine) so
  // the seam survives an engine swap and outlives an individual edit, the same
  // posture as the segment-draft subscribers. Detached on dispose.
  private readonly zoneDraftSubscribers = new Set<(draft: ZoneDraft) => void>();
  // The active boundary-edit engine: the TerraDraw rectangle engine built per edit
  // on beginBoundaryEdit and disposed on endBoundaryEdit, so at most one is ever
  // attached. Mirrors the other authoring families' engine lifecycle. Null between
  // edits.
  private boundaryEditEngine: BoundaryEditEngine | null = null;
  // The feature id the active boundary engine targets, tracked for the same
  // idempotency reason as the other families: a re-arm for the same region must not
  // churn a working engine, while a different region disposes it first.
  private boundaryEditEngineFeatureId: string | null = null;
  // The boundary-draft subscribers, held on the client (not the per-edit engine) so
  // the seam survives an engine swap and outlives an individual edit. Detached on
  // dispose.
  private readonly boundaryDraftSubscribers = new Set<(draft: BoundaryDraft) => void>();
  // The lock an authoring edit (any edit family, or a point pick) holds over the
  // map: the base-map-switch block setBaseTerrain reads to refuse a terrain swap
  // mid-edit so a swap cannot wipe the editable feature. Drag-pan is NOT part of
  // it: each engine owns pan itself (panning empty map while editing, disabling
  // only while dragging a handle). Every family acquires it on begin* and releases
  // it on end* through the same guard, so the lock is provably identical across edits.
  // Constructed with the map in the constructor.
  private readonly lock: MapLockGuard;
  // The base-map switch asked for while an edit held the lock, or null when none is held. An
  // edit refuses the swap, which would wipe the feature being edited, and the last one asked
  // for is applied when the edit ends, so the map and the terrain its caller chose agree again.
  private heldBaseTerrain: BaseTerrainConfig | null = null;
  // The edit engines whose replay is queued behind a style that is loading. An engine is in it
  // from the moment its replay is queued until that replay runs, so one stopped for a swap is
  // started again once, however many switches and begins asked for it meanwhile.
  private readonly enginesAwaitingReplay = new Set<AnyEditEngine>();
  // The single marker echoing the elevation profile's hovered position, moved as
  // the chart cursor sweeps and removed when it leaves; held so a new position
  // moves the one marker rather than stacking, and dispose removes it.
  private profileMarker: Marker | null = null;
  // The head descriptor the live marker was built with, reduced to a comparable
  // key. A Marker cannot be restyled after construction, so this is what tells a
  // move apart from a hand-off between the two surfaces that drive the marker (the
  // elevation chart's activity pin and an armed gesture's own glyph).
  private profileMarkerIconKey: string | null = null;
  // The single bearing marker the Street View mini-map drops at the panorama
  // position, rotated by the live panorama heading. Held so a new position moves
  // the one marker rather than stacking, and the modal unmount + dispose remove
  // it.
  private miniBearingMarker: Marker | null = null;
  // Counts the placements and clears of that marker asked for so far, so a first placement
  // held behind the render can tell whether it is still the last thing its caller asked.
  private miniBearingPlacement = 0;
  // The transient search-result render (a place pin, a POI icon, or a way
  // polyline / dashed bounds / pin fallback chain) the search seam paints when a
  // user picks a result. It owns its own source/layers + place-pin marker and
  // tears down the previous render on every set, so at most one highlight is on
  // screen. Constructed with the map + event engine in the constructor; dispose
  // sweeps a lingering one.
  private readonly searchHighlight: SearchHighlightLayer;
  // The read-only render of collaborators' in-flight edits: one glowing, pulsing
  // line / ring / zone outline per peer draft, in the peer's color, with a name
  // label + endpoint puck on a segment ghost. It never arms TerraDraw; it survives a
  // base-map switch through its own replay below, and owns one shared rAF pulse loop.
  private readonly peerDraft: PeerDraftLayer;
  // The read-only overlay painting a NON-PERSISTED itinerary draft (an import
  // preview). A persisted itinerary paints through the always-on vector tiles, so
  // this layer carries the only on-map render a draft (which has no tiles yet)
  // gets. It owns its own GeoJSON source + line/symbol layers and survives a
  // base-map switch via replay() (registered in setBaseTerrain alongside the
  // edit engines' replay-after-reload) so a terrain swap mid-preview keeps the
  // draft on screen. Constructed with the map in the constructor.
  private readonly itineraryPreview: ItineraryPreviewLayer;
  // The single requestAnimationFrame loop that streams the dashes of the edit-view direction
  // flow, the one animated direction layer the map draws (the tile view draws static chevrons).
  // dispose stops the loop and detaches its visibility listener.
  private readonly flowAnimator: DirectionFlowAnimator;
  // The edit-view direction indicator: the animated flow + chevrons that follow a
  // segment's DRAFT geometry while it is being edited (the persisted tile copy of
  // both is hidden by the overlay's edit styling). Re-added after a base-map switch
  // via replay() in setBaseTerrain, alongside the itinerary preview. Constructed with
  // the map in the constructor.
  private readonly editDirectionArrows: DirectionArrowLayer;
  // The latest line a draft asked the indicator to follow, waiting for the frame that draws
  // it, and that frame. A drag reports a draft on every pointer move, and a write re-tiles the
  // line in the renderer's worker, so the indicator is rewritten once a frame at most.
  private editArrowLine: Position[] | null = null;
  private editArrowFrame: number | null = null;
  // Whether the indicator stands on the map: its first line is drawn at once, so the layers
  // stand up in the turn the edit's first draft arrives.
  private editArrowsDrawn = false;
  // The latest line held for a style that cannot take a source yet, and whether a wait for that
  // style is open: a base-map switch, or the style MapLibre sets again as a lost WebGL context
  // returns, refuses a source in MapLibre's own words until it has loaded.
  private editArrowHeld: Position[] | null = null;
  private editArrowAwaitingStyle = false;
  // The restricted stretches of the route a segment edit has routed, striped over the live line
  // (the saved stripes of the segment are hidden by the overlay's edit styling). Re-added after a
  // base-map switch via replay() in setBaseTerrain, beside the direction indicator.
  private readonly editRoadAccess: RoadAccessLineEngine;
  // The route the live stretches were last drawn from, so a draft that carries the same route
  // (a drag of a via before the re-route answers) writes nothing, and the stretches waiting for
  // a style that can take a source, drawn once it has loaded.
  private editRoadAccessRoute: SegmentRoute | null = null;
  private editRoadAccessHeld:
    | readonly Feature<LineString, { readonly kind: RoadAccessKind }>[]
    | null = null;
  // The video-run subsystem, when the host supplied one: orchestrates a preview/record
  // flight over the map (camera snapshot + restore, abort-signal lifecycle, the moving
  // "you are here" dot) and owns the in-flight run. Optional, because recording carries
  // a video encoder and a map that only draws a route should not: absent, the
  // recording methods report unsupported and everything else works unchanged.
  private readonly video?: VideoSeam | undefined;
  // The glyph set every sprite, marker and cursor on this map is drawn from, taken off
  // the map the host constructed. One seam, read in one place: a host chooses its glyphs
  // when it builds the map, and nothing downstream can be handed a different set.
  private readonly icons: IconProvider;
  // The pair the waypoint edit engine paints its live cursor from. DERIVED rather than
  // taken as an option, because the cursor is a preview of the marker the next click will
  // land (same glyph set, same canvas size) and a second option to supply would be a
  // second chance to supply a different one.
  private readonly waypointCursor: WaypointCursorOptions;
  // Whether the map was constructed with a MapLibre `#view` hash on the URL: a genuine
  // publisher default view, captured by MapView before the map writes its own `#view` on
  // the first move. Exposed through hadInitialViewHash so the embed can defer its fit to
  // a real captured view while ignoring the self-written hash.
  private readonly initialViewHash: boolean;
  // The animation frames a settled tile refresh is still waiting on, by handle, so dispose
  // cancels them. The refresh's idle listener needs no entry here: it is held by the event
  // manager, whose dispose detaches it.
  private readonly settleFrames = new Set<number>();
  // The feature-hover subscriptions, in the order they were made. They share one map-level
  // mousemove and one hit-test per animation frame: MapLibre answers a layer-scoped listener
  // with a query of its own on every mousemove, and a hover needs an enter, a move and a leave
  // listener on each layer, so listening per layer costs a hit-test per listener, per layer,
  // per move.
  private readonly hoverSubscriptions = new Set<HoverSubscription>();
  // Every layer a hover subscription reads, each named once, in subscription order. Kept
  // beside the subscriptions so a frame's hit-test does not rebuild the union.
  private hoverLayerIds: string[] = [];
  // Detaches the map-level mousemove and mouseout listeners the hover seam holds, or null
  // while nothing is subscribed.
  private detachHoverListeners: (() => void) | null = null;
  // The pointer's latest position, in container pixels, waiting for the frame that hit-tests
  // it. Null once that frame has read it, and when the pointer leaves the canvas.
  private hoverPoint: MapMouseEvent["point"] | null = null;
  // The animation frame the next hover hit-test waits on, or null when none is scheduled.
  private hoverFrame: number | null = null;
  // Where the pointer last was over the canvas, in container pixels. It outlives the hit-test
  // that read it, so a subscription made under a pointer at rest can be told what is under
  // it. Null when the pointer left the canvas, and while the seam holds no listener.
  private hoverRestingPoint: MapMouseEvent["point"] | null = null;
  // The animation frame the seam's teardown waits on once its last subscription ended, or
  // null when none is scheduled. A subscription made before the frame runs withdraws it.
  private hoverTeardownFrame: number | null = null;
  // Whether the hover seam's last cursor write asked for the pointer. Held on the client
  // rather than on a subscription, so a pointer cursor outlives the subscription that asked
  // for it and the next hit-test off every feature still puts the base cursor back.
  private hoverPointer = false;
  // The sources whose latest answer is a refusal of access, and `null` for a refusal that
  // names no source. Kept by the client from its construction, subscribed to or not, so the
  // standing answer is there for a host that is handed the client after a refusal landed.
  private readonly refusedSources = new Set<string | null>();
  // The subscribers told when the last standing refusal ends.
  private readonly tilesAccessRestoredSubscribers = new Set<() => void>();
  // Detaches each `pointerleave` listener a caller has on the canvas, one function a listener.
  private readonly pointerLeaveDetachers = new Set<() => void>();
  // Ends each wait held behind a queued slot write, one function a wait. A wait takes its own
  // out when the write lands, and dispose calls what is left, so a wait held behind work that
  // a torn-down map will never finish has something to end it and a wait that ended leaves
  // nothing behind.
  private readonly slotWriteWaits = new Set<() => void>();

  /**
   * Builds the client over a map the host owns. Every listener the client attaches is held in a
   * scope of its own over the map's events, so `dispose()` takes off those alone.
   *
   * @param mountayaMap The map the client draws on. Its glyph set (`icons`) is the one every
   * sprite, marker and cursor of the client is drawn from.
   * @param options The recorder, and whether the page URL carried a `#view` hash.
   * @throws {MountayaElementsError} When the map's `icons.viewBox` is not a finite number above
   * 0, or its `icons.strokeWidth` is not a finite number (above 0 under `stroke`, 0 or above
   * under `fill`). The client attaches nothing before it refuses.
   */
  constructor(
    private readonly mountayaMap: MountayaMap,
    // What the host supplies beside the map: the recording subsystem (a video encoder) and
    // whether the page URL carried a `#view` hash. Both optional, both degrading to a defined
    // behavior rather than to a broken one.
    options: MapLibreClientOptions = {},
  ) {
    // A glyph set no sprite can be drawn with is refused before the client attaches anything.
    // A constructor that throws hands back no client to dispose, so a listener attached first
    // would stay on the map's event engine.
    refuseUndrawableProvider(
      this.editEngines() === null ? "MapLibreViewClient" : "MapLibreClient",
      mountayaMap.icons,
    );
    this.initialViewHash = options.initialViewHash ?? false;
    this.video = options.video;
    this.icons = mountayaMap.icons;
    this.waypointCursor = { provider: mountayaMap.icons, size: MARKER_SPRITE_PX };

    // The MapLibre map the facade holds, kept as a field because the studio's own cartography is
    // written against it: the camera cluster (zoomIn/zoomOut/resetNorth/
    // jumpToPose/getCameraPose/project/unproject) plus fitBounds, tryGeolocate, the two scoped
    // feature queries, zoneAtPoint, setConstraints and sampleTerrainElevation. Each was measured
    // against the facade and stays here: each is a one-line forward with no state between them, or
    // carries a channel the facade does not (`animate: false`, accuracy framing, active-overlay
    // scoping, a re-asserted `lastConstraints`, a synchronous read against a Promise). Routing them
    // through the facade would swap `this.map.zoomIn()` for its own `this.raw.zoomIn()`: no logic
    // removed, no invariant unified, and more forwards for every map double to carry. The seams
    // that DO hold state (the one rank registry, the shared event engine, the style swap, layer
    // visibility and the label language) go through the facade, which is the line between the two.
    const map = mountayaMap.raw;
    this.map = map;
    this.mapEvents = mapEventEngineOf(mountayaMap);
    this.events = new MapEventScopeEngine(map, this.mapEvents);
    this.trackTilesAccess();
    this.redrawEditsAsContextReturns();
    this.cursor = new CursorEngine(map, this.events);
    this.lock = new MapLockGuard();
    // Every renderer that adds a layer of its own borrows the one stacking registry
    // rather than keeping its own, so each lands in its band instead of on top of
    // everything, and so `featuresAt`, which queries exactly the layers the registry
    // knows, can see them. The calls are wrapped rather than passed by reference
    // because the overlay is built below and these only run during a paint.
    this.placement = {
      addLayerOrdered: (spec, rank) => this.overlay.addLayerOrdered(spec, rank),
      forgetLayerRank: (layerId) => this.overlay.forgetLayerRank(layerId),
    };
    this.itineraryPreview = new ItineraryPreviewLayer(map, this.placement);
    this.searchHighlight = new SearchHighlightLayer(map, this.placement, this.events, this.icons);
    this.peerDraft = new PeerDraftLayer(map, this.placement, this.events);
    // The shared direction-flow animator. The edit-view layer registers its flow layer with it
    // on each segment edit.
    this.flowAnimator = new DirectionFlowAnimator(map);
    this.editDirectionArrows = new DirectionArrowLayer(map, this.placement);
    this.editRoadAccess = new RoadAccessLineEngine(map, this.placement, this.icons);
    // The tile-overlay + itinerary render surface. It registers the missing-image sprite
    // resolver through the client's event scope (so the scope's `dispose()` clears it) and
    // warms the marker-sprite registry on construction, so the first paint of an itinerary or
    // POI overlay finds every bounded-vocabulary sprite present.
    this.overlay = new OverlayRenderer(mountayaMap, this.events);
  }

  /**
   * beginSegmentEdit attaches a per-mode edit engine (directions SDK or TerraDraw)
   * for the targeted segment and paints the segment as a dual render: its tile
   * copy stays on screen at 75% opacity with a dashed line, and the editable
   * overlay the engine draws renders on top at full opacity. The user sees the
   * saved version alongside the in-progress edit, so an inadvertent change is
   * obvious against the original. The map refuses a base-map switch for the
   * duration of the edit; drag-pan is left to the engine.
   */
  beginSegmentEdit(options: SegmentEditOptions): void {
    // A disposed client has let go of the map: it arms nothing on it.
    if (this.events.disposed) {
      return;
    }

    // A begin its engine would refuse is refused first: before the edit that stands is ended,
    // and before a re-call for that edit returns, so a refusal reads the same whatever is armed.
    this.requireEditEngines("beginSegmentEdit").refuseSegment(options);

    // Idempotent for the same {segmentId, mode} AND an unchanged seed:
    // SegmentDraftEngine arms the edit again whenever an arming input changes, so
    // an unchanged session re-call must not churn a working engine. The seed is
    // VALUE-compared (not by identity: buildSegmentEditOptions copies the seed on
    // every arming) so a re-arm carrying the SAME handles + pinned start
    // early-returns exactly as a pure re-arm should, while a CHANGED seed on the
    // same segment + mode (the co-pilot re-proposing new vias on the open edit)
    // falls through to the dispose + rebuild below so the engine re-seeds on the
    // new proposal. A different segment or mode disposes the active engine before
    // constructing the next (the same path endSegmentEdit runs) so at most one
    // engine is ever attached.
    if (
      this.segmentEditEngine &&
      this.segmentEditEngineSegmentId === options.featureId &&
      this.segmentEditEngineMode === options.mode &&
      this.segmentEditEngineSeed !== null &&
      segmentSeedsEqual(this.segmentEditEngineSeed, options)
    ) {
      return;
    }

    if (this.segmentEditEngine) {
      this.teardownSegmentEdit();
    }

    // Build the engine for the mode: the directions SDK engine routes the
    // vias and draws the routed line internally; the freehand TerraDraw
    // engine shapes a linestring. Both emit through the client-owned
    // subscriber sinks, so the draft seam is identical regardless of which
    // engine is active. The engine attaches + seeds itself in its constructor.
    const segmentEngine = this.armEditEngine("segment", () => this.buildSegmentEngine(options));
    this.segmentEditEngine = segmentEngine;
    this.replayIfStyleReloading(segmentEngine);
    this.segmentEditEngineSegmentId = options.featureId;
    this.segmentEditEngineMode = options.mode;
    // Record the seed the engine was armed with so a later re-arm can value-compare
    // against it: a matching seed is the idempotent no-op above, a changed one
    // re-seeds.
    this.segmentEditEngineSeed = {
      pinnedEnd: options.pinnedEnd ?? null,
      pinnedStart: options.pinnedStart ?? null,
      seedVias: options.seedVias ?? [],
    };

    // De-emphasize the edited segment's tile copy (75% opacity + dashed) so the
    // user sees the saved version alongside the editable overlay rendered on top
    // at full opacity. The id is remembered so endSegmentEdit restores exactly
    // this segment's normal paint rather than rebuilding every layer.
    this.overlay.setEditedSegment(options.featureId);
  }

  beginWaypointEdit(options: WaypointEditOptions): void {
    // A disposed client has let go of the map: it arms nothing on it.
    if (this.events.disposed) {
      return;
    }

    // A begin its engine would refuse is refused first, as the segment family's is.
    this.requireEditEngines("beginWaypointEdit").refuseWaypoint(options);

    // Idempotent for the same {waypointId, mode}: mirrors the segment
    // family's behavior so a hook arming on every (client, session) change
    // does not churn a working engine.
    if (
      this.waypointEditEngine &&
      this.waypointEditEngineWaypointId === options.waypointId &&
      this.waypointEditEngineMode === options.mode
    ) {
      return;
    }

    if (this.waypointEditEngine) {
      this.teardownWaypointEdit();
    }

    const waypointEngine = this.armEditEngine("waypoint", () => this.buildWaypointEngine(options));
    this.waypointEditEngine = waypointEngine;
    this.replayIfStyleReloading(waypointEngine);
    this.waypointEditEngineWaypointId = options.waypointId;
    this.waypointEditEngineMode = options.mode;

    // Suppress the edited waypoint's committed tile copy so it stops painting under
    // the live DraftWaypointMarker: without this a custom-point waypoint double-renders
    // (once from the vector tile keyed by waypoint_id, once from the draft DOM marker).
    // The id is the waypoint UUID the point tile carries as its `waypoint_id` property;
    // for a not-yet-persisted point it is a harmless no-op, for a reposition it hides
    // the committed copy, the same posture beginZoneEdit's setEditedZone takes.
    // endWaypointEdit clears it (on both cancel and save) so the committed point
    // repaints at its new position.
    this.overlay.setEditedWaypoint(options.waypointId);
  }

  endWaypointEdit(): void {
    this.teardownWaypointEdit();
    this.applyHeldBaseTerrain();
  }

  /** teardownWaypointEdit is endWaypointEdit without the base-map switch the edit held. */
  private teardownWaypointEdit(): void {
    this.waypointEditEngine?.dispose();
    this.waypointEditEngine = null;
    this.waypointEditEngineWaypointId = null;
    this.waypointEditEngineMode = null;

    // Restore the edited waypoint's committed tile copy: clearing the excluded id drops
    // the suppression filter so the persisted point repaints once the live draft marker
    // is gone. It runs on BOTH cancel (waypointEditCancel) and save (waypointEditCommit):
    // on cancel the committed point reappears in place, on save
    // refreshItineraryTilesWhenSettled then moves it to the new position. Mirrors
    // endZoneEdit clearing setEditedZone(null).
    this.overlay.setEditedWaypoint(null);

    // Release the base-map-switch block even on a defensive call when no engine
    // was active, so an end*Edit always leaves the terrain lock down.
    this.lock.release("waypoint");
  }

  beginPointPick(_options: PointPickOptions): void {
    // A disposed client has let go of the map: it arms nothing on it.
    if (this.events.disposed) {
      return;
    }

    // `target` (a route endpoint, or the point a segment is split at) rides on
    // the options for symmetry with the begin/end edit families and for the
    // app-side cursor tooltip + telemetry; the map leaf is target-agnostic (it
    // just captures clicks) so the option is not read here. Adding a target is
    // therefore a type-level widening with no branch to follow it here.
    // A repeated begin always replaces the prior pick: there
    // is no idempotency key (a point pick is target-keyed only, and the target
    // lives on this call rather than the engine), so disposing first guarantees
    // at most one pick engine is ever armed and that its lock acquire/release
    // stay balanced across the swap.
    if (this.pointPickEngine) {
      this.teardownPointPick();
    }

    // The engine acquires the base-map-switch block in its constructor and
    // releases it on dispose, so the lock stays balanced with the engine's
    // lifetime here, unlike the segment/waypoint families, which acquire on
    // the client. Drag-pan stays enabled (the guard never touches pan) so the
    // user can roam the map to the pick target before clicking. The engine
    // emits each click through the client-owned change sink.
    // The pick's clicks are taken (takeMapClicks): a click is the pick's, and the line or the
    // marker under it is not also selected, opened or armed for an edit.
    this.pointPickEngine = new PointPickEngine(
      (change) => this.emitPointPickChange(change),
      { onMapClick: (cb) => this.takeMapClicks(cb) },
      this.lock,
    );
  }

  endPointPick(): void {
    this.teardownPointPick();
    this.applyHeldBaseTerrain();
  }

  /** teardownPointPick is endPointPick without the base-map switch the pick held. */
  private teardownPointPick(): void {
    // Disposing the engine detaches its click subscription and releases the
    // base-map-switch block (the engine owns the lock for its lifetime). A
    // defensive call with no engine armed is a no-op: no point pick raised the
    // lock, so there is nothing to lower.
    this.pointPickEngine?.dispose();
    this.pointPickEngine = null;
  }

  beginZoneEdit(options: ZoneEditOptions): void {
    // A disposed client has let go of the map: it arms nothing on it.
    if (this.events.disposed) {
      return;
    }

    // A begin its engine would refuse is refused first, as the segment family's is: a re-key
    // below keeps the engine, and the colour it then paints is one this read accepts.
    this.requireEditEngines("beginZoneEdit").refuseZone(options);

    // Idempotent for the same {zoneId, mode}: the editing hook arms the edit on
    // every (client, session) change, so an unchanged session re-call must not
    // churn a working engine, the same guard the segment/waypoint families use. A
    // re-call that states another colour restyles the engine it keeps, as a re-key
    // below does. A different zone or mode disposes the active engine before
    // constructing the next, so at most one zone engine is ever attached.
    if (
      this.zoneEditEngine &&
      this.zoneEditEngineZoneId === options.featureId &&
      this.zoneEditEngineMode === options.mode
    ) {
      this.restyleZoneEdit(this.zoneEditEngine, options.color);

      return;
    }

    // Re-key in place: a create→edit promotion (the first save of a new zone)
    // swaps the client-minted draft id for the server's persisted id while the
    // SAME shape stays on the map. When the mode is unchanged and the incoming
    // seed equals the live engine's current geometry, this is the same engine
    // under a new id: so retarget it (re-point the suppressed tile id) WITHOUT
    // disposing + rebuilding, which would flicker the draw and drop the in-flight
    // shape. The editing hook re-fires beginZoneEdit on the id change with the
    // session draft as the seed, so this branch absorbs that re-arm with no churn;
    // no camera move happens here (only openForEdit frames the camera). A genuine
    // zone/mode swap (a different shape, or a different mode) falls through to the
    // dispose + rebuild below.
    if (
      this.zoneEditEngine &&
      this.zoneEditEngineMode === options.mode &&
      this.zoneEditEngineZoneId !== options.featureId &&
      geometriesEqual(options.seedGeometry ?? null, this.zoneEditEngine.readDraft())
    ) {
      this.zoneEditEngineZoneId = options.featureId;
      // The zone under its new id is drawn in the colour this begin states, as a rebuilt
      // engine would draw it.
      this.restyleZoneEdit(this.zoneEditEngine, options.color);
      // Re-point the tile suppression onto the new (now persisted) id so the saved
      // copy of the just-created zone stays hidden under the live draft.
      this.overlay.setEditedZone(options.featureId);

      return;
    }

    if (this.zoneEditEngine) {
      this.teardownZoneEdit();
    }

    // Build the engine for the mode: it arms the matching TerraDraw draw mode +
    // the select mode and attaches + seeds itself in its constructor, emitting
    // through the client-owned draft sink so the seam is identical to the segment
    // family's.
    const zoneEngine = this.armEditEngine("zone", () => this.buildZoneEngine(options));
    this.zoneEditEngine = zoneEngine;
    this.replayIfStyleReloading(zoneEngine);
    this.zoneEditEngineZoneId = options.featureId;
    this.zoneEditEngineMode = options.mode;
    this.zoneEditEngineColor = options.color;

    // Suppress the edited zone's persisted tile copy so it stops painting
    // underneath the live TerraDraw feature: without this the zone double-renders
    // (once from the vector tile, once from the editable draw). The id is the zone
    // UUID the tile carries as its `id` property; for a fresh create it is not in
    // the tile yet so the filter is a harmless no-op, and for a reshape it hides
    // the persisted copy, the same posture beginSegmentEdit's setEditedSegment
    // takes for a not-yet-persisted segment. endZoneEdit clears it so the saved
    // geometry repaints.
    this.overlay.setEditedZone(options.featureId);
  }

  endZoneEdit(): void {
    this.teardownZoneEdit();
    this.applyHeldBaseTerrain();
  }

  /** teardownZoneEdit is endZoneEdit without the base-map switch the edit held. */
  private teardownZoneEdit(): void {
    // Dispose the active engine: it removes its rendered layers + sources, detaches
    // its TerraDraw change listener (clear → stop), and pops any vertex-hover cursor
    // override it pushed. The base "+" lock is owned by the hook, which releases it
    // on its own teardown.
    this.zoneEditEngine?.dispose();
    this.zoneEditEngine = null;
    this.zoneEditEngineZoneId = null;
    this.zoneEditEngineMode = null;
    this.zoneEditEngineColor = null;

    // Restore the edited zone's tile copy: clearing the excluded id drops the
    // suppression filter so the persisted geometry repaints once the live feature
    // is gone. It runs BEFORE the edit teardown's refreshZoneTiles bust: editCancel
    // and the cross-family teardown tear the edit down (this call) and only then
    // refetch the tiles, so a reshape saved during the still-armed edit repaints
    // against a layer whose filter is already back to the manifest base. Mirrors
    // endSegmentEdit clearing setEditedSegment(null).
    this.overlay.setEditedZone(null);

    // Release the base-map-switch block even on a defensive call when no engine was
    // active, so an end*Edit always leaves the terrain lock down.
    this.lock.release("zone");
  }

  isZoneEditing(zoneId?: string): boolean {
    if (this.zoneEditEngine === null) {
      return false;
    }

    if (zoneId === undefined) {
      return true;
    }

    return this.zoneEditEngineZoneId === zoneId;
  }

  setZoneDraftStyle(style: { color: string }): void {
    if (this.zoneEditEngine) {
      this.restyleZoneEdit(this.zoneEditEngine, style.color);
    }
  }

  /** restyleZoneEdit draws the zone under edit in `color`, and writes nothing when it already is. */
  private restyleZoneEdit(engine: ZoneEditEngine, color: string): void {
    if (this.zoneEditEngineColor === color) {
      return;
    }

    engine.setDraftStyle({ color });
    this.zoneEditEngineColor = color;
  }

  getZoneDraft(): ZoneDraft | null {
    // The engine's readDraft returns the geometry alone (the base contract's
    // TDraft); compose the wider ZoneDraft with the tracked mode here. The mode is
    // immutable for the session, so the tracked value always matches the drawn
    // shape's kind. A read is a snapshot, not an interactive edit, so it is flagged
    // programmatic: a history consumer reads it to record state, never to
    // originate a change. And it is settled, as every programmatic draft is: a
    // caller persisting it holds the shape as it stands, not a frame to replace.
    const geometry = this.zoneEditEngine?.readDraft();
    if (!geometry || this.zoneEditEngineMode === null) {
      return null;
    }

    return { geometry, mode: this.zoneEditEngineMode, phase: "settled", programmatic: true };
  }

  applyZoneDraft(geometry: Polygon): void {
    this.zoneEditEngine?.applyDraft(geometry);
  }

  onZoneDraftChange(cb: (draft: ZoneDraft) => void): () => void {
    // The subscriber registry lives on the client, not the per-edit engine, so the
    // seam survives an engine swap and outlives an individual edit, the same
    // posture as onSegmentDraftChange. CONTINUOUS: fires per geometry change.
    this.zoneDraftSubscribers.add(cb);

    return () => {
      this.zoneDraftSubscribers.delete(cb);
    };
  }

  beginBoundaryEdit(options: BoundaryEditOptions): void {
    // A disposed client has let go of the map: it arms nothing on it.
    if (this.events.disposed) {
      return;
    }

    // A begin its engine would refuse is refused first, as the segment family's is.
    this.requireEditEngines("beginBoundaryEdit").refuseBoundary(options);

    // Idempotent for the same region: the editing surface arms the edit whenever the
    // client lands, so an unchanged re-call must not churn a working engine, the same
    // guard the other authoring families use.
    if (this.boundaryEditEngine && this.boundaryEditEngineFeatureId === options.featureId) {
      return;
    }

    if (this.boundaryEditEngine) {
      this.teardownBoundaryEdit();
    }

    // The engine arms the rectangle + select modes and attaches + seeds itself in its
    // constructor, emitting through the client-owned draft sink so the seam is
    // identical to the other families'.
    const boundaryEngine = this.armEditEngine("boundary", () => this.buildBoundaryEngine(options));
    this.boundaryEditEngine = boundaryEngine;
    this.replayIfStyleReloading(boundaryEngine);
    this.boundaryEditEngineFeatureId = options.featureId;
  }

  endBoundaryEdit(): void {
    this.teardownBoundaryEdit();
    this.applyHeldBaseTerrain();
  }

  /** teardownBoundaryEdit is endBoundaryEdit without the base-map switch the edit held. */
  private teardownBoundaryEdit(): void {
    // Dispose the active engine: it removes its rendered layers + sources, detaches
    // its TerraDraw listeners, and releases the create-cursor lock it owns (unlike the
    // zone family, no hook above holds that lock).
    this.boundaryEditEngine?.dispose();
    this.boundaryEditEngine = null;
    this.boundaryEditEngineFeatureId = null;

    // Release the base-map-switch block even on a defensive call when no engine was
    // active, so an end*Edit always leaves the terrain lock down.
    this.lock.release("boundary");
  }

  isBoundaryEditing(): boolean {
    return this.boundaryEditEngine !== null;
  }

  applyBoundaryDraft(bbox: BoundingBox): void {
    this.boundaryEditEngine?.applyDraft(bbox);
  }

  clearBoundaryDraft(): void {
    this.boundaryEditEngine?.clearDraft();
  }

  getBoundaryDraft(): BoundingBox | null {
    return this.boundaryEditEngine?.readDraft() ?? null;
  }

  onBoundaryDraftChange(cb: (draft: BoundaryDraft) => void): () => void {
    this.boundaryDraftSubscribers.add(cb);

    return () => {
      this.boundaryDraftSubscribers.delete(cb);
    };
  }

  setZoneTimeReference(epochSeconds: number): void {
    this.overlay.setZoneTimeReference(epochSeconds);
  }

  isSegmentEditing(segmentId?: string): boolean {
    if (this.segmentEditEngine === null) {
      return false;
    }

    if (segmentId === undefined) {
      return true;
    }

    return this.segmentEditEngineSegmentId === segmentId;
  }

  isWaypointEditing(waypointId?: string): boolean {
    if (this.waypointEditEngine === null) {
      return false;
    }

    if (waypointId === undefined) {
      return true;
    }

    return this.waypointEditEngineWaypointId === waypointId;
  }

  ensureOverlayInZoomRange(overlay: OverlayZoomRange): void {
    this.overlay.ensureOverlayInZoomRange(overlay);
  }

  applyWaypointDraft(snapshot: WaypointDraftSnapshot): void {
    this.waypointEditEngine?.applyDraft(snapshot);
  }

  clearWaypointDraft(): void {
    this.waypointEditEngine?.clearDraft();
  }

  reseedWaypointEdit(lngLat: [number, number]): void {
    // Move the armed engine's marker to the new coordinate, keeping its current
    // icon + color. The waypoint editing hook holds the seed out of its arming
    // deps (a deps-driven rebuild would churn the engine mid-drag), so a re-begin
    // with a new position never re-arms: this seam re-seeds the position directly.
    // The current draft supplies the icon + color so a position-only re-seed
    // preserves the marker's look. A no-op when no engine is armed or nothing has
    // been placed yet (readDraft is null). applyDraft is a programmatic write, so
    // it does not loop back through onWaypointDraftChange.
    const current = this.waypointEditEngine?.readDraft();
    if (!current) {
      return;
    }

    this.waypointEditEngine?.applyDraft({ ...current, lngLat });
  }

  setWaypointDraftStyle(style: { color: string; icon: string }): void {
    this.waypointEditEngine?.setDraftStyle(style);
  }

  getWaypointDraft(): WaypointDraftSnapshot | null {
    return this.waypointEditEngine?.readDraft() ?? null;
  }

  setSearchHighlight(payload: SearchHighlight | null): void {
    this.searchHighlight.set(payload);
  }

  setPeerDraft(entity: PeerDraftEntity, geometry: Geometry, color: string, label?: string): void {
    this.peerDraft.set(entity, geometry, color, label);
  }

  clearPeerDraft(entity: PeerDraftEntity): void {
    this.peerDraft.clear(entity);
  }

  setProfileMarker(lngLat: [number, number] | null, icon: ProfileMarkerIcon | null = null): void {
    // A disposed client has let go of the map: a marker added now no dispose would take off.
    if (this.events.disposed) {
      return;
    }

    // Null clears the marker (the chart cursor left the profile); a coordinate
    // moves the existing marker in place, or creates it on first hover, so a sweep
    // across the chart never stacks markers.
    if (!lngLat) {
      this.profileMarker?.remove();
      this.profileMarker = null;
      this.profileMarkerIconKey = null;

      return;
    }

    const center = new LngLat(lngLat[0], lngLat[1]);
    const key = profileMarkerIconKey(icon);

    // The same pin moving is the hot path (a chart sweep runs it every frame) so
    // it is a coordinate write and nothing else. A different head means a different
    // surface now owns the marker (the chart handing off to an armed split pick, or
    // back), and the element is rebuilt: MapLibre's Marker takes its element at
    // construction, so there is no way to restyle one in place.
    if (this.profileMarker) {
      if (key === this.profileMarkerIconKey) {
        this.profileMarker.setLngLat(center);

        return;
      }

      this.profileMarker.remove();
      this.profileMarker = null;
    }

    // Built with a bottom anchor, so the pin's tip marks the exact coordinate
    // rather than its center; the icon (when given) paints its glyph in the head.
    const element = buildProfileMarkerElement(icon, this.icons);
    this.profileMarkerIconKey = key;
    this.profileMarker = new Marker({ anchor: "bottom", element })
      .setLngLat(center)
      .addTo(this.map);
  }

  setVideoFocusMarker(lngLat: [number, number] | null): void {
    this.video?.setVideoFocusMarker(lngLat);
  }

  setSegmentDraftStyle(style: { color: string }): void {
    this.segmentEditEngine?.setDraftStyle(style);
  }

  getSegmentDraft(): Position[] | null {
    return this.segmentEditEngine?.readDraft() ?? null;
  }

  applySegmentDraft(vias: Position[]): void {
    this.segmentEditEngine?.applyDraft(vias);
  }

  setSegmentViaPromptPending(pending: boolean): void {
    this.segmentEditEngine?.setViaPromptPending(pending);
  }

  onSegmentDraftChange(cb: (draft: SegmentDraft) => void): () => void {
    // The subscriber registry lives on the client, not the per-edit engine,
    // so the seam survives an engine swap between modes and outlives an
    // individual edit. Whichever engine is active emits into this set
    // through the sink the client passes it. CONTINUOUS: fires per drag
    // frame.
    this.segmentDraftSubscribers.add(cb);

    return () => {
      this.segmentDraftSubscribers.delete(cb);
    };
  }

  onSegmentViaPrompt(cb: (prompt: SegmentViaPromptEvent) => void): () => void {
    // The registry lives on the client for the same reason the draft one does:
    // the seam survives an engine swap between modes and outlives an individual
    // edit, so the editor subscribes once for the whole session. DISCRETE: fires
    // once per gesture that landed on an existing handle.
    this.segmentViaPromptSubscribers.add(cb);

    return () => {
      this.segmentViaPromptSubscribers.delete(cb);
    };
  }

  onWaypointDraftChange(cb: (change: WaypointEngineDraftChange) => void): () => void {
    // Held on the client for the same reason as the segment-draft
    // subscribers; both waypoint engines emit into this set on each
    // interactive click. DISCRETE: fires once per change.
    this.waypointDraftChangeSubscribers.add(cb);

    return () => {
      this.waypointDraftChangeSubscribers.delete(cb);
    };
  }

  onPointPickChange(cb: (change: PointPickChange) => void): () => void {
    // Held on the client for the same reason as the segment-/waypoint-draft
    // subscribers; the active pick engine emits into this set on each armed
    // click. DISCRETE: fires once per click.
    this.pointPickChangeSubscribers.add(cb);

    return () => {
      this.pointPickChangeSubscribers.delete(cb);
    };
  }

  /**
   * endSegmentEdit tears the active edit engine down (removing its overlay
   * layers/sources and detaching its library-internal listeners) and restores
   * the edited segment's tile copy to its normal paint, so the dual render
   * resolves back to a single tile-rendered segment. The base-map-switch block is
   * released after the engine teardown so a terrain switch resumes.
   */
  endSegmentEdit(): void {
    this.teardownSegmentEdit();
    this.applyHeldBaseTerrain();
  }

  /**
   * teardownSegmentEdit is endSegmentEdit without the base-map switch the edit held: the
   * teardown a re-arm on another segment or mode runs before it builds the next engine, where
   * a swap would wipe what that engine is about to draw.
   */
  private teardownSegmentEdit(): void {
    // Dispose the active engine: it removes its rendered layers + sources
    // and detaches its library-internal listeners (TerraDraw: clear → stop;
    // the SDK: destroy). The client undoes its own cross-cutting concerns
    // after: restoring the tile copy paint and unlocking the map.
    this.segmentEditEngine?.dispose();
    this.segmentEditEngine = null;
    this.segmentEditEngineSegmentId = null;
    this.segmentEditEngineMode = null;
    this.segmentEditEngineSeed = null;

    // Re-assert emphasis, exclusions, and edit styling in the same order
    // addTileSources runs them. The in-edit paint expressions on the itinerary
    // line and point layers are filter-folded with the emphasis + exclusion
    // expressions, so a teardown that only clears the edit override leaves the
    // other features painted against the in-edit fold until the next style
    // reload (a pan/zoom). Running all three rebuilds the paint from a clean
    // base so segments and waypoints outside the edit reappear immediately on
    // cancel or commit. reapplyItineraryPaint runs emphasis then exclusions;
    // setEditedSegment(null) clears the edit id and lays the styling on last.
    this.overlay.reapplyItineraryPaint();
    this.overlay.setEditedSegment(null);

    // Tear down the live direction indicator and the live restricted stretches. The edited
    // segment's tile copy of both was restored to its emphasis paint by reapplyItineraryPaint
    // above, so the route's direction and its restrictions hand back to the tiles.
    this.clearSegmentEditArrows();
    this.clearSegmentEditRoadAccess();

    // Release the base-map-switch block the segment edit held, even on a defensive
    // call when no engine was active, so an end always leaves the terrain lock down.
    this.lock.release("segment");
  }

  setTileLayerVisibility(layerId: string, visible: boolean): void {
    this.overlay.setTileLayerVisibility(layerId, visible);
  }

  addTileSources(sources: TileSchema.TileSource[]): void {
    this.overlay.addTileSources(sources);
  }

  setCategoryOverlay(overlay: Overlay | null): void {
    this.overlay.setCategoryOverlay(overlay);
  }

  addEnrichmentOverlay(overlay: Overlay): void {
    this.overlay.addEnrichmentOverlay(overlay);
  }

  removeEnrichmentOverlay(slug: string): void {
    this.overlay.removeEnrichmentOverlay(slug);
  }

  removeTileSources(ids: string[]): void {
    this.overlay.removeTileSources(ids);
  }

  refreshItineraryTiles(bustToken?: string): void {
    this.overlay.refreshItineraryTiles(bustToken);
  }

  /**
   * refreshItineraryTilesWhenSettled busts the itinerary tile cache (the same
   * setTiles eviction refreshItineraryTiles drives) but only once the map has
   * SETTLED, never on the still-rendering frame an edit teardown leaves behind.
   * The edit-teardown paths reapply paint / dispose layers synchronously, so a
   * bust fired in the same tick lands while the map is mid-render, and
   * MapLibre's setTiles does not refetch the current-zoom tile until the view is
   * idle (the same constraint the zone teardown sidesteps by busting after
   * endZoneEdit). Deferring to a settled frame lets the freshly-persisted segment
   * or moved waypoint paint in place without a pan/zoom, and clears the stale
   * tile copy that otherwise lingers at the old position.
   *
   * The bust is guaranteed to run EXACTLY ONCE and can never hang: when the
   * teardown enqueued a render, MapLibre fires `idle` once it paints (the zone-
   * proven moment); when the map is already idle, `idle` never re-fires, so a
   * double requestAnimationFrame lands the settle signal on the next frame as a
   * fallback. Whichever settle signal fires first wins (the `scheduled` guard
   * absorbs the other) so the bust always lands and never double-busts.
   *
   * Whichever path wins does NOT bust synchronously: it schedules the actual
   * setTiles eviction on one further requestAnimationFrame. The idle callback runs
   * inside MapLibre's own idle dispatch (the segment teardown's synchronous
   * reapplyItineraryPaint + setEditedSegment(null) enqueue that render), and a bust
   * fired there evicts the tiles but does not refetch the current-zoom tile until
   * the next viewport change (the "zoom in/out to reappear" symptom). Deferring the
   * bust one frame past the settle signal lands setTiles on a fresh frame (the same
   * frame the double-rAF fallback already busts on) so the freshly-persisted segment
   * refetches and repaints in place with no pan/zoom.
   *
   * Nothing it schedules outlives the client. The idle listener is held by the event
   * manager and detaches itself on the first settle signal, and every frame is tracked
   * so {@link dispose} cancels the ones still pending: a bust landing after dispose
   * would re-point the tiles of a map the client has let go of.
   */
  refreshItineraryTilesWhenSettled(bustToken?: string): void {
    let scheduled = false;
    let detachIdle = (): void => {};
    // Every frame this refresh asks for goes through here, so a dispose finds it.
    const onFrame = (callback: () => void): void => {
      const handle = requestAnimationFrame(() => {
        this.settleFrames.delete(handle);
        callback();
      });
      this.settleFrames.add(handle);
    };
    // The settle signal (idle OR the double-rAF fallback) only SCHEDULES the bust;
    // it never runs it in the same tick. Guarding on schedule (not on run) means the
    // idle and fallback paths never both queue a bust (the first to fire wins and the
    // other is absorbed) so the bust runs exactly once on a fresh frame.
    const scheduleBust = (): void => {
      if (scheduled) {
        return;
      }

      scheduled = true;
      detachIdle();
      onFrame(() => this.overlay.refreshItineraryTiles(bustToken));
    };

    // `idle` fires after the teardown's enqueued render paints, the moment the zone
    // teardown relies on for a reliable setTiles refetch. Deferring one rAF past it
    // moves the bust off MapLibre's idle dispatch so setTiles lands on a fresh frame.
    // Held through the event engine rather than a raw one-shot, which MapLibre keeps
    // until it fires and nothing would take off at dispose.
    detachIdle = this.events.on("idle", scheduleBust);
    // When no render is pending, `idle` never re-fires; a double rAF still lands the
    // settle signal on the next frame. The `scheduled` guard absorbs whichever path
    // the first did not win, so the bust runs exactly once and never hangs.
    onFrame(() => onFrame(scheduleBust));
  }

  refreshZoneTiles(): void {
    this.overlay.refreshZoneTiles();
  }

  applyCamera(view: CameraPose): void {
    // Build the camera options from only the channels the view names, so an omitted
    // center/zoom/bearing/pitch is left untouched (passing undefined to easeTo/jumpTo
    // would still drive that channel to undefined on some SDK paths; building the
    // object keeps the call to exactly what changed).
    const options: {
      bearing?: number | undefined;
      center?: [number, number] | undefined;
      pitch?: number | undefined;
      zoom?: number | undefined;
    } = {};
    if (view.center !== undefined) {
      options.center = view.center;
    }

    if (view.zoom !== undefined) {
      options.zoom = view.zoom;
    }

    if (view.bearing !== undefined) {
      options.bearing = view.bearing;
    }

    if (view.pitch !== undefined) {
      options.pitch = view.pitch;
    }

    // Nothing to apply: avoid a no-op move (which would still fire move events) when
    // the view set no channel.
    if (Object.keys(options).length === 0) {
      return;
    }

    // A captured center is the full anchor the publisher framed, so JUMP to the whole
    // view at once: no fit-then-pan two-step, no easing toward a center the visitor
    // never picked. Without a center the view is an angle/zoom overlay on the current
    // center, so EASE it (a short animation matching fitBounds') so the adopt reads as
    // a deliberate framing rather than a jump-cut.
    if (options.center !== undefined) {
      this.map.jumpTo(options);

      return;
    }

    this.map.easeTo(options);
  }

  fitBounds(
    bounds: BoundingBox,
    padding?: FitBoundsPadding,
    maxZoom?: number,
    animate?: boolean,
  ): void {
    // Forward the optional padding + zoom ceiling to MapLibre's own fit-bounds
    // options (padding is a number for all sides, or a per-edge object; maxZoom caps
    // how far a short route may zoom in). Build the options object with only the keys
    // that are defined, and omit it entirely when nothing is asked for so the
    // renderer's default framing is unchanged.
    const options: {
      animate?: boolean | undefined;
      maxZoom?: number | undefined;
      padding?: FitBoundsPadding | undefined;
    } = {};
    if (padding !== undefined) {
      options.padding = padding;
    }

    if (maxZoom !== undefined) {
      options.maxZoom = maxZoom;
    }

    // Pin animate only when the caller explicitly wants the instant jump (the embed's
    // cold-load framing under its cover): animate:false makes MapLibre apply the camera
    // with no pan, so the first painted frame is already the route. An undefined/true
    // animate leaves the renderer's animated ease untouched, so every existing caller
    // (the in-app open-itinerary fit, the search seam) is unaffected.
    if (animate === false) {
      options.animate = false;
    }

    this.map.fitBounds(bounds, Object.keys(options).length > 0 ? options : undefined);
  }

  cameraForBounds(
    bounds: BoundingBox,
    padding?: FitBoundsPadding,
    maxZoom?: number,
  ): MapViewport | null {
    // Mirror fitBounds' option assembly so the resolved camera matches the framing a
    // fitBounds with the same padding + ceiling would land on: the embed reads the
    // resulting zoom to relax its pan-floor without moving the map. Omit the options
    // object entirely when neither is asked for, exactly as fitBounds does.
    const options: { maxZoom?: number | undefined; padding?: FitBoundsPadding | undefined } = {};
    if (padding !== undefined) {
      options.padding = padding;
    }

    if (maxZoom !== undefined) {
      options.maxZoom = maxZoom;
    }

    const camera = this.map.cameraForBounds(
      bounds,
      Object.keys(options).length > 0 ? options : undefined,
    );
    // The renderer resolves no camera for a degenerate or off-projection box, and even a
    // resolved result types center/zoom as optional; treat any missing channel as "no
    // camera" so the caller falls back to its unrelaxed default rather than a bogus zoom.
    if (!camera || camera.center === undefined || camera.zoom === undefined) {
      return null;
    }

    // Normalize the renderer's LngLatLike center to a plain [lng, lat] pair so no SDK
    // type leaks through the client surface.
    const center = LngLat.convert(camera.center);

    return { center: [center.lng, center.lat], zoom: camera.zoom };
  }

  hadInitialViewHash(): boolean {
    return this.initialViewHash;
  }

  async prewarmTerrain(bounds: BoundingBox): Promise<void> {
    // Pad the route bounds generously: the camera eye and its sightline samples
    // sit well outside the route (a wide/back drone eye can be one to a few km
    // out), so a fit to the bare route would leave those samples on unloaded
    // tiles. Pad by the bbox span on each side (with a small degree floor for a
    // short or single-point-ish route) so the framed extent comfortably covers the
    // eye + sightline.
    //
    // The box is read in canonical form, so one drawn from its east corner is ordered and one
    // across the antimeridian is measured across the line. The padded box is put back into
    // that form: its latitudes are held inside the ones the renderer frames, which throws for
    // one past a pole, and a box padded to a turn or more is the whole world.
    const [west, south, east, north] = normalizeBoundingBox(bounds);
    const padLng = Math.max(east - west, TERRAIN_PREWARM_MIN_PAD_DEG);
    const padLat = Math.max(north - south, TERRAIN_PREWARM_MIN_PAD_DEG);
    const padded = normalizeBoundingBox([
      west - padLng,
      south - padLat,
      east + padLng,
      north + padLat,
    ]);
    // A box with an edge at no finite coordinate frames nothing. The stated box is the one
    // read: an edge at an infinity pads to a finite box, the whole world or one held at the
    // latitude limit. The warm is best-effort, so it goes on to the wait and resolves, where
    // the renderer would throw for the box.
    if (bounds.every((edge) => Number.isFinite(edge))) {
      this.map.fitBounds(padded);
    }

    // Await the render so the DEM tiles for the route and surroundings are loaded
    // and painted before the clearance pass samples them. Best-effort: waitForRender
    // resolves once the view settles even when no DEM is configured, so a terrain-
    // less map resolves immediately and the sampler simply returns null.
    await this.waitForRender();
  }

  async warmPoses(poses: readonly RecordingCamera[], signal?: AbortSignal): Promise<void> {
    return warmPosesThrough(this.map, this.events, poses, signal);
  }

  sampleTerrainElevation(lngLat: [number, number]): number | null {
    return queryTerrainElevation(this.map, lngLat);
  }

  getViewport(): MapViewport {
    const center = this.map.getCenter();

    return { center: [center.lng, center.lat], zoom: this.map.getZoom() };
  }

  getBearing(): number {
    return this.map.getBearing();
  }

  getCameraPose(): RecordingCamera {
    const center = this.map.getCenter();

    return {
      bearing: this.map.getBearing(),
      center: [center.lng, center.lat],
      pitch: this.map.getPitch(),
      zoom: this.map.getZoom(),
    };
  }

  async previewPoses(
    poses: RecordingCamera[],
    options: {
      focusGlyphUrl?: string | undefined;
      markers?: [number, number][] | undefined;
      onProgress?: ((progress: VideoProgress) => void) | undefined;
      planDurationMs?: number | undefined;
      signal: AbortSignal;
    },
  ): Promise<void> {
    // No recorder wired: the map does not fly, and the call resolves, since a host that
    // wants a preview flight is the one that supplies the seam.
    if (!this.video) {
      return;
    }

    // The seam's promise is handed back as it is. A throw inside a frame rejects it once the
    // camera is restored, and a flight engine reads its failure off that rejection, so a
    // catch here would make a preview that failed read as one that finished.
    return this.video.previewPoses(poses, options);
  }

  async recordPoses(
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
       * pitch included, so no warm pass runs.
       *
       * @default false
       */
      warmed?: boolean | undefined;
      watermark?: boolean | undefined;
    },
  ): Promise<VideoRecordingResult> {
    // No recorder wired: the run could not start, which nobody cancelled. The result keeps
    // the cancel's shape, so a caller that branches on `blob` needs no other branch, and
    // states the reason. recordPoses never rejects, and that holds here too.
    if (!this.video) {
      return {
        blob: null,
        cancelled: true,
        extension: containerExtension(output.format),
        reason: "unavailable",
      };
    }

    return this.video.recordPoses(poses, output, options);
  }

  zoomIn(): void {
    this.map.zoomIn();
  }

  zoomOut(): void {
    this.map.zoomOut();
  }

  resetNorth(): void {
    // resetNorthPitch resets both bearing and pitch to 0 (true north, top-down);
    // resetNorth alone would leave a tilted pitch in place.
    this.map.resetNorthPitch();
  }

  async tryGeolocate(): Promise<GeolocateResult> {
    // Geolocation is best-effort and arrives through the map's own seam: a denied permission, an
    // unavailable sensor and a missing API are three answers a surface reports differently, and
    // none of them throws. Where the fix comes FROM is the seam's business (the browser by
    // default, a native shell when a consumer wired one) so what is left here is the only part
    // that belongs to an editor: framing the camera on it.
    const fix = await this.mountayaMap.geolocation.locate();
    if (!fix.ok) {
      return { ok: false, reason: fix.reason };
    }

    // A fix that lands after the client let go of the map frames nothing: a disposed client
    // moves no camera.
    if (this.events.disposed) {
      return { ok: false, reason: "unavailable" };
    }

    // Frame the accuracy circle so the camera both pans AND zooms to a level that matches the
    // fix precision (a coarse fix zooms out, a precise one in), capping the zoom so a pinpoint
    // fix does not slam to the maximum. The bounds are built from the centre plus the accuracy
    // radius in meters: a plain flyTo({ center }) would pan without ever changing the zoom.
    const center = new LngLat(fix.position[0], fix.position[1]);
    this.map.fitBounds(LngLatBounds.fromLngLat(center, fix.accuracyMeters), { maxZoom: 16 });

    return { ok: true };
  }
  setMiniBearingMarker(position: [number, number], headingDeg: number): void {
    // A disposed client has let go of the map: a marker added now no dispose would take off.
    if (this.events.disposed) {
      return;
    }

    const center = new LngLat(position[0], position[1]);
    // Every call is the latest word on where the marker is, whichever path lands it.
    this.miniBearingPlacement += 1;
    const placement = this.miniBearingPlacement;

    // Fast path: the marker already exists, so heading + position updates write
    // straight through without any readiness deferral: a panorama heading sweep
    // is high-frequency and must not park itself behind an idle that already
    // fired.
    if (this.miniBearingMarker) {
      this.miniBearingMarker.setLngLat(center);
      this.rotateMiniBearingMarker(this.miniBearingMarker.getElement(), headingDeg);

      return;
    }

    const place = () => {
      // Re-check the marker field: a heading update that won the readiness race
      // already built it, and a second placement would stack a duplicate.
      if (this.miniBearingMarker) {
        this.miniBearingMarker.setLngLat(center);
        this.rotateMiniBearingMarker(this.miniBearingMarker.getElement(), headingDeg);

        return;
      }

      const element = buildMiniBearingMarkerElement();
      this.miniBearingMarker = new Marker({ anchor: "center", element })
        .setLngLat(center)
        .addTo(this.map);
      this.rotateMiniBearingMarker(element, headingDeg);
    };

    // First placement may land before the initial style load resolves: a Marker
    // attached to a half-loaded map is dropped silently when the renderer
    // completes its first paint. Gate on waitForRender rather than style.load:
    // the mini-map opens with the same terrain url the main map cached, so no
    // setStyle reload fires after onClientReady: a style.load gate would park
    // forever in that case (the event the wait listens for never re-fires). The
    // render gate handles both states the readiness check can land in: when the
    // map already reports both loaded() and isStyleLoaded(), place runs
    // synchronously; otherwise it resolves on the next idle, which fires when a
    // pending source/tile load settles (no style.load required) and also when a
    // real reload completes (waitForRender defers to style.load internally for
    // that case via isStyleReloading()).
    if (this.map.loaded() && this.map.isStyleLoaded()) {
      place();

      return;
    }

    // The render gate also resolves on dispose, so that a wait held behind a style swap
    // cannot strand its caller. A continuation that WRITES has to re-check: a marker
    // attached to a torn-down client is one nothing will ever remove. It checks that it is
    // still the placement asked for last, too: a clear, or a later placement, that arrived
    // while this one waited withdraws it.
    void this.waitForRender().then(() => {
      if (!this.events.disposed && placement === this.miniBearingPlacement) {
        place();
      }
    });
  }

  clearMiniBearingMarker(): void {
    // A placement still waiting for the render is withdrawn with the marker.
    this.miniBearingPlacement += 1;
    this.miniBearingMarker?.remove();
    this.miniBearingMarker = null;
  }

  setMiniCenter(position: [number, number]): void {
    // jumpTo with only `center` recenters at the current zoom, pitch, and
    // bearing, exactly the contract the mini-map needs (it stays at its
    // initial zoom, top-down, north-up framing for the life of the panorama).
    // No animation: a panorama walk step is small and continuous, so an eased
    // move would lag the marker's instantaneous setLngLat behind the camera.
    this.map.jumpTo({ center: position });
  }

  /**
   * rotateMiniBearingMarker writes the heading rotation onto the dedicated child
   * rotator element so MapLibre's marker translate (written on the root each
   * frame) is never overwritten: the two transforms ride independent elements
   * and so cannot collide.
   */
  private rotateMiniBearingMarker(root: HTMLElement, headingDeg: number): void {
    const rotator = root.querySelector<HTMLElement>(`[${MINI_BEARING_ROTATOR_DATA}]`);
    if (rotator) {
      rotator.style.transform = `rotate(${headingDeg}deg)`;
    }
  }

  applyCursor(cursor: string): void {
    // Funnel through the cursor engine so a held lock wins: the feature-hover seam
    // calls this, and a leave clearing the cursor mid-edit is a no-op while an
    // edit cursor is pinned.
    this.cursor.apply(cursor);
  }

  lockCursor(cursor: string): void {
    this.cursor.lock(cursor);
  }

  unlockCursor(): void {
    this.cursor.unlock();
  }

  waitForRender(): Promise<void> {
    // Resolves once the map has finished drawing what it was asked to draw (style
    // loaded, every requested tile painted, no transition in flight, and no resize of
    // the canvas on its way as the next frame reads it) or when the client is disposed,
    // because a map that no longer exists is not going to draw anything else. Never
    // rejects: most callers write `void waitForRender().then(…)`, and a rejection at
    // teardown would surface as an unhandled rejection rather than as anything anyone
    // could act on.
    //
    // The wait itself belongs to the event engine. Readiness across a style swap is
    // answerable only from the reload state IT holds, and the two ways a hand-rolled
    // version parks forever (reading `loaded()` inside the style.load drain, where it
    // is still false, and a dispose that drops the deferred queue un-invoked) are both
    // closed there rather than worked around here.
    //
    // A slot write still queued comes first. An overlay is drawn when its turn on the
    // renderer's tail comes, so until then the map is idle and holds none of it, and a wait
    // that read the map now would resolve before the overlay's sources exist. A write that
    // cannot land is not waited for past dispose, for the reason above.
    const writes = this.overlay.whenSlotWritesLand();
    if (writes === null || this.events.disposed) {
      return this.events.whenSettled();
    }

    // The wait ends on the write or on dispose, whichever comes first. It is held as one
    // function in a set the client empties as waits end, not as a reaction on a promise the
    // client keeps for its lifetime, which would hold every wait ever made until dispose.
    return new Promise<void>((resolve) => {
      const end = (): void => {
        this.slotWriteWaits.delete(end);
        resolve();
      };
      this.slotWriteWaits.add(end);
      void writes.then(end);
    }).then(() => this.events.whenSettled());
  }

  /**
   * waitForCategoryOverlay answers once the category overlay of the given slug is on the map:
   * `true` when it is drawn, at once when it already is, and `false` when the signal aborts or
   * the client is disposed first.
   *
   * It is the wait of a caller that selected an overlay and did not mount it. A studio tool
   * writes the selection to a store and a binding calls `setCategoryOverlay` in reaction, a
   * turn or more after the tool's own. Until then nothing is queued and nothing is in flight,
   * so `waitForRender` resolves within a frame over a map that holds none of the overlay. Wait
   * for the overlay first, then for the render of its tiles.
   *
   * The wait ends on the mount of that overlay and on no other: another overlay drawn in the
   * slot meanwhile, a clear, and an enrichment of the same slug leave it waiting. It never
   * rejects, and it runs no timer of its own: pass a signal to bound it.
   *
   * The answer is read once every overlay write asked for so far has run. A wait asked while a
   * clear or another overlay is queued over the one drawn is answered by what the map holds
   * after them, and a mount with a clear queued behind it answers nobody. A disposed client
   * answers `false`, whatever it had drawn.
   *
   * The answer is read off the category slot and never off the style. A base-map switch in
   * flight keeps the slot and draws the overlay again on the style it brings, so a wait asked
   * meanwhile answers `true` while the map holds none of the overlay's sources yet. The
   * `waitForRender` made next waits for the switch and for what it draws again.
   *
   * @param slug The slug of the overlay awaited, as its manifest entry states it.
   * @param options.signal Ends the wait when it aborts, with `false`.
   * @returns `true` once the category slot holds the overlay, `false` when the wait ended first.
   * @example
   * ```ts
   * import type { MapLibreClient } from "@mountaya/elements/editor";
   *
   * declare const client: MapLibreClient;
   *
   * if (await client.waitForCategoryOverlay("aspectslope", { signal: AbortSignal.timeout(5_000) })) {
   *   await client.waitForRender();
   *   client.queryOverlayFeaturesAt([6.86, 45.83]);
   * }
   * ```
   */
  waitForCategoryOverlay(
    slug: string,
    options: { signal?: AbortSignal | undefined } = {},
  ): Promise<boolean> {
    return this.overlay.whenCategoryOverlayMounted(slug, options.signal);
  }

  unproject(point: [number, number]): [number, number] {
    return this.map.unproject(point).toArray();
  }

  project(lngLat: [number, number]): [number, number] {
    const projected = this.map.project(lngLat);

    return [projected.x, projected.y];
  }

  /**
   * onShownCopy writes a place on the copy of the world the camera shows. A map panned across
   * the antimeridian shows a copy where the meridian at -170 reads 190, and the renderer holds
   * the pixels and the terrain of that copy alone, so a place handed back inside [-180, 180] is
   * moved whole turns to it, and by none on a map that shows the world it is written in.
   */
  private onShownCopy([lng, lat]: [number, number]): [number, number] {
    const turns = Math.round((this.map.getCenter().lng - lng) / DEGREES_PER_TURN);

    return [lng + DEGREES_PER_TURN * turns, lat];
  }

  /** projectOnShownCopy reads the pixel a place is drawn at on the copy the camera shows. */
  private projectOnShownCopy(lngLat: [number, number]): ReturnType<MapLibreMap["project"]> {
    return this.map.project(this.onShownCopy(lngLat));
  }

  queryOverlayFeaturesAt(lngLat: [number, number]): OverlayFeature[] {
    // The overlay owns the query scope (the active overlay's vector layers); the
    // picking lives here because it composes with the POI/terrain readouts.
    const overlayQueryLayerIds = this.overlay.getOverlayQueryLayerIds();
    // No overlay query layers set (a raster overlay or no overlay) makes this a
    // clean no-op: an unscoped queryRenderedFeatures would return every rendered
    // feature, so guard before querying rather than filter a broad result.
    if (overlayQueryLayerIds.length === 0) {
      return [];
    }

    // Project the coordinate to a pixel so a coordinate-driven query (an
    // agent-issued open carries no pixel) hits the same renderer path a
    // right-click there would, scoped to the active overlay's layers.
    const point = this.projectOnShownCopy(lngLat);
    const features = this.map.queryRenderedFeatures(point, { layers: overlayQueryLayerIds });

    const overlayFeatures: OverlayFeature[] = [];
    // De-dupe identical property sets: an overlay can stack a fill and a symbol
    // for the same cell, so the raw query can return the same properties twice.
    const seen = new Set<string>();
    for (const feature of features) {
      const overlayFeature = featureToOverlayFeature(feature);
      if (!overlayFeature) {
        continue;
      }

      const key = JSON.stringify(overlayFeature);
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      overlayFeatures.push(overlayFeature);
    }

    return overlayFeatures;
  }

  sampleOverlayAt(lngLat: [number, number]): OverlayFeature | null {
    // The studio bakes 3D terrain into every session, so MapLibre's
    // queryTerrainElevation pipeline answers every right-click: the readout
    // is unconditional on which overlay (if any) is active. Elevation, slope,
    // and aspect always show; the contextmenu tool layers any overlay-specific
    // classification (steepness) on top after consulting the active
    // overlay slug. The terrain is read on the copy of the world the camera shows, the one
    // whose tiles the renderer holds.
    const sample = sampleTerrainAt(this.map, this.onShownCopy(lngLat));
    if (!sample) {
      return null;
    }

    const readout: OverlayFeature = {
      elevation: Math.round(sample.elevation),
      slope: Math.round(sample.slope),
    };
    // Flat ground falls in no direction, and the sample says so with a null. The member is
    // left out, since a rounded null is 0 and an aspect of 0 is a north-facing slope.
    if (sample.aspect !== null) {
      // A bearing within half a degree of a whole turn rounds to the turn, which is north: it
      // is written 0, so the whole number stays inside the range the sample states.
      readout.aspect = Math.round(sample.aspect) % DEGREES_PER_TURN;
    }

    return readout;
  }

  queryPoisAt(lngLat: [number, number]): PoiInfo[] {
    // Only the shared POI source-layers carry place names, so the hit-test names the layers
    // that draw one and no other: water, landuse and the route lines are never walked. A POI
    // pick asks once a frame while the pointer moves, and an unscoped query walks every layer
    // the style renders at the pixel. The published set names the OpenMapTiles layers the
    // vector base styles carry as well as the `pois` overlay, so the query resolves names on
    // topo, winter and hybrid and not only where the overlay is active. The layers are read
    // off the style as it stands, so a base-map switch or an overlay toggled since the last
    // query is already counted. A style that draws none yields no POIs, the coordinate-only
    // floor, and is not queried.
    const layers = this.map
      .getLayersOrder()
      .filter((layerId) => poiSourceLayers.has(this.map.getLayer(layerId)?.sourceLayer ?? ""));
    if (layers.length === 0) {
      return [];
    }

    // Project the coordinate to a pixel so a coordinate-driven query (an
    // agent-issued open carries no pixel) hits the same renderer path a
    // right-click there would.
    const point = this.projectOnShownCopy(lngLat);
    const features = this.map.queryRenderedFeatures(point, { layers });

    const pois: PoiInfo[] = [];
    // De-dupe by name+category: the POI layers stack a fill and a symbol for the
    // same place (e.g. a parking polygon and its icon), so the raw query can
    // return the feature twice.
    const seen = new Set<string>();
    for (const feature of features) {
      const poi = featureToPoi(feature);
      if (!poi) {
        continue;
      }

      const key = `${poi.name ?? ""}${poi.category}`;
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      pois.push(poi);
    }

    return pois;
  }

  zoneAtPoint(lngLat: [number, number]): ContextMenuZone | null {
    // The overlay owns the zone layer scope, derived fresh from the live manifest
    // (the zone geometry layers' unstable ids resolved by their stable
    // source-layer). The picking lives here because it composes with the POI /
    // overlay / terrain readouts the context menu also resolves.
    const zoneLayerIds = this.overlay.getZoneQueryLayerIds();
    // No zone tile source mounted (or none at this zoom) makes this a clean no-op:
    // an unscoped queryRenderedFeatures would return every rendered feature, so
    // guard before querying rather than filter a broad result.
    if (zoneLayerIds.length === 0) {
      return null;
    }

    // Project the coordinate to a pixel so a coordinate-driven query (an
    // agent-issued open carries no pixel) hits the same renderer path a right-click
    // there would, scoped to the zone geometry layers.
    const point = this.projectOnShownCopy(lngLat);
    const features = this.map.queryRenderedFeatures(point, { layers: zoneLayerIds });

    // The renderer lists features topmost-first; return the first that resolves to
    // a zone so an overlapping stack shows the one on top, matching the single-zone
    // readout the popup renders (and the single-place POI readout).
    for (const feature of features) {
      const zone = featureToContextMenuZone(feature);
      if (zone) {
        return zone;
      }
    }

    return null;
  }

  onFeatureClick(
    layerIds: string[],
    cb: (hit: FeatureHit) => void,
    options?: FeatureSubscriptionOptions,
  ): () => void {
    // An empty list is a subscription that does nothing, and registers nothing.
    if (layerIds.length === 0) {
      return () => {};
    }

    let subscribed = true;
    const handler = (event: MapMouseEvent) => {
      // One hit-test across every layer of the subscription, where a listener scoped to each
      // layer would be answered once per layer with a feature under the click: a waypoint on
      // its route would report the point, the line and the line's casing. A layer the style
      // does not hold is left out, since the renderer refuses a query that names one and a
      // base-map switch wipes every layer for a beat.
      const layers = layerIds.filter((layerId) => this.map.getLayer(layerId) !== undefined);
      if (layers.length === 0) {
        return;
      }

      // The renderer lists the features under the click topmost-first, so the first the
      // subscription answers is the one the user meant: a feature it refuses, drawn over one it
      // answers, never hides it. A click that found none it answers is dropped.
      const accepts = options?.accepts;
      const hit = this.map
        .queryRenderedFeatures(event.point, { layers })
        .map(featureToHit)
        .find((candidate) => accepts === undefined || accepts(candidate));
      if (hit === undefined) {
        return;
      }

      // Reported once the click has been dispatched to every listener, for the reason
      // onContextMenu gives: an edit that turns the click into a vertex of its line marks it
      // from a listener attached after this one, and a click it took selects nothing.
      queueMicrotask(() => {
        if (subscribed && !this.events.disposed && !event.defaultPrevented) {
          cb(hit);
        }
      });
    };

    // One map-level listener, tracked by the event engine so the returned unsubscribe
    // detaches it and dispose() sweeps one a caller forgot. The engine re-attaches nothing
    // on a restyle, so a base-map switch leaves it firing.
    const detach = this.events.on("click", handler);

    return () => {
      subscribed = false;
      detach();
    };
  }

  onFeatureHover(
    layerIds: string[],
    handlers: FeatureHoverHandlers,
    options?: FeatureSubscriptionOptions,
  ): () => void {
    // An empty list is a subscription that does nothing. So is one made on a disposed client:
    // the event engine sweeps its listeners once, at dispose, and one attached afterwards
    // would sit on the map with nothing left to take it off.
    if (layerIds.length === 0 || this.events.disposed) {
      return () => {};
    }

    const subscription: HoverSubscription = {
      accepts: options?.accepts,
      handlers,
      inside: false,
      layerIds: new Set(layerIds),
    };
    this.hoverSubscriptions.add(subscription);
    this.refreshHoverLayerIds();
    // The seam has a subscriber again, so a teardown still waiting on its frame is withdrawn
    // and the listeners it would have taken stay.
    this.cancelHoverTeardown();
    this.attachHoverListeners();
    // A pointer at rest sends no move, so the subscription is told what is under it from the
    // position the seam still holds. A hook that remakes its subscription under a resting
    // pointer hears its enter this way, and the pointer cursor is never dropped in between.
    if (this.hoverRestingPoint !== null) {
      this.hoverPoint = this.hoverRestingPoint;
      this.requestHoverFrame();
    }

    return () => {
      if (!this.hoverSubscriptions.delete(subscription)) {
        return;
      }

      this.refreshHoverLayerIds();
      // The last subscription takes any waiting hit-test with it, and no leave is reported:
      // the caller clears what it had lit. The listeners and the cursor wait one frame.
      if (this.hoverSubscriptions.size === 0) {
        this.cancelHoverFrame();
        this.scheduleHoverTeardown();
      }
    };
  }

  /**
   * scheduleHoverTeardown ends the hover seam one animation frame after its last subscription
   * did: it puts the base cursor back when the seam had asked for the pointer, detaches the
   * two listeners and forgets where the pointer was.
   *
   * The frame is what tells a seam nobody reads any more from a subscription being remade. A
   * hook that ends its subscription and makes the next one in the same task finds the
   * teardown withdrawn, so the pointer cursor never flickers through the base one. With no
   * subscription made again, nothing would hit-test the pointer and clear the cursor, so the
   * teardown does. The write goes through the cursor seam, so under an edit's lock it sets
   * the base the lock releases to and leaves the pinned cursor.
   */
  private scheduleHoverTeardown(): void {
    if (this.hoverTeardownFrame !== null) {
      return;
    }

    this.hoverTeardownFrame = requestAnimationFrame(() => {
      this.hoverTeardownFrame = null;
      if (this.hoverPointer) {
        this.applyCursor("");
        this.hoverPointer = false;
      }

      this.cancelHoverFrame();
      this.detachHoverListeners?.();
      this.detachHoverListeners = null;
      this.hoverRestingPoint = null;
    });
  }

  /** cancelHoverTeardown withdraws the teardown waiting on its frame, when one is. */
  private cancelHoverTeardown(): void {
    if (this.hoverTeardownFrame !== null) {
      cancelAnimationFrame(this.hoverTeardownFrame);
      this.hoverTeardownFrame = null;
    }
  }

  /** requestHoverFrame asks for the frame that hit-tests the waiting position, once. */
  private requestHoverFrame(): void {
    if (this.hoverFrame === null) {
      this.hoverFrame = requestAnimationFrame(() => {
        this.hoverFrame = null;
        this.hitTestHover();
      });
    }
  }

  /**
   * attachHoverListeners registers the hover seam's two map-level listeners, once, however
   * many subscriptions share them.
   *
   * The mousemove only records where the pointer is and asks for a frame, so a burst of moves
   * inside one frame costs one hit-test, taken at the position the pointer ended on. The
   * mouseout is the leave a layer-scoped listener reports when the pointer exits the canvas
   * over a feature, which no mousemove follows.
   */
  private attachHoverListeners(): void {
    if (this.detachHoverListeners !== null) {
      return;
    }

    const detachMove = this.events.on("mousemove", (event: MapMouseEvent) => {
      this.hoverPoint = event.point;
      this.hoverRestingPoint = event.point;
      this.requestHoverFrame();
    });
    const detachOut = this.events.on("mouseout", () => {
      // Nothing is under a pointer that left, and a hit-test still waiting on its frame would
      // answer for a position the pointer no longer holds.
      this.cancelHoverFrame();
      this.hoverRestingPoint = null;
      this.reportHover([]);
    });

    this.detachHoverListeners = () => {
      detachMove();
      detachOut();
    };
  }

  /** refreshHoverLayerIds rebuilds the union of the layers the hover subscriptions read. */
  private refreshHoverLayerIds(): void {
    const union = new Set<string>();
    for (const subscription of this.hoverSubscriptions) {
      for (const layerId of subscription.layerIds) {
        union.add(layerId);
      }
    }

    this.hoverLayerIds = [...union];
  }

  /** cancelHoverFrame drops the waiting hover hit-test and the position it would have read. */
  private cancelHoverFrame(): void {
    if (this.hoverFrame !== null) {
      cancelAnimationFrame(this.hoverFrame);
      this.hoverFrame = null;
    }

    this.hoverPoint = null;
  }

  /**
   * hitTestHover asks the renderer once what is under the pointer, across every layer a hover
   * subscription reads, and reports the answer to each of them.
   */
  private hitTestHover(): void {
    const point = this.hoverPoint;
    this.hoverPoint = null;
    if (point === null || this.hoverSubscriptions.size === 0) {
      return;
    }

    // A layer the style does not hold is left out: the renderer refuses a query that names
    // one, and a base-map switch wipes every layer for a beat. With none live there is
    // nothing to ask, and every subscription reads as left.
    const layers = this.hoverLayerIds.filter((layerId) => this.map.getLayer(layerId) !== undefined);

    this.reportHover(layers.length === 0 ? [] : this.map.queryRenderedFeatures(point, { layers }));
  }

  /**
   * reportHover tells each hover subscription what one hit-test found: the topmost feature on
   * its own layers as an enter, or a leave when it had one and has none now.
   *
   * An enter is told again on every hit-test that still finds a feature, which is what makes
   * the seam report a feature and not a layer: sliding along a continuous route from one
   * segment onto the next never leaves the layer, and the consumer still has to hear the
   * second segment. So a consumer that acts on an enter must be idempotent.
   */
  private reportHover(features: MapGeoJSONFeature[]): void {
    // Read before anything is told, so a handler that ends a subscription or writes the
    // cursor cannot change what the others hear about this hit-test.
    const hits = [...this.hoverSubscriptions].map((subscription) => {
      // The renderer lists the features topmost-first, so the first on a subscription's
      // layers that it answers is the one the pointer is on for it. Each feature is read as a
      // hit once, whether the subscription filters or not, and that one hit is what it hears.
      const { accepts } = subscription;
      for (const candidate of features) {
        if (!subscription.layerIds.has(candidate.layer.id)) {
          continue;
        }

        const hit = featureToHit(candidate);
        if (accepts === undefined || accepts(hit)) {
          return { hit, subscription };
        }
      }

      return { hit: undefined, subscription };
    });

    // The cursor goes through applyCursor, not the canvas directly, so an active edit's
    // pinned cursor lock is honored. It is the pointer while any subscription has a feature
    // and the base cursor once none has, so one subscription leaving while another still has
    // a feature never drops it.
    if (hits.some(({ hit }) => hit !== undefined)) {
      this.applyCursor("pointer");
      this.hoverPointer = true;
    } else if (this.hoverPointer) {
      this.applyCursor("");
      this.hoverPointer = false;
    }

    // Leaves before enters. Two subscriptions sharing one "what is hovered" slot clear it on
    // a leave and fill it on an enter, and sliding off a waypoint onto the leg beneath it is
    // both in one hit-test: a leave told last would empty the slot the enter had just filled.
    // Each handler is called only while its subscription still stands, since one told earlier
    // in this report may have ended it.
    for (const { hit, subscription } of hits) {
      if (hit === undefined && subscription.inside) {
        subscription.inside = false;
        if (this.hoverSubscriptions.has(subscription)) {
          notifyListeners([() => subscription.handlers.onLeave()]);
        }
      }
    }

    for (const { hit, subscription } of hits) {
      if (hit !== undefined && this.hoverSubscriptions.has(subscription)) {
        subscription.inside = true;
        notifyListeners([() => subscription.handlers.onEnter(hit)]);
      }
    }
  }

  onContextMenu(cb: (event: MapContextMenuEvent) => void): () => void {
    let subscribed = true;
    const handler = (event: MapMouseEvent) => {
      // The renderer calls every listener of a right-click whatever one of them prevents, in
      // the order they were attached, and a host subscribes here before an edit attaches its
      // own. An edit engine that takes a right-click, one on a handle of its line, marks it
      // with preventDefault from that later listener. So the mark is read once the dispatch
      // is over: a microtask later, still inside the task the gesture arrived in.
      //
      // This listener leaves no mark of its own. The renderer suppresses the browser's menu
      // for as long as a right-click listener stands, and a mark here would tell every
      // reader after this one that the gesture was taken.
      queueMicrotask(() => {
        // A subscription ended, or a client disposed, while the gesture was being
        // dispatched hears nothing of it.
        if (!subscribed || this.events.disposed || event.defaultPrevented) {
          return;
        }

        // The meridian as the range names it, as onMapClick hands it.
        cb({
          lngLat: [wrapLongitudePastRange(event.lngLat.lng), event.lngLat.lat],
          point: [event.point.x, event.point.y],
        });
      });
    };

    // Attach through the manager so the handler tracks under a unique key: the
    // returned unsubscribe detaches this listener, and dispose() sweeps it even
    // if a caller never unsubscribes. Multiple right-click listeners coexist,
    // each keyed on its own.
    const detach = this.events.on("contextmenu", handler);

    return () => {
      subscribed = false;
      detach();
    };
  }

  onMapClick(cb: (lngLat: [number, number]) => void): () => void {
    const handler = (event: MapMouseEvent) => {
      // The map keeps counting over a copy of the world, where the meridian at -170 reads 190.
      // The subscriber is handed the meridian as the range names it, the one a place is saved
      // and sent under, and {@link queryPoisAt} finds the copy again for its hit-test.
      notifyListeners([cb], [wrapLongitudePastRange(event.lngLat.lng), event.lngLat.lat]);
    };

    // Attach through the manager so the handler tracks under a unique key:
    // the returned unsubscribe detaches it, dispose() sweeps it. It mirrors
    // onContextMenu but listens to the left-click `click` event the
    // waypoint-from-POI flow drives, the seam an unscoped click subscriber
    // reads to query POIs at the clicked coordinate.
    return this.events.on("click", handler);
  }

  /**
   * takeMapClicks hands `cb` every left-click on the map, as {@link onMapClick} does, and marks
   * each one taken with `preventDefault`, so a feature-click subscriber (onFeatureClick) hears
   * none of them.
   *
   * It is what a point pick listens through. A pick's click is aimed at a place, often a line
   * because the place is on it: a split goes where the click projects onto the segment, a route
   * starts or ends where it lands. Untaken, the same click would also reach the host's selection,
   * which would select the segment under it and arm its edit, or open the details of the marker
   * there. The pick's listener is attached after the host's, and a feature click reads the mark
   * once the click has been dispatched to every listener, so the mark holds whichever came first.
   */
  private takeMapClicks(cb: (lngLat: [number, number]) => void): () => void {
    return this.events.on("click", (event: MapMouseEvent) => {
      event.preventDefault();
      notifyListeners([cb], [wrapLongitudePastRange(event.lngLat.lng), event.lngLat.lat]);
    });
  }

  onPointerMove(cb: (move: MapPointerMove) => void): () => void {
    const handler = (event: MapMouseEvent) => {
      // The meridian as the range names it, as onMapClick hands it; the pixel as read.
      notifyListeners([cb], {
        lngLat: [wrapLongitudePastRange(event.lngLat.lng), event.lngLat.lat],
        point: [event.point.x, event.point.y],
      });
    };

    // Attach through the manager so the handler tracks under a unique key (the
    // returned unsubscribe detaches it, dispose() sweeps it). It mirrors
    // onContextMenu; "mousemove" is the high-frequency move the editing tooltip
    // follows, so a consumer keeps the position in a ref rather than state.
    return this.events.on("mousemove", handler);
  }

  onPointerLeave(cb: () => void): () => void {
    // A disposed client has let go of the map: a listener put on its canvas now no dispose would
    // take off.
    if (this.events.disposed) {
      return () => {};
    }

    // The canvas, not the map container, is what the pointer actually rides;
    // attaching to the container would fire on every panel that overlays the
    // map (the floating layers panel, the elevation chart, the sidenav). The
    // canvas's own pointerleave is the single signal that the pointer truly
    // left the map surface, so a cursor-following overlay hides exactly when
    // the pointer enters another surface or exits the studio.
    const canvas = this.map.getCanvas();
    canvas.addEventListener("pointerleave", cb);
    // A listener on the canvas is outside the event engine, which holds the map's own events,
    // so it is kept here for dispose to take off one a caller never unsubscribed.
    const detach = (): void => {
      canvas.removeEventListener("pointerleave", cb);
      this.pointerLeaveDetachers.delete(detach);
    };
    this.pointerLeaveDetachers.add(detach);

    return detach;
  }

  onViewportChange(cb: (viewport: MapViewportChange) => void): () => void {
    const handler = () => {
      const center = this.map.getCenter();
      notifyListeners([cb], {
        bearing: this.map.getBearing(),
        center: [center.lng, center.lat],
        zoom: this.map.getZoom(),
      });
    };

    // Attach through the manager so the handler tracks under a unique key: the
    // returned unsubscribe detaches this listener, and dispose() sweeps it even
    // if a caller never unsubscribes. Several passive viewport readouts may
    // subscribe to "move" at once, each keyed on its own.
    return this.events.on("move", handler);
  }

  onViewportSettle(cb: (viewport: MapViewportChange) => void): () => void {
    const handler = () => {
      const center = this.map.getCenter();
      notifyListeners([cb], {
        bearing: this.map.getBearing(),
        center: [center.lng, center.lat],
        zoom: this.map.getZoom(),
      });
    };

    // Through the manager, as `onViewportChange` attaches: the unsubscribe detaches this
    // listener, and dispose() sweeps one a caller never unsubscribed.
    return this.events.on("moveend", handler);
  }

  onResize(cb: () => void): () => void {
    // Through the manager, as the viewport seams attach: the unsubscribe detaches this
    // listener, and dispose() sweeps one a caller never unsubscribed.
    return this.events.on("resize", () => notifyListeners([cb]));
  }

  onTilesAccessRequired(cb: () => void): () => void {
    const handler = (event: ErrorEvent) => {
      // The renderer sends every failure through this one "error" stream: a style that does
      // not parse, a layer assertion, a dropped tile, a 404, a 5xx. A refusal of access is the
      // one among them that is product state, and it is read by the definition the map's own
      // `accessrequired` event reads, so the two never disagree about one request. A failure
      // with no status, and a status that refuses nothing, leave the signal down.
      if (accessRefusalStatus(event.error) !== null) {
        notifyListeners([cb]);
      }
    };

    // Attach through the manager like the other map-level subscriptions: the
    // returned unsubscribe detaches this listener, dispose() sweeps it if a
    // caller never unsubscribes, and a base-map switch leaves it firing (setStyle
    // does not drop it), so the signal survives a terrain swap.
    return this.events.on("error", handler);
  }

  onTilesAccessRestored(cb: () => void): () => void {
    // The refusals are the client's own standing set, so a subscription made while one stands
    // is told when it ends, whether or not it heard it begin.
    this.tilesAccessRestoredSubscribers.add(cb);

    return () => {
      this.tilesAccessRestoredSubscribers.delete(cb);
    };
  }

  isTilesAccessRequired(): boolean {
    return this.refusedSources.size > 0;
  }

  /**
   * trackTilesAccess keeps the refusals of access that stand, from the streams that raise
   * one and answer one.
   *
   * It runs once, at construction, and its listeners are held by the event engine, so they
   * are attached before any subscriber's and are swept on dispose. A refusal is read by the
   * definition {@link MapLibreViewClient.onTilesAccessRequired} reads, so a failure that
   * raises that signal is one that stands here.
   */
  private trackTilesAccess(): void {
    this.events.on("error", (event: ErrorEvent) => {
      if (accessRefusalStatus(event.error) !== null) {
        this.refusedSources.add(refusedSourceOf(event));
      }
    });

    this.events.on("sourcedata", (event: MapSourceDataEvent) => {
      // This stream also carries a source's description and its visibility: a tile that loaded
      // is the one event among them that answers a refusal.
      if (event.tile !== undefined) {
        this.settleTilesAccess(event.sourceId);
      }
    });

    // A style and a sprite are requested once per style, so the next style to load is what
    // answers a refusal of either.
    this.events.on("style.load", () => this.settleTilesAccess(null));
  }

  /**
   * redrawEditsAsContextReturns draws each live edit again once the style MapLibre sets again
   * as a lost WebGL context returns has loaded.
   *
   * MapLibre holds no style while the context is lost, so what an edit engine's library wrote
   * meanwhile reached none: a draft applied then, an undo, a peer's change. The style that
   * returns is the one kept aside at the loss, the edit's sources and layers included, as they
   * read then. So each engine armed as that style loads is stopped on it and started again,
   * the pair a base-map switch runs ({@link setBaseTerrain}), and draws what it holds now. An
   * engine a base-map switch already queued for replay is left to that replay.
   *
   * It runs once, at construction, and its listener is held by the event engine.
   */
  private redrawEditsAsContextReturns(): void {
    this.events.on("webglcontextrestored", () => {
      // The engines armed as the context returns. One a base-map switch stopped has its replay
      // queued behind this same style, and one armed from here on is put on it as it is built
      // ({@link replayIfStyleReloading}).
      const armed = [
        this.segmentEditEngine,
        this.waypointEditEngine,
        this.zoneEditEngine,
        this.boundaryEditEngine,
      ].filter(
        (engine): engine is AnyEditEngine =>
          engine !== null && !this.enginesAwaitingReplay.has(engine),
      );

      // MapLibre has set the style again by now, so this waits for it to load: an engine's
      // own layers are on that style, to take off, only once it has.
      this.events.afterStyleLoad(() => {
        for (const engine of armed) {
          if (this.isLiveEditEngine(engine) && !this.enginesAwaitingReplay.has(engine)) {
            engine.detachBeforeStyleReload();
            engine.replayAfterStyleReload();
          }
        }
      });
    });
  }

  /**
   * settleTilesAccess ends the refusal that was just answered, and with it the refusal of
   * every source that left the style, which can never load a tile again. It tells the
   * restored subscribers when that leaves none standing, and does nothing on a map nothing
   * has refused.
   */
  private settleTilesAccess(answered: string | null): void {
    if (this.refusedSources.size === 0) {
      return;
    }

    for (const id of [...this.refusedSources]) {
      if (id === answered || (id !== null && this.map.getSource(id) === undefined)) {
        this.refusedSources.delete(id);
      }
    }

    if (this.refusedSources.size === 0) {
      // Copied before anyone is told, so a subscription made while the others are told hears
      // nothing of this one. One ended by a subscriber told before it hears nothing either.
      notifyListeners(
        [...this.tilesAccessRestoredSubscribers].map((cb) => (): void => {
          if (this.tilesAccessRestoredSubscribers.has(cb)) {
            cb();
          }
        }),
      );
    }
  }

  setConstraints(constraints: MapConstraints): void {
    // Read before anything is stored or applied, so a pan lock MapLibre cannot hold is refused
    // with the zoom limits of the same call unapplied, and a base-map switch never asserts a
    // refused lock again from inside its style reload.
    if (constraints.maxBounds != null) {
      this.toMaxBounds(constraints.maxBounds);
    }

    // Merge into the stored constraints so a partial update (e.g. only maxBounds)
    // does not erase a previously-applied minZoom/maxZoom on the next re-assert.
    const next: MapConstraints = { ...this.lastConstraints, ...constraints };
    // The zoom window is read as the call leaves it, before anything is stored or applied:
    // a window the renderer cannot hold would otherwise be asserted again, and thrown again,
    // from inside every later base-map switch.
    this.refuseZoomWindow(constraints, next);

    const previous = this.lastConstraints;
    this.lastConstraints = next;
    try {
      this.applyConstraints(constraints);
    } catch (cause) {
      // What is left is a limit the renderer refuses for a reason of its own, such as a zoom
      // outside the range it draws. The window in force before the call is the one a base-map
      // switch asserts, and the refusal leaves in the package's family.
      this.lastConstraints = previous;
      throw new MountayaElementsError(
        `MapClient.setConstraints: the renderer refused minZoom ${String(constraints.minZoom)} ` +
          `and maxZoom ${String(constraints.maxZoom)}. Pass zooms inside the range the map draws.`,
        { cause },
      );
    }
  }

  /**
   * refuseZoomWindow refuses a zoom window the renderer cannot hold, naming the limit at fault.
   *
   * `stated` is what the call names and `window` what it leaves: its limits over the ones in
   * force. A limit the window does not state is the map's own, so a lone minimum is held
   * against the maximum the map has and a lone maximum against its minimum. A limit stated as
   * `null` is released, and is read as the limit a map is built with when it is given none.
   *
   * @throws {MountayaElementsError} When a stated limit is neither `null` nor a finite number,
   *   or the window's minimum is above its maximum.
   */
  private refuseZoomWindow(stated: MapConstraints, window: MapConstraints): void {
    for (const limit of ["minZoom", "maxZoom"] as const) {
      const zoom = stated[limit];
      if (zoom !== undefined && zoom !== null && !Number.isFinite(zoom)) {
        throw new MountayaElementsError(
          `MapClient.setConstraints: ${limit} is ${String(zoom)}. Pass a finite zoom, null to ` +
            "release the limit, or leave it out to keep the one in force.",
        );
      }
    }

    if (stated.minZoom === undefined && stated.maxZoom === undefined) {
      return;
    }

    const minZoom =
      window.minZoom === null ? MAP_ZOOM_FLOOR : (window.minZoom ?? this.map.getMinZoom());
    const maxZoom =
      window.maxZoom === null
        ? MAP_ZOOM_DEFAULT_CEILING
        : (window.maxZoom ?? this.map.getMaxZoom());
    if (minZoom > maxZoom) {
      // The limit the call states is the one named. A call that states both names the minimum.
      const named = stated.minZoom !== undefined ? "minZoom" : "maxZoom";
      throw new MountayaElementsError(
        `MapClient.setConstraints: ${named} is ${String(stated[named])}, which leaves a zoom ` +
          `window from ${String(minZoom)} to ${String(maxZoom)} that holds no zoom. Pass a ` +
          "minZoom at or below the maxZoom, stating both when the window moves.",
      );
    }
  }

  setBaseTerrain(config: BaseTerrainConfig): void {
    // A disposed client has let go of the map: it swaps no style on it, and it holds no switch
    // for an end call that arrives after the dispose to apply.
    if (this.events.disposed) {
      return;
    }

    // A base-map switch is blocked while any authoring edit or point pick is
    // active: setStyle wipes the style, which would tear the editable feature
    // out from under the user mid-edit. The terrain-edit lock (raised by every
    // begin*Edit call and by beginPointPick) refuses the switch rather than
    // corrupting the edit.
    if (this.lock.isLocked()) {
      // Held and not dropped: the last switch asked for mid-edit is applied when the edit
      // ends, so the caller, which cannot tell a held switch from an applied one, never ends
      // an edit on a map that disagrees with the terrain it chose.
      this.heldBaseTerrain = config;

      return;
    }

    // This switch is the one that stands, so an earlier one still held is superseded.
    this.heldBaseTerrain = null;

    // setStyle() replaces the style (sources, layers, sprites, terrain) but
    // leaves the map's event listeners in place, so the manager is untouched
    // here: the contextmenu and move handlers and the missing-image resolver keep
    // working on the new style.

    // Stop every live edit engine's rendering library BEFORE the swap. This is the
    // first half of a pair whose second half is the `replayAfterStyleReload` calls at
    // the foot of this method, and WITHOUT IT THOSE REPLAYS DO NOTHING: each engine
    // delegates its rendering to a library guarded on an "already running" flag that
    // only a stop lowers, so the replay's `start()` returns before re-registering
    // anything and re-seeds a feature into sources the swap removed.
    //
    // It runs here (after the lock guard, before setStyle) because the teardown each
    // engine performs is unguarded. On the OUTGOING style every layer and source it
    // removes is still present and the removal is silent; after the swap, `removeLayer`
    // on a missing layer fires an `ErrorEvent` that reaches any consumer who wired
    // `onError` and `removeSource` on a missing source throws outright.
    //
    // Refused switches detach nothing: the lock guard above returned already. A swap
    // that FAILS re-attaches rather than stranding the edit: the event engine ends
    // the reload on both failure paths (a synchronous refusal through
    // `cancelStyleReload`, an asynchronous one through its error-then-idle pair), and
    // every replay below runs against the style that is still installed.
    this.segmentEditEngine?.detachBeforeStyleReload();
    this.waypointEditEngine?.detachBeforeStyleReload();
    this.zoneEditEngine?.detachBeforeStyleReload();
    this.boundaryEditEngine?.detachBeforeStyleReload();

    // Load the variant's vector style wholesale, baking the always-on 3D relief
    // into the freshly-fetched style document via transformStyle. The raster-dem
    // source + root terrain block ride along with every setStyle, so a base-map
    // switch restores (or, for a no-DEM variant, drops) the relief automatically:
    // there is no imperative terrain re-apply to replay.
    const demUrl = config.demUrl;
    // Through MountayaMap rather than the raw map, because the swap sequence is
    // the registry's own: it empties the rank registry (which describes the layers
    // about to be wiped) and marks the reload BEFORE handing the style to MapLibre.
    // The mark matters because until the new style loads isStyleLoaded() still
    // reports the old one, so it keeps the tile replay below (and any
    // afterStyleLoad work racing in from a sibling hook) waiting for the new style
    // rather than painting onto the one being replaced. Those three steps run
    // synchronously; the promise settles later, once the new style has loaded, and
    // this surface has nothing to do at that point.
    //
    // A map that has lost its WebGL context is handed no style in this step: it makes the
    // switch once the context is back. It marks the reload in this step all the same, and
    // keeps it open until the style of the switch has loaded, so everything queued below
    // waits for that style and never runs on the one the context brings back.
    //
    // It does have something to do if the swap FAILS. The promise rejects when MapLibre
    // refuses the style outright or the replay onto it throws, and a rejection nobody
    // catches is an unhandled rejection rather than a symptom anyone can act on, so it
    // goes to the map's own error stream, where a tile 404 and a style parse failure
    // already arrive and where the application's listeners are already looking.
    this.mountayaMap
      .setStyle(config.styleUrl, {
        transformStyle: (_previous, next) => bakeTerrain(next, demUrl),
      })
      .catch((cause: unknown) => {
        this.map.fire("error", {
          error: errorFrom(
            cause,
            "The base-map switch failed. Check what the style request rejects with.",
          ),
        });
      });

    // Re-warm the marker-sprite registry on the fresh style. setStyle discards
    // the map's image registry entirely, so every prebaked id is gone: without
    // this, the first paint of the replayed itinerary tiles would log
    // `Image "section-icon-…" could not be loaded` for every sprite until the
    // missing-image resolver catches up. The module-level bitmap cache is
    // hot from the constructor-time prebake, so the rasterization cost is paid
    // once for the life of the page; this replay is a fan-out of synchronous
    // map writes. Queued through afterStyleLoad so it lands on the new style.
    this.events.afterStyleLoad(() => {
      void prebakeMarkerIcons(this.map, this.icons);
    });

    // The tile overlays need no re-draw here. Each manifest source holds a facade slot of
    // its own, and the swap above resets the registry, loads the new style, waits for it,
    // redraws every slot and re-runs each one's onMounted, which is where the renderer
    // re-attaches its companion layers and re-asserts the itinerary emphasis, exclusions,
    // edit styling and hillshade illumination. The itinerary geometry IS those tile sources
    // (the lines/points layers), so the whole itinerary rides that replay and there is no
    // separate per-segment redraw.

    // Re-render every live peer-draft ghost onto the fresh style: setStyle wiped
    // the overlay's sources/layers, so a collaborator's in-flight ghost would
    // vanish on a base-map/terrain switch without this replay, the same durability
    // the tile overlays get above. Waits on the new style via afterStyleLoad.
    this.peerDraft.replay();

    // The map label language needs no re-assertion here: the façade re-applies it on every
    // style load, which is the one place that knows the new style's symbol layers exist.

    // Re-assert the stored camera constraints so a terrain switch never drops the
    // organization's zoom/bounds restrictions.
    if (this.lastConstraints) {
      this.applyConstraints(this.lastConstraints);
    }

    this.queueReplaysAfterStyleLoad();
  }

  /**
   * queueReplaysAfterStyleLoad queues, behind the style a base-map switch just asked for, the
   * replay of everything the client draws outside the map's own slots: each live edit engine,
   * the import preview, the search highlight and the edit-view direction indicator.
   *
   * It is the second half of {@link setBaseTerrain}, a method of its own so each half reads
   * whole. The first half stops each engine's library on the outgoing style, and each replay
   * here starts it again on the incoming one.
   */
  private queueReplaysAfterStyleLoad(): void {
    // Replay an active segment edit onto the fresh style once it loads.
    // setStyle wipes the engine's sources/layers (TerraDraw's, or the
    // SDK's), so the engine re-attaches + re-seeds its feature after
    // style.load. The edit lock normally refuses a switch mid-edit, so this
    // is the safety net for a restyle that races past the lock: it keeps
    // the editable feature on screen rather than silently dropping it.
    if (this.segmentEditEngine) {
      this.queueEngineReplay(this.segmentEditEngine);
    }

    // Replay an active waypoint edit onto the fresh style. The shared draft
    // marker re-adds its source + symbol layer onto the fresh style and
    // re-seeds the last known draft, so a base-map switch mid-session
    // survives.
    if (this.waypointEditEngine) {
      this.queueEngineReplay(this.waypointEditEngine);
    }

    // Replay an active zone edit onto the fresh style. setStyle wiped the engine's
    // TerraDraw sources/layers, so it re-starts, re-seeds the drawn shape, re-applies
    // the level color, and re-attaches its vertex-hover cursor after style.load,
    // the same post-reload survival the segment/waypoint engines get.
    if (this.zoneEditEngine) {
      this.queueEngineReplay(this.zoneEditEngine);
    }

    // Replay an active boundary edit onto the fresh style, for the same reason: the
    // switch wiped the engine's TerraDraw sources/layers, so it re-starts, re-seeds
    // the drawn box, re-applies its color, and re-attaches its cursor overrides after
    // style.load.
    if (this.boundaryEditEngine) {
      this.queueEngineReplay(this.boundaryEditEngine);
    }

    // An armed point pick needs no replay: it renders nothing of its own (the
    // start/end pins paint through the itinerary preview, replayed below), so a
    // restyle leaves it nothing to restore. The pick's lock refuses a base-map
    // switch for its duration anyway (the isLocked guard at the top of this
    // method returns early), so this is reached only for a switch that the
    // app drives around the lock, and even then the pick's click capture
    // survives untouched (its listener is map-level, like the segment/waypoint
    // click seams, so setStyle does not drop it).

    // Replay the non-persisted itinerary preview onto the fresh style. setStyle
    // wiped the preview's source + layers, so it re-adds them and re-seeds the
    // last preview after style.load, the same post-reload survival the edit
    // engines above get. A no-op when no preview is held.
    this.events.afterStyleLoad(() => {
      this.itineraryPreview.replay();
    });

    // Replay the transient search highlight for the same reason. Every write it makes is gated
    // on afterStyleLoad, which answers whether the style can TAKE a layer and not whether the
    // switch removed one, so without this replay the answer to what the user just searched for
    // would come off the map with nothing saying so. A no-op when nothing is highlighted.
    this.events.afterStyleLoad(() => {
      this.searchHighlight.replay();
    });

    // Replay the live edit-view direction indicator onto the fresh style. setStyle
    // wiped its source + layers, so it re-adds them and re-seeds the last draft line
    // after style.load, the same post-reload survival the preview above gets. When a
    // segment edit is active its flow id is re-registered with the animator (replay
    // re-creates the layer, but the animator only re-registers on an apply, not on a
    // bare replay), so the flow keeps streaming across the switch. The tile-view
    // direction layers re-add through each manifest slot's own onMounted. A no-op when
    // no segment edit is held.
    this.events.afterStyleLoad(() => {
      this.editDirectionArrows.replay();
      if (this.segmentEditEngine) {
        this.flowAnimator.register(this.editDirectionArrows.flowLayerId());
      }
      // The live restricted stretches come back with it, over the line the edit engines'
      // replay has drawn again.
      this.editRoadAccess.replay();
    });
  }

  /**
   * applyHeldBaseTerrain asks again for the base-map switch an edit held, once the edit that
   * held it has ended, and does nothing when none was asked for.
   *
   * {@link setBaseTerrain} decides what becomes of it, as for any switch: it applies the
   * switch and lets go of it, holds it again while another edit or a point pick still holds
   * the lock, and does nothing on a disposed client.
   */
  private applyHeldBaseTerrain(): void {
    if (this.heldBaseTerrain !== null) {
      this.setBaseTerrain(this.heldBaseTerrain);
    }
  }

  /**
   * armEditEngine locks the map for an edit that is beginning and builds its engine, and
   * applies the base-map switch a replaced edit held when the engine cannot be built.
   *
   * The family's hold on the map is raised before the build, and stands until the edit's end
   * releases it. An engine seeds itself as it is built and reports the seed as a draft, so a
   * host that asks for a base-map switch from that draft asks while the engine is half built:
   * the switch is held like any other asked for mid-edit, where a hold raised after the build
   * would let it wipe the style under the engine. Drag-pan is no part of the hold: each engine
   * disables pan only while one of its own handles is dragged.
   *
   * A begin on another target tears down the edit it replaces first. That lowers the hold and
   * leaves the switch the edit held for the next engine's end to apply, since a swap between
   * the teardown and the build would wipe what the next engine draws. When the build throws
   * there is no next engine and no end to come: the edit has ended, so the hold is released and
   * the switch is applied here, as its end would have applied it. It stays held while another
   * family or a point pick still holds the lock.
   *
   * @throws Whatever `build` throws, after the hold is released and the held switch is applied.
   */
  private armEditEngine<TEngine>(holder: MapLockHolder, build: () => TEngine): TEngine {
    this.lock.acquire(holder);
    try {
      return build();
    } catch (cause) {
      this.lock.release(holder);
      this.applyHeldBaseTerrain();

      throw cause;
    }
  }

  /**
   * replayIfStyleReloading puts an engine built while a base-map switch's style is loading onto
   * the incoming style: it stops the engine's library on the outgoing style and queues its
   * replay behind the incoming one, the pair {@link setBaseTerrain} runs over the engines live
   * when a switch is asked for. It does nothing when no switch is in flight.
   *
   * An engine attaches itself as it is built, and until the incoming style lands the one
   * installed is the outgoing one, which the swap wipes. The switch queued a replay for the
   * engines live when it was asked for and for no other, so an edit begun after it would lose
   * what it drew with nothing to draw it again: the begin that follows an end which applied a
   * held switch, or a switch and a begin issued in one turn.
   */
  private replayIfStyleReloading(engine: AnyEditEngine): void {
    if (!this.events.isStyleReloading()) {
      return;
    }

    engine.detachBeforeStyleReload();
    this.queueEngineReplay(engine);
  }

  /**
   * queueEngineReplay queues, behind the style that is loading, the replay of an edit engine
   * stopped for the swap.
   *
   * An engine whose replay is already queued is not queued again, so it is started once
   * however many switches and begins asked for it before the style landed. A replay attaches
   * the engine's listeners again, and a second one with no stop between them would stack them.
   * A replay that finds its engine ended or re-armed meanwhile does nothing: that engine is
   * disposed, and the one armed in its place has a replay of its own.
   */
  private queueEngineReplay(engine: AnyEditEngine): void {
    if (this.enginesAwaitingReplay.has(engine)) {
      return;
    }

    this.enginesAwaitingReplay.add(engine);
    this.events.afterStyleLoad(() => {
      this.enginesAwaitingReplay.delete(engine);
      if (this.isLiveEditEngine(engine)) {
        engine.replayAfterStyleReload();
      }
    });
  }

  /** isLiveEditEngine answers whether an engine is the one its edit family has armed. */
  private isLiveEditEngine(engine: AnyEditEngine): boolean {
    return (
      engine === this.segmentEditEngine ||
      engine === this.waypointEditEngine ||
      engine === this.zoneEditEngine ||
      engine === this.boundaryEditEngine
    );
  }

  jumpToPose(pose: RecordingCamera): void {
    // jumpTo accepts the full pose ({ center, zoom, pitch, bearing }) (the same
    // call the preview/record loops make per frame) so a one-off seek lands every
    // channel, not just the center+zoom setViewport carries.
    this.map.jumpTo(pose);
  }

  setViewport(viewport: MapViewport): void {
    this.map.jumpTo({ center: viewport.center, zoom: viewport.zoom });
  }

  setSourceTiles(sourceId: string, tiles: string[]): void {
    this.overlay.setSourceTiles(sourceId, tiles);
  }

  setStreetviewCoverage(visible: boolean): void {
    // Delegated. The façade owns the source id, the layer id, the keyless Google tile URL,
    // the rank band, the removal order MapLibre insists on, the duplicate-add guard and the
    // pinned `raster-fade-duration`.
    //
    // The hue rotation is the one thing that is ours: the studio tints its base map on the
    // dark scheme, and the keyless coverage glares against it. It rides the published `paint`
    // override rather than a fork, because the layer is added inside a deferred callback and
    // there is no moment at which setPaintProperty could reach it from out here.
    this.mountayaMap.setStreetviewCoverage(
      visible,
      visible ? { "raster-hue-rotate": this.themeHueRotation() } : {},
    );
  }

  setStreetviewCorridor(lines: [number, number][][] | null, radiusMeters: number): void {
    const clears = !lines || lines.length === 0;
    // Read before anything is deferred or drawn, so a radius no band can be drawn at is
    // refused where it was passed and leaves nothing on the map for the next draw to meet.
    if (!clears && !(Number.isFinite(radiusMeters) && radiusMeters > 0)) {
      throw new MountayaElementsError(
        `MapClient.setStreetviewCorridor: radiusMeters is ${String(radiusMeters)}. The band is ` +
          "drawn that many meters of ground on each side of the route: pass a finite number " +
          "above 0, or null lines to clear the band.",
      );
    }

    this.events.afterStyleLoad(() => {
      if (!lines || lines.length === 0) {
        // Layer before source: MapLibre rejects removing a source a layer still references.
        //
        // Through the overlay rather than through the raw map, which is the rule this class
        // states about its own escape hatch: a layer add or remove that goes around the
        // façade steps outside the one rank registry. `forgetLayerRank` IS that removal: it
        // drops the layer if it is there and forgets its rank either way, so a cleared band
        // stops anchoring later inserts.
        this.overlay.forgetLayerRank(SV_CORRIDOR_LAYER);

        if (this.map.getSource(SV_CORRIDOR_SOURCE)) {
          this.map.removeSource(SV_CORRIDOR_SOURCE);
        }

        return;
      }

      const data: FeatureCollection = {
        features: lines.map((coordinates) => ({
          geometry: { coordinates, type: "LineString" },
          properties: {},
          type: "Feature",
        })),
        type: "FeatureCollection",
      };

      // A draw over a band already on the map replaces it in place: the source takes the new
      // lines and the layer the new width, so a caller that redraws on a moved route or a
      // changed radius needs no clear in between.
      const source = this.map.getSource(SV_CORRIDOR_SOURCE);
      if (isGeoJsonSource(source)) {
        source.setData(data);
      } else {
        this.map.addSource(SV_CORRIDOR_SOURCE, { data, type: "geojson" });
      }

      // Draw the band at the corridor's TRUE ground width: the drop-gate radius on each
      // side of the route (so 2x the radius across), so the highlight is exactly where a
      // drop is accepted. line-width is in screen pixels, so it is sized per zoom (an
      // exponential-base-2 interpolation doubles the width each zoom level, which is how
      // a fixed ground distance grows on screen) anchored from its z0 pixel size at the
      // route's mid-latitude, where groundMetersPerPixel gives the ground a pixel spans.
      let latitudeSum = 0;
      let coordinateCount = 0;
      for (const line of lines) {
        for (const coordinate of line) {
          latitudeSum += coordinate[1];
          coordinateCount += 1;
        }
      }

      const centerLatitude = coordinateCount > 0 ? latitudeSum / coordinateCount : 0;
      const widthPxAtZ0 = (2 * radiusMeters) / groundMetersPerPixel(0, centerLatitude);
      const widthByZoom: ExpressionSpecification = [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        0,
        widthPxAtZ0,
        24,
        widthPxAtZ0 * 2 ** 24,
      ];

      if (this.map.getLayer(SV_CORRIDOR_LAYER)) {
        this.map.setPaintProperty(SV_CORRIDOR_LAYER, "line-width", widthByZoom);

        return;
      }

      // The band reads as a soft droppable-zone highlight along the route, drawn over the
      // route and the Street View coverage tiles (which mark where imagery exists) so a
      // visitor sees both where they may drop and where Street View is, yet below the POI
      // and itinerary point symbols so those stay legible mid-drag.
      this.overlay.addLayerOrdered(
        {
          id: SV_CORRIDOR_LAYER,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-blur": 2,
            // The default accent, the one the bearing disc falls back to.
            "line-color": DEFAULT_ACCENT,
            "line-opacity": 0.2,
            "line-width": widthByZoom,
          },
          source: SV_CORRIDOR_SOURCE,
          type: "line",
        },
        LayerRank.STREETVIEW_CORRIDOR,
      );
    });
  }

  setHillshadeIllumination(direction: number): void {
    this.overlay.setHillshadeIllumination(direction);
  }

  prewarmItineraryIcons(icons: { color: string; icon: string }[]): void {
    this.overlay.prewarmItineraryIcons(icons);
  }

  setItineraryEmphasis(target: ItineraryEmphasis): void {
    this.overlay.setItineraryEmphasis(target);
  }

  setItineraryExclusions(exclusions: ItineraryExclusions): void {
    this.overlay.setItineraryExclusions(exclusions);
  }

  setItinerarySegmentColor(color: string | null): void {
    this.overlay.setItinerarySegmentColor(color);
  }

  setAccessRestrictionsVisibility(visible: boolean): void {
    this.overlay.setAccessRestrictionsVisibility(visible);
  }

  setItineraryPreview(preview: ItineraryPreviewRender | null): void {
    // Gate the render on afterStyleLoad for the same reason setSearchHighlight
    // does: a setStyle in flight (a terrain switch) has the previous style
    // mid-teardown, so an addSource/addLayer landing now would attach to a style
    // about to be replaced. The gate batches the write into the next style.load;
    // the preview layer is idempotent, so a clear that races the reload reduces
    // to the teardown alone. The layer holds the last preview itself and is
    // replayed from setBaseTerrain, so a real terrain switch re-paints it.
    this.events.afterStyleLoad(() => {
      if (!preview) {
        this.itineraryPreview.clear();

        return;
      }

      this.itineraryPreview.apply(preview);
    });
  }

  setActiveItinerarySegments(lines: readonly Position[][]): void {
    this.overlay.setActiveItinerarySegments(lines);
  }

  /**
   * getActiveItinerarySegments answers the active itinerary's segment geometries as the last
   * `setActiveItinerarySegments` call set them: the lines a `point` waypoint edit snaps onto.
   * An empty list when no itinerary is active.
   */
  getActiveItinerarySegments(): readonly Position[][] {
    return this.overlay.getActiveItinerarySegments();
  }

  setMapLanguage(language: string): void {
    // The façade holds the language and re-applies it on every style load, so a base-map
    // switch keeps it without this surface re-asserting anything: setStyle loads a fresh
    // style document whose symbol layers all carry the default `name` text-field.
    this.mountayaMap.setLanguage(language);
  }

  setOverlayQueryLayers(layerIds: string[]): void {
    this.overlay.setOverlayQueryLayers(layerIds);
  }

  /**
   * editEngines answers the factories this client builds its edit engines with, or `null`
   * when it holds none: the record bound to the instance, or else to the nearest class of its
   * prototype chain ({@link bindEditEngines}).
   */
  private editEngines(): EditEngineFactories | null {
    for (
      let holder: object | null = this;
      holder !== null;
      holder = Object.getPrototypeOf(holder)
    ) {
      const record = editEngineRecords.get(holder);
      if (record !== undefined) {
        return record;
      }
    }

    return null;
  }

  /**
   * requireEditEngines answers the factories an edit is built with, and refuses the edit by
   * name when the client holds none.
   *
   * It is read before anything of the edit is stored, so a refused edit leaves the client as
   * it was: no engine, no edit styling and no base-map lock.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine. The message names
   *   the method called and `@mountaya/elements/editor`, where the client that edits is.
   */
  private requireEditEngines(method: string): EditEngineFactories {
    const engines = this.editEngines();
    if (engines === null) {
      throw new MountayaElementsError(
        `MapLibreViewClient.${method}: this client holds no edit engine, so it cannot start an ` +
          'edit. Construct MapLibreClient from "@mountaya/elements/editor" to edit on the map.',
      );
    }

    return engines;
  }

  /** editEngineSeams gathers what every edit engine is built over. */
  private editEngineSeams(): EditEngineSeams {
    return { cursor: this.cursor, events: this.events, map: this.map, placement: this.placement };
  }

  /**
   * buildSegmentEngine has the client's factories build the segment-edit engine for the
   * edit's mode, passing the client-owned draft sink so whichever engine is built emits into
   * the same subscriber registry. The engine shares the client's event engine and cursor
   * engine, so its listeners and any cursor override tear down with the client's on dispose.
   * The engine attaches and seeds itself as it is built.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine.
   */
  private buildSegmentEngine(options: SegmentEditOptions): SegmentEditEngine {
    const engines = this.requireEditEngines("beginSegmentEdit");

    // Wrap the draft sink so every draft both updates the live direction indicator
    // (chevrons + flow following the drawn geometry) and fans out to the segment-
    // draft subscribers. The indicator update runs first so the on-map render tracks
    // the drag before any subscriber-driven re-route lands.
    const emitDraft = (draft: SegmentDraft) => {
      this.updateSegmentEditArrows(draft);
      this.updateSegmentEditRoadAccess(draft);
      this.emitSegmentDraft(draft);
    };

    // The ask-the-user sink fans straight out: a prompt changes no geometry, so
    // there is nothing to re-paint until the app resolves it.
    const emitViaPrompt = (prompt: SegmentViaPromptEvent) => this.emitSegmentViaPrompt(prompt);

    return engines.segment(this.editEngineSeams(), options, emitDraft, emitViaPrompt);
  }

  /**
   * updateSegmentEditArrows re-paints the live direction indicator for the segment under edit
   * from the latest draft: the routed curve when the directions engine has resolved one, else
   * the editable handle vias (the freehand vertices, or the directions vias mid-reroute). With
   * two or more coordinates it draws the line on the edit-view DirectionArrowLayer and registers
   * its flow id with the shared animator (idempotent); below the two-point floor it clears the
   * overlay at once and unregisters the flow id, since a single point carries no direction.
   *
   * The first line is drawn as soon as the style can take a source, so the indicator stands up
   * with the edit's first draft on a loaded style. A later line waits for the next animation
   * frame and only the latest is drawn: a drag reports a
   * draft on every pointer move, and each write re-tiles the line in the renderer's worker. The
   * edited segment's tile copy of the indicator is hidden by the overlay's edit styling, so this
   * live overlay is the only direction render for the segment while the edit is open.
   */
  private updateSegmentEditArrows(draft: SegmentDraft): void {
    const coordinates = lineFromSegmentDraft(draft);
    if (coordinates.length < 2) {
      this.clearSegmentEditArrows();

      return;
    }

    this.flowAnimator.register(this.editDirectionArrows.flowLayerId());
    if (!this.editArrowsDrawn) {
      this.editArrowsDrawn = true;
      this.paintSegmentEditArrows(coordinates);

      return;
    }

    this.editArrowLine = coordinates;
    if (this.editArrowFrame === null) {
      this.editArrowFrame = requestAnimationFrame(() => {
        this.editArrowFrame = null;
        const line = this.editArrowLine;
        this.editArrowLine = null;
        if (line !== null) {
          this.paintSegmentEditArrows(line);
        }
      });
    }
  }

  /**
   * paintSegmentEditArrows draws a line on the live direction indicator once the style can take
   * its source: at once on a loaded style, and on the style a base-map switch or a returning
   * WebGL context brings once it has loaded, where only the latest line held meanwhile is drawn.
   */
  private paintSegmentEditArrows(line: Position[]): void {
    this.editArrowHeld = line;
    if (this.editArrowAwaitingStyle) {
      return;
    }

    this.editArrowAwaitingStyle = true;
    this.events.afterStyleLoad(this.drawHeldSegmentEditArrows);
  }

  // Draws the line held for the style, built once so a drag frame allocates no closure of the
  // client's for it.
  private readonly drawHeldSegmentEditArrows = (): void => {
    this.editArrowAwaitingStyle = false;
    const held = this.editArrowHeld;
    this.editArrowHeld = null;
    if (held !== null) {
      this.editDirectionArrows.apply(held);
    }
  };

  /**
   * clearSegmentEditArrows takes the live direction indicator off the map: the frame still
   * waiting is dropped with the line it would draw, the layer forgets its line so no replay draws
   * it again, the flow id is unregistered (which pauses the animator's loop once no other flow
   * layer remains), and the source and layers are removed from the style that can be read.
   *
   * @param events The engine the removal waits on: the client's scope, or the map's own engine
   *   when the client is being disposed, since the scope's sweep drops what it holds.
   */
  private clearSegmentEditArrows(events: MapEventEngine = this.events): void {
    if (this.editArrowFrame !== null) {
      cancelAnimationFrame(this.editArrowFrame);
      this.editArrowFrame = null;
    }
    this.editArrowLine = null;
    this.editArrowHeld = null;
    this.editArrowsDrawn = false;
    this.editDirectionArrows.forgetLine();
    this.flowAnimator.unregister(this.editDirectionArrows.flowLayerId());
    // Taken off the style that can be read: at once on a loaded one, and on the style a switch
    // or a returning context brings, which may carry the indicator as it stood before, unless a
    // line has been drawn again meanwhile.
    events.afterStyleLoad(() => {
      if (!this.editArrowsDrawn) {
        this.editDirectionArrows.clear();
      }
    });
  }

  /**
   * updateSegmentEditRoadAccess draws the restricted stretches of the route the latest draft
   * carries over the live line: the stretches the router reported, cut out of the routed
   * geometry and grouped into the kind each is shown as. A draft with no route, or a route that
   * crosses none, takes them off.
   *
   * A draft that carries the route already drawn writes nothing: an engine hands its last route
   * on every draft until a new one answers, and a drag reports a draft on every pointer move.
   * The stretches are drawn once the style can take a source, and only the latest held
   * meanwhile is drawn.
   */
  private updateSegmentEditRoadAccess(draft: SegmentDraft): void {
    const route = draft.route ?? null;
    if (route === this.editRoadAccessRoute) {
      return;
    }

    this.editRoadAccessRoute = route;
    this.editRoadAccessHeld = roadAccessFeatures(route?.geometry, route?.roadAccessInfo);
    this.events.afterStyleLoad(() => {
      const held = this.editRoadAccessHeld;
      this.editRoadAccessHeld = null;
      if (held !== null) {
        this.editRoadAccess.apply(held);
      }
    });
  }

  /**
   * clearSegmentEditRoadAccess takes the live restricted stretches off the map: what was held
   * for a style still loading is dropped, the engine forgets its stretches so no replay draws
   * them again, and the source and layers are removed from the style that can be read, unless a
   * route has been drawn again meanwhile.
   *
   * @param events The engine the removal waits on: the client's scope, or the map's own engine
   *   when the client is being disposed, since the scope's sweep drops what it holds.
   */
  private clearSegmentEditRoadAccess(events: MapEventEngine = this.events): void {
    this.editRoadAccessRoute = null;
    this.editRoadAccessHeld = null;
    this.editRoadAccess.forgetFeatures();
    events.afterStyleLoad(() => {
      if (this.editRoadAccessRoute === null) {
        this.editRoadAccess.clear();
      }
    });
  }

  /**
   * buildWaypointEngine has the client's factories build the waypoint-edit engine for the
   * edit's mode, passing the client-owned draft-change sink. Beside the shared seams the
   * engine is handed what its two modes read: the active itinerary's lines a `point` edit
   * snaps onto, the glyph set and canvas size its live cursor is drawn with, and the map
   * reads a `poi-pick` edit makes.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine.
   */
  private buildWaypointEngine(options: WaypointEditOptions): WaypointEditEngine {
    const engines = this.requireEditEngines("beginWaypointEdit");

    return engines.waypoint(
      {
        ...this.editEngineSeams(),
        // The glyph set and canvas size the visible cursor is drawn with, taken off the map
        // the host built. An engine with no glyphs shows the OS cursor.
        cursorOptions: this.waypointCursor,
        pick: {
          onMapClick: (cb) => this.onMapClick(cb),
          onPointerMove: (cb) => this.onPointerMove(cb),
          queryPoisAt: (lngLat) => this.queryPoisAt(lngLat),
        },
        // A thunk over the client-held lines, so the engine reads the latest list on each
        // click and a fresh edit lands on the geometry just updated, with no re-arming.
        snapSegments: () => this.getActiveItinerarySegments(),
      },
      options,
      (change) => this.emitWaypointDraftChange(change),
    );
  }

  /** emitSegmentDraft fans a draft from the active engine out to every segment-draft subscriber held on the client. */
  private emitSegmentDraft(draft: SegmentDraft): void {
    notifyListeners(this.segmentDraftSubscribers, draft);
  }

  /** emitSegmentViaPrompt fans an ask-the-user prompt from the active engine out to every via-prompt subscriber held on the client. */
  private emitSegmentViaPrompt(prompt: SegmentViaPromptEvent): void {
    notifyListeners(this.segmentViaPromptSubscribers, prompt);
  }

  /**
   * buildZoneEngine has the client's factories build the zone-edit engine for the edit's
   * mode, passing the client-owned draft sink so it emits into the subscriber registry the
   * seam reads. The engine shares the client's event engine and cursor engine, so its
   * vertex-hover override tears down with the client on dispose, and it attaches and seeds
   * itself as it is built.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine.
   */
  private buildZoneEngine(options: ZoneEditOptions): ZoneEditEngine {
    const engines = this.requireEditEngines("beginZoneEdit");

    return engines.zone(this.editEngineSeams(), options, (draft) => this.emitZoneDraft(draft));
  }

  /** emitZoneDraft fans a draft from the active zone engine out to every zone-draft subscriber held on the client. */
  private emitZoneDraft(draft: ZoneDraft): void {
    notifyListeners(this.zoneDraftSubscribers, draft);
  }

  /**
   * buildBoundaryEngine has the client's factories build the engine of one boundary edit,
   * passing the client-owned draft sink with the shared event engine and cursor engine, so
   * the engine's overrides, and the create-cursor lock it owns itself, tear down with the
   * client on dispose. The engine attaches and seeds itself as it is built.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine.
   */
  private buildBoundaryEngine(options: BoundaryEditOptions): BoundaryEditEngine {
    const engines = this.requireEditEngines("beginBoundaryEdit");

    return engines.boundary(this.editEngineSeams(), options, (draft) =>
      this.emitBoundaryDraft(draft),
    );
  }

  /** emitBoundaryDraft fans a draft from the active boundary engine out to every boundary-draft subscriber held on the client. */
  private emitBoundaryDraft(draft: BoundaryDraft): void {
    notifyListeners(this.boundaryDraftSubscribers, draft);
  }

  /** emitWaypointDraftChange fans a draft change from the active waypoint engine out to every change subscriber. */
  private emitWaypointDraftChange(change: WaypointEngineDraftChange): void {
    notifyListeners(this.waypointDraftChangeSubscribers, change);
  }

  /** emitPointPickChange fans a captured coordinate from the active point pick out to every change subscriber. */
  private emitPointPickChange(change: PointPickChange): void {
    notifyListeners(this.pointPickChangeSubscribers, change);
  }

  /**
   * applyConstraints pushes the given fields onto the map, setting only those
   * present. A `maxBounds` box is handed over as `toMaxBounds` writes it, and null
   * clears a bound set earlier.
   *
   * The zoom window is written through the façade's `setConstraints`, which writes it in the
   * order the renderer takes (the far limit first when the window moves past the one in force)
   * and tells the map's listeners a window that moved (`zoomlimitschange`): a zoom control greys
   * its buttons at the limits from it, whichever of the map and the client set them.
   *
   * A zoom limit stated as `null` is released: it is written as the limit a map is built with
   * when it is given none, `MAP_ZOOM_FLOOR` for the floor and `MAP_ZOOM_DEFAULT_CEILING` for the
   * ceiling. The release is what the stored constraints keep, so a base-map switch asserts it
   * again.
   */
  private applyConstraints(constraints: MapConstraints): void {
    const minZoom = constraints.minZoom === null ? MAP_ZOOM_FLOOR : constraints.minZoom;
    const maxZoom = constraints.maxZoom === null ? MAP_ZOOM_DEFAULT_CEILING : constraints.maxZoom;
    if (minZoom !== undefined || maxZoom !== undefined) {
      this.mountayaMap.setConstraints({
        zoom: {
          ...(maxZoom === undefined ? {} : { max: maxZoom }),
          ...(minZoom === undefined ? {} : { min: minZoom }),
        },
      });
    }

    if (constraints.maxBounds !== undefined) {
      this.map.setMaxBounds(
        constraints.maxBounds === null ? null : this.toMaxBounds(constraints.maxBounds),
      );
    }
  }

  /**
   * toMaxBounds writes a pan lock as `setMaxBounds` takes it, and refuses one MapLibre cannot
   * hold, by the one rule every surface of the package locks a camera by ({@link readBoxLock}):
   * a box drawn from its north-east corner is ordered, one crossing the antimeridian is locked
   * across the line, and one a turn or more wide becomes the whole world a hair under a turn
   * wide. So one lock reaches MapLibre with the same edges, and is refused in the same words,
   * whether the map or its client writes it.
   *
   * @throws {MountayaElementsError} When the lock has an edge at no finite coordinate, no width
   *   or no height.
   */
  private toMaxBounds(bounds: BoundingBox): BoundingBox {
    return readBoxLock(bounds);
  }

  /**
   * themeHueRotation computes the hue rotation that shifts Google's coverage
   * blue (hue 217) toward the host's accent, the `--mtya-accent` custom property
   * as the map's container inherits it, read as `#rrggbb` whatever form the host
   * wrote it in. With no accent in effect it rotates toward the token's default,
   * the colour the bearing disc paints then, and it returns 0 when the accent is
   * achromatic, leaving the tiles in Google's blue.
   *
   * Read at the container rather than at the document root, because this package
   * never writes a token to `:root`: the accent in effect where the map is mounted
   * is the one a studio root, or a host's ancestor of the map, declares.
   */
  private themeHueRotation(): number {
    const hex = accentHexAt(this.map.getContainer()).replace("#", "");
    const r = Number.parseInt(hex.substring(0, 2), 16) / 255;
    const g = Number.parseInt(hex.substring(2, 4), 16) / 255;
    const b = Number.parseInt(hex.substring(4, 6), 16) / 255;

    // A non-hex resolve (rgb(...), a 3-digit hex, an unexpected format) yields NaN;
    // bail to no rotation rather than feeding NaN to the paint property.
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
      return 0;
    }

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;

    if (delta === 0) {
      return 0;
    }

    let hue = 0;
    if (max === r) {
      hue = ((g - b) / delta) % 6;
    } else if (max === g) {
      hue = (b - r) / delta + 2;
    } else {
      hue = (r - g) / delta + 4;
    }

    hue = Math.round(hue * 60);
    if (hue < 0) {
      hue += 360;
    }

    return hue - GOOGLE_BLUE_HUE;
  }

  // Whether dispose has run. The client's event scope cannot answer it: the scope reads as
  // disposed once the map's own events are, and a client over a map destroyed first still holds
  // its edits and its markers to release.
  private released = false;

  /**
   * dispose tears the client down: it first disposes the active segment-edit
   * engine and the active waypoint-edit engine (each removing its rendered
   * layers + sources and detaching its own listeners) so those map writes
   * land while the client's listeners are still attached, then the client's
   * event scope detaches every listener it holds (any live contextmenu, move
   * and edit subscription) by reference and clears the missing-image resolver, and
   * the profile, search, and Street View mini-bearing markers are removed.
   * Ordering engine teardown before the listener sweep keeps the cursor
   * unlock + the SDK/TerraDraw teardown ahead of the scope's dispose, so a
   * StrictMode unmount leaves the map clean. Detaching here is deterministic:
   * it does not rely on map.remove() to sweep listeners, and it leaves the
   * map's own, so a client is disposed independently of the map.
   *
   * A map that outlives its client is handed back as the client's own commands left none of
   * it: the import preview, the corridor band, the direction indicator and the styling of an
   * edit still open are taken off, and so is every `pointerleave` listener on the canvas. The
   * tile sources and the overlays stay, since they are slots of the map and its to replay.
   *
   * It never throws. Each part is released in a step of its own, so a part whose teardown
   * fails, an edit's drawing library writing to a map that holds no style while its WebGL
   * context is lost among them, keeps none of the others from being released: the listeners,
   * every other edit, the overlay renderer and the markers. Each such failure is handed to the
   * runtime as an uncaught error, on a microtask, as a listener's own fault is. A second call
   * finds nothing left to release and does nothing.
   */
  dispose(): void {
    if (this.released) {
      return;
    }

    this.released = true;

    // release runs one part's teardown, and hands what it throws to the runtime rather than
    // through this method, so the parts after it are released all the same.
    const release = (step: () => void): void => {
      try {
        step();
      } catch (fault) {
        surfaceFault(fault);
      }
    };

    // Tear down the video run before the listener sweep, mirroring how the edit
    // engines are torn down first: it aborts an in-flight run, restores the
    // pre-run camera + renderer clock, and removes a lingering focus dot. The
    // recorder's render-wait listener is held by the event engine, so aborting
    // here lets its loop bail and its finally restore the clock before dispose
    // detaches the render listener below.
    release(() => this.video?.dispose());

    // A client disposed mid-edit hands back the tile layers as it found them. Each edit laid
    // its own styling over the persisted copy of what it edits (a ghost and a dash on the
    // segment, a filter on the zone or the waypoint), and a map that outlives the client
    // would keep drawing it for an edit nobody holds.
    if (this.segmentEditEngine) {
      release(() => this.overlay.setEditedSegment(null));
    }

    if (this.waypointEditEngine) {
      release(() => this.overlay.setEditedWaypoint(null));
    }

    if (this.zoneEditEngine) {
      release(() => this.overlay.setEditedZone(null));
    }

    // Each engine is let go of whether or not its own teardown finishes: an edit whose library
    // failed to stop is not one a later call could end.
    release(() => this.segmentEditEngine?.dispose());
    this.segmentEditEngine = null;
    this.segmentEditEngineSegmentId = null;
    this.segmentEditEngineMode = null;
    this.segmentEditEngineSeed = null;
    release(() => this.waypointEditEngine?.dispose());
    this.waypointEditEngine = null;
    this.waypointEditEngineWaypointId = null;
    this.waypointEditEngineMode = null;
    // Tear down an active zone edit before the listener sweep, mirroring the
    // segment/waypoint engines: its dispose removes the TerraDraw layers + sources,
    // detaches its change listener, and pops any vertex-hover override, so those
    // map writes + the cursor revert land while the shared listeners are still
    // attached.
    release(() => this.zoneEditEngine?.dispose());
    this.zoneEditEngine = null;
    this.zoneEditEngineZoneId = null;
    this.zoneEditEngineMode = null;
    // Tear down an active boundary edit before the listener sweep, for the same
    // reason: its dispose removes the TerraDraw layers + sources, detaches its
    // listeners, and releases the create-cursor lock it owns, so those map writes and
    // the cursor revert land while the shared listeners are still attached.
    release(() => this.boundaryEditEngine?.dispose());
    this.boundaryEditEngine = null;
    this.boundaryEditEngineFeatureId = null;
    // Tear down an armed point pick before the listener sweep, mirroring the
    // edit engines above: its dispose detaches the click subscription and
    // releases the base-map-switch block, so the lock lands down on a client
    // dispose mid-pick.
    release(() => this.pointPickEngine?.dispose());
    this.pointPickEngine = null;
    // What the client's own commands drew goes with it too: the import preview, the live
    // direction indicator of a segment edit and the Street View corridor band. Each owns a
    // source and its layers, removed layer first, and each removal finds nothing when the
    // command never ran.
    release(() => this.itineraryPreview.clear());
    release(() => this.clearSegmentEditArrows(this.mapEvents));
    release(() => this.clearSegmentEditRoadAccess(this.mapEvents));
    release(() => {
      this.overlay.forgetLayerRank(SV_CORRIDOR_LAYER);
      if (this.map.getSource(SV_CORRIDOR_SOURCE)) {
        this.map.removeSource(SV_CORRIDOR_SOURCE);
      }
    });

    for (const detach of [...this.pointerLeaveDetachers]) {
      release(detach);
    }

    release(() => this.events.dispose());
    for (const end of [...this.slotWriteWaits]) {
      release(end);
    }
    // The sprite warm pass the renderer put off to a later turn is withdrawn, so it never
    // reads the registry of a map the client let go of.
    release(() => this.overlay.dispose());
    // The streams that would answer a standing refusal went with the sweep above, so it is
    // forgotten with them, and nobody is left to tell.
    this.refusedSources.clear();
    this.tilesAccessRestoredSubscribers.clear();
    release(() => this.profileMarker?.remove());
    this.profileMarker = null;
    this.profileMarkerIconKey = null;
    release(() => this.searchHighlight.dispose());
    // Sweep every peer-draft ghost so a client teardown leaves no orphaned source
    // or layer behind (synchronous, like searchHighlight's own dispose).
    release(() => this.peerDraft.dispose());
    // Stop the shared direction-flow rAF loop and detach its visibility listener, so
    // a client teardown leaves no frame scheduled and no listener leaked.
    release(() => this.flowAnimator.dispose());
    // Cancel the frames a settled tile refresh is still waiting on, for the same reason.
    // Its idle listener already went with the event engine's sweep above.
    for (const handle of this.settleFrames) {
      cancelAnimationFrame(handle);
    }
    this.settleFrames.clear();
    // The hover seam's two listeners went with the same sweep. Its waiting hit-test and its
    // subscriptions go here, so no frame queries a map that is gone and a late unsubscribe
    // finds nothing to end.
    release(() => this.cancelHoverFrame());
    release(() => this.cancelHoverTeardown());
    this.hoverSubscriptions.clear();
    this.hoverLayerIds = [];
    this.detachHoverListeners = null;
    this.hoverPointer = false;
    this.hoverRestingPoint = null;
    release(() => this.miniBearingMarker?.remove());
    this.miniBearingMarker = null;
  }
}
