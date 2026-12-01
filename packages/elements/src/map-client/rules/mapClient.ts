/**
 * The map client contract: the command surface a tool bus drives a map through, and the shapes
 * its commands take and return.
 *
 * `MapLibreClient` in `@mountaya/elements/editor` implements it on the web, and a native renderer
 * implements the same interface. Everything here is a type and nothing here names a renderer, so
 * `@mountaya/elements/map-client` publishes it with no `maplibre-gl` in its declarations: a
 * package that types a map client (a studio's tool context, a fake in a test) and never draws one
 * type-checks with no renderer installed.
 *
 * The shapes the commands speak that are declared elsewhere (the editing drafts and options, the
 * geometry and viewport vocabulary, the manifest's overlay, the recording camera) are re-exported
 * from their renderer-free homes rather than restated, so each has one declaration.
 */

import type { Geometry, Polygon, Position } from "geojson";

import type { TileSchema } from "@mountaya/client";

import type { CameraPose, Overlay } from "../../compose/rules/types.js";
import type {
  BoundaryDraft,
  BoundaryEditOptions,
  SegmentDraft,
  SegmentEditOptions,
  SegmentViaPromptEvent,
  WaypointDraftSnapshot,
  WaypointEditOptions,
  WaypointEngineDraftChange,
  ZoneDraft,
  ZoneEditOptions,
} from "../../editing/rules/types.js";
import type { WaypointCursorInput } from "../../editing/rules/waypointCursor.js";
import type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/rules/camera.js";
import type { BoundingBox, FitBoundsPadding, MapViewport } from "../../geo/rules/types.js";
import type { SearchHighlight } from "../../search/rules/types.js";

/**
 * The layers manifest's overlay and the partial camera a view applies, declared with the
 * vocabulary the package root publishes and re-exported here because the overlay and camera
 * members below take them whole.
 */
export type { CameraPose, Overlay } from "../../compose/rules/types.js";
/**
 * The drafts and options an edit session speaks, declared beside the editing engines of
 * `@mountaya/elements` and re-exported here because the begin, apply and change members below take
 * and emit them.
 *
 * None of it is studio-specific: a surface that opens an edit and reads drafts needs exactly these
 * shapes whether the handles are drawn by `MapLibreClient` of `@mountaya/elements/editor` or by
 * nothing at all, since a collaboration mirror reads drafts it never produced. `DraftPhase` is
 * the gesture phase every segment and zone draft carries.
 */
export type {
  BoundaryDraft,
  BoundaryEditOptions,
  DraftPhase,
  SegmentDraft,
  SegmentEditOptions,
  SegmentViaPromptEvent,
  WaypointDraftSnapshot,
  WaypointEditOptions,
  WaypointEngineDraftChange,
  ZoneDraft,
  ZoneEditOptions,
} from "../../editing/rules/types.js";
/**
 * The recording vocabulary the camera and video members speak: the resolved camera, the encoder's
 * output and profile, the progress a flight reports and the result it resolves to.
 *
 * `RecordingCamera` is the camera a flight plays, every channel resolved, which
 * `@mountaya/elements/editor` publishes under the same name.
 */
export type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingResult,
} from "../../editor/rules/camera.js";
/**
 * The geometry and viewport vocabulary the camera members take, declared in
 * `@mountaya/elements/geo`.
 *
 * Framing a view is a customer operation rather than a studio one, which is why these belong to
 * the published package. `BoundingBox` and `FitBoundsPadding` are structural subsets of MapLibre's
 * own shapes, so the MapLibre client forwards them to the renderer without translation and no
 * renderer type leaks through this interface.
 */
export type { BoundingBox, FitBoundsPadding, MapViewport } from "../../geo/rules/types.js";

/**
 * PoiInfo is one point of interest a right-click query resolves under the cursor: the feature's
 * display `name` (null when the tile carries none), its `category`, the OpenMapTiles class or
 * subclass that names what the feature is (for example "restaurant", "hotel", "parking"), and the
 * `id` the tile gives the feature (null when it gives none).
 *
 * The value crosses from the map to a tool, then to the store and the UI: the map client produces
 * it from the renderer, and the context-menu tool validates it before it lands in the store. It
 * carries no icon or color, because the Tile API's POI overlay owns how a tile POI is styled, so
 * the popup shows the name and category as text rather than inventing a parallel marker style.
 */
export interface PoiInfo {
  category: string;
  id: string | null;
  name: string | null;
}

/**
 * OverlayFeature is one active-overlay vector feature resolved under a right-click: a flat map of
 * the feature's display properties (a weather overlay's temperature, wind speed and wind
 * direction, for instance). Each value is a primitive the popup can render as text: a string, a
 * number, a boolean, or null when the tile carries the key with no value.
 *
 * It crosses from the map to a tool, then to the store and the UI, the way {@link PoiInfo} does:
 * the map client produces it from the renderer, and the context-menu tool validates it before it
 * lands in the store. The value carries the raw properties, and unit-aware formatting (degrees
 * Celsius or Fahrenheit, km/h, a wind-direction arrow) is left to a formatter that knows each
 * property by its key.
 */
export type OverlayFeature = Record<string, string | number | boolean | null>;

/**
 * MapContextMenuEvent is the readout emitted on a right-click (MapLibre's `contextmenu` event): the
 * `[lng, lat]` under the cursor and the container pixel it sits at. The pixel positions the
 * context-menu popup inside the studio root; the coordinate seeds the POI query and the popup's
 * links.
 */
export interface MapContextMenuEvent {
  lngLat: [number, number];
  point: [number, number];
}

/**
 * MapPointerMove is the readout emitted as the pointer moves over the map (MapLibre's `mousemove`
 * event): the `[lng, lat]` under the cursor and the container pixel it sits at. The pixel positions
 * a cursor-following overlay (the editing tooltip) inside the studio root without the move ever
 * entering reactive state; the coordinate is there for a consumer that needs the geographic
 * position. It mirrors {@link MapContextMenuEvent}'s shape, so a follower and a right-click popup
 * anchor the same way.
 */
export interface MapPointerMove {
  lngLat: [number, number];
  point: [number, number];
}

/**
 * FeatureHit is one tile feature resolved under a click or hover on a scoped set of layers: the
 * feature's `id` (the tile feature id, which is a segment or waypoint id for the itinerary layers,
 * or null when the tile carries none) and a flat `properties` map of its tile attributes. Each
 * value is a primitive a caller can branch on: a string, a number, a boolean, or null.
 *
 * It is platform-neutral for the reason {@link PoiInfo} is: the value crosses from the map to the
 * application and a tool, so the raw renderer feature stays inside the map package and never
 * leaks through {@link MapClient}. The application reads the id and properties to decide which
 * tool to dispatch (select a segment, or a waypoint).
 */
export interface FeatureHit {
  /**
   * How many clicks in a row the click that made this hit closes, as the browser counts them on
   * one spot: 1 for a click, 2 for the second click of a double-click, and so on. It tells a
   * click that starts a gesture from one that ends a double-click the first click already
   * answered. Absent for a hit no click made (a hover), and for a click that counts none.
   */
  clickCount?: number | undefined;
  id: string | number | null;
  properties: Record<string, string | number | boolean | null>;
  /**
   * The vector source-layer the feature was drawn from (`itinerary_lines`, `itinerary_points`,
   * `itinerary_restrictions`), so a subscription over layers that draw several of them tells
   * the features apart by what the tiles state they are. Absent for a feature of a GeoJSON
   * source, which has no source-layer.
   */
  sourceLayer?: string | undefined;
}

/**
 * FeatureHoverHandlers are the two callbacks a layer-scoped hover subscription fires: `onEnter`
 * when the pointer moves onto a feature in the scoped layers (carrying the feature under it), and
 * `onLeave` when it moves off. A consumer drives a focus or an emphasis on enter and clears it on
 * leave. The enter is told again on each hit-test while the pointer stays on a feature, so what
 * it drives is idempotent.
 */
export interface FeatureHoverHandlers {
  onEnter: (hit: FeatureHit) => void;
  onLeave: () => void;
}

/**
 * FeatureSubscriptionOptions narrow a feature subscription below the layers it names: which of
 * the features on those layers it answers.
 *
 * A layer often draws features a surface treats differently. One layer draws every itinerary
 * the map shows, and a surface with one of them open answers that one's lines and markers and
 * none of the others, though all of them sit on the same layer.
 */
export interface FeatureSubscriptionOptions {
  /**
   * Whether the subscription answers the feature under the pointer: true to answer it, false to
   * treat it as if it were not on the subscription's layers at all.
   *
   * The pointer is read as hitting the topmost feature this accepts, so a feature it refuses
   * drawn over one it accepts never hides it. A refused feature sets no pointer cursor and
   * fires no click and no hover. It is asked on every hit-test, so it reads the surface's state
   * as it stands when the pointer moves, and it should be cheap. Left out, every feature on the
   * layers is answered.
   */
  readonly accepts?: ((hit: FeatureHit) => boolean) | undefined;
}

/**
 * TileRequest is the platform-agnostic shape a {@link TileRequestTransform} returns for a request
 * URL: the url, rewritten or not, and optional auth, either headers (an API key or a session token
 * for an embed) or `credentials: "include"` (the session cookie an authenticated studio carries).
 * It is a structural subset of the web renderer's request-parameters type, so a host builds the
 * transform without importing MapLibre at all (the renderer stays in the entries of
 * `@mountaya/elements` that draw), and the client hands it straight through.
 */
export interface TileRequest {
  /**
   * Whether the page's cookies ride the request: `"include"` sends them to the request's origin
   * whatever it is, and `"same-origin"` to the page's own alone.
   *
   * The member is typed as the web renderer types it, so a transform written against this type
   * is handed to the renderer as it is, and the renderer names only the two values that send
   * cookies somewhere. A request the package's own transform claims without the cookie flag
   * carries `"omit"`, the third value `fetch` takes, so a key or a share token is never joined
   * by the page's session (`TransformedRequest.credentials` says the same). A transform of your
   * own gets that request from `createTransformRequest`, which a host chains its own through
   * `next`.
   */
  credentials?: "same-origin" | "include" | undefined;
  headers?: Record<string, string> | undefined;
  url: string;
}

/**
 * TileRequestTransform rewrites a request URL before the map fetches it, to attach Tile API auth:
 * the map fetches tile URLs outside the REST client, so auth is wired here at map construction
 * rather than per request. It returns undefined to leave a URL that is not a tile's untouched. The
 * application builds it (it owns the auth strategy and the Tile API base) and passes it to the
 * map, and the renderer's client adapts it to its own request-transform hook.
 *
 * `@mountaya/elements` publishes `RequestTransform` for the same position in the pipeline, and
 * this is deliberately not it. The published one takes MapLibre's `resourceType` and answers a
 * `TransformedRequest`; this one is the narrower contract between the application and the map: a
 * URL in, an optional rewrite out, with the resource kind irrelevant because the only URLs it
 * claims are the Tile API's. Naming the same job twice is not the duplication that matters:
 * nothing stateful lives on either side of this seam, and the adaptation happens once, where the
 * map is constructed.
 */
export type TileRequestTransform = (url: string) => TileRequest | undefined;

/**
 * BaseTerrainConfig is the base layer resolved from the GET /v1/tile-layers manifest: `styleUrl`
 * is the terrain variant's vector style document, loaded whole as the base map, and `demUrl`,
 * when present, is the raster-dem TileJSON that drives the always-on 3D relief. The renderer
 * loads the vector style and bakes the relief into that style document, so the 3D survives every
 * base-map switch.
 *
 * It is platform-agnostic: the application resolves a terrain slug and variant to this shape, and
 * the client loads the base style from it. The URLs carry their own credentials, so no key lives
 * on this config; section and overlay layers are added on top again once the style loads.
 */
export interface BaseTerrainConfig {
  /**
   * demUrl is the raster-dem TileJSON URL for the always-on 3D terrain. Absent, the base map stays
   * flat with no relief.
   */
  demUrl?: string | undefined;
  /** styleUrl is the terrain variant's vector style document URL, loaded whole as the base map. */
  styleUrl: string;
}

/**
 * MapViewportChange is the camera readout emitted on every viewport move: the current bearing (in
 * degrees), zoom and center. Passive overlays (a compass, a scale) subscribe to it through
 * {@link MapClient.onViewportChange}, and {@link MapClient.onViewportSettle} hands the same
 * readout once, as a move ends.
 *
 * It is a strict subset of the `Camera` the package root publishes, and it keeps its own name
 * because the two answer different questions. `Camera` is every channel resolved, pitch included,
 * which is what a caller restoring a view needs; this is what a passive readout reads, and pitch
 * is not one of them, since a compass that re-rendered on a tilt would re-render for nothing. The
 * three channels it does carry are pinned to the published ones in `cameraVocabulary.test.ts`, so
 * the subset stays a subset rather than becoming a second spelling.
 */
