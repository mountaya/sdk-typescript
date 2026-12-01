import { type ReactNode, useEffect, useInsertionEffect, useRef, useState } from "react";

import {
  inDevelopment,
  type MapCredential,
  MountayaMap,
  type MountayaMapEvents,
  type MountayaMapOptions,
} from "@mountaya/elements";
import { errorFrom } from "@mountaya/elements/errors";
import type { IconProvider } from "@mountaya/elements/icons";

import { useHeldOptions } from "../elements/hooks/heldOptions.js";
import { functionsAlike, sameMembers } from "../elements/rules/sameMembers.js";
import { useLatestRef } from "../headless/hooks/useLatestRef.js";
import {
  MountayaElementsProvider,
  useMountayaClient,
  useMountayaMarkerIcons,
  useMountayaPaint,
  useMountayaTokens,
} from "../headless/providers/MountayaElementsProvider.js";
import type { ElementStyle } from "../rules/elementStyle.js";
import { mapContainerStyle, withEdgeInset } from "../rules/mapContainerStyle.js";
import { MapReadout } from "./MapReadout.js";
import { MapWatermark } from "./MapWatermark.js";

/**
 * The props of {@link MapView}: every option of `MountayaMapOptions` but its `container`, which the
 * component renders, with the glyph set named `markerIcons` and the map style `mapStyle`, so
 * `className` and `style` keep the DOM's meaning.
 */
