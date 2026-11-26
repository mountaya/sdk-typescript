import { type ReactNode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { z } from "zod";

import { Mountaya } from "@mountaya/client";
import { ITINERARY_LINE_SOURCE_LAYER, type MountayaMap } from "@mountaya/elements";
import { embedFitPadding } from "@mountaya/elements/profile";
import { useMountayaMap } from "@mountaya/elements-react";
import {
  createUiStore,
  embedConfigSchema,
  embedUiBaseline,
  ITINERARY_FIT_MAX_ZOOM,
} from "@mountaya/studio";
import { MountayaStudioHost, MountayaStudioViewer } from "@mountaya/studio-react";
import { useStudioDispatch } from "@mountaya/studio-react/headless";

import "@mountaya/studio-react/styles.css";

import { vectorTileDataUrl } from "../vectorTile";
import {
  canvasPointWhere,
  emptyOverlay,
  json,
  layersDrawnFrom,
  locales,
  nextFrame,
  ORGANIZATION_LOOKUP_PATH,
  organization,
  STYLE_URL,
  tileLine,
} from "./scene";
import type {
  StudioViewerHarness,
  ViewerBounds,
  ViewerCamera,
  ViewerCameraReport,
  ViewerItineraryId,
  ViewerMissingItineraryId,
  ViewerMountOptions,
  ViewerReadyEvent,
  ViewerSelection,
} from "./window";

/**
 * The harness mounts the published viewer the way a share page or an iframe mounts it: a
 * `MountayaStudioViewer` inside a `MountayaStudioHost`, a real MapLibre map under it, and a
 * client whose `fetch` answers from this page.
 *
 * Every suite beside the viewer replaces the canvas or the client. `MountayaStudioViewer.test.tsx`
 * stubs `EditorMapView` and the constraints hook, and the framing engine's own suite hands it a
 * map double, so two things are decided nowhere but here: what MapLibre does with the pan lock
 * the viewer applies, and how many times a real map's renders settle a content switch. Both
 * depend on the renderer's own rules (a lock narrower than the canvas makes it zoom in, and an
 * idle map settles every wait at once), which a double restates rather than runs.
 *
 * No network. The API is the client's `fetch` option, answered below. The base style is an
 * inline document behind a `data:` URL, and every tile the map asks for is rewritten to an
 * empty one, so each source loads and the map reaches idle, which is what a settle waits on.
 */

/** The renderer under the facade, typed through it so this file imports no second copy. */
type HarnessMap = MountayaMap["raw"];

/** A position as GeoJSON writes it. */
type Position = GeoJSON.Position;

/** The origin the viewer's tiles are asked from, which the transform below claims. */
const TILES_ORIGIN = "https://tiles.mountaya.com";

/** A vector tile with nothing in it: a source that loads and draws no feature. */
const EMPTY_TILE_URL = "data:application/x-protobuf;base64,";

/** The routes the API answers for, each a line whose extent has the shape its name says. */
const routes: Readonly<Record<ViewerItineraryId, readonly Position[]>> = {
  compact: [
    [6.8, 45.85],
    [6.95, 45.95],
    [6.9, 45.8],
  ],
  "east-west": [
    [6.7, 45.9],
    [6.9, 45.92],
    [7.1, 45.9],
  ],
  "north-south": [
    [6.86, 45.7],
    [6.88, 45.9],
    [6.86, 46.05],
  ],
  // A few hundred metres, so a fit to its bare extent runs into the fit's zoom ceiling.
  short: [
    [6.865, 45.832],
    [6.869, 45.8335],
  ],
};

/** The ids the API holds no itinerary for. */
const MISSING_ITINERARY_IDS: readonly ViewerMissingItineraryId[] = ["missing", "missing-too"];

/** isMissing reports whether an id off the wire is one the scene models as gone. */
const isMissing = (id: string | undefined): boolean =>
  MISSING_ITINERARY_IDS.some((missing) => missing === id);

/** isRoute narrows an id off the wire to one the harness has a route for. */
const isRoute = (id: string): id is ViewerItineraryId => Object.hasOwn(routes, id);

/** extentOf is a route's `[west, south, east, north]` extent. */
const extentOf = (id: ViewerItineraryId): ViewerBounds => {
  const longitudes = routes[id].map((position) => position[0] ?? 0);
  const latitudes = routes[id].map((position) => position[1] ?? 0);

  return [
    Math.min(...longitudes),
    Math.min(...latitudes),
    Math.max(...longitudes),
    Math.max(...latitudes),
  ];
};

/** A position in any of the forms the renderer states one in. */
type RendererPosition = NonNullable<ReturnType<HarnessMap["cameraForBounds"]>>["center"];

/** positionOf reads a `[longitude, latitude]` pair off a renderer position, or null for none. */
const positionOf = (position: RendererPosition): [number, number] | null => {
  if (position === undefined) {
    return null;
  }

  if (Array.isArray(position)) {
    return [position[0], position[1]];
  }

  return ["lng" in position ? position.lng : position.lon, position.lat];
};

/** The instant every record in the fixtures was written at, as the wire states one. */
const WRITTEN_AT = "2026-06-01T08:00:00Z";

/**
 * The layers manifest, as `GET /v1/tile-layers` answers it: one terrain, no overlay.
 *
 * It states no `elevation`, which the contract always does, and that is the scene's one
 * departure from it: with a relief raster named the map asks for terrain tiles and bakes them
 * into the camera, and the framing under test is the flat one.
 */
const manifest = {
  itineraries: emptyOverlay("itineraries"),
  overlays: [],
  terrains: [
    {
      id: "terrain-topo",
      locales,
      slug: "topo",
      variants: {
        dark: { style: { url: STYLE_URL }, tiles: { size: 512, url: "" } },
        light: { style: { url: STYLE_URL }, tiles: { size: 512, url: "" } },
      },
    },
  ],
  zones: emptyOverlay("zones"),
};

/** One itinerary's detail, as `GET /v1/itineraries/{id}` answers it: a single drawn segment. */
const itineraryDetail = (id: ViewerItineraryId) => ({
  activity_id: "activity-hiking",
  ascent: null,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: WRITTEN_AT,
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id,
  is_private: false,
  is_verified: false,
  name: id,
  organization_id: null,
  published_at: WRITTEN_AT,
  revision: 1,
  etag: '"d1"',
  segments: [
    {
      altitude_max: null,
      altitude_min: null,
      ascent: null,
      color: null,
      created_at: WRITTEN_AT,
      created_by: { id: "user-1" },
      descent: null,
      description: null,
      distance: null,
      duration: null,
      geojson: { coordinates: routes[id], type: "LineString" },
      gradient_max: null,
      gradient_min: null,
      group_id: null,
      id: `${id}-segment`,
      itinerary_id: id,
      mode: "linestring",
      name: "Segment",
      position: 0,
      revision: 1,
      slope_info: null,
      speed: null,
      speed_info: null,
      start_at: null,
      steps: null,
      surface_info: null,
      trail_difficulty_info: null,
      way_type_info: null,
    },
  ],
  status: "published",
  updated_at: WRITTEN_AT,
  waypoints: [],
});

/**
 * One itinerary's tile specification, as `GET /v1/itineraries/{id}/specification` answers it: a
 * vector source keyed by the itinerary, drawn by one line layer.
 */
const itinerarySpecification = (id: ViewerItineraryId) => ({
  sources: [
    {
      id,
      layers: [
        {
          id: "lines",
          key: "lines",
          layout: null,
          paint: { "line-color": "#1c7ed6", "line-width": 4 },
          source_layer: ITINERARY_LINE_SOURCE_LAYER,
          type: "line",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
      tiles: [`${TILES_ORIGIN}/v1/itineraries/${id}/{z}/{x}/{y}`],
      type: "vector",
      zoom_max: 14,
      zoom_min: 0,
    },
  ],
});

/**
 * A tile of an itinerary as the Tile API writes one: a line in the itinerary's line layer that
 * states its segment and its itinerary as attributes, and no feature id.
 */
const drawnTileUrl = (id: string): string =>
  vectorTileDataUrl([
    {
      features: [
        {
          positions: tileLine,
          properties: { itinerary_id: id, segment_id: `${id}-segment` },
          type: "line",
        },
      ],
      name: ITINERARY_LINE_SOURCE_LAYER,
    },
  ]);

/** The itinerary a tile address of the Tile API names, or undefined for any other address. */
const itineraryOfTile = (url: string): string | undefined =>
  /\/v1\/itineraries\/([^/]+)\/\d+\/\d+\/\d+$/.exec(url)?.[1];

/** How far apart the canvas points a search for the line tries are, in CSS pixels. */
const LINE_SEARCH_STEP = 8;

/** notFound is the API's answer for a resource it does not hold. */
const notFound = (): Response =>
  json({ errors: [{ code: "not_found", detail: "No such resource.", status: 404 }] }, 404);

/** after resolves once `milliseconds` have passed. */
const after = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

/** How long a wait on the viewer may take before the harness answers with what it has. */
const SETTLE_TIMEOUT_MS = 15_000;

/**
 * How many consecutive quiet frames end a wait. A settle that is on its way waits on the map's
 * next render, which an idle map answers within a frame or two, so half a second of frames with
 * nothing moving, nothing loading and no new ready event is a map that has said all it will.
 */
const QUIET_FRAMES = 30;

/** The custom property the frame states its height in, which the viewer's root reads. */
const FRAME_HEIGHT_PROPERTY = "--viewer-frame-height";

/** sizeFrame gives the frame, and through it the viewer and its canvas, a size in CSS pixels. */
const sizeFrame = (frame: HTMLElement, canvas: { height: number; width: number }): void => {
  frame.style.width = `${canvas.width}px`;
  frame.style.height = `${canvas.height}px`;
  frame.style.setProperty(FRAME_HEIGHT_PROPERTY, `${canvas.height}px`);
};

/** What a mounted viewer hands back to the harness: its map, and a way onto its tool bus. */
interface ViewerHandles {
  map: MountayaMap | null;
  setContent: ((itineraryId: string) => Promise<unknown>) | null;
}

/**
 * Probe reads the viewer's own context and hands it to the harness.
 *
 * Mounted through the viewer's `modals` slot, which renders inside the viewer's element
 * provider, so the map it reads is the viewer's and the dispatch it takes is the host's bus: the
 * same two things a host's own modal would reach.
 */
const Probe = ({ handles }: { handles: ViewerHandles }): ReactNode => {
  const map = useMountayaMap();
  const { dispatch } = useStudioDispatch();

  useEffect(() => {
    handles.map = map;
    handles.setContent = (itineraryId) => dispatch("studio.embed.setContent", { itineraryId });

    return () => {
      handles.map = null;
      handles.setContent = null;
    };
  }, [dispatch, handles, map]);

  return null;
};

class StudioViewerHarnessImpl implements StudioViewerHarness {
  private root: Root | null = null;
  private handles: ViewerHandles = { map: null, setContent: null };
  private ready: ViewerReadyEvent[] = [];
  private store: ReturnType<typeof createUiStore> | null = null;
  private refused: string[] = [];
  /** How long the API holds an itinerary's detail before it answers, in milliseconds. */
  private detailHoldMs = 0;

  /**
   * The API, as the client's `fetch`: the manifest, the activity catalogue, the organization the
   * key belongs to, an itinerary's detail and its tile specification, and the 404 both answer for
   * a missing itinerary. Anything else is answered 404 and kept, so a spec can assert the viewer
   * asked for nothing the scene does not model. A detail is held for as long as
   * {@link holdItineraryDetails} last said.
   */
  private readonly api: typeof fetch = async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);

    if (pathname === "/v1/tile-layers") {
      return json({ data: manifest });
    }

    // The activity catalogue, which the viewer's controls read and this scene offers none of.
    if (pathname === "/v1/activities") {
      return json({ data: [] });
    }

    // The organization the map's watermark is drawn from.
    if (pathname === ORGANIZATION_LOOKUP_PATH) {
      return json({ data: organization });
    }

    const specification = /^\/v1\/itineraries\/([^/]+)\/specification$/.exec(pathname)?.[1];
    if (specification !== undefined && isRoute(specification)) {
      return json({ data: itinerarySpecification(specification) });
    }

    const detail = /^\/v1\/itineraries\/([^/]+)$/.exec(pathname)?.[1];
    if (detail !== undefined && isRoute(detail)) {
      if (this.detailHoldMs > 0) {
        await after(this.detailHoldMs);
      }

      return json({ data: itineraryDetail(detail) });
    }

    // An itinerary the scene models as gone: a 404 it expects, so it is not kept as refused.
    if (isMissing(specification) || isMissing(detail)) {
      return notFound();
    }

    this.refused.push(pathname);

    return notFound();
  };

  holdItineraryDetails(milliseconds: number): Promise<void> {
    this.detailHoldMs = milliseconds;

    return Promise.resolve();
  }

  async mount(options: ViewerMountOptions): Promise<void> {
    await this.unmount();

    const frame = document.getElementById("frame");
    const container = document.getElementById("root");
    if (!frame || !container) {
      throw new Error("studioViewerHarness: the page has no #frame and #root to mount into");
    }

    sizeFrame(frame, options.canvas);

    // A publisher's own view is on the address bar before the map is built, which is the only
    // moment the map reads it.
    if (options.publisherView !== undefined) {
      window.location.hash = `view=${options.publisherView}`;
    }

    const handles: ViewerHandles = { map: null, setContent: null };
    const ready: ViewerReadyEvent[] = [];
    this.handles = handles;
    this.ready = ready;
    this.refused = [];

    // A viewer's session: the token the integrator's server minted for `studio-embedded` without
    // `user_id`, the surface every studio host runs on. Its payload, `{"surface":"studio-embedded"}`,
    // is what the host reads.
    const client = new Mountaya({
      credential: {
        publishableKey: "pk_test_viewer",
        sessionToken: "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIn0.test-viewer",
      },
      fetch: this.api,
    });
    const store = createUiStore(embedUiBaseline);
    this.store = store;
    const drawn = options.tiles === "drawn";

    const root = createRoot(container);
    this.root = root;
    root.render(
      <MountayaStudioHost client={client} data={{ capabilities: ["embedding"], store }}>
        <MountayaStudioViewer
          embedConfig={embedConfigSchema.parse({
            activity: null,
            collectionId: null,
            embedded: true,
            enrichments: [],
            itineraryId: options.itineraryId,
            overlay: null,
            preferredLanguage: "en",
            preferredTheme: "light",
            preferredUnitLength: "metric",
            preferredUnitPace: "per-time",
            preferredUnitSlope: "degrees",
            preferredUnitTemperature: "celsius",
            // No tint: the line keeps the itinerary's own colours.
            segmentsColor: "",
            terrain: "topo",
            terrainVariant: "light",
            // Every control off: the subject is the camera and the ready event, and a control
            // is one more thing between a failure and its cause.
            withAccessRestrictions: true,
            withCollectionItineraries: null,
            withCollectionZones: null,
            withDirectionsControl: false,
            withDownloadControl: false,
            withNavigationControl: false,
            withOverlays: [],
            withOverlaysControl: false,
            withPreferencesControl: false,
            withProfileAnalysis: false,
            withProfileCharacteristics: false,
            withProfileElevation: false,
            withProfilePaceControl: false,
            withStreetviewControl: false,
            withTerrains: [],
            // Held to the schema's input, so a key the schema no longer reads fails to compile
            // rather than being dropped by the parse in silence.
          } satisfies z.input<typeof embedConfigSchema>)}
          mapClient={client}
          modals={<Probe handles={handles} />}
          onReady={(payload) => {
            ready.push({
              bounds: payload.bounds,
              error: payload.error,
              itineraryId: payload.itineraryId,
              terrain: payload.terrain,
            });
          }}
          // The frame is the iframe. The viewer's own default fills the viewport, and a
          // percentage would resolve against the host's wrappers, so the height is the frame's,
          // read off the property `sizeFrame` writes so a resize needs no render.
          style={{ height: `var(${FRAME_HEIGHT_PROPERTY})` }}
          // Every tile is answered here, with an empty one unless the case asked for drawn
          // tiles: the map never leaves the page, each source loads, and the map reaches idle.
          transformRequest={(url) => {
            if (!url.startsWith(TILES_ORIGIN)) {
              return undefined;
            }

            const itineraryId = drawn ? itineraryOfTile(url) : undefined;

            return { url: itineraryId === undefined ? EMPTY_TILE_URL : drawnTileUrl(itineraryId) };
          }}
          zoomRange={options.zoomRange ?? {}}
        />
      </MountayaStudioHost>,
    );

    await nextFrame();
  }

  linePoint(): Promise<[number, number] | null> {
    const map = this.requireMap();
    const layers = layersDrawnFrom(map, ITINERARY_LINE_SOURCE_LAYER, "line");

    return Promise.resolve(
      canvasPointWhere(
        map,
        LINE_SEARCH_STEP,
        (point) => map.queryRenderedFeatures(point, { layers }).length > 0,
      ),
    );
  }

  async panLocked(): Promise<boolean> {
    const deadline = performance.now() + SETTLE_TIMEOUT_MS;

    while (performance.now() < deadline) {
      if ((this.handles.map?.raw.getMaxBounds() ?? null) !== null) {
        return true;
      }

      await nextFrame();
    }

    return false;
  }

  async readCamera(itineraryId: ViewerItineraryId): Promise<ViewerCameraReport> {
    const map = this.requireMap();
    const center = map.getCenter();
    const view = map.getBounds();
    const maxBounds = map.getMaxBounds();

    // The framing the viewer fits to, asked of the renderer the way the viewer asks it: the
    // itinerary's extent, the padding of an embed that docks no profile, and the fit's zoom
    // ceiling. `cameraForBounds` reads no constraint, so this is the camera a fit lands on with
    // nothing in its way.
    const fitted = map.cameraForBounds(extentOf(itineraryId), {
      maxZoom: ITINERARY_FIT_MAX_ZOOM,
      padding: embedFitPadding({
        showAnalysis: false,
        showCharacteristics: false,
        showElevation: false,
      }),
    });
    const fittedCenter = positionOf(fitted?.center);
    const framing: ViewerCamera | null =
      fitted?.zoom === undefined || fittedCenter === null
        ? null
        : { center: fittedCenter, zoom: fitted.zoom };

    return {
      camera: { center: [center.lng, center.lat], zoom: map.getZoom() },
      canvas: { height: map.getCanvas().clientHeight, width: map.getCanvas().clientWidth },
      framing,
      maxBounds:
        maxBounds === null
          ? null
          : [maxBounds.getWest(), maxBounds.getSouth(), maxBounds.getEast(), maxBounds.getNorth()],
      view: [view.getWest(), view.getSouth(), view.getEast(), view.getNorth()],
    };
  }

  async resize(canvas: { height: number; width: number }): Promise<void> {
    const frame = document.getElementById("frame");
    if (!frame) {
      throw new Error("studioViewerHarness: the page has no #frame to resize");
    }

    sizeFrame(frame, canvas);
    await nextFrame();
  }

  async resizeEachFrame(
    canvases: Array<{ height: number; width: number } | null>,
  ): Promise<number> {
    const frame = document.getElementById("frame");
    if (!frame) {
      throw new Error("studioViewerHarness: the page has no #frame to resize");
    }

    // The number of ready events posted by the start of the second frame, read as it begins.
    let frames = 0;
    let postedAfterFirstFrame = this.ready.length;
    const frameBegan = async (): Promise<void> => {
      await nextFrame();
      frames += 1;
      if (frames === 2) {
        postedAfterFirstFrame = this.ready.length;
      }
    };

    for (const canvas of canvases) {
      // Asked for while the frame before is still running its callbacks, so this one runs ahead
      // of any callback the viewer or its map asks for from that frame's resize observers.
      await frameBegan();
      if (canvas !== null) {
        sizeFrame(frame, canvas);
      }
    }

    await frameBegan();

    // With no size to set, the one frame waited for above is the first: nothing came after it.
    return frames < 2 ? this.ready.length : postedAfterFirstFrame;
  }

  readyEvents(): Promise<ViewerReadyEvent[]> {
    return Promise.resolve([...this.ready]);
  }

  refusedRequests(): Promise<string[]> {
    return Promise.resolve([...this.refused]);
  }

  selection(): Promise<ViewerSelection> {
    const selection = this.store?.getState().selection ?? null;

    return Promise.resolve({
      cursor: this.handles.map?.raw.getCanvas().style.cursor ?? "",
      selected: selection === null ? null : { id: selection.id, kind: selection.kind },
    });
  }

  async setItinerary(itineraryId: ViewerItineraryId | ViewerMissingItineraryId): Promise<void> {
    const { setContent } = this.handles;
    if (setContent === null) {
      throw new Error("studioViewerHarness: the viewer has not mounted; call mount() first");
    }

    await setContent(itineraryId);
  }

  async setShown(shown: boolean): Promise<void> {
    const frame = document.getElementById("frame");
    if (!frame) {
      throw new Error("studioViewerHarness: the page has no #frame to show");
    }

    frame.style.display = shown ? "" : "none";
    await nextFrame();
  }

  async settled(count: number): Promise<ViewerReadyEvent[]> {
    const deadline = performance.now() + SETTLE_TIMEOUT_MS;
    let quiet = 0;
    let seen = -1;

    while (performance.now() < deadline && quiet < QUIET_FRAMES) {
      await nextFrame();

      const map = this.handles.map?.raw;
      // Loaded and at rest: every source has answered and no camera move is under way.
      const idle = map?.loaded() === true && !map.isMoving();
      const still = this.ready.length >= count && this.ready.length === seen && idle;
      seen = this.ready.length;
      quiet = still ? quiet + 1 : 0;
    }

    return [...this.ready];
  }

  async unmount(): Promise<void> {
    const frame = document.getElementById("frame");
    if (frame) {
      frame.style.display = "";
    }

    this.root?.unmount();
    this.root = null;
    this.handles = { map: null, setContent: null };
    // The map writes its camera to `#view` as it moves, and the next mount would read that back
    // as a publisher's own view.
    window.history.replaceState(null, "", window.location.pathname);
    await nextFrame();
  }

  /** requireMap hands back the mounted map's renderer, or says there is none yet. */
  private requireMap(): HarnessMap {
    const map = this.handles.map;
    if (map === null) {
      throw new Error("studioViewerHarness: no map yet; wait for settled() first");
    }

    return map.raw;
  }
}

window.studioViewerHarness = new StudioViewerHarnessImpl();
