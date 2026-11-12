import type {
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapSourceDataEvent,
} from "maplibre-gl";

import type { MapEventEngine } from "../../compose/engines/events.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { LayerRank } from "../../layers/rules/order.js";
import { ZONE_CLOCK_IMAGE_ID } from "../rules/icons.js";
import {
  placeZoneBadgesStepwise,
  sameZoneBadges,
  ZONE_BADGE_ICON_SIZE,
  type ZoneBadge,
  type ZoneBadgeSurface,
  type ZoneBadgeViewport,
  zoneBadgeCollection,
} from "../rules/zoneBadgePlacement.js";

// The source the badges are drawn from and the one layer that draws them. They are this
// package's own: the badges are points it computes, so no tile source and no published
// specification names either.
const ZONE_BADGE_SOURCE_ID = "zone-clock-badges";
const ZONE_BADGE_LAYER_ID = "zone-clock-badges-icon";

// How long one frame spends placing badges, in milliseconds, before the zones left wait for the
// next frame. A frame always places one zone, so a pass ends however long a zone takes.
const ZONE_BADGE_FRAME_BUDGET_MS = 4;

// Where the badge layer stacks: just above the zone band, so a badge is never under the fill or
// the stripes of a zone source mounted after it, and below the itinerary lines as every zone
// layer is. A rank of its own also keeps the layer out of the zone band's hit test
// (`MountayaMap.zonesAt`), which answers polygons.
const ZONE_BADGE_RANK = LayerRank.ZONE + 5;

/** The steps of one placement under way, as {@link placeZoneBadgesStepwise} takes them. */
type PlacementSteps = ReturnType<typeof placeZoneBadgesStepwise>;

/** One step of a placement: the badges so far, or the whole placement once it ends. */
type PlacementStep = ReturnType<PlacementSteps["next"]>;

/** ZoneBadgeTarget is what the badges are read off: the zone layers on the map, and which zones. */
export interface ZoneBadgeTarget {
  /**
   * The filter that picks the zones to badge among those the layers draw: the ones outside their
   * time window, less the one under edit.
   */
  readonly filter: FilterSpecification;
  /** The ids of the layers that draw the zones' polygons. With none, no badge is drawn. */
  readonly layerIds: readonly string[];
  /** The ids of the tile sources those layers draw from. */
  readonly sourceIds: readonly string[];
}

/**
 * ZoneBadgeEngine draws the clock badge of every out-of-window zone on screen: exactly one per
 * zone, inside the part of the zone the screen shows.
 *
 * A symbol layer on the zones' own tiles cannot do it. MapLibre lays a symbol out once per
 * polygon per tile: a zone across four tiles draws four badges, and a tile lying wholly inside a
 * large zone draws none, since the middle of the piece it carries is outside it. No shape of tile
 * fixes a per-tile symbol. So the badges are points of this engine's own, on a GeoJSON source,
 * computed from what the renderer has on screen (`rules/zoneBadgePlacement.ts`).
 *
 * **What it reads.** `queryRenderedFeatures` on the zones' own layers, under the filter that
 * picks the out-of-window ones. It answers the pieces the screen shows of the zones those layers
 * draw at this zoom and visibility, which is the question a badge asks. `querySourceFeatures`
 * answers every piece of every tile held, on screen or not, whatever the layers show. The filter
 * rides the query, so a new reference instant or a zone put under edit is read on the next frame
 * with no tile parsed again.
 *
 * Over relief the renderer reads the screen as the ground its four corners show, and a tilted
 * view can show ground past a hill beyond it, near the horizon. A zone seen only there is not
 * among the pieces the query answers, and has no badge. Reading every tile held instead, and
 * telling ground in front of the camera from ground behind it without the corners, would cover
 * it; neither is done.
 *
 * **When it runs.** A pass is asked for when the camera comes to rest, when a tile of a zone
 * source arrives, when a zone layer is shown or hidden, when relief is raised, taken off or made
 * steeper or its own tiles arrive, and when the target changes, and it runs
 * in the renderer's next `render`: one pass a frame however many tiles arrived in it, and none
 * during the frames of a pan that brought no tile, nor for any other source's data (a draw tool
 * writes its own at every frame of a drag).
 *
 * **How long it takes.** A frame spends {@link ZONE_BADGE_FRAME_BUDGET_MS} at most placing
 * badges, and always places one zone. The zones left are carried to the next frame, which the
 * engine asks of the renderer, and the badges placed so far are written meanwhile. Running inside
 * the frame, ahead of `idle`, is what makes `idle` mean the badges are drawn: a write puts the
 * badge source's data on its way, the map stops reporting loaded, and it goes idle only once the
 * last zone is placed and its badge is on screen. A wait for a settled map (a video frame, a
 * screenshot) therefore needs no word about badges.
 *
 * **What it keeps.** A badge keeps its place while it stays on screen and on its zone, so a pan
 * or a tile more moves nothing. The engine also remembers where each badge stood while the zones'
 * tiles are being fetched again, so a refresh of the tiles or a base-map switch draws each one
 * back where it was.
 *
 * It attaches nothing and draws nothing until it is given zone layers, and takes its layer, its
 * source and its listeners off when given none.
 */