export interface MapViewProps extends Omit<MountayaMapOptions, "container" | "icons" | "style"> {
  /**
   * Whether a right-click, or a long press, opens the readout of the point pressed, as the embed's
   * does: the point of interest there, an overlay's reading, the terrain's altitude, slope and
   * aspect, the coordinates with a copy button, and the zone there. A camera move, a click or
   * Escape closes it. Followed as it changes.
   *
   * @default true
   */
  readonly readout?: boolean | undefined;
  /** Called once the map is constructed and its style has loaded. */
  readonly onReady?: ((map: MountayaMap) => void) | undefined;
  /**
   * Called just before a map that reached `onReady` is destroyed, to release anything attached
   * to it.
   *
   * Paired with `onReady`: a map torn down before its style loaded was handed to nobody, so it
   * is destroyed without this being called. React StrictMode builds and tears down such a map
   * on every development mount, and an application hears of the one it keeps.
   */
  readonly onDestroy?: ((map: MountayaMap) => void) | undefined;
  /**
   * Called with each failure the map reports that no call of yours could reject: an error
   * MapLibre raised, the base map not arriving because the layers manifest could not be read or
   * lists no such `terrain`, and a switch of `terrain` or `terrainVariant` after mount that the
   * map refuses.
   *
   * Attached as the map is built, before it makes its first request, so a failure that lands
   * before `onReady` is heard. It reports and replaces nothing. A refusal of access goes to
   * `onAccessRequired` instead, and a map that cannot be built at all (no WebGL context) throws
   * to the nearest error boundary, which is React's own contract for a failure while mounting.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * Called when the API refuses one of the map's own requests with a 401, a 402 or a 403: a
   * tile, a sprite, a glyph, a style, or the layers manifest.
   *
   * The refusal carries the status and the address refused, so an application tells a sign-in
   * apart from access its agreement does not include (a 402: talk to us at
   * https://mountaya.com/en/contact/). Attached as the map is built, like `onError`, since the
   * manifest is read before the style loads and an expired session token is refused there first.
   */
  readonly onAccessRequired?: ((refusal: MountayaMapEvents["accessrequired"]) => void) | undefined;
  /**
   * The controls, panels and elements to place on the map, rendered inside its container once
   * the map is ready.
   *
   * They render under a `MountayaElementsProvider` that states this map, and this map's `client`
   * where no enclosing provider states one, so `<MapView client={client}><MapControls zoom
   * /></MapView>` needs no state and no `onReady`. Everything else is the enclosing provider's.
   * A control placed outside the map takes the map from `onReady` through a provider of its own.
   *
   * A map whose first style never loads renders none of them, so a way out of that failure (a
   * retry, another `terrain`) sits outside the map and hears of it through `onError`.
   */
  readonly children?: ReactNode;
  /**
   * A class for the container element.
   *
   * A container given a class is sized by that class: the fill described under `style` is
   * left out, since an inline declaration outranks every rule a class carries. A string that
   * names no class, empty or blank, is read as none, and the fill stays.
   */
  readonly className?: string | undefined;
  /**
   * CSS for the container element.
   *
   * `style` is the DOM's word here, not MapLibre's: the map style goes in `mapStyle`. The two
   * share a name in their own worlds and cannot share one here, and React's meaning wins because
   * this is a React component.
   *
   * @default `{ height: "100%", width: "100%" }` when neither `style` nor a `className` that
   *   names a class is passed, so the map fills its parent. Passing either one sizes the
   *   container yourself.
   */
  readonly style?: ElementStyle | undefined;
  /**
   * The client this map fetches its specifications through, and the client the children read
   * where no enclosing provider states one.
   *
   * A seed, read once as the map is built: the map reads the credential it holds at each request,
   * so a session token that rotates needs nothing here, and a map over another client is remounted
   * with a `key`.
   */
  readonly client: MountayaMapOptions["client"];
  /**
   * Overrides the credential MapLibre attaches to its own tile, sprite and glyph requests.
   *
   * Its session token is followed: the one this prop holds at each request goes out, and a render
   * that omits the prop keeps the last one. The key, the share token and the cookie flag are a
   * seed, read once as the map is built, and a map built with others is remounted with a `key`.
   *
   * @default The client's own credential, which is almost always right.
   */
  readonly credential?: MountayaMapOptions["credential"];
  /**
   * Where the camera opens, as `[longitude, latitude]`.
   *
   * A seed, read once as the map is built, as the whole opening pose is: from there the camera is
   * the reader's, and the map `onReady` hands you moves it.
   *
   * @default MapLibre's own, `[0, 0]`.
   */
  readonly center?: MountayaMapOptions["center"];
  /**
   * The zoom the camera opens at. A seed, read once as `center` is.
   *
   * @default MapLibre's own, 0.
   */
  readonly zoom?: MountayaMapOptions["zoom"];
  /**
   * The compass bearing the camera opens at, in degrees clockwise from north. A seed, read once
   * as `center` is.
   *
   * @default 0
   */
  readonly bearing?: MountayaMapOptions["bearing"];
  /**
   * The tilt the camera opens at, in degrees off vertical. A seed, read once as `center` is.
   *
   * @default 0
   */
  readonly pitch?: MountayaMapOptions["pitch"];
  /**
   * Where a device fix comes from: a native shell's, or `inertGeolocation` for a product that
   * locates nobody.
   *
   * A seed, read once as the map is built: a map served by another seam is remounted with a
   * `key`. A seam written inline is no change.
   *
   * @default The browser's own APIs.
   */
  readonly geolocation?: MountayaMapOptions["geolocation"];
  /**
   * MapLibre's own options, handed to it as written.
   *
   * A seed, read once as the map is built: a map built with others is remounted with a `key`. An
   * object written inline is no change, a callback among its members included.
   *
   * @default No option beyond the map's own.
   */
  readonly maplibre?: MountayaMapOptions["maplibre"];
  /**
   * A complete map style to start on, instead of a terrain from the layers manifest.
   *
   * A seed, read once as the map is built: a map that starts on another style is remounted with a
   * `key`, and `setStyle` on the map switches it afterwards.
   *
   * @default None: the base map is the catalogue `terrain`.
   */
  readonly mapStyle?: MountayaMapOptions["style"];
  /**
   * Overrides for what the map draws: the itinerary stroke, its casing, the layer ranks.
   *
   * It cannot be a `--mtya-*` token: MapLibre evaluates paint expressions inside its own renderer
   * against no DOM element, so a `var(--mtya-accent)` arrives as a string it cannot read. The
   * tokens theme the chrome around the canvas; this themes what is drawn in it.
   *
   * Folded per key, so `{ itinerary: { casingColor: "#f8f9fa" } }` changes the halo and leaves
   * every width stop, dash and stacking rank where they were. A seed, read once as the map is
   * built: a map painted otherwise is remounted with a `key`.
   *
   * @default The provider's `paint`.
   */
  readonly paint?: MountayaMapOptions["paint"];
  /**
   * The glyph set the markers this map draws take their glyphs from.
   *
   * A seed, read once as the map is built.
   *
   * @default The provider's `markerIcons`, so the places the map marks are drawn as the elements
   *   around it draw them.
   */
  readonly markerIcons?: IconProvider | undefined;
  /**
   * The rendition of the catalogue terrain the base map draws, as the layers manifest lists it.
   *
   * The terrain's own light or dark variant, which is the application's choice and is never read
   * off the page's colour scheme or `data-mtya-color-scheme`: a dark interface over a light base
   * map is a legitimate product. Followed after mount: a new value switches the rendition in
   * place, and a render that omits it changes nothing.
   *
   * @default "light"
   */
  readonly terrainVariant?: MountayaMapOptions["terrainVariant"];
  /**
   * The slug of the catalogue terrain the base map draws.
   *
   * Followed after mount: a new slug switches the base map in place, and a render that omits it
   * changes nothing. A slug the manifest does not list reaches `onError`.
   *
   * @default The first terrain the manifest lists.
   */
  readonly terrain?: MountayaMapOptions["terrain"];
  /**
   * The language labels are drawn in.
   *
   * Followed after mount, and a render that omits it changes nothing.
   *
   * @default The client's language, and the browser's where the client sends none.
   */
  readonly language?: MountayaMapOptions["language"];
  /**
   * The limits the camera may not leave: a zoom floor and ceiling, and a boundary.
   *
   * Followed after mount, compared by its members so an object written inline changes nothing, and
   * a render that omits it changes nothing. A boundary or a zoom window the map cannot hold throws
   * `MountayaElementsError` to the nearest error boundary, at mount as after it.
   *
   * @default None: the camera is unconstrained.
   */
  readonly constraints?: MountayaMapOptions["constraints"];
  /**
   * Whether the map's credit line is drawn in its compact form: a button at the canvas's corner
   * that opens the credits. `true` shows the credits open as the map loads and closes them once
   * the reader first drags the map; `"collapsed"` keeps them closed from the start, one press of
   * the button away; `false` draws them in full whatever the width.
   *
   * Two maps of different widths in one product show their credits alike only when this is
   * stated. A seed, read once as the map is built: a map built with another form is remounted
   * with a `key`.
   *
   * @default Compact on a canvas 640 pixels wide or less, in full on a wider one.
   */
  readonly compactAttribution?: MountayaMapOptions["compactAttribution"];
  /**
   * Replaces the transform the map derives from its client and its `credential`, for every
   * request MapLibre makes.
   *
   * Whether one is supplied at mount decides, for the map's life, whether it replaces the
   * derived transform: a transform first supplied on a later render is ignored, and a map that
   * takes one from then on is remounted with a `key`. The prop is then read at each request, so
   * a transform rebuilt when a credential rotates reaches the next tile, and a render that omits
   * it keeps the last one supplied.
   *
   * @default The transform derived from `client` and `credential`: the credential, sent to the
   *   client's tile origin alone, with the client's language.
   */
  readonly transformRequest?: MountayaMapOptions["transformRequest"];
}

