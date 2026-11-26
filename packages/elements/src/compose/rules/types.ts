/**
 * The vocabulary `MountayaMap` composes with.
 *
 * Type-only imports from `@mountaya/client`, as in `rules/types.ts`, which says why a shared
 * vocabulary does not compromise the fetch boundary.
 *
 * The Data API names here are the client's own and never re-declared. A hand-written
 * structural twin would compile happily while missing a field the contract added, and the
 * divergence would surface as a request the API rejects rather than as a type error, so there
 * is no structural copy here, and there must never be one. They are published here as well as
 * left to `@mountaya/client`, so a consumer can type a variable from `@mountaya/elements` alone,
 * without also reaching into the client for a name they only need in a signature. An input is
 * an alias over the member of `DataSchema` it names: the client's root publishes no input under
 * a name of its own.
 *
 * The enums keep the wire's SCREAMING case, never re-spelled locally. `DataActivitySlug`,
 * `DataLanguage` and `DataRangeType` carry the vocabulary in their name because the REST contract
 * has an `ActivitySlug`, a `Language` and a `RangeType` of its own, spelled
 * `"backcountry-skiing"`, `"en"` and `"time"`, and `@mountaya/client` publishes THOSE under the
 * bare names: a consumer holding both packages would otherwise have one name meaning two
 * incompatible things. The other enums have no twin in any surface (REST, tiles or elsewhere), so
 * prefixing them would assert a distinction that does not exist and send a reader looking for the
 * other one. The prefix mirrors `RestActivitySlug` and `RestLanguage` of `@mountaya/studio`,
 * which meet the same collision from the opposite side.
 */

import type { Feature, Geometry } from "geojson";

import type { DataSchema, MatrixResult, RestSchema } from "@mountaya/client";

import type { FitBoundsPadding } from "../../geo/rules/types.js";
import type { TileSpecification } from "../../rules/types.js";

/**
 * Layers is the layers manifest: every terrain, overlay and enrichment a credential may draw, as
 * `MountayaMap.loadLayers` answers it.
 */
export type Layers = RestSchema.Layers;
/**
 * Overlay is one overlay the layers manifest lists, tile sources included: the value a map
 * client's overlay slots take whole.
 */
export type Overlay = RestSchema.Overlay;
/** CategoryOverlays is one group of overlays the layers manifest lists, with its overlays. */
export type CategoryOverlays = RestSchema.CategoryOverlays;
/** Terrain is one base map the layers manifest lists, with its light and dark variants. */
export type Terrain = RestSchema.Terrain;

/** DirectionsInput is what `MountayaMap.addDirections` asks the Data API's directions read. */
export type DirectionsInput = DataSchema.DirectionsInput;
/** SuggestionsInput is what `MountayaMap.addSuggestions` asks the Data API's suggestions read. */
export type SuggestionsInput = DataSchema.SuggestionsInput;
/** IsochronesInput is what `MountayaMap.addIsochrones` asks the Data API's isochrones read. */
export type IsochronesInput = DataSchema.IsochronesInput;
/** MatrixInput is what `MountayaMap.addMatrix` asks the Data API's matrix read. */
export type MatrixInput = DataSchema.MatrixInput;
/** GeocodeInput is what `MountayaMap.addPlaces` asks the Data API's geocoding read. */
export type GeocodeInput = DataSchema.GeocodeInput;
/**
 * PoisInput is what `MountayaMap.setPointsOfInterest` asks the Data API's points-of-interest
 * read: the contract's `PoisInput`.
 */
export type PoisInput = DataSchema.PoisInput;
/** SearchInput is what `MountayaMap.search` asks the Data API's unified search. */
export type SearchInput = DataSchema.SearchInput;
/** SearchTargetsInput names the targets a search looks through, one flag each. */
export type SearchTargetsInput = DataSchema.SearchTargetsInput;

// The answer of each read a map makes, by the name the client's root publishes it under and by
// no other. A module that emits declarations names an inferred answer through a name an entry
// point publishes directly, which a member of `DataSchema` is not and an alias declared here
// over one would not be: the declaration file of a consumer that returns `map.addDirections(…)`
// unannotated writes the client's name, and this entry hands the same one on. The names are the
// contract's, so the answer of a read of points of interest is `PoisResult`, as the client
// spells it.
export type {
  DirectionsResult,
  GeocodeResult,
  IsochronesResult,
  MatrixResult,
  PoisResult,
  SearchResult,
  SuggestionsResult,
} from "@mountaya/client";