export class ZoneBadgeEngine {
  // The badges the source holds.
  private badges: ReadonlyMap<string, ZoneBadge> = new Map();
  // The badges a placement starts from beside those drawn: those whose zone is off the screen
  // only for as long as its tiles take to come back.
  private remembered: ReadonlyMap<string, ZoneBadge> = new Map();
  private target: ZoneBadgeTarget | null = null;
  // Whether a pass is asked for, for the next frame to begin.
  private pending = false;
  // The pass under way, carried from frame to frame, and whether every zone tile was in as it
  // began.
  private pass: { readonly loaded: boolean; readonly steps: PlacementSteps } | null = null;
  // Which zone layers were in the style and shown, as the last frame read them.
  private shown = "";
  private detachers: (() => void)[] = [];
  private disposed = false;

  /**
   * @param map The map the badges are drawn on and read off.
   * @param placement The stacking registry the badge layer is ranked through.
   * @param events The event engine the engine's listeners are attached through.
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
    private readonly events: MapEventEngine,
  ) {}

  /**
   * draw states what the badges are read off, puts the badge source and layer on the style if
   * they are not there, and asks for a pass.
   *
   * Calling it again is how a caller follows a new filter, a zone source more or less, and a
   * style a base-map switch brought in, which holds neither the source nor the layer: the source
   * comes back holding the badges last drawn. A target with no layer takes everything off.
   *
   * It is called on every zone time tick and every zone edit, and either can come while a
   * base-map switch is loading its style, which refuses a source until it has loaded. So the
   * target is taken at once and the style is written once it can be: at once on a loaded style,
   * and as the switch's style loads otherwise, with whatever target was stated last.
   *
   * @param target The zone layers and sources, and the filter that picks the zones to badge.
   */
  draw(target: ZoneBadgeTarget): void {
    if (this.disposed) {
      return;
    }

    if (target.layerIds.length === 0) {
      this.clear();

      return;
    }

    this.target = target;
    this.events.afterStyleLoad(() => {
      this.mount();
    });
  }

  /**
   * mount puts the badge source and layer on the style for the target stated last, attaches the
   * listeners and asks for a pass. Nothing is mounted for a target taken off or an engine
   * disposed while the style loaded.
   */
  private mount(): void {
    if (this.disposed || this.target === null) {
      return;
    }

    if (this.map.getSource(ZONE_BADGE_SOURCE_ID) === undefined) {
      this.map.addSource(ZONE_BADGE_SOURCE_ID, {
        data: zoneBadgeCollection(this.badges),
        type: "geojson",
      });
    }

    if (this.map.getLayer(ZONE_BADGE_LAYER_ID) === undefined) {
      this.placement.addLayerOrdered(
        {
          id: ZONE_BADGE_LAYER_ID,
          layout: {
            // Every badge is drawn: one that gave way to its neighbour would be a zone with none.
            "icon-allow-overlap": true,
            "icon-image": ZONE_CLOCK_IMAGE_ID,
            "icon-size": ZONE_BADGE_ICON_SIZE,
          },
          source: ZONE_BADGE_SOURCE_ID,
          type: "symbol",
        },
        ZONE_BADGE_RANK,
      );
    }

    this.listen();
    this.request();
  }

  /** dispose takes the badges, their layer, their source and the listeners off for good. */
  dispose(): void {
    this.clear();
    this.disposed = true;
  }

