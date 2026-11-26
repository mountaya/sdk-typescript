/**
 * MountayaMap: a Mountaya map in one constructor.
 *
 * The package's headline object. The application installs `maplibre-gl` as a peer, writes one
 * `new MountayaMap({ container, client })` and has a working map: the renderer is constructed,
 * the credential is attached to the requests MapLibre makes for itself, the base map comes from
 * the layers manifest, and every layer added afterwards lands at its deterministic rank rather
 * than on top of whatever was already there.
 *
 * Three MapLibre behaviours are handled here because every integrator otherwise meets them
 * as bugs rather than as documentation:
 *
 *  1. **`setStyle` wipes every source and layer.** Switching the base map is a `setStyle`,
 *     so an overlay added before the switch is simply gone afterwards. The façade keeps the
 *     DESIRED set separately from the LIVE set and replays it on `style.load`, carrying the
 *     layers a caller added by hand over with the sources they draw from, which is why
 *     `setTerrain` does not silently empty the map.
 *  2. **Layer order is add order.** MapLibre appends, so a hillshade toggled on after an
 *     itinerary draws over the itinerary. Every insert here resolves its anchor from `LayerRank`.
 *  3. **A layer outside the current zoom range renders nothing, silently.** Toggling such
 *     an overlay reads as a dead control, so the camera eases into range instead.
 *
 * This class does not call `fetch`. It holds the client and lets it fetch.
 */

import type { Feature, FeatureCollection, Geometry } from "geojson";
import type {
  AddLayerObject,
  AllLayoutProperties,
  AllPaintProperties,
  ErrorEvent,
  LayerSpecification,
  LngLatBoundsLike,
  MapMouseEvent,
  MapSourceDataEvent,
  StyleSpecification,
  TransformStyleFunction,
} from "maplibre-gl";
import * as maplibregl from "maplibre-gl";

import type { Organization } from "@mountaya/client";

import {
  assertMapCredential,
  createTransformRequest,
  type RequestTransform,
} from "../../auth/rules/transformRequest.js";
import { itineraryGeometry } from "../../data/rules/adapt.js";
import {
  errorFrom,
  MountayaElementsError,
  MountayaElementsNotFoundError,
} from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import {
  accuracyBounds,
  LOCATE_MAX_ZOOM,
  maxBoundsLongitudes,
  normalizeBoundingBox,
  specificationBounds,
} from "../../geo/rules/camera.js";
import { boundsOf } from "../../geo/rules/geometry.js";
import { wrapLongitudePastRange } from "../../geo/rules/longitude.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import { glyphPaint } from "../../icons/rules/paint.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import { LayerRank, rankForTileLayer } from "../../layers/rules/order.js";
import { stampedSources } from "../../layers/rules/tileTimestamp.js";
import { paintZoomRange, zoomIntoRange } from "../../layers/rules/zoom.js";
import { notifyListeners } from "../../rules/listeners.js";
import type { TileSpecification } from "../../rules/types.js";
import {
  browserGeolocation,
  type GeolocationFixOptions,
  type GeolocationSeam,
} from "../../seams/rules/geolocation.js";
import type { SearchHighlight } from "../../search/rules/types.js";
import { OrganizationReadEngine } from "../../style/engines/organizationRead.js";
import { applySpecification, removeSpecification } from "../../style/rules/apply.js";
import {
  BASEMAP_ATTRIBUTION,
  creditedSourcesOf,
  mapCredits,
} from "../../style/rules/attribution.js";
import {
  applyLanguageToStyle,
  clampMapLanguage,
  type MapLanguage,
} from "../../style/rules/language.js";
import { type MapPaint, resolveMapPaint } from "../../style/rules/paint.js";
import {
  ROAD_ACCESS_STRIPE_IMAGE_PREFIX,
  roadAccessLayersOf,
} from "../../style/rules/roadAccessLine.js";
import {
  accessRefusalSource,
  accessRefusalStatus,
  accessRefusalUrl,
  refusesSupersededCredential,
} from "../rules/accessRefusal.js";
import {
  type AccessAnswer,
  accessStandingAfter,
  type StandingRefusals,
} from "../rules/accessStanding.js";
import {
  type AnalysisInput,
  type AnalysisKind,
  type AnalysisResult,
  analysisEditOf,
  analysisMethods,
  analysisOperations,
  analysisSlotPrefix,
  analysisSlotsOfKind,
  analysisSpecs,
  type HeldAnalysis,
  heldAnalysisOf,
  isAnalysisResult,
  POI_QUERY_SLOT,
} from "../rules/analysisKinds.js";
import { type ControlMove, controlMoveTarget } from "../rules/cameraMoves.js";
import { carryOwnLayers } from "../rules/carriedLayers.js";
import { warnOnCollapsedContainer, warnOnMissingStylesheet } from "../rules/developmentWarnings.js";
import { fitCameraOn } from "../rules/fitCamera.js";
import {
  emptyGeometrySlots,
  type GeometrySlot,
  type GeometrySlotWrite,
  geometrySlotLayers,
  geometrySlotsAfter,
  type HeldGeometrySlots,
  readGeometrySlot,
} from "../rules/geometrySlots.js";
import { appendGlyph, paintAttributes } from "../rules/glyphNode.js";
import { drawnKeys, keyLayerIds } from "../rules/layerKeys.js";
import { beforeIdForRank, placeRanked } from "../rules/layerOrder.js";
import { layersManifestAddress } from "../rules/layersManifest.js";
import { markerPinColor, markerPinSpec, styleMarkerPin } from "../rules/markerPin.js";
import {
  markersAdded,
  markersEdited,
  markersRemoved,
  type PinnedMarker,
} from "../rules/markerRegistry.js";
import { readMaxBounds } from "../rules/maxBounds.js";
import { requireOverlay } from "../rules/overlayLookup.js";
import { paintOf, paintProperties, sameButPaint, sameValue } from "../rules/paintDiff.js";
import { isBoundingBox } from "../rules/panLock.js";
import {
  type LayerPatch,
  layerPatchesMerged,
  patchedProperties,
  type StatedLayerPatch,
  statedLayerPatch,
  statedMembers,
} from "../rules/patch.js";
import { queriedFeature } from "../rules/queriedFeature.js";
import { type PointQuery, queryLayerIds } from "../rules/queryLayers.js";
import { ENRICHMENT_SLOT_PREFIX, SPECIFICATION_SLOT_PREFIX } from "../rules/slotNames.js";
import {
  baseMapOf,
  readTerrainVariant,
  type TerrainVariant,
  terrainVariantOfStyle,
} from "../rules/terrainVariant.js";
import type {
  AnalysisHandle,
  AnalysisId,
  Camera,
  CameraConstraints,
  CameraPose,
  CollectionDrawOptions,
  DirectionsInput,
  DirectionsResult,
  DrawOptions,
  FitBoundsOptions,
  GeocodeInput,
  GeocodeResult,
  IsochronesInput,
  IsochronesResult,
  ItineraryDrawOptions,
  Layers,
  MarkerOptions,
  MatrixDrawOptions,
  MatrixInput,
  MatrixResult,
  MountayaMapEvent,
  MountayaMapEvents,
  MountayaMapOptions,
  MountedSpecification,
  MountOptions,
  Overlay,
  PoisInput,
  PoisResult,
  QueriedFeature,
  RasterPaint,
  RawMap,
  Renderable,
  SearchInput,
  SearchResult,
  SuggestionDrawOptions,
  SuggestionsInput,
  SuggestionsResult,
  Unsubscribe,
  ZoomRange,
} from "../rules/types.js";
import {
  MAP_ZOOM_DEFAULT_CEILING,
  MAP_ZOOM_FLOOR,
  readCameraPose,
  readFit,
  readFitBoundsOptions,
  readZoomLimits,
  refuseNonFiniteAmong,
  type ZoomLimitsWrite,
  zoomWindowAfter,
} from "../rules/viewOptions.js";
import { ensureMapLibreWorker } from "../rules/workerUrl.js";
import { BaseMapSwitchEngine, type LostContext } from "./baseMapSwitch.js";
import { MapEventEngine, type MapEvents, tellNobodyOf } from "./events.js";
import { SentCredentialsEngine } from "./sentCredentials.js";
import { type PendingMount, type SlotClaim, SlotRequestEngine } from "./slotRequests.js";

/**
 * slots names the content a map can hold, one entry per renderable resource.
 *
 * A slot holds at most one specification, which is what makes the `set` verbs honest: the
 * cardinality is a property of the resource rather than a choice at the call site. Only
 * enrichment overlays escape this, and they get one slot each (`enrichment:<slug>`), which
 * is what makes them stack where a classic overlay replaces.
 */
const slots = {
  COLLECTION: "collection",
  EMPHASIS: "emphasis",
  HIGHLIGHT: "highlight",
  ITINERARIES: "itineraries",
  ITINERARY: "itinerary",
  OVERLAY: "overlay",
  PREVIEW: "preview",
  SEARCH_HIGHLIGHT: "search-highlight",
  ZONES: "zones",
} as const;

/**
 * The zoom easing that brings an out-of-range overlay into view.
 *
 * Exported because an out-of-zoom layer renders and reports nothing, so every consumer
 * driving its own map ends up writing this ease, and two durations for one motion read as
 * two different animations to a user switching between surfaces.
 */
export const ZOOM_EASE_MS = 250;

/**
 * How long a reset to north takes, in milliseconds: MapLibre's own, so a compass turns the camera
 * back as its reset always has.
 */
const RESET_NORTH_MS = 1000;

/** The class of the renderer's credit line, which `collapseCredits` finds it by. */
const ATTRIBUTION_CONTROL_CLASS = "maplibregl-ctrl-attrib";

/** The class the renderer marks a compact credit line open with. */
const ATTRIBUTION_SHOWN_CLASS = "maplibregl-compact-show";

/**
 * What failed, for each failure the map reports on `error` with no call to reject: the sentence
 * {@link errorFrom} opens a wrap with where the value caught is no `Error`.
 */
const unawaitedFailures = {
  baseMap:
    "The base map the map was built to show did not arrive: the read of the layers manifest " +
    "failed. Check what the client's transport rejects with.",
  ownLayer:
    "A layer of your own that waited on the style was refused as it was placed. Check the layer " +
    "handed to addLayer.",
  onMounted:
    "An onMounted hook failed as its slot was drawn again. Check what the hook throws or " +
    "rejects with.",
  redraw:
    "A Data API result held on the map failed to draw again. Check the result handed to the " +
    "map.",
  renderer:
    "The renderer reported an error with a value that is no Error: a validation report of the " +
    "style, or what a sprite load or a protocol of your own rejected with. Check the value this " +
    "error holds as its cause.",
  replay: "The map failed to draw its content again onto the style that loaded.",
  searchHighlight:
    "The map failed to draw the search result it was asked to highlight. Check the result " +
    "handed to setSearchHighlight.",
} as const;

/**
 * The source id of the Street View coverage raster, Google's own blue overlay of where panoramas
 * exist ({@link MountayaMap.setStreetviewCoverage}).
 *
 * Published, with the layer id and the tile address, because the ids are the only handle on a
 * layer this class adds and removes inside a deferred callback: a surface driving its own pegman,
 * or a test double standing in for this class, reads the three the real mount uses.
 */
export const STREETVIEW_COVERAGE_SOURCE = "sv-coverage";

/** The layer id of the Street View coverage raster ({@link STREETVIEW_COVERAGE_SOURCE}). */
export const STREETVIEW_COVERAGE_LAYER = "sv-coverage-layer";

/**
 * The address the Street View coverage raster's tiles are read from.
 *
 * Google serves these tiles with no key: only the panorama itself and the coverage lookup need a
 * Maps key. Showing them on a map is subject to Google's terms, which are the integrator's to
 * meet.
 */
export const STREETVIEW_COVERAGE_TILES =
  "https://mts1.googleapis.com/vt?hl=en-US&lyrs=svv&style=40,18&x={x}&y={y}&z={z}";

interface Mounted {
  readonly sourceIds: readonly string[];
  readonly layerIds: readonly string[];
  /**
   * The entry the slot's sources and layers were last drawn from.
   *
   * A GeoJSON slot is written against it, so a collection that did not change is not set again
   * and a layer whose paint did not change is not painted again. A base-map switch that fails
   * reads it to tell a slot still asking for what it has drawn from one that moved on.
   */
  readonly drawn: Desired;
}

/**
 * What a slot wants drawn: the intent that survives a style reload.
 *
 * Two kinds, because the map draws from two sources: a tile specification the Tile API
 * answered, and a feature collection built here (an itinerary preview, a search highlight, or
 * any Data API result). Both must replay after `setTerrain`, so both live in `desired`.
 *
 * Both, not just the tile kind. A GeoJSON slot recorded only into `mounted` is a preview or a
 * highlight the next base-map switch destroys and never brings back, silently, because nothing
 * errors when a layer simply is not there any more.
 */
type Desired =
  | {
      readonly kind: "tiles";
      readonly specification: TileSpecification;
      /**
       * The caller's post-mount hook, held with the intent rather than beside it.
       *
       * Held here for the same reason the specification is: the replay draws from `desired`
       * and nothing else, so a hook recorded anywhere else fires once and is never seen
       * again after a base-map switch, which is precisely the case it exists to cover.
       */
      readonly onMounted?: MountOptions["onMounted"];
      /**
       * The classic overlay the slot draws, held for the instant the map stamps the tiles of the
       * one the server stamps for ({@link MountayaMap.setInstant}), and none for every other
       * slot: an enrichment is never stamped. Held with the intent for the reason the hook is:
       * every drawing of the slot, a replay included, reads the pin as it stands then.
       */
      readonly overlay?: Overlay | undefined;
    }
  | {
      readonly kind: "geojson";
      readonly sourceId: string;
      readonly data: FeatureCollection;
      readonly layers: readonly AddLayerObject[];
      readonly rank: LayerRank;
    };

/** What a slot drawn from a feature collection built here wants drawn. */
type GeoJsonDesired = Extract<Desired, { kind: "geojson" }>;

/**
 * LiveState is what the style held as a base-map switch began: what each slot had drawn, and
 * the rank of every layer placed.
 *
 * A switch empties the registry before it asks for the next style, since MapLibre is about to
 * destroy every layer the registry names. A switch whose style never arrives leaves the style
 * that was there, layers included, and this is what the registry is given back from.
 */
interface LiveState {
  readonly mounted: ReadonlyMap<string, Mounted>;
  readonly ranks: ReadonlyMap<string, number>;
}

/**
 * unwrap pulls the payload out of the REST response envelope.
 *
 * Every JSON response is `{ data, extensions? }`, so a specification arrives one level down
 * from where a caller of this class thinks about it. Unwrapping in one place rather than at
 * each call site is what stops one of them from forgetting and passing the envelope to
 * `applySpecification`, which would find no `sources` and silently draw nothing.
 */
const unwrap = <T>(envelope: { data?: T | undefined }, what: string): T => {
  if (envelope.data === undefined) {
    throw new MountayaElementsError(`The ${what} response carried no data.`);
  }

  return envelope.data;
};

/** The refusal of a load of a map that closed holding no organization, or while one was waiting. */
const organizationClosedError = (): MountayaElementsError =>
  new MountayaElementsError(
    "loadOrganization: the map is closed and holds no organization; read it from a map that is open.",
  );

/**
 * sameContent tells a slot restating what it already asks for from a slot asking for something
 * else: the same entry, or the same tile sources under another post-mount hook.
 *
 * The sources are compared and never the specification holding them: an overlay is mounted
 * under a specification this class builds around the overlay's own sources on every call, so the
 * overlay restated arrives as a new specification over the same sources.
 */
const sameContent = (before: Desired | undefined, after: Desired | undefined): boolean =>
  before === after ||
  (before?.kind === "tiles" &&
    after?.kind === "tiles" &&
    before.specification.sources === after.specification.sources);

/**
 * A listener, with its payload erased.
 *
 * `never` is the bottom type, so every concrete handler is assignable to this and the map
 * below can hold all of them. It costs one cast in `emit`, which is the only place a
 * handler is called and the only place the key and the payload are known together: the
 * pairing the map itself cannot express. A per-event mapped type does not work here: the
 * handler position is contravariant, so the union collapses to `never`.
 */
type ErasedListener = (payload: never) => void;

/**
 * pointerLngLat reads where a pointer event happened, its longitude within [-180, 180].
 *
 * MapLibre reads a pointer over a copy of the world in that copy's longitudes (a meridian at
 * -170 reads 190), and a host saving the position would hand the API a longitude no place has.
 * The pixel is left as MapLibre reads it, since a hit-test is asked by it.
 */
const pointerLngLat = (event: MapMouseEvent): [number, number] => [
  wrapLongitudePastRange(event.lngLat.lng),
  event.lngLat.lat,
];

/**
 * MountayaMap is a Mountaya map on MapLibre: a container and a client draw a base map from the
 * layers manifest, and every layer added afterwards lands at its rank in {@link LayerRank}.
 *
 * It keeps what each slot asks for apart from what the style shows, so a base-map switch
 * ({@link MountayaMap.setTerrain}, {@link MountayaMap.setStyle}) draws every slot again, and a
 * map whose WebGL context is lost comes back whole. The renderer is {@link MountayaMap.raw}: a
 * source or a layer written there stays outside the rank registry and goes with the next
 * switch.
 *
 * The constructor throws {@link MountayaElementsError} for an option MapLibre cannot hold: a
 * camera pose, a zoom window or a pan lock it refuses, a number among `maplibre` that is not
 * finite, or a `terrainVariant` that is neither `"light"` nor `"dark"`. No renderer is built
 * then.
 *
 * @example
 * ```ts
 * import type { Mountaya } from "@mountaya/client";
 * import { MountayaMap } from "@mountaya/elements";
 *
 * declare const client: Mountaya;
 * declare const itineraryId: string;
 *
 * const map = new MountayaMap({ client, container: "map" });
 * await map.setItinerary(itineraryId, { fit: true });
 * ```
 */
export class MountayaMap {
  /**
   * The MapLibre map underneath.
   *
   * Deliberately public and deliberately named `raw`. A façade that hides its subject turns
   * every unwrapped capability into a feature request; naming the escape hatch means what this
   * class does not cover is a property access rather than a fork. Reaching for it is normal, but
   * a call that mutates sources or layers through it steps outside the rank registry, so its
   * result will not survive the next `setTerrain`.
   */
  readonly raw: RawMap;

  /**
   * Where a device fix comes from. The browser's own APIs unless the caller supplied a seam.
   *
   * Published rather than private, because the editor client and the studio's own tools both
   * ask it questions this class has no verb for (whether asking would prompt, and which reason
   * a refusal carried), and routing those through methods here would be wrappers over one object
   * the caller can simply hold.
   */
  readonly geolocation: GeolocationSeam;

  /** The glyph set markers draw from. Lucide unless the caller supplied their own. */
  readonly icons: IconProvider;

  private readonly client: MountayaMapOptions["client"];

  /**
   * The element the map was built in, as the `container` option names it, and null where an id
   * names no element of the document. Read once the map has loaded, by the probe that says a
   * container with no size in development ({@link warnOnCollapsedContainer}).
   */
  private readonly container: HTMLElement | null;

  /**
   * The requests made of each slot, and what each slot asks for: the DESIRED content, which
   * survives a style reload. `setStyle` destroys every source and layer on the map; it does not
   * destroy the caller's intent, so intent is kept there and replayed. Losing this distinction is
   * exactly the "my overlays vanished when I changed the base map" report.
   */
  private readonly requests = new SlotRequestEngine<Desired>((before, after) => {
    this.reportSlotChange(before, after);
  });

  /** The LIVE registrations, wiped and rebuilt on every style reload. */
  private readonly mounted = new Map<string, Mounted>();

  /** Which of the live layers are ours, and at what rank. The anchor resolver reads it. */
  private readonly layerRankById = new Map<string, number>();

  /**
   * The layers of the caller's own added while no style could take them, by id and in the order
   * each was last asked for: what {@link addLayer} was handed before any style had parsed, or while
   * MapLibre built one from scratch ({@link BaseMapSwitchEngine.isRebuilding}), until the next
   * style that loads takes it ({@link placePendingLayers}) or {@link removeLayer} withdraws it.
   */
  private readonly pendingLayers = new Map<
    string,
    {
      /** The edits {@link editLayer} made of the layer while it waited, merged in turn. */
      readonly edit?: StatedLayerPatch | undefined;
      readonly layer: AddLayerObject;
      readonly rank: LayerRank;
    }
  >();

  /**
   * The layers of the caller's own, by id, each with the rank it was last added at: every layer
   * {@link addLayer} placed or holds until a style takes it, until {@link removeLayer} takes it off.
   * What a base-map switch carries over to the style it brings in ({@link carryOwnLayers}).
   */
  private readonly ownLayers = new Map<string, LayerRank>();

  /**
   * The layers of the caller's own a base-map switch carried over and the map has not placed again
   * yet, by id, each as the style the switch left held it: read as the style the switch asked for
   * landed, and placed again at their ranks as that style's content is drawn again
   * ({@link placeCarriedLayers}).
   */
  private carriedLayers = new Map<string, LayerSpecification>();

  /** Markers are DOM elements owned by the map container, so they survive `setStyle`. */
  private readonly markers = new Map<string, maplibregl.Marker>();

  /**
   * Layers the caller has hidden, by id.
   *
   * Held as intent rather than read back off the style, for the same reason `desired`
   * exists: `setStyle` wipes every layer, and the replay re-adds them at their manifest
   * default. Without this a POI category switched off would come back the next time the
   * user changed base map, visibly, and with nothing to blame.
   */
  private readonly hiddenLayerIds = new Set<string>();

  /**
   * Whether the map shows the restricted stretches of the itineraries it draws: a host's word,
   * kept for every stretch drawn from here on, a base-map switch included
   * ({@link setAccessRestrictionsVisibility}).
   */
  private accessRestrictionsVisible = true;

  /**
   * The markers pinned, in the order they stack, each with what it was built from, so `editMarker`
   * has something to merge onto ({@link markersAdded}).
   */
  private pinned: readonly PinnedMarker[] = [];

  /**
   * What the preview, the highlight and the emphasis hold, for the same reason: `edit` needs a
   * base to patch ({@link geometrySlotsAfter}).
   */
  private geometrySlots: HeldGeometrySlots = emptyGeometrySlots;

  /**
   * How many times the search highlight was asked for, so a drawing that loads after a later call
   * draws nothing ({@link setSearchHighlight}).
   */
  private searchHighlightAsked = 0;

  /**
   * The map's listeners, typed by MapLibre's own events, and the deferral to the style a
   * base-map switch brings in ({@link MapEvents}).
   *
   * `on` and `once` attach a listener of the renderer that outlives every base-map switch and
   * comes off as the map is destroyed, where a handler handed to `map.raw.on` is the caller's to
   * detach. The map's own events (`moveend`, `click`, `styleload`) are {@link on}'s, already
   * typed and with longitudes read into [-180, 180].
   *
   * `afterStyleLoad` is how a caller driving its own layers defers to the style a switch brings
   * in: it is answered out of the state the map keeps as it switches, so a second engine over
   * the same renderer never learns of a switch and runs its work against the style being torn
   * down. A base-map switch that waits for a lost WebGL context to return is a switch announced
   * too: `isStyleReloading()` answers true from the step it starts to wait in, and work deferred
   * through `afterStyleLoad` is held until the style the switch brings in has loaded.
   */
  readonly events: MapEvents;

  /** The engine behind {@link events}, whose reloads and teardown are the map's own. */
  private readonly eventEngine: MapEventEngine;

  /** Every drawn Data API result, by slot id: the input, the result and the draw options. */
  private readonly analyses = new Map<string, HeldAnalysis>();

  /** The in-flight query per slot, so a re-call cancels its own rather than everyone's. */
  private readonly analysisAborts = new Map<string, AbortController>();

  private analysisSeq = 0;

  private readonly listeners = new Map<MountayaMapEvent, Set<ErasedListener>>();

  /**
   * The instant pinned for the classic overlay the server stamps ({@link setInstant}), or null with
   * none pinned, under which every overlay is drawn from the manifest's own addresses.
   */
  private instant: Date | null = null;

  /**
   * The rendition of a catalogue terrain the host asked for last, with the `terrainVariant`
   * option or {@link setTerrainVariant}: the variant {@link setTerrain} reads the style of from
   * the manifest, and the one {@link getTerrainVariant} answers where no catalogue terrain says.
   * A switch that fails leaves it as the host stated it.
   */
  private terrainVariant: TerrainVariant;

  /**
   * The manifest read in flight or answered, shared by every reader. A read that failed is
   * dropped as it fails, so the next reader asks again.
   */
  private manifest: Promise<Layers> | null = null;

  /**
   * The manifest once it has resolved, so `getLayers` can answer without waiting.
   *
   * Held beside the promise rather than instead of it: the promise is what de-duplicates
   * concurrent readers, and this is what lets a reader who is not the first answer in the same
   * tick. A caller re-reading the catalogue on every mount would otherwise be handed a promise
   * that resolves a microtask later even though the value has been in memory for minutes.
   */
  private resolvedManifest: Layers | undefined;

  /**
   * The organization whose studio scope the manifest is read for, sent as `organization_id`, or
   * null for the read that names none. {@link setLayersOrganization} moves it.
   */
  private layersOrganization: string | null = null;

  /**
   * The slug a {@link setTerrain} that is the latest base-map request was handed, while it reads
   * the manifest: null for the manifest's first terrain, and undefined once it has found its
   * terrain or refused, or while no such call stands. A {@link setTerrainVariant} asks for it
   * again.
   */
  private terrainRequest: { readonly slug: string | null } | undefined;

  /**
   * The slug the latest {@link setTerrain} was handed, null for the manifest's first terrain,
   * and undefined once the manifest refused it or a style of the host's own was asked for since.
   * A {@link setTerrainVariant} on a map that shows no base map asks for it again.
   */
  private terrainLastAsked: { readonly slug: string | null } | undefined;

  /** The base-map switch, and what the map does as its WebGL context is lost and returns. */
  private readonly baseMap: BaseMapSwitchEngine<LiveState>;

  /**
   * The latest base-map request, by a token no other shares. {@link setTerrain} reads the manifest
   * before it swaps while {@link setStyle} swaps at once, so a terrain switch that finds a later
   * switch asked for once the manifest answers yields to it rather than swapping the base map back.
   */
  private baseMapRequestCount = 0;

  /**
   * What each list getter last answered, by the getter and its argument, until the next
   * `displaychange` ({@link reportDisplayChange}).
   *
   * A getter read twice between two changes answers one array, which is what lets a reader hand
   * it to a store that compares snapshots by identity.
   */
  private readonly displayAnswers = new Map<string, readonly string[]>();

  private language: MapLanguage;

  /**
   * Where the pointer last moved to, until the next animation frame reads it for `featurehover`.
   * `null` once read, and while nothing listens.
   */
  private hoverPosition: { lngLat: [number, number]; point: [number, number] } | null = null;

  /** The animation frame the `featurehover` hit-test waits on, or `null` when none is asked. */
  private hoverFrame: number | null = null;

  private destroyed = false;

