import { type RefObject, useEffect, useInsertionEffect, useRef } from "react";

import type { IconProvider, MountayaMapEvents, MountayaMapOptions } from "@mountaya/elements";
import { MountayaMap } from "@mountaya/elements";
import type {
  BaseTerrainConfig,
  MapClient,
  MapViewport,
  TileRequest,
  TileRequestTransform,
  VideoSeam,
} from "@mountaya/elements/map-client";
import type { MapLibreClientOptions } from "@mountaya/elements/view";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import {
  useMountayaMarkerIcons,
  useMountayaPaint,
  useMountayaTokens,
} from "../../headless/providers/MountayaElementsProvider.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { mapContainerStyle, withEdgeInset } from "../../rules/mapContainerStyle.js";

/**
 * MapSurfaceProps configure the map `<EditorMapView>` and `<ViewerMapView>` build and name where
 * they report.
 *
 * A member is a seed, a handler or the container's, and its docblock says which. A seed is read
 * once, as the map is built: the camera, the base layer, the client, the glyph set, the recording
 * seam and every option MapLibre takes at construction alone. A change to one after the mount
 * reaches nothing, and a different value needs a new `key`. A handler is read when it fires, so
 * one written inline rebuilds nothing. `className`, `style` and `ariaLabel` are the container's
 * and follow every render.
 */