/** The session token a credential carries now, its function called where it holds one. */
const sessionTokenNow = ({ sessionToken }: MapCredential): string | undefined =>
  typeof sessionToken === "function" ? sessionToken() : sessionToken;

/**
 * The options a map reads once as it is built and follows no further, by name. The camera's
 * opening pose among them: a map whose camera followed a prop would fight the reader's pan.
 */
const SEEDS = [
  "center",
  "zoom",
  "bearing",
  "pitch",
  "client",
  "credential",
  "mapStyle",
  "paint",
  "markerIcons",
  "geolocation",
  "maplibre",
  "compactAttribution",
] as const;

/**
 * What a map read of one seed as it was built. A credential's session token is followed at each
 * request, so the key, the share token and the cookie flag are what it read.
 */
const seedRead = (props: MapViewProps, name: (typeof SEEDS)[number]): unknown => {
  if (name !== "credential" || props.credential === undefined) {
    return props[name];
  }

  const { sessionToken: _followed, ...read } = props.credential;

  return read;
};

/** What a mounted map follows, as the component last handed it. */
interface Followed {
  readonly constraints: MountayaMapOptions["constraints"];
  readonly language: MountayaMapOptions["language"];
  readonly terrain: MountayaMapOptions["terrain"];
  readonly terrainVariant: MountayaMapOptions["terrainVariant"];
}