  /** The organization the map's read answered, or `null` until a load of it does. */
  private organization: Organization | null = null;

  /**
   * The refusals of access that stand, by the source each came from and null for one that names
   * none ({@link accessStandingAfter}). Kept from the map's construction, listened to or not, so
   * {@link isAccessRequired} answers a host handed the map after a refusal landed.
   */
  private refusals: StandingRefusals = new Set();

  /**
   * The credential each request the map's own transform claims left with, which a refusal of the
   * request is read against ({@link SentCredentialsEngine}). Undefined under a `transformRequest` of
   * the host's own, whose credential the map cannot read.
   */
  private sentCredentials: SentCredentialsEngine | undefined;

  /**
   * The waits on the style that are still open, each by the callback that settles it.
   *
   * The event engine drops the work it holds for a style when the map is torn down, since that
   * work would add to a style that is never coming. A call awaiting one of these is owed an
   * answer all the same, so {@link destroy} settles them, and each call then finds its request
   * superseded and draws nothing.
   */
  private readonly styleWaits = new Set<() => void>();

  /**
   * The resolved paint every layer this map stands up is drawn with.
   *
   * `MapPaint` rather than the patch: resolution happens once at construction, so what the layer
   * builders and the rank resolver read is a complete palette with no folding left to do.
   */
  private readonly paint: MapPaint;

  /**
   * Builds the renderer in `options.container` and asks for the base map: the `style` given, or
   * the catalogue terrain `terrain` names (the manifest's first by default).
   *
   * @param options What the map draws with and where, {@link MountayaMapOptions}.
   * @throws {MountayaElementsError} For an option MapLibre cannot hold, as the class states. No
   *   renderer is built then.
   */
  constructor(options: MountayaMapOptions) {
    this.client = options.client;
    this.container =
      typeof options.container === "string"
        ? (globalThis.document?.getElementById(options.container) ?? null)
        : options.container;
    // Resolved ONCE, here. Every layer this map stands up reads the result, so folding the
    // consumer's patch per call site would be one chance per site to fold a different one, and
    // the failure would be a casing that matched the itinerary on three of the four paths an
    // itinerary is drawn on, which is the exact drift `style/rules/itineraryLine.ts` exists to
    // prevent.
    this.paint = resolveMapPaint(options.paint);
    this.geolocation = options.geolocation ?? browserGeolocation();
    this.icons = options.icons ?? lucideIconProvider;
    this.terrainVariant = readTerrainVariant(
      options.terrainVariant ?? "light",
      "new MountayaMap",
      "terrainVariant",
    );
    // The client's language before the environment's: the client sends it with every request
    // this map makes, so labels read in the browser's instead would put two languages on one
    // map. The environment is read only where the client sends none.
    this.language =
      options.language ??
      clampMapLanguage(options.client.transport.requestLanguage ?? globalThis.navigator?.language);

    // Read before the map is built, so a view, a zoom window or a pan lock MapLibre cannot hold
    // is refused here, with no renderer to tear down and no WebGL context left behind.
    refuseNonFiniteAmong(options.maplibre, "new MountayaMap", "maplibre");
    const constraints = options.constraints;
    const view = readCameraPose(
      {
        bearing: options.bearing,
        center: options.center,
        pitch: options.pitch,
        zoom: options.zoom,
      },
      "new MountayaMap",
    );
    // The window is read against the one MapLibre builds the map with: the caller's own
    // MapLibre options where they state one, and MapLibre's defaults otherwise.
    const zoomLimits = readZoomLimits(
      constraints?.zoom,
      {
        max: options.maplibre?.maxZoom ?? MAP_ZOOM_DEFAULT_CEILING,
        min: options.maplibre?.minZoom ?? MAP_ZOOM_FLOOR,
      },
      "new MountayaMap({ constraints })",
    );
    const lock =
      constraints?.maxBounds == null
        ? constraints?.maxBounds
        : readMaxBounds(constraints.maxBounds);

    // Before the map, because MapLibre reads the worker URL when it stands the tile pipeline up
    // and never asks again. A consumer who set one keeps it; one who set none gets the worker
    // this package publishes rather than the 404 MapLibre's own detection resolves to under a
    // bundler. See {@link ensureMapLibreWorker} for why that detection cannot work there.
    ensureMapLibreWorker();

    this.raw = new maplibregl.Map({
      // MapLibre's own attribution control, on by default, with the Mountaya credit added.
      //
      // Per-source `attribution` strings reach it on their own, since `tileSourceSpec` forwards
      // what the manifest declares, but terrain variants carry none, so a map showing only a
      // base map would credit nobody, which is the one state the tile licences do not allow.
      // `customAttribution` is the backstop and always applies.
      //
      // Named before the caller's own MapLibre options, and it is the one default they replace:
      // an integrator who composes their own credit line writes
      // `maplibre: { attributionControl: false }` and takes responsibility for the licence.
      //
      // `compact` is named only where the caller stated a form: left out, MapLibre picks the form
      // by the canvas's width, and a key holding `undefined` would read as a stated one. A credit
      // line collapsed from the start is a compact one; the map closes it (collapseCredits).
      attributionControl: {
        customAttribution: BASEMAP_ATTRIBUTION,
        ...(options.compactAttribution === undefined
          ? {}
          : { compact: options.compactAttribution !== false }),
      },
      // The caller's own MapLibre options, before everything the map states for itself, so they
      // add to it and replace none of it. Applied last, one key here would replace the derived
      // transform, and every tile would leave with no credential and nothing thrown.
      ...options.maplibre,
      // Camera keys are spread only where the caller stated one, never named holding `undefined`.
      // MapLibre merges its options over its defaults and keeps a key whose value is
      // `undefined`, so naming one the caller left out replaces the default with `undefined`,
      // and the constructor hands it to `jumpTo`. MapLibre 6.10 reads an `undefined` bearing
      // or pitch there as absent (`rendererPremises.test.ts` holds it to that), so the map
      // faces north and looks straight down either way. The spread costs nothing and is what
      // stands between a release that coerces the key, `+undefined` being NaN, and a blank
      // canvas with nothing thrown.
      ...view,
      // The zoom window is part of what the map is built with, so the camera is born inside it
      // and no limit is written afterwards in an order MapLibre could refuse.
      ...(zoomLimits.max === undefined ? {} : { maxZoom: zoomLimits.max }),
      ...(zoomLimits.min === undefined ? {} : { minZoom: zoomLimits.min }),
      container: options.container,
      // A style is required at construction and the manifest has not been read yet, so the
      // map starts on an empty one and swaps to the real terrain as soon as the manifest
      // answers. Starting empty rather than on a hardcoded URL keeps the terrain catalogue
      // the single source of truth for what a base map is.
      style: options.style ?? { layers: [], sources: {}, version: 8 },
      // The caller's transform where one is given, and otherwise the one derived from the client.
      // Last, with the container and the style, because these are what the map is: no key of
      // the caller's MapLibre options stands in for any of them.
      transformRequest: options.transformRequest ?? this.buildTransformRequest(options),
    });

    this.eventEngine = new MapEventEngine(this.raw);
    this.events = this.eventEngine;
    // The itinerary and POI tiles name a marker sprite by id (`section-icon-hut-1c7ed6`), and a
    // style holds none of them: the map draws each one its style asks for from its own glyph set,
    // in the colour the id names. The stripes the map draws an itinerary's restricted stretches
    // with name a pattern of the stretch's kind (`road-access-stripe-permit`), the map's own
    // image, answered the same way. An editor mounted over the map replaces this resolver with
    // one that answers its own images as well as these.
    //
    // The drawing is loaded as the style first names an image the map does not hold, so a map
    // whose style names none never loads it. MapLibre awaits the answer before it lays the symbol
    // out, and a load that fails leaves the image missing, as a sprite that cannot be drawn does.
    this.eventEngine.setMissingImageResolver((id) =>
      id.startsWith(ROAD_ACCESS_STRIPE_IMAGE_PREFIX)
        ? import("../rules/stripeImage.js").then(
            ({ answerRoadAccessStripe }) => {
              answerRoadAccessStripe(this.raw, id);
            },
            () => undefined,
          )
        : import("../rules/markerSprite.js").then(
            ({ answerMarkerImage }) => answerMarkerImage(this.raw, id, this.icons),
            () => undefined,
          ),
    );
    // The map waits on its first style itself, ahead of its own listeners. The event engine
    // counts a style as parsed from a wait it was asked for and from no listener of its own, so
    // on a map nothing had waited on, the first drawing asked for after `style.load` with tiles
    // in flight would wait for the next idle. With this wait in place the engine hears that
    // `style.load`, and hears it before the `styleload` handlers that draw.
    this.eventEngine.afterStyleLoad(() => {});
    // A style of the host's own is the base map from here, until a switch replaces it or it fails
    // to load. The empty style a catalogue terrain is fetched over is none.
    this.baseMap = new BaseMapSwitchEngine<LiveState>(
      {
        applyLanguage: () => {
          this.applyLanguage();
        },
        carryOwnLayers: () => this.ownLayersCarrier(),
        emptyLive: () => {
          this.mounted.clear();
          this.layerRankById.clear();
        },
        events: this.eventEngine,
        forgetLive: () => {
          this.forgetLive();
        },
        hiddenLayers: () => new Set(this.hiddenLayerIds),
        isDestroyed: () => this.destroyed,
        keepLive: (held) => {
          this.keepLive(held);
        },
        liveState: () => ({ mounted: new Map(this.mounted), ranks: new Map(this.layerRankById) }),
        placePendingLayers: () => {
          this.placePendingLayers();
        },
        raw: this.raw,
        replay: () => this.replay(),
        replayUnawaited: () => {
          // Nobody awaits this replay, so a failure of it is reported where one nobody awaits goes.
          this.replay().catch((error: unknown) => {
            this.emit("error", { error: errorFrom(error, unawaitedFailures.replay) });
          });
        },
        reportError: (error) => {
          this.emit("error", { error });
        },
        reportStyleLoad: () => {
          this.emit("styleload", undefined);
        },
        returnFromLostContext: (lost) => {
          this.returnFromLostContext(lost);
        },
        showCoverage: (paint) => {
          this.setStreetviewCoverage(true, paint);
        },
      },
      options.style === undefined
        ? null
        : { style: options.style, terrain: null, transformStyle: undefined },
    );
    this.bindMapEvents();
    if (options.compactAttribution === "collapsed") {
      this.collapseCredits();
    }

    if (lock !== undefined) {
      this.raw.setMaxBounds(lock);
    }

    if (options.style === undefined) {
      // Fire and forget: the map is usable (and interactive) before the base map lands, and
      // a constructor cannot await. A failure surfaces on an event rather than as an unhandled
      // rejection, and never before this constructor returns, so a listener attached as soon as
      // the map is built hears it.
      void this.setTerrain(options.terrain ?? null).catch((error: unknown) => {
        this.reportBaseMapFailure(error);
      });
    }
  }

  // ---------------------------------------------------------------------------------------
  // Content
  // ---------------------------------------------------------------------------------------

  /**
   * Draws one itinerary, and frames it when `fit` asks. Replaces whichever was drawn before;
   * `null` clears.
   *
   * The latest call wins, whatever order the loads answer in: a load an earlier call started
   * draws nothing once a later call or a clear has been made, so `setItinerary("A")` then
   * `setItinerary("B")` leaves B drawn even when A answers last. A base-map switch made while a
   * load is in flight draws the latest call too, and never a superseded one. Every `set`, `add`
   * and toggle on this map that loads before it draws keeps the same rule, and a Data API `add`
   * or `edit` whose result is cleared or removed while its query is in flight has that query
   * cancelled.
   *
   * The answer says which happened. `drawn` is true when this call's itinerary is the one on the
   * map as the call resolves, and false when the call drew nothing: a later call or a clear
   * superseded it, the map was destroyed, or the call was itself the clear. A call superseded
   * while it holds its specification and waits on the style resolves as it is superseded, with
   * that style still to load, and one superseded while its read is out resolves as the read
   * answers.
   *
   * `fit` frames the camera on the itinerary in the step this call's drawing reaches the map,
   * and never for a call that drew nothing. The box is the one the itinerary's geometry spans,
   * which the map reads through its client beside the specification, and only when `fit` is
   * asked for: a call with no `fit` makes the one read. An itinerary whose segments hold no
   * geometry yet is drawn and frames nothing, and a base-map switch replays the drawing and
   * leaves the camera where it is. `fit` takes the itinerary's id. An itinerary's specification
   * states no bounds (a collection's is the one that carries a `bbox`, which
   * {@link setCollection} frames), so one handed over with `fit` is refused with nothing drawn:
   * frame it with {@link fitBounds} from bounds you hold.
   *
   * `signal` withdraws the call. It is handed to every read the call makes through the client,
   * and an abort made while the call is loading or waiting on the style rejects with the signal's
   * reason as the signal aborts, whether or not that style ever loads. The call draws nothing,
   * frames nothing and leaves the slot as it was: what the slot had drawn stays drawn, and a call
   * this one superseded, still loading or waiting on the style, has the slot back and draws as if
   * this one had not been made. That earlier call stays unresolved for as long as this one may
   * still give the slot back: until this one has drawn, been withdrawn or ended, or until a call
   * carrying no signal, or a clear, takes the slot for good, which resolves it with
   * `{ drawn: false }` at once. A call aborted after a later one superseded it has no slot to
   * give back. A signal that has already aborted rejects at once, with nothing read and nothing
   * cleared, and an abort made once the itinerary is drawn changes nothing.
   *
   * A read the client fails is no withdrawal. The call rejects with the client's error, the slot
   * keeps what it had drawn, and a call this one superseded stays superseded.
   *
   * @param itinerary The itinerary's id, a specification already held, or `null` to clear.
   * @param options `fit` frames the itinerary once it is drawn, and `signal` withdraws the call.
   * @returns Whether this call's itinerary is the one drawn.
   * @throws {MountayaElementsError} When `fit` is asked for with a specification, when it is
   *   neither a boolean nor an object of options, and when it states options {@link fitBounds}
   *   refuses. Nothing is read, drawn or cleared.
   * @throws The signal's reason, when `signal` aborts before the itinerary is drawn, and
   *   whatever a read through the client rejects with.
   *
   * @example
   * ```ts
   * import type { MountayaMap } from "@mountaya/elements";
   *
   * declare const map: MountayaMap;
   * declare const itineraryId: string;
   * declare const signal: AbortSignal;
   *
   * // Drawn, and framed with no ease: this is where the itinerary opens.
   * const { drawn } = await map.setItinerary(itineraryId, {
   *   fit: { duration: 0, maxZoom: 15, padding: 48 },
   *   signal,
   * });
   * ```
   */
  async setItinerary(
    itinerary: Renderable,
    options: ItineraryDrawOptions = {},
  ): Promise<{ readonly drawn: boolean }> {
    // A destroyed map is inert: it refuses nothing, and reads nothing for a drawing nobody sees.
    if (this.destroyed) {
      return { drawn: false };
    }

    const fit = readFit(options.fit, "setItinerary({ fit })");
    if (fit !== undefined && itinerary !== null && typeof itinerary !== "string") {
      throw new MountayaElementsError(
        "setItinerary: fit frames an itinerary named by its id, whose geometry the map reads " +
          "through its client, and an itinerary's specification states no bounds. Pass the " +
          "itinerary's id, or leave fit out and frame the itinerary with fitBounds.",
      );
    }

    // What the itinerary's geometry spans, read beside the specification when a fit is asked for.
    let bounds: BoundingBox | null = null;
    const drawn = await this.setSlot(
      slots.ITINERARY,
      itinerary,
      async (id, signal) => {
        const [specification, spanned] = await Promise.all([
          this.client.tiles.getItinerarySpecification({ itinerary_id: id }, { signal }),
          fit === undefined ? null : this.itineraryBounds(id, signal),
        ]);
        bounds = spanned;

        return unwrap(specification, "itinerary");
      },
      options.signal,
      () => {
        if (fit !== undefined && bounds !== null) {
          this.fitBounds(bounds, fit);
        }
      },
    );

    return { drawn };
  }

  /**
   * Draws one collection: every itinerary and zone it holds. Replaces whichever was drawn
   * before; `null` clears.
   *
   * The latest call wins, whatever order the loads answer in, and the answer says which happened,
   * as {@link setItinerary} states: `drawn` is true when this call's collection is the one on the
   * map as the call resolves.
   *
   * `fit` frames the camera on the collection in the step this call's drawing reaches the map,
   * and never for a call that drew nothing, as it frames an itinerary. The box is the
   * specification's own `bbox`, the extent of the itineraries the collection's tiles draw, so the
   * fit reads nothing more, and a specification already held frames the same way. A
   * specification whose `bbox` is null or absent (its tiles draw no itinerary) is drawn and
   * frames nothing, and a base-map switch replays the drawing and leaves the camera where it is.
   *
   * `signal` withdraws the call, as it withdraws {@link setItinerary}: it is handed to the read,
   * and an abort made before the collection is drawn rejects with the signal's reason and leaves
   * the slot as it was.
   *
   * @param collection The collection's id, a specification already held, or `null` to clear.
   * @param options `fit` frames the collection once it is drawn, and `signal` withdraws the call.
   * @returns Whether this call's collection is the one drawn.
   * @throws {MountayaElementsError} When `fit` is neither a boolean nor an object of options,
   *   and when it states options {@link fitBounds} refuses. Nothing is read, drawn or cleared.
   * @throws The signal's reason, when `signal` aborts before the collection is drawn, and
   *   whatever the read through the client rejects with.
   *
   * @example
   * ```ts
   * import type { MountayaMap } from "@mountaya/elements";
   *
   * declare const map: MountayaMap;
   * declare const collectionId: string;
   *
   * // Drawn, and framed with no ease on every itinerary it holds.
   * const { drawn } = await map.setCollection(collectionId, {
   *   fit: { duration: 0, padding: 48 },
   * });
   * ```
   */
  async setCollection(
    collection: Renderable,
    options: CollectionDrawOptions = {},
  ): Promise<{ readonly drawn: boolean }> {
    // A destroyed map is inert: it refuses nothing, and reads nothing for a drawing nobody sees.
    if (this.destroyed) {
      return { drawn: false };
    }

    const fit = readFit(options.fit, "setCollection({ fit })");
    // The extent the drawn specification states, read off the one in hand or off the answer,
    // with a box across the antimeridian written east past 180, as every box here is.
    let bounds: BoundingBox | null =
      collection === null || typeof collection === "string"
        ? null
        : specificationBounds(collection.bbox ?? null);
    const drawn = await this.setSlot(
      slots.COLLECTION,
      collection,
      async (id, signal) => {
        const specification = unwrap(
          await this.client.tiles.getCollectionSpecification({ collection_id: id }, { signal }),
          "collection",
        );
        bounds = specificationBounds(specification.bbox ?? null);

        return specification;
      },
      options.signal,
      () => {
        if (fit !== undefined && bounds !== null) {
          this.fitBounds(bounds, fit);
        }
      },
    );

    return { drawn };
  }

  /**
   * clearItinerary, clearCollection and clearOverlay are the explicit clears, one per `set`.
   *
   * `set*(null)` does the same thing; these are the readable form, and the form that pairs with
   * `remove*` on the `add` families.
   *
   * **None of these three has an `edit`, deliberately.** An itinerary, a collection and an
   * overlay are each named by an id or a slug and nothing else: there is no structured input to
   * merge a partial onto, so `editItinerary(id)` would be `setItinerary(id)` under a second name.
   * `edit` earns its place only where the resource holds an input worth patching: the analysis
   * results, the preview, the highlight and a marker.
   */
  clearItinerary(): void {
    this.unmount(slots.ITINERARY);
  }

  /** Clears the collection drawn, as `setCollection(null)` does. */
  clearCollection(): void {
    this.unmount(slots.COLLECTION);
  }

  /** Clears the classic overlay drawn, as `setOverlay(null)` does. */
  clearOverlay(): void {
    this.unmount(slots.OVERLAY);
  }

  /**
   * Toggles the aggregate itineraries layer: the itineraries of the credential's own scope, every
   * one of its organization's under a key or a share token, and a signed-in person's personal
   * space under their session. A map that follows another studio scope reads the layers catalog
   * for it instead ({@link MountayaMap.setLayersOrganization}).
   */
  async setItineraries(on: boolean): Promise<void> {
    await this.toggleSlot(slots.ITINERARIES, on, async () =>
      unwrap(await this.client.tiles.getItinerariesSpecification(), "itineraries"),
    );
  }

  /**
   * Toggles the zones layer: the zones of the credential's own scope, as
   * {@link MountayaMap.setItineraries} reads it.
   */
  async setZones(on: boolean): Promise<void> {
    await this.toggleSlot(slots.ZONES, on, async () =>
      unwrap(await this.client.tiles.getZonesSpecification(), "zones"),
    );
  }

  /**
   * Switches the base map, by terrain slug.
   *
   * This is a `setStyle` underneath, so MapLibre destroys every source and layer first. The
   * façade replays the desired content once the new style loads, which is what makes the
   * switch look like a base-map change rather than like the map emptying itself. Passing
   * `null` selects the manifest's first terrain, which is what a map with no explicit
   * choice starts on. The terrain is drawn in the variant the host asked for last, with the
   * `terrainVariant` option or {@link setTerrainVariant}.
   *
   * The latest base-map request wins: a `setTerrain` or {@link setStyle} asked for while this one
   * reads the manifest is the one shown, and this one resolves without swapping.
   *
   * A style document that cannot be fetched is no rejection here: the failure is MapLibre's, and
   * arrives on the `error` event, or on `accessrequired` when the API refused it. The call then
   * resolves with the base map the reader had still on the map and everything drawn on it in
   * place, {@link getTerrain} keeps naming that one, and the terrain that failed can be asked
   * for again.
   *
   * The call gives up the same way on a document that is only slow, when the map reports an
   * error of its own and settles before the document lands: a tile of the style still shown
   * that fails. The document then arrives after the call resolved. The map takes it as the base
   * map it is: {@link getTerrain} names its terrain from then on, everything drawn is replayed
   * onto it, and `styleload` is emitted. A base-map request made in between is the later one
   * and wins: the terrain still shown, asked for again, is asked of MapLibre again, which drops
   * the slow document.
   *
   * A switch asked for before the style the map was built with has loaded, or failed to, waits
   * for that style, and {@link getTerrain} names the terrain on its way meanwhile. One asked for
   * after that style failed, from an `error` handler included, waits on nothing.
   *
   * A switch asked for while the map's WebGL context is lost is made once the context is back
   * and the style the map had has loaded again, since MapLibre sets that style over any other as
   * the context returns. The call settles once its switch is made, {@link getTerrain} names the
   * terrain asked for throughout, and the latest request made meanwhile is the one made. A
   * switch whose document was on its way as the context was lost is made again the same way.
   * MapLibre sets a style again only where the style on the map had loaded as the context was
   * lost. Where it had not (the style the map was built with failed to load, or a style was
   * still being built), the switch is made as the context returns, from its document alone.
   * Work queued through `events.afterStyleLoad` while the switch waits is held for the style the
   * switch brings in, as it is behind a switch made at once, and never runs on the style the
   * context brings back.
   *
   * **An unknown slug throws, on purpose.** A slug the manifest does not hold throws
   * {@link MountayaElementsNotFoundError}, naming the slugs it does hold: the slug here is an
   * argument a developer wrote, and a typo is worth failing on. `resolveBaseTerrain` in
   * `@mountaya/studio` gives the other answer to the same question and falls back to the
   * manifest's first terrain, since the slug a studio holds is a stored preference read against
   * a manifest that can change. The difference is deliberate, and the answers are not to be
   * merged.
   *
   * @param slug The terrain's slug as the manifest spells it, or `null` for the manifest's first
   *   terrain.
   * @throws {MountayaElementsNotFoundError} When the manifest holds no terrain named `slug`, or
   *   lists none at all.
   * @throws {MountayaElementsError} When the map is destroyed before a switch that waits for a
   *   lost WebGL context to return is made.
   */
  async setTerrain(slug: string | null): Promise<void> {
    if (this.destroyed) {
      return;
    }

    const request = ++this.baseMapRequestCount;
    const asked = { slug };
    this.terrainRequest = asked;
    this.terrainLastAsked = asked;
    let terrain: { readonly slug: string; readonly style: string };
    try {
      const layers = await this.loadLayers();
      // In the variant asked for last, as the manifest answers: a variant asked for while the
      // manifest was read is the one drawn.
      const found = baseMapOf(layers.terrains, slug, this.terrainVariant);
      if (found === undefined) {
        // A refused slug is never the terrain a later variant switch asks for again.
        if (this.terrainLastAsked === asked) {
          this.terrainLastAsked = undefined;
        }
        throw new MountayaElementsNotFoundError(
          slug === null
            ? "The layers manifest lists no terrains, so there is no base map to show."
            : `No terrain named "${slug}". Available: ${layers.terrains.map((t) => t.slug).join(", ")}.`,
        );
      }
      terrain = found;
    } finally {
      if (request === this.baseMapRequestCount) {
        this.terrainRequest = undefined;
      }
    }

    if (request !== this.baseMapRequestCount) {
      return;
    }

    // The terrain the map is already on, in the variant asked for, needs no swap, unless a switch
    // given up on may still land ({@link BaseMapSwitchEngine.isAsking}): asked for this one again,
    // MapLibre drops that document, so the later request is the one that stands.
    const { style } = terrain;
    if (this.baseMap.isAsking(terrain.slug, style)) {
      return;
    }

    this.baseMap.ask({ style, terrain: terrain.slug, transformStyle: undefined });

    await this.baseMap.swap(style, undefined, terrain.slug);
  }