export interface MapSurfaceProps {
  /**
   * Names the map container as a labelled `region` landmark for assistive technology.
   *
   * This package ships no i18n runtime, so the label is the caller's, in the reader's language.
   * Omitted (a secondary mini-map inside a surface already labelled), the container carries no
   * landmark role.
   */
  readonly ariaLabel?: string | undefined;
  /**
   * The class of the container the map attaches its canvas to. Follows every render.
   *
   * A container given a class is sized by that class: the fill described under `style` is left
   * out, since an inline declaration outranks every rule a class carries. A string that names
   * no class, empty or blank, is read as none, and the fill stays.
   */
  readonly className?: string | undefined;
  /**
   * The SDK client the map fetches its own specifications through.
   *
   * The credential, the retry policy and the Tile API base are the application's to compose, so
   * it hands over the instance it already holds, as it hands over `transformRequest`.
   *
   * A seed, read once as the map is built: a client whose session token is a function carries
   * each rotation to every request the map makes, and a different client needs a new `key`.
   */
  readonly client: MountayaMapOptions["client"];
  /**
   * Whether the map's credit line is drawn in its compact form: a button at the canvas's corner
   * that opens the credits. `true` shows the credits open as the map loads and closes them once
   * the reader first drags the map; `"collapsed"` keeps them closed from the start, one press of
   * the button away; `false` draws them in full whatever the width.
   *
   * Two maps of different widths in one product show their credits alike only when this is
   * stated: left out, the form follows the canvas, compact at 640 pixels wide or less and in full
   * on a wider one. It shapes the credit line and never removes it, which is `withAttribution`'s
   * to decide. A seed, read once as the map is built.
   *
   * @default Compact on a canvas 640 pixels wide or less, in full on a wider one.
   */
  readonly compactAttribution?: boolean | "collapsed" | undefined;
  /**
   * The base layer the map opens on, for an application that already holds the layers manifest.
   *
   * A seed, read once as the map is built. Afterwards the base layer changes through
   * `MapClient.setBaseTerrain`, never through this prop.
   *
   * @default No base layer: the map opens on a blank style, and the application applies the
   * terrain through `MapClient.setBaseTerrain` once its manifest has arrived.
   */
  readonly initialBaseTerrain?: BaseTerrainConfig | undefined;
  /**
   * The camera the map opens on: a center as `[longitude, latitude]` and a zoom.
   *
   * A seed, read once as the map is built. Afterwards the camera moves through the client. A
   * `#view` hash in the address wins over it while `withUrlHash` is on, since that hash is a
   * view somebody shared.
   *
   * @default The Mont Blanc massif, `[6.88, 45.85]` at zoom 11.
   */
  readonly initialViewport?: MapViewport | undefined;
  /**
   * Whether the reader pans, zooms and rotates the map directly.
   *
   * `false` hands the camera to the surface that owns the map (a mini-map beside a street-level
   * view, for instance): it then moves only through the `MapClient` it reports. A seed, read
   * once as the map is built.
   *
   * @default true
   */
  readonly interactive?: boolean | undefined;
  /**
   * The glyph set this map's markers draw from.
   *
   * A seed, read once as the map is built. An application with two glyph families in play (a
   * licensed set for its own surfaces and a plain one for an embedded map) names the one it wants
   * here.
   *
   * @default The provider's `markerIcons`, so a map mounted inside `MountayaElementsProvider`
   *   draws the places it marks as the elements around it do.
   */
  readonly markerIcons?: IconProvider | undefined;
  /**
   * How many tiles MapLibre keeps in memory, as a whole number of tiles.
   *
   * A surface that loads tiles ahead and then replays the same views, as a video recording does,
   * passes a large value so those tiles are still held when the replay reaches them. A seed, read
   * once as the map is built: MapLibre takes it at construction alone.
   *
   * @default MapLibre's own size, which follows the viewport.
   */
  readonly maxTileCacheSize?: number | undefined;
  /**
   * Called when the API refuses one of the map's own requests with a 401, a 402 or a 403: a
   * tile, a sprite, a glyph or a style.
   *
   * The refusal carries the status and the address refused, so an application words a sign-in
   * apart from a missing agreement. Attached as the map is built, like `onError`, and before any
   * client is handed out: a base style the API refuses is refused before the style loads, which
   * may keep `onClientReady` from ever being called, and `MapClient.onTilesAccessRequired` can
   * only be subscribed on a client that was handed out. A refusal is never also reported to
   * `onError`.
   *
   * Read at each report, so a new handler takes effect without rebuilding the map.
   */
  readonly onAccessRequired?: ((refusal: MountayaMapEvents["accessrequired"]) => void) | undefined;
  /**
   * Called as the surface unmounts, just before the client it handed out through
   * `onClientReady` is disposed, so the application releases its reference to it.
   *
   * Paired with `onClientReady`: a surface torn down before its style loaded handed out no
   * client, so it is torn down without this being called. React StrictMode builds and tears
   * down such a surface on every development mount.
   *
   * Read as the surface unmounts, so a new handler takes effect without rebuilding the map.
   */
  readonly onClientDestroy?: (() => void) | undefined;
  /**
   * Called once with the `MapClient` this map is driven through, when its style can take sources
   * and layers.
   *
   * Never called for a surface that unmounts before then, and never for a map whose base style
   * was refused or failed: `onAccessRequired` and `onError` say why such a map stays blank. The
   * client is disposed as the surface unmounts, after `onClientDestroy`, so a reference kept past
   * that point drives nothing.
   *
   * Read when the map reports ready, so a handler written inline rebuilds nothing and the one of
   * the latest render is the one called.
   */
  readonly onClientReady: (client: MapClient) => void;
  /**
   * Called with each failure the map reports that no call of yours could reject: an error
   * MapLibre raised, such as a style that does not parse or a tile the server failed on.
   *
   * Attached as the map is built, before it makes its first request, so a failure that lands
   * before `onClientReady` is heard, and so is one that keeps it from ever being called. It
   * reports and replaces nothing. A refusal of access goes to `onAccessRequired` instead, and a
   * map that cannot be built at all (no WebGL context) throws to the nearest error boundary,
   * which is React's own contract for a failure while mounting.
   *
   * Read at each report, so a new handler takes effect without rebuilding the map.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * Called with the `MountayaMap` the client wraps, beside `onClientReady` and from the same
   * readiness, so the two land together.
   *
   * The elements read the map (`MountayaElementsProvider` takes it and every control drives it)
   * where an application's own surfaces read the `MapClient`, so a surface that mounts both takes
   * both from here.
   *
   * Read when the map reports ready, as `onClientReady` is.
   */
  readonly onMapReady?: ((map: MountayaMap) => void) | undefined;
  /**
   * Whether the rendered frame stays readable after the browser has shown it.
   *
   * `true` for a surface whose canvas is read back: a video recording, frame by frame, and a
   * session recorder that samples the page. It costs a copy of the frame on every render, so a
   * surface nothing reads leaves it off. A seed, read once as the map is built: MapLibre takes it
   * at construction alone.
   *
   * @default false
   */
  readonly preserveDrawingBuffer?: boolean | undefined;
  /**
   * Rewrites each request the map makes for a tile, a sprite, a glyph or a style, so it carries
   * the application's own credential.
   *
   * Whether the map takes one is decided at the mount: supplied then, it replaces the transform
   * the map derives from `client`, and omitted then, the derived one stands for the map's life.
   * The function itself is read at each request, so a transform rebuilt when a credential rotates
   * reaches the next tile, and a render that omits the prop keeps the last one supplied.
   *
   * @default The transform the map derives from `client`.
   */
  readonly transformRequest?: TileRequestTransform | undefined;
  /**
   * CSS for the container element.
   *
   * `style` is the DOM's word here, not MapLibre's: the map style goes on the terrain seeds
   * above. Supplying it replaces the fill and is never merged with it, so a caller sizing the map
   * takes over the sizing entirely, and one who only wants a border writes
   * `{ height: "100%", width: "100%", border: "1px solid" }`.
   *
   * @default `{ height: "100%", width: "100%" }` when neither `style` nor a `className` that
   *   names a class is passed, so the map fills its parent. Passing either one sizes the
   *   container yourself. `<MapView>` sizes its container by the same rule.
   */
  readonly style?: ElementStyle | undefined;
  /**
   * Builds the recording subsystem this map records and previews through.
   *
   * Absent, the map carries no video encoder and the client answers that recording is
   * unsupported, which is what a map showing a route should cost. A surface that exports one
   * supplies the seam, reading what it needs off the map it is handed: `VideoRunEngine` from
   * `@mountaya/elements/video` takes the raw map and the shared event engine, both of which the
   * map publishes.
   *
   * A seed, read once as the map is built: the recorder attaches a render listener to the map it
   * was built over, so a factory that changed identity later could not replace it.
   */
  readonly video?: ((map: MountayaMap) => VideoSeam) | undefined;
  /**
   * Whether the map draws its own credit line: MapLibre's attribution control, holding the
   * Mountaya credit beside what each tile source declares.
   *
   * `false` only for a host that draws the same credits itself, which then answers for the tile
   * licences: a map that shows tiles and credits nobody breaks them. A seed, read once as the
   * map is built.
   *
   * @default true
   */
  readonly withAttribution?: boolean | undefined;
  /**
   * Whether the map keeps its camera in the page's address, as
   * `#view=<zoom>/<lat>/<lng>/<bearing>/<pitch>`, so a view is shared by its link and restored on
   * load.
   *
   * It writes `location.hash` at each camera move and replaces the history entry, so a page
   * turns it on where it owns the address: one map per page, the one whose view a link shares.
   * A seed, read once as the map is built.
   *
   * @default false
   */
  readonly withUrlHash?: boolean | undefined;
}

