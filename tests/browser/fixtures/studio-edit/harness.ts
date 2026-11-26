import type { GeoJSONSource } from "maplibre-gl";

import type { TileSchema } from "@mountaya/client";
import {
  DEGREES_PER_TURN,
  EDIT_CROSS_CURSOR,
  maplibregl,
  waypointIconImageId,
} from "@mountaya/elements";
import type {
  ItineraryPreviewRender,
  SearchHighlight,
  SegmentEditOptions,
  SegmentRoute,
} from "@mountaya/elements/editor";

import "@mountaya/elements/styles.css";

// A harness is no host: the engines' parts it drives are read from their source modules, which
// the package does not publish.
import { ScreenSpaceSnapIndex } from "../../../../packages/elements/src/draw/engines/snapIndex.js";
import {
  type SnapMap,
  snapToActiveSegments,
} from "../../../../packages/elements/src/draw/rules/snap.js";
import { snapCameraKey } from "../../../../packages/elements/src/draw/rules/snapCameraKey.js";
import { MapLockGuard } from "../../../../packages/elements/src/editor/engines/mapLockGuard.js";
import { sampleCenterOnRender, sampleCoverageOnRender } from "../canvasSample";
import { unresolvedReferences, walkSymbolIcons } from "../spriteNet";
import { createTestMap, type TestMap } from "../testMap";

// The harness speaks in GeoJSON positions through the global GeoJSON namespace
// (@types/geojson, transitively present), matching how the rest of the fixture
// types its inline geometry without a direct geojson import.
type Position = GeoJSON.Position;

import type {
  AddWaypointReport,
  AnimatedSurface,
  ContextLossEditReport,
  ContextLossSwitchReport,
  DirectionsRenderReport,
  DrawPaintReport,
  EditEmphasisReport,
  EngineMode,
  HoverHitTestReport,
  MotionReport,
  MountReport,
  OverlayFamily,
  OverlayReplayReport,
  PinnedDrawReport,
  PinnedDrawSide,
  SearchHighlightReport,
  SearchHighlightVariant,
  SegmentClickArmReport,
  SegmentClickReport,
  SnapAgreementReport,
  SnapAgreementRow,
  SplitPickReport,
  SpriteNetReport,
  StudioEditHarness,
  StyleReplayReport,
  SupersededRouteReport,
  WaypointArmReport,
  WaypointDropReport,
  ZoneAstrideArmReport,
  ZoneAstrideReport,
} from "./window";

// The harness imports neither maplibre-gl, terra-draw nor the directions surface directly. The
// raw map type flows through the createTestMap seam and the edit itself is driven through the
// production MapLibreClient, so every one of them is reached the way the studio reaches it,
// and a second copy of any cannot arrive through this file.
type HarnessMap = TestMap["map"];
type HarnessClient = TestMap["client"];
type HarnessStyle = Parameters<typeof createTestMap>[1];

/**
 * The studio-edit harness mounts the production MapLibreClient over a controlled,
 * fully-offline scene and drives its segment-edit surface against the real
 * terra-draw runtime, the real directions SDK, and a true WebGL context. It proves
 * the behaviours a Node fake cannot reach (the directions SDK attaching and
 * rendering the routed line and draggable waypoints from a seeded segment, the
 * SDK's click-to-add placing a first waypoint, TerraDraw rendering a freehand line,
 * the dual-render exclusion filter landing on a real tile layer, and a clean
 * teardown leaving no orphan layers) through the same MapClient commands the tool
 * bus issues, for BOTH engines. No tile network: the base style is a solid
 * background and the itinerary source's tiles are never fetched, so the only thing
 * touching the style is the edit. The directions routing is the injected routeFn
 * (a fixture routed line), so no routing network is touched either.
 */

// The id prefix the directions SDK namespaces its layers + source with, so the
// teardown assertion can count exactly the SDK's rendered layers and confirm they
// are gone after the edit ends.
const DIRECTIONS_PREFIX = "maplibre-gl-directions";
// The source the SDK feeds every editable feature into (waypoints, snappoints,
// routelines). A present-but-empty routeline layer draws no route, so the count is sampled
// from the GeoJSON source's FeatureCollection rather than the layer's render output (which a
// headless canvas would only paint after the next animation frame).
const DIRECTIONS_SOURCE = "maplibre-gl-directions";
// The routed-line + waypoint layer ids the SDK draws, asserted present after a seed.
const DIRECTIONS_ROUTELINE_LAYER = "maplibre-gl-directions-routeline";
const DIRECTIONS_WAYPOINT_LAYER = "maplibre-gl-directions-waypoint";
// The id prefix TerraDraw namespaces its layers + sources with.
const TERRADRAW_PREFIX = "td-edit";
// The prefixes the zone and boundary authoring engines namespace under. Each engine names its
// own, so a single `td-` prefix here would count a neighbour's layers and report a leak that
// belonged to someone else.
const ZONE_TERRADRAW_PREFIX = "td-zone";
const BOUNDARY_TERRADRAW_PREFIX = "td-boundary";

// The level colour a zone draft paints in. Fully saturated and unlike the base style's dark
// blue, so the centre pixel says which of the two it read.
const ZONE_DRAFT_COLOR = "#ff2d55";
// And the boundary box's, distinct again for the same reason.
const BOUNDARY_DRAFT_COLOR = "#20c997";

/**
 * A polygon spanning the visible world, so whatever an engine draws from it covers the canvas
 * centre and its fill IS the sampled pixel.
 *
 * Every zone mode draws a Polygon (the parametric ones, circle, sector and sensor, are built into
 * one by `@mountaya/elements`'s own geometry rules before they reach the engine), so one shape
 * serves the whole table and what differs per mode is the draw mode the engine armed under it.
 */
const worldDraft: GeoJSON.Polygon = {
  coordinates: [
    [
      [-179, -85],
      [179, -85],
      [179, 85],
      [-179, 85],
      [-179, -85],
    ],
  ],
  type: "Polygon",
};

/**
 * The shape a programmatic reshape then applies over the seed: the same extent pulled in, so
 * it still covers the centre and is plainly not the seed.
 *
 * A reshape is a real case rather than test scaffolding: it is what an undo, a redo, and a
 * parametric rebuild after a radius change all land as, and `applyZoneDraft` is documented as
 * replacing a feature that already exists. Seeding first and applying second is therefore the
 * order a real edit runs in, and applying to an unseeded engine is a throw rather than a create.
 */
const reshapedDraft: GeoJSON.Polygon = {
  coordinates: [
    [
      [-120, -60],
      [120, -60],
      [120, 60],
      [-120, 60],
      [-120, -60],
    ],
  ],
  type: "Polygon",
};

/**
 * A zone astride the antimeridian, as the studio's builders answer one: a single continuous
 * ring whose longitudes run past 180, never a ring cut at the line or wrapped position by
 * position.
 */
const astrideDraft: GeoJSON.Polygon = {
  coordinates: [
    [
      [179.4, -17],
      [180.6, -17],
      [180.6, -16],
      [179.4, -16],
      [179.4, -17],
    ],
  ],
  type: "Polygon",
};

/** The zoom the ring astride the line is looked at from: it is a few hundred pixels wide. */
const ASTRIDE_ZOOM = 7;
/** The latitude through the middle of the ring. */
const ASTRIDE_LATITUDE = -16.5;
/** The index of the ring's south-east corner, the position east of the line a drag moves. */
const ASTRIDE_CORNER_INDEX = 1;
/** How far the corner is dragged, in page pixels: east and south. */
const ASTRIDE_DRAG_PX: [number, number] = [48, 36];

/**
 * onScreenLongitude answers the longitude a meridian is shown at on the copy of the world the
 * camera is on. The renderer keeps its centre within one turn, so with the camera east of the
 * line the meridian at 180.6 is on screen as -179.4, and a projection of 180.6 answers a pixel
 * one world away.
 */
const onScreenLongitude = (map: HarnessMap, longitude: number): number => {
  const center = map.getCenter().lng;
  const offset = longitude - center;

  return center + (offset - DEGREES_PER_TURN * Math.round(offset / DEGREES_PER_TURN));
};

/** The same extent as a bounding box, which is the vocabulary the boundary seam speaks. */
const WORLD_BBOX: [number, number, number, number] = [-179, -85, 179, 85];

/**
 * The coordinate every waypoint behaviour is driven at.
 *
 * Away from [0, 0] deliberately: a bug that projected nothing, or that dropped a marker at the
 * origin, would be indistinguishable from a correct drop if the target WERE the origin.
 */
const TARGET_LNG_LAT: [number, number] = [6.86, 45.83];

// The layer prefixes the two non-edit overlays namespace under, and the pin the search
// highlight's last resort drops. Spelled here rather than derived, so a rename on either side
// of the pair is a failure rather than a silent agreement to look somewhere else.
const PREVIEW_PREFIX = "itinerary-preview";
const SEARCH_HIGHLIGHT_PREFIX = "search-highlight";
const SEARCH_HIGHLIGHT_LINE_LAYER = "search-highlight-line";
const SEARCH_HIGHLIGHT_BOUNDS_LAYER = "search-highlight-bounds";
const SEARCH_HIGHLIGHT_PIN_LAYER = "search-highlight-place";

/**
 * A line and a waypoint straddling the target, in the colours the preview paints.
 *
 * Spread wide enough to cross the canvas centre at the probe camera, because what every one of
 * these behaviours is finally asserted on is one pixel, and an overlay drawn correctly off
 * screen is indistinguishable from one not drawn at all.
 */
const previewRender: ItineraryPreviewRender = {
  lines: [
    {
      color: "#ff2d55",
      coordinates: [
        [5.86, 45.83],
        [7.86, 45.83],
      ],
      dashed: false,
    },
  ],
  waypoints: [],
};

/**
 * The preview with a waypoint on it, for the sprite walk.
 *
 * The line-only fixture above is what the replay probe wants (a line is the cheapest thing
 * that paints), and this one exists because the preview's SYMBOL layer is the surface with a
 * sprite in it, and an empty waypoint list never raises one.
 */
const previewWithWaypoint: ItineraryPreviewRender = {
  lines: previewRender.lines,
  waypoints: [{ color: "#0ca678", icon: "hut", lngLat: TARGET_LNG_LAT }],
};

/** A POI search result, which is the rung of the highlight chain that paints a category icon. */
const poiHighlight: SearchHighlight = {
  category: "HUT",
  kind: "poi",
  point: TARGET_LNG_LAT,
};

// The icon and colour the prewarm is asked for. A different pair from every other fixture here,
// so a sprite the walk finds registered under this id was registered by the prewarm and not
// left behind by one of the surfaces raised beside it.
const PREWARM_ICON = "mountain";
const PREWARM_COLOR = "#7048e8";

/** A way whose polyline is usable: two vertices across the centre. */
const wayWithPolyline: SearchHighlight = {
  anchor: TARGET_LNG_LAT,
  coordinates: [
    [5.86, 45.83],
    [7.86, 45.83],
  ],
  kind: "way",
};

/**
 * A way with no usable polyline and a usable bbox: one vertex, which traces no line, and a
 * rectangle that is not degenerate.
 *
 * One vertex rather than none, because the two are different inputs and only one of them is
 * the interesting case: an empty list is obviously nothing to draw, and a SINGLE point is a
 * list that looks drawable and renders a line of zero length.
 */
const wayWithBounds: SearchHighlight = {
  anchor: TARGET_LNG_LAT,
  bounds: [5.86, 45.33, 7.86, 46.33],
  coordinates: [TARGET_LNG_LAT],
  kind: "way",
};