  /**
   * Swaps the base style for one you name, keeping everything drawn on top of it.
   *
   * {@link setTerrain} covers the catalogue; this covers the style that is not in it: your
   * own cartography, a third-party base map, or a catalogue terrain whose fetched style
   * document you need to amend on the way in. `transformStyle` is MapLibre's own hook: it
   * receives the style after it is fetched and before it is committed, which is the only point
   * at which a source can be added to the style document itself rather than to the map on top
   * of it. Injecting a DEM for 3D relief is that case. Its `previous` is the style on the map as
   * MapLibre serializes it, every source and layer drawn onto it included, less the one source
   * the map marks a switch with, so a hook that carries the sources of `previous` over carries
   * no marker of the map's.
   *
   * Going through here rather than through `map.raw.setStyle` is what keeps the map's
   * contents. MapLibre destroys every source and layer on a swap, so a bare `setStyle` leaves
   * the itinerary, the overlays and the enrichments gone, silently, because nothing errors
   * when a layer simply is not there. This announces the swap, waits for the new style, and
   * replays the desired set onto it.
   *
   * Layers you added yourself with {@link addLayer} are carried over with the sources they draw
   * from, as {@link addLayer} states, and everything this package drew comes back on its own.
   *
   * The latest base-map request wins, as {@link setTerrain} states: a terrain switch still reading
   * the manifest when this is called resolves without swapping.
   *
   * A style that cannot be fetched is reported as {@link setTerrain} states it, on `error`, and
   * the style on the map stays. A style MapLibre refuses as it is handed over rejects with
   * MapLibre's own error. Either way {@link getTerrain} goes back to the terrain still shown. A
   * style that arrives after the call gave up on it, and a call made before the style the map
   * was built with has loaded, are handled as {@link setTerrain} states too.
   *
   * A `transformStyle` that throws rejects the call with what it threw. The style on the map
   * stays, with everything drawn on it, {@link getTerrain} keeps naming the terrain still shown,
   * and neither `styleload` nor `error` is emitted: the failure is the call's own. What was asked
   * for while the document was fetched is drawn onto the style that stayed, and the map takes
   * the next switch as it takes any.
   *
   * A switch asked for while the map's WebGL context is lost is made once the context is back, and
   * the call settles then, as {@link setTerrain} states. A `transformStyle` then reads, as its
   * `previous`, the style the context brought back, and `undefined` where MapLibre brought none
   * back. Work queued through `events.afterStyleLoad` right behind the call runs on the style the
   * switch brings in, as it does on a map that holds its context.
   *
   * A switch asked for after the style the map was built with failed to load is made from the
   * document alone, and its `transformStyle` reads `undefined` as `previous`: no style has
   * loaded on the map for the hook to be handed.
   *
   * @throws What `transformStyle` threw, as thrown.
   * @throws {MountayaElementsError} When the map is destroyed before a switch that waits for a
   *   lost WebGL context to return is made.
   */
  async setStyle(
    style: StyleSpecification | string,
    options: { readonly transformStyle?: TransformStyleFunction | undefined } = {},
  ): Promise<void> {
    if (this.destroyed) {
      return;
    }

    // The map shows no catalogue terrain from here. Left naming one, the next setTerrain for
    // that slug would match its own early return and skip the swap, leaving this style up and
    // reporting success.
    this.baseMap.ask({ style, terrain: null, transformStyle: options.transformStyle });
    this.terrainRequest = undefined;
    this.terrainLastAsked = undefined;
    // A terrain switch still reading the manifest is the older request and yields to this one.
    this.baseMapRequestCount += 1;

    await this.baseMap.swap(style, options.transformStyle, null);
  }

  /**
   * The slug of the catalogue terrain the base map is on, or `null` when it is on none: before
   * the first terrain is found in the manifest, and under a style of the host's own (the `style`
   * option, {@link setStyle}).
   *
   * It answers the latest {@link setTerrain} from the moment that call finds its terrain in the
   * manifest, while the style is still on its way, so a picker marks the terrain the map is
   * switching to and never the one it is leaving. A switch whose style does not arrive gives the
   * answer back to the base map still shown, and takes it again if the style arrives after all
   * ({@link setTerrain}). A switch that waits for a lost WebGL context to return keeps the
   * answer while it waits.
   *
   * @returns The terrain's slug as the manifest spells it, or `null`.
   */
  getTerrain(): string | null {
    return this.baseMap.askedTerrain();
  }

  /**
   * Switches the base map to the light or the dark variant of its catalogue terrain, apart from
   * any colour scheme of the page around it.
   *
   * The variant is the terrain's own rendition, as the layers manifest lists it: which one a map
   * draws is the host's call, made here or with the `terrainVariant` option, and never read off
   * the page's colour scheme. The terrain {@link getTerrain} names, or the one a
   * {@link setTerrain} still reading the manifest asks for, is asked for again in this variant
   * through the same switch {@link setTerrain} makes, so everything drawn is replayed onto it and
   * {@link getTerrain} keeps naming it. On a map that shows no base map, because the document of
   * the terrain it was built with or last asked for did not arrive, or the manifest could not be
   * read for it, that terrain is asked for again. A terrain whose two variants are one style, and
   * the variant already drawn, ask the renderer for nothing.
   *
   * The variant stands as the host's word, whatever the switch does: every later
   * {@link setTerrain} draws its terrain in it, after a {@link setStyle} as well. A document of
   * the variant that does not arrive is handled as {@link setTerrain} states,
   * {@link getTerrainVariant} names the variant still drawn, and the same call made again asks for
   * it again.
   *
   * Under a style of the host's own (the `style` option, {@link setStyle}), and on a map that
   * shows no base map because the manifest refused the terrain asked for last as unknown, nothing
   * is switched, and the next {@link setTerrain} draws its terrain in this variant.
   *
   * @param variant `"light"` or `"dark"`.
   * @throws {MountayaElementsError} When `variant` is neither. Nothing changes.
   * @throws {MountayaElementsNotFoundError} As {@link setTerrain} throws, for the terrain asked
   *   for again. That and a manifest read that fails leave the base map as it is, and the variant
   *   stands for the next {@link setTerrain}.
   */
  async setTerrainVariant(variant: TerrainVariant): Promise<void> {
    const read = readTerrainVariant(variant, "setTerrainVariant", "variant");
    if (this.destroyed) {
      return;
    }

    this.terrainVariant = read;
    const asked = this.terrainToAskAgain();
    if (asked !== undefined) {
      await this.setTerrain(asked.slug);
    }
  }

  /**
   * The variant of a catalogue terrain the map draws: the variant of the terrain
   * {@link getTerrain} names, on its way or shown, and otherwise the variant the next
   * {@link setTerrain} draws in, which is the one the host asked for last. `"light"` unless the
   * host asked for dark.
   *
   * A terrain whose two variants are one style is drawn in the variant asked for last. A switch
   * whose document does not arrive gives the answer back to the variant still drawn, and takes it
   * again if the document arrives after all, as {@link getTerrain} does.
   */
  getTerrainVariant(): TerrainVariant {
    const slug = this.baseMap.askedTerrain();
    const terrain =
      slug === null
        ? undefined
        : this.resolvedManifest?.terrains.find((listed) => listed.slug === slug);
    const drawn =
      terrain === undefined ? undefined : terrainVariantOfStyle(terrain, this.baseMap.askedStyle());

    return drawn ?? this.terrainVariant;
  }

  /**
   * What the map credits: Mountaya, always and first, then each source of the style it shows
   * that a layer draws at the camera's zoom, by the credit that source states, in the order the
   * style lists its sources. Each credit is listed once, compared by its exact text, so a
   * Mountaya source stating Mountaya's credit adds nothing, and a credit that is blank is left
   * out.
   *
   * A credit is markup, which the renderer's own credit line renders as such. A host that draws
   * its own credit line, having turned the renderer's off (`maplibre: { attributionControl: false }`),
   * reads the credits it owes here, and reads them again as the camera, the style or a source
   * moves. The credit of a source the renderer reads from its TileJSON is listed once that
   * TileJSON has arrived.
   *
   * @returns The credits, each as its source states it. Before a style has loaded, and once the
   *   map is destroyed, the map draws no source, and Mountaya's credit is the one listed.
   */
  getCredits(): readonly string[] {
    if (this.destroyed) {
      return mapCredits([]);
    }

    // MapLibre answers no style where none has loaded, whatever its type says.
    const style: StyleSpecification | undefined = this.raw.getStyle();

    return mapCredits(
      creditedSourcesOf(style, this.raw.getZoom(), (id) => this.raw.getSource(id)?.attribution),
    );
  }

  /**
   * terrainToAskAgain answers the terrain a {@link setTerrainVariant} asks for again: the one a
   * {@link setTerrain} still reading the manifest asks for, the one {@link getTerrain} names, or,
   * on a map that shows no base map, the one asked for last that the manifest did not refuse.
   * Undefined where none stands, under a style of the host's own included.
   */
  private terrainToAskAgain(): { readonly slug: string | null } | undefined {
    if (this.terrainRequest !== undefined) {
      return this.terrainRequest;
    }

    const shown = this.baseMap.askedTerrain();
    if (shown !== null) {
      return { slug: shown };
    }

    return this.baseMap.asksOwnStyle() ? undefined : this.terrainLastAsked;
  }

  /**
   * Draws one classic overlay, by slug. Replaces whichever was drawn before; `null` clears.
   *
   * Classic overlays are exclusive by contract: slope, snow depth and avalanche risk each
   * repaint the same ground, so two at once is a muddle rather than a composition. Overlays
   * that *do* compose are enrichments, and they take `addEnrichment` instead. The manifest
   * says which is which; this is not a convention a caller has to remember.
   *
   * @throws {MountayaElementsNotFoundError} When the manifest holds no classic overlay named
   *   `slug`. An enrichment's slug is refused too, since drawn here it would take the slot
   *   classic overlays share. The message names the classic overlays it does hold.
   */
  async setOverlay(slug: string | null): Promise<void> {
    if (this.destroyed) {
      return;
    }

    if (slug === null) {
      this.unmount(slots.OVERLAY);

      return;
    }

    // A manifest in hand names the overlay in this same step, so the mount is the one request
    // made for the slot, and an overlay restated is no change.
    if (this.resolvedManifest !== undefined) {
      await this.setOverlaySpecification(requireOverlay(this.resolvedManifest, slug, "classic"));

      return;
    }

    const overlay = await this.readOverlayForSlot(slots.OVERLAY, slug, "classic");
    if (overlay !== null) {
      await this.setOverlaySpecification(overlay);
    }
  }

  /**
   * Draws one classic overlay you already hold, without reading the manifest.
   *
   * {@link setOverlay} names a slug and resolves it against `/v1/tile-layers`; this takes the
   * resolved entry. The path for an application that already holds the manifest (read
   * through a query client, a store, or a payload rendered on a server), for which the slug
   * form buys a second read of bytes that are in hand, and a first one on a map that would
   * otherwise never need the manifest at all.
   *
   * {@link setSpecification} also draws bytes you hold, and is the wrong tool here: it
   * mounts under a name of yours, so the overlay lands beside this package's overlay slot
   * rather than in it. What that costs is every behaviour attached to the slot:
   * {@link clearOverlay} and `setOverlay(null)` stop clearing it, and a later overlay stacks
   * on top instead of replacing it, which is the one composition classic overlays exist to
   * prevent. Going through here keeps all of it.
   *
   * The overlay names its own slot, so there is no slug to pass. The camera eases into the
   * layers' zoom window exactly as the slug form does.
   */
  async setOverlaySpecification(overlay: Overlay, options: MountOptions = {}): Promise<void> {
    if (this.destroyed) {
      return;
    }

    const specification: TileSpecification = { sources: overlay.sources };
    const drawn = await this.mount(slots.OVERLAY, {
      kind: "tiles",
      onMounted: options.onMounted,
      overlay,
      specification,
    });
    if (drawn) {
      this.easeIntoZoomRange(specification);
    }
  }

  /**
   * Adds one enrichment overlay on top of whatever is already drawn.
   *
   * `add`, not `set`, because enrichments stack: hillshade under a slope overlay under an
   * itinerary is a legitimate and common composition. Each holds its own slot, so adding a
   * second does not disturb the first.
   *
   * @throws {MountayaElementsNotFoundError} When the manifest holds no enrichment named `slug`.
   *   A classic overlay's slug is refused too, since added here it would stack with the one
   *   {@link setOverlay} draws. The message names the enrichments it does hold.
   */
  async addEnrichment(slug: string): Promise<void> {
    if (this.destroyed) {
      return;
    }

    // A manifest in hand names the enrichment in this same step, as setOverlay notes.
    if (this.resolvedManifest !== undefined) {
      await this.addEnrichmentSpecification(
        requireOverlay(this.resolvedManifest, slug, "enrichment"),
      );

      return;
    }

    const overlay = await this.readOverlayForSlot(
      `${ENRICHMENT_SLOT_PREFIX}${slug}`,
      slug,
      "enrichment",
    );
    if (overlay !== null) {
      await this.addEnrichmentSpecification(overlay);
    }
  }

  /**
   * Adds one enrichment overlay you already hold, without reading the manifest.
   *
   * The no-fetch sibling of {@link addEnrichment}, for the same holder of the manifest
   * {@link setOverlaySpecification} serves, and it stacks the same way.
   *
   * The slot is named from `overlay.slug` rather than from a second argument, deliberately.
   * That slug is the handle {@link removeEnrichment}, {@link clearEnrichments} and
   * {@link getEnrichments} answer by, and the slug form can only ever mount under the
   * manifest's own spelling: it found the overlay by matching it. A separate argument would
   * let the two paths disagree, and the disagreement draws one overlay's sources under
   * another's name: `getEnrichments()` then reports a slug whose drawing is something else,
   * and removing it removes the wrong thing. Deriving makes that unrepresentable.
   *
   * {@link setSpecification} would cost the same slot behaviours here as it does for a
   * classic overlay, plus the enrichment roster: a specification mounted by name is not an
   * enrichment and none of the three verbs above sees it.
   */
  async addEnrichmentSpecification(overlay: Overlay, options: MountOptions = {}): Promise<void> {
    if (this.destroyed) {
      return;
    }

    const specification: TileSpecification = { sources: overlay.sources };
    const drawn = await this.mount(`${ENRICHMENT_SLOT_PREFIX}${overlay.slug}`, {
      kind: "tiles",
      onMounted: options.onMounted,
      specification,
    });
    if (drawn) {
      this.easeIntoZoomRange(specification);
    }
  }

  /**
   * Removes one enrichment, by the slug {@link addEnrichment} was handed, and an
   * {@link addEnrichment} of it still reading the manifest draws nothing. A slug not drawn
   * changes nothing.
   */
  removeEnrichment(slug: string): void {
    this.unmount(`${ENRICHMENT_SLOT_PREFIX}${slug}`);
  }

  /** Removes every enrichment, the ones still being found in the manifest included. */
  clearEnrichments(): void {
    // The requested slots as well as the drawn ones: an enrichment still being found in the
    // manifest is in neither `desired` nor on the map yet, and it is cleared all the same.
    for (const slot of new Set([
      ...this.requests.askedSlots(),
      ...this.requests.requestedSlots(),
    ])) {
      if (slot.startsWith(ENRICHMENT_SLOT_PREFIX)) {
        this.unmount(slot);
      }
    }
  }

  /**
   * The enrichment slugs currently drawn, in the order they were added.
   *
   * @returns The slugs, as one frozen array until the next `displaychange`.
   */
  getEnrichments(): readonly string[] {
    return this.displayAnswer("enrichments", () =>
      [...this.requests.askedSlots()]
        .filter((slot) => slot.startsWith(ENRICHMENT_SLOT_PREFIX))
        .map((slot) => slot.slice(ENRICHMENT_SLOT_PREFIX.length)),
    );
  }

  /**
   * Pins the instant the map draws the classic overlay the server stamps for, or none with null.
   *
   * The classic overlay whose time the catalogue says the server resolves
   * (`capabilities.server.timestamp`) asks each of its tiles for the instant pinned last, its
   * addresses stamped as `timestampedSources` of `@mountaya/elements/layers` stamps them. The
   * overlay drawn is asked again in place, its layers where they stand, one drawn later is stamped
   * as it is drawn, and a base-map switch draws it again for the instant pinned. With none pinned
   * it is drawn from the manifest's own addresses: the server's present, which a device clock set
   * wrong cannot push outside the time the Tile API draws for. An enrichment, and a classic overlay
   * whose time the client resolves, are drawn as the manifest writes them whatever is pinned, and a
   * pin outlives the overlay it was asked for.
   *
   * An Invalid Date names no instant and pins none. A stamped tile the API refuses is told as any
   * refusal is, as `accessrequired` with the address the tile was asked at, the instant included.
   *
   * @param instant The instant to pin, or null for none.
   *
   * @example
   * ```ts
   * import { MountayaMap } from "@mountaya/elements";
   *
   * declare const map: MountayaMap;
   *
   * await map.setOverlay("snow-depth");
   * await map.setInstant(new Date("2026-03-14T09:00:00Z"));
   * ```
   */
  async setInstant(instant: Date | null): Promise<void> {
    if (this.destroyed) {
      return;
    }

    const pinnedMs = instant === null ? Number.NaN : instant.getTime();
    const pinned = Number.isNaN(pinnedMs) ? null : new Date(pinnedMs);
    const moved = (this.instant?.getTime() ?? null) !== (pinned?.getTime() ?? null);
    this.instant = pinned;

    // The overlay drawn already asks for the instant pinned where the pin did not move, and asked
    // again with the addresses it holds, a source would fetch every tile anew.
    if (moved) {
      this.stampDrawnOverlay();
    }
  }

  /**
   * The instant pinned for the classic overlay the server stamps ({@link setInstant}), or null
   * with none pinned.
   *
   * @returns A date of the caller's own.
   */
  getInstant(): Date | null {
    return this.instant === null ? null : new Date(this.instant.getTime());
  }

  /**
   * stampDrawnOverlay asks the classic overlay on the style for the instant pinned, by swapping
   * its sources' tiles in place, so it fetches its tiles again with no remove and add and its
   * layers stay where they are. While a base-map switch fetches its document, that is the overlay
   * the style before it still shows. An overlay the server does not stamp is left as it is drawn.
   */
  private stampDrawnOverlay(): void {
    const drawn = this.liveOf(slots.OVERLAY)?.drawn;
    if (drawn?.kind !== "tiles" || drawn.overlay?.capabilities.server.timestamp !== true) {
      return;
    }

    for (const source of this.stampedSpecification(drawn).sources) {
      const onStyle = this.raw.getSource(source.id);
      // MapLibre answers every source as one type, with no member that tells the kinds apart: a
      // tile source is the one that swaps its addresses, which an overlay's sources all are.
      if (onStyle !== undefined && "setTiles" in onStyle) {
        (onStyle as maplibregl.RasterTileSource | maplibregl.VectorTileSource).setTiles([
          ...source.tiles,
        ]);
      }
    }
  }

  /**
   * Draws a specification you already hold, under a name of your choosing.
   *
   * The path for an application that reads through its own cache (a query client, a store,
   * a payload rendered on a server), and therefore has the bytes in hand before the map asks
   * for them. Nothing is fetched: the specification is the argument. Every other `set` here
   * takes an id and resolves it, which buys a second round trip for something already held.
   *
   * What this adds over calling `applySpecification` against `map.raw` is the two things
   * that are cheap here and expensive to rediscover. Every layer lands at its `LayerRank`,
   * so a specification mounted after an itinerary draws beneath it rather than over it, whichever
   * order the two arrived in. And the intent is remembered rather than only the layers, so
   * `setTerrain` replays it, where a specification applied directly is destroyed by the
   * next base-map switch and never comes back, silently, because nothing errors when a layer
   * simply is not there any more.
   *
   * The name is yours and cannot collide with anything this package draws: slots taken here
   * are namespaced, so `"itinerary"` names your specification and leaves `setItinerary`'s
   * untouched. Mounting the same name again replaces what it held rather than stacking a
   * second copy, which is what makes this safe to call on every render.
   *
   * The camera is left where it is, as it is for every other `set`. A layer draws over a zoom
   * window and renders nothing outside it, so pair this with {@link easeIntoZoomRange} when the
   * mount is a user switching something on and expecting to see it.
   *
   * Layers mounted this way answer to {@link setLayerVisibility} like any other, by their id
   * in the specification, and that choice survives a base-map switch too.
   *
   * `onMounted` is where anything the specification does not carry gets attached (a
   * companion layer, a paint fold over the ids the manifest assigned), because it fires on
   * the replay as well as on the mount, and the replay is where a caller doing it by hand
   * loses that work.
   */
  async setSpecification(
    name: string,
    specification: TileSpecification,
    options: MountOptions = {},
  ): Promise<void> {
    if (this.destroyed) {
      return;
    }

    await this.mount(this.specificationSlot(name), {
      kind: "tiles",
      onMounted: options.onMounted,
      specification,
    });
  }

  /** Removes the specification drawn under `name`. A name holding nothing is a no-op. */
  removeSpecification(name: string): void {
    if (this.destroyed) {
      return;
    }

    this.unmount(this.specificationSlot(name));
  }

  /** Removes every specification mounted by name, leaving this package's own slots drawn. */
  clearSpecifications(): void {
    for (const slot of [...this.requests.askedSlots()]) {
      if (slot.startsWith(SPECIFICATION_SLOT_PREFIX)) {
        this.unmount(slot);
      }
    }
  }

  /**
   * The names currently drawn, in the order they were mounted.
   *
   * @returns The names, as one frozen array until the next `displaychange`.
   */
  getSpecifications(): readonly string[] {
    return this.displayAnswer("specifications", () =>
      [...this.requests.askedSlots()]
        .filter((slot) => slot.startsWith(SPECIFICATION_SLOT_PREFIX))
        .map((slot) => slot.slice(SPECIFICATION_SLOT_PREFIX.length)),
    );
  }

  /**
   * Adds a layer of your own at a Mountaya rank, so it lands where that kind of layer belongs.
   *
   * The escape hatch for content this package does not model: a highlight, a corridor, a
   * second itinerary drawn from a source you registered yourself. `map.raw.addLayer` also works
   * and puts the layer on top of everything including the labels; this puts it in the stack
   * and, just as importantly, records it here.
   *
   * **One registry is the point.** Anchoring reads the ranks of the layers already placed and
   * returns "on top" when it finds nothing ranked above. Two callers ordering against two
   * registries therefore each place correctly within their own set and wrongly against the
   * other's, and the result is an itinerary drawn under its own overlay, which renders as a
   * wrong-looking map rather than as an error, and is why this is offered instead of left to
   * `map.raw`. Layers added here are also queryable through {@link featuresAt}.
   *
   * Carried over a base-map switch as the map's own content is: the source the layer draws from
   * goes into the style {@link setStyle} or {@link setTerrain} brings in, where that style names
   * none under its id and it is none of the map's own, and the layer is drawn again on it at its
   * rank, hidden where it was hidden, as the style before held it, its edits included. A switch
   * carries the layers on the style as it is made: one added while it fetches its document goes
   * with the style still shown, as the next paragraph states, and is the caller's to add again
   * once the switch resolves. Adding an id already in the style re-ranks it instead of throwing,
   * so a caller replaying its own layers need not check first: the layer goes to the rank it is
   * added at, and stays where it is when that is the rank it has.
   *
   * On a map whose style has loaded the layer is placed in the step of the call, whether or not
   * that style's tiles have loaded. While a base-map switch fetches its document that style is
   * the one still shown, which the switch then replaces.
   *
   * Added before any style has loaded, the layer waits for the first that does. It is placed as
   * that style loads, ahead of the `styleload` that reports it, and `displaychange` is emitted
   * then. Of several adds of one id made while it waits the last is the one placed, and
   * {@link removeLayer} withdraws it. A layer the style refuses as it is placed from that wait is
   * reported on `error`, since no call is there to throw to.
   *
   * It waits the same way while MapLibre builds a style from scratch, which takes no layer
   * until it has loaded: a switch MapLibre cannot apply as a change to the style shown, and the
   * style it sets again as a lost WebGL context returns.
   */
  addLayer(layer: AddLayerObject, rank: LayerRank): void {
    if (this.destroyed) {
      return;
    }

    // An add of this id that waited is replaced by this one, and waits again last.
    this.pendingLayers.delete(layer.id);
    if (!this.baseMap.hasStyleParsed() || this.baseMap.isRebuilding()) {
      this.pendingLayers.set(layer.id, { layer, rank });
      this.ownLayers.set(layer.id, rank);

      return;
    }

    // Layers still waiting go first, in the order they were asked for. Any are left only between
    // the reading that counts the style as parsed and the `style.load` that follows it.
    this.placePendingLayers();
    const moved = this.placeLayer(layer, rank);
    // Recorded once the style took it: a layer the style refuses is no layer of the map's.
    this.ownLayers.set(layer.id, rank);
    if (moved) {
      this.reportDisplayChange();
    }
  }

  /**
   * Removes a layer added by {@link addLayer}, and forgets its rank and visibility.
   *
   * A no-op for a layer that is already gone, which is what a caller needs in order to
   * resync this registry after removing something through `map.raw` or after a style swap
   * wiped it.
   *
   * A layer removed while the WebGL context is lost stays off the style the context brings
   * back, which holds every other layer it held as the context was lost.
   */
  removeLayer(id: string): void {
    if (this.destroyed) {
      return;
    }

    // An add still waiting on the style is withdrawn with the layer, and so is one a base-map
    // switch carried over and has yet to place again.
    this.pendingLayers.delete(id);
    this.ownLayers.delete(id);
    this.carriedLayers.delete(id);
    // The style kept aside as the context was lost holds the layer, and nothing is on the map
    // to take it off: it comes off as that style returns.
    this.baseMap.lost()?.removed.add(id);
    if (this.dropLayer(id)) {
      this.reportDisplayChange();
    }
  }

  /**
   * Merges an edit onto the paint and the layout of a layer the map places: one added by
   * {@link addLayer}, or one of a drawing of the map's own. Each property the edit states replaces
   * the one the layer holds, or is added where it held none, and the layer stays where it is
   * among the others.
   *
   * A property stated as `undefined` names nothing, and the layer keeps the value it holds, so a
   * caller forwards a value it may not have. One stated as `null` goes back to MapLibre's default
   * for it. `false`, `0` and the empty string are values like any other.
   *
   * A layer {@link addLayer} holds while no style can take it is placed with the edit. A layer the
   * map placed before its WebGL context was lost takes the edit as the context returns. A layer of
   * your own is carried over a base-map switch with its edits, as {@link addLayer} states; a
   * layer of a drawing of the map's own is drawn again from what the drawing asks for each time
   * the map draws it again, a base-map switch included, so the edit lasts until then. The base
   * map's own layers are the style's, and `map.raw` sets theirs.
   *
   * @example
   * ```ts
   * import { LayerRank, type MountayaMap } from "@mountaya/elements";
   *
   * declare const map: MountayaMap;
   *
   * map.addLayer(
   *   { id: "corridor", paint: { "line-color": "#228be6" }, source: "corridor", type: "line" },
   *   LayerRank.POI,
   * );
   * map.editLayer("corridor", { paint: { "line-color": "#e64980", "line-opacity": 0.8 } });
   * ```
   *
   * @throws {MountayaElementsError} When the edit's layout states a `visibility`:
   *   {@link setLayerVisibility} shows and hides a layer. Nothing changes.
   * @throws {MountayaElementsNotFoundError} When the map places no layer under `id`. Nothing
   *   changes.
   */
  editLayer(id: string, patch: LayerPatch): void {
    const edit = statedLayerPatch(patch, "editLayer");
    if (this.destroyed) {
      return;
    }

    // An add still waiting on a style is placed with the edit.
    const waiting = this.pendingLayers.get(id);
    if (waiting !== undefined) {
      this.pendingLayers.set(id, {
        ...waiting,
        edit: waiting.edit === undefined ? edit : layerPatchesMerged(waiting.edit, edit),
      });

      return;
    }

    // The style kept aside as the context was lost holds the layer, and nothing is on the map to
    // write the edit onto: it is written as that style returns.
    const lost = this.baseMap.lost();
    if (
      lost !== null &&
      this.raw.getLayer(id) === undefined &&
      lost.live.ranks.has(id) &&
      !lost.removed.has(id)
    ) {
      const held = lost.edited.get(id);
      lost.edited.set(id, held === undefined ? edit : layerPatchesMerged(held, edit));

      return;
    }

    // While a base-map switch is on its way the registry is empty, and the style it is leaving
    // still stands with what it held as the switch began.
    const placed = this.layerRankById.has(id) || (this.baseMap.heldLive()?.ranks.has(id) ?? false);
    if (!placed || this.raw.getLayer(id) === undefined) {
      throw new MountayaElementsNotFoundError(
        `editLayer: the map places no layer under ${printValue(id)}. Add it with addLayer ` +
          "first; a layer of the base map's own is set on map.raw.",
      );
    }

    this.writeLayerPatch(id, edit);
  }