/** What a map is built from: every prop a map surface reads once, as it mounts. */
interface MapSeed {
  readonly client: MountayaMapOptions["client"];
  readonly compactAttribution: boolean | "collapsed" | undefined;
  readonly initialBaseTerrain: BaseTerrainConfig | undefined;
  readonly initialViewport: MapViewport | undefined;
  readonly interactive: boolean;
  readonly markerIcons: IconProvider;
  readonly maxTileCacheSize: number | undefined;
  readonly paint: ReturnType<typeof useMountayaPaint>;
  readonly preserveDrawingBuffer: boolean;
  readonly transformRequest: TileRequestTransform | undefined;
  readonly video: ((map: MountayaMap) => VideoSeam) | undefined;
  readonly withAttribution: boolean;
  readonly withUrlHash: boolean;
}

/**
 * What a surface builds its client with: the map it built and the facts about the mount the
 * client cannot observe itself. The client answers `dispose`, which the surface calls as it
 * unmounts.
 */
type BuildMapClient = (
  map: MountayaMap,
  options: MapLibreClientOptions,
) => MapClient & { readonly dispose: () => void };

/**
 * buildMap constructs the map over `container` from the seed.
 *
 * `currentTransform` answers the transform the caller holds at each request, which is how a
 * transform rebuilt when a credential rotates reaches the next tile on a map built once.
 */