/** A way with neither: one vertex and a bbox of zero area, so both guards refuse. */
const wayWithNeither: SearchHighlight = {
  anchor: TARGET_LNG_LAT,
  bounds: [TARGET_LNG_LAT[0], TARGET_LNG_LAT[1], TARGET_LNG_LAT[0], TARGET_LNG_LAT[1]],
  coordinates: [TARGET_LNG_LAT],
  kind: "way",
};

// The shared draft marker's own source and layer ids, and the attributes the sprite id is
// built from. Spelled here rather than derived, because what is under test is that the
// PUBLISHED helper and the marker agree on the byte: deriving both from one expression would
// make the assertion true by construction.
const DRAFT_MARKER_SOURCE = "td-waypoint-draft-source";
const DRAFT_MARKER_LAYER = "td-waypoint-draft-layer";
const DRAFT_MARKER_ICON = "hut";
const DRAFT_MARKER_COLOR = "#e8590c";
// The itinerary line layer id the exclusion filter lands on, from the manifest
// source below.
const ITINERARY_LINE_LAYER = "itineraries/lines";
// The layer the renderer draws the segment under edit on, beside the line layer, while the edit
// lasts.
const EDIT_GHOST_LAYER = `${ITINERARY_LINE_LAYER}__edit-ghost`;
// The segment id the edit is keyed on; its tile copy is the one hidden while editing.
const SEGMENT_ID = "seg-1";

/** baseStyle is the inline offline base: a solid background and nothing else. */
const baseStyle = (): HarnessStyle => ({
  layers: [{ id: "bg", paint: { "background-color": "rgb(0, 0, 40)" }, type: "background" }],
  sources: {},
  version: 8,
});

/**
 * styleDataUrl encodes an inline style document as a data: URL so setBaseTerrain, which loads
 * its styleUrl wholesale through map.setStyle, can run fully offline. The style-replay
 * behaviour hands this in place of a network style URL.
 */
const styleDataUrl = (style: HarnessStyle): string =>
  `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(style))}`;

/**
 * The layer id that exists only in the style a replay probe switches TO.
 *
 * A replay probe has to know when the swap has actually happened, and every other signal
 * available here is a proxy for it. Counting frames is the worst of them: `setStyle` is
 * asynchronous, `map.getStyle()` keeps answering with the OLD document until the new one is
 * installed, and a count taken before that reads the layers the switch is about to wipe, which
 * is a probe that reports the replay worked because the thing it was replaying had not been
 * removed yet. An id present in one document and absent from the other is the fact itself.
 */
const SWITCHED_MARKER_LAYER = "bg-switched";

/**
 * switchedStyle is the style a replay probe switches to: the base one plus a marker layer.
 *
 * A second background over the first, in the same colour, so the scene a pixel assertion is
 * compared against is unchanged by the switch: the marker is there to be READ, not to be seen.
 */
const switchedStyle = (): HarnessStyle => ({
  layers: [
    { id: "bg", paint: { "background-color": "rgb(0, 0, 40)" }, type: "background" },
    {
      id: SWITCHED_MARKER_LAYER,
      paint: { "background-color": "rgb(0, 0, 40)" },
      type: "background",
    },
  ],
  sources: {},
  version: 8,
});

/**
 * itinerarySource is a faithful itinerary manifest source with one line layer
 * bound to the itinerary_lines source-layer, so the dual-render exclusion filter
 * lands on a real layer built through the production tileLayerSpec. Its tiles are
 * never fetched in the offline scene; the source exists only so the segment-edit
 * hide has a live itinerary line layer to filter.
 */
