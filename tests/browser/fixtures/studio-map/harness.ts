import type { TileSchema } from "@mountaya/client";

import "@mountaya/elements/styles.css";

// A harness is no host: the editor's layer ids and zone styling are read from their source
// modules, which the package does not publish.
import {
  DIRECTION_ARROW_IMAGE_ID,
  ZONE_CLOCK_IMAGE_ID,
} from "../../../../packages/elements/src/editor/rules/icons.js";
import {
  ZONE_FILL_OPACITY,
  ZONE_INACTIVE_FILL_OPACITY,
  zoneActiveExpression,
  zoneClockVisibilityFilter,
  zoneStripeFillPattern,
} from "../../../../packages/elements/src/editor/rules/zoneTimeStyling.js";
import { centerPoint, sampleCenterOnRender } from "../canvasSample";
import { createTestMap, type TestMap } from "../testMap";
import type {
  EmphasisRewriteReport,
  ErrorReport,
  FixedSpriteName,
  FixedSpriteReport,
  FramingOptions,
  FramingReport,
  LayerSpecReport,
  LineWidthBaseKind,
  PaintSampleReport,
  QueryScopingReport,
  StudioMapHarness,
  TerrainSwitchReport,
  TileBustReport,
  ZoneTimeReport,
  ZoneWindowFixture,
} from "./window";

// The harness never imports maplibre-gl, and that is an assertion rather than a style: the
// renderer types it needs flow through the createTestMap seam beside it (the raw map handle is
// TestMap["map"] and the style document is createTestMap's own style parameter), so a second
// copy of the module cannot arrive through this file. Deduping states the same requirement to
// the bundler; this states it to the reader.
type HarnessMap = TestMap["map"];
type HarnessStyle = Parameters<typeof createTestMap>[1];
/**
 * The filter shape MapLibre accepts, derived from the map handle for the reason above rather
 * than imported: `zoneActiveExpression` is published as an EXPRESSION, and a layer filter is
 * the one place an expression has to be spelled as a filter, which is the same narrowing
 * `zoneClockVisibilityFilter` performs and the same posture `tileLayerSpec` takes.
 */
type HarnessFilter = NonNullable<Parameters<HarnessMap["setFilter"]>[1]>;

/**
 * The harness mounts the real MapLibreClient over a controlled, fully-offline
 * scene and exposes a serializable command surface on window for the studio-map
 * specs to drive. Every behaviour runs against the production client, the real
 * layer-spec builders and the real styleimagemissing sprite generator, so a crash
 * the FakeMap unit tests cannot reach (a paint expression MapLibre rejects, a
 * sprite glyph that fails to rasterize, a style-reload race) surfaces here against
 * a true WebGL context. No tile network: every source is inline GeoJSON or an
 * inline style document, so the only thing that can paint the canvas is a working
 * renderer.
 */

/** The box `proveFraming` frames, as west, south, east, north: a valley a few kilometres wide. */
const FRAMED_BOX: [number, number, number, number] = [6.86, 45.83, 6.91, 45.9];

/** How long `proveFraming` waits for a camera that never comes to rest, in milliseconds. */
const FRAMING_REST_TIMEOUT_MS = 3_000;

/** How many frames `proveFraming` lets the renderer draw once the camera is at rest. */
const FRAMING_REST_FRAMES = 5;

/**
 * Resolves once the camera has stopped moving and the renderer has drawn a few frames more.
 *
 * Frames and not a timer, because the failure this waits out happens in one: an ease handed no
 * duration computes its progress as not a number and throws from the render frame after the
 * call returned. The timeout is for a camera that failure leaves moving for ever.
 */
const cameraAtRest = (map: HarnessMap): Promise<void> =>
  new Promise((resolve) => {
    const started = performance.now();
    let resting = 0;
    const check = () => {
      resting = map.isMoving() ? 0 : resting + 1;
      if (resting >= FRAMING_REST_FRAMES || performance.now() - started > FRAMING_REST_TIMEOUT_MS) {
        resolve();

        return;
      }

      requestAnimationFrame(check);
    };

    requestAnimationFrame(check);
  });

// The solid background every base style paints so the canvas is never blank even
// before a fixture lands. Distinct from the fixture fill colours so a centre-pixel
// read can tell background from a painted feature.
const BASE_BACKGROUND = "rgb(0, 0, 255)";
// The inline-GeoJSON fill colour the tile-on-load behaviour paints over the whole
// world; a red centre pixel proves the data layer rendered on the GL context.
const WORLD_FILL = "rgb(255, 0, 0)";
// A second fill colour the terrain-switch behaviour paints, distinct from the
// first so a survival check reads the replayed fixture rather than a stale frame.
const SURVIVED_FILL = "rgb(0, 200, 0)";

// The zone time-bound fixture's ids, spelled once so the layer teardown between the query
// half and the pattern half cannot drift from the layer it is taking down.
const ZONE_SOURCE_ID = "harness-zones";
const ZONE_ACTIVE_LAYER_ID = "harness-zones-active";
const ZONE_INACTIVE_LAYER_ID = "harness-zones-inactive";
const ZONE_STRIPE_LAYER_ID = "harness-zones-stripe";

// The colour the zone probe fills paint. Distinct from every other fixture colour here so a
// pixel read can never confuse a zone with the world fill or the survival fixture.
const ZONE_PROBE_FILL = "rgb(255, 200, 0)";