const buildMap = (
  container: HTMLDivElement,
  seed: MapSeed,
  currentTransform: () => TileRequestTransform | undefined,
): MountayaMap => {
  const {
    client: sdkClient,
    compactAttribution: compactCredit,
    initialBaseTerrain: terrain,
    initialViewport: viewport,
    interactive: isInteractive,
    markerIcons: markerGlyphs,
    maxTileCacheSize: tileCacheSize,
    paint: mapPaint,
    preserveDrawingBuffer: keepDrawingBuffer,
    transformRequest: transform,
    withAttribution: drawsCredit,
    withUrlHash: hashBound,
  } = seed;

  return new MountayaMap({
    // The camera the map opens on. bearing and pitch are named even though this
    // surface always opens level: MountayaMap forwards both to MapLibre, and
    // MapLibre merges its options over its defaults with Object.assign, so an
    // absent one arrives as an explicit undefined, which overwrites the default
    // and lands as NaN in the transform (a blank canvas, with nothing thrown).
    bearing: 0,
    center: viewport?.center ?? [6.88, 45.85],
    client: sdkClient,
    // The credit line's form, named only where the host stated one, so a host that stated none
    // keeps the form the canvas's width decides.
    ...(compactCredit === undefined ? {} : { compactAttribution: compactCredit }),
    container,
    // Markers this map draws read their glyphs from the set resolved above (the
    // caller's, or the provider's), so one glyph vocabulary covers the map and the
    // chrome around it.
    icons: markerGlyphs,
    // What the map DRAWS, from the provider above: the itinerary stroke, its casing, the
    // layer ranks. It reaches the CONSTRUCTION rather than a prop because this surface builds
    // the map on the consumer's behalf, and a paint seam a host could set while the canvas
    // never read it would be a published prop that does nothing.
    //
    // `?? undefined` rather than passed through: the context answers `null` for "nothing set",
    // and `MountayaMap` reads an absent option as "use the defaults" where an explicit `null`
    // is a value it would have to narrow.
    paint: mapPaint ?? undefined,
    // Everything MountayaMap does not wrap, as MapLibre's own options. The map applies
    // them before the options it states for itself, so none of these replaces its
    // container, its style or its transform.
    maplibre: {
      // The map's own credit line stands unless the host said it draws the credits itself.
      // The key is named only then: left out, the facade mounts MapLibre's attribution control
      // with the Mountaya credit, and a key holding `undefined` would replace that default.
      ...(drawsCredit ? {} : { attributionControl: false as const }),
      // Keep the rendered frame in the WebGL back buffer after the present step so
      // whoever reads it back still sees it: a recording map per frame, and a
      // session recorder a few times a second. A surface nothing samples leaves it
      // off (the default) to avoid the per-frame cost. MapLibre nests it under
      // canvasContextAttributes and reads it once at construction: it cannot be toggled
      // later.
      canvasContextAttributes: { preserveDrawingBuffer: keepDrawingBuffer },
      // Sync the camera to the URL hash as #view=<zoom>/<lat>/<lng>/<bearing>/<pitch>
      // so a view is shareable and restores on load. MapLibre owns the hash; the
      // host's router owns the path and search params, so the two coexist without
      // clobbering each other. Only a page that asked for it is written to.
      hash: hashBound ? "view" : false,
      // The owning surface (e.g. a Street View panorama) may forbid direct
      // pan/zoom/rotate: the camera then flows only through the MapClient
      // imperative seams the caller's dispatches reach.
      interactive: isInteractive,
      // Allow tilting into the 3D terrain; setBaseTerrain bakes the relief into
      // the base style and the camera tilts to read it.
      maxPitch: 70,
      // The resident tile-cache size (in tiles). Left undefined for an always-on
      // map (MapLibre's adaptive default); a video-recording map passes a large
      // value so the tiles its pre-flight warm pass loads at the flight zoom stay
      // resident through the flight rather than being evicted and refetched (which
      // would capture black mid-export). MapLibre reads it once at construction.
      maxTileCacheSize: tileCacheSize,
    },
    pitch: 0,
    // A concrete style at construction is what keeps the terrain catalogue in the
    // caller's hands: MountayaMap reads the layers manifest for itself only when it
    // is handed no style, and here the caller already holds it (or starts blank and
    // applies the real terrain through setBaseTerrain once it lands). The blank style is
    // written out rather than taken from `@mountaya/elements/editor`'s `blankStyle`, so a
    // viewer's graph loads nothing of the editor.
    style: terrain ? terrain.styleUrl : { layers: [], sources: {}, version: 8 },
    // The caller's transform replaces the one the map derives from its client: it owns the
    // Tile API origin allowlist and the published-surface opt-in, neither of which the
    // credential projection underneath knows about. Named only when the caller supplied one
    // at mount, so a surface that supplied none keeps the derived transform and its tiles
    // stay authenticated: an absent optional prop adds nothing and removes nothing.
    //
    // What MapLibre is handed calls the transform the prop holds at each request, with both
    // of MapLibre's arguments, and answers exactly what it answers.
    ...(transform === undefined
      ? {}
      : {
          transformRequest: (url: string, resourceType?: string) => {
            const current: (target: string, type?: string) => TileRequest | undefined =
              currentTransform() ?? transform;

            return current(url, resourceType);
          },
        }),
    zoom: viewport?.zoom ?? 11,
  });
};

