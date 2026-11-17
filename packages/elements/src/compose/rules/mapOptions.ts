/**
 * The options a `MountayaMap` is constructed with, and the renderer types they name.
 *
 * They sit apart from `types.ts` because these are the declarations that name `maplibre-gl`: a
 * camera boundary may be MapLibre's own bounds shape, a complete style is MapLibre's style
 * document, and the raw map is the MapLibre instance itself. `types.ts` holds the vocabulary the
 * renderer-free entries share, `./search` among them, and a consumer of one of those entries
 * type-checks without the renderer installed only while that module names none of it.
 */

import type {
  LngLatBoundsLike,
  Map as MapLibreMap,
  MapOptions,
  StyleSpecification,
} from "maplibre-gl";

import type { Mountaya } from "@mountaya/client";

import type { MapCredential, TransformedRequest } from "../../auth/rules/transformRequest.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import type { MapLanguage } from "../../i18n/rules/language.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import type { GeolocationSeam } from "../../seams/rules/geolocation.js";
import type { MapPaintOverrides } from "../../style/rules/paint.js";
import type { TerrainVariant } from "./terrainVariant.js";

/** Constraints on where and how far the camera may move. */
export interface CameraConstraints {
  /**
   * The zoom window: the lowest and the highest zoom the camera reaches. A limit left out keeps
   * the one the map holds, and a limit of `null` releases it: the floor goes back to -2 and the
   * ceiling to 22, the window a map is built with when it is given none.
   *
   * Each limit is a finite number, the floor from -2 up, which is MapLibre's own. The floor lies
   * at or under the ceiling: the one stated beside it, or the one the map holds when a call
   * states the floor alone. A window that breaks either rule is refused with
   * `MountayaElementsError`, naming the limit.
   */
  readonly zoom?:
    | { readonly min?: number | null | undefined; readonly max?: number | null | undefined }
    | undefined;
  /**
   * The box the camera may not pan out of, or `null` to lift the lock. Left out, the lock the
   * map holds stays.
   */
  readonly maxBounds?: BoundingBox | LngLatBoundsLike | null | undefined;
}

/**
 * MapLibreOptions is what the `maplibre` option takes: MapLibre's own `MapOptions`, less the keys
 * a `MountayaMap` states for itself.
 *
 * `container` and `style` are options of {@link MountayaMapOptions} already, and
 * `transformRequest` is one too, because it decides which credential every tile, sprite and
 * glyph request carries. The camera's opening pose (`center`, `zoom`, `bearing`, `pitch`) and
 * its pan lock (`maxBounds`) are options of the map too, read and refused by name before the
 * renderer is built: stated here they would skip that read. Left in this type, a key written
 * here would read as a second way to say each. `minZoom` and `maxZoom` stay, since the map's
 * `constraints.zoom` is read against them.
 *
 * @example
 * ```ts
 * import type { Mountaya } from "@mountaya/client";
 * import { MountayaMap } from "@mountaya/elements";
 *
 * declare const client: Mountaya;
 *
 * const map = new MountayaMap({
 *   client,
 *   container: "map",
 *   maplibre: { canvasContextAttributes: { preserveDrawingBuffer: true }, maxPitch: 70 },
 * });
 * ```
 */
export type MapLibreOptions = Omit<
  MapOptions,
  "bearing" | "center" | "container" | "maxBounds" | "pitch" | "style" | "transformRequest" | "zoom"
>;

/**
 * MountayaMapOptions is everything `new MountayaMap(...)` takes.
 *
 * A container and a client are the whole ask. Every other option is an absence with a behaviour,
 * stated on the option, so a map constructed with two lines draws.
 */