// The stripe image's own colour, fully opaque, so a resolved `fill-pattern` is unmistakable on
// the canvas and an unresolved one is the background. A real diagonal stripe would put its own
// transparent gaps between the assertion and the answer.
const STRIPE_RGBA: [number, number, number, number] = [255, 0, 255, 255];

// The stripe tile's edge. Small because nothing about it is being measured except that the
// renderer found it under the id the `concat` expression built.
const STRIPE_IMAGE_SIZE = 8;

/** solidImage builds a uniformly-coloured tile for `map.addImage`. */
const solidImage = (rgba: readonly [number, number, number, number]): ImageData => {
  const data = new Uint8ClampedArray(STRIPE_IMAGE_SIZE * STRIPE_IMAGE_SIZE * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data.set(rgba, offset);
  }

  return new ImageData(data, STRIPE_IMAGE_SIZE, STRIPE_IMAGE_SIZE);
};

// A polygon spanning (almost) the whole world; at zoom 0 and centre [0,0] it covers
// the viewport centre, so its fill is the centre pixel when it paints.
const worldPolygon: GeoJSON.Feature = {
  geometry: {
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
  },
  properties: {},
  type: "Feature",
};

/** baseStyle is the inline offline base: a solid background and nothing else. */
const baseStyle = (): HarnessStyle => ({
  layers: [{ id: "bg", paint: { "background-color": BASE_BACKGROUND }, type: "background" }],
  sources: {},
  version: 8,
});

/**
 * styleDataUrl encodes an inline style document as a data: URL so setBaseTerrain, which loads
 * its styleUrl wholesale through map.setStyle, can run fully offline. The terrain-switch
 * behaviour hands this in place of a network style URL.
 */
const styleDataUrl = (style: HarnessStyle): string =>
  `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(style))}`;

/**
 * demTileJsonUrl encodes a well-formed raster-dem TileJSON as a data: URL so
 * bakeTerrain's `raster-dem` source has the `tiles` array the renderer expects.
 * The tile URLs are unreachable (the offline scene serves no DEM), so the tiles
 * fail to load (which the error classification tags and the assertions ignore), but
 * the TileJSON document itself is valid, so the bake does not crash reading an
 * absent tiles list. The terrain block lands on the reloaded style regardless of
 * whether a tile ever downloads.
 */
const demTileJsonUrl = (): string =>
  `data:application/json;charset=utf-8,${encodeURIComponent(
    JSON.stringify({
      bounds: [-180, -85, 180, 85],
      maxzoom: 14,
      minzoom: 0,
      tilejson: "2.2.0",
      tiles: ["https://tiles.invalid/v1/dem/{z}/{x}/{y}.png"],
    }),
  )}`;

/** The itinerary manifest's source and line layer ids, spelled once so the probes cannot drift. */
const ITINERARY_SOURCE_ID = "harness-itineraries";
const ITINERARY_LINE_LAYER = "harness-itineraries/lines";

/**
 * How long to keep watching an itinerary source's tile URLs after the first bust lands.
 *
 * The claim is exactly-once, and a watch that closed as soon as the first bust arrived could
 * not tell one from two. It starts on the first transition rather than on arming, so a slow
 * first bust does not eat the window a second one would have to appear in.
 */
const TILE_BUST_SETTLE_MS = 750;

// The manifest's own paint shape, derived rather than restated: a `line-width` the contract
// permits and this fixture does not is a fixture testing something the renderer never receives.
type HarnessPaint = NonNullable<TileSchema.TileSource["layers"][number]["paint"]>;
type HarnessLineWidth = NonNullable<HarnessPaint["line-width"]>;

/**
 * itineraryTileSource is a faithful itinerary manifest source: a line layer bound
 * to the itinerary_lines source-layer whose line-width is the real manifest's
 * zoom interpolation (["interpolate", ["linear"], ["zoom"], …]) and a points
 * symbol layer bound to itinerary_points. The zoom-interpolated width is the exact
 * ["zoom"]-class expression the emphasis paint override must keep valid: the
 * crash class FakeMap cannot exercise because it never feeds the expression to a
 * real renderer. The tiles URL is never fetched (the layers carry no data in this
 * offline scene); the source exists so addTileSources builds real specs through
 * tileLayerSpec and the emphasis override rewrites a live layer's paint.
 */