/**
 * restoreViewHash re-attaches the `#view` hash the page was loaded with, where a teardown before
 * this mount stripped it, and answers whether that hash names a view.
 *
 * MapLibre reads `#view` as it constructs and strips it from the address when a map is removed.
 * React StrictMode builds a first map and tears it down before the surviving one is built, so
 * the second would read an empty hash and open on the seed camera. With a single mount nothing
 * stripped it and this writes nothing.
 *
 * The answer is read off the captured hash, before the map writes a `#view` of its own on its
 * first move: an embed's constraints defer their fit to a view somebody shared, and to no other.
 */
const restoreViewHash = (captured: string): boolean => {
  if (captured !== "" && !window.location.hash) {
    const restored = window.location.href.replace(/(#.*)?$/, captured);
    window.history.replaceState(window.history.state, "", restored);
  }

  return captured.includes("view=");
};

/**
 * announceReady hands out the client and the map once the map can take sources and layers,
 * and returns what withdraws the announcement, answering whether it had been made.
 *
 * Readiness is the map's own answer. `whenReady` resolves once the style can take sources and
 * layers, which is the state both handlers promise their consumers, and it covers the two cases
 * a bare load listener does not: a style already loaded when it is asked, and a style
 * transiently unloaded with no reload in flight (settling tiles), where `style.load` never fires
 * again and the wait would park. The announcement is therefore a microtask and not a synchronous
 * listener, so a surface torn down in that window withdraws it first and is never handed a
 * client it has already released.
 */
const announceReady = (
  map: MountayaMap,
  client: MapClient,
  handlers: RefObject<Pick<MapSurfaceProps, "onClientReady" | "onMapReady">>,
): (() => boolean) => {
  let withdrawn = false;
  let delivered = false;
  void map.whenReady().then(() => {
    if (withdrawn) {
      return;
    }

    delivered = true;
    handlers.current.onClientReady(client);
    handlers.current.onMapReady?.(map);
  });

  return () => {
    withdrawn = true;

    return delivered;
  };
};

/** The props of the element a map surface attaches its canvas to. */
interface MapSurfaceElement {
  readonly "aria-label"?: string | undefined;
  readonly className: string | undefined;
  readonly "data-mtya-map": "";
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly role?: "region" | undefined;
  readonly style: ElementStyle | undefined;
}

/**
 * useMapSurface owns the lifecycle of one map and of the client a surface drives it through,
 * and answers the props of the element the map attaches its canvas to.
 *
 * `<EditorMapView>` and `<ViewerMapView>` are this hook and the client each builds, so the two
 * differ in what the client can do and in nothing else: the seeds, the handlers, the readiness,
 * the `#view` hash, the teardown order and the container are one implementation.
 *
 * @param props The surface's props.
 * @param buildClient Builds the client over the map, once per mount.
 * @returns The props of the container element, for a `div`.
 */
export const useMapSurface = (
  {
    ariaLabel,
    className,
    client,
    compactAttribution,
    initialBaseTerrain,
    initialViewport,
    interactive = true,
    markerIcons,
    maxTileCacheSize,
    onAccessRequired,
    onClientDestroy,
    onClientReady,
    onError,
    onMapReady,
    preserveDrawingBuffer = false,
    style,
    transformRequest,
    video,
    withAttribution = true,
    withUrlHash = false,
  }: MapSurfaceProps,
  buildClient: BuildMapClient,
): MapSurfaceElement => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const providerMarkerIcons = useMountayaMarkerIcons();
  const paint = useMountayaPaint();
  const tokens = useMountayaTokens();
  // The caller's transform, read when MapLibre makes each request. MapLibre reads the
  // function it is handed once, at construction, so the map is handed one that calls
  // whichever transform this prop holds at the request: a transform the caller rebuilds when
  // its credential rotates reaches the next tile. A render that omits the prop keeps the last
  // one supplied, since an absent optional prop removes nothing, which is why this ref is
  // written only when the prop is stated. Written as the render commits, as `useLatestRef`
  // writes, so a render React throws away hands no request its transform.
  const transformRef = useRef(transformRequest);
  useInsertionEffect(() => {
    if (transformRequest !== undefined) {
      transformRef.current = transformRequest;
    }
  });
  // Every handler, read when the map calls it. None is a dependency of the effect below, so a
  // host passing inline handlers gets the ones it rendered last on the map it already has, and
  // a new identity never rebuilds the map.
  const handlersRef = useLatestRef({
    onAccessRequired,
    onClientDestroy,
    onClientReady,
    onError,
    onMapReady,
  });
  // Seeds are read once at mount; terrain and camera changes flow through the client
  // afterwards, never by remounting the map. Held in a ref so the effect below depends on
  // nothing and runs once per mount: a rebuilt map loses its WebGL context.
  const seedRef = useRef<MapSeed>({
    client,
    compactAttribution,
    initialBaseTerrain,
    initialViewport,
    interactive,
    markerIcons: markerIcons ?? providerMarkerIcons,
    maxTileCacheSize,
    paint,
    preserveDrawingBuffer,
    transformRequest,
    video,
    withAttribution,
    withUrlHash,
  });
  // The client builder of the first render: the surface decides which client it builds, once.
  const buildClientRef = useRef(buildClient);
  // The URL hash as the first render finds it, for `restoreViewHash`. A map that is not bound
  // to the hash never reads or writes `#view`, so it captures none.
  const initialHashRef = useRef(
    typeof window === "undefined" || !withUrlHash ? "" : window.location.hash,
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const seed = seedRef.current;
    // Before the map is built, since MapLibre reads the hash as it constructs.
    const hadInitialViewHash = seed.withUrlHash && restoreViewHash(initialHashRef.current);
    const mountayaMap = buildMap(container, seed, () => transformRef.current);

    // Attached before anything else runs. A base style the API refuses is refused before the
    // style loads, which is before a client is handed out and may keep one from ever being
    // handed out, and an event nothing listens for is not kept. `destroy()` drops both with
    // every other listener the map holds.
    mountayaMap.on("error", ({ error }) => {
      handlersRef.current.onError?.(error);
    });
    mountayaMap.on("accessrequired", (refusal) => {
      handlersRef.current.onAccessRequired?.(refusal);
    });

    // The recording subsystem is the one collaborator supplied here, and only when a
    // caller asked for one. The glyph set is NOT: the map was constructed with it above,
    // and everything that bakes a sprite or paints a cursor reads it from there.
    const mapClient = buildClientRef.current(mountayaMap, {
      initialViewHash: hadInitialViewHash,
      video: seed.video?.(mountayaMap),
    });

    const withdraw = announceReady(mountayaMap, mapClient, handlersRef);

    return () => {
      // Only a client that was handed out is reported as going.
      if (withdraw()) {
        // oxlint-disable-next-line react/exhaustive-deps -- the handler of the last render is the one to call.
        handlersRef.current.onClientDestroy?.();
      }

      mapClient.dispose();
      // destroy() disposes the map's event engine, which detaches every listener still attached,
      // and then removes the map. The client's dispose above detached the listeners its own scope
      // held and left the map's.
      mountayaMap.destroy();
    };
  }, [handlersRef]);

  // A raw div is the MapLibre mount point: the map attaches its WebGL canvas to this exact node and
  // fills it, and the renderer resizes the canvas from its own observer of the node. Nothing else
  // resizes it: a second observer would resize it twice for every change. The node's size is the
  // one rule both map views keep: the inline fill for a container nobody sized, and the caller's
  // class or style otherwise. aria-label and the region landmark are applied together, and only
  // when a label is supplied, so the generic container never carries aria-label without the role
  // that supports it.
  return {
    ...(ariaLabel ? { "aria-label": ariaLabel, role: "region" as const } : {}),
    className,
    "data-mtya-map": "",
    ref: containerRef,
    style: withEdgeInset(mapContainerStyle(className, style), tokens),
  };
};