export interface MapViewportChange {
  bearing: number;
  center: [number, number];
  zoom: number;
}

/**
 * ContextMenuZone is one zone as the right-click context menu shows it: its id, its name and
 * description, the level it carries, the window it applies over, and the organization that owns it
 * (null for a personal zone, which belongs to no organization).
 *
 * It is declared here for the reason {@link ItineraryEmphasis} is: it describes what a POPUP DRAWS,
 * and the popup is a rendering concern. The studio's store holds it, and the schema that validates
 * a zone arriving in the store is pinned to this shape in `@mountaya/studio` with `satisfies`, so
 * both ends read one declaration.
 */
export interface ContextMenuZone {
  description: string;
  endAt: number | null;
  id: string;
  level: string;
  name: string;
  organizationId: string | null;
  startAt: number | null;
}

/**
 * ItineraryEmphasis is the focus state the itinerary tile geometries render under: nothing dimmed,
 * everything dimmed, or one itinerary, segment, set of segments or waypoint lit while the rest
 * dims.
 *
 * It is published because it is a tool INPUT: `studio.itinerary.emphasis.set` takes it, and the
 * contract that declares that tool declares this shape. It is a transient, high-frequency
 * interaction (a cursor moving over a list), so it is driven imperatively on the client rather
 * than held as reactive state, and still issued through the bus so a human hover and an agent call
 * drive the same path.
 *
 * Declared here rather than inferred from the studio's schema, which is the direction the
 * tie-break rule names: emphasis is DISPLAY STATE (what the map dims and what it lights), so a
 * consumer driving their own renderer needs the shape without a studio to hold it. The schema that
 * validates an emphasis arriving over the tool seam stays in `@mountaya/studio` and is pinned to
 * this union with `satisfies`, so the two cannot drift.
 */
export type ItineraryEmphasis =
  | { mode: "none" }
  | { mode: "dimAll" }
  | { id: string; mode: "itinerary" }
  | { id: string; mode: "segment" }
  | { ids: string[]; mode: "segments" }
  | { id: string; mode: "waypoint" };

/**
 * The result a search picked, as the map draws it, declared with the search's row model and
 * re-exported here because {@link MapClient.setSearchHighlight} takes it whole.
 */
export type { SearchHighlight } from "../../search/rules/types.js";

/**
 * ProfileMarkerIcon fills the follow-marker pin's head, in one of two ways.
 *
 * `url` masks an imported silhouette in the glyph color: the plain-DOM twin of the CSS mask
 * ActivityIcon paints, which the elevation profile uses to stamp the itinerary's activity. `glyph`
 * names an entry in the generated marker-glyph table and is inlined directly, so a caller that
 * wants a glyph the package already compiles does not ship a second copy of it as a standalone
 * asset.
 *
 * Two shapes rather than one optional-both object: exactly one source must be present, and a union
 * says so at the call site instead of leaving a both-null or both-set state to handle at render
 * time.
 *
 * `rotate` turns a GLYPH clockwise by that many degrees about its own centre, and it belongs to the
 * descriptor rather than to the glyph table because orientation is the caller's business: the
 * compiled marker glyph is drawn once, at the angle the icon set ships it, and a surface that wants
 * it pointing another way says so here instead of committing every other consumer to the same
 * turn. The `url` form has no counterpart: an imported silhouette is the application's own asset
 * and is authored at the angle it wants.
 */
export type ProfileMarkerIcon =
  | { background: string; color: string; url: string }
  | { background: string; color: string; glyph: string; rotate?: number | undefined };

/**
 * PeerDraftKind names the entity family a collaborator's live-draft ghost renders for: a segment
 * (a dashed line), a waypoint (a marker ghost), or a zone (a polygon outline). It mirrors the
 * collaboration lock and draft entity family, spelled here because the map package depends on no
 * application type, so the render surface stays platform-neutral.
 */
export type PeerDraftKind = "segment" | "waypoint" | "zone";

/**
 * PeerDraftEntity is the `{ kind, id }` a peer-draft ghost is keyed on, so a per-entity set of
 * sources and layers is added, updated and cleared independently, and many collaborators' ghosts
 * can be on screen at once.
 */
export interface PeerDraftEntity {
  id: string;
  kind: PeerDraftKind;
}

/**
 * ItineraryPreviewLine is one line the itinerary preview overlay paints: a coordinate list, the CSS
 * `color` to stroke it in, and whether it renders `dashed`. The DTO is policy-free (it paints
 * exactly the lines it is handed, solid or dashed), so the ours-versus-theirs decision (which
 * candidate is the chosen one and which is the muted alternative) lives in the sync hook that
 * builds the DTO, not in the renderer.
 */
export interface ItineraryPreviewLine {
  color: string;
  coordinates: Position[];
  dashed: boolean;
}

/**
 * ItineraryPreviewWaypoint is one waypoint the itinerary preview overlay paints: the `[lng, lat]`
 * it sits at plus the `icon` glyph and `color` the symbol layer stamps, reusing the sprite contract
 * the persisted itinerary tiles paint with (a `section-icon-<icon>-<hex>` id rasterized by the
 * shared image-missing handler), so a preview waypoint matches, pixel for pixel, the tile it
 * becomes on confirm.
 */
export interface ItineraryPreviewWaypoint {
  color: string;
  icon: string;
  lngLat: [number, number];
}

/**
 * ItineraryPreviewRender is the render-free DTO for a NON-PERSISTED itinerary draft (an import
 * preview): the lines and waypoints to paint as a read-only GeoJSON overlay. A persisted itinerary
 * paints through the always-on vector tiles, so this overlay exists only for a draft that has no
 * tiles yet.
 *
 * It is policy-free: it carries fully styled lines (solid or dashed, a color per line) and
 * waypoints, leaving the ours-versus-theirs styling to the caller that builds it. It is
 * platform-agnostic too, so no map SDK type leaks through {@link MapClient}.
 */
export interface ItineraryPreviewRender {
  lines: ItineraryPreviewLine[];
  waypoints: ItineraryPreviewWaypoint[];
}

/**
 * ItineraryExclusions lists the itinerary features the tile render must suppress: the segment ids
 * dropped from the line layers and the waypoint ids dropped from the point layers. A feature is
 * hidden from the tiles when it is being drawn as an editable element elsewhere, so the editable
 * copy is the only one on screen and the two never double up. Empty lists draw the full itinerary.
 */
export interface ItineraryExclusions {
  segmentIds: string[];
  waypointIds: string[];
}

/**
 * PointPickChange is the discrete event a point pick emits on each map click while armed: the
 * `[lng, lat]` coordinate the click resolved to. It is a render-free DTO (no map SDK type leaks
 * through it), fanned out through the client's `onPointPickChange` registry. There is no "miss"
 * variant: a point pick captures a raw coordinate, not a feature, so every click produces one.
 */
export interface PointPickChange {
  lngLat: [number, number];
}

/**
 * PointPickOptions arms a point pick. `target` names what the captured coordinate stands for: the
 * `start` or the `end` of a route being assembled, the `split` point an existing segment is cut at,
 * or the `origin` a reachability zone is measured from. The map engine itself is target-agnostic
 * (it only captures clicks); `target` rides through for symmetry with the begin and end edit
 * families and for telemetry, and it lets the application's driver pick the right cursor tooltip
 * ("set the starting point", "set the ending point", "click the route where you want to split it",
 * "click to set the origin").
 *
 * The union is deliberately WIDER than the suggest flow's own `PickTarget`: the two route endpoints
 * are one surface's vocabulary, while this is every surface that captures a raw coordinate.
 */
export interface PointPickOptions {
  target: "end" | "origin" | "split" | "start";
}

/**
 * OverlayZoomRange is the minimal shape `ensureOverlayInZoomRange` reads: a slug and the zoom range
 * it paints at. It is a structural subset of the manifest's overlay catalogue entry, so a caller
 * can pass that entry as it is; the helper only ever inspects `minzoom` and `maxzoom`.
 */
export interface OverlayZoomRange {
  maxzoom: number;
  minzoom: number;
  slug: string;
}

/**
 * MapConstraints bound the camera: a minimum and maximum zoom, and a max-bounds box the center
 * cannot leave. Every field is optional so a caller asserts only what it knows, and a field
 * stated as `null` releases a bound set earlier: a null `maxBounds` lifts the lock, a null
 * `minZoom` puts the floor back at -2 and a null `maxZoom` the ceiling back at 22, the window a
 * map is built with when it is given none. Applied on load and asserted again after a base-layer
 * swap, so a terrain switch never drops them. A `maxBounds` holds an area: `setConstraints`
 * refuses one with no width, no height or an edge at no finite coordinate.
 */
export interface MapConstraints {
  maxBounds?: BoundingBox | null | undefined;
  maxZoom?: number | null | undefined;
  minZoom?: number | null | undefined;
}

/**
 * GeolocateResult is the structured outcome of a `tryGeolocate` attempt. `ok: true` means the
 * device fix landed and the camera framed it; `ok: false` carries the reason the attempt did not
 * produce one (the viewer denied the permission, the sensor was unavailable, or the browser has no
 * geolocation API at all), so the caller branches on the user-visible toast copy (a
 * request-permissions hint, or an unavailable note) without driving a separate state machine. The
 * map client never throws this: a denied permission is a resolved result, not a rejection.
 */
export type GeolocateResult =
  | { ok: true }
  | { ok: false; reason: "denied" | "no_api" | "unavailable" };

/**
 * WaypointCursorOptions is the glyph set and canvas size the visible waypoint cursor is drawn with,
 * supplied by the host rather than bundled.
 *
 * The glyph markup belongs to whoever licensed it, so a map client cannot ship a table of path
 * data: it draws whatever an `IconProvider` gives it. `size` travels with the provider because it
 * has to equal the marker sprite's own size for the cursor to read as a preview of the marker the
 * next click lands, and only the host knows that. It is a finite number of CSS pixels above 6,
 * twice the inset of the cursor's ring, and an engine handed any other refuses it by name.
 *
 * Derived from the published cursor input by picking exactly the two fields the host supplies,
 * rather than restated. A second declaration would compile, and would stop matching the day the
 * published shape changed either one.
 */
export type WaypointCursorOptions = Pick<WaypointCursorInput, "provider" | "size">;

/**
 * VideoSeam is the recording subsystem, injected into a map client rather than owned by it. It
 * orchestrates one preview or record flight: the camera snapshot and restore, the abort-signal
 * lifecycle, the frame capture and encode, and the moving "you are here" dot the flight drives
 * along the route.
 *
 * It is a seam and not a field because recording is an optional capability with the heaviest
 * dependency behind it: a video encoder. A map that only draws a route should not carry a codec,
 * so the client takes the seam when a host supplies one and reports the recording methods
 * unsupported when it does not. The map is the whole of what the seam needs: it holds no
 * back-reference to the client.
 *
 * `warmPoses` is deliberately NOT here. It jumps the camera through a strided subset of the flight
 * and waits for tiles to settle, which is the map's own work, as useful before a recording as
 * before any scripted camera tour.
 */
export interface VideoSeam {
  /**
   * dispose aborts any in-flight run, restores the camera and the renderer clock, and drops the
   * focus marker. The client calls it first in its own dispose, ahead of the event engine
   * teardown that detaches the recorder's render listener.
   */
  dispose: () => void;
  /** previewPoses flies the camera along the poses live, encoding nothing. */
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
  /** recordPoses captures and encodes one frame per pose into a video. */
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
       * pitch included, so no warm pass runs.
       *
       * @default false
       */
      warmed?: boolean | undefined;
    },
  ) => Promise<VideoRecordingResult>;
  /** setVideoFocusMarker drops, or with null clears, the moving "you are here" dot. */
  setVideoFocusMarker: (lngLat: [number, number] | null) => void;
}

/**
 * MapClient is the platform-agnostic command surface each renderer's client implements
 * (`MapLibreClient` on the web, a native renderer's own client elsewhere). The tool bus issues
 * these commands, and the client translates them to the underlying SDK. Render-free: no platform
 * type leaks through this interface.
 */