/**
 * useSeedWarning says once, in development, that a seed changed after mount, naming the first
 * that moved and the remedy. Compared by members, with any two functions alike, so a seed written
 * inline is no change, a seam or a MapLibre option holding a callback included; a render that
 * omits a seed changes nothing, as an absent optional prop removes nothing.
 */
const useSeedWarning = (props: MapViewProps): void => {
  const first = useRef(props);
  const warned = useRef(false);

  useEffect(() => {
    if (warned.current || !inDevelopment()) {
      return;
    }

    const moved = SEEDS.find(
      (name) =>
        props[name] !== undefined &&
        !sameMembers(seedRead(first.current, name), seedRead(props, name), 3, functionsAlike),
    );
    if (moved !== undefined) {
      warned.current = true;
      console.warn(
        `<MapView>: \`${moved}\` changed after the map was built, and a map reads it once. Give <MapView> a new \`key\` to build a map with the new value.`,
      );
    }
  });
};

/**
 * MapView owns one map's lifecycle: it builds a `MountayaMap` into its container once, follows
 * the few options a mounted map can change, and destroys the map as it unmounts.
 *
 * It holds no itinerary, zone or collection knowledge, and the camera is not a prop: the map is
 * an imperative object, and a camera mirrored into props ends in a loop, a user pan updating
 * state, which re-renders, which moves the camera, which fires another move event. So state
 * moves one way: `onReady` hands you the map once, and from there you drive it imperatively.
 * `terrainVariant`, `terrain`, `language` and `constraints` are followed after mount, since the
 * map never moves them on its own; every other option is a seed, read once, and a map built
 * with another one is remounted with a `key`.
 *
 * @example
 * ```tsx
 * import type { Mountaya } from "@mountaya/client";
 * import { MapControls, MapView } from "@mountaya/elements-react";
 *
 * declare const client: Mountaya;
 *
 * <MapView center={[6.86, 45.83]} client={client} zoom={12}>
 *   <MapControls compass zoom />
 * </MapView>;
 * ```
 */