export interface MountayaMapOptions {
  /**
   * The element to render into, or its id.
   *
   * It needs a size of its own in CSS: MapLibre sizes the canvas to it, and a container with no
   * height draws nothing and throws nothing. In development the map says so on the console once
   * it has loaded.
   */
  readonly container: string | HTMLElement;
  /**
   * The client this map fetches its specifications through.
   *
   * The map itself never calls `fetch`: it holds the client and lets it do that, which is what
   * keeps one credential, one retry policy and one error taxonomy across both packages instead
   * of two that drift.
   *
   * Its credential is read per request. A read the map makes through the client carries the
   * credential the client holds at that read. A request MapLibre makes to the client's tile
   * origin carries the client's key, share token and cookie flag as they stood when the map was
   * built, and its session token as it stands at that request, so a client whose session token
   * is a function keeps one map alive through every rotation.
   */
  readonly client: Mountaya;
  /**
   * Overrides the credential MapLibre attaches to its own tile, sprite and glyph requests.
   *
   * Supply one only to render with a different credential from the one fetching specifications,
   * such as a share-token map inside an authenticated application. A session token given as a
   * function is called for each request the map claims (one bound for the client's tile origin),
   * never while the map is built and never for a request bound elsewhere, so the override follows
   * a token that rotates as the client's own does. The key, the share token and the cookie flag
   * are read once, as the map is built. A `transformRequest` option replaces the transform this
   * credential is attached by, and the credential with it.
   *
   * A key or a token that cannot be sent is refused with `MountayaElementsError` before the map
   * is built, as the client refuses one: empty or whitespace alone, holding a character no
   * request header carries, or without its prefix, a secret key in the publishable key's place
   * above all. A session token a function answers is held to the same checks at each request.
   *
   * @default The client's own credential, which is almost always right.
   */
  readonly credential?: MapCredential | undefined;
  /**
   * Replaces the transform the map derives from its client and its `credential`.
   *
   * MapLibre calls it for every request it makes, a third-party base map and its fonts included,
   * with the URL and the kind of resource asked for. It answers the request to send in its
   * place, or `undefined` to send the request as it is. Supply one for what the credential
   * projection cannot know: an origin the client does not speak to, a share token scoped to one
   * path, a published-surface opt-in. `createTransformRequest` builds one from a credential and
   * the origins allowed to receive it.
   *
   * The function is read once, as the map is built, and the client's credential is then read by
   * nothing on MapLibre's side, so a transform that follows a rotating token reads the token
   * inside the function.
   *
   * @default The transform derived from `client` and `credential`: the credential, sent to the
   *   client's tile origin alone, with the client's language.
   */
  readonly transformRequest?:
    | ((url: string, resourceType?: string) => TransformedRequest | undefined)
    | undefined;
  /**
   * Where the camera opens, as `[longitude, latitude]`.
   *
   * A map that knows what it is about to draw is better off framing it (`easeIntoZoomRange` and
   * `fitBounds` both take the geometry) than guessing a centre here.
   *
   * Two finite numbers, the latitude from -90 to 90. Anything else is refused with
   * `MountayaElementsError` before the map is built, as a `zoom`, a `bearing` or a `pitch` that
   * is no finite number is.
   *
   * @default MapLibre's own, `[0, 0]`.
   */
  readonly center?: [number, number] | undefined;
  /**
   * The zoom the camera opens at. It is a finite number, or the map is refused as `center`
   * states.
   *
   * @default MapLibre's own, 0.
   */
  readonly zoom?: number | undefined;
  /**
   * The compass bearing the camera opens at, in degrees clockwise from north. It is a finite
   * number, or the map is refused as `center` states.
   *
   * @default 0
   */
  readonly bearing?: number | undefined;
  /**
   * The tilt the camera opens at, in degrees off vertical. It is a finite number, or the map is
   * refused as `center` states. A tilt past the map's ceiling (MapLibre's `maxPitch`, 60 unless
   * the `maplibre` option raises it) is held at that ceiling.
   *
   * @default 0
   */
  readonly pitch?: number | undefined;
  /**
   * The slug of the catalogue terrain the base map starts on.
   *
   * @default The first terrain the manifest lists.
   */
  readonly terrain?: string | undefined;
  /**
   * The rendition of a catalogue terrain the base map draws, as the layers manifest lists it.
   *
   * The terrain's own light or dark variant, which is the host's choice and never read off the
   * page's colour scheme. `setTerrainVariant` switches it afterwards. A value that is neither
   * `"light"` nor `"dark"` is refused with `MountayaElementsError` before the map is built.
   *
   * @default "light"
   */
  readonly terrainVariant?: TerrainVariant | undefined;
  /**
   * The language labels are drawn in.
   *
   * Read by `clampMapLanguage`: by its primary subtag, and English when the tiles carry no labels
   * in it.
   *
   * @default The client's language, the one it sends as `Accept-Language`, and the browser's
   *   where the client sends none.
   */
  readonly language?: MapLanguage | undefined;
  /**
   * Where a device fix comes from.
   *
   * Supply one to serve the fix from a native shell the map is embedded in, and supply
   * `inertGeolocation` to state that this product does not locate people. Every surface already
   * handles that answer, because it is the one a browser without the capability gives.
   *
   * @default The browser's own APIs, which is what an application in a browser wants.
   */
  readonly geolocation?: GeolocationSeam | undefined;
  /**
   * Glyphs for markers and, in `@mountaya/elements-react`, for controls.
   *
   * @default Lucide.
   */
  readonly icons?: IconProvider | undefined;
  /**
   * The limits the camera may not leave: a zoom floor and ceiling, and a boundary.
   *
   * Omitted, the camera is unconstrained, which is the right answer for a map a reader owns. An
   * embed states them, because how far out of a published view a visitor may travel is the
   * publisher's decision. `setConstraints` changes them afterwards, and refuses what the
   * constructor refuses: a boundary with no width or no height, or with an edge at no finite
   * coordinate, leaves the camera nowhere to stand, and throws `MountayaElementsError` before
   * the map is built. So does a zoom window the map cannot hold ({@link CameraConstraints.zoom}).
   * The window is part of what the map is built with, so the camera opens inside it.
   */
  readonly constraints?: CameraConstraints | undefined;
  /**
   * Whether the map's credit line is drawn in its compact form: a button at the canvas's corner
   * that opens the credits. `true` shows the credits open as the map loads and closes them once
   * the reader first drags the map; `"collapsed"` keeps them closed from the start, one press of
   * the button away; `false` draws them in full whatever the width.
   *
   * Two maps of different widths in one product show their credits alike only when this is
   * stated: left out, the form follows the canvas, compact at 640 pixels wide or less and in full
   * on a wider one. It shapes the credit line and never removes it; the `maplibre` option's
   * `attributionControl` is what replaces the credit line. Read once, as the map is built.
   *
   * @default Compact on a canvas 640 pixels wide or less, in full on a wider one.
   */
  readonly compactAttribution?: boolean | "collapsed" | undefined;
  /**
   * A complete style to start on, instead of a terrain from the manifest.
   *
   * The escape hatch for a map whose base map is not one of the catalogue's. `setTerrain` still
   * works and replaces it.
   *
   * @default The first terrain the manifest lists, in the `terrainVariant` asked for.
   */
  readonly style?: string | StyleSpecification | undefined;
  /**
   * Changes how the map PAINTS, without re-assembling a style.
   *
   * A patch rather than a replacement, folded over the shipped defaults with the same merge every
   * strings bundle resolves through, so `{ itinerary: { casingColor: "#f8f9fa" } }` changes the
   * halo and leaves every width stop, dash and stacking rank exactly where they were. The two
   * other routes, replacing the whole style or re-assembling every layer specification from the
   * published constants, are not what a brand asks for.
   *
   * It cannot be a `--mtya-*` custom property, and that is the one thing worth knowing about this
   * seam: MapLibre evaluates paint expressions inside its own renderer against no DOM element, so
   * `var(--mtya-accent)` arrives as a string it cannot read and the layer draws in MapLibre's
   * fallback. The tokens theme the chrome around the canvas; this themes what is drawn in it.
   */
  readonly paint?: MapPaintOverrides | undefined;
  /**
   * MapLibre's own options, for anything this façade does not wrap.
   *
   * Applied before the options the map states for itself, so they add to them and replace none:
   * `container`, `style`, `transformRequest`, the opening pose and the pan lock are not keys of
   * this type at all ({@link MapLibreOptions}). The one default they do replace is the attribution
   * control, which is named before them on purpose: `{ attributionControl: false }` removes the
   * map's own credit line, and takes responsibility for the tile licences with it.
   *
   * Handed to MapLibre as written, and read by it, with one kind of value held back: a number
   * that is not finite (`NaN`, `Infinity`, `-Infinity`) anywhere among them, a member of a list
   * or of a nested object included, is refused before the renderer is built, with a
   * `MountayaElementsError` that names the path (`maplibre.maxPitch`). MapLibre answers one with
   * an error of its own that names no option, or with a map built over it. Every other rule of
   * these options is MapLibre's own, and so are the words of its refusals.
   *
   * Read once, as the map is built.
   *
   * @default No option beyond the map's own.
   */
  readonly maplibre?: MapLibreOptions | undefined;
}

/** The MapLibre map underneath, for anything the façade does not wrap. */
export type RawMap = MapLibreMap;