  /**
   * Shows or hides Google's Street View coverage raster: where a panorama exists.
   *
   * What a pegman control turns on for the length of a drag, so the user can see where the
   * figure may be dropped before letting go. It bands at {@link LayerRank.STREETVIEW_COVERAGE},
   * a backdrop above terrain and generic overlays and beneath zones, POIs and itineraries,
   * so switching it on never hides the content the drop is aimed at.
   *
   * The tiles are keyless: coverage is served without a credential, and only the panorama
   * itself and the coverage lookup need a Maps key. So this draws with no key of yours and
   * none of this package's. Showing Google's coverage is subject to Google's terms, which are the
   * integrator's to meet.
   *
   * `raster-fade-duration` is pinned to 0, which is not a preference. A raster layer renders
   * to a per-tile texture draped onto the terrain mesh, and a draped raster honours its
   * fade-in, so over the default 300 ms ramp a coverage shown for the length of a drag can
   * finish fading up after the drag has ended, having painted nothing the user saw.
   *
   * **Not replayed across a style swap**, unlike the overlays this class draws and for the
   * same reason {@link addLayer} is not: this is transient, scoped to a gesture, and a
   * coverage that reappeared after a base-map switch the user made mid-drag would be a
   * decoration nobody asked for. Ask again after the swap.
   *
   * A lost WebGL context is no swap. A coverage shown as the context is lost is shown again as
   * it returns, one first shown while it is lost is placed on the style that returns, under the
   * paint it was asked for, and one hidden meanwhile stays off. Where a base-map switch waits
   * for the context too, a coverage asked for behind it is placed on the style the switch
   * brings in, as it is behind a switch made at once.
   *
   * `paint` merges over the defaults above, for the one thing a caller cannot do from the
   * outside: this layer is added and removed inside a deferred callback, so there is no
   * moment at which `setPaintProperty` can be called against it reliably. A surface that
   * tints its base map (a dark scheme rotating the raster's hue so keyless Google tiles do
   * not glare against it) has to state that as part of the request. Anything it does not
   * name keeps the default, so `raster-fade-duration` cannot be lost by accident.
   */
  setStreetviewCoverage(visible: boolean, paint: RasterPaint = {}): void {
    if (this.destroyed) {
      return;
    }

    this.eventEngine.afterStyleLoad(() => {
      const lost = this.baseMap.lost();
      if (!visible) {
        // A coverage hidden while the WebGL context is lost is on the style kept aside, and
        // comes off as that style returns.
        if (lost !== null) {
          lost.removed.add(STREETVIEW_COVERAGE_LAYER);
          lost.coveragePaint = undefined;
        }
        // The layer first: MapLibre refuses to remove a source a layer still draws from.
        // dropLayer also drops the rank entry, so a coverage that is gone stops anchoring
        // the inserts that come after it. Unreported, as the layer's arrival is below.
        this.dropLayer(STREETVIEW_COVERAGE_LAYER);

        if (this.raw.getSource(STREETVIEW_COVERAGE_SOURCE) !== undefined) {
          this.raw.removeSource(STREETVIEW_COVERAGE_SOURCE);
        }

        return;
      }

      if (lost !== null) {
        // Asked for while the WebGL context is lost. A write made now lands on the empty style
        // MapLibre stands up meanwhile, which goes as the context returns, so the request is
        // held and placed on the style that returns ({@link returnFromLostContext}). The style
        // kept aside holds no coverage where this is its first show, and the coverage under the
        // paint it had where it was hidden meanwhile, which still comes off. The first request
        // stands, as it does on a map that shows the coverage already: one the style kept aside
        // holds, and has not been asked to drop, is shown as it returns and needs no request.
        const kept =
          lost.live.ranks.has(STREETVIEW_COVERAGE_LAYER) &&
          !lost.removed.has(STREETVIEW_COVERAGE_LAYER);
        if (!kept) {
          lost.coveragePaint ??= paint;
        }

        return;
      }

      this.placeStreetviewCoverage(paint);
    });
  }

  /**
   * placeStreetviewCoverage adds the Street View coverage's source and its layer to the style,
   * under `paint` over the defaults, and writes nothing where the coverage is shown already.
   */
  private placeStreetviewCoverage(paint: RasterPaint): void {
    // Already shown. Adding the source again throws on the duplicate id, and a pegman
    // control asking twice (a re-render mid-drag) is ordinary rather than a caller bug.
    if (this.raw.getSource(STREETVIEW_COVERAGE_SOURCE) !== undefined) {
      return;
    }

    this.raw.addSource(STREETVIEW_COVERAGE_SOURCE, {
      tileSize: 256,
      tiles: [STREETVIEW_COVERAGE_TILES],
      type: "raster",
    });

    // Placed and never reported as `displaychange`: the coverage is neither a tile slot nor a
    // layer of the caller's own, and no display getter reads it.
    this.placeLayer(
      {
        id: STREETVIEW_COVERAGE_LAYER,
        // A member stated as `undefined` names no paint: spread as written it would
        // replace a default, or reach the style as a property with no value.
        paint: { "raster-fade-duration": 0, "raster-opacity": 0.75, ...statedMembers(paint) },
        source: STREETVIEW_COVERAGE_SOURCE,
        type: "raster",
      },
      LayerRank.STREETVIEW_COVERAGE,
    );
  }

  // ---------------------------------------------------------------------------------------
  // Data API results
  //
  // Everything below draws what the Data API answers. Most accumulate (comparing two
  // isochrones from different trailheads, or two candidate itineraries side by side, is the
  // normal case), so each `add` appends and hands back an id. Points of interest is one
  // query result at a time, so it is a `set`.
  //
  // Each takes the operation's own input, returns the operation's own result, and draws on
  // the way past. The map still never fetches: it holds the client and lets it.
  // ---------------------------------------------------------------------------------------

  /**
   * Draws routed directions between waypoints.
   *
   * A {@link clearDirections} made while the query is in flight cancels it, and this rejects
   * with the client's `AbortError`.
   */
  async addDirections(
    input: DirectionsInput | DirectionsResult,
    options: DrawOptions = {},
  ): Promise<AnalysisHandle<DirectionsResult>> {
    return this.addAnalysis("directions", input, options);
  }

  /**
   * Re-runs one directions result with `patch` merged onto the input it was drawn from. An empty
   * patch restyles it from the result held, asking nothing. A member the patch or the options
   * state as `undefined` leaves the one held.
   *
   * @throws {MountayaElementsNotFoundError} When nothing is drawn under `id`.
   * @throws {MountayaElementsError} When the patch names a field and the drawing was made from a
   *   result handed over, which holds no input to merge the patch onto.
   */
  async editDirections(
    id: AnalysisId,
    patch: Partial<DirectionsInput>,
    options: DrawOptions = {},
  ): Promise<DirectionsResult> {
    return this.editAnalysis("directions", id, patch, options);
  }

  /**
   * Removes one result, by the id {@link addDirections} answered, and cancels its query while it
   * is in flight. An id not drawn changes nothing.
   */
  removeDirections(id: AnalysisId): void {
    this.removeAnalysis(id);
  }

  /**
   * Removes every directions result, and cancels the {@link addDirections} calls still waiting on
   * their query: each rejects with the client's `AbortError` and draws nothing.
   */
  clearDirections(): void {
    this.clearAnalysis("directions");
  }

  /**
   * Draws a set of suggested itineraries: the first solid, the rest dashed alternatives.
   *
   * A {@link clearSuggestions} made while the query is in flight cancels it, and this rejects
   * with the client's `AbortError`.
   */
  async addSuggestions(
    input: SuggestionsInput | SuggestionsResult,
    options: SuggestionDrawOptions = {},
  ): Promise<AnalysisHandle<SuggestionsResult>> {
    return this.addAnalysis("suggestions", input, options);
  }

  /**
   * Re-runs or restyles one suggestion set.
   *
   * `{ chosen: 2 }` alone redraws from the result already held rather than asking the API
   * again: picking a different candidate is a styling change, and re-running would both
   * cost a query and return a different set of itineraries, since suggestions are seeded.
   * A member the patch or the options state as `undefined` leaves the one held.
   *
   * @throws {MountayaElementsNotFoundError} When nothing is drawn under `id`.
   * @throws {MountayaElementsError} When the patch names a field and the drawing was made from a
   *   result handed over, which holds no input to merge the patch onto.
   */
  async editSuggestions(
    id: AnalysisId,
    patch: Partial<SuggestionsInput> = {},
    options: SuggestionDrawOptions = {},
  ): Promise<SuggestionsResult> {
    return this.editAnalysis("suggestions", id, patch, options);
  }

  /**
   * Removes one result, by the id {@link addSuggestions} answered, and cancels its query while it
   * is in flight. An id not drawn changes nothing.
   */
  removeSuggestions(id: AnalysisId): void {
    this.removeAnalysis(id);
  }

  /**
   * Removes every suggestion set, and cancels the {@link addSuggestions} calls still waiting on
   * their query: each rejects with the client's `AbortError` and draws nothing.
   */
  clearSuggestions(): void {
    this.clearAnalysis("suggestions");
  }

  /**
   * Draws reachability bands around one or more origins.
   *
   * A {@link clearIsochrones} made while the query is in flight cancels it, and this rejects
   * with the client's `AbortError`.
   */
  async addIsochrones(
    input: IsochronesInput | IsochronesResult,
    options: DrawOptions = {},
  ): Promise<AnalysisHandle<IsochronesResult>> {
    return this.addAnalysis("isochrones", input, options);
  }

  /**
   * Re-runs one isochrone set with `patch` merged onto the input it was drawn from. An empty
   * patch restyles it from the result held, asking nothing. A member the patch or the options
   * state as `undefined` leaves the one held.
   *
   * @throws {MountayaElementsNotFoundError} When nothing is drawn under `id`.
   * @throws {MountayaElementsError} When the patch names a field and the drawing was made from a
   *   result handed over, which holds no input to merge the patch onto.
   */
  async editIsochrones(
    id: AnalysisId,
    patch: Partial<IsochronesInput>,
    options: DrawOptions = {},
  ): Promise<IsochronesResult> {
    return this.editAnalysis("isochrones", id, patch, options);
  }

  /**
   * Removes one result, by the id {@link addIsochrones} answered, and cancels its query while it
   * is in flight. An id not drawn changes nothing.
   */
  removeIsochrones(id: AnalysisId): void {
    this.removeAnalysis(id);
  }

  /**
   * Removes every isochrone set, and cancels the {@link addIsochrones} calls still waiting on their
   * query: each rejects with the client's `AbortError` and draws nothing.
   */
  clearIsochrones(): void {
    this.clearAnalysis("isochrones");
  }

  /**
   * Draws geocoding hits as labelled points.
   *
   * A {@link clearPlaces} made while the query is in flight cancels it, and this rejects with
   * the client's `AbortError`.
   */
  async addPlaces(
    input: GeocodeInput | GeocodeResult,
    options: DrawOptions = {},
  ): Promise<AnalysisHandle<GeocodeResult>> {
    return this.addAnalysis("places", input, options);
  }

  /**
   * Re-runs one place search with `patch` merged onto the input it was drawn from. An empty patch
   * restyles it from the result held, asking nothing. A member the patch or the options state as
   * `undefined` leaves the one held.
   *
   * @throws {MountayaElementsNotFoundError} When nothing is drawn under `id`.
   * @throws {MountayaElementsError} When the patch names a field and the drawing was made from a
   *   result handed over, which holds no input to merge the patch onto.
   */
  async editPlaces(
    id: AnalysisId,
    patch: Partial<GeocodeInput>,
    options: DrawOptions = {},
  ): Promise<GeocodeResult> {
    return this.editAnalysis("places", id, patch, options);
  }

  /**
   * Removes one result, by the id {@link addPlaces} answered, and cancels its query while it is in
   * flight. An id not drawn changes nothing.
   */
  removePlaces(id: AnalysisId): void {
    this.removeAnalysis(id);
  }

  /**
   * Removes every place search result, and cancels the {@link addPlaces} calls still waiting on
   * their query: each rejects with the client's `AbortError` and draws nothing.
   */
  clearPlaces(): void {
    this.clearAnalysis("places");
  }

  /**
   * Draws a time-distance matrix as connectors between its locations.
   *
   * The one method here that draws something the API did not return: a matrix answers grids
   * of numbers and no geometry at all, so the connectors are synthesised: a straight line
   * per solved pair, weighted by what the router said the journey costs. They are not
   * itineraries, and the features say so. The grid comes back in `result` either way.
   *
   * The input is always what is handed over, since the connectors run between its locations and
   * a result holds none. A result you already hold for that input rides in `options.result`:
   * the matrix is drawn from it and the client is asked nothing, where every other `add` takes
   * its result in place of the input. The input is kept either way, so {@link editMatrix} has
   * one to merge its patch onto.
   *
   * A {@link clearMatrix} made while the query is in flight cancels it, and this rejects with the
   * client's `AbortError`.
   *
   * @param input The matrix to solve: its locations, and the metrics to weigh each pair by.
   * @param options `fit` frames the matrix once it is drawn, and `result` is a result already
   *   held for `input`, drawn with no query.
   * @returns The id the matrix is drawn under, and its result: the client's answer, or
   *   `options.result` as it was handed over.
   * @throws {MountayaElementsError} When a result is handed over in place of the input. Nothing
   *   is drawn or asked.
   */
  async addMatrix(
    input: MatrixInput,
    options: MatrixDrawOptions = {},
  ): Promise<AnalysisHandle<MatrixResult>> {
    // A destroyed map draws nothing, and so refuses nothing.
    if (!this.destroyed && isAnalysisResult("matrix", input)) {
      throw new MountayaElementsError(
        "addMatrix: a matrix is drawn between the locations of its input, and a result holds " +
          "none. Pass the input, with the result you hold as `options.result`.",
      );
    }

    // The result held is this call's alone: kept out of the options the analysis is restyled
    // with, a later edit redraws the answer of its own query.
    const { result, ...draw } = options;

    return this.addAnalysis("matrix", input, draw, undefined, result);
  }

  /**
   * Re-runs one matrix with `patch` merged onto the input it was drawn from. An empty patch
   * restyles it from the result held, asking nothing. A member the patch or the options state as
   * `undefined` leaves the one held.
   *
   * A matrix always holds its input, one drawn from a result handed over in `options.result`
   * included, so a patch always has an input to merge onto, and the re-run asks the client.
   *
   * @throws {MountayaElementsNotFoundError} When nothing is drawn under `id`.
   */
  async editMatrix(
    id: AnalysisId,
    patch: Partial<MatrixInput>,
    options: DrawOptions = {},
  ): Promise<MatrixResult> {
    return this.editAnalysis("matrix", id, patch, options);
  }

  /**
   * Removes one result, by the id {@link addMatrix} answered, and cancels its query while it is in
   * flight. An id not drawn changes nothing.
   */
  removeMatrix(id: AnalysisId): void {
    this.removeAnalysis(id);
  }

  /**
   * Removes every matrix, and cancels the {@link addMatrix} calls still waiting on their query:
   * each rejects with the client's `AbortError` and draws nothing.
   */
  clearMatrix(): void {
    this.clearAnalysis("matrix");
  }

  /**
   * Draws the result of a points-of-interest query. One at a time, so this replaces.
   *
   * Distinct from `addEnrichment("pois")`, which draws the tiled POI overlay from the
   * layers manifest. That one is a base layer of everything nearby; this one is the answer
   * to a question you asked, and the two can be on at once.
   */
  async setPointsOfInterest(
    input: PoisInput | PoisResult,
    options: DrawOptions = {},
  ): Promise<PoisResult> {
    const handle = await this.addAnalysis("pois", input, options, POI_QUERY_SLOT);

    return handle.result;
  }

  /**
   * Re-runs the POI query with `patch` merged onto the input it was drawn from. An empty patch
   * restyles it from the result held, asking nothing. A member the patch or the options state as
   * `undefined` leaves the one held.
   *
   * @throws {MountayaElementsNotFoundError} When no query result is drawn.
   * @throws {MountayaElementsError} When the patch names a field and the drawing was made from a
   *   result handed over, which holds no input to merge the patch onto.
   */
  async editPointsOfInterest(
    patch: Partial<PoisInput>,
    options: DrawOptions = {},
  ): Promise<PoisResult> {
    return this.editAnalysis("pois", POI_QUERY_SLOT, patch, options);
  }

  /** Removes the points of interest drawn, and cancels their query while it is in flight. */
  clearPointsOfInterest(): void {
    this.removeAnalysis(POI_QUERY_SLOT);
  }