  /**
   * clear takes everything the engine put on the map back off, and forgets every badge. An
   * engine that put nothing there touches nothing.
   */
  private clear(): void {
    if (this.target === null) {
      return;
    }

    this.target = null;
    this.pending = false;
    this.pass = null;
    this.shown = "";
    this.badges = new Map();
    this.remembered = new Map();
    for (const detach of this.detachers.splice(0)) {
      detach();
    }

    this.placement.forgetLayerRank(ZONE_BADGE_LAYER_ID);
    // Taken off at once on a style that has loaded, whatever the event engine still runs: an
    // owner may let go of it first, as a client's dispose sweeps its event scope before its
    // overlay renderer. A switch's style still loading refuses a source taken off and holds none
    // of this engine's, so there the removal waits for it, and finds nothing unless a badge was
    // stated for it since.
    const removeSource = (): void => {
      if (this.target === null && this.map.getSource(ZONE_BADGE_SOURCE_ID) !== undefined) {
        this.map.removeSource(ZONE_BADGE_SOURCE_ID);
      }
    };
    if (this.events.isStyleReloading()) {
      this.events.afterStyleLoad(removeSource);
    } else {
      removeSource();
    }
  }

  /** listen attaches the engine's listeners, once for as long as there are zones to badge. */
  private listen(): void {
    if (this.detachers.length > 0) {
      return;
    }

    this.detachers = [
      this.events.on("render", () => {
        this.frame();
      }),
      this.events.on("moveend", () => {
        this.request();
      }),
      this.events.on("sourcedata", (event: MapSourceDataEvent) => {
        // The zones' tiles, and the relief's, which move where every place is drawn: another
        // source's data changes nothing a pass reads, and a draw tool writes its own at every
        // frame of a drag.
        if (
          this.target?.sourceIds.includes(event.sourceId) === true ||
          event.sourceId === this.map.getTerrain()?.source
        ) {
          this.request();
        }
      }),
    ];
  }

  /** request asks for a pass in the next frame, and for that frame. */
  private request(): void {
    this.pending = true;
    this.map.triggerRepaint();
  }

  /**
   * shownState reads which of the zone layers are in the style and shown, and the relief the map
   * is drawn over. A layer hidden or shown changes what the screen holds of the zones, and relief
   * set, taken off or made steeper changes where every place is drawn, without a tile or a move to
   * say so. The frame reads this rather than every write to the style, which an animated layer
   * makes at every step.
   */
  private shownState(): string {
    const layers = (this.target?.layerIds ?? []).map((id) => {
      const layer = this.map.getLayer(id);

      return layer === undefined ? "-" : JSON.stringify(layer.visibility ?? "visible");
    });

    return `${layers.join("|")}#${JSON.stringify(this.map.getTerrain())}`;
  }

  /**
   * frame does a frame's share of placement: it begins a pass when one is asked for, or carries
   * on with the one under way, until the frame's budget is spent and at least one zone is placed.
   */
  private frame(): void {
    // A switch's style holds none of the zones or the badges until it has loaded, and what is
    // asked meanwhile is asked again as it does.
    if (this.events.isStyleReloading()) {
      return;
    }

    const shown = this.shownState();
    if (shown !== this.shown) {
      this.shown = shown;
      this.pending = true;
    }

    if (!this.pending && this.pass === null) {
      return;
    }

    const started = performance.now();
    let step = this.pending ? this.begin() : (this.pass?.steps.next() ?? null);
    const pass = this.pass;
    if (step === null || pass === null) {
      return;
    }

    while (step.done !== true && performance.now() - started < ZONE_BADGE_FRAME_BUDGET_MS) {
      step = pass.steps.next();
    }

    if (step.done === true) {
      this.pass = null;
      this.finish(step.value, pass.loaded);
    } else {
      this.carry(step.value);
    }
  }