export interface MapClient {
  /**
   * addTileSources adds vector and raster tile sources (from the GET /v1/tile-layers manifest) and
   * their layers to the map. `zoom_min` and `zoom_max` map onto the source's and the layers'
   * `minzoom` and `maxzoom`. Restating a source unchanged is a no-op, so a caller may declare the
   * manifest on every render; restating one whose content CHANGED under the same id redraws it
   * from the incoming manifest. Tile-request auth is wired separately, at map construction (the
   * request transform), not per source.
   */
  addTileSources: (sources: TileSchema.TileSource[]) => void;
  /**
   * setCategoryOverlay draws the one active category overlay from the GET /v1/tile-layers manifest,
   * replacing whichever was drawn before; `null` clears it.
   *
   * Category overlays are exclusive by contract (slope, snow depth and avalanche risk each repaint
   * the same ground), which is why this is a `set` against one slot rather than an `add` against a
   * bucket. The camera eases into the sources' zoom window on the way in, so an overlay whose tiles
   * only paint above (or below) the current zoom never reads as "I picked it but nothing appeared".
   *
   * Distinct from {@link addTileSources}, which takes a bare source list and carries the studio's
   * own itinerary and zone cartography. An overlay has neither, so it rides the slot instead: the
   * slot replaces rather than accumulates, and it survives a base-map switch on its own.
   */
  setCategoryOverlay: (overlay: Overlay | null) => void;
  /**
   * addEnrichmentOverlay stacks one enrichment overlay on top of whatever is already drawn, keyed
   * on the overlay's own slug.
   *
   * `add`, not `set`, because enrichments compose: hillshade under a slope overlay under a route is
   * the ordinary case, so each holds its own slot and a second never disturbs the first. Adding a
   * slug already drawn restates it rather than stacking a second copy. The camera eases into the
   * sources' zoom window exactly as {@link setCategoryOverlay} does.
   */
  addEnrichmentOverlay: (overlay: Overlay) => void;
  /**
   * removeEnrichmentOverlay removes the enrichment drawn for `slug`, leaving every other enrichment
   * and the category overlay untouched. A slug holding nothing is a no-op.
   */
  removeEnrichmentOverlay: (slug: string) => void;
  /**
   * setTileLayerVisibility shows or hides one tile layer already added, by id: the per-layer toggle
   * the POI overlay menu drives (a POI group maps to one or more manifest layer ids). The desired
   * value is intent rather than a paint: it outlives the layer, and every redraw bakes it into the
   * layer's layout, so a hidden layer stays hidden across a base-map switch. It is recorded just the
   * same against a layer that is not on the map yet, which is how a category toggled before its
   * source arrives is born hidden.
   */
  setTileLayerVisibility: (layerId: string, visible: boolean) => void;
  /**
   * applyCursor sets the map's cursor to the given CSS value, unless a cursor lock is held: then
   * the locked cursor stays, and the requested value is only remembered as the base to restore when
   * the lock releases. It is the single cursor-write seam: the layer hover handlers (a pointer over
   * a clickable feature, cleared to "" on leave) call it, so a hover firing its leave during an edit
   * cannot wipe the edit's pinned cursor. An empty string resets to the default cursor.
   */
  applyCursor: (cursor: string) => void;
  /**
   * applySegmentDraft replaces the editing feature's geometry with the given draft and pins the
   * start again to the new head: the swap an undo or redo restore performs (restoring a known-good
   * geometry rather than an incremental edit). It is a programmatic write, so the change it
   * triggers is flagged programmatic through `onSegmentDraftChange`. A subscriber records its own
   * interactive edits in history but must not record this replay again, or an undo would itself
   * push a history entry and the stack could never unwind. In directions mode the engine routes the
   * restored vias again internally. `vias` are the editable handle coordinates in the active mode
   * (directions vias, or freehand vertices). A no-op when no segment edit is active.
   *
   * A freehand edit draws each via as its longitude and latitude alone, at nine decimals, so a
   * third ordinate and a tenth decimal are dropped and `getSegmentDraft` answers the line as drawn.
   * On a freehand edit that has drawn nothing yet, the draft is the line's first and is seeded.
   *
   * @throws {MountayaElementsError} From a freehand edit, when its drawing library refuses the
   *   line (a longitude past 180, a number that is not finite). Nothing is written and the draft
   *   stays as it was.
   */
  applySegmentDraft: (vias: Position[]) => void;
  /**
   * applyWaypointDraft writes a new draft snapshot (position, icon and color) onto the active
   * waypoint engine's rendered marker. It is a programmatic write: the change does NOT fire
   * `onWaypointDraftChange` (the seam carries interactive clicks only), so the store's undo and
   * redo can paint the engine again without looping its own restore back through the change
   * subscribers. A no-op when no waypoint edit is active.
   */
  applyWaypointDraft: (snapshot: WaypointDraftSnapshot) => void;
  /**
   * clearWaypointDraft takes the active waypoint engine's dropped marker off the map, for an undo
   * back past a create's first placement: the store's draft holds no position, and the map shows
   * none either. The engine stays armed, so the next click places again. A programmatic write,
   * like {@link applyWaypointDraft}: it fires no `onWaypointDraftChange`. A no-op when no waypoint
   * edit is active or nothing is placed.
   */
  clearWaypointDraft: () => void;
  /**
   * reseedWaypointEdit moves the armed waypoint engine's rendered marker to a new coordinate,
   * keeping its current icon and color.
   *
   * It is the agent-iteration seam. The co-pilot proposing a new position for a waypoint whose edit
   * session is already open must move the live marker, but the waypoint editing hook keys its
   * arming effect on the session IDENTITY (the waypoint id and the mode) and deliberately holds the
   * seed OUT of its dependencies, since folding the live draft in would rebuild the engine
   * mid-drag. So a second begin with a new position never arms the engine again, and this seam
   * seeds the position directly instead.
   *
   * It is a programmatic write: it does NOT fire `onWaypointDraftChange`, so it never loops back
   * through the placement subscribers, mirroring {@link applyWaypointDraft}. A no-op when no
   * waypoint edit is active or no placement has landed yet (nothing to move). The first proposal
   * needs no seeding, because the hook arms the engine from the fresh session, so only an
   * iteration on a session already open calls it.
   */
  reseedWaypointEdit: (lngLat: [number, number]) => void;
  /**
   * beginSegmentEdit starts an editable segment, building the engine for its mode (the directions
   * SDK for vias, TerraDraw for a freehand line). It draws the seeded handles in the segment color
   * with the start pinned to `pinnedStart`, hides the segment's tile copy so the editable copy is
   * the only one on screen, and locks the map for the edit. The editable feature is keyed on the
   * segment id, so its draft maps straight back to the store. A directions edit routes through the
   * injected `routeFn`; edits flow out through `onSegmentDraftChange`.
   *
   * The lock has two halves: drag-pan is disabled, so a drag reshapes the line rather than panning,
   * and a base-map switch is refused, so a terrain swap cannot wipe the editable feature.
   * `endSegmentEdit` tears the engine down, restores the tile copy and releases both. Calling this
   * while another segment edit is active replaces that edit: the active engine is disposed before
   * the next is built, so at most one engine is ever attached. Mutual exclusion across waypoint
   * edits is enforced one level up, at the tool layer.
   *
   * A `directions` seed whose first or last via stands further from its pin than the backend's
   * tolerance opens with the pin in its place; a freehand seed of two vias or more must start at
   * `pinnedStart` and end at `pinnedEnd`.
   *
   * What the engine refuses is read first, a call that repeats the edit that stands included.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine, as `MapLibreViewClient`
   *   does; when a `directions` edit states no `routeFn` or no `activitySlug`; when a pin or a seed
   *   via is a position no map can place (named as `seedVias[i]`), or `seedVias` is no list; when
   *   a freehand seed disagrees with its pins; or when `color` is neither `#rrggbb` nor `#rgb`.
   *   Each is read before anything changes: no edit is started, the map is not locked, and an edit
   *   the call would have replaced stays open.
   */
  beginSegmentEdit: (options: SegmentEditOptions) => void;
  /**
   * beginWaypointEdit starts an editable waypoint, building the engine for its mode (a TerraDraw
   * point drop, or a POI pick that subscribes to map clicks and queries POIs). The shared draft
   * marker paints the active draft in the session's icon and color; an `update` session seeds the
   * marker at the saved coordinate, and a `create` session shows nothing until the first click
   * lands. The waypoint engine fires `onWaypointDraftChange` on every click that produces a draft
   * change.
   *
   * It refuses a base-map switch for the duration of the edit, so a terrain swap cannot wipe the
   * editable marker (released by `endWaypointEdit`), but leaves drag-pan enabled so the user can
   * roam the map to a fresh POI or drop spot. Calling it while another waypoint edit is active
   * replaces that edit: the active engine is disposed before the next is built, so at most one
   * waypoint engine is ever attached. Idempotent for an unchanged `(waypointId, mode)`: calling it
   * again leaves the engine in place, once what the engine refuses has been read, as on a first
   * call. Mutual exclusion across segment edits is enforced one level up, at the tool layer.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine, as `MapLibreViewClient`
   *   does, or when `initialLngLat` is a position no map can place. Both are read before anything
   *   changes: no edit is started, the map is not locked, and an edit the call would have replaced
   *   stays open.
   */
  beginWaypointEdit: (options: WaypointEditOptions) => void;
  /**
   * beginPointPick arms a generic point pick: while armed, each left click on the map emits the
   * clicked `[lng, lat]` through `onPointPickChange`. `target` names what the coordinate stands for
   * (a route endpoint, or a segment's split point); the map engine itself is target-agnostic and
   * only captures clicks. The cursor and tooltip the user sees are mounted on the application's
   * side by the shared edit-engine driver, exactly as the segment family's are.
   *
   * Each click the pick captures is taken: `onFeatureClick` reports none of them, so a click aimed
   * at a line because the point is on it does not also select the feature under it. `onMapClick`
   * still hears every click.
   *
   * It refuses a base-map switch for the duration of the pick, so a terrain swap cannot interrupt
   * it (released by `endPointPick`), but leaves drag-pan enabled so the user can roam the map to the
   * target before clicking. Calling it while a pick is already armed replaces it (the active engine
   * is disposed before the next is built, so at most one is ever armed). Mutual exclusion against
   * segment and waypoint edits is enforced one level up, at the tool layer. The pick renders
   * nothing of its own: start and end pins paint through `setItineraryPreview`.
   */
  beginPointPick: (options: PointPickOptions) => void;
  /**
   * beginZoneEdit starts an editable zone, building the TerraDraw zone engine for its mode. It arms
   * the matching draw mode (circle, polygon, sector, sensor or freehand) alongside TerraDraw's
   * select mode, draws any seeded shape in the level color, and locks the map for the edit (a
   * base-map switch is refused, so a terrain swap cannot wipe the editable feature). The editable
   * feature is keyed on the zone id, so its draft maps straight back to the store; edits flow out
   * through `onZoneDraftChange`.
   *
   * It also suppresses the edited zone's persisted tile copy, filtering the feature whose `id`
   * property is the zone id out of the zone geometry layers, so the saved copy does not paint
   * underneath the live editable feature. That is the dual-render guard `beginSegmentEdit` applies,
   * here a filter (the reshape replaces the zone) rather than a paint dim.
   *
   * The "+" create cursor (`ZONE_CREATE_CURSOR`) is locked one level up by the zone editing hook
   * for the duration, so a click reads as "draw the zone" rather than the default grab. That is
   * the split the segment edit uses: the client raises the terrain block and hides the tile copy
   * here, and the hook locks the cursor. `endZoneEdit` tears the engine down, restores the tile
   * copy and lowers the terrain block. Calling this while another zone edit is active replaces
   * that edit: the active engine is disposed before the next is built, so at most one zone engine
   * is ever attached. Mutual exclusion against segment and waypoint edits (one authoring surface
   * owns the engine at a time) is enforced one level up, at the tool layer.
   *
   * What the engine refuses is read first, a call that repeats the edit that stands included. A
   * call for the zone that stands, in the same mode, keeps its engine and draws it in the colour
   * the call states. A call under a new id, in the same mode and with a seed equal to the drawn
   * shape (the first save of a new zone), keeps the engine under the new id and draws it in the
   * colour the call states.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine, as `MapLibreViewClient`
   *   does; when the seed is not a Polygon of one ring with no hole, or holds no coordinates; or
   *   when `color` is neither `#rrggbb` nor `#rgb`. Each is read before anything changes: no edit
   *   is started, the map is not locked, and an edit the call would have replaced stays open. When
   *   the drawing library refuses a seed past those (an open ring, longitudes more than half a turn
   *   apart), no edit is started and an edit the call would have replaced has ended. A zone astride
   *   the antimeridian is one continuous ring, its longitudes running past 180 or below -180, and
   *   it is drawn and answered as that ring.
   */
  beginZoneEdit: (options: ZoneEditOptions) => void;
  /**
   * beginBoundaryEdit starts an editable boundary box: it arms TerraDraw's rectangle mode alongside
   * its select mode, draws any seeded box in the given color, and locks the map for the edit (a
   * base-map switch is refused, so a terrain swap cannot wipe the editable feature). Exactly one box
   * exists at a time (drawing a second replaces the first), and every change flows out through
   * `onBoundaryDraftChange`.
   *
   * Unlike the zone family this seam owns its own create cursor: a boundary is edited in a
   * self-contained surface with no hook layer above it to lock one. It is also deliberately
   * narrower, with no per-level restyle, because a boundary carries no level.
   *
   * Calling it while another boundary edit is active replaces that edit; the active engine is
   * disposed before the next is built, so at most one is ever attached. What the engine refuses
   * is read first, a call that repeats the edit that stands included.
   *
   * @throws {MountayaElementsError} When the client holds no edit engine, as `MapLibreViewClient`
   *   does, or when `color` is neither `#rrggbb` nor `#rgb`, both read before the open boundary
   *   edit ends, which then stays open; or when the drawing library refuses the seeded box, one
   *   that holds `NaN`, after an edit the call would have replaced has ended. No edit is started
   *   and the map is not locked.
   */
  beginBoundaryEdit: (options: BoundaryEditOptions) => void;
  /**
   * endBoundaryEdit tears down the active boundary edit, disposing the engine (its rendered layers,
   * sources and library-internal listeners, and the cursor lock it holds) and lowering the
   * base-map-switch block, even on a defensive call when no engine is active.
   */
  endBoundaryEdit: () => void;
  /**
   * applyBoundaryDraft replaces the editing feature with the given box, in canonical form. A box
   * that crosses the antimeridian is drawn up to the line from the side of its west edge, and one
   * whose west edge is on the line is drawn whole from -180. The change it triggers carries the box
   * as drawn and is flagged programmatic through `onBoundaryDraftChange`, so a subscriber skips its
   * own echo unless it gave a box across the line. Each corner is drawn at nine decimals, so
   * `getBoundaryDraft` answers the box as drawn. On an edit that has drawn nothing yet, the box is
   * the edit's first and is seeded and selected. A no-op when no boundary edit is active.
   *
   * @throws {MountayaElementsError} When the drawing library refuses the box, one that holds `NaN`.
   *   Nothing is written and the draft stays as it was.
   */
  applyBoundaryDraft: (bbox: BoundingBox) => void;
  /**
   * clearBoundaryDraft removes the drawn box and arms the draw mode again, so the surface returns to
   * its empty "drag to draw" state. It is how a resize by redrawing starts, and it emits a draft with
   * a null bbox so the consumer's confirm disables again.
   */
  clearBoundaryDraft: () => void;
  /**
   * getBoundaryDraft returns the drawn box, or null before the first draw and after a clear. Read
   * for a persist that must not depend on having observed every change.
   */
  getBoundaryDraft: () => BoundingBox | null;
  /** isBoundaryEditing reports whether a boundary edit is currently armed. */
  isBoundaryEditing: () => boolean;
  /**
   * onBoundaryDraftChange subscribes to every change to the active boundary edit: the draw, the
   * corner resizes, the whole-box moves and the clears. Returns an unsubscribe. Subscribing before
   * `beginBoundaryEdit` is valid: the client fans changes out to whoever is listening when they
   * happen.
   */
  onBoundaryDraftChange: (cb: (draft: BoundaryDraft) => void) => () => void;
  /**
   * endZoneEdit tears down the active zone edit: it disposes the engine (its rendered layers,
   * sources and library-internal listeners, and any cursor override it pushed), restores the
   * edited zone's suppressed tile copy (dropping the exclusion filter, so the persisted geometry
   * paints again), and lowers the base-map-switch block the edit held, even on a defensive call
   * when no engine is active. A no-op beyond that release when no zone edit is active. After it no
   * zone engine is attached and the saved zone paints again; the hook releases the cursor lock.
   *
   * It runs before the edit teardown's tile refetch (`editCancel` and the cross-family teardown
   * call `refreshZoneTiles` right after this), so a reshape saved during the still-armed edit
   * paints again against a layer whose suppression filter is already back to the manifest base.
   */
  endZoneEdit: () => void;
  /**
   * applyZoneDraft replaces the editing feature's geometry with the given draft shape: the swap an
   * undo or redo restore performs. It is a programmatic write, so the change it triggers is
   * flagged programmatic through `onZoneDraftChange`. A subscriber records its own interactive
   * edits but must not record this replay again, or an undo would itself push a history entry and
   * the stack could never unwind. A no-op when no zone edit is active, or when the geometry is not
   * a Polygon (the shape every zone mode draws).
   *
   * The shape is drawn with each position as its longitude and latitude alone, at nine decimals,
   * so a third ordinate and a tenth decimal are dropped and `getZoneDraft` answers the shape as
   * drawn. On an edit that has drawn nothing yet (a create), the shape is the zone's first and is
   * seeded and selected.
   *
   * @throws {MountayaElementsError} When the drawing library refuses the shape (a hole,
   *   longitudes more than half a turn apart, a number that is not finite). Nothing is written
   *   and the draft stays as it was. A zone astride the antimeridian is one continuous ring, its
   *   longitudes running past 180 or below -180, and it is drawn and answered as that ring.
   */
  applyZoneDraft: (geometry: Polygon) => void;
  /**
   * getZoneDraft returns the editing feature's current drawn shape and mode, or null when no zone
   * edit is active or no shape has been drawn yet. A caller reads it to snapshot the draft for the
   * history stack, or to build the geometry to persist.
   */
  getZoneDraft: () => ZoneDraft | null;
  /**
   * isZoneEditing reports whether a zone edit is currently armed on the client. With no argument
   * it returns true while ANY zone engine is attached; with a `zoneId` it narrows the answer to
   * whether the engine targets that specific id. It mirrors `isSegmentEditing` and
   * `isWaypointEditing`, so callers read the three authoring families through one shape.
   */
  isZoneEditing: (zoneId?: string) => boolean;
  /**
   * setZoneDraftStyle recolors the active zone edit live (the engine's drawn area or line, and its
   * handles) to the given level color. The zone's tile copy is hidden during the edit, so the
   * editable render cannot rely on a tile refresh to pick up a recolor; this is the seam a mid-edit
   * level change drives. A no-op when no zone edit is active, and when the colour is the one
   * already drawn.
   */
  setZoneDraftStyle: (style: { color: string }) => void;
  /**
   * onZoneDraftChange subscribes to every change to the active zone edit's geometry, emitting the
   * current draft (the drawn shape and mode) with a flag telling an interactive edit (a draw, a
   * vertex drag) from a programmatic write (`applyZoneDraft`, an undo or redo restore). A
   * subscriber records an interactive change in history and skips its own programmatic echo, so an
   * applied draft does not loop back into the history.
   *
   * A drag reaches it as `live` frames, one per pointer frame, closed by one `settled` draft when
   * the pointer lets go (see `DraftPhase`), so a subscriber previews the frames and records the
   * settled draft: one history step per gesture.
   *
   * Returns an unsubscribe. The subscription outlives individual edits and engine swaps (the
   * `MapLibreClient` owns the registry, not the per-edit engine), so a caller subscribes once and
   * unsubscribes when it stops editing entirely. The name parallels `onSegmentDraftChange`, so the
   * authoring families read through one shape.
   */
  onZoneDraftChange: (cb: (draft: ZoneDraft) => void) => () => void;
  /**
   * setZoneTimeReference sets the epoch, in seconds, the zone tile layers evaluate their
   * time-bound styling against: "now". MapLibre expressions cannot read the wall clock, so the
   * renderer injects this value as a literal into the opacity and clock-symbol-visibility
   * expressions: a zone whose `[start_at, end_at]` window does not contain the reference paints
   * dimmed with a clock glyph, and an in-window (or unbounded) zone paints normally.
   *
   * The studio writes it as each clock minute turns, and on a camera move once the minute has
   * turned, so the styling tracks real time while the tiles stay cached (a paint-property write,
   * never a per-feature state or a tile refetch). The last reference is remembered and asserted
   * again after a base-map switch replays the zone layers. A no-op when no zone tile layers are
   * mounted.
   */
  setZoneTimeReference: (epochSeconds: number) => void;
  /**
   * ensureOverlayInZoomRange eases the camera's zoom into the overlay's `[minzoom, maxzoom]` range
   * when the current zoom falls outside it. A pure helper with no state: it reads the current
   * zoom, compares it against the overlay's range, and when needed eases to the nearest in-range
   * value over a short animation, so an overlay turned on at the wrong zoom paints something
   * visible right away. A no-op when the current zoom is already in range.
   */
  ensureOverlayInZoomRange: (overlay: OverlayZoomRange) => void;
  /**
   * endSegmentEdit tears down the active segment edit, disposing the engine (its rendered layers,
   * sources and library-internal listeners) and restoring the segment's hidden tile copy, and
   * releases both locks the edit held: it enables drag-pan again and lowers the base-map-switch
   * block. It releases them even on a defensive call when no engine is active, so an end always
   * lands the locks down. A no-op beyond that release when no segment edit is active. After it the
   * tile render is the only copy on screen and no engine is attached.
   */
  endSegmentEdit: () => void;
  /**
   * endWaypointEdit tears down the active waypoint edit, disposing the engine (its marker source and
   * layer, and any TerraDraw instance it owns), and lowers the base-map-switch block the edit held,
   * even on a defensive call when no engine is active. A no-op beyond that release when no waypoint
   * edit is active. After it no waypoint engine is attached.
   */
  endWaypointEdit: () => void;
  /**
   * endPointPick tears down the active point pick, disposing the engine (its click subscription),
   * and lowers the base-map-switch block the pick held, even on a defensive call when no pick is
   * armed. A no-op beyond that release when none is armed. After it no point-pick engine is
   * attached.
   */
  endPointPick: () => void;
  /**
   * applyCamera applies a partial view (center, zoom, bearing, pitch, or any of them), leaving each
   * omitted channel at its present value. It is the embed's default-view seam: a publisher captures
   * the full anchor (center, zoom, bearing and pitch) and this applies every channel they set.
   *
   * When `center` is present the camera JUMPS to the whole view at once, with no animation: the
   * captured anchor is the framing, so there is no fit-then-pan two-step. When `center` is absent it
   * EASES only the named angle and zoom on the current center (a tilt, rotation or zoom overlay),
   * matching `fitBounds`' easing. A view with no channels set is a no-op.
   */
  applyCamera: (view: CameraPose) => void;
  /**
   * fitBounds eases the camera to frame a `[west, south, east, north]` box.
   *
   * `padding` is an optional inset, in CSS pixels, kept between the box and the viewport edges:
   * a single number for all four sides, or a per-edge object the embed uses to reserve extra room
   * at the bottom for the docked elevation panel. `maxZoom` is an optional ceiling on the zoom the
   * fit may reach, so a short route frames with surrounding context instead of zooming to street
   * level. `animate` defaults to the renderer's animated ease; the embed's cold-load framing passes
   * false, so the FIRST painted frame jumps straight to the route (no visible pan) under its loading
   * cover and the reveal costs no latency. Any of them may be omitted; with all omitted the camera
   * eases to the bare box under the zoom window's ceiling.
   *
   * The camera lands where the contract's fit computes it, as `cameraForBounds` of
   * `@mountaya/elements/camera` answers it for the canvas and the zoom window the map holds, and
   * as a map's own `fitBounds` lands it. A box whose west edge lies east of its east edge is read
   * across the antimeridian. A padding that leaves the canvas no room moves nothing, and so does a
   * box with an edge that is no number, where a map's own `fitBounds` refuses it.
   */
  fitBounds: (
    bounds: BoundingBox,
    padding?: FitBoundsPadding,
    maxZoom?: number,
    animate?: boolean,
  ) => void;
  /**
   * cameraForBounds resolves the camera a `fitBounds` with the SAME inputs would land on (the
   * center and zoom that frame a `[west, south, east, north]` box under the given padding and zoom
   * ceiling) WITHOUT moving the map. It mirrors `fitBounds`' arguments, and either the padding or
   * the ceiling may be omitted.
   *
   * The camera is held under the zoom window's ceiling and not by its floor: a box past the floor
   * answers the zoom it fits at, and a `fitBounds` of it lands on this camera once the floor stands
   * at or under that zoom. The embed reads the resolved zoom to lower its pan floor to it, so the
   * initial framing is never clamped above the route's fit zoom in a short viewport (a 480 px
   * preview with a heavy bottom inset). Returns null when the padding leaves the canvas no room to
   * frame the box in, and for a box with an edge that is no number, so the caller falls back to its
   * unrelaxed default.
   */
  cameraForBounds: (
    bounds: BoundingBox,
    padding?: FitBoundsPadding,
    maxZoom?: number,
  ) => MapViewport | null;
  /**
   * hadInitialViewHash reports whether the map was CONSTRUCTED with a MapLibre `#view` hash on the
   * URL: a genuine publisher default view, captured before the map writes its own `#view` on the
   * first move.
   *
   * It is the signal the embed reads to decide whether to frame the route. A preview (whose source
   * carries no `#view`) reports false and always frames, while a published embed that pasted a
   * captured view reports true and defers to it, whatever the live hash a read of
   * `window.location.hash` would see after the map wrote its own or a remount polluted it. A surface
   * not bound to the hash never owns `#view`, so it reports false.
   */
  hadInitialViewHash: () => boolean;
  /**
   * prewarmTerrain frames the given bounds, padded generously so the camera eye and its sightline
   * samples (which sit well outside the route) fall inside loaded coverage, and resolves once the
   * DEM tiles for the route and its surroundings are loaded and painted. The video pipeline awaits
   * it before resolving a flight, so the clearance pass's terrain reads (`sampleTerrainElevation`)
   * hit warm tiles rather than null. Best-effort: it resolves even when no DEM is configured (the
   * sampler then returns null and the clearance pass does nothing), so a caller never stalls
   * waiting for terrain that will not arrive.
   *
   * The box is padded by its own span on each side, with a floor for a short route. It is read in
   * canonical form (`normalizeBoundingBox`): a box across the antimeridian runs past 180 and is
   * padded by its width across the line, and the padded box is held inside the latitudes the
   * renderer frames, so a route that ends near a pole is warmed and never refused. A box with an
   * edge at no finite coordinate frames nothing, and the call still resolves.
   */
  prewarmTerrain: (bounds: BoundingBox) => Promise<void>;
  /**
   * warmPoses jumps the camera through a STRIDED subset of the given flight poses, awaiting tile
   * readiness at each stop, so the flight-zoom basemap, itinerary vector and DEM tiles the record
   * (and the clearance sampler) needs are loaded and resident before the capture loop runs.
   *
   * `prewarmTerrain` warms only the whole-route fit zoom, while the flight records at a much closer
   * zoom whose tiles were never requested; this visits the actual flight viewports, so no frame
   * captures empty or black tiles for a zoom that was never warmed. It strides the poses (every Nth,
   * capped so a long route warms a bounded number of viewports) and at each stop waits for the
   * renderer to settle (the idle seam `waitForRender` uses), bounded per stop so a stalled tile
   * fetch cannot hang the warm pass.
   *
   * Pair it with a generous map tile cache, so the warmed tiles stay resident through the flight
   * rather than being evicted. The video pipeline calls it both before resolving the DEM-aware
   * camera track (so the clearance sampler reads warm flight-zoom DEM) and before the record or
   * preview flight. It honors `signal`: an abort stops the warm pass at the next stop and resolves.
   * It never rejects: a best-effort warm that cannot complete still resolves, so the caller
   * proceeds to the flight.
   */
  warmPoses: (poses: readonly RecordingCamera[], signal?: AbortSignal) => Promise<void>;
  /**
   * sampleTerrainElevation reads the DEM elevation, in meters, at the given `[lng, lat]` through
   * the always-on 3D terrain, or null when terrain is not loaded there (off coverage, or no DEM
   * configured). It is the render-free readout the camera clearance pass samples to keep the flight
   * above the surrounding terrain; unlike `sampleOverlayAt` it returns the bare elevation with no
   * slope or aspect, since the clearance maths needs only the height. Pair it with `prewarmTerrain`,
   * so the tiles it reads are loaded before the sampling runs.
   */
  sampleTerrainElevation: (lngLat: [number, number]) => number | null;
  /**
   * isSegmentEditing reports whether a segment edit is currently armed on the client. With no
   * argument it returns true while ANY segment engine is attached; with a `segmentId` it narrows the
   * answer to whether the engine targets that specific id.
   */
  isSegmentEditing: (segmentId?: string) => boolean;
  /**
   * isWaypointEditing reports whether a waypoint edit is currently armed on the client. With no
   * argument it returns true while ANY waypoint engine is attached; with a `waypointId` it narrows
   * the answer to whether the engine targets that specific id. It mirrors `isSegmentEditing`, so
   * callers read the two families through one shape.
   */
  isWaypointEditing: (waypointId?: string) => boolean;
  /**
   * getSegmentDraft returns the editing feature's current handle coordinates (the directions vias,
   * or the freehand vertices), or null when no segment edit is active. A caller reads it to
   * snapshot the draft for the history stack, or to build the geometry to persist.
   */
  getSegmentDraft: () => Position[] | null;
  /**
   * getWaypointDraft returns the active waypoint engine's current draft snapshot (position, icon
   * and color), or null when no waypoint edit is active or no draft has landed yet.
   */
  getWaypointDraft: () => WaypointDraftSnapshot | null;
  /** getViewport returns the map's current center and zoom. */
  getViewport: () => MapViewport;
  /**
   * getBearing returns the map's current bearing in degrees (0 is north, clockwise). It is the
   * synchronous companion to `getViewport` for the one reader, the studio snapshot, that needs the
   * rotation beside the center and zoom. `getViewport` is a center and zoom pair for its many
   * callers, and the continuous bearing readout rides `onViewportChange`.
   */
  getBearing: () => number;
  /**
   * getCameraPose returns the map's full current camera state (center, zoom, pitch and bearing) as
   * a render-free {@link RecordingCamera}. It is the snapshot a recording session captures before a
   * flight, so the view from before the run is restored afterwards, and the seed a wizard reads to
   * frame its dedicated map. It completes the synchronous camera readout beside `getViewport` and
   * `getBearing` for the one caller, the video pipeline, that needs every channel at once.
   */
  getCameraPose: () => RecordingCamera;
  /**
   * jumpToPose snaps the camera to a full pose (center, zoom, pitch and bearing) with no animation.
   * It is the synchronous companion to the preview and record flights for a one-off seek: where
   * `previewPoses` and `recordPoses` step a whole pose array over time, this lands the camera on a
   * single pose at once, so a scrubbed preview frame matches the pitch and bearing it would play or
   * record at that fraction rather than flattening to a plain center and zoom move.
   */
  jumpToPose: (pose: RecordingCamera) => void;
  /**
   * previewPoses flies the camera along the given fully resolved poses on THIS map, with no frame
   * capture: the live rehearsal of a recording. It steps the poses over the plan's wall-clock
   * duration on an animation-frame loop, reporting progress through `onProgress` (the `recording`
   * phase, a fraction from 0 to 1), and restores the camera from before the preview on completion
   * or abort. It honors `options.signal`: an abort stops the loop at the next frame, restores the
   * camera and resolves, so a cancelled preview is a clean resolve and never a thrown error. A
   * preview that finishes resolves too, and so does one asked of a map with no recorder, which
   * does not fly. It rejects in one case: a throw inside a frame (of the map, of the marker or of
   * `onProgress`) rejects with what was thrown, once the camera is restored and the dot is
   * cleared. So a caller that must settle its own state awaits it in a `try` with a `finally`.
   * The map does no track maths; the poses arrive resolved.
   *
   * `options.markers`, when supplied, are the per-frame route-marker positions aligned to the poses
   * (marker i for pose i): the map sets the moving "you are here" dot to each on its frame and
   * clears it when the flight settles, so the dot tracks the trail. `options.planDurationMs` is the
   * plan's wall-clock length (the base duration plus every hold): the rehearsal plays for that long
   * and dwells on holds, so the preview matches the recording's speed rather than racing the
   * fixed-cadence grid. The pose count alone undercounts the holds (they extend the wall-clock time
   * the frames span, not their number), so the duration is threaded from the caller that resolved
   * the plan. `options.focusGlyphUrl`, when set, is the activity silhouette the moving dot masks
   * over its white disc, so the preview marker carries the itinerary's activity; absent, the dot
   * renders as a plain disc.
   */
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
  /**
   * recordPoses captures and encodes the given fully resolved poses into a video, one frame per
   * pose, on THIS map. It asserts the map was built with `preserveDrawingBuffer` (the WebGL back
   * buffer must survive the present step for a per-frame read), freezes the renderer clock, and
   * for each pose sets the virtual clock, jumps the camera, awaits the render, reads the back
   * buffer, composites the watermark and encodes the frame, checking `options.signal` between
   * frames so an abort leaves the loop. It reports progress through `onProgress` (preparing, then
   * recording, then encoding) and resolves to a `VideoRecordingResult`: the encoded blob and its
   * extension; a cancelled result when aborted; a cancelled result with `reason: "unavailable"`
   * for a run that could not start, a map with no recorder among them; or, when the recording
   * fails, no blob, `cancelled: false` and the `error` it stopped on. A result with no blob names
   * the extension its output's container resolves to: `mp4`, or `webm` for each WebM output. The camera and the
   * renderer clock are restored on finish, abort or failure. It NEVER rejects: a capture failure, a missing
   * `mediabunny` or a cancellation resolves to a structured result. `output` is the render-free
   * encoder configuration the recording targets.
   *
   * `options.markers`, when supplied, are the per-frame route-marker positions aligned to the poses
   * (marker i for pose i): the map sets the moving "you are here" dot to each before capturing its
   * frame and clears it on every exit path, so the dot is captured moving along the trail.
   * `options.profile`, when supplied, is the live profile overlay's recording input (the per-frame
   * samples, the design and the video-scoped format): the recorder composites the chosen design's
   * data band onto each captured frame, so a recording matches the live preview overlay frame for
   * frame. Absent, no overlay is composited and the run is byte for byte the run without one.
   * `options.focusGlyphUrl`, when set, is the activity silhouette the recorder tints and stamps on
   * the moving dot each frame, so the recorded marker matches the preview's; absent, the dot is a
   * plain disc. Whether the frames carry the Mountaya watermark is the map's organization's to
   * answer, as `MountayaMap.loadOrganization` reads it: no option takes the mark off. It governs
   * the MARK only: tile attribution is a licence obligation of the sources the map draws, the
   * renderer composites it, and no organization removes it.
   */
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
       * pitch included, so no warm pass runs.
       *
       * @default false
       */
      warmed?: boolean | undefined;
    },
  ) => Promise<VideoRecordingResult>;
  /**
   * tryGeolocate centers the map on the device location (framing the accuracy radius) when a fix
   * lands, and reports the outcome through a structured `GeolocateResult`, so a caller branches on
   * the failure reason without driving a separate state machine: `denied` for a refused permission,
   * `unavailable` for an unreachable sensor or a timeout, `no_api` for an environment without a
   * geolocation API. It never rejects: every failure mode resolves to `{ ok: false, reason }`, so
   * the studio stays usable without a fix.
   */
  tryGeolocate: () => Promise<GeolocateResult>;
  /**
   * lockCursor pins the given CSS cursor on the map for the duration of an edit (a larger blue cross
   * while adding the next point, a "+" while hovering the line to insert one). While locked,
   * `applyCursor` only records its value as the base, so the layer hover handlers cannot clear the
   * pinned cursor when the pointer leaves a feature. The lock also sets a `data-cursor-lock`
   * attribute on the map container for CSS targeting, and survives the pointer leaving and entering
   * the canvas again. It takes any cursor string, because the editor decides the specific edit
   * cursor, not the map. A second lock overrides the first; `unlockCursor` releases it.
   */
  lockCursor: (cursor: string) => void;
  /**
   * onMapClick subscribes to left clicks on the map canvas, emitting the `[lng, lat]` the click
   * landed at. It fires for every click, whatever layers are under the cursor; feature-scoped click
   * routing rides `onFeatureClick` instead. The waypoint-from-POI flow uses this unscoped seam: the
   * placement hook queries POIs at the clicked coordinate and dispatches a create when one resolves.
   * Returns an unsubscribe that detaches the listener. The listener survives a base-map switch (the
   * event engine holds it and attaches nothing again on a restyle) and is swept on dispose.
   *
   * The longitude is within [-180, 180], over a copy of the world too: a click on the meridian
   * at -170 reads -170 where the camera, panned across the antimeridian, counts it as 190.
   */
  onMapClick: (cb: (lngLat: [number, number]) => void) => () => void;
  /**
   * onFeatureClick subscribes to clicks on the features of the given layers, emitting a
   * platform-neutral `FeatureHit` (the feature's id and properties) for the topmost feature under
   * the click. It scopes the hit-test to those layer ids, so a click off all of them does not fire,
   * and a caller subscribes to the itinerary line and point layers and learns which segment or
   * waypoint was clicked without inspecting the renderer.
   *
   * One click calls back at most once per subscription, however many of its layers hold a feature
   * under the click: a waypoint that sits on its route reports the waypoint. A click another
   * listener took is not reported, as {@link MapClient.onContextMenu} states it, so the callback
   * runs a microtask after the click, in the same task. An armed point pick
   * ({@link MapClient.beginPointPick}) takes every click it captures.
   *
   * `options.accepts` narrows the subscription to some of its layers' features: the click
   * reports the topmost one it accepts, and a click on none of them does not fire.
   *
   * Returns an unsubscribe that detaches the listener. The listener survives a base-map switch
   * (the event engine holds it and attaches nothing again on a restyle) and is swept on dispose
   * even if a caller never unsubscribes. An empty list of layer ids is a subscription that does
   * nothing, and its unsubscribe does nothing either.
   */
  onFeatureClick: (
    layerIds: string[],
    cb: (hit: FeatureHit) => void,
    options?: FeatureSubscriptionOptions | undefined,
  ) => () => void;
  /**
   * onFeatureHover subscribes to the pointer entering and leaving the features of the given layers,
   * firing `onEnter` with the `FeatureHit` under the pointer and `onLeave` when it moves off them
   * or out of the map.
   *
   * The pointer is hit-tested at most once per animation frame, for every subscription at once,
   * and each one hears the topmost feature on its own layers: `onEnter` again on every hit-test
   * that still finds one, so a consumer acts on it idempotently, and a leave before the enters of
   * the same hit-test. The pointer cursor is set while any subscription has a feature and cleared
   * once none has, through the cursor seam, so an edit's pinned cursor lock is never wiped by a
   * hover.
   *
   * A subscription made while the pointer rests over the map is told what is under it on the next
   * frame, with no pointer move.
   *
   * `options.accepts` narrows the subscription to some of its layers' features: a feature it
   * refuses is read as no feature, so it fires no enter and sets no pointer cursor.
   *
   * Returns an unsubscribe that ends this subscription, and reports no leave to it. When the last
   * subscription ends with the pointer cursor set, the cursor is cleared one animation frame
   * later, unless a subscription is made before that frame: a caller that remakes its subscription
   * in one task keeps the cursor, with no flicker. Subscriptions survive a base-map switch and are
   * swept on dispose. An empty list of layer ids is a subscription that does nothing.
   */
  onFeatureHover: (
    layerIds: string[],
    handlers: FeatureHoverHandlers,
    options?: FeatureSubscriptionOptions | undefined,
  ) => () => void;
  /**
   * onContextMenu subscribes to right-clicks on the map, emitting the `[lng, lat]` under the cursor
   * and the container pixel it sits at. The browser's native context menu is suppressed for as
   * long as a subscription stands, so the studio's own popup takes its place. Returns an
   * unsubscribe that removes the listener. It mirrors `onViewportChange`: a discrete user gesture
   * surfaced through one subscription, so a human right-click and an agent-issued open share the
   * one context-menu path.
   *
   * A right-click another listener took is not reported. An edit that handles a right-click
   * itself (one on a handle of the line being edited) marks the renderer's event as prevented,
   * and the callback is skipped for it, whichever of the two listeners was attached first. The
   * callback therefore runs once the gesture has been dispatched to every listener: in the same
   * task, a microtask after the right-click.
   *
   * The longitude is within [-180, 180], over a copy of the world too, as
   * {@link MapClient.onMapClick} states it; the pixel is the one the pointer read.
   */
  onContextMenu: (cb: (event: MapContextMenuEvent) => void) => () => void;
  /**
   * onPointerMove subscribes to pointer moves over the map, emitting the `[lng, lat]` under the
   * cursor and the container pixel it sits at on every move. Returns an unsubscribe that removes the
   * listener. It is the seam a cursor-following overlay (the editing tooltip) reads to track the
   * pointer without the high-frequency move ever entering reactive state; like `onViewportChange`
   * it is a passive readout, and several consumers may subscribe independently.
   *
   * The longitude is within [-180, 180], over a copy of the world too, as
   * {@link MapClient.onMapClick} states it; the pixel is the one the pointer read.
   */
  onPointerMove: (cb: (move: MapPointerMove) => void) => () => void;
  /**
   * onPointerLeave fires once when the pointer crosses out of the map canvas element. Listeners
   * receive no point: the move stream already gave them the last position they need. It is the
   * companion to `onPointerMove` a cursor-following overlay reads to hide itself when the pointer
   * enters a panel or exits the map, so the overlay never stays glued to the last pixel. Returns an
   * unsubscribe that detaches the listener.
   */
  onPointerLeave: (cb: () => void) => () => void;
  /**
   * onViewportChange subscribes to camera moves, emitting the bearing, zoom and center on every
   * move. Returns an unsubscribe that removes the listener.
   */
  onViewportChange: (cb: (viewport: MapViewportChange) => void) => () => void;
  /**
   * onViewportSettle subscribes to the end of a camera move: it calls back once as the camera
   * comes to rest, with the bearing, zoom and center it rests at.
   *
   * It is the renderer's `moveend`, reported for every move whatever began it: a pan, a zoom, a
   * rotation or a tilt by the reader, and a move a call made (`applyCamera`, `fitBounds`,
   * `setViewport`, an ease into an overlay's zoom range). A move that eases is reported once, as
   * it ends, and a jump is reported in the step it is made.
   *
   * It is the companion of {@link MapClient.onViewportChange}, which calls back on every frame
   * of the move: what a frame cannot afford belongs here. And it states what
   * {@link MapClient.waitForRender} does not: that one resolves as soon as the map has nothing
   * to load, the middle of a gesture included.
   *
   * @param cb Called with the camera as each move ends. A listener that throws stops no other.
   * @returns An unsubscribe that removes the listener.
   */
  onViewportSettle: (cb: (viewport: MapViewportChange) => void) => () => void;
  /**
   * onResize calls back each time the renderer has resized its canvas to its container: after
   * the renderer's own observer of the container has resized it, and after a call that resizes
   * it. The canvas holds its new size by the time the callback runs, so a caller that frames the
   * view for the canvas, as an embed fitting itself to a resized frame does, reads the size from
   * the container then.
   *
   * A container change is told once the renderer resizes for it, which it may hold back by a
   * moment to take a burst of changes in one resize. A renderer that has lost its drawing
   * context resizes nothing and tells nothing until the context returns.
   *
   * @param cb Called after each resize. A listener that throws stops no other.
   * @returns An unsubscribe that removes the listener.
   */
  onResize: (cb: () => void) => () => void;
  /**
   * onTilesAccessRequired subscribes to the tile-fetch failures the application must surface as
   * product state: a refusal of access on a tile or source request, which the Tile API answers
   * with a 401 for a credential it does not accept, a 402 for a Tile API entitlement the
   * agreement does not include (talk to us at https://mountaya.com/en/contact/ to add one), and a
   * 403 for a resource the credential may not read.
   *
   * The renderer fetches tiles outside the REST client (auth rides the request transform set at
   * construction), so no response status is observed there. The client reads it off the renderer's
   * error stream and calls back for those three statuses, the ones `MountayaMap` reports as
   * `accessrequired`, and never for a transient tile error (a dropped connection, a 404, a 5xx),
   * which is normal and recoverable. Nor does it call back for a refusal the map tells nobody of:
   * a 401 or a 403 of a request that left with a session token the client has replaced since, or
   * under the key alone before its first token arrived. The callback carries no status: an
   * application that words an expired credential apart from an entitlement the agreement does not
   * include listens to `accessrequired` on the map, which carries it. The application raises an
   * access notice from it, and lowers it from {@link MapClient.onTilesAccessRestored}.
   *
   * @returns An unsubscribe that removes the listener.
   */
  onTilesAccessRequired: (cb: () => void) => () => void;
  /**
   * onTilesAccessRestored subscribes to the end of the refusals
   * {@link MapClient.onTilesAccessRequired} reports: it calls back when the last source the API
   * was refusing loads a tile.
   *
   * A refusal stands per source, for as long as that source's latest answer is one, and a tile
   * of the source that loads ends it. So one tile sent with a session token that had just
   * expired is answered by the next tile sent with the fresh one, and an account with no
   * entitlement, whose every tile is refused, stays refused however many tiles its itineraries
   * load beside them. A source that leaves the style takes its refusal with it, which the next
   * tile to load from any source finds. A refusal that names no source, a style or a sprite,
   * belongs to a request made once per style and ends when the next style loads.
   *
   * The callback runs once as the last standing refusal ends, and again only after a later
   * refusal has ended in turn. The refusals are the client's own, kept from its construction: a
   * subscription made while one stands is told when it ends, whether or not it heard it begin.
   *
   * @returns An unsubscribe that removes the listener.
   */
  onTilesAccessRestored: (cb: () => void) => () => void;
  /**
   * isTilesAccessRequired answers whether a refusal of access stands now: `true` from the first
   * refusal {@link MapClient.onTilesAccessRequired} reports until
   * {@link MapClient.onTilesAccessRestored} reports them over, and `false` otherwise.
   *
   * It is the standing answer the two subscriptions report the changes of. The client keeps it
   * from its construction, subscribed to or not, because a host is handed the client after the
   * map's first requests went out and a refusal among them is reported to nobody. So read it
   * once when subscribing, then follow the two signals. It is already `true` when the required
   * signal calls back and already `false` when the restored one does, and it answers `false` on
   * a disposed client.
   */
  isTilesAccessRequired: () => boolean;
  /**
   * onSegmentDraftChange subscribes to every change to the active segment edit's geometry,
   * emitting the current draft (the handle coordinates) with a flag telling an interactive edit (a
   * drag, an insert) from a programmatic write (`applySegmentDraft`, an undo or redo restore). A
   * subscriber records an interactive change in history and skips its own programmatic echo, so an
   * applied draft does not loop back into the history. CONTINUOUS: it fires per drag frame, each
   * frame `live`, and the drag closes with one `settled` draft when the pointer lets go (see
   * `DraftPhase`), so a subscriber previews the frames and records the settled draft: one history
   * step per gesture.
   *
   * Returns an unsubscribe. The subscription outlives individual edits and engine swaps (it is the
   * seam the editor reads for the whole session, and the `MapLibreClient` owns the registry, not
   * the per-edit engine), so a caller subscribes once and unsubscribes when it stops editing
   * entirely.
   */
  onSegmentDraftChange: (cb: (draft: SegmentDraft) => void) => () => void;
  /**
   * onSegmentViaPrompt subscribes to the active segment edit's ask-the-user seam: the engine emits a
   * {@link SegmentViaPromptEvent} when a gesture lands on an existing handle, INSTEAD of acting on
   * it, and waits for the application to resolve the ambiguity. DISCRETE: it fires once per such
   * gesture. Returns an unsubscribe; like `onSegmentDraftChange` the subscription is owned by the
   * client, so it outlives individual edits and engine swaps and a caller subscribes once.
   */
  onSegmentViaPrompt: (cb: (prompt: SegmentViaPromptEvent) => void) => () => void;
  /**
   * onWaypointDraftChange subscribes to the waypoint engine's draft-change seam, emitting the
   * coordinate the click landed at and, in `poi-pick` mode, the optional POI seed, each time the
   * engine resolves a placement. DISCRETE: it fires once per click that produces a change, not per
   * pointer move. The name parallels `onSegmentDraftChange` so both families read through one
   * shape; the difference in cadence is the one stated here. Returns an unsubscribe; the
   * subscription outlives individual edits and engine swaps.
   */
  onWaypointDraftChange: (cb: (change: WaypointEngineDraftChange) => void) => () => void;
  /**
   * onPointPickChange subscribes to the active point pick's capture seam, emitting the `[lng, lat]`
   * each armed click resolves to. DISCRETE: it fires once per click, not per pointer move. The name
   * parallels `onWaypointDraftChange`, so the families read through one shape. Returns an
   * unsubscribe; the subscription is held on the client (not the per-pick engine), so it outlives an
   * engine swap and a caller subscribes once for the whole session.
   */
  onPointPickChange: (cb: (change: PointPickChange) => void) => () => void;
  /**
   * project converts a `[lng, lat]` map coordinate to its container pixel, the inverse of
   * `unproject`. It positions the context-menu popup when an open is driven by a coordinate alone
   * (an agent-issued open carries no pixel), so the popup anchors at the spot a right-click there
   * would.
   */
  project: (lngLat: [number, number]) => [number, number];
  /**
   * queryOverlayFeaturesAt returns the active overlay's vector features rendered at the given
   * `[lng, lat]`, read from the layers set by `setOverlayQueryLayers`. It scopes the query to those
   * layers, so it surfaces the active overlay's own features (a weather cell's temperature and wind,
   * for instance) rather than every rendered feature. It is best-effort: with no overlay query
   * layers set (a raster overlay, or no overlay) it yields an empty list, so the readout does
   * nothing then. The results feed the right-click context menu's overlay readout.
   *
   * The place is read on the copy of the world the camera shows, as {@link MapClient.queryPoisAt}
   * reads it.
   */
  queryOverlayFeaturesAt: (lngLat: [number, number]) => OverlayFeature[];
  /**
   * queryPoisAt returns the points of interest rendered at the given `[lng, lat]`, read from the
   * vector tiles under that point. It is best-effort: a basemap (or a zoom) with no POI vector layer
   * there yields an empty list, leaving the coordinate-only floor. The results feed the right-click
   * context menu's name and category readout.
   *
   * The place is read on the copy of the world the camera shows, whichever turn its longitude is
   * written in, so a position inside [-180, 180] and the one a pointer reads past it over a copy
   * of the world answer alike.
   */
  queryPoisAt: (lngLat: [number, number]) => PoiInfo[];
  /**
   * zoneAtPoint returns the zone rendered under the given `[lng, lat]`, read from the mounted zone
   * geometry layers (fills, lines and points), or null when no zone is there. It mirrors
   * `queryPoisAt` and `queryOverlayFeaturesAt`: the MapLibre client projects the coordinate to a
   * pixel and scopes a rendered-feature query to the zone layer ids (resolved at runtime from the
   * live manifest by their stable source layer), so the renderer stays inside the map package and
   * the raw renderer feature never crosses {@link MapClient}; only the cleaned `ContextMenuZone`
   * does. The result feeds the right-click context menu's zone section. It returns the TOPMOST zone
   * when several overlap (the first rendered feature), keeping the readout to a single zone the way
   * the POI readout shows the first place.
   *
   * The place is read on the copy of the world the camera shows, as {@link MapClient.queryPoisAt}
   * reads it.
   */
  zoneAtPoint: (lngLat: [number, number]) => ContextMenuZone | null;
  /**
   * sampleOverlayAt returns a per-cursor terrain readout (elevation in meters, slope in degrees,
   * aspect as a compass bearing, a whole number from 0 to 359) whenever 3D terrain is loaded
   * under the cursor, whichever overlay (if any) is active. Each value is a whole number. On flat
   * ground the slope is 0 and the readout holds no `aspect` member, since no direction is
   * downhill there: an aspect of 0 is a north-facing slope. The studio bakes terrain into every
   * session, so the readout is on in effect always. It complements `queryOverlayFeaturesAt`, which
   * reads the vector-tile features the active overlay paints. Returns null only when terrain is not
   * enabled or the cursor falls outside loaded terrain coverage, and the right-click readout reads
   * null as "no terrain sample". Overlay-specific classification (the steepness band, for
   * instance) is layered on by the context-menu tool after it reads the active overlay's slug.
   *
   * The terrain is read on the copy of the world the camera shows, as
   * {@link MapClient.queryPoisAt} reads a place, so a place inside [-180, 180] reads the elevation
   * drawn under it over a map panned across the antimeridian.
   */
  sampleOverlayAt: (lngLat: [number, number]) => OverlayFeature | null;
  /** removeTileSources removes the layers and sources for the given tile-source ids. */
  removeTileSources: (ids: string[]) => void;
  /**
   * refreshItineraryTiles tells MapLibre to refetch every tile of the itinerary tile sources
   * currently mounted (the manifest entries whose layers paint the itinerary line and point source
   * layers). It is the post-commit seam the write-through path drives, so a freshly persisted
   * segment or waypoint shows up at the current camera without a pan or a zoom change to evict the
   * tile cache. A no-op when no itinerary tile sources are mounted (a render-free test, a base map
   * that has not replayed them yet). It is independent of every other overlay, so a tile refresh
   * is scoped to the itinerary geometry and other tiled overlays keep their cached tiles.
   *
   * `bustToken`, when given (a collaboration change frame's stream id), scopes the refetch to a
   * deterministic per-change URL every peer shares, unique per change where a bare entity revision
   * would collide across entities. Absent, a wall-clock token forces a plain cache miss: the local
   * post-commit path, which has no change frame to key on.
   */
  refreshItineraryTiles: (bustToken?: string) => void;
  /**
   * refreshItineraryTilesWhenSettled is the deferred sibling of `refreshItineraryTiles`: it runs the
   * same itinerary tile-cache bust, but only once the map has SETTLED rather than on the frame an
   * edit teardown leaves still rendering. The itinerary edit-teardown paths (a segment or waypoint
   * commit or cancel, the navigate-away teardown) call THIS, so the bust lands on an idle frame,
   * where MapLibre's `setTiles` reliably refetches the tile at the current zoom. That is the idle
   * constraint `refreshZoneTiles` documents, met here by the client deferring the bust instead of
   * the caller sequencing it after a teardown.
   *
   * It is guaranteed to run exactly once, and it can never hang. Use it after a teardown; the
   * synchronous `refreshItineraryTiles` stays for the recolor, delete and speed write-throughs that
   * run while the map is already idle. A no-op when no itinerary tile sources are mounted.
   * `bustToken` threads through to the deferred bust as it does for `refreshItineraryTiles`.
   */
  refreshItineraryTilesWhenSettled: (bustToken?: string) => void;
  /**
   * refreshZoneTiles tells MapLibre to refetch every tile of the zone tile sources currently mounted
   * (the manifest entries whose layers paint the zone fill, line and point source layers). It is the
   * post-mutation seam the zone write paths drive (a create, a delete, and the edit TEARDOWN after a
   * reshape commit), so a freshly persisted or deleted zone shows up at the current camera without a
   * pan or a zoom change to evict the tile cache. It mirrors `refreshItineraryTiles` exactly (the
   * same `setTiles` bust); only the source predicate differs. A no-op when no zone tile sources are
   * mounted.
   *
   * It must run when the map is idle, never mid-edit: the `setTiles` bust does not paint again while
   * the live draw engine owns the zone's render. The `editCommit` tool keeps the edit armed and does
   * NOT refetch (the live draft covers the in-edit view); the refetch is owned by `editCancel` and
   * the cross-family teardown (the panel-close path), which call it right after `endZoneEdit`
   * disposes the engine.
   */
  refreshZoneTiles: () => void;
  /**
   * clearMiniBearingMarker removes the bearing marker the Street View mini-map draws, and does
   * nothing when that marker is not present. It pairs with `setMiniBearingMarker`: the panorama's
   * unmount calls it, so the marker never outlives the modal.
   */
  clearMiniBearingMarker: () => void;
  /**
   * setMiniBearingMarker drops, or moves, a single arrow marker echoing the Street View panorama's
   * current position and heading: the arrow rotates by `headingDeg` from north, so the same map
   * orientation reads as a walker's facing direction. A second call moves the one marker rather
   * than stacking, so a panorama sweep never accumulates markers. It is independent of the segment
   * edit, the search highlight and the profile marker, so it neither begins nor disturbs any of
   * them. Best-effort and render-only: it never throws.
   */
  setMiniBearingMarker: (position: [number, number], headingDeg: number) => void;
  /**
   * setMiniCenter centers the Street View mini-map on the given `[lng, lat]` without touching the
   * camera's zoom, pitch or bearing: the mini-map is pinned to its initial zoom and to a top-down,
   * north-up framing for the life of the panorama, so this is a position-only move. It pairs with
   * `setMiniBearingMarker`: the panorama walking forward updates both the marker (the bearing
   * arrow's anchor) and the camera, so the surrounding context follows the walker. Render-only and
   * best-effort: it never throws.
   */
  setMiniCenter: (position: [number, number]) => void;
  /** resetNorth resets the bearing and pitch to 0 (true north, top-down). */
  resetNorth: () => void;
  /**
   * setBaseTerrain swaps the base layer to the given terrain config (resolved from the layers
   * manifest). It tears down the overlay tile sources and replays them across the style reload, and
   * asserts the active constraints, itinerary emphasis and exclusions again once the replayed layers
   * land. It swaps nothing while an authoring edit or a point pick is active, since the style
   * reload would wipe the editable feature mid-edit; every begin call raises that block and every
   * end call lowers it. A switch asked for meanwhile is held, the last one when there are several,
   * and applied when the edit ends, so a caller issues it once and never again. A begin call that
   * throws after it ended the edit it replaces applies the switch that edit held. On a disposed
   * client it swaps nothing and holds nothing.
   */
  setBaseTerrain: (config: BaseTerrainConfig) => void;
  /**
   * setConstraints applies the given camera bounds, setting only the fields present. They survive a
   * style reload and are asserted again after `setBaseTerrain`, so a terrain switch never drops
   * them. A `maxBounds` box is read in canonical form (`normalizeBoundingBox`), and one a turn or
   * more wide is handed to MapLibre as the whole world a hair under a turn wide, centred on the
   * box, as `MountayaMap.setConstraints` hands it.
   *
   * A `maxBounds` with no area leaves the camera nowhere to stand and is refused, and the call
   * applies nothing, its zoom limits included.
   *
   * A zoom limit is read with the one already in force: a call that states one limit keeps the
   * other, and the two must leave a window that holds a zoom. A call that states both moves the
   * window whole, upward or downward, whatever the last call left. A window that cannot hold is
   * refused before anything is applied or kept, so the window in force stands and is the one a
   * later `setBaseTerrain` asserts.
   *
   * @throws {MountayaElementsError} When `maxBounds` has no width, no height or an edge at no
   *   finite coordinate; when `minZoom` or `maxZoom` is no finite number; when the minimum the
   *   call leaves is above the maximum it leaves; or when the renderer refuses a zoom outside the
   *   range it draws, with the renderer's own error as the cause.
   */
  setConstraints: (constraints: MapConstraints) => void;
  /**
   * setSegmentDraftStyle recolors the active segment edit live (the engine's draggable handles and,
   * in directions mode, the routed line) to the given segment color. The segment's tile copy is
   * hidden during the edit, so the editable render cannot rely on a tile refresh to pick up a
   * recolor; this is the seam a mid-edit color change drives. A no-op when no segment edit is
   * active.
   */
  setSegmentDraftStyle: (style: { color: string }) => void;
  /**
   * setSegmentViaPromptPending suspends (true) or resumes (false) the active segment engine's own
   * click grammar while a {@link SegmentViaPromptEvent} is open. Without it the very click that
   * dismisses the prompt would also add the next point, since the engine treats a click on an empty
   * map as an append, so the application raises this as it opens the prompt and lowers it as it
   * resolves or dismisses it. A no-op when no segment edit is active.
   */
  setSegmentViaPromptPending: (pending: boolean) => void;
  /**
   * setWaypointDraftStyle updates the rendered draft marker's icon glyph and color live, so a
   * side-panel attribute change shows on the map without a full apply round trip. It resolves the
   * catalog sprite id `section-icon-<icon>-<hex>`, so the image-missing handler rasterizes it on
   * demand. A no-op when no waypoint edit is active.
   */
  setWaypointDraftStyle: (style: { color: string; icon: string }) => void;
  /**
   * setHillshadeIllumination sets the illumination direction, in degrees, on the hillshade layers
   * (the sun's azimuth at the selected time, for instance), so terrain shading tracks the time of
   * day the user picks.
   *
   * `direction` is a compass bearing: 0 lights from the north and 90 from the east. Any finite
   * number is taken and wrapped into one turn, so 495 and -225 both light from 135. The renderer
   * takes a direction from 0 to 359, so a bearing between 359 and 360 lights from the nearer of
   * the two ends: 359 below the half degree and 0 from it on. A `direction` that is no finite
   * number leaves the lighting as it is.
   */
  setHillshadeIllumination: (direction: number) => void;
  /**
   * setMapLanguage switches the base map's label language. The base style's symbol layers carry a
   * `name:{lang}` field per language (the OpenMapTiles schema), so each label-bearing layer's text
   * field is rewritten to `["coalesce", ["get", "name:" + language], ["get", "name"]]`: the
   * localized name when present, the default `name` otherwise. Symbol layers whose label does not
   * read a name field (road shields, icon-only markers) are left untouched. The choice persists and
   * is asserted again after a base-map switch, so a terrain swap keeps the selected language.
   * `language` is one of `MAP_LANGUAGES` (a lowercase code); an unknown one still coalesces back to
   * `name`.
   */
  setMapLanguage: (language: string) => void;
  /**
   * setOverlayQueryLayers sets which layer ids a right-click overlay-feature query inspects: the
   * active overlay's vector layers. The active-overlay hook sets it when an overlay resolves and
   * clears it (an empty array) on cleanup or when no overlay is active, so `queryOverlayFeaturesAt`
   * scopes its query to the current overlay rather than every rendered feature. An empty set makes
   * that query return nothing (a raster overlay, or no overlay, surfaces nothing).
   */
  setOverlayQueryLayers: (layerIds: string[]) => void;
  /**
   * prewarmItineraryIcons asks the map to register ahead of time the waypoint and endpoint sprites
   * the active itinerary's tiles will paint. Each entry pairs a Nucleo glyph name (every name the
   * itinerary tile overlay can emit: droplet, tent, flag-start, flag-end, and the rest) with the hex
   * color the sprite is stamped in (a waypoint's own color, or a segment's color for the
   * automatically emitted flag-start and flag-end endpoints).
   *
   * The image-missing handler stays as the safety net for sprites that slip through (a waypoint an
   * agent added, a dynamic recolor), but the warm pass means the first paint of an itinerary never
   * logs `Image … could not be loaded` for a sprite the tiles always reference. Best-effort and
   * render-only: it never throws, and an unknown glyph is skipped without a word.
   */
  prewarmItineraryIcons: (icons: { color: string; icon: string }[]) => void;
  /**
   * setItineraryEmphasis rebuilds the opacity of the itinerary tile geometries to reflect the given
   * focus, dimming the unfocused ones. It only touches the itinerary layers (other overlays keep
   * their opacity), and it keeps the last emphasis so it is asserted again after the tile layers are
   * added again on a base-terrain switch. Imperative, because the cursor that drives it is a
   * transient, high-frequency value.
   */
  setItineraryEmphasis: (target: ItineraryEmphasis) => void;
  /**
   * setItineraryExclusions suppresses the given itinerary features from the tile render (the segment
   * ids dropped from the line layers, the waypoint ids dropped from the point layers) by filtering
   * them out of the matching tile layers. A feature is excluded while it is drawn as an editable
   * element elsewhere, so the tile copy and the editable copy never double up. It only touches the
   * itinerary layers, and it keeps the last set so it is asserted again after the tile layers are
   * added again on a base-terrain switch. Empty lists restore the full itinerary.
   */
  setItineraryExclusions: (exclusions: ItineraryExclusions) => void;
  /**
   * setItineraryPreview paints a NON-PERSISTED itinerary draft (an import preview) as a read-only
   * GeoJSON overlay (the lines and waypoints the DTO carries), or clears it with `null`. A persisted
   * itinerary paints through the always-on vector tiles, so this is the only render on the map a
   * draft (which has no tiles yet) gets.
   *
   * The render is idempotent (a second call updates the one source in place rather than stacking),
   * survives a base-terrain style reload (the last preview is replayed onto the fresh style), and
   * lives on its own source and layers, so it never touches the itinerary tiles or any other
   * overlay. The DTO is policy-free: it paints exactly the lines it is given (solid or dashed), so
   * the ours-versus-theirs styling is the caller's decision, not the renderer's. `null` removes the
   * layers and the source, idempotently.
   */
  setItineraryPreview: (preview: ItineraryPreviewRender | null) => void;
  /**
   * setItinerarySegmentColor paints every itinerary segment in ONE color instead of each segment's
   * own (the segment lines plus the derived start and end flag markers, which carry the segment's
   * color), or restores the per-segment colors with `null`. An author's own waypoint pins keep the
   * colors they chose either way.
   *
   * This is the embedded studio's organization branding: a publisher whose site is one accent color
   * wants their embedded maps to read that way, while the same itinerary keeps its authoring colors
   * in the studio and in a shared view. It only touches the itinerary layers, and it keeps the last
   * color so it is asserted again after the tile layers are added again on a base-terrain switch. A
   * color must be a hex string, because it is written as it is into a paint property and into a
   * marker sprite id, and an unchanged value is a no-op.
   */
  setItinerarySegmentColor: (color: string | null) => void;
  /**
   * setAccessRestrictionsVisibility shows or hides the restricted stretches of every itinerary the
   * map draws from its tiles: the stripes over a route where its access is restricted, and their
   * warning icons. A hidden icon answers no click.
   *
   * This is the embedded studio's `with_access_restrictions`: a publisher may draw their routes
   * without the warnings, while the studio and a shared view always draw them. The choice is kept
   * across a base-map switch, the layers stay in the style while hidden so showing them again
   * fetches nothing, and an unchanged value is a no-op. The stretches of a segment under edit are
   * the edit's, and are drawn whatever this says.
   */
  setAccessRestrictionsVisibility: (visible: boolean) => void;
  /**
   * setActiveItinerarySegments registers the LineString coordinate arrays the waypoint magnet
   * snaps onto (the active itinerary's segment geometries), so a click near one of them lands the
   * draft marker on the line. The studio writes it from `useStudioMapSync` whenever the active
   * itinerary, or its segments, change; an empty list disables the magnet, so a fresh studio session
   * with no itinerary open drops points freely. The geometries are kept on the client, so the engine
   * constructor needs no fresh injection each time it is armed.
   */
  setActiveItinerarySegments: (lines: readonly Position[][]) => void;
  /**
   * setProfileMarker drops (or, with null, clears) a single marker at the given `[lng, lat]`: the
   * map's echo of the elevation profile's hovered position. The profile drives it as the cursor
   * sweeps the chart, so the point under the chart cursor is shown on the map; passing a new
   * coordinate moves the one marker rather than stacking, and null removes it (the cursor left the
   * chart).
   *
   * The marker is a white teardrop pin anchored at its tip, so its point marks the exact coordinate.
   * The optional `icon` descriptor fills the pin's head (the elevation profile passes the
   * itinerary's activity silhouette, and an armed map gesture passes its own verb's glyph), while
   * null or omitted renders the plain white pin. A later call carrying a DIFFERENT descriptor
   * repaints the head rather than only moving the pin, so a surface that takes the marker over from
   * another is not left wearing the previous gesture's glyph. Only strings cross this seam, so the
   * map package needs no application type. It is independent of a segment edit and of the location
   * marker, so it neither begins nor disturbs either. Best-effort and render-only: it never throws.
   */
  setProfileMarker: (lngLat: [number, number] | null, icon?: ProfileMarkerIcon | null) => void;
  /**
   * setVideoFocusMarker drops (or, with null, clears) the moving "you are here" dot the video
   * preview and record drive along the route: the point on the trail under the camera for the
   * current frame. The preview and record loop sets it each frame, so the dot tracks the route, and
   * clears it when the flight settles, so the recording captures a moving cursor on the trail.
   *
   * It is a small centered dot rather than the teardrop `setProfileMarker` anchors at its tip, since
   * the video flight is shot from a tilted, nearly overhead camera. It is independent of the
   * profile, search and mini-map markers, so it neither begins nor disturbs any of them. Best-effort
   * and render-only: it never throws.
   */
  setVideoFocusMarker: (lngLat: [number, number] | null) => void;
  /**
   * setSearchHighlight renders the transient search-result overlay for the most recent selection (a
   * place pin, a POI category icon, or the chain from a way's polyline to its dashed bounds
   * rectangle to a pin), tearing down any previous render first so only the latest selection is
   * visible. Passing `null` clears the current highlight, idempotently: a clear with nothing on
   * screen does nothing.
   *
   * The render is render-only and lives on its own transient source and layers, so it never
   * interacts with the itinerary tiles or any other overlay; the POI variant reuses the tile
   * overlay's icon and color contract, so a search-result POI marker overlaps the tile-rendered POI
   * pixel for pixel at the zoom levels where both are visible.
   */
  setSearchHighlight: (payload: SearchHighlight | null) => void;
  /**
   * setPeerDraft renders, or updates, the read-only ghost of a collaborator's in-flight edit for
   * one entity, in the peer's own color, as a LIVE edit someone owns: a segment glows (a blurred
   * halo under a solid core) with an endpoint puck at its leading vertex, a zone tints its fill under
   * the same glow outline, and a waypoint is a solid ring under a pulsing halo. The halo breathes on
   * a shared animation loop, held still for a reader who prefers reduced motion.
   *
   * It is a plain GeoJSON overlay that NEVER arms TerraDraw: the local user cannot grab a peer's
   * ghost, which only shows what the peer is drawing. `geometry` is the GeoJSON for the kind (a
   * LineString, a Point or MultiPoint, or a Polygon), and a mismatched type is skipped. The optional
   * `label` is the peer's name, painted above a segment's endpoint puck when the active style
   * exposes glyphs; with no glyphs (or no label) the puck stands alone rather than rendering broken
   * text.
   *
   * Calling it again for the same entity moves the ghost in place, and the ghost survives a base-map
   * or terrain switch (it renders again on the new style, like the tile overlays). There is one
   * ghost per entity, keyed by {@link PeerDraftEntity}, so many collaborators' drafts coexist.
   * Render-only and best-effort: it never throws, and never disturbs the itinerary tiles, the local
   * edit, or another ghost.
   */
  setPeerDraft: (
    entity: PeerDraftEntity,
    geometry: Geometry,
    color: string,
    label?: string,
  ) => void;
  /**
   * clearPeerDraft removes the ghost for one entity (the collaborator committed, cancelled, or
   * left). Idempotent: clearing an entity with no ghost on screen does nothing. Render-only and
   * best-effort: it never throws.
   */
  clearPeerDraft: (entity: PeerDraftEntity) => void;
  /**
   * setSourceTiles refreshes a tile source's URLs in place (an overlay's timestamp change, for
   * instance) without a remove and add, so the tiles refetch with no flicker. The URLs stand for
   * the overlay they were set on: across a base-map switch, and across a clear and a mount of
   * the same overlay in the same slot. Another overlay mounted on the source id is drawn from
   * the manifest's URLs.
   */
  setSourceTiles: (sourceId: string, tiles: string[]) => void;
  /**
   * setStreetviewCoverage shows or hides the Street View coverage raster overlay (drawn during a
   * pegman drag).
   */
  setStreetviewCoverage: (visible: boolean) => void;
  /**
   * setStreetviewCorridor draws (or, on null, clears) a soft band along the given route lines during
   * a pegman drag: the embed surface's droppable zone, shown beside the Street View coverage overlay
   * so a visitor sees where they may drop and where imagery exists. Each line is a `[lng, lat]`
   * coordinate array, and `radiusMeters` is the drop-gate radius, so the band is drawn at that true
   * ground width on each side. A draw over a band already on the map replaces it, its lines and
   * its width, so a caller redraws on a moved route with no clear in between. An empty list clears
   * as `null` does, and a clear reads no radius.
   *
   * @throws {MountayaElementsError} On a draw whose `radiusMeters` is not a finite number above 0.
   *   It is thrown before anything is drawn, and the message names the argument and its value.
   */
  setStreetviewCorridor: (lines: [number, number][][] | null, radiusMeters: number) => void;
  /** setViewport moves the camera to the given center and zoom. */
  setViewport: (viewport: MapViewport) => void;
  /**
   * unlockCursor releases the cursor lock `lockCursor` set, removes the `data-cursor-lock`
   * attribute, and restores the cursor to the last value `applyCursor` was asked for, so ending an
   * edit lands the cursor on the natural hover state for the pointer's current position. A no-op
   * when nothing is locked.
   */
  unlockCursor: () => void;
  /**
   * unproject converts a pixel coordinate (a pegman drop point, for instance) to its `[lng, lat]`
   * map coordinate.
   */
  unproject: (point: [number, number]) => [number, number];
  /**
   * waitForCategoryOverlay answers once the category overlay of the given slug is on the map:
   * `true` when it is drawn, at once when it already is, and `false` when the signal aborts or
   * the client is disposed first.
   *
   * It is the wait of a caller that selected an overlay and did not mount it. A studio tool
   * writes the selection to a store and a binding calls {@link MapClient.setCategoryOverlay} in
   * reaction, a turn or more after the tool's own. Until then nothing is queued and nothing is
   * in flight, so {@link MapClient.waitForRender} resolves within a frame over a map that holds
   * none of the overlay. Wait for the overlay first, then for the render of its tiles.
   *
   * The wait ends on the mount of that overlay and on no other: another overlay drawn in the
   * slot meanwhile, a clear, and an enrichment of the same slug leave it waiting. The answer is
   * read once every overlay write asked for so far has run. It never rejects, and it runs no
   * timer of its own: pass a signal to bound it.
   *
   * The answer says the client holds the overlay as its category overlay, and is never read off
   * the style. A base-map switch in flight draws the overlay again on the style it brings, so a
   * wait asked meanwhile answers `true` while the map holds none of the overlay's sources yet.
   * The {@link MapClient.waitForRender} made next waits for the switch and for what it draws
   * again.
   *
   * @param slug The slug of the overlay awaited, as its manifest entry states it.
   * @param options.signal Ends the wait when it aborts, with `false`.
   * @returns `true` once the client holds the overlay as its category overlay, `false` when the
   *   wait ended first.
   */
  waitForCategoryOverlay: (
    slug: string,
    options?: { signal?: AbortSignal | undefined },
  ) => Promise<boolean>;
  /**
   * waitForRender resolves once the overlay enabled most recently has rendered, so a caller can read
   * a sample of it: every requested tile for the current view is loaded and painted and no
   * transition is in flight. It resolves once the map has nothing in flight and no resize of its
   * canvas on its way, read again in the next animation frame, and otherwise on the next render
   * settle that has neither; a style reload in flight (a base-map switch) defers the resolve until
   * the new style loads, so the sample reads the replayed layers rather than the ones being torn
   * down. An overlay whose drawing is still queued behind an earlier one is waited for first, so the
   * resolve never comes before its sources are on the map. The listener never leaks: it clears
   * itself on resolve and is swept on dispose. It never rejects, and it resolves when the client is
   * disposed. Overlay perception awaits it before sampling rendered features, so a tiles-first read
   * happens after the tiles it reads are on screen.
   */
  waitForRender: () => Promise<void>;
  /** zoomIn increments the zoom by one step, animated. */
  zoomIn: () => void;
  /** zoomOut decrements the zoom by one step, animated. */
  zoomOut: () => void;
}