const itinerarySource = (): TileSchema.TileSource => ({
  id: "itineraries",
  layers: [
    {
      id: ITINERARY_LINE_LAYER,
      key: "itinerary_lines",
      layout: null,
      paint: { "line-color": "#1c7ed6", "line-width": 3 },
      source: "itineraries",
      source_layer: "itinerary_lines",
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.invalid/v1/itineraries/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

const SEED_VIAS: Position[] = [
  [0, 0],
  [10, 0],
  [10, 10],
];

/**
 * fixtureRouteFn is the injected router the directions engine routes through in
 * the offline scene: it returns a routed line through the vias (the straight
 * polyline is enough, since the test asserts a route renders, not its shape) plus
 * placeholder metrics, so the SDK draws the routed-line layer without any routing
 * network. It mirrors the SegmentRouteFn the editBegin tool injects in the app.
 */
const fixtureRouteFn = async (_activitySlug: string, vias: Position[]): Promise<SegmentRoute> => ({
  distance: 1000,
  duration: 600,
  geometry: { coordinates: vias.map((via) => [via[0] ?? 0, via[1] ?? 0]), type: "LineString" },
});

// The options each engine's edit begins with. The directions edit carries the
// injected routeFn + the activity slug; the linestring edit ignores both.
const directionsOptions = (overrides: Partial<SegmentEditOptions> = {}): SegmentEditOptions => ({
  activitySlug: "hiking-and-trail",
  color: "#1c7ed6",
  featureId: SEGMENT_ID,
  mode: "directions",
  routeFn: fixtureRouteFn,
  seedVias: SEED_VIAS,
  ...overrides,
});
const linestringOptions = (overrides: Partial<SegmentEditOptions> = {}): SegmentEditOptions => ({
  color: "#1c7ed6",
  featureId: SEGMENT_ID,
  mode: "linestring",
  seedVias: SEED_VIAS,
  ...overrides,
});

const optionsFor = (mode: EngineMode, overrides: Partial<SegmentEditOptions> = {}) =>
  mode === "directions" ? directionsOptions(overrides) : linestringOptions(overrides);

const prefixFor = (mode: EngineMode): string =>
  mode === "directions" ? DIRECTIONS_PREFIX : TERRADRAW_PREFIX;

const countLayersByPrefix = (map: HarnessMap, prefix: string): number =>
  map.getStyle().layers.filter((layer) => layer.id.startsWith(prefix)).length;

const countSourcesByPrefix = (map: HarnessMap, prefix: string): number =>
  Object.keys(map.getStyle().sources).filter((id) => id.startsWith(prefix)).length;

const totalLayers = (map: HarnessMap): number => map.getStyle().layers.length;
const totalSources = (map: HarnessMap): number => Object.keys(map.getStyle().sources).length;

/**
 * sourceData reads the GeoJSON one source of the map holds, through MapLibre's own `getData`,
 * or undefined where the map holds no GeoJSON source by that id.
 *
 * `getData` answers the data the source holds on the main thread, which `setData` replaces before
 * it hands the worker anything, so a read after an engine's write reads that write.
 */
const sourceData = async (map: HarnessMap, id: string): Promise<GeoJSON.GeoJSON | undefined> => {
  const source = map.getSource<GeoJSONSource>(id);

  return source?.type === "geojson" ? source.getData() : undefined;
};

/**
 * countRouteLineFeatures returns the number of LineString features the SDK
 * pushed into its GeoJSON source for the routelines. The source is the SDK's
 * single feature sink (waypoints, snappoints and routelines), so the routelines
 * are filtered out by their `route` property, the same property the SDK's
 * layers filter on to paint the routed line. A returned `0` means the routeFn
 * resolved to NoRoute (or the engine never received a routed geometry): a layer
 * that paints no route, which is the render the spec must catch.
 */
const countRouteLineFeatures = async (map: HarnessMap): Promise<number> =>
  (await routeLineFeatures(map)).length;

/**
 * routeLineFeatures returns the routelines the SDK pushed into its GeoJSON source, read as
 * {@link countRouteLineFeatures} states: by their `route` property, off what the source holds.
 */
const routeLineFeatures = async (map: HarnessMap): Promise<GeoJSON.Feature[]> => {
  const data = await sourceData(map, DIRECTIONS_SOURCE);
  if (data?.type !== "FeatureCollection") {
    return [];
  }

  return data.features.filter((feature) => {
    const props = feature.properties as Record<string, unknown> | null;
    const route = props?.route;

    return feature.geometry.type === "LineString" && (route === "SELECTED" || route === "ALT");
  });
};

/**
 * renderedLineEnds returns the terminal coordinates of the first LineString an
 * engine has rendered, read off whichever GeoJSON source it namespaces under its
 * prefix. Both engines feed everything they draw into their own source, so one
 * reader serves the directions SDK and TerraDraw alike.
 */
const renderedLineEnds = async (
  map: HarnessMap,
  prefix: string,
): Promise<{ first: Position | null; last: Position | null }> => {
  for (const id of Object.keys(map.getStyle().sources)) {
    if (!id.startsWith(prefix)) {
      continue;
    }

    const data = await sourceData(map, id);
    if (data?.type !== "FeatureCollection") {
      continue;
    }

    const lines = data.features.filter(
      (feature) =>
        feature.geometry.type === "LineString" && feature.geometry.coordinates.length > 1,
    );

    // The directions SDK feeds waypoints, snappoints, connectors AND routelines into
    // ONE source, tagging each routeline with the same `route` property its own layers
    // filter on. The tagged one is the segment; an untagged LineString is a connector
    // whose ends are not the segment's, and the first match may be one of those.
    // TerraDraw tags nothing, so the untagged fallback is its whole answer.
    const tagged = lines.find(
      (feature) => (feature.properties as Record<string, unknown> | null)?.route === "SELECTED",
    );
    const chosen = tagged ?? lines[0];
    if (chosen?.geometry.type !== "LineString") {
      continue;
    }

    const coordinates = chosen.geometry.coordinates;

    return { first: coordinates[0] ?? null, last: coordinates.at(-1) ?? null };
  }

  return { first: null, last: null };
};

/**
 * lastLineEnd returns the last coordinate of the last line an engine has on the source it
 * namespaces under its prefix, read as {@link renderedLineEnds} reads one: the directions SDK
 * cuts a route into a line per leg, so the last of its routelines ends where the route does,
 * and TerraDraw draws the one line.
 */
const lastLineEnd = async (map: HarnessMap, prefix: string): Promise<Position | null> => {
  for (const id of Object.keys(map.getStyle()?.sources ?? {})) {
    if (!id.startsWith(prefix)) {
      continue;
    }

    const data = await sourceData(map, id);
    if (data?.type !== "FeatureCollection") {
      continue;
    }

    const lines = data.features.filter(
      (feature) =>
        feature.geometry.type === "LineString" && feature.geometry.coordinates.length > 1,
    );
    const routed = lines.filter(
      (feature) => (feature.properties as Record<string, unknown> | null)?.route === "SELECTED",
    );
    const chosen = (routed.length > 0 ? routed : lines).at(-1);
    if (chosen?.geometry.type === "LineString") {
      return chosen.geometry.coordinates.at(-1) ?? null;
    }
  }

  return null;
};

/**
 * nextFrame yields one animation frame.
 *
 * It is what the engines actually render on, and it is deliberately NOT
 * client.waitForRender(): that resolves on map IDLE, which additionally requires every
 * requested tile to have painted. The offline scene points its itinerary source at an
 * unreachable host on purpose (nothing should fetch), so once that source is added the
 * map never reaches idle and an idle wait hangs until the spec times out. A frame is
 * both sufficient (TerraDraw flushes its store to the source on one, and a frame
 * drains the routeFn's microtask chain for the directions arm) and reachable.
 */
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

/**
 * settle yields three frames, enough for an engine to attach, seed, and (for the
 * directions arm) resolve its injected route and paint the result.
 */
const settle = async (): Promise<void> => {
  await nextFrame();
  await nextFrame();
  await nextFrame();
};

/**
 * The magnet fixture: a line across the probe camera, a cursor off it, and a generous reach.
 *
 * The threshold is wide on purpose. What the rows compare is two implementations answering the
 * same question, and a threshold tuned so tightly that one camera in the table falls outside it
 * would turn a disagreement into two identical "did not snap" results, which is agreement
 * about nothing.
 */
const SNAP_LINE: Position[] = [
  [5.86, 45.83],
  [7.86, 45.83],
];
const SNAP_CURSOR: Position = [6.86, 45.9];
const SNAP_THRESHOLD_PX = 200;

/**
 * The cameras the magnet is measured at.
 *
 * Pitched and rotated rather than only panned, because a pan translates the projection and
 * every implementation of it agrees about a translation. Pitch is where a Mercator projection
 * stops being linear in screen space, and it is the channel a cache key is most likely to be
 * missing.
 */
const SNAP_CAMERAS = [
  { bearing: 0, center: TARGET_LNG_LAT, pitch: 0, zoom: 6 },
  { bearing: 0, center: TARGET_LNG_LAT, pitch: 60, zoom: 6 },
  { bearing: 45, center: TARGET_LNG_LAT, pitch: 0, zoom: 6 },
  { bearing: 45, center: TARGET_LNG_LAT, pitch: 60, zoom: 9 },
] as const;

/**
 * The edit-view direction flow's layer id, spelled here rather than imported.
 *
 * `flowLayerId()` is the client's own accessor and reaching for it would make the probe agree
 * with the animator by construction. The id is what the two have to AGREE on, so the harness
 * states it independently and a rename that touched only one side fails here.
 */
const DIRECTION_FLOW_LAYER = "itinerary-direction-flow";

/**
 * The peer-draft ghost the pulse probe raises, and the halo layer the loop writes to.
 *
 * The layer id is COMPOSED here the way the engine composes it (prefix, kind, id, suffix)
 * rather than read off anything, for the reason the flow layer's id is spelled out above: it is
 * a name two sides have to agree on, and deriving it from the engine would make them agree by
 * construction.
 */
const peerDraftEntity = { id: "seg-peer", kind: "segment" } as const;
const PEER_DRAFT_COLOR = "#845ef7";
const PEER_DRAFT_HALO_LAYER = "peer-draft-segment/seg-peer-halo";

/** A line across the probe camera, so the ghost the pulse animates is on screen. */
const peerDraftLine: GeoJSON.Geometry = {
  coordinates: [
    [5.86, 45.83],
    [7.86, 45.83],
  ],
  type: "LineString",
};

/**
 * How long to let an animated paint property move before calling it still.
 *
 * Generous against the flow animator's own cadence, so a browser that dropped frames is never
 * mistaken for a preference that held them.
 */
const MOTION_SAMPLE_BUDGET_MS = 2_000;

/**
 * The hover fixture: one inline source drawn by the layers the studio hovers, which are the
 * route's line layers, its waypoint layer, and the zone fill and outline.
 */
const HOVER_SOURCE = "hover-fixture";
const HOVER_LINE_LAYER = "hover-fixture-lines";
const HOVER_LINE_DASHED_LAYER = "hover-fixture-lines-dashed";
const HOVER_POINT_LAYER = "hover-fixture-points";
const HOVER_ZONE_FILL_LAYER = "hover-fixture-zones-fill";
const HOVER_ZONE_LINE_LAYER = "hover-fixture-zones-line";
const HOVER_LAYERS = [
  HOVER_ZONE_FILL_LAYER,
  HOVER_ZONE_LINE_LAYER,
  HOVER_LINE_LAYER,
  HOVER_LINE_DASHED_LAYER,
  HOVER_POINT_LAYER,
];

/**
 * How many pointer moves the burst holds. A pointer reports several per frame on a fast
 * display, and ten is more than any frame carries.
 */
const HOVER_BURST_MOVES = 10;

/**
 * How far apart the burst's moves are, in pixels. The burst starts outside the waypoint's
 * circle and ends on its centre, so the waypoint is heard only by a hit-test taken where the
 * pointer ended.
 */
const HOVER_BURST_STEP_PX = 3;

/**
 * How long to wait for a condition the map reaches asynchronously before giving up.
 *
 * Bounded rather than open-ended so a condition that never arrives is reported by the assertion
 * that wanted it, with the state it settled on, instead of by a spec timeout that names nothing.
 *
 * Twenty seconds, well inside a spec's sixty: a machine under load (measured at a load average of
 * 27, the suite on several workers) tiles and draws a fresh GeoJSON layer more than five seconds
 * after it is added, and a wait that gives up first reads a layer that is on its way as absent.
 */
const CONDITION_TIMEOUT_MS = 20_000;

/**
 * until resolves once `condition` holds, polling on animation frames, or after the deadline.
 *
 * It waits for the cause rather than counting frames, and the difference is not a longer wait:
 * it is waiting for the right thing. A style swap is asynchronous and a replay runs on
 * `style.load`, so how many frames it takes depends on what the swap had to tear down.
 * `client.waitForRender` is not the alternative: it resolves on idle, and this scene points its
 * itinerary source at an unreachable host by design, so the map never reaches idle at all.
 *
 * Never throws on timeout. The caller reports what it found, and its own assertion says why
 * that is wrong.
 */
const until = async (condition: () => boolean): Promise<void> => {
  const deadline = performance.now() + CONDITION_TIMEOUT_MS;

  while (!condition() && performance.now() < deadline) {
    await nextFrame();
  }
};

/**
 * contextLossOf answers the extension the map's canvas loses and restores its WebGL context
 * through, or null where the page offers none.
 */
const contextLossOf = (map: HarnessMap): WEBGL_lose_context | null => {
  const canvas = map.getCanvas();

  return (
    (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    ) ?? null
  );
};

/** contextEvent resolves on the next report of a lost WebGL context, or of one given back. */
const contextEvent = (
  map: HarnessMap,
  event: "webglcontextlost" | "webglcontextrestored",
): Promise<void> =>
  new Promise((resolve) => {
    map.once(event, () => resolve());
  });

/**
 * afterStyleSwap runs a base-map switch and waits for the new style to actually be in place.
 *
 * The wait is on the CAUSE (the marker layer only the incoming document carries), because the
 * alternative is a frame count, and a frame count lies. `map.getStyle()` answers with the
 * outgoing document until the swap completes, so a reading taken a few frames in reports the
 * layers the switch has not removed yet, and a replay that re-adds nothing at all looks
 * indistinguishable from one that worked.
 *
 * The switch is made with the client's own lock lowered, for the reason `setBaseTerrain` states:
 * a switch asked for while an edit holds the terrain lock is held until the edit ends, and the
 * replay is what carries a live edit across a restyle, so the probe has to drive the swap the
 * lock normally keeps off a live edit. The lock is the client's private member, read by name:
 * the client publishes no door around it.
 */
const afterStyleSwap = async (client: HarnessClient, map: HarnessMap): Promise<void> => {
  const lock: unknown = Reflect.get(client, "lock");
  if (!(lock instanceof MapLockGuard)) {
    throw new Error("MapLibreClient holds no MapLockGuard named `lock`.");
  }

  // Every holder lets go, whichever family the probe armed.
  for (const holder of ["boundary", "point-pick", "segment", "waypoint", "zone"] as const) {
    lock.release(holder);
  }
  client.setBaseTerrain({ styleUrl: styleDataUrl(switchedStyle()) });
  // Read through `?.` because `getStyle()` is typed total and is not: MapLibre answers
  // `undefined` for the window between discarding the outgoing document and installing the
  // incoming one, which is precisely the window this wait sits in.
  await until(
    () => map.getStyle()?.layers.some((layer) => layer.id === SWITCHED_MARKER_LAYER) === true,
  );
  await settle();
};

/**
 * sampleSettled reads the centre pixel once the map has actually drawn a frame.
 *
 * A BASELINE has to be a real frame or every comparison against it is meaningless. The GL back
 * buffer reads blank until the first paint lands, so a baseline taken too early is `[0,0,0,0]`,
 * and then any later reading differs from it, including the one a broken draw leaves behind.
 * That is a test that passes because nothing happened, which is the precise opposite of what
 * these harnesses exist for: over such a baseline, a sprite-prefix mutation that stops a marker
 * rendering leaves a paint assertion green in one worker and red in another.
 *
 * Every harness scene paints a solid background, so "non-blank" is exactly the right bar HERE.
 * It is the wrong bar for the thing being drawn on top, which is why the comparison afterwards
 * is against this reading rather than against zero.
 */
const sampleSettled = async (
  map: HarnessMap,
): Promise<{ painted: boolean; pixel: [number, number, number, number] }> => {
  const deadline = performance.now() + CONDITION_TIMEOUT_MS;
  let sample = await sampleCenterOnRender(map);

  while (!sample.painted && performance.now() < deadline) {
    await nextFrame();
    sample = await sampleCenterOnRender(map);
  }

  return sample;
};

/**
 * sampleUntilChanged reads the centre pixel until it stops being the one handed in, bounded.
 *
 * The condition is the PIXEL rather than the render tree. An authoring engine's feature becomes
 * queryable through `queryRenderedFeatures` as soon as its source holds it, and it becomes
 * VISIBLE a worker round-trip later, once the bucket it belongs to has been built, so a wait on
 * the query returns before the frame it was waiting for, and the sample that follows reads the
 * background of the frame before the draw. A fixed frame count is the same bet with a different
 * number: three frames cover some zone modes and not others, which is a suite that reports "the
 * engine drew nothing" about an engine that was mid-flush.
 *
 * On timeout it hands back the last reading rather than throwing, so the caller's own assertion
 * reports that the canvas never changed, which is precisely what a draw that never rasterizes
 * produces, and precisely what this has to keep catching.
 */
const sampleUntilChanged = async (
  map: HarnessMap,
  before: readonly [number, number, number, number],
): Promise<{ painted: boolean; pixel: [number, number, number, number] }> => {
  const deadline = performance.now() + CONDITION_TIMEOUT_MS;
  let sample = await sampleCenterOnRender(map);

  while (
    sample.pixel.every((channel, index) => channel === before[index]) &&
    performance.now() < deadline
  ) {
    await nextFrame();
    sample = await sampleCenterOnRender(map);
  }

  return sample;
};

/**
 * StudioEditHarnessImpl owns the test map for the page's lifetime and drives the
 * production client's edit surface per behaviour. Each edit method begins and ends an
 * edit so the behaviours stay isolated: a leak or an unrestored exclusion in one
 * cannot mask another.
 */
class StudioEditHarnessImpl implements StudioEditHarness {
  private testMap: TestMap | null = null;

  /**
   * The waypoint edit armed between {@link armWaypointEdit} and {@link readWaypointEdit}.
   *
   * State across two calls, because the gesture in between belongs to Playwright rather than
   * to the page: `armWaypointEdit` states why a synthetic event cannot stand in for it.
   */
  private waypointRun: {
    changes: { lngLat: [number, number] }[];
    layersBefore: number;
    pixelBefore: [number, number, number, number];
    sourcesBefore: number;
    unsubscribe: () => void;
  } | null = null;

  /** The zone edit armed between {@link armZoneAstride} and {@link readZoneAstride}. */
  private zoneAstrideRun: {
    layersBefore: number;
    settledByPointer: () => number;
    sourcesBefore: number;
    unsubscribe: () => void;
  } | null = null;

  /** The freehand segment edit armed between {@link armSegmentClicks} and its read. */
  private segmentClickRun: {
    highWaterVias: () => number;
    layersBefore: number;
    pixelBefore: [number, number, number, number];
    sourcesBefore: number;
    unsubscribe: () => void;
  } | null = null;

  async init(): Promise<void> {
    const container = document.getElementById("map");
    if (!container) {
      throw new Error("harness container #map is missing");
    }

    this.testMap = await createTestMap(container, baseStyle());
  }

  private require(): TestMap {
    if (!this.testMap) {
      throw new Error("harness not initialized: call init() first");
    }

    return this.testMap;
  }

  /**
   * proveMountAndTeardown begins an edit for the given engine (which renders the
   * editable feature: the directions SDK's routed line and waypoints, or TerraDraw's
   * line), samples the engine's layers/sources while editing, ends the edit, and
   * samples again. A clean teardown is zero engine layers and sources after the end and a
   * zero net change in the map's total counts across the cycle, proven for BOTH
   * engines (parity).
   */
  async proveMountAndTeardown(mode: EngineMode): Promise<MountReport> {
    const { client, map } = this.require();
    const prefix = prefixFor(mode);

    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);

    client.beginSegmentEdit(optionsFor(mode));
    await settle();

    const layersWhileEditing = countLayersByPrefix(map, prefix);
    const sourcesWhileEditing = countSourcesByPrefix(map, prefix);

    client.endSegmentEdit();
    await settle();

    return {
      layersAfterEnd: countLayersByPrefix(map, prefix),
      layersWhileEditing,
      netLayerDelta: totalLayers(map) - layersBefore,
      netSourceDelta: totalSources(map) - sourcesBefore,
      sourcesAfterEnd: countSourcesByPrefix(map, prefix),
      sourcesWhileEditing,
    };
  }

  /**
   * proveDirectionsRender begins a directions edit seeded from an existing
   * segment's vias and reads back whether the SDK rendered the routed line (from
   * the injected routeFn) and the draggable waypoints, then recolours live through
   * setSegmentDraftStyle and reads the routed line's colour. The report carries both the
   * layer-presence flags AND the count of features the routed-line source holds:
   * a present-but-empty layer is the failure shape this spec must catch (the
   * SDK creates the layer in init() before any route resolves, so layer presence
   * alone is not proof the line painted).
   */
  async proveDirectionsRender(): Promise<DirectionsRenderReport> {
    const { client, map } = this.require();

    client.beginSegmentEdit(directionsOptions());
    await settle();
    // The seeded setWaypoints fires fetchDirections asynchronously; waitForRender
    // does not wait on the routeFn's promise, so yield the microtask chain
    // (routeFn → response shape → SDK paint) twice before counting features.
    await Promise.resolve();
    await Promise.resolve();

    const routeLinePresent = map.getLayer(DIRECTIONS_ROUTELINE_LAYER) !== undefined;
    const waypointLayerPresent = map.getLayer(DIRECTIONS_WAYPOINT_LAYER) !== undefined;

    // Count the routelines features off the SDK's GeoJSON source: a present layer with zero
    // features paints no route, so this is the assertion that fails on a regression rather than
    // the layer presence one.
    const routeLineFeatureCount = await countRouteLineFeatures(map);

    client.setSegmentDraftStyle({ color: "#e8590c" });
    const lineColorAfterRecolor = routeLinePresent
      ? ((map.getPaintProperty(DIRECTIONS_ROUTELINE_LAYER, "line-color") as string | undefined) ??
        null)
      : null;

    client.endSegmentEdit();

    return {
      lineColorAfterRecolor,
      routeLineFeatureCount,
      routeLinePresent,
      waypointLayerPresent,
    };
  }

  /**
   * proveSupersededRoute begins a directions edit over a router whose answers the case lands
   * by hand, replaces the vias while the first route is still out, lands the newer route and
   * then the replaced one, and reads the far end of the routed line after each.
   *
   * The router answers a route for every request, the replaced one included: it is told to
   * stop through its signal and reads none, as a router of the host's own is free to.
   */
  async proveSupersededRoute(): Promise<SupersededRouteReport> {
    const { client, map } = this.require();
    const newerVias: Position[] = [
      [0, 0],
      [-10, 0],
      [-10, -10],
    ];
    const asked: { land: () => void }[] = [];
    const heldRouteFn = (_activitySlug: string, vias: Position[]): Promise<SegmentRoute> =>
      new Promise((resolve) => {
        asked.push({
          land: () => {
            resolve({
              distance: 1000,
              duration: 600,
              geometry: {
                coordinates: vias.map((via) => [via[0] ?? 0, via[1] ?? 0]),
                type: "LineString",
              },
            });
          },
        });
      });
    // The plugin cuts a route into one line per leg, so the span is read over all of them.
    const routedSpan = async (): Promise<[number, number] | null> => {
      const longitudes = (await routeLineFeatures(map)).flatMap((feature) =>
        feature.geometry.type === "LineString"
          ? feature.geometry.coordinates.map((coordinate) => coordinate[0] ?? 0)
          : [],
      );

      return longitudes.length === 0 ? null : [Math.min(...longitudes), Math.max(...longitudes)];
    };

    client.beginSegmentEdit(directionsOptions({ routeFn: heldRouteFn }));
    await settle();
    client.applySegmentDraft(newerVias);
    await settle();

    asked[1]?.land();
    await settle();
    const spanAfterNewer = await routedSpan();

    asked[0]?.land();
    await settle();
    const spanAfterReplaced = await routedSpan();

    client.endSegmentEdit();

    return {
      newerSpan: [-10, 0],
      routesAsked: asked.length,
      spanAfterNewer,
      spanAfterReplaced,
    };
  }

  /**
   * proveEditAcrossContextLoss begins an edit for the given engine, loses the WebGL context,
   * moves the vias while it is lost, gives the context back and reads what the engine has on
   * the style and where its line ends, then moves the vias once more and ends the edit.
   */
  async proveEditAcrossContextLoss(mode: EngineMode): Promise<ContextLossEditReport> {
    const { client, map } = this.require();
    const prefix = prefixFor(mode);
    const movedWhileLost: Position[] = [
      [0, 0],
      [10, 0],
      [20, 20],
    ];
    const movedAfterReturn: Position[] = [
      [0, 0],
      [10, 0],
      [30, 30],
    ];
    const farEnd = async (): Promise<[number, number] | null> => {
      const last = await lastLineEnd(map, prefix);

      return last === null ? null : [last[0] ?? 0, last[1] ?? 0];
    };
    const errors: string[] = [];
    const onError = (event: { error?: { message?: string } }): void => {
      errors.push(event.error?.message ?? "an error with no message");
    };

    client.beginSegmentEdit(optionsFor(mode));
    await settle();
    const layersBefore = countLayersByPrefix(map, prefix);
    const sourcesBefore = countSourcesByPrefix(map, prefix);

    const lose = contextLossOf(map);

    let thrownWhileLost: string | null = null;
    if (lose !== null) {
      map.on("error", onError);
      const lost = contextEvent(map, "webglcontextlost");
      lose.loseContext();
      await lost;
      await nextFrame();

      try {
        client.applySegmentDraft(movedWhileLost);
      } catch (error) {
        thrownWhileLost = error instanceof Error ? error.message : String(error);
      }

      const restored = contextEvent(map, "webglcontextrestored");
      lose.restoreContext();
      await restored;
      // The style the context brings back loads on a later frame, and answers no style until
      // it has. The engines answer its load.
      await until(
        () => (map.getStyle() as ReturnType<HarnessMap["getStyle"]> | undefined) !== undefined,
      );
      await settle();
    }

    const layersAfterReturn = countLayersByPrefix(map, prefix);
    const sourcesAfterReturn = countSourcesByPrefix(map, prefix);
    const endAfterReturn = await farEnd();

    client.applySegmentDraft(movedAfterReturn);
    await settle();
    const endAfterWrite = await farEnd();

    let teardownError: string | null = null;
    try {
      client.endSegmentEdit();
    } catch (error) {
      teardownError = error instanceof Error ? error.message : String(error);
    }
    await settle();
    map.off("error", onError);

    return {
      endAfterReturn,
      endAfterWrite,
      errors,
      layersAfterEnd: countLayersByPrefix(map, prefix),
      layersAfterReturn,
      layersBefore,
      lost: lose !== null,
      sourcesAfterReturn,
      sourcesBefore,
      teardownError,
      thrownWhileLost,
      writtenAfterReturn: [30, 30],
      writtenWhileLost: [20, 20],
    };
  }

  /**
   * proveSwitchAcrossContextLoss paints one family the client draws outside the map's own slots,
   * asks the client for a base-map switch, and counts the family's layers on the style the
   * switch brings in. With `loseContext` the switch is asked for while the WebGL context is
   * lost, and the context is given back after it. Without, the map holds its context
   * throughout, which is the control.
   *
   * The client queues the replay of what it draws right behind the switch it asks of the map,
   * for the style the switch brings in. A switch asked for with no context is made only once
   * the context is back, so the reading is whether that replay waited for it.
   */
  async proveSwitchAcrossContextLoss(
    family: OverlayFamily,
    loseContext: boolean,
  ): Promise<ContextLossSwitchReport> {
    const { client, map } = this.require();
    const errors: string[] = [];
    const onError = (event: { error?: { message?: string } }): void => {
      errors.push(event.error?.message ?? "an error with no message");
    };
    const isSwitched = (): boolean =>
      map.getStyle()?.layers.some((layer) => layer.id === SWITCHED_MARKER_LAYER) === true;

    map.jumpTo({ center: TARGET_LNG_LAT, zoom: 6 });
    await settle();
    const prefix = this.showOverlay(family);
    await settle();
    const layersBefore = countLayersByPrefix(map, prefix);

    const lose = loseContext ? contextLossOf(map) : null;
    map.on("error", onError);
    if (lose !== null) {
      const lost = contextEvent(map, "webglcontextlost");
      lose.loseContext();
      await lost;
      await nextFrame();
    }

    client.setBaseTerrain({ styleUrl: styleDataUrl(switchedStyle()) });
    await nextFrame();

    if (lose !== null) {
      const restored = contextEvent(map, "webglcontextrestored");
      lose.restoreContext();
      await restored;
    }

    // The cause, as `afterStyleSwap` waits on it: the marker layer the incoming document
    // carries. The replay runs on that style's load and may land a frame or two behind it.
    await until(isSwitched);
    await settle();
    await settle();
    const layersAfterSwitch = countLayersByPrefix(map, prefix);
    const switched = isSwitched();

    let teardownError: string | null = null;
    try {
      this.hideOverlay(family);
    } catch (error) {
      teardownError = error instanceof Error ? error.message : String(error);
    }
    await settle();
    map.off("error", onError);

    return {
      errors,
      layersAfterSwitch,
      layersBefore,
      lost: lose !== null,
      switched,
      teardownError,
    };
  }

  /**
   * proveAddWaypointOnClick begins an EMPTY directions edit (no seed: a new
   * segment) and dispatches a synthetic click on the map canvas, then reads the via
   * count the draft seam reported. A count above zero proves the SDK's click-to-add
   * placed the first waypoint and the draft flowed out.
   */
  async proveAddWaypointOnClick(): Promise<AddWaypointReport> {
    const { client, map } = this.require();

    // The high-water mark beside the last value. The first says a click placed a waypoint,
    // whatever was emitted after it. The second, read after the teardown, says whether ending
    // the edit emitted a draft of its own.
    let viaCount = 0;
    let lastViaCount = 0;
    const unsubscribe = client.onSegmentDraftChange((draft) => {
      lastViaCount = draft.vias.length;
      viaCount = Math.max(viaCount, lastViaCount);
    });

    client.beginSegmentEdit(directionsOptions({ seedVias: [] }));
    await settle();

    // A synthetic canvas click the SDK's interactive click handler turns into a
    // first waypoint. fire() drives the SDK's own delegated map click listener.
    map.fire("click", {
      lngLat: { lat: 0, lng: 0 },
      point: { x: 200, y: 200 },
    });
    await settle();

    const viaCountAfterClick = viaCount;

    client.endSegmentEdit();
    await settle();

    // The last value after the teardown. `endSegmentEdit` destroys the directions instance,
    // which clears its waypoints, and the engine emits nothing for it: a host subscribed
    // across the end keeps the last draft the edit produced.
    const viaCountAfterEnd = lastViaCount;
    unsubscribe();

    return { viaCountAfterClick, viaCountAfterEnd };
  }

  /**
   * proveEditEmphasis adds a real itinerary tile source, begins an edit on a segment in it,
   * and reads what draws the segment while editing and after ending: the ghost layer that
   * draws the edited segment dashed, and the line layer's own dash, which an edit never
   * writes. The dual-render reconciliation against a live layer, engine-agnostic so it runs
   * for both.
   */
  async proveEditEmphasis(mode: EngineMode): Promise<EditEmphasisReport> {
    const { client, map } = this.require();

    client.addTileSources([itinerarySource()]);
    await settle();

    client.beginSegmentEdit(optionsFor(mode));
    const ghostWhileEditing =
      map.getLayer(EDIT_GHOST_LAYER) === undefined
        ? null
        : JSON.stringify({
            dasharray: map.getPaintProperty(EDIT_GHOST_LAYER, "line-dasharray"),
            filter: map.getFilter(EDIT_GHOST_LAYER),
            opacity: map.getPaintProperty(EDIT_GHOST_LAYER, "line-opacity"),
          });
    const lineDasharrayWhileEditing = JSON.stringify(
      map.getPaintProperty(ITINERARY_LINE_LAYER, "line-dasharray") ?? null,
    );

    client.endSegmentEdit();

    return {
      ghostAfterEnd: map.getLayer(EDIT_GHOST_LAYER) !== undefined,
      ghostWhileEditing,
      lineDasharrayWhileEditing,
    };
  }

  /**
   * proveStyleReplay begins an edit for the given engine, switches the base style
   * (which wipes every layer and source), and reads the engine's layer count after
   * the new style loads. A count above zero proves the engine attached and seeded its
   * feature again onto the fresh style rather than vanishing, for both engines.
   */
  async proveStyleReplay(mode: EngineMode): Promise<StyleReplayReport> {
    const { client, map } = this.require();
    const prefix = prefixFor(mode);

    client.beginSegmentEdit(optionsFor(mode));
    await settle();

    // Waited on the swap itself rather than on a frame count, for the reason
    // `afterStyleSwap` gives: until the incoming document is installed
    // `map.getStyle()` still answers with the one being replaced, and a count read
    // there is a count of the layers the switch has not wiped yet.
    await afterStyleSwap(client, map);

    // And then on the replay, which runs on `style.load` and may land a frame or
    // two after the style it is replaying onto. Bounded, so an engine that re-adds
    // nothing is reported as the zero it settled on rather than as a spec timeout.
    await until(() => countLayersByPrefix(map, prefix) > 0);

    const layersAfterReload = countLayersByPrefix(map, prefix);

    // Caught rather than raised, for the reason `OverlayReplayReport.teardownError` gives: an
    // engine whose scene the switch dropped reaches a teardown that writes to sources that are
    // gone, and letting that escape would report the probe's failure as a TypeError one call
    // downstream of the count the caller asked for. The spec asserts it null: catching it
    // here is what lets the spec name it, not what excuses it.
    let teardownError: string | null = null;
    try {
      client.endSegmentEdit();
    } catch (error) {
      teardownError = error instanceof Error ? error.message : String(error);
    }

    return { layersAfterReload, teardownError };
  }

  /**
   * proveEditLockLeavesPanEnabled begins an edit and reads whether drag-pan is
   * enabled while editing (must be true) and after the edit ends (must be true):
   * the edit lock holds only the base-map-switch block, so panning the map stays
   * available throughout. A drag over empty map pans while a click adds a point,
   * and each engine disables pan itself only while dragging a handle.
   * Engine-agnostic so it runs for both.
   */
  async proveEditLockLeavesPanEnabled(
    mode: EngineMode,
  ): Promise<{ panWhileEditing: boolean; panAfterEnd: boolean }> {
    const { client, map } = this.require();

    client.beginSegmentEdit(optionsFor(mode));
    const panWhileEditing = map.dragPan.isEnabled();

    client.endSegmentEdit();
    const panAfterEnd = map.dragPan.isEnabled();

    return { panAfterEnd, panWhileEditing };
  }

  /**
   * proveSnapAgreement runs the waypoint magnet's cached index and its un-cached twin over the
   * same query, at a table of real cameras, and reports what each one answered.
   *
   * The index exists to stop the magnet re-projecting every coordinate of every segment on
   * every animation frame, and its docblock claims it matches `snapToActiveSegments` byte for
   * byte. That claim is about a PROJECTION, and the unit tests drive both through a fake map
   * whose project/unproject are a couple of lines of arithmetic, so what they compare is two
   * readings of the same fake. A Mercator projection with pitch and bearing is not that: it is
   * non-linear, its round trip is not the identity, and the screen-space maths the index caches
   * is exactly where the two could come apart.
   *
   * The second reading is the cache's invalidation, which is the half with a consequence. The
   * index rebuilds when a string describing the camera changes, so a channel missing from that
   * string is a projection that keeps answering from the camera before last, and what the user
   * gets is a magnet that snaps to where the line stood before the rotate, silently. A fresh
   * index at the same camera is the oracle for that, and it is only meaningful when the
   * projection actually differs between the cameras, which is why the table pitches and rotates
   * rather than only panning.
   *
   * One index is held across the whole table, so each row after the first is a cache that has
   * been asked to survive a camera change.
   */
  async proveSnapAgreement(): Promise<SnapAgreementReport> {
    const { map } = this.require();

    // The real map satisfies the structural seam the magnet takes, which is the point of the
    // seam: production passes this same object, and a fake is what the unit tests substitute.
    const snapMap: SnapMap = map;
    const held = new ScreenSpaceSnapIndex();
    const rows: SnapAgreementRow[] = [];

    for (const camera of SNAP_CAMERAS) {
      map.jumpTo(camera);
      await settle();

      const query = {
        lngLat: SNAP_CURSOR,
        map: snapMap,
        segments: [SNAP_LINE],
        thresholdPx: SNAP_THRESHOLD_PX,
      };
      // The key production builds, so a channel it drops is a channel this probe drops too.
      const cameraKey = snapCameraKey(map);

      const uncached = snapToActiveSegments(query);
      const cached = held.snap({ ...query, cameraKey });
      const fresh = new ScreenSpaceSnapIndex().snap({ ...query, cameraKey });

      rows.push({
        cached: [cached.lngLat[0] ?? 0, cached.lngLat[1] ?? 0],
        camera: `bearing ${camera.bearing} pitch ${camera.pitch} zoom ${camera.zoom}`,
        fresh: [fresh.lngLat[0] ?? 0, fresh.lngLat[1] ?? 0],
        snapped: uncached.snapped,
        uncached: [uncached.lngLat[0] ?? 0, uncached.lngLat[1] ?? 0],
      });
    }

    return { rows };
  }

  /**
   * proveSpriteNet raises every icon-bearing surface this harness can, then walks the style and
   * asks the map about each sprite the walk found.
   *
   * The surfaces are raised TOGETHER rather than one per probe, and that is the point of
   * calling it a net: the failure is an id composed in one place and registered in another, so
   * what has to be true is a property of the whole style at once. Each surface spells its id
   * differently (the preview through the published `draftIconImageId`, the search highlight
   * through a template literal of its own, the arrows and the clock through fixed constants),
   * and every one of those is a separate chance for the two ends to drift.
   *
   * The wait is on every reference resolving, bounded, because sprite registration is
   * asynchronous: the glyph is rasterized and then added. A probe that read immediately would
   * report every id as missing on a cold cache and every id as present on a warm one.
   */
  async proveSpriteNet(): Promise<SpriteNetReport> {
    const { client, map } = this.require();

    map.jumpTo({ center: TARGET_LNG_LAT, zoom: 6 });
    await settle();

    client.prewarmItineraryIcons([{ color: PREWARM_COLOR, icon: PREWARM_ICON }]);
    client.setItineraryPreview(previewWithWaypoint);
    client.setSearchHighlight(poiHighlight);
    client.beginSegmentEdit(linestringOptions());
    client.beginWaypointEdit({
      initialColor: DRAFT_MARKER_COLOR,
      initialIcon: DRAFT_MARKER_ICON,
      initialLngLat: TARGET_LNG_LAT,
      mode: "point",
      waypointId: "wpt-sprites",
    });

    await settle();

    const prewarmedId = waypointIconImageId(PREWARM_ICON, PREWARM_COLOR);
    await until(() => {
      const walk = walkSymbolIcons(map);

      return (
        map.hasImage(prewarmedId) &&
        walk.pending.length === 0 &&
        walk.references.length > 0 &&
        unresolvedReferences(walk.references).length === 0
      );
    });

    const { references } = walkSymbolIcons(map);

    client.endWaypointEdit();
    client.endSegmentEdit();
    client.setSearchHighlight(null);
    client.setItineraryPreview(null);
    await settle();

    return {
      prewarmedId,
      prewarmedRegistered: map.hasImage(prewarmedId),
      // Sorted and de-duplicated, so the spec's anchor is a set of layers rather than an order
      // the walk happened to visit them in.
      referencingLayers: [...new Set(references.map((reference) => reference.layerId))].sort(),
      unresolved: unresolvedReferences(references),
    };
  }

  /**
   * proveSplitPick arms the split-point pick the way the studio does (the point-pick
   * engine plus the shared editing cross), dispatches a canvas click, and reads back
   * what the map did with it.
   *
   * A pick paints nothing of its own, which is exactly why it needs a real-GL test:
   * there is no layer to inspect, so the only evidence it was armed at all is the
   * cursor lock on the container and the coordinate that comes back out. The net
   * layer/source deltas are the teardown assertion: a gesture that renders nothing
   * must also leave nothing, and an engine left attached would silently swallow the
   * next click the map receives.
   */
  async proveSplitPick(): Promise<SplitPickReport> {
    const { client, map } = this.require();
    const container = map.getContainer();

    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);

    let picked: [number, number] | null = null;
    const unsubscribe = client.onPointPickChange((change) => {
      picked = [change.lngLat[0], change.lngLat[1]];
    });

    client.beginPointPick({ target: "split" });
    client.lockCursor(EDIT_CROSS_CURSOR);
    await settle();

    // The lock writes the container attribute CSS keys off AND the canvas cursor the
    // user actually sees. Sampling the attribute is enough to prove the lock landed;
    // the canvas value is the same string, and reading it back through a headless
    // renderer is the part a Node fake cannot do.
    const cursorWhileArmed = container.dataset.cursorLock ?? null;

    // The click the pick converts into a split fraction above the map, fired as the renderer
    // hands every click to its listeners: an event a listener marks taken, as the pick marks
    // the click it takes. fire() drives the same delegated listener a real press reaches.
    map.fire(
      new maplibregl.MapMouseEvent("click", map, new MouseEvent("click"), {
        lngLat: { lat: 4, lng: 6 },
        point: { x: 200, y: 200 },
      }),
    );
    await settle();

    client.endPointPick();
    client.unlockCursor();
    unsubscribe();
    await settle();

    return {
      cursorAfterEnd: container.dataset.cursorLock ?? null,
      cursorWhileArmed,
      netLayerDelta: totalLayers(map) - layersBefore,
      netSourceDelta: totalSources(map) - sourcesBefore,
      pickedLngLat: picked,
    };
  }

  /**
   * provePinnedDraw begins the draw a seam insert opens: a segment edit with EXACTLY
   * ONE end pinned to the neighbour the chain already fixes, and the other end free
   * for the user to place.
   *
   * Only one end is pinned, and that is the behaviour under test. Two adjacent
   * segments share their boundary, so pinning both ends of an inserted one would
   * collapse the draw onto a single point with no length to draw and nothing to aim
   * at, which is why the report carries both terminal vias and the spec asserts they
   * differ. The seed is the single pin, so the fixed handle is on the map from the
   * first paint and the draw plainly starts (or ends) where the chain says it must.
   */
  async provePinnedDraw(mode: EngineMode, side: PinnedDrawSide): Promise<PinnedDrawReport> {
    const { client, map } = this.require();

    const pin: Position = side === "start" ? [0, 0] : [10, 10];
    client.beginSegmentEdit(
      optionsFor(mode, {
        pinnedEnd: side === "end" ? pin : undefined,
        pinnedStart: side === "start" ? pin : undefined,
        // The draw opens on the pin plus one free point the user would place; the
        // engines expand a lone pin into a degenerate line, and seeding the second
        // point here is what gives the report two distinct ends to compare.
        seedVias: side === "start" ? [pin, [5, 5]] : [[5, 5], pin],
      }),
    );

    await settle();

    const prefix = prefixFor(mode);
    const layersWhileEditing = countLayersByPrefix(map, prefix);
    const { first, last } = await renderedLineEnds(map, prefix);

    client.endSegmentEdit();

    return {
      firstVia: first ? [first[0] ?? 0, first[1] ?? 0] : null,
      lastVia: last ? [last[0] ?? 0, last[1] ?? 0] : null,
      layersWhileEditing,
    };
  }

  /**
   * provePinnedOpening opens an edit pinned at one end over a seed that leaves the pin out, so
   * the rendered end equals the pin only where the engine reads the pin.
   *
   * {@link provePinnedDraw} seeds a line that already starts or ends at the pin, which a
   * rendered end equals whatever the engine does with `pinnedStart` and `pinnedEnd`. The two
   * engines take a seed off the pin differently. The directions engine holds a pinned via on
   * its pin, so it opens on two vias away from the pin with the pinned one moved onto it. The
   * freehand engine refuses a line of two vias that misses its pin, so it opens on no seed at
   * all, as a chained append does: a degenerate line on the pin, which the first click extends.
   */
  async provePinnedOpening(mode: EngineMode, side: PinnedDrawSide): Promise<PinnedDrawReport> {
    const { client, map } = this.require();

    const pin: Position = side === "start" ? [0, 0] : [10, 10];
    const awayFromPin: Position[] =
      side === "start"
        ? [
            [3, 3],
            [5, 5],
          ]
        : [
            [5, 5],
            [7, 7],
          ];
    client.beginSegmentEdit(
      optionsFor(mode, {
        pinnedEnd: side === "end" ? pin : undefined,
        pinnedStart: side === "start" ? pin : undefined,
        seedVias: mode === "directions" ? awayFromPin : [],
      }),
    );

    await settle();

    const prefix = prefixFor(mode);
    const layersWhileEditing = countLayersByPrefix(map, prefix);
    const { first, last } = await renderedLineEnds(map, prefix);

    client.endSegmentEdit();

    return {
      firstVia: first ? [first[0] ?? 0, first[1] ?? 0] : null,
      lastVia: last ? [last[0] ?? 0, last[1] ?? 0] : null,
      layersWhileEditing,
    };
  }

  /**
   * proveZoneDraw arms one zone authoring mode, applies a shape, and reads back whether the
   * canvas shows it.
   *
   * `zoneEngine.test.ts` fakes terra-draw at the engine's `createDraw` seam, which is the right
   * way to drive the store API and the geometry-kind guard without a GL context, and its header
   * defers exactly this: TerraDraw actually painting the parametric draws. This probe is what
   * proves a zone mode DRAWS as well as ARMS.
   *
   * The distance between those two is the whole defect class. A mode whose adapter never
   * rasterizes still arms, still takes the applied geometry into its store, and still reports a
   * draft (MapLibre logs and carries on rather than throwing), so what a user sees is a zone
   * surface that accepts their gesture and shows nothing, and what a layer-count assertion sees
   * is a pass.
   *
   * The geometry arrives through `applyZoneDraft` rather than from a synthetic gesture, and
   * that is the case worth driving rather than a shortcut around one: a circle, a sector and a
   * sensor are all BUILT into a Polygon by this family's own geometry rules and handed to the
   * engine whole, so a programmatic apply is how most of the modes ever receive a shape.
   */
  async proveZoneDraw(mode: string): Promise<DrawPaintReport> {
    const { client, map } = this.require();

    // The camera has to be over the shape before a centre pixel means anything. It is stated
    // rather than assumed because the map's default view is the map's own decision, and a
    // fixture that inherits one is a fixture that samples the background and calls it a pass.
    map.jumpTo({ center: [0, 0], zoom: 1 });
    await settle();

    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);
    const before = await sampleSettled(map);

    let draftIsPresent = false;
    const unsubscribe = client.onZoneDraftChange((draft) => {
      draftIsPresent = draft.geometry.coordinates.length > 0;
    });

    // The mode crosses from the spec as a string: `page.evaluate` serializes its argument, so
    // the vocabulary is re-narrowed here at the one boundary a structured clone passes through.
    client.beginZoneEdit({
      color: ZONE_DRAFT_COLOR,
      featureId: "zone-1",
      mode: mode as Parameters<typeof client.beginZoneEdit>[0]["mode"],
      seedGeometry: worldDraft,
    });
    // Then a programmatic reshape over the seed, which is the second half of the same
    // behaviour: a seed proves the engine renders a shape it was handed, and an apply proves it
    // re-renders one that changed under it. An undo, a redo and a parametric rebuild after a
    // radius change are all this call.
    client.applyZoneDraft(reshapedDraft);

    await settle();

    const layersWhileEditing = countLayersByPrefix(map, ZONE_TERRADRAW_PREFIX);
    const sample = await sampleUntilChanged(map, before.pixel);

    unsubscribe();
    client.endZoneEdit();
    await settle();

    return {
      draftIsPresent,
      layersWhileEditing,
      netLayerDelta: totalLayers(map) - layersBefore,
      netSourceDelta: totalSources(map) - sourcesBefore,
      painted: sample.painted,
      pixel: sample.pixel,
      pixelBefore: before.pixel,
    };
  }

  /**
   * armZoneAstride opens a zone edit on a ring astride the antimeridian, reads where the canvas
   * shows it, and hands the spec the pixels of a drag on its corner east of the line.
   *
   * The unit suites hold the engine's half: the ring is written into TerraDraw measured from a
   * frame and read back continuous. What they cannot hold is the adapter's, which is three
   * things at once on a real map: the ring is drawn at its world longitudes on both sides of
   * the line, a pointer over the copy of the world the camera is on reaches the corner the
   * library holds, and the drag it starts writes a longitude past 180.
   *
   * The camera sits east of the line for the gesture, where the renderer reads its own centre
   * as a longitude near -180, so the corner at 180.6 is under a pointer the map reads at -179.4.
   */
  async armZoneAstride(): Promise<ZoneAstrideArmReport> {
    const { client, map } = this.require();
    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);

    map.jumpTo({ center: [180.3, ASTRIDE_LATITUDE], zoom: ASTRIDE_ZOOM });
    await settle();
    const background = await sampleSettled(map);

    let settledByPointer = 0;
    const unsubscribe = client.onZoneDraftChange((draft) => {
      if (draft.phase === "settled" && !draft.programmatic) {
        settledByPointer += 1;
      }
    });

    client.beginZoneEdit({
      color: ZONE_DRAFT_COLOR,
      featureId: "zone-astride",
      mode: "polygon",
      seedGeometry: astrideDraft,
    });
    await settle();

    // East of the line first, on the frame the gesture is made in, then west of it.
    const east = await sampleUntilChanged(map, background.pixel);
    const coverage = await sampleCoverageOnRender(map, background.pixel);
    const canvas = map.getCanvas();

    map.jumpTo({ center: [179.7, ASTRIDE_LATITUDE], zoom: ASTRIDE_ZOOM });
    await settle();
    const west = await sampleUntilChanged(map, background.pixel);

    // Back east for the gesture, on a frame that shows the ring again.
    map.jumpTo({ center: [180.3, ASTRIDE_LATITUDE], zoom: ASTRIDE_ZOOM });
    await settle();
    const eastAgain = await sampleUntilChanged(map, background.pixel);

    const [cornerLng = 0, cornerLat = 0] =
      astrideDraft.coordinates[0]?.[ASTRIDE_CORNER_INDEX] ?? [];
    const shownLng = onScreenLongitude(map, cornerLng);
    const from = map.project([shownLng, cornerLat]);
    const to = { x: from.x + ASTRIDE_DRAG_PX[0], y: from.y + ASTRIDE_DRAG_PX[1] };
    const target = map.unproject([to.x, to.y]);

    this.zoneAstrideRun = {
      layersBefore,
      settledByPointer: () => settledByPointer,
      sourcesBefore,
      unsubscribe,
    };

    return {
      backgroundPixel: background.pixel,
      dragFrom: [from.x, from.y],
      dragTo: [to.x, to.y],
      // The drag's end as a world position: as far east of the corner as the map reads it.
      dragToLngLat: [cornerLng + (target.lng - shownLng), target.lat],
      eastAgainPixel: eastAgain.pixel,
      eastPixel: east.pixel,
      paintedShare: coverage.differing / (canvas.width * canvas.height),
      westPixel: west.pixel,
    };
  }

  /** readZoneAstride reads the ring the client answers after the spec's drag, and ends the edit. */
  async readZoneAstride(): Promise<ZoneAstrideReport> {
    const { client, map } = this.require();
    const run = this.zoneAstrideRun;
    if (!run) {
      throw new Error("no zone edit is armed: call armZoneAstride() first");
    }
    this.zoneAstrideRun = null;

    await settle();
    const ring = (client.getZoneDraft()?.geometry.coordinates[0] ?? []).map(
      ([lng = Number.NaN, lat = Number.NaN]): [number, number] => [lng, lat],
    );
    const settledByPointer = run.settledByPointer();

    run.unsubscribe();
    client.endZoneEdit();
    await settle();

    return {
      netLayerDelta: totalLayers(map) - run.layersBefore,
      netSourceDelta: totalSources(map) - run.sourcesBefore,
      ring,
      settledByPointer,
    };
  }

  /**
   * armWaypointEdit opens a waypoint edit and hands the spec the pixel to click at.
   *
   * `waypointEngine.test.ts` fakes terra-draw at the engine's `createDraw` seam and leaves
   * "TerraDraw actually painting" to this spec. What a fake cannot reach is the gesture: the
   * MapLibre adapter listens for real pointer events on the canvas container, so the
   * `map.fire("click", …)` that drives the directions SDK's delegated handler two methods up
   * arrives nowhere near it. A click-to-drop is only provable against a browser dispatching a
   * real gesture at a real pixel, and that is Playwright's to make, so this half arms and
   * reports, and {@link readWaypointEdit} reads back.
   *
   * The coordinate is projected here rather than guessed by the spec, because a page pixel is
   * a function of the camera and the container: the harness knows both and a spec that hard-
   * coded one would be asserting against wherever the map happened to be pointing.
   */
  async armWaypointEdit(
    mode: string,
    seedLngLat: [number, number] | null,
  ): Promise<WaypointArmReport> {
    const { client, map } = this.require();

    map.jumpTo({ center: TARGET_LNG_LAT, zoom: 6 });
    await settle();

    const changes: { lngLat: [number, number] }[] = [];
    const unsubscribe = client.onWaypointDraftChange((change) => {
      changes.push({ lngLat: change.lngLat });
    });

    // Counted BEFORE the arm, so the deltas span the whole cycle the way every other behaviour
    // here measures one. Counting from the arm instead would read a seeded `update` session
    // (whose marker stands up with no gesture at all) as a teardown that removed a layer
    // nobody added.
    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);
    const before = await sampleSettled(map);

    client.beginWaypointEdit({
      initialColor: DRAFT_MARKER_COLOR,
      initialIcon: DRAFT_MARKER_ICON,
      initialLngLat: seedLngLat,
      mode: mode as Parameters<typeof client.beginWaypointEdit>[0]["mode"],
      waypointId: "wpt-1",
    });

    await settle();

    this.waypointRun = {
      changes,
      layersBefore,
      pixelBefore: before.pixel,
      sourcesBefore,
      unsubscribe,
    };

    const point = map.project(TARGET_LNG_LAT);

    return {
      clickPoint: [point.x, point.y],
      markerPresentBeforeClick: map.getLayer(DRAFT_MARKER_LAYER) !== undefined,
      pixelBefore: before.pixel,
    };
  }

  /**
   * readWaypointEdit reads back what the spec's clicks produced, then tears the edit down.
   *
   * The layer and source deltas span the whole cycle, arm included, because a seeded `update`
   * session stands its marker up with no gesture at all, so a count taken after the arm would
   * read that teardown as removing a layer nobody added. What both sessions must agree on is
   * that the map ends where it started.
   */
  async readWaypointEdit(): Promise<WaypointDropReport> {
    const { client, map } = this.require();
    const run = this.waypointRun;
    if (!run) {
      throw new Error("readWaypointEdit called with no armed waypoint edit");
    }

    const sample = await sampleUntilChanged(map, run.pixelBefore);

    const data = await sourceData(map, DRAFT_MARKER_SOURCE);
    const draftFeatureCount =
      data?.type === "FeatureCollection" ? data.features.length : data === undefined ? 0 : 1;

    const spriteId = waypointIconImageId(DRAFT_MARKER_ICON, DRAFT_MARKER_COLOR);
    const report: WaypointDropReport = {
      draftCount: run.changes.length,
      draftFeatureCount,
      lastLngLat: run.changes.at(-1)?.lngLat ?? null,
      markerPresent: map.getLayer(DRAFT_MARKER_LAYER) !== undefined,
      netLayerDelta: 0,
      netSourceDelta: 0,
      pixel: sample.pixel,
      pixelBefore: run.pixelBefore,
      spriteId,
      spriteRegistered: map.hasImage(spriteId),
    };

    run.unsubscribe();
    client.endWaypointEdit();
    await settle();

    this.waypointRun = null;

    return {
      ...report,
      netLayerDelta: totalLayers(map) - run.layersBefore,
      netSourceDelta: totalSources(map) - run.sourcesBefore,
    };
  }

  /**
   * armSegmentClicks opens an EMPTY freehand segment edit and hands the spec three page pixels.
   *
   * `segmentEngine.test.ts` fakes terra-draw at `createDraw` and leaves two things to a
   * Playwright spec: "TerraDraw actually painting, real pointerup→click timing". The second is
   * the one only a browser can settle. This engine deliberately gives a freehand line the
   * DIRECTIONS grammar (one click, one point, Save completes it, no native draw session and no
   * finish gesture), and a grammar is a statement about EVENT TIMING, which a fake that calls
   * the store API directly does not have. {@link proveAddWaypointOnClick} drives directions mode
   * alone, through `map.fire`, which terra-draw never sees.
   *
   * Empty rather than seeded, so every vertex the read counts came from a gesture.
   */
  async armSegmentClicks(): Promise<SegmentClickArmReport> {
    const { client, map } = this.require();

    map.jumpTo({ center: TARGET_LNG_LAT, zoom: 6 });
    await settle();

    // The HIGH-WATER mark, for the reason `proveAddWaypointOnClick` states: the teardown emits
    // one final draft carrying no vias, so a reader keeping the latest value reports zero for a
    // run that drew a line.
    let highWater = 0;
    const unsubscribe = client.onSegmentDraftChange((draft) => {
      highWater = Math.max(highWater, draft.vias.length);
    });

    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);
    const before = await sampleSettled(map);

    client.beginSegmentEdit(linestringOptions({ seedVias: [] }));
    await settle();

    // Three points spread around the target, far enough apart that terra-draw cannot read the
    // second as a double-click on the first, which is precisely the grammar under test.
    const origin = map.project(TARGET_LNG_LAT);
    const clickPoints: Array<[number, number]> = [
      [origin.x - 120, origin.y - 80],
      [origin.x, origin.y],
      [origin.x + 120, origin.y + 80],
    ];

    this.segmentClickRun = {
      highWaterVias: () => highWater,
      layersBefore,
      pixelBefore: before.pixel,
      sourcesBefore,
      unsubscribe,
    };

    return { clickPoints, pixelBefore: before.pixel };
  }

  /**
   * proveOverlayReplay paints one family, forces a base-map switch through it, and reads the
   * canvas on both sides.
   *
   * `replayAfterStyleReload` exists on every one of these, and {@link proveStyleReplay} drives it
   * for the two segment modes alone. A restyle is not an exotic event (a terrain toggle is one),
   * and `setStyle` wipes every source and layer the client added, so a family whose replay is
   * missing or incomplete has its overlay removed from a map that is otherwise working perfectly.
   *
   * The reading is a PIXEL on both sides rather than a layer count, and {@link proveStyleReplay}
   * is the reason to say why: a count proves the replay added something again. A replay that
   * adds a source again and forgets to seed it leaves a layer bound to an empty feature
   * collection, which counts as one layer and paints nothing, and that is the more likely half
   * to forget, because adding is the line a reader sees and seeding is the line they have to
   * remember.
   */
  async proveOverlayReplay(family: OverlayFamily): Promise<OverlayReplayReport> {
    const { client, map } = this.require();

    map.jumpTo({ center: TARGET_LNG_LAT, zoom: 6 });
    await settle();

    const before = await sampleSettled(map);
    const prefix = this.showOverlay(family);

    await settle();
    const shown = await sampleUntilChanged(map, before.pixel);

    await afterStyleSwap(client, map);

    // The cause, not a frame count: the replay runs on `style.load` and may land a frame or two
    // behind the style it lands on. Bounded, so a family that re-adds nothing is reported as
    // the zero it settled on rather than as a spec timeout naming neither the family nor why.
    await until(() => countLayersByPrefix(map, prefix) > 0);
    await settle();

    const afterReload = await sampleUntilChanged(map, before.pixel);
    const layersAfterReload = countLayersByPrefix(map, prefix);

    // Caught rather than thrown. Tearing an overlay down after a restyle that dropped it
    // reaches a library writing to sources the switch removed, and a probe that let that
    // escape would report a TypeError from a teardown in place of the replay reading the
    // caller asked for: the same defect, named as something else and one call later. The
    // spec asserts it null; catching it here is what lets the spec name it.
    let teardownError: string | null = null;
    try {
      this.hideOverlay(family);
    } catch (error) {
      teardownError = error instanceof Error ? error.message : String(error);
    }
    await settle();

    return {
      layersAfterReload,
      pixelAfterReload: afterReload.pixel,
      pixelBefore: before.pixel,
      pixelWhileShown: shown.pixel,
      teardownError,
    };
  }

  /**
   * showOverlay paints one family and returns the layer prefix it namespaces under.
   *
   * The families are arranged through their own published commands rather than through one
   * generic seam, because there is no generic seam: an edit is begun, a preview is set, a
   * highlight is rendered. What they share is only the thing under test: a restyle must not
   * take any of them off the map.
   */
  private showOverlay(family: OverlayFamily): string {
    const { client } = this.require();

    switch (family) {
      case "boundary":
        client.beginBoundaryEdit({ color: BOUNDARY_DRAFT_COLOR, featureId: "region-1" });
        client.applyBoundaryDraft(WORLD_BBOX);

        return BOUNDARY_TERRADRAW_PREFIX;
      case "itineraryPreview":
        client.setItineraryPreview(previewRender);

        return PREVIEW_PREFIX;
      case "searchHighlight":
        client.setSearchHighlight(wayWithPolyline);

        return SEARCH_HIGHLIGHT_PREFIX;
      case "waypoint":
        client.beginWaypointEdit({
          initialColor: DRAFT_MARKER_COLOR,
          initialIcon: DRAFT_MARKER_ICON,
          initialLngLat: TARGET_LNG_LAT,
          mode: "point",
          waypointId: "wpt-1",
        });

        return DRAFT_MARKER_LAYER;
      case "zone":
        client.beginZoneEdit({
          color: ZONE_DRAFT_COLOR,
          featureId: "zone-1",
          mode: "polygon",
          seedGeometry: worldDraft,
        });

        return ZONE_TERRADRAW_PREFIX;
    }
  }

  /** hideOverlay tears one family down, so the next probe starts on a clean style. */
  private hideOverlay(family: OverlayFamily): void {
    const { client } = this.require();

    switch (family) {
      case "boundary":
        client.endBoundaryEdit();
        break;
      case "itineraryPreview":
        client.setItineraryPreview(null);
        break;
      case "searchHighlight":
        client.setSearchHighlight(null);
        break;
      case "waypoint":
        client.endWaypointEdit();
        break;
      case "zone":
        client.endZoneEdit();
        break;
    }
  }

  /**
   * proveAnimatedPaint reads one animated surface's paint property twice, a span of frames
   * apart, and reports both.
   *
   * Each animator's own logic is covered by injection: the unit test hands it a predicate and a
   * manual clock and steps the loop. What injection cannot reach is the DEFAULT behind the
   * predicate (a `matchMedia("(prefers-reduced-motion: reduce)")` read), and that read is the
   * whole of the feature for the user who set the preference. happy-dom is no help either: its
   * `matchMedia` answers `false` for every query, so a DOM test can exercise one branch of the
   * default and never the other.
   *
   * The wait is bounded and on the CHANGE rather than on a frame count, so the moving case
   * costs one step of the loop and the still case costs the budget and reports the two readings
   * it settled on. A fixed number of frames would have to guess both the animator's cadence and
   * the browser's, and would report a dropped frame as a held property.
   */
  async proveAnimatedPaint(surface: AnimatedSurface): Promise<MotionReport> {
    const { client, map } = this.require();

    const [layerId, property] =
      surface === "directionFlow"
        ? ([DIRECTION_FLOW_LAYER, "line-dasharray"] as const)
        : ([PEER_DRAFT_HALO_LAYER, "line-opacity"] as const);

    if (surface === "directionFlow") {
      client.beginSegmentEdit(linestringOptions());
    } else {
      client.setPeerDraft(peerDraftEntity, peerDraftLine, PEER_DRAFT_COLOR);
    }

    await settle();
    await until(() => map.getLayer(layerId) !== undefined);

    const read = (): unknown => (map.getPaintProperty(layerId, property) as unknown) ?? null;

    const first = read();
    const deadline = performance.now() + MOTION_SAMPLE_BUDGET_MS;
    let second = first;
    while (JSON.stringify(second) === JSON.stringify(first) && performance.now() < deadline) {
      await nextFrame();
      second = read();
    }

    if (surface === "directionFlow") {
      client.endSegmentEdit();
    } else {
      client.clearPeerDraft(peerDraftEntity);
    }
    await settle();

    return {
      first,
      // The page's own answer, so a spec can prove the emulation reached it. A test asserting
      // the held case against a page that was never asked to hold still would pass or fail on
      // how fast the machine was.
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      second,
    };
  }

  /**
   * proveSearchHighlight renders one rung of the `way` fallback chain and reads which
   * primitive appeared.
   *
   * What `searchHighlight.ts` is, is the chain: a polyline when the way carries two or more
   * vertices, a dashed rectangle when it carries only a non-degenerate bbox, and the generic pin
   * when it carries neither. Each rung is a different layer (a line, a dashed line, a symbol
   * stamping the pin's sprite), so which one appeared is the assertion, and "something rendered"
   * is not.
   *
   * The degenerate inputs are the interesting half. A ONE-vertex coordinate list is a list that
   * looks drawable and renders a line of zero length; a zero-area bbox is a rectangle that
   * renders as nothing. Both reach a renderer perfectly happily and both draw an empty map.
   */
  async proveSearchHighlight(variant: SearchHighlightVariant): Promise<SearchHighlightReport> {
    const { client, map } = this.require();

    map.jumpTo({ center: TARGET_LNG_LAT, zoom: 6 });
    await settle();

    const before = await sampleSettled(map);

    client.setSearchHighlight(
      variant === "polyline"
        ? wayWithPolyline
        : variant === "bounds"
          ? wayWithBounds
          : wayWithNeither,
    );
    await settle();

    const sample =
      variant === "polyline"
        ? await sampleUntilChanged(map, before.pixel)
        : await sampleCenterOnRender(map);

    // The whole frame as well as the centre, because the rectangle rung has no centre to read:
    // an outline never crosses the middle of its own bounding box, and a DASHED outline is
    // present-or-absent at any single point along the edge it does cross. The polyline rung is
    // laid across the centre by construction and keeps the stronger, positional reading.
    //
    // Sampled until it finds something rather than once, bounded, for the reason every other
    // wait here is on a cause: a layer added this frame paints on a later one, and how much
    // later depends on what else the machine is doing. A single read reports an empty frame
    // only when the whole suite runs, which is a test measuring the load rather than the chain.
    const coverageDeadline = performance.now() + CONDITION_TIMEOUT_MS;
    let coverage = await sampleCoverageOnRender(map, before.pixel);
    while (coverage.differing === 0 && performance.now() < coverageDeadline) {
      await nextFrame();
      coverage = await sampleCoverageOnRender(map, before.pixel);
    }

    const report: SearchHighlightReport = {
      boundsLayerPresent: map.getLayer(SEARCH_HIGHLIGHT_BOUNDS_LAYER) !== undefined,
      lineLayerPresent: map.getLayer(SEARCH_HIGHLIGHT_LINE_LAYER) !== undefined,
      paintedPixels: coverage.differing,
      pinLayerPresent: map.getLayer(SEARCH_HIGHLIGHT_PIN_LAYER) !== undefined,
      pixel: sample.pixel,
      pixelBefore: before.pixel,
    };

    client.setSearchHighlight(null);
    await settle();

    return report;
  }

  /** readSegmentClicks reads back what the spec's clicks drew, then tears the edit down. */
  async readSegmentClicks(): Promise<SegmentClickReport> {
    const { client, map } = this.require();
    const run = this.segmentClickRun;
    if (!run) {
      throw new Error("readSegmentClicks called with no armed segment edit");
    }

    const sample = await sampleUntilChanged(map, run.pixelBefore);
    const viaCount = run.highWaterVias();

    run.unsubscribe();
    client.endSegmentEdit();
    await settle();

    this.segmentClickRun = null;

    return {
      netLayerDelta: totalLayers(map) - run.layersBefore,
      netSourceDelta: totalSources(map) - run.sourcesBefore,
      pixel: sample.pixel,
      pixelBefore: run.pixelBefore,
      viaCount,
    };
  }

  /**
   * proveBoundaryDraw arms the rectangle editor, applies a box, and reads back whether the
   * canvas shows it.
   *
   * `boundaryEngine.test.ts` defers the same thing its zone sibling does, for the same reason,
   * and the boundary case has an extra edge: the seam speaks a {@link BoundingBox} rather than
   * a Polygon, so between the box a host hands in and the rectangle terra-draw paints there is
   * a conversion only a renderer shows the result of. A conversion that produced a degenerate
   * ring would arm cleanly, store a feature, and draw nothing.
   */
  async proveBoundaryDraw(): Promise<DrawPaintReport> {
    const { client, map } = this.require();

    // Over the box, for the reason stated in `proveZoneDraw`.
    map.jumpTo({ center: [0, 0], zoom: 1 });
    await settle();

    const layersBefore = totalLayers(map);
    const sourcesBefore = totalSources(map);
    const before = await sampleSettled(map);

    let draftIsPresent = false;
    const unsubscribe = client.onBoundaryDraftChange((draft) => {
      draftIsPresent = draft.bbox !== null;
    });

    client.beginBoundaryEdit({ color: BOUNDARY_DRAFT_COLOR, featureId: "region-1" });
    client.applyBoundaryDraft(WORLD_BBOX);

    await settle();

    const layersWhileEditing = countLayersByPrefix(map, BOUNDARY_TERRADRAW_PREFIX);
    const sample = await sampleUntilChanged(map, before.pixel);

    unsubscribe();
    client.endBoundaryEdit();
    await settle();

    return {
      draftIsPresent,
      layersWhileEditing,
      netLayerDelta: totalLayers(map) - layersBefore,
      netSourceDelta: totalSources(map) - sourcesBefore,
      painted: sample.painted,
      pixel: sample.pixel,
      pixelBefore: before.pixel,
    };
  }

  /**
   * proveHoverHitTests subscribes the way the studio does (the route's lines, its waypoints,
   * the zones) over real layers, walks a real pointer across them, and reads back what the
   * hit-tests cost and what each subscription heard.
   *
   * The pointer is DOM `mousemove` events on the canvas container, the element MapLibre
   * listens on, so the renderer builds its own map events from them. The burst is dispatched
   * in one task, which puts every move of it inside one animation frame.
   * `queryRenderedFeatures` is counted on the map itself, because a layer-scoped listener's
   * hit-test runs inside the renderer where nothing else can see it.
   */
  async proveHoverHitTests(): Promise<HoverHitTestReport> {
    const { client, map } = this.require();
    const canvas = map.getCanvas();
    const container = map.getCanvasContainer();
    const centerX = Math.round(canvas.clientWidth / 2);
    const centerY = Math.round(canvas.clientHeight / 2);
    const at = (x: number, y: number): Position => map.unproject([x, y]).toArray();

    // A leg across the centre, a waypoint standing on it, and a zone around the waypoint that
    // the leg runs out of on both sides. So the centre is over all three, a point 100 pixels
    // along the leg is over the leg alone, and a point 150 pixels below is over nothing.
    map.addSource(HOVER_SOURCE, {
      data: {
        features: [
          {
            geometry: {
              coordinates: [at(centerX - 160, centerY), at(centerX + 160, centerY)],
              type: "LineString",
            },
            properties: { kind: "segment", segment_id: "seg-1" },
            type: "Feature",
          },
          {
            geometry: { coordinates: at(centerX, centerY), type: "Point" },
            properties: { kind: "waypoint", waypoint_id: "wp-1" },
            type: "Feature",
          },
          {
            geometry: {
              coordinates: [
                [
                  at(centerX - 50, centerY - 50),
                  at(centerX + 50, centerY - 50),
                  at(centerX + 50, centerY + 50),
                  at(centerX - 50, centerY + 50),
                  at(centerX - 50, centerY - 50),
                ],
              ],
              type: "Polygon",
            },
            properties: { kind: "zone" },
            type: "Feature",
          },
        ],
        type: "FeatureCollection",
      },
      type: "geojson",
    });
    map.addLayer({
      filter: ["==", ["get", "kind"], "zone"],
      id: HOVER_ZONE_FILL_LAYER,
      paint: { "fill-color": "#fab005", "fill-opacity": 0.4 },
      source: HOVER_SOURCE,
      type: "fill",
    });
    map.addLayer({
      filter: ["==", ["get", "kind"], "zone"],
      id: HOVER_ZONE_LINE_LAYER,
      paint: { "line-color": "#fab005", "line-width": 2 },
      source: HOVER_SOURCE,
      type: "line",
    });
    map.addLayer({
      filter: ["==", ["get", "kind"], "segment"],
      id: HOVER_LINE_LAYER,
      paint: { "line-color": "#1c7ed6", "line-width": 8 },
      source: HOVER_SOURCE,
      type: "line",
    });
    map.addLayer({
      filter: ["==", ["get", "kind"], "segment"],
      id: HOVER_LINE_DASHED_LAYER,
      paint: { "line-color": "#ffffff", "line-dasharray": [2, 2], "line-width": 2 },
      source: HOVER_SOURCE,
      type: "line",
    });
    map.addLayer({
      filter: ["==", ["get", "kind"], "waypoint"],
      id: HOVER_POINT_LAYER,
      paint: { "circle-color": "#e8590c", "circle-radius": 10 },
      source: HOVER_SOURCE,
      type: "circle",
    });

    // The layers answer a hit-test once the source has tiled and a frame has drawn them. The
    // zone outline is off the centre by design, so it is read on the zone's left edge.
    const rendered = (): Set<string> =>
      new Set(
        [
          ...map.queryRenderedFeatures([centerX, centerY], { layers: HOVER_LAYERS }),
          ...map.queryRenderedFeatures([centerX - 50, centerY], { layers: HOVER_LAYERS }),
        ].map((feature) => feature.layer.id),
      );
    await until(() => rendered().size === HOVER_LAYERS.length);
    const layersRendered = rendered().size;

    const events: string[] = [];
    const unsubscribes = [
      client.onFeatureHover([HOVER_LINE_LAYER, HOVER_LINE_DASHED_LAYER], {
        onEnter: (hit) => events.push(`segment:enter:${String(hit.properties.segment_id)}`),
        onLeave: () => events.push("segment:leave"),
      }),
      client.onFeatureHover([HOVER_POINT_LAYER], {
        onEnter: (hit) => events.push(`waypoint:enter:${String(hit.properties.waypoint_id)}`),
        onLeave: () => events.push("waypoint:leave"),
      }),
      client.onFeatureHover([HOVER_ZONE_FILL_LAYER, HOVER_ZONE_LINE_LAYER], {
        onEnter: () => events.push("zone:enter"),
        onLeave: () => events.push("zone:leave"),
      }),
    ];

    // Counted from here, so the readiness queries above are not in the number.
    let hitTests = 0;
    const query = map.queryRenderedFeatures.bind(map);
    map.queryRenderedFeatures = ((...parameters: Parameters<typeof query>) => {
      hitTests += 1;

      return query(...parameters);
    }) as typeof map.queryRenderedFeatures;

    const rect = canvas.getBoundingClientRect();
    const pointer = (type: "mousemove" | "mouseout", x: number, y: number): void => {
      container.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          clientX: rect.left + x,
          clientY: rect.top + y,
        }),
      );
    };
    const frames = async (): Promise<void> => {
      await nextFrame();
      await nextFrame();
    };

    // The burst, inside one frame, closing in along the leg on the centre where the leg, the
    // waypoint and the zone all are. It starts off the waypoint, so a hit-test taken at an
    // earlier position of the burst hears no waypoint.
    for (let move = HOVER_BURST_MOVES - 1; move >= 0; move -= 1) {
      pointer("mousemove", centerX + move * HOVER_BURST_STEP_PX, centerY);
    }
    await frames();
    const hitTestsForBurst = hitTests;
    const cursorOverFeatures = canvas.style.cursor;

    // Along the leg and out of the zone: the waypoint and the zone are left, the leg is not.
    pointer("mousemove", centerX + 100, centerY);
    await frames();

    // Off everything.
    pointer("mousemove", centerX, centerY + 150);
    await frames();
    const cursorOffFeatures = canvas.style.cursor;

    // Back over all three, then out of the canvas with no move in between.
    pointer("mousemove", centerX, centerY);
    await frames();
    pointer("mouseout", centerX, centerY);
    await frames();
    const cursorAfterLeavingCanvas = canvas.style.cursor;

    for (const unsubscribe of unsubscribes) {
      unsubscribe();
    }
    map.queryRenderedFeatures = query;
    for (const layer of HOVER_LAYERS) {
      map.removeLayer(layer);
    }
    map.removeSource(HOVER_SOURCE);

    return {
      cursorAfterLeavingCanvas,
      cursorOffFeatures,
      cursorOverFeatures,
      events,
      hitTestsForBurst,
      layersRendered,
    };
  }
}

window.studioEditHarness = new StudioEditHarnessImpl();