  /**
   * begin reads the out-of-window zones the screen shows and begins a pass over them, taking its
   * first step. It answers null, with no pass, where there is nothing to read the zones off.
   */
  private begin(): PlacementStep | null {
    this.pending = false;
    this.pass = null;

    const target = this.target;
    const viewport = this.viewport();
    if (target === null || this.map.getSource(ZONE_BADGE_SOURCE_ID) === undefined) {
      return null;
    }

    if (viewport === null) {
      return null;
    }

    // A layer a style swap or a removal took off is not asked about: the renderer reports a
    // query that names one as an error.
    const layers = target.layerIds.filter((id) => this.map.getLayer(id) !== undefined);
    const loaded = target.sourceIds.every(
      (id) => this.map.getSource(id) !== undefined && this.map.isSourceLoaded(id) === true,
    );
    // The filter is one this package wrote: the renderer need not validate it at every pass.
    const features =
      layers.length > 0
        ? this.map.queryRenderedFeatures({ filter: target.filter, layers, validate: false })
        : [];
    // The badges drawn stand where they are, and so do those remembered while tiles came back.
    const previous = new Map([...this.remembered, ...this.badges]);

    let steps = placeZoneBadgesStepwise(features, previous, viewport);
    let step = steps.next();
    if (step.done === true && step.value === null) {
      steps = placeZoneBadgesStepwise(features, previous, this.boundsOf(viewport));
      step = steps.next();
    }

    if (step.done === true && step.value === null) {
      return null;
    }

    this.pass = { loaded, steps };

    return step;
  }

  /**
   * carry writes the badges placed so far and asks the renderer for the frame that carries on.
   *
   * The write is made even when nothing moved: the badge source with data on its way is what
   * keeps the renderer from going idle while zones are left to place.
   */
  private carry(placed: ReadonlyMap<string, ZoneBadge>): void {
    this.badges = new Map(placed);
    this.write();
    this.map.triggerRepaint();
  }

  /**
   * finish ends a pass: it remembers where the badges stand and writes them if any moved.
   *
   * @param placed The whole placement, or null where the view outlined none.
   * @param loaded Whether every zone tile was in as the pass began.
   */
  private finish(placed: Map<string, ZoneBadge> | null, loaded: boolean): void {
    if (placed === null) {
      return;
    }

    if (loaded) {
      this.remembered = placed;
    } else {
      // Tiles are on their way: a badge whose zone is not on screen now may be back with them,
      // and is drawn where it stood if it is.
      const remembered = new Map(placed);
      for (const [id, badge] of this.remembered) {
        if (!remembered.has(id)) {
          remembered.set(id, badge);
        }
      }

      this.remembered = remembered;
    }

    if (sameZoneBadges(placed, this.badges)) {
      return;
    }

    this.badges = placed;
    this.write();
  }

  /** write hands the badges drawn to the engine's own source. */
  private write(): void {
    const source = this.map.getSource(ZONE_BADGE_SOURCE_ID);
    if (source !== undefined) {
      // The source is this engine's own GeoJSON one, added in `draw`.
      (source as GeoJSONSource).setData(zoneBadgeCollection(this.badges));
    }
  }

  /**
   * viewport reads the view off the renderer: the size of the canvas in CSS pixels and the place
   * each of its corners shows, or null for a canvas with no size. Over relief it also hands over
   * the renderer's own projection, which draws a place at its height, and reads the place a pixel
   * shows on the surface nearest the viewer.
   */
  private viewport(): ZoneBadgeViewport | null {
    const { clientHeight: height, clientWidth: width } = this.map.getCanvas();
    if (!(width > 0) || !(height > 0)) {
      return null;
    }

    const corner = (x: number, y: number): [number, number] => {
      const { lat, lng } = this.map.unproject([x, y]);

      return [lng, lat];
    };

    const surface: ZoneBadgeSurface | undefined =
      this.map.getTerrain() === null
        ? undefined
        : {
            project: (lngLat) => {
              const { x, y } = this.map.project(lngLat);

              return [x, y];
            },
            unproject: ([x, y]) => {
              const { lat, lng } = this.map.unproject([x, y]);

              return [lng, lat];
            },
          };

    return {
      corners: [corner(0, 0), corner(width, 0), corner(width, height), corner(0, height)],
      height,
      surface,
      width,
    };
  }

  /**
   * boundsOf reads the view as the box of the map's bounds, north up, for a view whose corners
   * outline none: tilted past the horizon, the top corners of the canvas show no ground. A badge
   * placed in the box lies on its zone and within the bounds, which is the best such a view has.
   */
  private boundsOf(viewport: ZoneBadgeViewport): ZoneBadgeViewport {
    const bounds = this.map.getBounds();
    const [west, south, east, north] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];

    return {
      ...viewport,
      corners: [
        [west, north],
        [east, north],
        [east, south],
        [west, south],
      ],
    };
  }
}