/** DataActivitySlug is an activity as the Data API spells it, such as `"BACKCOUNTRY_SKIING"`. */
export type DataActivitySlug = DataSchema.ActivitySlug;
/**
 * Declared once, with the language vocabulary in `i18n/rules/language.ts`, and re-exported here
 * beside the other Data API enums a map's inputs take.
 */
export type { DataLanguage } from "../../i18n/rules/language.js";
/** DataRangeType is what an isochrone's range budgets: `"DISTANCE"` or `"TIME"`. */
export type DataRangeType = DataSchema.RangeType;
/** MatrixMetric is what a matrix measures between its locations: `"DISTANCE"` or `"DURATION"`. */
export type MatrixMetric = DataSchema.MatrixMetric;
/** PoiCategory is a category of point of interest, as the Data API spells it. */
export type PoiCategory = DataSchema.PoiCategory;
/** RouteHazard is a hazard a directions read can be asked to route around. */
export type RouteHazard = DataSchema.RouteHazard;

/** Identifies one drawn analysis result, so `edit` and `remove` can name it. */
export type AnalysisId = string;

/**
 * What an `add*` answers: the id it drew under, and the result it drew.
 *
 * Both halves earn their place. The id is what makes the resource editable and removable
 * rather than only replaceable; the result is the data the query already paid for, and
 * withholding it would force a second call for numbers the first one returned, which is
 * the whole point for `addMatrix`, whose result has no geometry at all.
 */
export interface AnalysisHandle<Result> {
  readonly id: AnalysisId;
  readonly result: Result;
}

/** DrawOptions is what every drawing call on a map takes: whether the camera frames the drawing. */
export interface DrawOptions {
  /**
   * Frames the camera on what the call draws, once it is drawn: `true` with MapLibre's own
   * padding, zoom ceiling and ease, or the {@link FitBoundsOptions} to frame with.
   *
   * Off unless asked for, on every drawing call: a map that jumped on every added layer would
   * fight an application driving its own camera, and opting in is one word.
   *
   * Read as the call is made: a value that is neither a boolean nor an object of options, and
   * options `fitBounds` refuses, reject the call with a `MountayaElementsError` that names its
   * method, before anything is asked or drawn.
   *
   * @default false
   */
  readonly fit?: boolean | FitBoundsOptions | undefined;
}

/**
 * CollectionDrawOptions is what `MountayaMap.setCollection` takes beside the collection: whether
 * the camera frames it, and the signal that withdraws the call.
 */