  /**
   * Draws one unsaved geometry, an itinerary being planned. `null` clears.
   *
   * A geometry is read by identity: the one drawn, handed again, is not sent to the
   * renderer again, so a recolour costs no re-tiling, and a geometry that moves is a new object.
   */
  setPreview(
    geometry: Geometry | null,
    options: { readonly color?: string | undefined } = {},
  ): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({ change: "set", color: options.color, geometry, slot: slots.PREVIEW });
  }

  /**
   * Changes the preview's geometry, its colour, or both, keeping whatever is not named.
   *
   * The colour case is the one worth having: recolouring an itinerary as it becomes valid, or as
   * the user picks a segment group, should not mean re-passing a geometry that has not
   * moved, and re-passing it would rebuild the source on every recolour.
   */
  editPreview(patch: {
    readonly geometry?: Geometry | undefined;
    readonly color?: string | undefined;
  }): void {
    if (this.destroyed) {
      return;
    }

    // Read member by member: a geometry stated as `undefined`, or as null, keeps the one held,
    // where a patch spread over the preview would draw a feature with no geometry.
    this.writeGeometrySlot({
      change: "edit",
      color: patch.color,
      geometry: patch.geometry ?? undefined,
      slot: slots.PREVIEW,
    });
  }

  /** Clears the unsaved geometry {@link setPreview} draws, as `setPreview(null)` does. */
  clearPreview(): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({ change: "clear", slot: slots.PREVIEW });
  }

  /**
   * Draws one highlighted feature, the one a reader chose. `null` clears. A result picked from a
   * search is drawn by {@link setSearchHighlight}, apart from this one.
   *
   * A point, which is what a place or a point of interest is, is drawn as a circle. A line or an
   * area is drawn as the itinerary's own cased line, an area by its outline. Asked for before the
   * first style has loaded it is drawn once that style can take it, and asked for while a
   * base-map switch fetches its document it is drawn at once on the base map still shown, then
   * again on the style that arrives, as {@link setPreview} and {@link setEmphasis} are. The
   * feature's geometry is read by identity, as {@link setPreview} reads its own.
   */
  setHighlight(
    feature: Feature | null,
    options: { readonly color?: string | undefined } = {},
  ): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({
      change: "set",
      color: options.color,
      geometry: feature?.geometry ?? null,
      slot: slots.HIGHLIGHT,
    });
  }

  /**
   * Changes the highlighted feature, its colour, or both, keeping whatever is not named. A new
   * colour reaches the drawn layers at once, with nothing rebuilt.
   */
  editHighlight(patch: {
    readonly feature?: Feature | undefined;
    readonly color?: string | undefined;
  }): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({
      change: "edit",
      color: patch.color,
      geometry: patch.feature?.geometry,
      slot: slots.HIGHLIGHT,
    });
  }

  /** Clears the geometry {@link setHighlight} draws, as `setHighlight(null)` does. */
  clearHighlight(): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({ change: "clear", slot: slots.HIGHLIGHT });
  }

  /**
   * Draws the result a reader picked from a search, above everything else on the map, in the
   * accent the map is drawn under (`--mtya-accent` at its container). `null` takes it down.
   *
   * A place is the point-of-interest pin carrying a point, or the map pin where the glyph set holds
   * no point; a point of interest is its category's own pin in its category's colour, the pin the
   * tiles draw it with, or a place's pin where it names no category `poiCategoryStyles` holds (one
   * the Data API names after this package was built); and a way is its line, haloed and cased,
   * with its two ends, else its extent washed and outlined dashed, across the antimeridian where
   * it crosses it, else a pin at its anchor. `pickTarget` from `@mountaya/elements/search`
   * answers what a pick marks.
   *
   * One is drawn at a time: a call replaces the result drawn before it, and one made before the
   * drawing of an earlier call has loaded leaves that drawing undrawn. The result is drawn again on
   * every base map a switch brings in, and apart from {@link setHighlight}, so lighting a feature
   * leaves the picked result where it is. The drawing is loaded the first time a result is drawn,
   * so a map that never draws one never loads it, and a failure to draw it is reported on `error`.
   */
  setSearchHighlight(payload: SearchHighlight | null): void {
    if (this.destroyed) {
      return;
    }

    this.searchHighlightAsked += 1;
    const asked = this.searchHighlightAsked;
    if (payload === null) {
      this.unmount(slots.SEARCH_HIGHLIGHT);

      return;
    }

    Promise.all([
      import("../rules/searchHighlight.js"),
      import("../../editor/rules/accentColor.js"),
    ])
      .then(([{ searchHighlightLayers, searchHighlightStyle }, { accentHexAt }]) => {
        if (this.destroyed || asked !== this.searchHighlightAsked) {
          return;
        }

        const { data, layers, rank, sourceId } = searchHighlightLayers(payload, {
          accent: accentHexAt(this.raw.getContainer()),
          hasPointGlyph: this.icons.has(searchHighlightStyle.placeGlyph),
        });
        this.drawGeoJsonSlot(slots.SEARCH_HIGHLIGHT, {
          data,
          kind: "geojson",
          layers,
          rank,
          sourceId,
        });
      })
      .catch((error: unknown) => {
        this.emit("error", { error: errorFrom(error, unawaitedFailures.searchHighlight) });
      });
  }

  /**
   * Lights one stretch of what is already drawn: the leg a reader is pointing at.
   *
   * Its own slot rather than {@link setHighlight}'s, and that separation is the whole reason it
   * exists. Highlight belongs to a choice: a feature a reader chose stays lit while they decide
   * what to do with it. Emphasis belongs to the pointer, and it changes on every row a cursor
   * crosses. Sharing one slot means every hover over a table wipes out the search result the
   * reader was still looking at, which is not a conflict either caller can see coming.
   *
   * A geometry rather than a feature id, because the elements know the leg's own line and the
   * tiles it would have to be matched against may not have loaded, the same reason a segment's
   * span on the chart is measured from its geometry rather than found by projection.
   *
   * `null` clears. Drawn at the itinerary line's rank, so it sits over the route and under the
   * markers, and it is torn down with everything else on `destroy()`. The feature's geometry is
   * read by identity, as {@link setPreview} reads its own.
   */
  setEmphasis(
    feature: Feature | null,
    options: { readonly color?: string | undefined } = {},
  ): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({
      change: "set",
      color: options.color,
      geometry: feature?.geometry ?? null,
      slot: slots.EMPHASIS,
    });
  }

  /** Clears the geometry {@link setEmphasis} draws, as `setEmphasis(null)` does. */
  clearEmphasis(): void {
    if (this.destroyed) {
      return;
    }

    this.writeGeometrySlot({ change: "clear", slot: slots.EMPHASIS });
  }

  /**
   * What one geometry slot holds: the geometry it draws, `null` where it draws none, and the
   * colour it draws in. `"preview"` is what {@link setPreview} draws, `"highlight"` what
   * {@link setHighlight} draws and `"emphasis"` what {@link setEmphasis} draws.
   *
   * It answers the latest write of the slot from the step of the call, whether or not a style has
   * loaded to draw it on. A slot no call wrote, and one cleared, holds no geometry and its own
   * colour. The geometry is the one the write was handed, by identity, and a highlight or an
   * emphasis holds its feature's geometry.
   *
   * @param slot `"preview"`, `"highlight"` or `"emphasis"`.
   * @throws {MountayaElementsError} When `slot` is none of them.
   */
  getGeometry(slot: GeometrySlot): { readonly color: string; readonly geometry: Geometry | null } {
    const { color, geometry } = this.geometrySlots[readGeometrySlot(slot, "getGeometry")];

    return { color, geometry };
  }

  /**
   * Pins a marker, on top of the markers already pinned. An id already in use is replaced, so
   * this is safe to call on every render.
   *
   * A `render` that throws is thrown from here, and changes nothing: no marker is pinned for a
   * new id, and the marker already pinned under an id in use stays as it was. So does a position
   * the renderer cannot hold. An altitude after the longitude and the latitude is ignored.
   *
   * @throws {MountayaElementsError} When `lngLat` is not two finite numbers with a latitude from
   *   -90 to 90, alone or followed by an altitude. Nothing changes.
   * @throws What `render` throws, as thrown. Nothing changes.
   */
  addMarker(marker: MarkerOptions): void {
    if (this.destroyed) {
      return;
    }

    const pinned = markersAdded(this.pinned, marker);
    this.pinMarker(pinned, marker.id, false);
  }

  /**
   * pinMarker draws the marker pinned under `id` once a change of the markers stands, and records
   * the markers as the change leaves them.
   *
   * The change was read before anything is drawn, and the element is built before anything is
   * taken off the map: a position refused, or a `render` that throws, leaves the marker pinned
   * under this id, and what it was built from, as they were. A marker that keeps its place takes
   * the place of the element it replaces among the others; any other is drawn on top of them.
   */
  private pinMarker(pinned: readonly PinnedMarker[], id: string, keepsPlace: boolean): void {
    const entry = pinned.find((held) => held.marker.id === id);
    if (entry === undefined) {
      return;
    }

    const { lngLat, marker } = entry;
    const element = this.markerElement(marker);
    const instance = new maplibregl.Marker({ element }).setLngLat([...lngLat]).addTo(this.raw);

    if (marker.label !== undefined) {
      // setText, never setHTML: a label is data (a place name from a search result, an
      // itinerary title), and routing it through an HTML parser makes every caller's data
      // an injection surface.
      instance.setPopup(new maplibregl.Popup({ offset: 24 }).setText(marker.label));
    }

    const replaced = this.markers.get(id);
    if (replaced !== undefined) {
      if (keepsPlace) {
        // The renderer stacks markers in the order of their elements, and added the new one last.
        replaced.getElement().replaceWith(element);
      }
      replaced.remove();
    }

    this.markers.set(id, instance);
    this.pinned = pinned;
  }

  /**
   * Changes one marker, keeping whatever the patch does not name.
   *
   * A marker is rebuilt rather than mutated, because its glyph, colour and popup are baked
   * into the DOM element at construction. That is invisible to the caller: the id, and so
   * the identity, is what survives, and so does its place among the other markers.
   *
   * A member the patch states as `undefined` names nothing, and the marker keeps the one it
   * holds ({@link statedMembers}). {@link addMarker} under the same id replaces the marker
   * whole, which is how a glyph, a label or a handler is taken off one.
   *
   * @throws {MountayaElementsNotFoundError} When no marker is pinned under `id`.
   * @throws {MountayaElementsError} When the patch states a `lngLat` {@link addMarker} refuses.
   *   The marker stays as it was.
   */
  editMarker(id: string, patch: Partial<Omit<MarkerOptions, "id">>): void {
    if (this.destroyed) {
      return;
    }

    this.pinMarker(markersEdited(this.pinned, id, patch), id, true);
  }

  /**
   * Takes the marker pinned under `id` off the map and forgets what it was built from, so a
   * later {@link editMarker} of that id throws. An id nothing is pinned under is a no-op.
   */
  removeMarker(id: string): void {
    if (this.destroyed) {
      return;
    }

    this.markers.get(id)?.remove();
    this.markers.delete(id);
    this.pinned = markersRemoved(this.pinned, id);
  }

  /** Removes every marker {@link addMarker} placed. */
  clearMarkers(): void {
    if (this.destroyed) {
      return;
    }

    this.dropMarkers();
  }

  // ---------------------------------------------------------------------------------------
  // Camera
  // ---------------------------------------------------------------------------------------

  /**
   * The camera as it stands: its centre, zoom, bearing and pitch.
   *
   * Read off the renderer's own pose, which the renderer keeps once it is removed, so a
   * destroyed map answers the pose it ended on.
   */
  getCamera(): Camera {
    const center = this.raw.getCenter();

    return {
      bearing: this.raw.getBearing(),
      center: [center.lng, center.lat],
      pitch: this.raw.getPitch(),
      zoom: this.raw.getZoom(),
    };
  }

  /**
   * The zoom window the camera is held to: the lowest zoom it may reach and the highest.
   *
   * The window the map is built with (its `constraints`, or a floor of -2 and a ceiling of 22
   * when it is given none), as `setConstraints` on the map, or on a client over it, last moved
   * it. `zoomlimitschange` tells each move. Read off the renderer, which keeps the window once
   * it is removed, so a destroyed map answers the window it ended on.
   */
  getZoomLimits(): { readonly max: number; readonly min: number } {
    return { max: this.raw.getMaxZoom(), min: this.raw.getMinZoom() };
  }

  /**
   * Moves the camera immediately, with no animation.
   *
   * A member the pose leaves out, or states as `undefined`, stays where the camera has it.
   *
   * @throws {MountayaElementsError} When a member the pose states is no finite number, and when
   *   the centre's latitude lies past a pole. Nothing moves.
   */
  jumpTo(pose: CameraPose): void {
    if (this.destroyed) {
      return;
    }

    this.raw.jumpTo(readCameraPose(pose, "jumpTo"));
  }

  /**
   * Moves the camera with the curved, zoom-out-and-in flight MapLibre calls a fly.
   *
   * A member the pose leaves out, or states as `undefined`, stays where the camera has it.
   *
   * @throws {MountayaElementsError} When a member the pose states is no finite number, and when
   *   the centre's latitude lies past a pole. Nothing moves.
   */
  flyTo(pose: CameraPose): void {
    if (this.destroyed) {
      return;
    }

    this.raw.flyTo(readCameraPose(pose, "flyTo"));
  }

  /**
   * Moves the camera with a straight ease. The default for a programmatic move.
   *
   * A member the pose leaves out, or states as `undefined`, stays where the camera has it.
   *
   * @throws {MountayaElementsError} When a member the pose states is no finite number, and when
   *   the centre's latitude lies past a pole. Nothing moves.
   */
  easeTo(pose: CameraPose): void {
    if (this.destroyed) {
      return;
    }

    this.raw.easeTo(readCameraPose(pose, "easeTo"));
  }

  /**
   * Moves the camera to frame a box, with the padding, zoom ceiling and duration `options` give.
   *
   * The camera lands where the contract's fit computes it, as `cameraForBounds` of
   * `@mountaya/elements/camera` answers it for the canvas and the zoom window the map holds:
   * facing north, at the highest zoom at which the box fits the canvas less its padding, held
   * under the ceiling and within the zoom window, and centred on the box moved by half the
   * difference of opposite paddings at that zoom. It flies there as MapLibre flies its own fit,
   * keeping the pitch. A member left out, or stated as `undefined`, takes its default: no padding,
   * the zoom window's ceiling, and the duration MapLibre gives the flight. A padding that leaves
   * the canvas no room to frame the box in moves nothing.
   *
   * A `BoundingBox` is read in canonical form ({@link normalizeBoundingBox}): a box drawn from its
   * north-east corner is framed the right way round, and a box that crosses the antimeridian,
   * written with its east edge past 180 as `boundsOf` writes it, is framed across the line rather
   * than up to it. Any other shape MapLibre takes for bounds is read by its corners as MapLibre
   * reads them, a south-west corner east of the north-east one across the antimeridian, then in
   * that form.
   *
   * @throws {MountayaElementsError} When `maxZoom` is no finite number, and when `duration`, or
   *   `padding` on any side, is no finite number from 0 up. Nothing moves.
   */
  fitBounds(bounds: BoundingBox | LngLatBoundsLike, options: FitBoundsOptions = {}): void {
    if (this.destroyed) {
      return;
    }

    const { duration, ...fit } = readFitBoundsOptions(options, "fitBounds");
    const camera = fitCameraOn(this.raw, this.toBoundingBox(bounds), {
      ...fit,
      window: this.getZoomLimits(),
    });
    if (camera !== null) {
      // A duration only where the caller states one, so MapLibre times any other flight by its
      // length, as it times its own fit's.
      this.raw.flyTo(duration === undefined ? camera : { ...camera, duration });
    }
  }

  /**
   * Eases the camera into the zoom range a specification paints over.
   *
   * A layer declares the zooms it draws at, and outside that window it paints nothing and
   * reports nothing: no error, no empty tile, just a map that did not change. Switching such an
   * overlay on from too far out therefore reads as a dead control rather than as a zoom
   * problem, and this is the move that answers it.
   *
   * The nearest bound is chosen, so the camera travels the shortest distance that makes the
   * content visible. A camera already inside the window is left alone, as is a window with
   * nothing in it (a specification with no layer, or a range whose maximum sits below its
   * minimum). A lurch to a zoom that satisfies neither bound would be worse than the blank the
   * caller can at least explain.
   *
   * Takes a whole specification or the bare window, because both are what a caller holds. A
   * specification's window is its LAYERS', from the lowest `zoom_min` to the highest
   * `zoom_max` ({@link paintZoomRange}): a source's own `zoom_max` is where its tiles stop being
   * served, and the map overzooms past it, so a camera at 18 over a source served to 15 is
   * inside a window whose layers draw to 22. A {@link ZoomRange} is what a caller reads off one
   * layer of the manifest, or off a layer of their own they placed with {@link addLayer}.
   *
   * `setOverlay` and `addEnrichment` already do this with the overlay they resolved. It is
   * public for the other direction: a specification you mounted yourself through
   * {@link setSpecification} carries the same windows and the same silence outside them.
   */
  easeIntoZoomRange(target: TileSpecification | ZoomRange): void {
    if (this.destroyed) {
      return;
    }

    const range = "sources" in target ? paintZoomRange(target.sources) : target;
    const zoom = range === null ? null : zoomIntoRange(this.raw.getZoom(), range);
    if (zoom !== null) {
      this.raw.easeTo({ duration: ZOOM_EASE_MS, zoom });
    }
  }

  /**
   * Eases the camera one zoom level in from the zoom it stands at, unrounded and within the zoom
   * window the map holds. The centre, the bearing and the pitch stay.
   */
  zoomIn(): void {
    this.controlMove("zoom-in");
  }

  /**
   * Eases the camera one zoom level out from the zoom it stands at, unrounded and within the zoom
   * window the map holds. The centre, the bearing and the pitch stay.
   */
  zoomOut(): void {
    this.controlMove("zoom-out");
  }

  /**
   * Rotates back to north, and levels the pitch: what a compass control means by reset. The centre
   * and the zoom stay.
   */
  resetNorth(): void {
    this.controlMove("reset-north");
  }

  /**
   * Sets the limits the camera may not leave: a zoom floor, a zoom ceiling and a pan lock. A
   * member left out keeps its current limit, and a member of `null` releases it: a `maxBounds`
   * of `null` lifts the lock, and a zoom limit of `null` goes back to the one a map is built
   * with when it is given none, a floor of -2 and a ceiling of 22.
   *
   * A `BoundingBox` lock is read in canonical form ({@link normalizeBoundingBox}), so a box that
   * crosses the antimeridian is locked across the line rather than cut at it. Any other shape
   * MapLibre takes for bounds is read as MapLibre reads it, corners in the order they are written,
   * so a pair whose west corner lies east of its east corner is locked across the line too.
   *
   * A lock a turn or more wide, of either kind, covers every longitude, and is handed to MapLibre
   * as the whole world a hair under a turn wide, centred on the lock, as
   * {@link maxBoundsLongitudes} writes it: MapLibre throws on a lock exactly a turn wide, whose
   * edges it wraps onto one meridian. Every narrower lock in MapLibre's own shapes is handed to
   * it as it is.
   *
   * A lock with no area is refused, and the call applies nothing, its zoom limits included: a
   * lock whose west and east edges are one meridian, or whose south and north edges are one
   * parallel, leaves the camera nowhere to stand, and MapLibre divides by that width and that
   * height. So is a lock with an edge at no finite coordinate, such as one holding NaN, and one
   * in MapLibre's own shapes that MapLibre cannot read, such as a corner past a pole. Each
   * refusal quotes the lock as it is written.
   *
   * A zoom window is applied whatever window is in place, a window above the current ceiling
   * included. One the map cannot hold is refused, and the call applies nothing, its lock
   * included: a limit that is no finite number, a floor under -2, and a floor above the ceiling,
   * the one stated beside it or the one the map holds when the floor is stated alone. A window
   * that moves is told as `zoomlimitschange`.
   *
   * @throws {MountayaElementsError} When `maxBounds` has no width, no height or an edge at no
   *   finite coordinate, when MapLibre cannot read it, and when `zoom` names a window the map
   *   cannot hold. Each refusal names what it refuses.
   */
  setConstraints(constraints: CameraConstraints): void {
    if (this.destroyed) {
      return;
    }

    // Both halves are read before either is written, so a call refused for one applies nothing.
    const held = this.getZoomLimits();
    const zoom = readZoomLimits(constraints.zoom, held, "setConstraints");
    const lock =
      constraints.maxBounds == null ? constraints.maxBounds : readMaxBounds(constraints.maxBounds);

    const { moved, window } = zoomWindowAfter(held, zoom);
    this.applyConstraints(zoom, lock);

    // Told after the write, and only for a window that moved: a call that restates the window,
    // as a base-map switch does, or that sets the pan lock alone, tells nobody.
    if (moved) {
      this.emit("zoomlimitschange", window);
    }
  }

  /**
   * Sets the language labels are drawn in.
   *
   * Applied to the live style and remembered, so it survives a `setTerrain`. The language is
   * read from a tag by `clampMapLanguage`, by its primary subtag, so `fr-CA` labels in French,
   * and a tag naming a language the tiles do not carry labels in English rather than throwing:
   * a map with English labels is a better answer to "ga-IE" than no map.
   */
  setLanguage(language: string): void {
    if (this.destroyed) {
      return;
    }

    this.language = clampMapLanguage(language);
    this.applyLanguage();
  }

  /**
   * The language labels are drawn in: the one {@link setLanguage} or the `language` option asked
   * for, as the tiles carry it.
   */
  getLanguage(): MapLanguage {
    return this.language;
  }

  // ---------------------------------------------------------------------------------------
  // Organization
  // ---------------------------------------------------------------------------------------

  /**
   * Reads the organization the map's client's publishable key belongs to, which the map's
   * watermark, its defaults and its accent are drawn from, as the hosted embed's are.
   *
   * The read is made once per key and shared with every map whose client holds that key, for as
   * long as the process lives: a read in flight is waited on and an answer is kept. It is
   * `postOrganizationLookup`, the key in its body and no credential sent. A read that fails is
   * kept by nobody, so the next load reads again, and one that reaches the client's own time
   * budget fails as any read does, so no load waits past one call's budget.
   *
   * @returns The organization.
   * @throws {MountayaElementsError} Where the client holds no publishable key, as one holding only
   *   a share token, a secret key or a browser's cookies does, which reads nothing; and where the
   *   map is closed holding no organization, or closes while the read is waiting.
   * @throws The read's own failure, where it fails or times out.
   */
  async loadOrganization(): Promise<Organization> {
    if (this.destroyed) {
      if (this.organization === null) {
        throw organizationClosedError();
      }

      return this.organization;
    }

    const publishableKey = this.client.transport.mapCredential.publishableKey;
    if (publishableKey === undefined || publishableKey === "") {
      throw new MountayaElementsError(
        "loadOrganization: the map's client holds no publishable key, so the map reads no organization; build the client with a publishable key to read one.",
      );
    }

    const organization = await OrganizationReadEngine.shared.read(this.client, publishableKey);
    if (this.destroyed) {
      throw organizationClosedError();
    }
    this.organization = organization;

    return organization;
  }

  /**
   * The organization the map's last load answered, or `null` before one did. A closed map keeps
   * the one it held.
   */
  getOrganization(): Organization | null {
    return this.organization;
  }

  // ---------------------------------------------------------------------------------------
  // Query
  // ---------------------------------------------------------------------------------------

  /**
   * The pixel a coordinate is drawn at, from the canvas's top-left corner. A destroyed map has
   * no projection, and answers `[NaN, NaN]`.
   */
  project(lngLat: [number, number]): [number, number] {
    if (this.destroyed) {
      return [Number.NaN, Number.NaN];
    }

    const point = this.raw.project(lngLat);

    return [point.x, point.y];
  }

  /**
   * The coordinate drawn at a pixel of the canvas. A destroyed map has no projection, and
   * answers `[NaN, NaN]`.
   */
  unproject(point: [number, number]): [number, number] {
    if (this.destroyed) {
      return [Number.NaN, Number.NaN];
    }

    const lngLat = this.raw.unproject(point);

    return [lngLat.lng, lngLat.lat];
  }

  /**
   * The features this map drew at a screen point, topmost first.
   *
   * Scoped to the layers this map added, in every band of {@link LayerRank}, never the whole
   * style. An unscoped `queryRenderedFeatures` answers base-map roads and landuse polygons too,
   * which is a confusing result for "what did I click on". Each feature is answered as a
   * {@link QueriedFeature}: its id, its properties, its geometry and the layer that drew it, once
   * for each layer that drew it.
   */
  featuresAt(point: [number, number]): QueriedFeature[] {
    return this.queryAt("features", point);
  }

  /** The POI features rendered at a screen point, as {@link featuresAt} answers them. */
  poisAt(point: [number, number]): QueriedFeature[] {
    return this.queryAt("pois", point);
  }

  /** The zone features rendered at a screen point, as {@link featuresAt} answers them. */
  zonesAt(point: [number, number]): QueriedFeature[] {
    return this.queryAt("zones", point);
  }

  /**
   * The itinerary features (routed lines and waypoints) rendered at a screen point, as
   * {@link featuresAt} answers them.
   */
  itinerariesAt(point: [number, number]): QueriedFeature[] {
    return this.queryAt("itineraries", point);
  }

  /**
   * Ground elevation at a coordinate, in meters.
   *
   * Answered by the Data API through the injected client rather than read off the map: the
   * terrain raster a map renders is a shaded image, not a height field, so there is nothing
   * on the client to sample. `null` when the point falls outside DEM coverage.
   *
   * Selects the one field it reads. A terrain sample also carries slope, aspect, its octant,
   * a steepness band and a distance, and this method answers a number, so the default full
   * selection would spend five fields per call on values nothing here can reach.
   */
  async elevationAt(lngLat: [number, number]): Promise<number | null> {
    const result = await this.client.data.terrainSamples(
      { locations: [[...lngLat]] },
      { select: { samples: { elevation: true } } },
    );

    return result.samples[0]?.elevation ?? null;
  }

  /**
   * Full-text search across places, POIs, ways and the caller's own itineraries, collections
   * and zones.
   *
   * A pass-through to the Data API, holding nothing. It is here because a search box on a
   * map is a map concern and because the alternative is worse: a consumer already holding a
   * `MountayaMap` would otherwise thread the client through to the control that needs it,
   * for the one call that turns a query into somewhere to fly.
   *
   * No `select`, unlike {@link elevationAt}. That one reads a single field and a full
   * selection would spend four more per call; a search result is read whole (every target's
   * rows, their geometry and the per-target errors) by whatever renders it.
   *
   * `signal` aborts the request. A typeahead issues one per keystroke and needs the ones it
   * has already replaced to stop, so this is the parameter that makes the method usable
   * rather than a convenience on it.
   */
  async search(
    input: SearchInput,
    options: { readonly signal?: AbortSignal | undefined } = {},
  ): Promise<SearchResult> {
    return this.client.data.search(input, { signal: options.signal });
  }

  /**
   * Asks for the device location through the geolocation seam, and frames it: the camera fits the
   * box the fix's accuracy spans ({@link fitBounds}), at zoom 16 at most, so a coarse fix frames
   * the area it may be anywhere in and a precise one a street. A fix that states no accuracy, or
   * one that is no finite number from 0 up, is framed as its position alone, at that ceiling.
   *
   * It still THROWS on a refusal, where the seam answers one, and that asymmetry is the API
   * rather than an oversight: this method's contract is "the camera is now on the device", so
   * there is no coordinate to return when it is not. A caller that wants to branch on the reason
   * reads `geolocation.locate()` itself, which is what the editor's own `tryGeolocate` does.
   *
   * A destroyed map has no camera to put on the device, so it refuses without asking the seam:
   * a fix asked of a browser may prompt the reader, and nothing would follow the prompt.
   *
   * @throws {MountayaElementsError} When the seam refuses a fix, with its reason, and when the
   *   map is destroyed.
   */
  async locate(options: GeolocationFixOptions = {}): Promise<[number, number]> {
    if (this.destroyed) {
      throw new MountayaElementsError("Geolocation is unavailable: the map is destroyed.");
    }

    const fix = await this.geolocation.locate(options);
    if (!fix.ok) {
      throw new MountayaElementsError(`Geolocation is unavailable: ${fix.reason}.`);
    }

    const radius = Number.isFinite(fix.accuracyMeters) ? Math.max(fix.accuracyMeters, 0) : 0;
    this.fitBounds(accuracyBounds(fix.position, radius), { maxZoom: LOCATE_MAX_ZOOM });

    return fix.position;
  }

  /**
   * setLayerVisibility shows or hides one layer of a drawn overlay, by its manifest id.
   *
   * The unit here is a LAYER, not an overlay, and that is the whole reason it exists: a
   * points-of-interest overlay is one slug carrying a layer per category, so offering the
   * categories separately means addressing them separately. `setOverlay` is the wrong verb
   * (it swaps the whole slug), and removing the layer is worse: re-adding it refetches tiles
   * the browser already holds, so a category toggled twice flickers.
   *
   * The choice survives a base-map switch. `setStyle` wipes every layer and the replay
   * re-adds them at their manifest default, so a hidden layer would otherwise reappear the
   * next time the user changed terrain.
   *
   * A layer the style does not carry is ignored rather than throwing: a caller reading
   * category ids out of the manifest is naming layers that may not be mounted yet, and the
   * intent is recorded either way so it applies when they are.
   */
  setLayerVisibility(layerId: string, visible: boolean): void {
    if (this.destroyed) {
      return;
    }

    if (this.writeLayerVisibility(layerId, visible)) {
      this.reportDisplayChange();
    }
  }

  /**
   * isLayerVisible reports whether a layer is shown, that is not hidden by
   * {@link setLayerVisibility}.
   *
   * Answers the INTENT, not the live style, so it stays correct across a base-map switch and
   * before the layer it names has mounted. A picker rendering its own checkboxes needs the
   * same answer the map will apply, not the one the style happens to hold this frame.
   */
  isLayerVisible(layerId: string): boolean {
    return !this.hiddenLayerIds.has(layerId);
  }

  /**
   * The manifest concept keys currently drawn, in the order their layers were mounted.
   *
   * A `key` is the wire's stable, human-readable slug for a map concept (`"parking"`,
   * `"hillshade"`), and it MAY repeat across several layers of one overlay when a concept takes
   * more than one to draw, a fill plus its symbol being the usual case. The spec's own field
   * description says clients group and toggle by it, which is what makes this the unit a
   * picker should offer rather than the layer.
   *
   * Read from the desired set rather than the live style, for the same reason
   * {@link isLayerVisible} answers intent: a picker built while a style reload is in flight
   * must list what the map is going to draw, not the gap.
   *
   * `rank` narrows the answer to one band, which is what a picker for a KIND of content
   * needs. A points-of-interest control offering `drawnLayerKeys()` unfiltered lists the
   * hillshade and the slope overlay beside the mountain huts, because a drawn key is a drawn
   * key. A key is listed when ANY of its layers ranks there: a concept drawn as a fill plus
   * its label is one row, not two.
   *
   * The empty key names no concept, and is never listed: the wire gives it to a layer that
   * belongs to none, an itinerary's own lines among them.
   *
   * @returns The keys, as one frozen array per `rank` until the next `displaychange`.
   */
  drawnLayerKeys(rank?: LayerRank): readonly string[] {
    return this.displayAnswer(`keys:${rank ?? ""}`, () =>
      drawnKeys(this.drawnSpecifications(), this.paint.layerRanks, rank),
    );
  }

  /**
   * The ids of the drawn layers carrying one manifest key. Empty for a key nothing draws, and for
   * the empty key, which names no concept: a layer carrying it is no key's, and the empty key
   * reads as shown ({@link isKeyVisible}).
   *
   * @returns The ids, as one frozen array per `key` until the next `displaychange`.
   */
  layerIdsForKey(key: string): readonly string[] {
    return this.displayAnswer(`ids:${key}`, () => keyLayerIds(this.drawnSpecifications(), key));
  }

  /**
   * drawnSpecifications answers the tile specifications the map's slots ask for, in the order
   * each slot was first asked for: the content the manifest's keys name. A slot drawn from a
   * feature collection built here carries no key.
   */
  private drawnSpecifications(): TileSpecification[] {
    return [...this.requests.askedContent()].flatMap((desired) =>
      desired.kind === "tiles" ? [desired.specification] : [],
    );
  }

  /**
   * Shows or hides every layer drawing one manifest concept.
   *
   * The form a picker wants. Toggling a concept that takes a fill AND a symbol through
   * {@link setLayerVisibility} means finding both ids and remembering that missing one leaves
   * a half-drawn feature (labels floating over nothing) rather than a hidden one.
   */
  setKeyVisibility(key: string, visible: boolean): void {
    if (this.destroyed) {
      return;
    }

    // One report for the key, however many layers draw it.
    let changed = false;
    for (const id of this.layerIdsForKey(key)) {
      changed = this.writeLayerVisibility(id, visible) || changed;
    }

    if (changed) {
      this.reportDisplayChange();
    }
  }

  /**
   * Whether a concept is shown. A key drawing nothing reads as visible, matching
   * {@link isLayerVisible}: nothing has been hidden, so nothing is.
   */
  isKeyVisible(key: string): boolean {
    return this.layerIdsForKey(key).every((id) => this.isLayerVisible(id));
  }

  /**
   * Shows or hides the restricted stretches of every itinerary the map draws: the stripes over
   * each stretch of a route that follows a way restricting who may pass, and the warning icon of
   * its kind. They are shown until a host hides them.
   *
   * The choice stands for every itinerary drawn from here on and across a base-map switch, and a
   * stretch's layers stay in the style while hidden, so showing them again fetches nothing. A
   * layer hidden by id ({@link setLayerVisibility}) stays hidden either way. An unchanged value is
   * a no-op.
   *
   * @param visible Whether the stretches are shown.
   */
  setAccessRestrictionsVisibility(visible: boolean): void {
    if (this.destroyed || this.accessRestrictionsVisible === visible) {
      return;
    }

    this.accessRestrictionsVisible = visible;
    const ids = this.drawnSpecifications().flatMap((specification) =>
      specification.sources.flatMap((source) =>
        roadAccessLayersOf(source).map(({ layer }) => layer.id),
      ),
    );
    // Written once a style can take it, as a layer's own visibility is: mid-switch the layers
    // named here belong to the style being replaced, and the replay draws them as asked.
    this.eventEngine.afterStyleLoad(() => {
      for (const id of ids) {
        this.applyVisibility(id, visible && !this.hiddenLayerIds.has(id) ? "visible" : "none");
      }
    });
  }

  /** Whether the map shows the restricted stretches of the itineraries it draws. */
  isAccessRestrictionsVisible(): boolean {
    return this.accessRestrictionsVisible;
  }

  // ---------------------------------------------------------------------------------------
  // Lifecycle and metadata
  // ---------------------------------------------------------------------------------------

  /**
   * Loads the layers manifest: every terrain, overlay and enrichment this credential may draw in
   * the studio scope {@link setLayersOrganization} names. {@link getLayers} answers the one
   * already loaded, with no read.
   *
   * It is the Tile API's own catalog, read under the `tiles` scope the tiles themselves need, so
   * a key that draws tiles draws a map from it. Under a publishable key or a share token it lists
   * only the overlays the organization's allowlist admits.
   *
   * Read through the client once, then held for the life of the scope and shared: `setTerrain`,
   * `setOverlay` and `addEnrichment` all resolve their slugs through it, so a map that switches
   * base maps reads the catalogue once. A caller building their own picker wants the same
   * object, which is why it is public and why every method here takes a slug. Each read that
   * lands is told as `layerschange`.
   *
   * A read that fails rejects every reader waiting on it, and is not kept: the next call reads
   * again. Kept, one failed read would fail every later `setTerrain`, `setOverlay` and
   * `addEnrichment` on the map, and every caller that retried would be handed the same rejection.
   *
   * A read that lands after the scope moved is another scope's catalogue: it is kept by nobody,
   * told to nobody, and every reader waiting on it is answered the current scope's instead.
   *
   * A destroyed map reads nothing more: it answers the manifest it holds, and refuses where it
   * holds none.
   *
   * @throws {MountayaElementsError} When the map is destroyed and holds no manifest, as the
   *   promise's rejection.
   */
  loadLayers(): Promise<Layers> {
    if (this.destroyed) {
      return this.resolvedManifest === undefined
        ? Promise.reject(
            new MountayaElementsError(
              "loadLayers: the map is destroyed and holds no layers manifest, and a destroyed " +
                "map reads none. Read it through the client with client.tiles.getTileLayers.",
            ),
          )
        : Promise.resolve(this.resolvedManifest);
    }

    if (this.manifest !== null) {
      return this.manifest;
    }

    const organization = this.layersOrganization;
    const read: Promise<Layers> = this.client.tiles
      .getTileLayers(organization === null ? {} : { query: { organization_id: organization } })
      .then(
        (envelope) => {
          // The scope moved while this read was out. A failure of it says nothing about the
          // scope now held either, which is why both arms ask the current one.
          if (this.manifest !== read) {
            return this.loadLayers();
          }

          const layers = unwrap(envelope, "layers manifest");
          // Kept for `getLayers`, which is the whole reason the value is stored as well as the
          // promise. Written inside the chain rather than by the caller so every path through
          // this method fills it: a second reader awaiting the memoized promise gets the value
          // and the field gets it too, once.
          this.resolvedManifest = layers;
          this.emit("layerschange", undefined);

          return layers;
        },
        (error: unknown) => {
          if (this.manifest !== read) {
            return this.loadLayers();
          }

          throw error;
        },
      );
    this.manifest = read;
    // Dropped as it fails, and only if it is still the read held: the rejection itself still
    // reaches every reader through `read`.
    read.catch(() => {
      if (this.manifest === read) {
        this.manifest = null;
      }
    });

    return read;
  }

  /**
   * The layers manifest if it has already resolved, and `undefined` if it has not.
   *
   * **It never fetches.** Nothing read yet answers `undefined`, and the caller decides whether
   * that is a reason to wait on {@link loadLayers} or a reason to render nothing for now, the same
   * contract `StudioCache.get` states, so the two "read what is already held" surfaces in this
   * family read the same way.
   *
   * The reason it exists is the second mount rather than the first. A surface that mounts a
   * picker, unmounts it and mounts it again would otherwise render once with no catalogue every
   * time, because a promise resolves a microtask later however long its value has been in
   * memory. A studio opening and closing panels does that repeatedly, and the flash of an empty
   * overlay list reads as a bug rather than as a load.
   */
  getLayers(): Layers | undefined {
    return this.resolvedManifest;
  }

  /**
   * Names the studio scope the layers manifest is read for: an organization, sent as
   * `organization_id`, or null for the read that names none.
   *
   * Every tile URL the manifest hands out for a named scope names it too, an overlay's and the
   * itinerary and zone layers' alike, and the Tile API draws each tile in that scope alone. Under
   * a person's own session (Mountaya's console) that is the overlays the scope draws, and the
   * itineraries and zones the scope holds: the person's own when none is named, an
   * organization's when it is, never another space's. So a manifest read for one scope is no
   * catalogue for another. Under a publishable key or a share token the scope may name only the
   * credential's own organization, and the manifest is that organization's allowlist whether it
   * is named or not. Moving the scope drops the manifest held, which {@link getLayers} then
   * answers as undefined and `layerschange` tells, and the next {@link loadLayers} reads it for
   * the new scope. A read still out for the scope before is dropped as it lands. Naming the scope
   * the map already reads for, or an empty string where none is named, changes nothing.
   *
   * What the map already draws stays drawn: an overlay, an itinerary layer or a zone layer keeps
   * the tile URLs of the scope it was resolved in, so a caller redraws what it still wants once
   * the new manifest has landed.
   *
   * @param organizationId The organization whose scope the manifest is read for, or null for
   *   the read that names none.
   */
  setLayersOrganization(organizationId: string | null): void {
    if (this.destroyed) {
      return;
    }

    const next = organizationId === "" ? null : organizationId;
    if (next === this.layersOrganization) {
      return;
    }

    this.layersOrganization = next;
    const held = this.resolvedManifest !== undefined;
    // Dropping the promise is what makes a read still out stale: it compares itself with the
    // promise held as it lands.
    this.manifest = null;
    this.resolvedManifest = undefined;
    if (held) {
      this.emit("layerschange", undefined);
    }
  }

  /**
   * Whether a refusal of access stands now: true from the first refusal `accessrequired` reports
   * until `accessrestored` reports the last of them over, and false otherwise.
   *
   * It is the standing answer the two events report the changes of. The map keeps it from its
   * construction, listened to or not, since the first refusal can land before a host has attached
   * a handler: read it once as you start listening, then follow the two events. It is already true
   * as `accessrequired` is told, and already false as `accessrestored` is. A destroyed map answers
   * what it ended on.
   */
  isAccessRequired(): boolean {
    return this.refusals.size > 0;
  }

  /**
   * Resolves once the map is ready to take sources and layers, and at once for a destroyed map,
   * which is waiting on no style.
   */
  async whenReady(): Promise<void> {
    if (this.destroyed || this.raw.isStyleLoaded()) {
      return;
    }

    await this.whenStyleLoaded();
  }

  /**
   * Subscribes to a map event. Returns the unsubscribe, so a caller never has to keep the
   * handler around to detach it, the mistake that leaks listeners in every React codebase.
   *
   * Every handler of an event is told, in the order they subscribed. One that throws stops
   * neither the handlers after it nor the call that reported the event: the first error of a
   * round is thrown again on a microtask, where the page's own handling of an uncaught error
   * sees it.
   *
   * @param event The event, such as `"moveend"`, `"click"` or `"styleload"`.
   * @param handler Called with the event's payload.
   * @returns An unsubscribe that detaches this handler and no other.
   */
  on<E extends MountayaMapEvent>(
    event: E,
    handler: (payload: MountayaMapEvents[E]) => void,
  ): Unsubscribe {
    // A destroyed map emits nothing, so there is nothing to attach and nothing to detach.
    if (this.destroyed) {
      return () => {};
    }

    let set = this.listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(event, set);
    }

    // Erased on the way in, since one map holds the listeners of every event. `emit` casts it
    // back where the event and its payload are known together.
    const erased = handler as ErasedListener;
    set.add(erased);

    return () => {
      set.delete(erased);
    };
  }

  /**
   * Tears the map down. Idempotent: calling it twice is not an error.
   *
   * A call still in flight draws nothing once it resumes: a specification being fetched, a Data
   * API query an add or an edit is waiting on, a terrain switch still reading the manifest, and
   * a call that has its answer and is waiting on the style to load. Each resolves as a
   * superseded one does, and none reaches the renderer that was removed. A hit-test waiting on
   * its animation frame is dropped with them.
   *
   * **From here on the map is inert.** No method reaches the renderer, throws, or is left
   * pending, and none reads through the client for a drawing nobody will see:
   *
   * - A `set`, an `add` of an overlay or a specification, a toggle and a base-map switch resolve
   *   at once, {@link setItinerary} with `{ drawn: false }`.
   * - Every `clear`, `remove`, `edit` of a marker or a slot, camera move and visibility write
   *   does nothing.
   * - A getter keeps answering what the map showed as it was destroyed: its language, the slots
   *   it had drawn, the layers it had hidden, and its camera, which {@link getCamera} reads off
   *   the pose the renderer ended on. {@link featuresAt} and its siblings answer no feature, and
   *   {@link project} and {@link unproject} `[NaN, NaN]`.
   * - No event is emitted, and {@link on} attaches nothing.
   *
   * What stays is what never was the renderer's. {@link elevationAt} and {@link search} read
   * through the client as before. A Data API `add` handed an input, and an `edit` that changes a
   * query, still ask the client, since the result they resolve to is the query's own, and they
   * draw and record nothing. {@link loadLayers} reads no manifest: it answers the one the map
   * holds, and rejects where it holds none. {@link locate} rejects without asking the device,
   * having no camera to move.
   */
  destroy(): void {
    if (this.destroyed) {
      return;
    }

    this.destroyed = true;

    // Every request in flight is superseded: no slot holds a token one of them owns, no mount
    // waits to be drawn, and a terrain switch finds a later base-map request than its own.
    this.requests.abandon();
    this.pendingLayers.clear();
    this.carriedLayers.clear();
    this.baseMapRequestCount += 1;
    this.cancelFeatureHover();

    this.dropMarkers();
    this.listeners.clear();
    // Deterministic, and ahead of remove(). A base-map switch leaves MapLibre listeners
    // attached, so they accumulate across every setTerrain and only this detaches them.
    this.eventEngine.dispose();
    this.raw.remove();

    // The engine has dropped the work it held for a style. A call awaiting one is settled here,
    // and finds its request superseded as it resumes. So is a call waiting for the one that
    // superseded it, which has no slot left to give back.
    for (const settle of [...this.styleWaits]) {
      settle();
    }

    // The switch's own waits, and a switch that waits for the context to return, which was never
    // asked of the renderer and whose call is told so with a rejection.
    this.baseMap.destroy();

    this.requests.settleSuperseded();
  }

  // ---------------------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------------------

  /**
   * buildTransformRequest derives MapLibre's credential hook from the injected client.
   *
   * Reading it off the client rather than asking for it again is what keeps one credential
   * in one place. The client's own projection refuses to hand over a secret key, so a map
   * built from a server-side client authenticates as nobody rather than leaking one.
   *
   * All three values come off the same transport for that reason: the credential, the
   * origin allowed to receive it, and the language the labels are rendered in. A tile's
   * server-rendered legend and a validation sentence from the REST call beside it then
   * arrive in one language rather than two, which is not something a caller can fix from
   * outside, because the map is what talks to MapLibre.
   *
   * The client's session token is read off `mapCredential` on every request the transform
   * claims, so a client holding its token as a function sends each new tile, sprite and glyph
   * request with the token current at that request, as its REST calls do. The rest of the
   * projection is read once, here: it is the client's credential, which a client holds for its
   * life. An explicit `credential` option is the caller's, and its own function, if it holds
   * one, is what is read per request.
   *
   * MapLibre is handed the transform through {@link sentCredentials}, which keeps the credential
   * each request it claims leaves with, so a refusal of a credential the map has replaced since is
   * told to nobody.
   *
   * @throws {MountayaElementsError} When the `credential` option holds a key or a token that
   *   cannot be sent, and when the client's Tile API address names no place a request can be
   *   matched against, whose refusal by the transform is the `cause`.
   */
  private buildTransformRequest(options: MountayaMapOptions): RequestTransform {
    const transport = options.client.transport;
    // The caller's own credential is held to the client's local checks here, named as the map's
    // option, so the refusal below is the address's alone. The client's projection was checked
    // when the client was built, and its session token is checked by the client at each read.
    if (options.credential !== undefined) {
      assertMapCredential(options.credential, "credential.", "new MountayaMap");
    }
    const credential = options.credential ?? {
      ...transport.mapCredential,
      sessionToken: () => transport.mapCredential.sessionToken,
    };

    let claim: RequestTransform;
    try {
      claim = createTransformRequest({
        ...credential,
        // The client's language, and `*` where it states none, as every request the client makes
        // itself asks for no language in particular rather than for the browser's: a tile, a
        // style, a sprite and a glyph come back in the language a REST answer beside them does.
        // The labels' own language keeps the browser's where the client states none
        // (`MountayaMapOptions.language`).
        language: transport.requestLanguage ?? "*",
        origins: [transport.tilesBaseUrl],
      });
    } catch (cause) {
      // The one refusal the transform makes of this call is of the address, which it names as
      // an option of its own that the caller of the map never wrote. Said again here in the
      // map's words, a string that may hold a password left unquoted, as the transform leaves it.
      const stated: unknown = transport.tilesBaseUrl;
      const quoted =
        typeof stated === "string" && stated.includes("@")
          ? 'holds an "@" and is not quoted, since a password may stand before it'
          : `is ${printValue(stated)}`;

      throw new MountayaElementsError(
        `new MountayaMap: the client's Tile API address (client.transport.tilesBaseUrl) ${quoted}, ` +
          "which names no place a request can be matched against, so the map cannot tell which " +
          "requests carry the credential. Build the client with a `baseUrls.tiles` that is an " +
          "http or https URL, or a path of the page's own origin, or hand the map a " +
          "`transformRequest` of your own.",
        { cause },
      );
    }

    this.sentCredentials = new SentCredentialsEngine(claim);

    return this.sentCredentials.transform;
  }

  private bindMapEvents(): void {
    // Through the event engine, never `this.raw.on` directly: every handler below is an inline
    // arrow, which cannot be passed back to `map.off`, so without one object holding the
    // references, `destroy()` could only hope `map.remove()` swept them.
    this.eventEngine.on("click", (event: MapMouseEvent) => {
      this.onceDispatched(event, () => {
        const lngLat = pointerLngLat(event);
        const point: [number, number] = [event.point.x, event.point.y];

        this.emit("click", { lngLat, point });

        // Hit-testing only when someone asked for it. `emit` drops an event nobody listens
        // for, but the argument is evaluated first, so the query would run either way (see
        // the note on `mousemove` below, which is the same cost every frame).
        if (!this.listening("featureclick")) {
          return;
        }

        const features = this.featuresAt(point);
        if (features.length > 0) {
          this.emit("featureclick", { features, lngLat });
        }
      });
    });

    this.eventEngine.on("contextmenu", (event: MapMouseEvent) => {
      this.onceDispatched(event, () => {
        this.emit("contextmenu", {
          lngLat: pointerLngLat(event),
          point: [event.point.x, event.point.y],
        });
      });
    });

    this.eventEngine.on("mousemove", (event: MapMouseEvent) => {
      // Guarded, because this one runs on every pointer move: a map drawn on and never hovered
      // asks the renderer nothing.
      if (!this.listening("featurehover")) {
        return;
      }

      // The move only records where the pointer is and asks for a frame, so a burst of moves
      // inside one frame costs one hit-test, taken where the pointer ended it.
      this.hoverPosition = {
        lngLat: pointerLngLat(event),
        point: [event.point.x, event.point.y],
      };
      if (this.hoverFrame === null) {
        this.hoverFrame = requestAnimationFrame(() => {
          this.hoverFrame = null;
          this.reportFeatureHover();
        });
      }
    });

    this.eventEngine.on("mouseout", (event: MapMouseEvent) => {
      // Nothing is under a pointer that left the canvas, and no move follows to say so. A
      // hit-test still waiting on its frame would answer for a position the pointer no longer
      // holds, so it is dropped and the leave is reported in its place.
      this.cancelFeatureHover();
      if (this.listening("featurehover")) {
        this.emit("featurehover", {
          features: [],
          lngLat: pointerLngLat(event),
        });
      }
    });

    // Two channels off one gesture, because the two kinds of listener a camera attracts want
    // opposite things. A needle or a readout has to be told per frame or it stands still
    // through the drag and jumps at the end of it; an area-scoped query told per frame would
    // fire a request per frame. Both carry the same pose, so a caller picks by what it costs.
    //
    // Unguarded, unlike `mousemove` above: the payload is four getters off the renderer's own
    // transform, where that one asks the renderer for a hit-test. Asking whether anyone is
    // listening would cost about as much as answering them.
    this.eventEngine.on("move", () => {
      this.emit("move", this.getCamera());
    });

    this.eventEngine.on("moveend", () => {
      this.emit("moveend", this.getCamera());
    });

    this.baseMap.bindStyleEvents();

    this.eventEngine.on("error", (event: ErrorEvent) => {
      // Read for what it says of the style before anyone is told, so a switch asked for from an
      // `error` handler waits on nothing.
      this.baseMap.noteError();
      // Read as what it is: MapLibre types the member as anything that holds a message, fires
      // values that are no Error, and may fire none, which the emit below reads.
      const error: unknown = event.error;

      // A refusal from the Tile API arrives here, inside MapLibre's own fetching, with no call
      // of the caller's on the stack to reject. Reported as its own event, it lets an
      // application tell a refusal of access (what the credential or the agreement does not
      // cover) from a map that broke, which look identical in MapLibre's error channel.
      const status = accessRefusalStatus(error);
      if (status !== null) {
        // Whether the request left under a credential the map has replaced since is the request
        // side's to work out, from the credential the map's own transform kept for it.
        const url = accessRefusalUrl(error);
        const superseded = this.sentCredentials?.isSuperseded(url) ?? false;
        if (!this.refusalHeard(status, url, accessRefusalSource(event), superseded)) {
          // Told to nobody: a client over the map reads the same verdict, and a style refused so
          // is asked for again under the credential the client sends now.
          tellNobodyOf(error);
          const asked = this.sentCredentials?.askedFor(url);
          if (asked !== undefined) {
            this.baseMap.askAgain(asked);
          }
        }

        return;
      }

      this.emit("error", {
        error:
          error === undefined
            ? new Error("The map reported an error.")
            : errorFrom(error, unawaitedFailures.renderer),
      });
    });

    // A tile that loads answers its source's refusal, and a style that loads the one that names
    // no source. The stream also carries a source's description and its visibility: a tile is the
    // one event among them that answers a refusal.
    this.eventEngine.on("sourcedata", (event: MapSourceDataEvent) => {
      if (event.tile !== undefined) {
        this.answerAccess({ kind: "tile", source: event.sourceId });
      }
    });
    this.eventEngine.on("style.load", () => {
      this.answerAccess({ kind: "style" });
    });

    this.baseMap.bindContextEvents();

    // Once, when the first style has drawn: a stylesheet imported beside the map is applied by
    // then, so a canvas it never placed is a map running without it.
    this.eventEngine.on("load", () => {
      warnOnMissingStylesheet(this.raw.getCanvas());
      if (this.container !== null) {
        warnOnCollapsedContainer(this.container);
      }
    });
  }

  /**
   * onceDispatched runs `report` for a click or a right-click once every listener of the gesture
   * has run, unless one of them took it or the map was destroyed meanwhile.
   *
   * MapLibre calls every listener of an event whatever one of them prevents, in the order they
   * were attached, and this map's own are attached first, as it is built. An edit engine that
   * handles a click marks it with `preventDefault` from a listener attached later, so the mark
   * is readable only after the dispatch: a microtask later, which is still inside the task the
   * reader's gesture arrived in.
   */
  private onceDispatched(event: MapMouseEvent, report: () => void): void {
    queueMicrotask(() => {
      if (!event.defaultPrevented && !this.destroyed) {
        report();
      }
    });
  }

  /**
   * reportFeatureHover runs the one hit-test a frame's pointer moves asked for, at the position
   * the pointer ended the frame on, and tells the `featurehover` listeners what it found.
   *
   * It asks about the itinerary's layers alone ({@link itinerariesAt}): the routed lines and the
   * waypoints are what a hover follows, and a query across every ranked layer the map holds, the
   * overlays and the points of interest among them, would cost each frame a hit-test over
   * layers no listener reads. A listener that ended before the frame arrived is told nothing.
   */
  private reportFeatureHover(): void {
    const position = this.hoverPosition;
    this.hoverPosition = null;
    if (position === null || !this.listening("featurehover")) {
      return;
    }

    this.emit("featurehover", {
      features: this.itinerariesAt(position.point),
      lngLat: position.lngLat,
    });
  }

  /**
   * refusalHeard tells a refusal of access one of the map's own requests met, and answers whether
   * it told it.
   *
   * A refusal of a credential the map has replaced since ({@link refusesSupersededCredential}) is
   * told to nobody and starts no standing refusal, whatever stands already. Every other refusal
   * stands for its source, or for none, and is told as `accessrequired`.
   *
   * @param status The refusal's status.
   * @param url The address refused, as the refusal is told with it.
   * @param source The source whose tile was refused, or null for a request that names none.
   * @param superseded Whether the request left under a credential other than the one the map
   *   sends now.
   * @returns Whether the refusal was told.
   */
  private refusalHeard(
    status: number,
    url: string,
    source: string | null,
    superseded: boolean,
  ): boolean {
    if (refusesSupersededCredential(status, superseded)) {
      return false;
    }

    this.answerAccess({ kind: "refused", source });
    this.emit("accessrequired", { status, url });

    return true;
  }

  /**
   * answerAccess moves the refusals of access that stand by what the map heard, and tells
   * `accessrestored` where that ended the last of them. The source a tile belongs to is read off the
   * style as the answer arrives, so a source that left the style takes its refusal with it.
   */
  private answerAccess(answer: AccessAnswer): void {
    const { restored, standing } = accessStandingAfter(
      this.refusals,
      answer,
      (id) => this.raw.getSource(id) !== undefined,
    );
    this.refusals = standing;
    if (restored) {
      this.emit("accessrestored", undefined);
    }
  }

  /** cancelFeatureHover drops the hit-test waiting on its frame and the position it would read. */
  private cancelFeatureHover(): void {
    if (this.hoverFrame !== null) {
      cancelAnimationFrame(this.hoverFrame);
      this.hoverFrame = null;
    }

    this.hoverPosition = null;
  }

  /**
   * reportBaseMapFailure tells the map's listeners that the base map the constructor asked for
   * did not arrive.
   *
   * A refusal of access is the layers manifest's, the one read on that path the API answers with
   * a status, and it is reported as `accessrequired` with the manifest's address, as a refused
   * tile is with its own. Every other failure (the manifest unreachable, a terrain it does not
   * list, a style that does not parse) is reported as `error`.
   */
  private reportBaseMapFailure(error: unknown): void {
    const status = accessRefusalStatus(error);
    if (status !== null) {
      // The manifest is read once per base map and names no source, as a style does. It is read
      // through the client, which reads its credential at the read, not through the map's own
      // transform, so the map keeps no credential it could have left under.
      this.refusalHeard(
        status,
        layersManifestAddress(this.client.transport.tilesBaseUrl),
        null,
        false,
      );

      return;
    }

    this.emit("error", { error: errorFrom(error, unawaitedFailures.baseMap) });
  }

  /**
   * applyConstraints hands MapLibre the limits a call names: a zoom window already read against
   * the one the map holds ({@link readZoomLimits}), and a pan lock already written as
   * `setMaxBounds` takes it, or `null` to lift the lock. A limit left `undefined` keeps its
   * current value.
   *
   * The window is written far limit first. MapLibre refuses a floor above the ceiling it holds,
   * so a window above the current one has its ceiling raised before its floor.
   */
  /**
   * collapseCredits closes the compact credit line the first time the renderer opens it, so a
   * map built with `compactAttribution: "collapsed"` shows the button alone from the start.
   *
   * The renderer opens a compact credit line as it compacts it, and closes it at the reader's
   * first drag: there is no option for a line closed from the start. It compacts the line as the
   * control is added, or, while the style has stated no credit yet, as the first credit arrives
   * with the style or a source, so the line is closed at once where it is open already and
   * otherwise in the step that opens it, after the control's own listener. Once closed, the
   * button is the reader's: a line they open stays open.
   */
  private collapseCredits(): void {
    const close = (): boolean => {
      const credits = this.raw.getContainer().querySelector(`.${ATTRIBUTION_CONTROL_CLASS}`);
      if (credits === null || !credits.classList.contains(ATTRIBUTION_SHOWN_CLASS)) {
        return false;
      }

      credits.classList.remove(ATTRIBUTION_SHOWN_CLASS);

      return true;
    };

    if (close()) {
      return;
    }

    const releases: (() => void)[] = [];
    const closeOnce = () => {
      if (close()) {
        for (const release of releases) {
          release();
        }
      }
    };
    releases.push(
      this.eventEngine.on("styledata", closeOnce),
      this.eventEngine.on("sourcedata", closeOnce),
      this.eventEngine.on("terrain", closeOnce),
    );
  }

  private applyConstraints(zoom: ZoomLimitsWrite, lock: LngLatBoundsLike | null | undefined): void {
    if (zoom.ceilingFirst && zoom.max !== undefined) {
      this.raw.setMaxZoom(zoom.max);
    }
    if (zoom.min !== undefined) {
      this.raw.setMinZoom(zoom.min);
    }
    if (!zoom.ceilingFirst && zoom.max !== undefined) {
      this.raw.setMaxZoom(zoom.max);
    }
    if (lock !== undefined) {
      this.raw.setMaxBounds(lock);
    }
  }

  /**
   * placeLayer puts a layer in the style at a rank, or moves one already there to it, and
   * answers whether anything moved. {@link addLayer} is this with the change reported.
   */
  private placeLayer(layer: AddLayerObject, rank: LayerRank): boolean {
    const placement = placeRanked(this.raw.getLayersOrder(), this.layerRankById, layer.id, rank);
    if (placement === null) {
      // Already where it belongs. The visibility the caller chose is restated all the same.
      if (this.hiddenLayerIds.has(layer.id)) {
        this.applyVisibility(layer.id, "none");
      }

      return false;
    }

    // The anchor was resolved with the layer's own entry left out, so a layer moving to another
    // rank never anchors against itself; its rank is recorded once the anchor is known. A layer
    // placed at another rank than it holds is placed anew, so its entry goes last among the
    // layers placed, the order a query names them in, where a map keeps a key it sets again where
    // it stood.
    if (this.layerRankById.get(layer.id) !== rank) {
      this.layerRankById.delete(layer.id);
    }
    this.layerRankById.set(layer.id, rank);
    if (this.raw.getLayer(layer.id) === undefined) {
      this.raw.addLayer(layer, placement.beforeId);
    } else {
      this.raw.moveLayer(layer.id, placement.beforeId);
    }

    if (this.hiddenLayerIds.has(layer.id)) {
      this.applyVisibility(layer.id, "none");
    }

    return true;
  }

  /**
   * placePendingLayers places the layers of the caller's own that waited for a style
   * ({@link pendingLayers}), in the order each was last asked for, and reports one change for
   * all of them.
   *
   * It runs as a style loads, inside the renderer's own dispatch and with no call of the
   * caller's on the stack. A layer the style refuses is reported on `error`, and the layers
   * after it are placed all the same. A layer {@link editLayer} edited while it waited is placed,
   * then edited.
   */
  private placePendingLayers(): void {
    if (this.pendingLayers.size === 0) {
      return;
    }

    const waiting = [...this.pendingLayers.values()];
    this.pendingLayers.clear();

    let moved = false;
    for (const { edit, layer, rank } of waiting) {
      try {
        moved = this.placeLayer(layer, rank) || moved;
        if (edit !== undefined) {
          this.writeLayerPatch(layer.id, edit);
        }
      } catch (error) {
        this.emit("error", { error: errorFrom(error, unawaitedFailures.ownLayer) });
      }
    }

    if (moved) {
      this.reportDisplayChange();
    }
  }

  /**
   * ownLayersCarrier answers the `transformStyle` a base-map switch hands MapLibre to carry the
   * layers of the caller's own over to the style it brings in, or undefined where it has none to
   * carry: no such layer is on the style as the switch is made, and none an earlier switch carried
   * waits to be placed again.
   *
   * The switch carries the layers it finds as it is made, so one added while it fetches its
   * document is left to the caller ({@link addLayer}), and one removed meanwhile is not carried.
   * The hook reads the layers off the style the switch leaves as the style it asked for lands, and
   * writes the sources they draw from into that style ({@link carryOwnLayers}). The layers
   * themselves are placed again as the style's content is drawn again ({@link placeCarriedLayers}).
   */
  private ownLayersCarrier(): TransformStyleFunction | undefined {
    const carried = [...this.ownLayers.keys()].filter(
      (id) => this.raw.getLayer(id) !== undefined || this.carriedLayers.has(id),
    );
    if (carried.length === 0) {
      return undefined;
    }

    return (previous, next) => {
      const landed = carryOwnLayers(previous, next, {
        held: this.carriedLayers,
        mapSources: this.drawnSources(),
        own: new Set(carried.filter((id) => this.ownLayers.has(id))),
      });
      this.carriedLayers = new Map(landed.layers.map((layer) => [layer.id, layer]));

      return landed.style;
    };
  }

  /**
   * drawnSources answers the sources the map draws itself: every slot's, on the style or held aside
   * while a switch fetches its document, and the Street View coverage's.
   */
  private drawnSources(): ReadonlySet<string> {
    const slots = [...this.mounted.values(), ...(this.baseMap.heldLive()?.mounted.values() ?? [])];

    return new Set([STREETVIEW_COVERAGE_SOURCE, ...slots.flatMap(({ sourceIds }) => sourceIds)]);
  }

  /**
   * placeCarriedLayers places again the layers of the caller's own a base-map switch carried over,
   * each at the rank it was added at and hidden where it was hidden, once the content they may draw
   * from is drawn again. A layer whose source the style does not hold is left off, and one the style
   * refuses is reported on `error`, since no call is there to throw to.
   */
  private placeCarriedLayers(): void {
    const carried = [...this.carriedLayers.values()];
    this.carriedLayers = new Map();

    for (const layer of carried) {
      const rank = this.ownLayers.get(layer.id);
      const source = "source" in layer ? layer.source : undefined;
      if (
        rank === undefined ||
        (source !== undefined && this.raw.getSource(source) === undefined)
      ) {
        continue;
      }

      try {
        this.placeLayer(layer, rank);
      } catch (error) {
        this.emit("error", { error: errorFrom(error, unawaitedFailures.ownLayer) });
      }
    }
  }

  /**
   * dropLayer takes a layer off the style and forgets its rank and visibility, and answers
   * whether there was anything to take or forget. {@link removeLayer} is this with the change
   * reported.
   */
  private dropLayer(id: string): boolean {
    const placed = this.raw.getLayer(id) !== undefined;
    if (placed) {
      this.raw.removeLayer(id);
    }

    const ranked = this.layerRankById.delete(id);
    const hidden = this.hiddenLayerIds.delete(id);

    return placed || ranked || hidden;
  }

  /**
   * reportDisplayChange tells the `displaychange` listeners, having dropped what the list
   * getters last answered ({@link displayAnswers}) so a handler reads the change.
   */
  private reportDisplayChange(): void {
    this.displayAnswers.clear();
    this.emit("displaychange", undefined);
  }

  /**
   * displayAnswer answers a list getter with the array it last answered, and reads and keeps
   * the list when a `displaychange` has dropped it. The array is frozen, since every reader
   * between two changes holds the same one.
   */
  private displayAnswer(key: string, read: () => string[]): readonly string[] {
    const held = this.displayAnswers.get(key);
    if (held !== undefined) {
      return held;
    }

    const answer = Object.freeze(read());
    this.displayAnswers.set(key, answer);

    return answer;
  }

  /**
   * writeLayerVisibility records whether one layer is hidden and writes it to the style, and
   * answers whether the record changed.
   */
  private writeLayerVisibility(layerId: string, visible: boolean): boolean {
    const changed = this.hiddenLayerIds.has(layerId) === visible;
    if (visible) {
      this.hiddenLayerIds.delete(layerId);
    } else {
      this.hiddenLayerIds.add(layerId);
    }

    // The intent is recorded now; the write to the live style waits for one. Mid-reload the
    // layer named here belongs to the style being replaced, and writing to it would be
    // wiped by the incoming one; the replay then re-applies the intent above, so the write
    // is not lost, it is simply made once against the style that survives. When the style
    // is settled this runs on the spot, so a caller reading the layer back on the same tick
    // still sees the change.
    this.eventEngine.afterStyleLoad(() => {
      this.applyVisibility(layerId, visible ? "visible" : "none");
    });

    return changed;
  }

  /**
   * writeLayerPatch writes an edit onto a layer the style holds: each paint and layout property it
   * states, as it states it.
   */
  private writeLayerPatch(id: string, edit: StatedLayerPatch): void {
    // The renderer's boundary: MapLibre's setters unset a property handed `null`, which goes back
    // to its default, as their documentation states, though their types leave `null` out.
    for (const property of patchedProperties(edit.paint)) {
      this.raw.setPaintProperty(
        id,
        property,
        edit.paint[property] as AllPaintProperties[typeof property],
      );
    }
    for (const property of patchedProperties(edit.layout)) {
      this.raw.setLayoutProperty(
        id,
        property,
        edit.layout[property] as AllLayoutProperties[typeof property],
      );
    }
  }

  /** dropMarkers takes every marker off the map and forgets what each was built from. */
  private dropMarkers(): void {
    for (const marker of this.markers.values()) {
      marker.remove();
    }
    this.markers.clear();
    this.pinned = [];
  }

  /**
   * listening reports whether anyone is subscribed, so a handler can skip the WORK of
   * building a payload rather than only the delivery of it.
   *
   * `emit` already drops an event with no listeners, which is enough when the payload is a
   * couple of coordinates. It is not enough when the payload costs a hit-test across every
   * layer on the map: arguments are evaluated before the call, so the expensive part has
   * already run by the time `emit` decides nobody wanted it.
   */
  private listening(event: MountayaMapEvent): boolean {
    const set = this.listeners.get(event);

    return set !== undefined && set.size > 0;
  }

  /**
   * emit tells every listener of an event, in the order they subscribed.
   *
   * A listener that throws stops neither the listeners after it nor whatever told them: several
   * events are told from inside a command, and a throw that left through it would become the
   * command's outcome and stop it part-way. The first fault of a round is handed to the runtime
   * as an uncaught error on a microtask, once every listener is told ({@link notifyListeners}).
   * A listener that unsubscribes while it is told, the common case for a once-only one, changes
   * the round for nobody.
   */
  private emit<E extends MountayaMapEvent>(event: E, payload: MountayaMapEvents[E]): void {
    const set = this.listeners.get(event);
    if (set === undefined) {
      return;
    }

    // The one place the key and the payload are known together, which is what makes the
    // cast back from ErasedListener sound.
    notifyListeners(set as Iterable<(payload: MountayaMapEvents[E]) => void>, payload);
  }

  /**
   * whenStyleLoaded resolves once the style is ready to take sources and layers.
   *
   * Delegated to the event engine rather than waiting on `style.load` directly, because
   * `style.load` fires only on a full (re)load. A source whose tiles are still settling
   * drops `isStyleLoaded()` to false without a restyle, and a bare `once("style.load")`
   * would park there forever; the engine falls through to `idle` in exactly that case.
   */
  private whenStyleLoaded(): Promise<void> {
    if (this.destroyed) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      // Held until it runs, so a map destroyed first settles it.
      const settle = (): void => {
        this.styleWaits.delete(settle);
        resolve();
      };

      this.styleWaits.add(settle);
      this.eventEngine.afterStyleLoad(settle);
    });
  }

  /**
   * whenStyleTakes is {@link whenReady} for a mount: it resolves once the style can take the
   * mount's layers, and at once when the mount is withdrawn from its slot meanwhile
   * ({@link SlotRequestEngine.withdrawMount}, {@link unmount}).
   *
   * @param pending The mount that waits, which holds the way to end this wait until it ends.
   * @returns Whether the style ended the wait, which a wait that was not needed counts as. False
   *   when a withdrawal ended it, with the style still to load.
   */
  private async whenStyleTakes(pending: PendingMount<Desired>): Promise<boolean> {
    if (this.destroyed || this.raw.isStyleLoaded()) {
      return true;
    }

    const taken = await new Promise<boolean>((resolve) => {
      pending.endWait = () => {
        resolve(false);
      };
      void this.whenStyleLoaded().then(() => {
        resolve(true);
      });
    });
    pending.endWait = undefined;

    return taken;
  }

  /**
   * hasNoStyleToWriteTo reports whether a swap is on its way and the style on the map does not
   * report loaded, so a mount waits for the swap to end.
   *
   * That is the case once MapLibre has dropped the style before the swap, where a source or a
   * layer has nothing to be added to until the swap's own style loads. It is also the case while
   * the style before the swap is whole and its tiles, or a source just added, are still loading:
   * `isStyleLoaded()` answers false for both, and a mount waits in both.
   *
   * Narrower than "a swap is on its way", on purpose. MapLibre keeps the style it has while it
   * fetches the document of the next: a write made once that style reports loaded lands, is
   * wiped as the document arrives, and is drawn again by the replay. Waiting there as well would
   * tie every mount to a reload that a document equal to the style shown never ends.
   */
  private hasNoStyleToWriteTo(): boolean {
    return (
      !this.destroyed && this.eventEngine.isStyleReloading() && this.raw.isStyleLoaded() !== true
    );
  }

  /**
   * setSlot resolves a Renderable to a specification and mounts it into one slot, and resolves
   * whether it drew. A load a later request for the slot superseded, or a clear, draws nothing
   * ({@link SlotRequestEngine}), and so does a clear itself and any call on a destroyed map.
   *
   * `signal` withdraws the call: it is handed to the read, and an abort made before the content
   * is drawn rejects with the signal's reason, the slot going back to the request the call
   * superseded ({@link SlotRequestEngine.giveBack}).
   *
   * `onDrawn` is called in the step the content reaches the map ({@link mount}), which is where
   * a call frames what it drew: a step later another request may hold the slot.
   */
  private async setSlot(
    slot: string,
    renderable: Renderable,
    fetchById: (id: string, signal: AbortSignal | undefined) => Promise<TileSpecification>,
    signal?: AbortSignal,
    onDrawn?: () => void,
  ): Promise<boolean> {
    if (this.destroyed) {
      return false;
    }

    signal?.throwIfAborted();

    if (renderable === null) {
      this.unmount(slot);

      return false;
    }

    // Read before the claim, which takes the slot from it.
    const superseded = signal === undefined ? undefined : this.requests.supersede(slot);
    // A call carrying a signal can still give the slot back, so the requests waiting on one like
    // it keep waiting. Any other takes the slot for good.
    const withdrawable = signal !== undefined;
    // A specification in hand is mounted in this same step, and the mount reports the one change
    // the step makes. A read leaves the step, so its claim reports the slot as it stands meanwhile.
    const claim =
      typeof renderable === "string"
        ? this.requests.claim(slot, withdrawable)
        : this.requests.take(slot, withdrawable);
    const withdraw = (): void => {
      this.requests.giveBack(slot, claim.token, superseded);
    };
    signal?.addEventListener("abort", withdraw, { once: true });

    try {
      let specification = renderable;
      if (typeof specification === "string") {
        specification = await fetchById(specification, signal);
        // A read that answered all the same, after the abort it was handed, is withdrawn like
        // one that rejected.
        signal?.throwIfAborted();
        const lost =
          !this.requests.owns(slot, claim.token) &&
          (!this.requests.waitsToRegain(claim.token) ||
            !(await this.requests.regains(slot, claim.token)));
        if (lost) {
          // Superseded for good, or withdrawn while it waited for its slot.
          signal?.throwIfAborted();

          return false;
        }
      }

      const drawn = await this.mount(slot, { kind: "tiles", specification }, claim, () => {
        // Drawn, so the call can no longer be withdrawn: an abort made from here on changes
        // nothing, the step between the drawing and this call's own answer included.
        signal?.removeEventListener("abort", withdraw);
        onDrawn?.();
      });
      if (!drawn) {
        signal?.throwIfAborted();
      }

      return drawn;
    } finally {
      signal?.removeEventListener("abort", withdraw);
      this.requests.endSupersession(superseded);
    }
  }

  /**
   * itineraryBounds reads one itinerary through the client and answers the box its geometry
   * spans, as {@link fitBounds} takes it.
   *
   * @param id The itinerary's id.
   * @param signal The call's own signal, handed to the read.
   * @returns The box, or null when no segment of the itinerary holds geometry yet.
   */
  private async itineraryBounds(
    id: string,
    signal: AbortSignal | undefined,
  ): Promise<BoundingBox | null> {
    const itinerary = unwrap(
      await this.client.studio.itineraries.getItinerary({ itinerary_id: id }, { signal }),
      "itinerary",
    );
    const geometry = itineraryGeometry(itinerary);

    return geometry === null ? null : boundsOf([geometry]);
  }

  /**
   * toggleSlot draws or clears a slot whose content needs no id. A load switched off, or
   * superseded, while it was in flight draws nothing ({@link SlotRequestEngine}).
   */
  private async toggleSlot(
    slot: string,
    on: boolean,
    fetchSpecification: () => Promise<TileSpecification>,
  ): Promise<void> {
    if (this.destroyed) {
      return;
    }

    if (!on) {
      this.unmount(slot);

      return;
    }

    if (this.requests.isAsked(slot)) {
      return;
    }

    const claim = this.requests.claim(slot);
    const specification = await fetchSpecification();
    if (!this.requests.owns(slot, claim.token)) {
      return;
    }

    await this.mount(slot, { kind: "tiles", specification }, claim);
  }

  /**
   * reportSlotChange emits `displaychange` when what a tile slot asks for changed. A slot
   * restating the sources it already holds changed nothing, and a GeoJSON slot (a preview, a
   * highlight, an emphasis, a Data API result) is not reported: it moves with the pointer, and
   * none of the display getters reads it.
   */
  private reportSlotChange(before: Desired | undefined, after: Desired | undefined): void {
    const tiles = (before ?? after)?.kind === "tiles";
    if (tiles && !sameContent(before, after)) {
      this.reportDisplayChange();
    }
  }

  /**
   * mount records what a slot wants drawn and draws it, replacing whatever it held, and resolves
   * whether it drew.
   *
   * The one place intent becomes live layers, for both kinds. Recording BEFORE drawing is
   * what makes the replay complete: a slot is in `desired` from the moment it is asked for,
   * so a `setTerrain` that lands mid-flight still replays it.
   *
   * `claim` is the request the content was loaded under, when a load came first; a mount with no
   * load behind it is a request of its own, and reports the one change it makes from what the slot
   * asked for before it. A later request for the slot, or a clear, made while the style loads
   * supersedes it: it draws nothing, and the replay does not draw it either, since the slot has
   * asked again for what it held before ({@link SlotRequestEngine.pending}). It resolves as it is
   * superseded, with the style still to load.
   *
   * `onDrawn` is called once, in the step the content reaches the style and ahead of the
   * caller's own `onMounted` hook. A replay calls nothing: it draws what a mount already drew.
   */
  private async mount(
    slot: string,
    desired: Desired,
    claim: SlotClaim<Desired> = this.requests.take(slot),
    onDrawn?: () => void,
  ): Promise<boolean> {
    const { before, token } = claim;
    const pending = this.requests.beginMount(slot, token, desired);
    this.reportSlotChange(before, desired);

    // Content can arrive while a setTerrain is mid-flight, in which case the style it would
    // be added to is about to be discarded. Waiting means the layers land on the style that
    // survives; the desired set is already recorded, so the replay would cover it either
    // way: this just avoids adding the layers twice.
    let taken = await this.whenStyleTakes(pending);
    // The map can have moved on by the time the wait hands over. A later request or a clear may
    // have taken the slot, ending the wait early. A call carrying a signal may have superseded
    // the request, which then waits for that call to give the slot back, and for the style again
    // once it has: a slot given back in the step it was taken is the request's own as it
    // resumes, with the style still to load. And a swap may have begun in the same step, leaving
    // no style to write to until its own arrives.
    while (!this.requests.owns(slot, token) || this.hasNoStyleToWriteTo() || !taken) {
      const lost =
        !this.requests.owns(slot, token) &&
        (!this.requests.waitsToRegain(token) || !(await this.requests.regains(slot, token)));
      if (lost) {
        return false;
      }

      taken = await this.whenStyleTakes(pending);
    }

    this.requests.endMount(slot);
    if (desired.kind === "tiles") {
      this.unmount(slot, { keepDesired: true });
    }
    this.mounted.set(slot, this.draw(desired, this.liveOf(slot)));
    onDrawn?.();

    // Rejects rather than emits, unlike the replay's copy of this. There is a caller
    // awaiting right here, and its own hook throwing is its own bug: surfacing it where it
    // was written beats routing it to an event listener that may not exist. The slot is
    // drawn and recorded by this point either way, so the map is whole; only the caller's
    // half of the mount is not.
    if (desired.kind === "tiles" && desired.onMounted !== undefined) {
      await desired.onMounted(this.mountedSpecification(slot, desired));
    }

    return true;
  }

  /**
   * mountedSpecification describes what a slot has just drawn, for the caller's hook.
   *
   * Read back out of `mounted` rather than assembled from the specification: those are the
   * ids that actually reached the style, which is what a companion layer has to anchor
   * against. A GeoJSON slot has no specification to report and never carries a hook, so this
   * is only ever asked about a tile one.
   */
  private mountedSpecification(
    slot: string,
    desired: Extract<Desired, { kind: "tiles" }>,
  ): MountedSpecification {
    const live = this.mounted.get(slot);

    return {
      layerIds: live?.layerIds ?? [],
      sourceIds: live?.sourceIds ?? [],
      specification: desired.specification,
    };
  }

  /**
   * draw renders one desired entry, dispatching on its kind. The only place that branches.
   *
   * `live` is what the slot has on the style, which a GeoJSON slot is written onto in place
   * ({@link applyGeoJson}). A tile slot is drawn afresh, its caller having taken the old one off.
   */
  private draw(desired: Desired, live: Mounted | undefined): Mounted {
    return desired.kind === "tiles"
      ? { ...this.applyRanked(this.stampedSpecification(desired)), drawn: desired }
      : this.applyGeoJson(desired, live);
  }

  /**
   * stampedSpecification answers the specification a tile slot is drawn from: its own, with the
   * addresses of the classic overlay the server stamps carrying the instant pinned, as
   * `timestampedSources` of `@mountaya/elements/layers` stamps them. With none pinned, and for every
   * other slot, it is the slot's own specification, the manifest's addresses as written.
   */
  private stampedSpecification(desired: Extract<Desired, { kind: "tiles" }>): TileSpecification {
    if (desired.overlay === undefined || this.instant === null) {
      return desired.specification;
    }

    const stamped = new Map(
      stampedSources(desired.overlay, this.instant).map(({ sourceId, tiles }) => [sourceId, tiles]),
    );
    if (stamped.size === 0) {
      return desired.specification;
    }

    return {
      sources: desired.specification.sources.map((source) => {
        const tiles = stamped.get(source.id);

        return tiles === undefined ? source : { ...source, tiles };
      }),
    };
  }

  /**
   * applyRanked adds a specification with every layer at its deterministic rank.
   *
   * The rank is recorded from inside the anchor callback, which runs immediately before
   * each `addLayer`. That ordering is load-bearing and subtle enough to state: a
   * specification whose layers are listed points-first would otherwise place the line above
   * the points, because the resolver would not yet know the points are ours. Recording
   * early is safe because `beforeIdForRank` only consults ids that are in the LIVE style,
   * and a layer being added is not yet one of them.
   */
  private applyRanked(specification: TileSpecification): Omit<Mounted, "drawn"> {
    const drawn = applySpecification(this.raw, specification, {
      anchorFor: (layer) => {
        const rank = rankForTileLayer(layer, this.paint.layerRanks);
        const anchor = beforeIdForRank(this.raw, this.layerRankById, rank);
        this.layerRankById.set(layer.id, rank);

        return anchor;
      },
      // A specification can mount into a decision that was already made: a POI category
      // switched off while a different overlay was up, then this one arriving. Passing the
      // set means those layers are born hidden rather than shown and corrected a frame later.
      hidden: this.hiddenLayerIds,
    });

    // An itinerary source's restricted stretches, which no specification declares a layer for:
    // a pair of the map's own beside its line, listed with the slot's layers so a clear takes them
    // off before the source they bind, and drawn again by every replay.
    const layerIds = [...drawn.layerIds];
    for (const source of specification.sources) {
      for (const { layer, rank } of roadAccessLayersOf(source, {
        hidden: this.hiddenLayerIds,
        visible: this.accessRestrictionsVisible,
      })) {
        if (this.raw.getLayer(layer.id) === undefined) {
          const anchor = beforeIdForRank(this.raw, this.layerRankById, rank);
          this.raw.addLayer(layer, anchor);
        }
        this.layerRankById.set(layer.id, rank);
        layerIds.push(layer.id);
      }
    }

    return { layerIds, sourceIds: drawn.sourceIds };
  }

  /**
   * applyGeoJson stands one feature collection up as a source plus its layers, all at one
   * rank, or brings what the slot has already drawn in line with it.
   *
   * One rank for the whole set, unlike a tile specification whose layers rank individually:
   * these are this map's own layers over its own source, so their order among themselves is the
   * order they are listed in, and the rank places the group relative to everything else.
   *
   * A slot that is drawn is written in place. Its source takes the new collection through
   * `setData` when the collection changed, a layer whose paint changed takes each changed
   * property through `setPaintProperty`, and a layer the entry no longer lists is removed, so a
   * preview that moves with the pointer and a line that changes colour rebuild nothing. A layer
   * that differs in more than its paint is rebuilt at its rank.
   *
   * @param desired What the slot wants drawn.
   * @param live What the slot has on the style, or undefined when it has nothing.
   * @returns What the slot has on the style from here on.
   */
  private applyGeoJson(desired: GeoJsonDesired, live: Mounted | undefined): Mounted {
    const drawn = live?.drawn.kind === "geojson" ? live.drawn : undefined;
    const source = this.raw.getSource(desired.sourceId);
    if (source === undefined) {
      this.raw.addSource(desired.sourceId, { data: desired.data, type: "geojson" });
    } else if (drawn?.data !== desired.data) {
      // The source under this id is the GeoJSON one this class added. MapLibre answers every
      // source as one type, with no member that tells the kinds apart.
      (source as maplibregl.GeoJSONSource).setData(desired.data);
    }

    const layerIds: string[] = [];
    for (const spec of desired.layers) {
      const before = drawn?.layers.find((layer) => layer.id === spec.id);
      const placed = this.raw.getLayer(spec.id) !== undefined;

      if (placed && before !== undefined && sameButPaint(before, spec)) {
        this.repaint(spec, before);
      } else {
        // A layer that is new to the style, or one whose filter, layout or kind changed: MapLibre
        // takes those at the layer's birth alone.
        if (placed) {
          this.raw.removeLayer(spec.id);
        }
        this.layerRankById.delete(spec.id);
        this.raw.addLayer(spec, beforeIdForRank(this.raw, this.layerRankById, desired.rank));
        if (this.hiddenLayerIds.has(spec.id)) {
          this.applyVisibility(spec.id, "none");
        }
      }

      this.layerRankById.set(spec.id, desired.rank);
      layerIds.push(spec.id);
    }

    // What the slot drew before and the entry does not list.
    for (const id of live?.layerIds ?? []) {
      if (!layerIds.includes(id)) {
        if (this.raw.getLayer(id) !== undefined) {
          this.raw.removeLayer(id);
        }
        this.layerRankById.delete(id);
      }
    }

    return { drawn: desired, layerIds, sourceIds: [desired.sourceId] };
  }

  /**
   * repaint writes onto a live layer each paint property that changed between two
   * specifications of it, and none that did not.
   */
  private repaint(next: AddLayerObject, before: AddLayerObject): void {
    const paint = paintOf(next);
    const painted = paintOf(before);

    for (const property of paintProperties(paint)) {
      if (!sameValue(painted[property], paint[property])) {
        this.raw.setPaintProperty(next.id, property, paint[property]);
      }
    }

    // A property the layer no longer states goes back to MapLibre's default for it.
    for (const property of paintProperties(painted)) {
      if (!(property in paint)) {
        this.raw.setPaintProperty(next.id, property, undefined);
      }
    }
  }

  /**
   * unmount takes a slot's layers off the map. A removal, one that does not keep the slot's intent
   * for a re-mount, also supersedes every load and mount still in flight for the slot, so none of
   * them draws once it lands ({@link SlotRequestEngine}, {@link SlotRequestEngine.pending}), and
   * each is answered as the slot is cleared.
   */
  private unmount(
    slot: string,
    options: { readonly keepDesired?: boolean | undefined } = {},
  ): void {
    if (this.destroyed) {
      return;
    }

    if (options.keepDesired !== true) {
      this.requests.release(slot);
      // The mount that waited is answered as the slot is cleared, and so is every request still
      // waiting for a call to give the slot back: a clear takes it for good.
      this.requests.pending(slot)?.endWait?.();
      this.requests.endMount(slot);
      this.requests.endSupersessions(slot);
    }

    // A base-map switch on its way has emptied the registry, and what the slot had drawn as it
    // began is held aside until it ends ({@link BaseMapSwitchEngine.heldLive}). The style before
    // the swap is still on the map while the document is fetched, so those layers come off it here,
    // in the step the reader cleared or replaced them, and their visibility ends under the clear's
    // own `displaychange`.
    for (const live of [this.mounted.get(slot), this.baseMap.heldLive()?.mounted.get(slot)]) {
      if (live === undefined) {
        continue;
      }

      removeSpecification(this.raw, live);
      for (const id of live.layerIds) {
        this.layerRankById.delete(id);

        // Visibility intent outlives a RE-MOUNT, which is the same slot restating the same
        // content and must not lose the caller's choices. A real removal ends it: the ids a
        // manifest assigns carry a per-source prefix that is not stable, so intent kept past
        // the layer it described can land on an unrelated layer reusing the id later, and
        // until it does, `isLayerVisible` answers for something nobody is drawing.
        if (options.keepDesired !== true) {
          this.hiddenLayerIds.delete(id);
        }
      }
    }
    this.mounted.delete(slot);

    if (options.keepDesired !== true) {
      const cleared = this.requests.asked(slot);
      this.requests.forget(slot);
      this.reportSlotChange(cleared, undefined);
    }
  }

  // ---------------------------------------------------------------------------------------
  // The analysis machinery the Data API resources share
  // ---------------------------------------------------------------------------------------

  /**
   * addAnalysis runs one operation, draws it, and records everything `edit` will need.
   *
   * What is stored beside the drawing is the point: the KIND, so `clear` can find its own;
   * the INPUT, so `edit` has something to merge a partial onto; and the RESULT, so a
   * restyle that changes nothing about the query (picking a different suggestion) can
   * redraw without asking again.
   *
   * The slot is claimed before the query leaves, so a clear made while it is in flight cancels it,
   * and the add rejects with the `AbortError` the client reports, as a superseded edit does. An
   * answer that lands all the same is neither recorded nor drawn ({@link SlotRequestEngine}), and
   * the handle still carries it.
   *
   * `answered` is the result of `input` when the caller already holds it beside the input: the
   * query is not run, and the input is recorded all the same.
   *
   * @throws {MountayaElementsError} When `options.fit` is neither a boolean nor an object of
   *   options, and when it states options {@link fitBounds} refuses ({@link readFit}). Nothing
   *   is asked, claimed or drawn.
   */
  private async addAnalysis<K extends AnalysisKind>(
    kind: K,
    input: AnalysisInput<K> | AnalysisResult<K>,
    options: SuggestionDrawOptions,
    slot?: string,
    answered?: AnalysisResult<K>,
  ): Promise<AnalysisHandle<AnalysisResult<K>>> {
    // Read at the call, as `setItinerary` reads its own: a fit the camera cannot frame with is
    // refused before the query leaves, where read after the drawing it would reject a call whose
    // result is already on the map. A destroyed map draws nothing, and so refuses nothing.
    if (!this.destroyed) {
      readFit(options.fit, `${analysisMethods[kind].add}({ fit })`);
    }

    return this.drawAnswer(
      kind,
      input,
      options,
      slot ?? `${analysisSlotPrefix(kind)}${this.analysisSeq++}`,
      answered,
    );
  }

  /** drawAnswer is {@link addAnalysis} once its options are read: the query, then the drawing. */
  private async drawAnswer<K extends AnalysisKind>(
    kind: K,
    input: AnalysisInput<K> | AnalysisResult<K>,
    options: SuggestionDrawOptions,
    slot: string,
    answered: AnalysisResult<K> | undefined,
  ): Promise<AnalysisHandle<AnalysisResult<K>>> {
    // A destroyed map claims no slot: it still answers the query, and draws and records nothing.
    const token = this.destroyed ? undefined : this.requests.claim(slot).token;
    let query: AnalysisInput<K> | undefined;
    let result: AnalysisResult<K>;
    if (isAnalysisResult(kind, input)) {
      result = input;
    } else {
      query = input;
      result = answered ?? (await this.runAnalysis(kind, slot, input));
    }
    if (token === undefined || !this.requests.owns(slot, token)) {
      return { id: slot, result };
    }

    this.analyses.set(slot, { input: query, kind, options, result });
    await this.drawAnalysis(kind, slot, result, query, options, token);

    return { id: slot, result };
  }

  /**
   * editAnalysis merges a partial input onto the stored one and redraws.
   *
   * The merge is what makes `edit` worth having: widening a range is one field rather than
   * the whole input restated, and restating it is what `add` is for.
   *
   * A patch with no fields redraws from the result already held. That is not a no-op: it
   * is how a restyle works, and for suggestions it is the only correct behaviour, since
   * re-running a seeded query would answer a different set of itineraries than the one whose
   * candidate the user just picked.
   *
   * A member stated as `undefined` is no field: the patch and the options are both read through
   * {@link statedMembers}, so the input and the draw options the analysis holds stay as they are
   * under it. An option is switched off by its own value, `fit: false`.
   *
   * A removal or a clear made while a re-run's query is in flight cancels the query, and an answer
   * that lands all the same finds nothing to redraw: it is neither recorded nor drawn, and the edit
   * still resolves to it. A re-run is a request for its slot like any `set` or `add` ({@link
   * SlotRequestEngine}), so one a later `set`, `add` or re-run superseded draws nothing over it
   * either. A restyle made while the query is out is no such request: it redraws the result held at
   * once, and the re-run keeps its options when it lands. A re-run whose query fails leaves the
   * result held as the one drawn, a first draw still waiting on the style included.
   *
   * @throws {MountayaElementsNotFoundError} When no analysis is held under `id`.
   * @throws {MountayaElementsError} When the patch names a field and the analysis was drawn from
   *   a result, which holds no input to merge it onto, and when `options.fit` is one
   *   {@link readFit} refuses. The analysis stays as it is drawn, and nothing is asked.
   */
  private async editAnalysis<K extends AnalysisKind>(
    kind: K,
    id: AnalysisId,
    patch: Partial<AnalysisInput<K>>,
    options: SuggestionDrawOptions,
  ): Promise<AnalysisResult<K>> {
    const held = heldAnalysisOf(this.analyses, kind, id);
    // Read at the call, for the reason {@link addAnalysis} gives.
    if (!this.destroyed) {
      readFit(options.fit, `${analysisMethods[kind].edit}({ fit })`);
    }

    // A member stated as `undefined` names nothing, in the patch and in the options alike: the
    // analysis keeps the one it holds, and a patch that states no other member is a restyle.
    const edit = analysisEditOf(held, id, patch, options);
    const { restyle } = edit;
    if (edit.input === undefined) {
      if (this.destroyed) {
        return held.result;
      }

      this.analyses.set(id, { ...held, options: edit.options });
      // Drawn under the request the slot already has, so a restyle supersedes no query in
      // flight for it.
      await this.drawAnalysis(
        kind,
        id,
        held.result,
        held.input,
        edit.options,
        this.requests.tokenOf(id),
      );

      return held.result;
    }

    // Read before the claim, which withdraws a draw of the result held that still waits on the
    // style.
    const withdrawsWaitingDraw = this.requests.pending(id) !== undefined;
    // A destroyed map claims no slot: it still answers the query, and draws and records nothing.
    const token = this.destroyed ? undefined : this.requests.claim(id).token;
    const { input } = edit;
    let result: AnalysisResult<K>;
    try {
      result = await this.runAnalysis(kind, id, input);
    } catch (cause) {
      const kept = this.analyses.get(id);
      if (withdrawsWaitingDraw && token !== undefined && this.requests.owns(id, token) && kept) {
        // The claim withdrew the one draw the result held had coming, and the query answered
        // nothing to draw in its place. The analysis is still held, so its result is drawn
        // under this request, with the options that stand. Nobody awaits that draw: the caller
        // is owed the query's failure now, and the draw waits on the style.
        this.drawAnalysis(kind, id, held.result, held.input, kept.options, token).catch(
          (error: unknown) => {
            this.emit("error", { error: errorFrom(error, unawaitedFailures.redraw) });
          },
        );
      }

      throw cause;
    }

    if (token === undefined || !this.requests.owns(id, token)) {
      return result;
    }

    // The options are read again as the query lands: a restyle made while it was out stands,
    // under what this call itself asked for.
    const restyled = { ...(this.analyses.get(id)?.options ?? held.options), ...restyle };
    this.analyses.set(id, { input, kind, options: restyled, result });
    await this.drawAnalysis(kind, id, result, input, restyled, token);

    return result;
  }

  /**
   * runAnalysis calls the operation, cancelling whatever this slot had in flight.
   *
   * Per SLOT rather than globally, so two independent isochrones do not cancel each other.
   * Without it, two `edit` calls race and the SLOWER one wins: the drawing settles on an
   * input that is not the last one asked for, intermittently and never in a test.
   */
  private async runAnalysis<K extends AnalysisKind>(
    kind: K,
    slot: string,
    input: AnalysisInput<K>,
  ): Promise<AnalysisResult<K>> {
    this.analysisAborts.get(slot)?.abort();

    const controller = new AbortController();
    this.analysisAborts.set(slot, controller);

    try {
      // No `unwrap` here, and that is not an oversight. REST and tile responses arrive as
      // `{ data, extensions? }`; a GraphQL operation resolves to its result directly, so
      // unwrapping would look for a `data` property that was never there.
      const run = analysisOperations[kind];

      return await run(this.client, input, controller.signal);
    } finally {
      if (this.analysisAborts.get(slot) === controller) {
        this.analysisAborts.delete(slot);
      }
    }
  }

  /**
   * drawAnalysis converts a result to GeoJSON and mounts it at its rank, under the request whose
   * query answered it when there is one ({@link mount}).
   */
  private async drawAnalysis<K extends AnalysisKind>(
    kind: K,
    slot: string,
    result: AnalysisResult<K>,
    input: AnalysisInput<K> | undefined,
    options: SuggestionDrawOptions,
    token?: number,
  ): Promise<void> {
    const spec = analysisSpecs[kind];
    const sourceId = `mountaya-${slot}`;
    const data = spec.toGeoJson(result, input, options.chosen ?? 0);

    // A result already drawn is written in place: its source takes the new collection and its
    // layers stay.
    const drawn = await this.mount(
      slot,
      {
        data,
        kind: "geojson",
        layers: spec.layers(sourceId, this.paint),
        rank: spec.rank,
        sourceId,
      },
      token === undefined ? undefined : { before: this.requests.asked(slot), token },
    );
    if (!drawn) {
      return;
    }

    if (options.fit === true || (options.fit !== undefined && options.fit !== false)) {
      const bounds = boundsOf(data.features.map((feature) => feature.geometry));
      if (bounds !== null) {
        this.fitBounds(bounds, options.fit === true ? {} : options.fit);
      }
    }
  }

  private removeAnalysis(id: AnalysisId): void {
    if (this.destroyed) {
      return;
    }

    // A no-op for an id that is not drawn. Removing something already gone is what a
    // component unmounting twice does, and it is not an error worth a throw.
    this.analysisAborts.get(id)?.abort();
    this.analysisAborts.delete(id);
    this.analyses.delete(id);
    this.unmount(id);
  }

  /**
   * clearAnalysis removes every result of one kind, the adds still waiting on their query
   * included: an add holds a claim on its slot from the moment it is made, and is recorded in
   * `analyses` only once its query answers.
   */
  private clearAnalysis(kind: AnalysisKind): void {
    const slots = [...this.analyses.keys(), ...this.requests.requestedSlots()];
    for (const slot of analysisSlotsOfKind(kind, slots, this.analyses)) {
      this.removeAnalysis(slot);
    }
  }

  /**
   * replay re-draws every desired slot onto a freshly-loaded style.
   *
   * The other half of the `setStyle` problem. Slots are replayed in insertion order, but
   * order does not decide the outcome (each layer still resolves its own rank anchor), so
   * the stacking self-heals rather than depending on the replay sequence.
   *
   * Run as well after a switch whose style did not arrive, onto the style that stayed. There
   * it draws the slots that are not on that style as they ask, the ones asked for or changed
   * while the switch was on its way, and leaves alone every slot that stayed drawn, its
   * `onMounted` hook included.
   */
  private async replay(): Promise<void> {
    // The slots this replay draws. One the style already holds as it asks is left as it is and
    // its hook is not run again: after a switch whose style did not arrive, that is every slot
    // that stayed drawn, since no swap replaced what it drew.
    const drawn = new Set<string>();
    // A mount still waiting is drawn here with the rest, so its content is live from here on,
    // and a request that supersedes it later replaces it as it would a drawn one.
    for (const [slot, desired] of this.requests.entries()) {
      if (this.mounted.get(slot)?.drawn === desired) {
        continue;
      }

      this.mounted.set(slot, this.draw(desired, this.mounted.get(slot)));
      this.requests.endMount(slot);
      drawn.add(slot);
    }

    // The layers of the caller's own a switch carried over, once the content they may draw from
    // is drawn again: each resolves its own rank anchor, as the slots' layers do.
    this.placeCarriedLayers();

    // Tile layers come back hidden on their own: `applyRanked` bakes the set into the
    // layout. This covers the rest: a GeoJSON slot, whose layers this class assembles
    // itself. It is a write per hidden id against a layer that mostly already agrees, which
    // is cheaper than threading the set through a second assembly path, and a layer the new
    // style does not carry is skipped rather than tracked forever.
    for (const layerId of this.hiddenLayerIds) {
      this.applyVisibility(layerId, "none");
    }

    // The hooks run in a second pass, after every slot is live, rather than inside the loop
    // above. A hook's whole job is to add something against what this package drew (a
    // companion layer anchored by rank, a paint fold on ids the manifest assigned), and
    // interleaving would run the first one against a style holding only the first slot. A
    // companion layer a hook adds with `addLayer` was carried over and placed above, and the
    // hook's add finds it where it belongs.
    for (const [slot, desired] of this.requests.entries()) {
      if (!drawn.has(slot) || desired.kind !== "tiles" || desired.onMounted === undefined) {
        continue;
      }

      try {
        await desired.onMounted(this.mountedSpecification(slot, desired));
      } catch (error) {
        // Caught per slot, unlike the mount path, which rejects to the caller that asked. A
        // replay is on behalf of every slot at once and has no such caller, so a throw left
        // loose would abandon the remaining hooks: one overlay's broken fold silently
        // costing another its companion layer. The error stream is where this class already
        // puts a failure nobody is awaiting.
        this.emit("error", { error: errorFrom(error, unawaitedFailures.onMounted) });
      }
    }

    await Promise.resolve();
  }

  /**
   * forgetLive forgets what the registry held of the style before the one a base-map switch
   * brought in: that style is gone, and the replay draws every slot onto the one that loaded.
   */
  private forgetLive(): void {
    // Whatever was on the style before this one is gone, a slot mounted while the document was
    // fetched included: the registry starts empty, and the replay draws every slot onto it.
    this.mounted.clear();
    // A layer of the caller's own added again as this style parsed, ahead of its load, is on the
    // style and keeps its rank. Every other rank names a layer that left with the style before.
    for (const id of [...this.layerRankById.keys()]) {
      if (this.raw.getLayer(id) === undefined) {
        this.layerRankById.delete(id);
      }
    }
  }

  /**
   * keepLive gives the registry back to the style a base-map switch left on the map, from what
   * that style held as the switch began.
   *
   * Every layer that was drawn is still drawn, so each slot gets back what it had on the style
   * and each layer its rank. Left empty, the registry would answer no feature for a layer the
   * reader is looking at, and a clear would remove nothing. A slot that stopped asking for what
   * it had drawn while the switch was on its way is the exception: its old layers come off the
   * style here, and the replay that follows draws what it asks for instead.
   */
  private keepLive(held: LiveState): void {
    for (const [slot, live] of held.mounted) {
      const asked = this.requests.asked(slot);
      if (asked === live.drawn) {
        this.mounted.set(slot, live);
        continue;
      }

      // A slot asked for again while the switch was on its way is already on this style as it
      // asks: its mount took the earlier drawing off, or wrote onto it in place ({@link liveOf}).
      // The layers it has now are its own, under the ids the earlier drawing had.
      if (asked !== undefined && this.mounted.get(slot)?.drawn === asked) {
        continue;
      }

      // A slot cleared for good ended the visibility its layers were given as it was cleared
      // ({@link unmount}), so only its layers are left to take off.
      removeSpecification(this.raw, live);
    }

    for (const [id, rank] of held.ranks) {
      if (!this.layerRankById.has(id) && this.raw.getLayer(id) !== undefined) {
        this.layerRankById.set(id, rank);
      }
    }
  }

  /**
   * returnFromLostContext brings the registry in line with the style MapLibre set again as the
   * WebGL context returned, and draws what that style does not hold.
   *
   * The style is the one kept aside as the context was lost. A slot that still asks for what it
   * had drawn then is on it, and gets its layers and their ranks back. A slot cleared or asked
   * for again since is on it as it was, so its old layers come off, and the replay draws what it
   * asks for now, as it draws every slot first asked for while the context was lost. A layer
   * hidden then and shown since is shown again, and the replay hides the ones hidden since.
   *
   * A layer of the caller's own added while the context was lost is not on the style, and is the
   * caller's to add again on the `styleload` that follows. One
   * removed meanwhile is on the style, as the Street View coverage is once hidden, and comes
   * off it: an add of that id on the `styleload` that follows places the layer it is handed. A
   * layer edited meanwhile is on the style as it was at the loss, and takes the edit.
   * A coverage first shown meanwhile, and one hidden meanwhile and asked for again, is placed
   * here, under the paint of that request.
   */
  private returnFromLostContext(lost: LostContext<LiveState>): void {
    this.mounted.clear();
    this.layerRankById.clear();

    // Ahead of the ranks and the visibility, which are given back to the layers on the style.
    for (const id of lost.removed) {
      if (this.raw.getLayer(id) !== undefined) {
        this.raw.removeLayer(id);
      }
    }
    // The style holds each layer as it was at the loss, and an edit made since is written onto it.
    for (const [id, edit] of lost.edited) {
      if (this.raw.getLayer(id) !== undefined) {
        this.writeLayerPatch(id, edit);
      }
    }
    // The coverage's source goes with its layer, as it does where the coverage is hidden: a
    // source left behind would read as a coverage already shown.
    if (
      lost.removed.has(STREETVIEW_COVERAGE_LAYER) &&
      this.raw.getSource(STREETVIEW_COVERAGE_SOURCE) !== undefined
    ) {
      this.raw.removeSource(STREETVIEW_COVERAGE_SOURCE);
    }

    for (const [slot, live] of lost.live.mounted) {
      if (this.requests.asked(slot) === live.drawn) {
        this.mounted.set(slot, live);
      } else {
        removeSpecification(this.raw, live);
      }
    }

    for (const [id, rank] of lost.live.ranks) {
      if (this.raw.getLayer(id) !== undefined) {
        this.layerRankById.set(id, rank);
      }
    }

    for (const id of lost.hidden) {
      if (!this.hiddenLayerIds.has(id)) {
        this.applyVisibility(id, "visible");
      }
    }

    // After the ranks are back, so the coverage is placed among the layers the style holds.
    if (lost.coveragePaint !== undefined) {
      this.placeStreetviewCoverage(lost.coveragePaint);
    }

    // Nobody awaits this replay, so a failure of it is reported where one nobody awaits goes.
    this.replay().catch((error: unknown) => {
      this.emit("error", { error: errorFrom(error, unawaitedFailures.replay) });
    });
  }

  /**
   * liveOf answers what a slot has on the style it is about to be written to: what the registry
   * holds for it, or, while a base-map switch is on its way and the style before it still
   * stands, what the slot had drawn as the switch began ({@link BaseMapSwitchEngine.heldLive}).
   */
  private liveOf(slot: string): Mounted | undefined {
    return this.mounted.get(slot) ?? this.baseMap.heldLive()?.mounted.get(slot);
  }

  /** applyVisibility writes one layout property, skipping a layer the style does not carry. */
  private applyVisibility(layerId: string, visibility: "none" | "visible"): void {
    if (this.raw.getLayer(layerId) === undefined) {
      return;
    }

    this.raw.setLayoutProperty(layerId, "visibility", visibility);
  }

  /**
   * readOverlayForSlot reads the overlay a slug names off the manifest still being read, holding
   * the slot it is drawn into meanwhile, for {@link setOverlay} and {@link addEnrichment}.
   *
   * The slot is claimed as a request that can still be given back ({@link
   * SlotRequestEngine.supersede}): a slug the manifest does not hold gives the slot back as it is
   * refused, so an overlay that waited on the style in it is drawn as if the call had not been
   * made. A refusal then depends on the slug alone, and never on whether the manifest had answered
   * when the call was made.
   *
   * @returns The overlay, or null where a later request for the slot, or a clear, was made while
   *   the manifest was read.
   * @throws {MountayaElementsNotFoundError} As {@link requireOverlay} throws. The slot is given
   *   back first.
   */
  private async readOverlayForSlot(
    slot: string,
    slug: string,
    kind: "classic" | "enrichment",
  ): Promise<Overlay | null> {
    const superseded = this.requests.supersede(slot);
    const claim = this.requests.claim(slot, true);
    try {
      const overlay = requireOverlay(await this.loadLayers(), slug, kind);

      return this.requests.owns(slot, claim.token) ? overlay : null;
    } catch (error) {
      this.requests.giveBack(slot, claim.token, superseded);

      throw error;
    } finally {
      this.requests.endSupersession(superseded);
    }
  }

  /**
   * writeGeometrySlot records one write of the preview, the highlight or the emphasis, and draws
   * what the slot holds after it, or takes the slot down where it holds no geometry.
   */
  private writeGeometrySlot(write: GeometrySlotWrite): void {
    this.geometrySlots = geometrySlotsAfter(this.geometrySlots, write);
    const { color, geometry } = this.geometrySlots[write.slot];
    this.setGeoJsonSlot(write.slot, geometry, color);
  }

  /**
   * setGeoJsonSlot draws one geometry into a named slot, through the same path as everything
   * else.
   *
   * What the slot asks for is recorded at once, which is what makes it survive the next
   * `setTerrain`. The write to the style waits for a style that can take it, as every other
   * mount does: before the first style has loaded MapLibre refuses a source outright. On a
   * settled style the write is made on the spot.
   *
   * While a base-map switch fetches its document the base map before it is the one still shown,
   * and the write is made onto it at once when it reports loaded, as a tile slot set then is
   * drawn ({@link hasNoStyleToWriteTo}): the reader sees the geometry now, and the replay draws
   * it again on the style that arrives. It waits for the switch to end only while that base map
   * has no style to write to.
   *
   * A slot already drawn is written in place ({@link applyGeoJson}): its geometry through
   * `setData`, its colour through `setPaintProperty`, so a preview that moves with the pointer
   * and a line that changes colour rebuild neither the source nor a layer.
   */
  private setGeoJsonSlot(slot: GeometrySlot, geometry: Geometry | null, color: string): void {
    if (this.destroyed) {
      return;
    }

    if (geometry === null) {
      this.unmount(slot);

      return;
    }

    // The collection the slot holds is kept while its geometry is the same object, so a write
    // that changes the colour alone sends no geometry to MapLibre's worker again
    // ({@link applyGeoJson} sets the data only for a collection that changed).
    const held = this.requests.asked(slot);
    const data: FeatureCollection =
      held?.kind === "geojson" && held.data.features[0]?.geometry === geometry
        ? held.data
        : { features: [{ geometry, properties: {}, type: "Feature" }], type: "FeatureCollection" };
    // Each slot's own source, band and layers, the highlight's with a circle for a point.
    const { layers, rank, sourceId } = geometrySlotLayers(slot, color, this.paint);
    this.drawGeoJsonSlot(slot, { data, kind: "geojson", layers, rank, sourceId });
  }

  /**
   * drawGeoJsonSlot records what a slot drawn from a feature collection built here asks for, and
   * writes it onto the style, on the terms {@link setGeoJsonSlot} states: at once on a style that
   * can take it, else once one can.
   */
  private drawGeoJsonSlot(slot: string, desired: GeoJsonDesired): void {
    this.requests.ask(slot, desired);
    const write = (): void => {
      // A later write, or a clear, made while this one waited is what the slot asks for, and
      // it has a write of its own on the way.
      if (this.requests.asked(slot) === desired) {
        this.mounted.set(slot, this.applyGeoJson(desired, this.liveOf(slot)));
      }
    };

    if (this.eventEngine.isStyleReloading() && !this.hasNoStyleToWriteTo()) {
      write();

      return;
    }

    this.eventEngine.afterStyleLoad(write);
  }

  private markerElement(marker: MarkerOptions): HTMLElement {
    // A caller's own element short-circuits the glyph pin entirely, and still passes through
    // the popup and click wiring below the return, which is why `render` is read here rather
    // than at the call site: a custom marker is a marker, not an exception to being one.
    if (marker.render !== undefined) {
      const custom = marker.render();

      if (marker.onClick !== undefined) {
        custom.addEventListener("click", marker.onClick);
      }

      return custom;
    }

    // The pin is described first: a glyph the provider cannot draw, or none asked for, still
    // stands a disc with a dot, where an unstyled box would draw nothing at all.
    const spec = markerPinSpec(marker, this.icons);
    const element = document.createElement("div");
    element.className = "mountaya-marker";
    element.style.setProperty("--mountaya-marker-color", markerPinColor(spec.fill));

    let svg: SVGSVGElement | null = null;
    const glyph = "glyph" in spec.centre ? this.icons.markup(spec.centre.glyph) : undefined;
    if (glyph !== undefined) {
      svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${this.icons.viewBox} ${this.icons.viewBox}`);
      // Painted as the set paints its glyphs, round caps and joins included: a dot drawn as a
      // stroke a hundredth of a unit long is a dot only with round caps.
      for (const [name, value] of Object.entries(
        paintAttributes(glyphPaint(this.icons), "currentColor"),
      )) {
        svg.setAttribute(name, value);
      }
      // Parsed into real elements rather than assigned as innerHTML. The bundled provider's
      // data is this package's own and safe either way, but an application can build a
      // provider from a source it does not control, and an innerHTML write here would hand it
      // an XSS hole it never chose. Marker LABELS are caller data and go through setText, never
      // here.
      appendGlyph(svg, glyph);
      element.append(svg);
    }

    styleMarkerPin(element, spec, svg, marker.onClick !== undefined);

    if (marker.onClick !== undefined) {
      element.addEventListener("click", marker.onClick);
    }

    return element;
  }

  /**
   * specificationSlot namespaces a caller's name, and refuses one that names nothing.
   *
   * The refusal is worth a throw rather than a silent slot: the name is the whole handle a
   * caller has on what they mounted, so an empty one leaves a specification drawn that
   * `removeSpecification` and `getSpecifications` can only address by the same emptiness.
   */
  private specificationSlot(name: string): string {
    if (name.trim() === "") {
      throw new MountayaElementsError(
        "A specification is drawn under a name, which is how it is replaced and removed. This one is empty.",
      );
    }

    return `${SPECIFICATION_SLOT_PREFIX}${name}`;
  }

  /**
   * applyLanguage relabels the BASE style, and only the base style.
   *
   * The walk is `applyLanguageToStyle`, which is exported so a consumer driving their own
   * MapLibre map relabels through the same code rather than through a second copy that
   * decides "is this a label" differently. The skip is what this class adds to it: every
   * layer in the rank registry is one this map placed, drawing from a source the base style knows
   * nothing about, so its label is never the base map's `name`.
   */
  private applyLanguage(): void {
    applyLanguageToStyle(this.raw, this.language, {
      skip: (layerId) => this.layerRankById.has(layerId),
    });
  }

  /**
   * queryAt asks the renderer what a point query reads at a screen point, over the layers
   * {@link queryLayerIds} names, and answers each feature as a {@link QueriedFeature}.
   */
  private queryAt(query: PointQuery, point: [number, number]): QueriedFeature[] {
    // A destroyed map has no renderer to ask, and draws nothing. A layer id in the registry that
    // is not in the live style makes MapLibre throw rather than skip, and that gap is real for a
    // beat during a terrain switch, so the ids are filtered to the live style.
    if (this.destroyed) {
      return [];
    }

    const layers = queryLayerIds(
      query,
      this.layerRankById,
      (id) => this.raw.getLayer(id) !== undefined,
    );

    return layers === null
      ? []
      : this.raw.queryRenderedFeatures(point, { layers: [...layers] }).map(queriedFeature);
  }

  /**
   * controlMove moves the camera as a control asks, to the target {@link controlMoveTarget}
   * answers, handing the renderer the members that move so it keeps every other.
   */
  private controlMove(move: ControlMove): void {
    if (this.destroyed) {
      return;
    }

    const target = controlMoveTarget(this.getCamera(), this.getZoomLimits(), move);
    this.raw.easeTo(
      move === "reset-north"
        ? // A reset levels the roll as MapLibre's own does, and takes as long.
          { bearing: target.bearing, duration: RESET_NORTH_MS, pitch: target.pitch, roll: 0 }
        : { zoom: target.zoom },
    );
  }

  /**
   * toBoundingBox reads any box {@link fitBounds} takes into the canonical
   * `[west, south, east, north]` the contract's fit reads.
   *
   * A `BoundingBox` is normalized: one drawn from its north-east corner arrives inverted on both
   * axes, and read as written it would frame the complement, which looks like the camera flying
   * to the other side of the world. Any other shape is read by its corners as MapLibre's own fit
   * reads them, a south-west corner east of the north-east one crossing the antimeridian, and
   * normalized after. Either way a box across the line keeps its east edge past 180, which is how
   * it is framed across the line rather than up to it.
   */
  private toBoundingBox(bounds: BoundingBox | LngLatBoundsLike): BoundingBox {
    if (isBoundingBox(bounds)) {
      return normalizeBoundingBox(bounds);
    }

    const corners = maplibregl.LngLatBounds.convert(bounds).adjustAntiMeridian();

    return normalizeBoundingBox([
      corners.getWest(),
      corners.getSouth(),
      corners.getEast(),
      corners.getNorth(),
    ]);
  }
}

/**
 * The renderer itself, re-exported.
 *
 * This is the escape hatch's other half: {@link MountayaMap.raw} gives you the instance, and
 * this gives you the constructors and classes to use against it (`Popup`, `LngLatBounds`,
 * `NavigationControl`). It is the namespace of the `maplibre-gl` the application installed, so
 * a class reached here is the one the map was built with, and an application that draws through
 * the façade never imports `maplibre-gl` itself.
 */
export { maplibregl };
