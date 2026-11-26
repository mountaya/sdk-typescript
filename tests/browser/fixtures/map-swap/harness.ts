import type { AddLayerObject, StyleSpecification } from "maplibre-gl";

import { Mountaya } from "@mountaya/client";
import {
  type CameraConstraints,
  LayerRank,
  type MapLibreOptions,
  MountayaElementsError,
  MountayaMap,
} from "@mountaya/elements";
import { MapLibreClient } from "@mountaya/elements/editor";

import "@mountaya/elements/styles.css";

import { type PaintSample, sampleCenterOnRender } from "../canvasSample";

/** One error the facade's `error` listeners heard, as plain data a spec reads. */
interface SwapFailure {
  /** The name of what the error carries as its cause, or `null` when it carries none. */
  cause: string | null;
  /** Whether the error is of the package's own family. */
  family: boolean;
  message: string;
}

/** What a case states about the map {@link SwapProbe.buildWith} builds. */
interface SwapBuildOptions {
  center?: [number, number];
  constraints?: CameraConstraints;
  /** Options of MapLibre itself, laid over the ones every map of this page is built with. */
  maplibre?: MapLibreOptions;
  /**
   * Whether the map is handed a credential that holds nothing, in place of the client's: no key,
   * no token and no cookie flag, so every request it claims is made as nobody.
   */
  noCredential?: boolean;
  /**
   * Whether the map keeps the credit line it builds for itself, which every other case turns off
   * so the canvas it samples is the map's alone.
   */
  ownCredits?: boolean;
  /** A publishable key the client authenticates with, in place of the browser's own session. */
  publishableKey?: string;
  /**
   * MapLibre's `refreshExpiredTiles`, which decides how a raster tile is loaded: through `fetch`
   * when it is on, as MapLibre builds a map, and through an image element when it is off.
   */
  refreshExpiredTiles?: boolean;
  style?: StyleSpecification | string;
  zoom?: number;
}

/**
 * The page a base-map switch is driven on: a real MountayaMap over a real canvas. The spec
 * serves every style document, the layers manifest and every read of the client itself, so it
 * decides what each one answers and when it lands.
 */
interface SwapProbe {
  /** Adds a layer of the caller's own through the facade, at the rank a POI is drawn at. */
  addOwnLayer: (layer: AddLayerObject) => void;
  /** Builds the map over a style document and resolves once it can take sources and layers. */
  build: (style: StyleSpecification) => Promise<void>;
  /** Builds the map with no style, so it reads the manifest and shows its first terrain. */
  buildOnManifest: () => void;
  /** Builds the map over a style and hands it over at once, loaded or not. */
  buildNow: (style: StyleSpecification | string) => void;
  /**
   * Builds the map from what a case states and hands it over at once, loaded or not. A refusal
   * of the constructor is answered as its failure, with no map built.
   */
  buildWith: (options: SwapBuildOptions) => SwapFailure | null;
  /**
   * Runs a call against the editor's client over the map, built on the first call, and answers
   * the failure it throws, or `null` when it throws none.
   */
  editorThrownBy: (call: (client: MapLibreClient) => void) => SwapFailure | null;
  /** Every error the facade's `error` listeners heard, in order. */
  failures: SwapFailure[];
  /**
   * What the facade's `styleload`, `accessrequired` and `error` listeners heard, in order. A
   * refusal of access reads `accessrequired <status> <url>`.
   */
  heard: string[];
  map: MountayaMap | undefined;
  /** Reads the centre pixel of the canvas inside the next frame the map draws. */
  sampleCenter: () => Promise<PaintSample>;
  /** Runs a call and answers the failure it throws, or `null` when it throws none. */
  thrownBy: (call: (map: MountayaMap) => void) => SwapFailure | null;
}

declare global {
  interface Window {
    swapProbe: SwapProbe;
  }
}

const ORIGIN = window.location.origin;

/** A client whose every read stays on the page's own origin, where the spec answers it. */
const client = (publishableKey?: string): Mountaya =>
  new Mountaya({
    baseUrls: { data: `${ORIGIN}/data`, rest: `${ORIGIN}/api`, tiles: `${ORIGIN}/tiles` },
    credential: publishableKey === undefined ? { cookie: true } : { publishableKey },
  });

/** Names a cause: the type of an event, the name of an error, and the type of anything else. */
const causeOf = (cause: unknown): string => {
  if (cause instanceof Event) {
    return cause.type;
  }

  return cause instanceof Error ? cause.name : typeof cause;
};

/** Writes what a call threw or a listener heard as the plain data a spec reads. */
const failureOf = (error: unknown): SwapFailure => ({
  cause: error instanceof Error && error.cause !== undefined ? causeOf(error.cause) : null,
  family: error instanceof MountayaElementsError,
  message: error instanceof Error ? error.message : String(error),
});

/**
 * Builds a map over the page's one container and records what it reports. A bearing and a pitch
 * are left out, so every case here runs on the camera a map with neither is built with.
 */
const construct = (options: SwapBuildOptions): MountayaMap => {
  const { maplibre, noCredential, ownCredits, publishableKey, refreshExpiredTiles, ...view } =
    options;
  const map = new MountayaMap({
    client: client(publishableKey),
    container: "map",
    ...(noCredential === true ? { credential: {} } : {}),
    maplibre: {
      ...(ownCredits === true ? {} : { attributionControl: false }),
      fadeDuration: 0,
      ...(refreshExpiredTiles === undefined ? {} : { refreshExpiredTiles }),
      ...maplibre,
    },
    ...view,
  });
  map.on("styleload", () => probe.heard.push("styleload"));
  map.on("accessrequired", ({ status, url }) => {
    probe.heard.push(`accessrequired ${status} ${url}`);
  });
  map.on("error", ({ error }) => {
    probe.heard.push(`error: ${error.message}`);
    probe.failures.push(failureOf(error));
  });
  probe.map = map;

  return map;
};

/** The editor's client over the page's map, once a case has asked for one. */
let editor: MapLibreClient | undefined;

const probe: SwapProbe = {
  addOwnLayer: (layer) => {
    probe.map?.addLayer(layer, LayerRank.POI);
  },
  build: async (style) => {
    await construct({ style }).whenReady();
  },
  buildNow: (style) => {
    construct({ style });
  },
  buildOnManifest: () => {
    construct({ center: [6.89, 45.86], zoom: 11 });
  },
  buildWith: (options) => {
    try {
      construct(options);

      return null;
    } catch (error) {
      return failureOf(error);
    }
  },
  editorThrownBy: (call) => {
    const map = probe.map;
    if (map === undefined) {
      return { cause: null, family: false, message: "no map is built" };
    }

    editor ??= new MapLibreClient(map);
    try {
      call(editor);

      return null;
    } catch (error) {
      return failureOf(error);
    }
  },
  failures: [],
  heard: [],
  map: undefined,
  sampleCenter: () => {
    const map = probe.map;

    return map === undefined
      ? Promise.resolve({ painted: false, pixel: [0, 0, 0, 0] })
      : sampleCenterOnRender(map.raw);
  },
  thrownBy: (call) => {
    const map = probe.map;
    if (map === undefined) {
      return { cause: null, family: false, message: "no map is built" };
    }

    try {
      call(map);

      return null;
    } catch (error) {
      return failureOf(error);
    }
  },
};

window.swapProbe = probe;