export const MapView = (props: MapViewProps) => {
  const {
    onReady,
    onDestroy,
    onError,
    onAccessRequired,
    children,
    className,
    style,
    mapStyle,
    markerIcons,
    readout = true,
    ...options
  } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const providerMarkerIcons = useMountayaMarkerIcons();
  const providerPaint = useMountayaPaint();
  const tokens = useMountayaTokens();
  const enclosingClient = useMountayaClient();
  const [readyMap, setReadyMap] = useState<MountayaMap | null>(null);

  // The callbacks and the credential are read through refs written as each render commits, so
  // changing any of them cannot tear the map down. A parent re-rendering with a new inline
  // arrow or a fresh options object is the common case, and rebuilding a WebGL context on it
  // would be catastrophic rather than merely wasteful.
  const handlersRef = useLatestRef({ onAccessRequired, onDestroy, onError, onReady });

  // The tile credential override, read when MapLibre makes each request rather than seeded:
  // a session token rotated through the prop reaches the next tile. It authenticates the
  // map's own tile, sprite and glyph requests alone, so following it splits nothing.
  const credentialRef = useLatestRef(options.credential);

  // The caller's transform, read when MapLibre makes each request. MapLibre reads the function
  // it is handed once, as the map is built, so the map is handed one that calls whichever
  // transform this prop holds at the request. A render that omits the prop keeps the last one
  // supplied, since an absent optional prop removes nothing.
  const transformRef = useRef(options.transformRequest);
  const transformRequest = options.transformRequest;
  useInsertionEffect(() => {
    if (transformRequest !== undefined) {
      transformRef.current = transformRequest;
    }
  });

  const seedRef = useRef({
    ...options,
    icons: markerIcons ?? providerMarkerIcons,
    paint: options.paint ?? providerPaint ?? undefined,
    style: mapStyle,
  });
  useSeedWarning(props);

  // The map the effects below follow, and what they last handed it.
  const mapRef = useRef<MountayaMap | null>(null);
  const followedRef = useRef<Followed | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }

    const seed = seedRef.current;
    const seedCredential = seed.credential;
    const seedTransform = seed.transformRequest;
    const map = new MountayaMap({
      ...seed,
      container,
      // The key, the share token and the cookie flag are the mount's, as every seed is; the
      // session token is the prop's as it stands at each request, the mount's once the prop
      // is gone.
      ...(seedCredential === undefined
        ? {}
        : {
            credential: {
              ...seedCredential,
              sessionToken: () => sessionTokenNow(credentialRef.current ?? seedCredential),
            },
          }),
      // Named only when the caller supplied one at mount, so a map given none keeps the
      // transform it derives from its client. What MapLibre is handed calls the transform the
      // prop holds at each request, with both of MapLibre's arguments.
      ...(seedTransform === undefined
        ? {}
        : {
            transformRequest: (url: string, resourceType?: string) =>
              (transformRef.current ?? seedTransform)(url, resourceType),
          }),
    });
    mapRef.current = map;
    followedRef.current = {
      constraints: seed.constraints,
      language: seed.language,
      terrain: seed.terrain,
      terrainVariant: seed.terrainVariant,
    };

    // Attached before anything else runs. The map reads its layers manifest as it is built and
    // reports a failure of that read as soon as it answers, which is before the style loads,
    // and an event nothing listens for is not kept. `destroy()` drops both with every other
    // listener the map holds.
    map.on("error", ({ error }) => {
      handlersRef.current.onError?.(error);
    });
    map.on("accessrequired", (refusal) => {
      handlersRef.current.onAccessRequired?.(refusal);
    });

    // `released` stops a readiness that lands after the teardown from handing out a destroyed
    // map, and `delivered` stops the teardown from reporting a map nobody was handed.
    let released = false;
    let delivered = false;
    void map.whenReady().then(() => {
      if (released) {
        return;
      }

      delivered = true;
      setReadyMap(map);
      handlersRef.current.onReady?.(map);
    });

    return () => {
      released = true;
      mapRef.current = null;
      setReadyMap(null);
      if (delivered) {
        // oxlint-disable-next-line react/exhaustive-deps -- the handler of the last render is the one to call.
        handlersRef.current.onDestroy?.(map);
      }

      map.destroy();
    };
    // Constructed once, for the life of the component, around the client it was given. The
    // map reads that client's credential on every request, so a client whose session token is
    // a function carries each rotation to the map with no rebuild. A different client, key or
    // share token is a different credential, and a caller asks for a new map with a `key`,
    // not with a prop change this effect would have to guess at.
  }, [credentialRef, handlersRef]);

  // What a mounted map follows. Each is handed on only when it differs from what the map was
  // last handed, so the mount and a render that changed nothing ask for nothing.
  const constraints = useHeldOptions(options.constraints);
  const { language, terrain, terrainVariant } = options;
  useEffect(() => {
    const map = mapRef.current;
    const followed = followedRef.current;
    if (map === null || followed === null) {
      return;
    }

    const report = (caught: unknown): void => {
      handlersRef.current.onError?.(errorFrom(caught, "<MapView>: the base map could not switch."));
    };

    if (language !== undefined && language !== followed.language) {
      map.setLanguage(language);
    }
    if (constraints !== undefined && constraints !== followed.constraints) {
      map.setConstraints(constraints);
    }
    if (terrainVariant !== undefined && terrainVariant !== followed.terrainVariant) {
      map.setTerrainVariant(terrainVariant).catch(report);
    }
    if (terrain !== undefined && terrain !== followed.terrain) {
      map.setTerrain(terrain).catch(report);
    }

    followedRef.current = {
      constraints: constraints ?? followed.constraints,
      language: language ?? followed.language,
      terrain: terrain ?? followed.terrain,
      terrainVariant: terrainVariant ?? followed.terrainVariant,
    };
  }, [constraints, handlersRef, language, terrain, terrainVariant]);

  // The fill is the size of a container nobody sized, and a class or a style is the caller
  // sizing it: the one rule both map views keep. The children render in the container, where
  // a control is placed against the map itself, under a provider that states the map. The
  // watermark renders there too, whatever the children, since no host turns it off.
  return (
    <div
      className={className}
      data-mtya-map=""
      ref={containerRef}
      style={withEdgeInset(mapContainerStyle(className, style), tokens)}
    >
      {readyMap === null ? null : (
        <MountayaElementsProvider
          client={enclosingClient === null ? options.client : undefined}
          map={readyMap}
        >
          {children}
          {readout ? <MapReadout client={options.client} map={readyMap} /> : null}
          <MapWatermark client={options.client} map={readyMap} />
        </MountayaElementsProvider>
      )}
    </div>
  );
};