export interface CollectionDrawOptions extends DrawOptions {
  /**
   * Withdraws the call. The signal is handed to the read the call makes through the client, and
   * an abort made before the collection is drawn rejects the call with the signal's reason, with
   * nothing drawn and nothing framed.
   *
   * @default undefined The call cannot be withdrawn, and a later call or a clear supersedes it.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * ItineraryDrawOptions is what `MountayaMap.setItinerary` takes beside the itinerary: whether the
 * camera frames it, and the signal that withdraws the call.
 */
export interface ItineraryDrawOptions extends DrawOptions {
  /**
   * Withdraws the call. The signal is handed to every read the call makes through the client,
   * and an abort made before the itinerary is drawn rejects the call with the signal's reason,
   * with nothing drawn and nothing framed.
   *
   * @default undefined The call cannot be withdrawn, and a later call or a clear supersedes it.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * SuggestionDrawOptions is what `MountayaMap.addSuggestions` and `editSuggestions` take beside
 * the input: whether the camera frames the drawing, and which candidate reads as chosen.
 */
export interface SuggestionDrawOptions extends DrawOptions {
  /**
   * Which candidate reads as chosen: solid, in the chosen colour, with the rest dashed.
   *
   * Changing it through `editSuggestions(id, {}, { chosen })` restyles from the result already
   * held rather than asking again: suggestions are seeded, so re-running would answer a
   * *different* set of itineraries than the one whose candidate the user just picked.
   *
   * @default 0, because the API returns candidates best-first.
   */
  readonly chosen?: number | undefined;
}

/**
 * MatrixDrawOptions is what `MountayaMap.addMatrix` takes beside the input: whether the camera
 * frames the matrix, and a result already held for that input.
 */
export interface MatrixDrawOptions extends DrawOptions {
  /**
   * The result of this input, when the caller already holds it: the matrix is drawn from it and
   * the client is asked nothing.
   *
   * A matrix result is grids of numbers and no geometry, so it rides beside the input whose
   * locations its connectors run between, and never in its place. The result is the caller's
   * to match to the input: a cell the grid does not hold for a pair of locations draws no
   * connector. The input is kept, so `editMatrix` merges its patch onto it and asks the client
   * then.
   *
   * @default undefined The map asks the client for the matrix.
   */
  readonly result?: MatrixResult | undefined;
}

/**
 * A renderable resource, given either as an id to fetch or as a specification already held.
 *
 * Both forms exist because both are real. An application that has just read an itinerary
 * detail already holds its specification, and making it pass an id would buy a second round
 * trip for bytes it has in hand; an application that only knows an id should not have to
 * learn which endpoint answers a specification. `null` clears the slot.
 */
export type Renderable = string | TileSpecification | null;

/** A camera position. Every field is optional; the ones omitted are left where they are. */
export interface CameraPose {
  readonly center?: [number, number] | undefined;
  readonly zoom?: number | undefined;
  readonly bearing?: number | undefined;
  readonly pitch?: number | undefined;
}

/** The camera as it currently stands. Unlike `CameraPose`, every field is present. */
export interface Camera {
  readonly center: [number, number];
  readonly zoom: number;
  readonly bearing: number;
  readonly pitch: number;
}

/** A pin on the map, drawn with Mountaya's own glyph set. */
export interface MarkerOptions {
  /**
   * Identifies the marker for `removeMarker`. Adding a second marker with an id in use replaces
   * the first.
   */
  readonly id: string;
  /**
   * Where the marker is pinned: a longitude and a latitude, the latitude from -90 to 90, and an
   * altitude after them where the caller holds one, as a GeoJSON position carries it. A marker is
   * drawn flat on the map, so the altitude is ignored.
   */
  readonly lngLat: [number, number] | [number, number, number];
  /** A glyph name the icon provider can draw. Falls back to a plain pin when it cannot. */
  readonly glyph?: string | undefined;
  readonly color?: string | undefined;
  /** Rendered in a popup on click, as text. Never as markup: a marker label is data. */
  readonly label?: string | undefined;
  readonly onClick?: (() => void) | undefined;
  /**
   * An element to stand up instead of the glyph pin, built fresh each time the marker is built.
   *
   * The escape hatch for a marker this package cannot describe: a rotating bearing arrow, a
   * profile cursor that carries its own chrome, a focus dot drawn to a video's design. Without
   * it the only way to draw one is `new maplibregl.Marker(...).addTo(map.raw)`, which is a
   * second marker lifecycle beside this one: `removeMarker` and `clearMarkers` cannot see it,
   * and an id collision is undetectable.
   *
   * A factory rather than an element, because a marker is built again from what it holds:
   * `render` runs at `addMarker`, and again at every `editMarker` of the id. Handed a live node
   * the map could only re-attach the same one, which is the arrangement that breaks the moment
   * a caller mutates it. A marker is DOM over the canvas, so a base-map switch leaves it as it is.
   *
   * `glyph` and `color` are ignored when this is set: the element IS the marker. `label` and
   * `onClick` still apply, so a custom marker keeps the popup and the handler.
   */
  readonly render?: (() => HTMLElement) | undefined;
}

/**
 * FitBoundsOptions is how `MountayaMap.fitBounds` frames a box, and what `fit` frames a drawing
 * with: `padding` in pixels, on every side or per side, `maxZoom` the zoom the camera stops at,
 * and `duration` the ease in milliseconds. A member left out, or stated as `undefined`, takes
 * MapLibre's own default.
 */
export interface FitBoundsOptions {
  readonly padding?: FitBoundsPadding | number | undefined;
  readonly maxZoom?: number | undefined;
  readonly duration?: number | undefined;
}

/**
 * The zoom window a layer draws over, as MapLibre spells it.
 *
 * `minzoom`/`maxzoom` rather than `min`/`max` because those are the names a layer carries in
 * a style document, so a caller reading one off `map.raw.getLayer(id)` passes it straight in.
 * A tile specification states the same window per source and is accepted in its place (see
 * `MountayaMap.easeIntoZoomRange`).
 */
export interface ZoomRange {
  readonly minzoom: number;
  readonly maxzoom: number;
}

/**
 * What a slot has just put on the map, handed to `onMounted`.
 *
 * The ids are the payload, not a convenience. A manifest assigns layer and source ids with a
 * per-source prefix that is not stable across specifications, so a caller cannot spell them
 * in advance, and they are exactly what a companion layer needs: the anchor to draw against
 * and the targets to re-assert a paint fold on. The specification travels with them so a
 * handler shared across slots can read the source windows without holding the bytes twice.
 */
export interface MountedSpecification {
  /** The specification whose layers were just added. */
  readonly specification: TileSpecification;
  /** The layer ids now live, in the order they were added. */
  readonly layerIds: readonly string[];
  /** The source ids now registered. */
  readonly sourceIds: readonly string[];
}

/** Options every specification mount accepts. */
export interface MountOptions {
  /**
   * Called once the slot's layers are live, and again after every style swap replays them.
   *
   * The seam for content this package draws and a caller has to finish: a companion layer
   * added with `MountayaMap.addLayer`, or a paint fold written straight onto the ids the
   * manifest assigned. A paint fold is destroyed by `setStyle` and `setTerrain`, which rebuild
   * the style from nothing and draw the slot's layers again as the manifest writes them, and a
   * companion layer is carried over as `MountayaMap.addLayer` states, where the hook's own add
   * finds it. Without a hook that fires on the replay too, a base-map switch leaves the mount
   * whole and the caller's fold gone, silently.
   *
   * A mount made while a base-map switch is still fetching its document is drawn at once on
   * the base map still shown when that base map reports loaded, which is where the reader sees
   * it, so the hook runs then and again once the switch replays it. While that base map's own
   * tiles are still loading the mount waits for the switch to end, and is drawn on the style
   * the switch leaves on the map. A switch whose style does not arrive replays nothing that
   * stayed drawn, and runs no hook for it.
   *
   * May return a promise, which is awaited: a swap resolves when the map is finished, folds
   * included. A rejection at the call site rejects that `set` or `add`, since the caller is
   * there to catch it. A rejection during a replay is emitted on the map's `error` event
   * instead: one caller's fold must not be able to abort the replay of every other slot.
   */
  readonly onMounted?: ((mounted: MountedSpecification) => void | Promise<void>) | undefined;
}

/**
 * A feature a point query found: a GeoJSON feature, with the layer that drew it and the source
 * layer it was read from.
 *
 * `id` is the feature's own, where the source gives it one. `properties` holds the ones that are a
 * string, a number, a boolean or null. A feature two layers drew, a line and the casing under it,
 * is answered once for each, each naming its own `layer`.
 */
export interface QueriedFeature
  extends Feature<Geometry, Record<string, boolean | number | string | null>> {
  /** The id of the layer that drew the feature. */
  readonly layer: string;
  /** The source layer the feature was read from, where its layer reads a vector source. */
  readonly sourceLayer?: string | undefined;
}

/**
 * The events a map emits.
 *
 * Deliberately smaller than MapLibre's own set. These are the ones expressed in Mountaya's
 * vocabulary: a feature rather than a rendered layer, an access refusal rather than an HTTP
 * status. Everything MapLibre emits stays reachable on `map.raw`.
 */
export interface MountayaMapEvents {
  /**
   * A click anywhere on the map that no edit in progress took.
   *
   * Told once every listener of the gesture on the renderer has run, a microtask after it and
   * inside the same task. A click an edit engine handled, such as one that places a vertex,
   * marks the renderer's event with `preventDefault`, and is told to nobody here: neither as
   * `click` nor as `featureclick`.
   *
   * `lngLat` is `[longitude, latitude]`, the longitude within [-180, 180] over every copy of the
   * world the camera shows. `point` is the pixel, as the renderer reads it.
   */
  click: { readonly lngLat: [number, number]; readonly point: [number, number] };
  /**
   * The camera as it changes: continuously through a pan, zoom, rotate or pitch, and once
   * per rendered frame for as long as the gesture or the animation lasts.
   *
   * What a compass needle, a scale bar or a zoom readout follows: anything drawn from the
   * pose has to arrive per frame or it sits still through the drag and then snaps. A handler
   * here runs on the render path, so compare before acting on it: the four fields rarely
   * change together, and a pan leaves three of them exactly where they were.
   */
  move: Camera;
  /**
   * The camera settled after a pan, zoom, rotate or pitch.
   *
   * Where anything a frame cannot afford belongs: a query scoped to the visible area, a URL
   * the pose is written into, a fetch for what is now on screen. The payload is the same as
   * `move`, so the choice between the two is only ever about what the handler costs.
   */
  moveend: Camera;
  /**
   * The zoom window changed: the lowest or the highest zoom the camera may reach, as
   * `getZoomLimits` now answers it.
   *
   * Told once per change, by whichever caller made it (`setConstraints` on the map or on a client
   * over it), and never for a call that left the window where it was. A window that leaves the
   * camera outside it moves the camera to its nearest limit, which `move` and `moveend` tell; this
   * tells a window that moved with the camera standing still, the one change a zoom button gated
   * on the limits would otherwise miss.
   */
  zoomlimitschange: { readonly max: number; readonly min: number };
  /**
   * A click that landed on one of the map's own features, told as `click` is and under the same
   * rule, its longitude within [-180, 180].
   */
  featureclick: {
    readonly lngLat: [number, number];
    readonly features: readonly QueriedFeature[];
  };
  /**
   * The pointer moved over the map: `features` holds the itinerary's features under it, routed
   * lines and waypoints, topmost first, and is empty while the pointer is off them and as it
   * leaves the canvas.
   *
   * The itinerary's features alone, where `featureclick` reports every feature the map drew: a hover
   * follows a route, and a hit-test across every overlay and point of interest the map holds
   * would cost each pointer frame a query no listener reads. `poisAt` and `zonesAt` answer for
   * the other layers at a point of your choosing.
   *
   * Reported at most once per animation frame, for the position the pointer ended the frame on,
   * and for as long as the pointer moves, so a handler hears a feature again on every frame the
   * pointer is still over it. Nothing is asked of the renderer while no handler is attached. The
   * longitude is within [-180, 180].
   */
  featurehover: {
    readonly lngLat: [number, number];
    readonly features: readonly QueriedFeature[];
  };
  /**
   * A right-click, or a long press, anywhere on the map that no edit in progress took. Told as
   * `click` is: after every listener of the gesture on the renderer has run, and never for one
   * an edit engine marked with `preventDefault`. The longitude is within [-180, 180].
   */
  contextmenu: { readonly lngLat: [number, number]; readonly point: [number, number] };
  /**
   * The API refused one of the map's own requests for want of access: a 401, a 402 or a 403.
   *
   * `status` is the refusal and `url` the address refused: a tile, a sprite, a glyph or a style
   * MapLibre asked for, or the layers manifest the map reads for itself when it is built with no
   * `style`. A 401 is a credential the API does not accept (a session token that expired), a 402
   * an entitlement the agreement does not include, and a 403 a resource the credential may not
   * read. To add an entitlement to the agreement, talk to us at https://mountaya.com/en/contact/.
   *
   * Emitted rather than thrown because it arrives asynchronously, from inside MapLibre's own
   * fetching or from the read the constructor started, with no call of yours on the stack to
   * reject. Entitlement itself is not this package's business: the API refuses and this
   * reports that it did, so an application can show its own notice of what the credential or
   * the agreement does not cover instead of a map that quietly stays blank. A refusal is never
   * also reported as `error`.
   *
   * A 401 or a 403 answering a request that left with a session token the client has replaced
   * since, or under the key alone before the client's first token arrived, is neither emitted nor
   * reported as `error`, and starts no refusal: it refuses a credential the map has given up, and
   * the next request carries the one the client sends now. A style refused so is asked for again.
   * A refusal of a request a `transformRequest` of your own sent is emitted as it is, since the
   * map cannot read what that transform attaches, and so is a refusal of a share-link visitor's
   * cookie, which the browser holds out of the page's reach.
   *
   * The first can arrive before the style has loaded, so attach the handler as soon as the map
   * is built. An event emitted while no handler is attached is not kept.
   */
  accessrequired: { readonly status: number; readonly url: string };
  /**
   * The last refusal of access that stood has ended: what `accessrequired` reported is over, and
   * `isAccessRequired` answers false.
   *
   * A refusal stands for the source it came from until a tile of that source loads, so one tile
   * sent with a session token that had just expired is answered by the next tile sent with the
   * fresh one, while an agreement that does not include what a source draws keeps it refused
   * however many tiles load beside it. A source that leaves the style takes its refusal with it,
   * which the next tile to load from any source, or the next style, finds. A refusal that names
   * no source, of a style, a sprite or the layers manifest, ends as the next style loads.
   *
   * Told once as the last standing refusal ends, and again only after a later refusal has ended in
   * turn. It is the event that lowers a notice `accessrequired` raised.
   */
  accessrestored: undefined;
  /**
   * What the map draws from its tile slots, or shows of it, changed: an itinerary, a collection,
   * an overlay, an enrichment, a named specification or a toggle was asked for, replaced or
   * cleared; a layer of the caller's own was added, removed or placed at another rank; or a
   * layer or a key was hidden or shown.
   *
   * It is the signal to read the map again: `drawnLayerKeys`, `layerIdsForKey`, `getEnrichments`,
   * `getSpecifications`, `isLayerVisible` and `isKeyVisible` already answer the change as a
   * handler hears of it. A getter that answers a list answers one frozen array from a change
   * to the next, so read twice in between it answers the same array, which makes the event and
   * a getter the pair `useSyncExternalStore` takes.
   *
   * Emitted once per change, by whichever caller made it, and never for a call that changed
   * nothing: a slot restating the specification or the overlay it holds, a clear of an empty
   * slot, a layer hidden twice. A key hidden across several layers is one change. A slot taken
   * from a call still waiting on the style, by a call that has yet to load, is a change, and so
   * is the slot given back as that call is withdrawn.
   *
   * A slot is reported as it is asked for, so its layers may still be waiting on the style:
   * `onMounted` is the hook that follows them onto the map. A base-map switch replays the same
   * content and is reported as `styleload` alone. A preview, a highlight, an emphasis, a Data
   * API result, a marker and the Street View coverage are not reported: they move with the
   * pointer or a gesture, and none of those getters reads them.
   */
  displaychange: undefined;
  /**
   * What `getLayers` answers changed: a read of the layers manifest landed, or
   * `setLayersOrganization` moved the studio scope and dropped the manifest held, which
   * `getLayers` then answers as undefined until the new scope's read lands.
   *
   * It is the signal for a picker to read the catalogue again. A read that lands after the scope
   * moved is never told: what it holds is another scope's catalogue.
   */
  layerschange: undefined;
  /**
   * A style finished loading: the one the map is built with, the one each base-map switch
   * brings in, and the one the map had as it returns with a lost WebGL context. A switch whose
   * style does not arrive reports none.
   */
  styleload: undefined;
  /**
   * A failure with no call of yours on the stack to reject: an error MapLibre reported (a style
   * that does not parse, a tile the server failed on), the base map the constructor asked for
   * not arriving (the layers manifest unreachable, a `terrain` it does not list), or the canvas
   * losing its WebGL context. A refusal of access is `accessrequired` and never arrives here.
   *
   * A lost context arrives once per loss, as a `MountayaElementsError` whose `cause` is the
   * browser's own `webglcontextlost` event. The canvas is blank from then until the browser
   * restores the context, which MapLibre redraws on by itself. What the map is asked to draw or
   * to clear meanwhile is on the style once the context is back, as `styleload` reports it.
   *
   * Attach the handler as soon as the map is built, for the reason `accessrequired` gives.
   */
  error: { readonly error: Error };
}

/** MountayaMapEvent names an event a map emits, as {@link MountayaMapEvents} keys it. */
export type MountayaMapEvent = keyof MountayaMapEvents;

/** Unsubscribes a listener. Returned by `on` so a caller never needs the handler again. */
export type Unsubscribe = () => void;

/**
 * The map's construction options, declared in `mapOptions.ts` because they name the renderer.
 *
 * Re-exported for the façade, which reads its whole vocabulary from this module. The root barrel
 * publishes them from `mapOptions.ts` itself, so a renderer-free entry that shares this module
 * never reaches `maplibre-gl` through them.
 */
export type { CameraConstraints, MountayaMapOptions, RawMap } from "./mapOptions.js";

/**
 * The paint a caller may state for a raster a map adds on its behalf.
 *
 * Spelled out rather than aliased to MapLibre's `RasterLayerSpecification["paint"]`, which is
 * the wider set and includes the properties that would break the layer's contract with the
 * rest of the map: `raster-fade-duration`, whose zero is the reason the coverage paints
 * at all under draped terrain, and the source-driven properties a caller has no source to
 * drive. The members here are the ones that describe how an already-correct raster should LOOK.
 */
export interface RasterPaint {
  readonly "raster-brightness-max"?: number | undefined;
  readonly "raster-brightness-min"?: number | undefined;
  readonly "raster-contrast"?: number | undefined;
  readonly "raster-hue-rotate"?: number | undefined;
  readonly "raster-saturation"?: number | undefined;
}