const itineraryTileSource = (
  lineWidth: HarnessLineWidth = ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 6],
): TileSchema.TileSource => ({
  id: ITINERARY_SOURCE_ID,
  layers: [
    {
      id: ITINERARY_LINE_LAYER,
      key: "itinerary_lines",
      layout: null,
      paint: {
        "line-color": "#1c7ed6",
        "line-width": lineWidth,
      },
      source: "harness-itineraries",
      source_layer: "itinerary_lines",
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    },
    {
      id: "harness-itineraries/points",
      key: "itinerary_points",
      layout: null,
      paint: null,
      source: "harness-itineraries",
      source_layer: "itinerary_points",
      type: "symbol",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.invalid/v1/itineraries/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/**
 * lineWidthBase builds one manifest `line-width` per shape the emphasis rewrite branches on.
 *
 * The zoom curves carry `["zoom"]` in the ONE position MapLibre allows it (the direct input of
 * a top-level interpolate or step), because that is the constraint the rewrite exists to
 * preserve, and a fixture that put it anywhere else would be rejected before the transform ran.
 *
 * `case` is the branch with no zoom in it at all, which is what makes it the fall-through: the
 * rewrite cannot know where a zoom reference sits inside an expression it does not recognise,
 * so it declines to wrap rather than emit something the renderer will refuse.
 */
const lineWidthBase = (kind: LineWidthBaseKind): HarnessLineWidth => {
  switch (kind) {
    case "case":
      return ["case", ["==", ["get", "itinerary_id"], "harness-itinerary"], 6, 2];
    case "interpolate":
      return ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 6];
    case "interpolateHcl":
      return ["interpolate-hcl", ["linear"], ["zoom"], 10, 2, 16, 6];
    case "interpolateLab":
      return ["interpolate-lab", ["linear"], ["zoom"], 10, 2, 16, 6];
    case "number":
      return 4;
    case "step":
      return ["step", ["zoom"], 2, 12, 4, 16, 6];
  }
};

/**
 * overlayTileSource mirrors a vector overlay manifest (the temperature overlay's
 * shape): a fill layer whose fill-color is a data-driven interpolation
 * (["interpolate", ["linear"], ["get", "minValue"], …]), a second expression
 * class the renderer must accept. Like the itinerary source its tiles are never
 * fetched; it exists so addTileSources runs the real fill spec through a live
 * style and any rejected expression fires the map error listener.
 */
const overlayTileSource = (): TileSchema.TileSource => ({
  id: "harness-overlay",
  layers: [
    {
      id: "harness-overlay/fill",
      key: "harness-overlay-fill",
      layout: null,
      paint: {
        "fill-antialias": false,
        "fill-color": [
          "interpolate",
          ["linear"],
          ["get", "minValue"],
          -20,
          "#2166ac",
          0,
          "#f7f7f7",
          30,
          "#b2182b",
        ],
        "fill-opacity": 0.8,
      },
      source: "harness-overlay",
      source_layer: "contours",
      type: "fill",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.invalid/v1/temperature/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/**
 * nextFrame yields one animation frame.
 *
 * It is deliberately NOT `client.waitForRender()`: that resolves on map IDLE, which
 * additionally requires every requested tile to have painted. This scene points its sources
 * at unreachable hosts on purpose, so once one is added the map never reaches idle and an
 * idle wait hangs until the spec times out. Inline GeoJSON paints on a frame, which is both
 * sufficient and reachable.
 */
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

/**
 * How long to wait for a condition the map reaches asynchronously before giving up.
 *
 * Bounded rather than open-ended so a condition that never arrives is reported by the
 * assertion that wanted it, with the state it settled on, instead of by a spec timeout that
 * names nothing.
 *
 * Twenty seconds, well inside a spec's sixty: a machine under load (measured at a load average of
 * 27, the suite on several workers) tiles and draws a fresh GeoJSON layer more than five seconds
 * after it is added, and a wait that gives up first reads a layer that is on its way as absent.
 */
const CONDITION_TIMEOUT_MS = 20_000;

/**
 * until resolves once `condition` holds, polling on animation frames, or after
 * CONDITION_TIMEOUT_MS.
 *
 * It waits for the cause rather than counting frames, and the difference is not a longer
 * wait: it is waiting for the right thing. `addTileSources` queues each source onto a
 * serialized write chain, so how many frames a mount takes depends on what is ahead of it;
 * two frames cover one source and never two. `waitForRender` is not the answer either, for the
 * reason the callers below state: it resolves on idle, and these scenes point at tile URLs
 * that are unreachable by design, so they never reach idle at all.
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

/** How long to wait for a swapped style before giving up and reporting it. */
const STYLE_LOAD_TIMEOUT_MS = 10_000;

/**
 * StudioMapHarnessImpl owns the test map for the page's lifetime and implements
 * every behaviour the specs read. It records map error events from construction so
 * a paint expression the renderer rejects is reported rather than swallowed.
 */
class StudioMapHarnessImpl implements StudioMapHarness {
  private testMap: TestMap | null = null;
  private readonly errors: ErrorReport[] = [];

  /**
   * awaitStyleLoad resolves when the map reports the swapped style, or records a failure and
   * gives up after a bounded wait.
   *
   * It reports rather than throws so a spec that hangs here fails on the assertion it was
   * actually making, with the timeout in `errors` explaining why: a rejected promise here
   * would surface as an unrelated stack from whichever step happened to be awaiting.
   */
  private async awaitStyleLoad(): Promise<void> {
    const { map } = this.require();

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        map.off("style.load", onLoad);
        this.errors.push({
          isTileFetch: false,
          message: `the style did not load within ${STYLE_LOAD_TIMEOUT_MS}ms`,
        });
        resolve();
      }, STYLE_LOAD_TIMEOUT_MS);

      const onLoad = (): void => {
        clearTimeout(timer);
        resolve();
      };

      map.once("style.load", onLoad);
    });
  }

  /**
   * init builds the real client over the offline base style and starts recording
   * renderer errors. The specs await it before driving any behaviour.
   */
  async init(): Promise<void> {
    const container = document.getElementById("map");
    if (!container) {
      throw new Error("harness container #map is missing");
    }

    const testMap = await createTestMap(container, baseStyle());
    testMap.map.on("error", (event) => {
      const message = String(event.error?.message ?? event);
      // The fixture sources point at unreachable tile URLs (the offline scene
      // serves no tiles), so MapLibre raises an AJAXError per missing tile. These
      // are expected and unrelated to paint-expression validity, so they are
      // tagged and the expression assertion ignores them.
      const isTileFetch = message.includes("AJAXError") || message.includes("Failed to fetch");
      this.errors.push({ isTileFetch, message });
    });

    this.testMap = testMap;
  }

  private require(): TestMap {
    if (!this.testMap) {
      throw new Error("harness not initialized: call init() first");
    }

    return this.testMap;
  }

  /**
   * renderInlineGeoJson adds an inline-GeoJSON world fill, awaits the real
   * client.waitForRender(), and samples the centre pixel. A red centre proves
   * the GL context rasterized the data layer with no style-reload race on the
   * freshly-loaded style. Returns the sample plus any errors recorded so far.
   */
  async renderInlineGeoJson(): Promise<PaintSampleReport & { errors: ErrorReport[] }> {
    const { client, map } = this.require();

    map.addSource("harness-world", { data: worldPolygon, type: "geojson" });
    map.addLayer({
      id: "harness-world-fill",
      paint: { "fill-color": WORLD_FILL, "fill-opacity": 1 },
      source: "harness-world",
      type: "fill",
    });

    await client.waitForRender();

    return { ...(await sampleCenterOnRender(map)), errors: [...this.errors] };
  }

  /**
   * switchTerrain swaps the base style through the real setBaseTerrain (a setStyle
   * that bakes the DEM through transformStyle), passing a DEM url so the relief is
   * baked, then adds an inline fixture fill onto the new style again and awaits idle.
   * It reports whether the fixture still paints after the reload (the survival
   * the FakeMap cannot prove because it never reloads a real style), whether
   * the baked terrain block landed on the new style, and any errors recorded.
   */
  async switchTerrain(): Promise<TerrainSwitchReport> {
    const { client, map } = this.require();

    const nextStyle = baseStyle();
    client.setBaseTerrain({
      // A well-formed raster-dem TileJSON (data: URL) so transformStyle bakes a
      // real terrain block; the DEM tiles are unreachable but the TileJSON parses,
      // so the bake lands the terrain without a missing-tiles crash.
      demUrl: demTileJsonUrl(),
      styleUrl: styleDataUrl(nextStyle),
    });

    // setBaseTerrain reloads the style asynchronously, and the survival fixture has to land
    // on the NEW style rather than the one being torn down, so wait for the style itself,
    // not for the map to go quiet.
    //
    // Deliberately NOT client.waitForRender(): that resolves on map IDLE, which additionally
    // requires every requested tile to have painted. This scene bakes a terrain whose DEM
    // tiles are unreachable on purpose, and MapLibre keeps asking for them, so the map never
    // reaches idle and an idle wait hangs until the spec times out. The style is a data: URL
    // and always parses, which makes style.load both sufficient and certain.
    await this.awaitStyleLoad();

    map.addSource("harness-survived", { data: worldPolygon, type: "geojson" });
    map.addLayer({
      id: "harness-survived-fill",
      paint: { "fill-color": SURVIVED_FILL, "fill-opacity": 1 },
      source: "harness-survived",
      type: "fill",
    });

    // Wait for the fixture's DATA, then sample the canvas. Idle is unusable here for the
    // reason above, and the pixel is unusable as the wait: the base style paints a solid
    // background, so `painted` is already true on the first frame and a wait on it returns
    // before the fixture exists. A frame count is no better, because the reloaded style bakes
    // a terrain whose DEM never answers and no count can know how many frames pass before the
    // new layer reaches the canvas.
    //
    // So the wait is on the cause (the inline source is loaded and its feature is in the
    // render tree under the sample point) and the assertion is on the effect (the GL context
    // rasterized it green). Those are genuinely different claims: a layer that is queryable
    // but never rasterizes, which is exactly what a broken style reload would leave behind,
    // fails the assertion with the background colour in the report.
    await until(
      () =>
        map.isSourceLoaded("harness-survived") &&
        map.queryRenderedFeatures(centerPoint(map), { layers: ["harness-survived-fill"] }).length >
          0,
    );

    const sample = await sampleCenterOnRender(map);
    const terrainBaked = map.getTerrain() !== null && map.getTerrain() !== undefined;

    return {
      errors: [...this.errors],
      painted: sample.painted,
      pixel: sample.pixel,
      terrainBaked,
    };
  }

  /**
   * loadRealLayerSpecs adds the faithful itinerary and overlay manifest sources
   * through the real client.addTileSources (which builds every spec through the real
   * tileLayerSpec), then drives the emphasis override so scaleLineWidth wraps the
   * itinerary line's ["zoom"] interpolation: the precise transform that, done
   * wrong, buries ["zoom"] below the top level and MapLibre rejects. It awaits
   * idle and reports the layers MapLibre actually accepted (present in the live
   * style) plus any error the renderer raised. An empty errors list with both
   * expression-bearing layers present is the pass.
   */
  async loadRealLayerSpecs(): Promise<LayerSpecReport> {
    const { client, map } = this.require();

    client.addTileSources([itineraryTileSource(), overlayTileSource()]);

    // Force the emphasis paint override to rebuild the itinerary line-width by
    // wrapping the manifest's zoom interpolation: the ["zoom"]-class expression
    // rewrite MapLibre rejects when the wrap is wrong.
    client.setItineraryEmphasis({ id: "harness-segment", mode: "segment" });

    // The condition, not a frame count, and not `waitForRender`. What this reports is which
    // layers MapLibre ACCEPTED into the style and whether it raised on any of them, and the
    // adds are QUEUED: `addTileSources` chains one serialized write per source, so the second
    // source lands some frames after the first. Two frames cover one source and report the
    // other as rejected. `waitForRender` is not the alternative: it resolves on idle, which
    // additionally requires every requested tile to have PAINTED, and these sources point at
    // tile URLs that are unreachable by design, so the scene never reaches idle.
    // `switchTerrain` avoids the same trap for the same reason.
    await until(() => {
      const ids = new Set(map.getStyle().layers.map((layer) => layer.id));

      return ids.has(ITINERARY_LINE_LAYER) && ids.has("harness-overlay/fill");
    });

    const style = map.getStyle();
    const presentLayerIds = new Set(style.layers.map((layer) => layer.id));

    // Read back the rewritten line-width so the report shows the wrapped zoom
    // interpolation MapLibre accepted at the top level rather than only asserting
    // no error fired.
    // The rewritten width is a MapLibre expression array (or a number); it crosses
    // back to the spec as unknown JSON, so the report types it loosely and the
    // spec asserts its shape.
    const lineWidth = map.getPaintProperty(ITINERARY_LINE_LAYER, "line-width");

    return {
      errors: [...this.errors],
      itineraryLinePresent: presentLayerIds.has(ITINERARY_LINE_LAYER),
      lineWidthExpression: (lineWidth as unknown) ?? null,
      overlayFillPresent: presentLayerIds.has("harness-overlay/fill"),
    };
  }

  /**
   * proveEmphasisRewrite drives the emphasis line-width rewrite over one base shape and reads
   * back what the renderer kept.
   *
   * `loadRealLayerSpecs` next door covers the manifest's own curve and one emphasis mode, which
   * leaves the branch table itself unexercised, and the branch table is where the rule lives.
   * MapLibre permits `["zoom"]` only as the direct input of a top-level interpolate or step, so
   * the rewrite cannot multiply a zoom-interpolated base: it has to push the factor into each
   * stop OUTPUT and leave the input alone. Every branch is a different way to get that wrong,
   * and every way to get it wrong produces a perfectly well-formed array.
   *
   * The reading is `getPaintProperty` rather than the transform's return, because the renderer
   * is the only thing that can say no. A refused expression leaves the property on its previous
   * value and raises on the error stream, so a rewrite that came back equal to the base is the
   * renderer rejecting it, and that is indistinguishable from the outside in any other way.
   */
  async proveEmphasisRewrite(kind: LineWidthBaseKind): Promise<EmphasisRewriteReport> {
    const { client, map } = this.require();
    const base = lineWidthBase(kind);

    client.addTileSources([itineraryTileSource(base)]);
    client.setItineraryEmphasis({ id: "harness-segment", mode: "segment" });

    // The condition rather than a frame count, for the reason `loadRealLayerSpecs` gives at
    // length: `addTileSources` serializes one write per source and this scene never reaches
    // idle, since its tile URLs are unreachable by design.
    await until(() => map.getStyle().layers.some((layer) => layer.id === ITINERARY_LINE_LAYER));

    // Guarded, because a base the renderer refuses outright never produces a layer at all:
    // `addLayer` validates the whole spec, so an expression that is illegal for this property
    // means the add is dropped and there is nothing to read a paint value off. MapLibre's own
    // `getPaintProperty` does not guard, so asking anyway would report that case as a TypeError
    // from inside the renderer rather than as the refusal it is.
    const present = map.getLayer(ITINERARY_LINE_LAYER) !== undefined;
    const width = present ? map.getPaintProperty(ITINERARY_LINE_LAYER, "line-width") : null;

    return {
      base: base as unknown,
      errors: [...this.errors],
      linePresent: present,
      rewritten: (width as unknown) ?? null,
    };
  }

  /**
   * proveSettledTileBust busts the itinerary tiles through the settled seam and records every
   * tile-URL template the source took while it did.
   *
   * What needs a browser here is the RACE. The seam arms two settle signals (MapLibre's `idle`
   * and a double-`requestAnimationFrame` fallback) precisely because neither is sufficient on
   * its own: a map with a render pending settles through the first, and a map that is already
   * settled never fires it again and settles through the second. A unit test with a fake map
   * decides which one arrives; only a real one has both arriving on their own schedule, and
   * only there can the guard between them be wrong.
   *
   * This scene settles through the FALLBACK, and deliberately so: its tile URLs are unreachable
   * by design, so the map never reaches idle at all. That is the path whose whole promise is
   * that it cannot hang, and the one a fake map has nothing to say about.
   *
   * The reading is per frame over a bounded window rather than a before and an after, because a
   * second bust needs somewhere to appear. One transition is the pass.
   */
  async proveSettledTileBust(bustToken: string | null): Promise<TileBustReport> {
    const { client, map } = this.require();

    client.addTileSources([itineraryTileSource()]);

    // Read off the serialized style rather than the source object, so what is recorded is the
    // template MapLibre will fetch with rather than a field a `setTiles` might not have reached.
    const template = (): string => {
      const source = map.getStyle().sources[ITINERARY_SOURCE_ID];

      return source !== undefined && "tiles" in source ? JSON.stringify(source.tiles) : "";
    };

    // Warmed through the SYNCHRONOUS bust first, and waited on until it takes. `addTileSources`
    // serializes its writes, and the set of bustable sources is derived from what the renderer
    // has finished mounting, so a layer appearing in the style is not yet the source being
    // bustable, and a settled bust armed in that window finds nothing to rewrite and returns
    // having done nothing wrong. Establishing the capability by cause rather than by waiting a
    // few frames is what keeps the sequence below a measurement instead of a race.
    await until(() => map.getLayer(ITINERARY_LINE_LAYER) !== undefined);
    const cold = template();
    client.refreshItineraryTiles("warm_probe");
    await until(() => template() !== cold);

    const templates: string[] = [template()];
    client.refreshItineraryTilesWhenSettled(bustToken ?? undefined);

    // Two phases in one loop, because the two halves of the claim have opposite deadlines. The
    // FIRST transition is waited for generously: the settle signal is three animation frames
    // away, and under a loaded machine with a software GL context a frame is not a fixed cost
    // (a fixed window here fails only when the whole suite runs, which is a test measuring the
    // machine). Once it lands, the watch stays open a further fixed span so a SECOND bust has
    // somewhere to appear, and closes on its own rather than burning the budget every run.
    const deadline = performance.now() + CONDITION_TIMEOUT_MS;
    let quietUntil: number | null = null;
    while (performance.now() < deadline) {
      await nextFrame();

      const current = template();
      if (current !== templates[templates.length - 1]) {
        templates.push(current);
        quietUntil = performance.now() + TILE_BUST_SETTLE_MS;
      }

      if (quietUntil !== null && performance.now() > quietUntil) {
        break;
      }
    }

    return { templates };
  }

  /**
   * proveFixedSprite drives the styleimagemissing resolver for one sprite the editor names as
   * a constant, and reads whether it came back and whether it drew.
   *
   * The composed ids are covered live by the editor harness's sprite walk, which reads what a
   * layer references and asks the map about it. These two cannot be covered that way in an
   * offline scene: a zone clock badge is only demanded when a zone FEATURE paints under it, and
   * this scene's tiles are unreachable by design, so the id is in the style and nothing ever
   * asks for it. The event is therefore raised directly, which is the same thing the renderer
   * does and the only half that can be wrong: a constant on one side and a matcher on the other.
   *
   * The pixel is the second half and not a flourish: `addImage` accepts a bitmap with nothing
   * in it, so a rasterization that produced an empty buffer registers under the right id,
   * reports present, and is indistinguishable from the working case to everything except a
   * frame.
   */
  async proveFixedSprite(which: FixedSpriteName): Promise<FixedSpriteReport> {
    const { client, map } = this.require();
    const imageId = which === "zoneClock" ? ZONE_CLOCK_IMAGE_ID : DIRECTION_ARROW_IMAGE_ID;
    const sourceId = `harness-fixed-src-${which}`;
    const layerId = `harness-fixed-layer-${which}`;

    map.addSource(sourceId, {
      data: { geometry: { coordinates: [0, 0], type: "Point" }, properties: {}, type: "Feature" },
      type: "geojson",
    });
    map.addLayer({
      id: layerId,
      layout: { "icon-allow-overlap": true, "icon-image": imageId, "icon-size": 4 },
      source: sourceId,
      type: "symbol",
    });

    // Two idle waits, for the reason `generateWaypointSprite` gives: the handler registers the
    // image asynchronously and then repaints, which may settle a frame after the first idle.
    await client.waitForRender();
    await client.waitForRender();

    const sample = await sampleCenterOnRender(map);

    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }

    if (map.getSource(sourceId)) {
      map.removeSource(sourceId);
    }

    return {
      hasImage: map.hasImage(imageId),
      imageId,
      painted: sample.painted,
      pixel: sample.pixel,
    };
  }

  /**
   * generateWaypointSprite drives the real styleimagemissing path for one icon: it
   * adds an inline point at the map centre and a symbol layer whose icon-image is
   * the section-icon-{icon}-{hex} id, which the client's registered handler
   * answers by rasterizing the icon's Lucide glyph in the colour through the real canvas.
   * It awaits idle (the handler repaints once the sprite lands) and reports whether
   * the sprite registered (map.hasImage) and whether the marker drew a non-blank
   * centre pixel. A missing glyph or a rasterization failure shows here as
   * hasImage=false or a blank pixel: the gap the unit test (which never reaches
   * the browser rasterization branch) leaves open.
   */
  async generateWaypointSprite(
    icon: string,
    hex: string,
  ): Promise<PaintSampleReport & { imageId: string; hasImage: boolean }> {
    const { client, map } = this.require();
    const imageId = `section-icon-${icon}-${hex}`;
    const sourceId = `harness-sprite-src-${icon}`;
    const layerId = `harness-sprite-layer-${icon}`;

    map.addSource(sourceId, {
      data: { geometry: { coordinates: [0, 0], type: "Point" }, properties: {}, type: "Feature" },
      type: "geojson",
    });
    map.addLayer({
      id: layerId,
      layout: { "icon-allow-overlap": true, "icon-image": imageId },
      source: sourceId,
      type: "symbol",
    });

    // The symbol references a not-yet-registered image, so MapLibre fires
    // styleimagemissing and the client's handler generates the sprite. Await idle
    // so the post-generation repaint has drawn before the pixel is read.
    await client.waitForRender();
    // A second idle wait covers the async rasterization: the handler adds the
    // image then triggers a repaint, which may settle on the frame after the
    // first idle resolves.
    await client.waitForRender();

    const sample = await sampleCenterOnRender(map);

    // Tear the fixture layer + source down so each icon's sprite is sampled on a
    // clean centre rather than on a stack of every symbol before it.
    if (map.getLayer(layerId)) {
      map.removeLayer(layerId);
    }

    if (map.getSource(sourceId)) {
      map.removeSource(sourceId);
    }

    return {
      hasImage: map.hasImage(imageId),
      imageId,
      painted: sample.painted,
      pixel: sample.pixel,
    };
  }

  /**
   * queryScoping proves setOverlayQueryLayers scoping. It adds a vector overlay
   * fixture as a fill layer, then with the overlay query layers SET to that layer
   * asserts queryOverlayFeaturesAt returns the fixture's properties; with the scope
   * CLEARED it asserts the same query is a clean no-op (empty). It also runs an
   * unscoped queryPoisAt to confirm the POI path is independent of the overlay
   * scope. Inline GeoJSON gives deterministic feature properties without a tile
   * fetch. Returns the counts the spec asserts.
   *
   * Note on the offline scene: queryRenderedFeatures reads the painted frame, and
   * a fill covering the centre is queryable at the centre pixel. The overlay
   * fixture carries a `minValue` property so the cleaned OverlayFeature is non-
   * empty (a feature whose only keys are internal/empty is dropped by design).
   */
  async queryScoping(): Promise<QueryScopingReport> {
    const { client, map } = this.require();

    map.addSource("harness-query-overlay", {
      data: { ...worldPolygon, properties: { minValue: 21.5, name: "harness-cell" } },
      type: "geojson",
    });
    map.addLayer({
      id: "harness-query-overlay-fill",
      paint: { "fill-color": "rgba(255, 0, 0, 0.4)", "fill-opacity": 0.4 },
      source: "harness-query-overlay",
      type: "fill",
    });

    await client.waitForRender();

    const center: [number, number] = [0, 0];

    client.setOverlayQueryLayers(["harness-query-overlay-fill"]);
    const scoped = client.queryOverlayFeaturesAt(center);

    client.setOverlayQueryLayers([]);
    const unscoped = client.queryOverlayFeaturesAt(center);

    const pois = client.queryPoisAt(center);

    return {
      poiCount: pois.length,
      scopedFeatureCount: scoped.length,
      scopedFeatures: scoped,
      unscopedFeatureCount: unscoped.length,
    };
  }

  /**
   * proveZoneTimeStyling hands the real zone time-bound expressions to MapLibre and reads back
   * what MapLibre decided.
   *
   * The unit test beside `zoneTimeStyling.ts` evaluates those builders with a hand-written
   * interpreter over the node kinds they emit (`all`, `<=`, `coalesce`, `get`, `concat`, `!`).
   * That is the right way to pin the boundary arithmetic without a map, and it has one blind
   * spot it cannot close from the inside: the interpreter is a SUBSTITUTE for the renderer, so
   * a node MapLibre rejects, or coerces differently, or resolves against a different notion of
   * an absent property, leaves the test agreeing with itself while the map is wrong. Nothing
   * about that failure is loud: an expression MapLibre refuses takes its layer out of the
   * style and paints nothing.
   *
   * So the readout is deliberately not a restatement of the expressions. Two fill layers differ
   * in nothing but their filter (one carries `zoneActiveExpression`, the other
   * `zoneClockVisibilityFilter`, which is its negation), and `queryRenderedFeatures` reports
   * which features survived each. Every zone is a world-spanning polygon in one source, so a
   * single query at the centre reaches all of them and the two lists partition the fixture.
   *
   * The stripe is the second half and needs a pixel rather than a query. A `fill-pattern` whose
   * id does not resolve renders nothing at all, with no throw and no error event (the exact
   * failure `sprites.ts` describes), so the only proof that `["concat", "zone-stripe-", ["get",
   * "level"]]` produced an id the renderer could find is that something appeared on the canvas.
   */
  async proveZoneTimeStyling(zones: ZoneWindowFixture[]): Promise<ZoneTimeReport> {
    const { map } = this.require();

    // The reference is read HERE, once, and every fixture window is built from it, so the
    // `now == start` and `now == end` cases are exact rather than a millisecond either side of
    // exact. The builders take epoch SECONDS, which is what the tile properties carry.
    const reference = Math.floor(Date.now() / 1000);

    const features: GeoJSON.Feature[] = zones.map((zone) => {
      // Each bound is OMITTED rather than set to null when the fixture leaves it out. That is
      // the unbounded zone as a tile actually carries it, and it is the case the coalesce in
      // the builder exists for: `["get", …]` on an absent key yields null, and a numeric
      // comparison against null throws in MapLibre rather than answering false.
      const properties: Record<string, number | string> = { level: zone.level, zone_id: zone.id };
      if (zone.startOffsetSeconds !== undefined) {
        properties.start_at = reference + zone.startOffsetSeconds;
      }

      if (zone.endOffsetSeconds !== undefined) {
        properties.end_at = reference + zone.endOffsetSeconds;
      }

      return { ...worldPolygon, properties };
    });

    map.addSource(ZONE_SOURCE_ID, {
      data: { features, type: "FeatureCollection" },
      type: "geojson",
    });

    // Two layers, one filter each, and the paint is identical on purpose: what differs between
    // them has to be the expression and nothing else, or the partition proves the paint.
    map.addLayer({
      filter: zoneActiveExpression(reference) as HarnessFilter,
      id: ZONE_ACTIVE_LAYER_ID,
      paint: { "fill-color": ZONE_PROBE_FILL, "fill-opacity": ZONE_FILL_OPACITY },
      source: ZONE_SOURCE_ID,
      type: "fill",
    });
    map.addLayer({
      filter: zoneClockVisibilityFilter(reference),
      id: ZONE_INACTIVE_LAYER_ID,
      paint: { "fill-color": ZONE_PROBE_FILL, "fill-opacity": ZONE_FILL_OPACITY },
      source: ZONE_SOURCE_ID,
      type: "fill",
    });

    // The cause, not a frame count: the source has to be loaded and its features in the render
    // tree under the sample point before a query means anything. An empty query on an unloaded
    // source is indistinguishable from an expression that excluded everything.
    await until(
      () =>
        map.isSourceLoaded(ZONE_SOURCE_ID) &&
        map.queryRenderedFeatures(centerPoint(map), {
          layers: [ZONE_ACTIVE_LAYER_ID, ZONE_INACTIVE_LAYER_ID],
        }).length > 0,
    );

    const idsOn = (layerId: string): string[] =>
      map
        .queryRenderedFeatures(centerPoint(map), { layers: [layerId] })
        .map((feature) => String(feature.properties?.zone_id))
        .sort();

    const activeIds = idsOn(ZONE_ACTIVE_LAYER_ID);
    const inactiveIds = idsOn(ZONE_INACTIVE_LAYER_ID);

    // The probe layers come down before the stripe goes up, so the sampled pixel is the stripe
    // pattern rather than whichever probe happened to be on top.
    map.removeLayer(ZONE_ACTIVE_LAYER_ID);
    map.removeLayer(ZONE_INACTIVE_LAYER_ID);

    // One image per level the fixture uses, under the ids the renderer warm-loads them as. A
    // solid tile rather than real diagonals: what is under test is that the CONCATENATED id
    // resolves at render time, and a striped image would put its own transparent gaps between
    // the assertion and the answer.
    const registeredStripeIds = [...new Set(zones.map((zone) => zone.level))].map((level) => {
      const imageId = `zone-stripe-${level}`;
      if (!map.hasImage(imageId)) {
        map.addImage(imageId, solidImage(STRIPE_RGBA));
      }

      return imageId;
    });

    map.addLayer({
      filter: zoneClockVisibilityFilter(reference),
      id: ZONE_STRIPE_LAYER_ID,
      paint: {
        "fill-opacity": ZONE_INACTIVE_FILL_OPACITY,
        "fill-pattern": zoneStripeFillPattern(),
      },
      source: ZONE_SOURCE_ID,
      type: "fill",
    });

    await until(
      () =>
        map.queryRenderedFeatures(centerPoint(map), { layers: [ZONE_STRIPE_LAYER_ID] }).length > 0,
    );

    const stripe = await sampleCenterOnRender(map);

    return {
      activeIds,
      errors: [...this.errors],
      inactiveIds,
      registeredStripeIds: registeredStripeIds.sort(),
      stripePainted: stripe.painted,
      stripePixel: stripe.pixel,
    };
  }

  /**
   * proveFraming frames one box through the facade's `fitBounds`, once per entry of `calls`,
   * and reads what each call threw and where the camera came to rest.
   *
   * Through the facade and not the raw map, because the facade's forwarding is what is under
   * test: MapLibre copies a call's options over its own defaults, `undefined` included, so a
   * member the facade hands over without the caller having stated it erases the default. A
   * double that ignores the options cannot show that, and a real camera cannot hide it.
   */
  async proveFraming(calls: FramingOptions[]): Promise<FramingReport> {
    const { facade, map } = this.require();
    const thrown: Array<string | null> = [];

    for (const options of calls) {
      try {
        if (options === null) {
          facade.fitBounds(FRAMED_BOX);
        } else {
          facade.fitBounds(FRAMED_BOX, options);
        }

        thrown.push(null);
      } catch (failure) {
        thrown.push(failure instanceof Error ? failure.message : String(failure));
      }

      await cameraAtRest(map);
    }

    const center = map.getCenter();

    return { center: [center.lng, center.lat], thrown, zoom: map.getZoom() };
  }

  /** errorsSoFar returns the renderer errors recorded since init, for a final assertion. */
  errorsSoFar(): ErrorReport[] {
    return [...this.errors];
  }
}

window.studioMapHarness = new StudioMapHarnessImpl();
