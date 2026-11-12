import { MercatorCoordinate } from "maplibre-gl";

import { Mountaya, type TileSchema } from "@mountaya/client";
import { MountayaMap } from "@mountaya/elements";
import "@mountaya/elements/styles.css";
import { MapLibreClient } from "@mountaya/elements/editor";
import { lucideIconProvider } from "@mountaya/elements/icons";
import { ZONE_FILL_SOURCE_LAYER } from "@mountaya/elements/layers";

// A harness is no host: the id of the clock sprite and the placement rule are read from their
// source modules, which the package does not publish.
import { ZONE_CLOCK_IMAGE_ID } from "../../../../packages/elements/src/editor/rules/icons.js";
import {
  placeZoneBadges,
  type ZoneFeature,
} from "../../../../packages/elements/src/editor/rules/zoneBadgePlacement.js";
import { TILE_EXTENT, type TilePosition, vectorTileDataUrl } from "../vectorTile";
import type {
  CrowdReport,
  ZoneBadgeHarness,
  ZoneBadgeReport,
  ZoneBadgeScene,
  ZoneBadgeSpot,
  ZoneBadgeView,
} from "./badgesWindow";

/**
 * The page the clock badges of out-of-window zones are counted on.
 *
 * The production editor client draws a zone source whose tiles are written here the way the Tile
 * API writes them: each tile carries a zone's polygon as far as a window around itself and cuts
 * it there, so neighbouring tiles hold overlapping pieces of one zone and a tile lying wholly
 * inside a zone holds the window's square. That is the shape a symbol laid out per tile piece
 * cannot badge: several pieces of one zone, and a piece whose middle is outside its own tile.
 *
 * Every outline is rectilinear, its edges running north and south or east and west, so cutting it
 * to a tile's window is holding each corner to the window, and the rounding of a corner to the
 * tile's grid keeps every edge where it runs. What a view should draw is then worked out from the
 * outlines and the camera, and the report holds it beside what the renderer drew.
 */

/** The origin the scene's tiles are asked of, each answered on the page. */
const TILES_ORIGIN = "https://tiles.mountaya.com";

/** The zoom the scene is laid out at: a zone's corners are stated in tiles of it. */
const SCENE_ZOOM = 14;

/** The furthest a tile carries a polygon past itself, in tile units: the renderer's own window. */
const TILE_WINDOW_MIN = -8192;
const TILE_WINDOW_MAX = 8191;

/** The instant every closed zone's window ended at, in epoch seconds. */
const CLOSED_AT = 1_600_000_000;

/** The instant the scene is first read at: after every closed zone's window. */
const REFERENCE = 1_700_000_000;

/** A position in tiles of {@link SCENE_ZOOM}. */
type ScenePosition = readonly [x: number, y: number];

/** A zone of the scene: its outline in tiles of {@link SCENE_ZOOM}, and when its window ends. */
interface SceneZone {
  /** The end of the zone's window in epoch seconds, or null for a zone with no end. */
  readonly endAt: number | null;
  readonly id: string;
  /** The outline, written once round without repeating its first corner. */
  readonly outline: readonly ScenePosition[];
}

/** rectangle writes a zone whose outline is a rectangle, by its edges. */
const rectangle = (
  id: string,
  left: number,
  top: number,
  right: number,
  bottom: number,
  endAt: number | null = CLOSED_AT,
): SceneZone => ({
  endAt,
  id,
  outline: [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ],
});

/**
 * comb writes a closed zone shaped as a comb: teeth standing on a spine along its bottom. Every
 * tooth's midline is as far inside as any other point, which is what makes the search for its
 * badge's point long.
 */
const comb = (
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  teeth: number,
): SceneZone => {
  const pitch = width / teeth;
  const spine = top + height * 0.8;
  const bottom = top + height;
  const outline: ScenePosition[] = [[left, bottom]];
  for (let tooth = 0; tooth < teeth; tooth += 1) {
    const x = left + tooth * pitch;
    outline.push([x, top], [x + pitch / 2, top], [x + pitch / 2, spine], [x + pitch, spine]);
  }
  outline.push([left + width, bottom]);

  return { endAt: CLOSED_AT, id, outline };
};

/** Where the crowd lies, in tiles of {@link SCENE_ZOOM}: its north-west corner. */
const CROWD_ORIGIN: ScenePosition = [8520, 5825];

/** The scenes: the zones each draws. */
const scenes: Readonly<Record<ZoneBadgeScene, readonly SceneZone[]>> = {
  crowd: [
    // Ninety-six small closed zones in a grid, a badge's room apart and more.
    ...Array.from({ length: 96 }, (_, index) => {
      const left = CROWD_ORIGIN[0] + (index % 16) * 0.0625;
      const top = CROWD_ORIGIN[1] + Math.floor(index / 16) * 0.0625;

      return rectangle(
        `crowd-${String(index).padStart(2, "0")}`,
        left,
        top,
        left + 0.04,
        top + 0.04,
      );
    }),
    // Eight combs of 192 teeth below them.
    ...Array.from({ length: 8 }, (_, index) =>
      comb(
        `comb-${index}`,
        CROWD_ORIGIN[0] + index * 0.125,
        CROWD_ORIGIN[1] + 0.4,
        0.11,
        0.18,
        192,
      ),
    ),
  ],
  few: [
    rectangle("closed-large", 8508, 5824, 8512, 5827),
    rectangle("closed-small", 8513.2, 5825.2, 8513.5, 5825.5),
    rectangle("open", 8504, 5824, 8507, 5827, null),
  ],
};

/** Where each spot is, in tiles of {@link SCENE_ZOOM}. */
const spots: Readonly<Record<ZoneBadgeSpot, ScenePosition>> = {
  corner: [8508, 5824],
  crowd: [CROWD_ORIGIN[0] + 0.5, CROWD_ORIGIN[1] + 0.3],
  edge: [8512, 5825.5],
  inside: [8508.5, 5826.5],
  middle: [8510, 5825.5],
  slope: [8510, 5826.3],
};

/** The top of the hill the relief raises, in tiles of {@link SCENE_ZOOM}: the large zone's middle. */
const HILL_TOP: ScenePosition = [8510, 5825.5];

/** How high the hill stands, in meters. */
const HILL_HEIGHT_M = 1800;

/** How wide the hill spreads, as the standard deviation of its bell, in tiles of SCENE_ZOOM. */
const HILL_SPREAD = 0.7;

/** The side of a relief tile, in pixels. */
const RELIEF_TILE_PX = 256;

/**
 * Writes the relief tile at an address, as Terrain-RGB: one bell-shaped hill about
 * {@link HILL_TOP}, every pixel's height read where its middle stands.
 */
const reliefTile = ({ x, y, z }: { x: number; y: number; z: number }): string => {
  const canvas = document.createElement("canvas");
  canvas.width = RELIEF_TILE_PX;
  canvas.height = RELIEF_TILE_PX;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("The page lays out no 2D canvas to write a relief tile on.");
  }

  const image = context.createImageData(RELIEF_TILE_PX, RELIEF_TILE_PX);
  const scale = 2 ** (SCENE_ZOOM - z);
  for (let row = 0; row < RELIEF_TILE_PX; row += 1) {
    for (let column = 0; column < RELIEF_TILE_PX; column += 1) {
      const sceneX = (x + (column + 0.5) / RELIEF_TILE_PX) * scale;
      const sceneY = (y + (row + 0.5) / RELIEF_TILE_PX) * scale;
      const distance = (sceneX - HILL_TOP[0]) ** 2 + (sceneY - HILL_TOP[1]) ** 2;
      const height = HILL_HEIGHT_M * Math.exp(-distance / (2 * HILL_SPREAD ** 2));
      // Terrain-RGB: the height is -10000 m plus a tenth of a meter for each unit of the colour.
      const units = Math.round((height + 10_000) * 10);
      const offset = (row * RELIEF_TILE_PX + column) * 4;
      image.data[offset] = Math.floor(units / 65_536);
      image.data[offset + 1] = Math.floor(units / 256) % 256;
      image.data[offset + 2] = units % 256;
      image.data[offset + 3] = 255;
    }
  }

  context.putImageData(image, 0, 0);

  return canvas.toDataURL("image/png");
};

/** The tile a relief request asks for, read off its address, or null for an address of none. */
const requestedReliefTile = (url: string): { x: number; y: number; z: number } | null => {
  const match = /\/relief\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if (!match) {
    return null;
  }

  return { x: Number(match[2]), y: Number(match[3]), z: Number(match[1]) };
};

/** How far apart, in CSS pixels, the canvas is read over relief to find what each zone shows. */
const RELIEF_SAMPLE_PX = 4;

/** The place a position of the scene stands at, as a longitude and a latitude. */
const lngLatOf = ([x, y]: ScenePosition) =>
  new MercatorCoordinate(x / 2 ** SCENE_ZOOM, y / 2 ** SCENE_ZOOM).toLngLat();

/** The address of the second base map, a style document the page answers. */
const OTHER_STYLE_URL = `${TILES_ORIGIN}/styles/other.json`;

/**
 * The second base map: a background of another colour, and nothing else. It also states the
 * camera's altitude, which MapLibre cannot write onto a style in place, so it builds the new style
 * from scratch rather than diffing it into the old one, as it does wherever two base maps differ
 * in what a diff cannot carry. The map then holds a style that refuses a source until the frame
 * it loads in.
 */
const otherStyle = `data:application/json,${encodeURIComponent(
  JSON.stringify({
    centerAltitude: 10,
    layers: [{ id: "background", paint: { "background-color": "#e9eef2" }, type: "background" }],
    sources: {},
    version: 8,
  }),
)}`;

/** The tile a request asks for, read off its address, or null for an address of no tile. */
const requestedTile = (url: string): { x: number; y: number; z: number } | null => {
  const match = /\/zones\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if (!match) {
    return null;
  }

  return { x: Number(match[2]), y: Number(match[3]), z: Number(match[1]) };
};

/**
 * Writes the tile at an address: every zone whose outline reaches the tile's window, cut to the
 * window, with the attributes a zone tile carries.
 */
const zoneTile = (
  zones: readonly SceneZone[],
  { x, y, z }: { x: number; y: number; z: number },
): string => {
  const scale = 2 ** (z - SCENE_ZOOM);
  const within = (value: number): number =>
    Math.max(TILE_WINDOW_MIN, Math.min(TILE_WINDOW_MAX, Math.round(value)));

  const features = zones.flatMap((zone) => {
    const positions: TilePosition[] = zone.outline.map(([px, py]) => [
      within((px * scale - x) * TILE_EXTENT),
      within((py * scale - y) * TILE_EXTENT),
    ]);
    const xs = positions.map(([px]) => px);
    const ys = positions.map(([, py]) => py);
    if (Math.max(...xs) <= Math.min(...xs) || Math.max(...ys) <= Math.min(...ys)) {
      return [];
    }

    return [
      {
        positions,
        properties: {
          id: zone.id,
          level: "danger",
          name: zone.id,
          ...(zone.endAt === null ? {} : { end_at: zone.endAt }),
        },
        type: "polygon" as const,
      },
    ];
  });

  return vectorTileDataUrl([{ features, name: ZONE_FILL_SOURCE_LAYER }]);
};

/** The zone source, as the layers manifest declares one: a vector source and its fill. */
const zoneSource: TileSchema.TileSource = {
  id: "zones",
  layers: [
    {
      id: "zones-fills",
      key: "fills",
      layout: null,
      paint: { "fill-color": "#f03e3e", "fill-opacity": 0.3 },
      source: "zones",
      source_layer: ZONE_FILL_SOURCE_LAYER,
      type: "fill",
      zoom_max: 18,
      zoom_min: 5,
    },
  ],
  tiles: [`${TILES_ORIGIN}/zones/{z}/{x}/{y}`],
  type: "vector",
  zoom_max: 18,
  zoom_min: 5,
};

/** How many frames in a row the map has to be at rest for before a view is read. */
const REST_FRAMES = 3;

/** How long a view may take to come to rest, in milliseconds. */
const REST_TIMEOUT_MS = 10_000;

/** A point on the canvas, in CSS pixels. */
type CanvasPoint = readonly [x: number, y: number];

/** The area a ring of the canvas encloses, whichever way it turns. */
const areaOf = (ring: readonly CanvasPoint[]): number => {
  let doubled = 0;
  ring.forEach(([x, y], index) => {
    const [nextX, nextY] = ring[(index + 1) % ring.length] ?? [x, y];
    doubled += x * nextY - nextX * y;
  });

  return Math.abs(doubled) / 2;
};

/** The part of a ring a rectangle of the canvas holds, by Sutherland and Hodgman's walk. */
const clipToCanvas = (
  ring: readonly CanvasPoint[],
  width: number,
  height: number,
): CanvasPoint[] => {
  const sides: ((point: CanvasPoint) => number)[] = [
    ([x]) => x,
    ([x]) => width - x,
    ([, y]) => y,
    ([, y]) => height - y,
  ];
  let kept: CanvasPoint[] = [...ring];
  for (const side of sides) {
    const next: CanvasPoint[] = [];
    kept.forEach((current, index) => {
      const previous = kept[(index + kept.length - 1) % kept.length] ?? current;
      const was = side(previous);
      const is = side(current);
      if (was >= 0 !== is >= 0) {
        const along = was / (was - is);
        next.push([
          previous[0] + (current[0] - previous[0]) * along,
          previous[1] + (current[1] - previous[1]) * along,
        ]);
      }
      if (is >= 0) {
        next.push(current);
      }
    });
    kept = next;
  }

  return kept;
};

/** Whether a point of the canvas is inside a ring, by the even-odd rule. */
const ringContains = (ring: readonly CanvasPoint[], [x, y]: CanvasPoint): boolean => {
  let inside = false;
  ring.forEach((current, index) => {
    const previous = ring[(index + ring.length - 1) % ring.length] ?? current;
    if (
      current[1] > y !== previous[1] > y &&
      x < ((previous[0] - current[0]) * (y - current[1])) / (previous[1] - current[1]) + current[0]
    ) {
      inside = !inside;
    }
  });

  return inside;
};

class ZoneBadgeHarnessImpl implements ZoneBadgeHarness {
  private mounted: { client: MapLibreClient; facade: MountayaMap } | null = null;
  private reference = REFERENCE;
  private zones: readonly SceneZone[] = scenes.few;

  async init(scene: ZoneBadgeScene = "few"): Promise<void> {
    const container = document.getElementById("map");
    if (!container) {
      throw new Error("The zone badge harness page holds no #map element to mount on.");
    }

    this.zones = scenes[scene];
    const start = lngLatOf(scene === "crowd" ? spots.crowd : spots.middle);
    const facade = new MountayaMap({
      center: [start.lng, start.lat],
      client: new Mountaya({ credential: { cookie: true } }),
      container,
      icons: lucideIconProvider,
      maplibre: {
        attributionControl: false,
        // No fade, so a badge drawn is a badge at full strength in the frame the map settles on.
        fadeDuration: 0,
        pixelRatio: 1,
      },
      style: {
        layers: [
          { id: "background", paint: { "background-color": "#f4f1ea" }, type: "background" },
        ],
        sources: {},
        version: 8,
      },
      // Every tile is written on the page, so no request leaves it.
      transformRequest: (url) => {
        if (url === OTHER_STYLE_URL) {
          return { url: otherStyle };
        }

        const relief = url.startsWith(TILES_ORIGIN) ? requestedReliefTile(url) : null;
        if (relief) {
          return { url: reliefTile(relief) };
        }

        const tile = url.startsWith(TILES_ORIGIN) ? requestedTile(url) : null;

        return { url: tile ? zoneTile(this.zones, tile) : url };
      },
      zoom: SCENE_ZOOM,
    });
    const client = new MapLibreClient(facade);
    await facade.whenReady();

    client.setZoneTimeReference(this.reference);
    client.addTileSources([zoneSource]);
    this.mounted = { client, facade };
    await this.settled();
  }

  async measure(view: ZoneBadgeView): Promise<ZoneBadgeReport> {
    const { facade } = this.require();

    facade.raw.jumpTo({
      bearing: view.bearing ?? 0,
      center: lngLatOf(spots[view.spot]),
      pitch: view.pitch ?? 0,
      zoom: view.zoom,
    });
    await this.settled();

    return this.read();
  }

  async relief(): Promise<void> {
    const map = this.require().facade.raw;

    map.addSource("relief", {
      encoding: "mapbox",
      maxzoom: 13,
      tileSize: RELIEF_TILE_PX,
      tiles: [`${TILES_ORIGIN}/relief/{z}/{x}/{y}`],
      type: "raster-dem",
    });
    map.setTerrain({ exaggeration: 1, source: "relief" });
    await this.settled();
  }

  async measureEveryIdle(view: ZoneBadgeView): Promise<CrowdReport> {
    const { facade } = this.require();
    const map = facade.raw;
    const idles: ZoneBadgeReport[] = [];
    const onIdle = (): void => {
      idles.push(this.read());
    };

    map.on("idle", onIdle);
    try {
      map.jumpTo({ center: lngLatOf(spots[view.spot]), zoom: view.zoom });
      await this.settled();
    } finally {
      map.off("idle", onIdle);
    }

    return { idles, workMs: this.work() };
  }

  async pan(right: number, down: number): Promise<ZoneBadgeReport> {
    const { facade } = this.require();

    facade.raw.panBy([right, down], { duration: 0 });
    await this.settled();

    return this.read();
  }

  async setReference(epochSeconds: number): Promise<ZoneBadgeReport> {
    const { client } = this.require();

    this.reference = epochSeconds;
    client.setZoneTimeReference(epochSeconds);
    await this.settled();

    return this.read();
  }

  async switchBaseMap(): Promise<ZoneBadgeReport> {
    const { client, facade } = this.require();
    const map = facade.raw;

    client.setBaseTerrain({ styleUrl: OTHER_STYLE_URL });

    // The switch fetches the document first, with the old style still the map's, and the map
    // then holds the new style from the step the document lands in until the frame it loads in:
    // the window in which the renderer refuses a source. The page watches for it from task to
    // task, through a message channel, which no timer clamp delays, and the studio's clock ticks
    // in the task that finds it. `_loaded` is MapLibre's own record of the style document having
    // loaded, which no public member answers apart from the style's sources.
    await new Promise<void>((resolve, reject) => {
      const channel = new MessageChannel();
      const started = performance.now();
      channel.port1.onmessage = () => {
        if (!map.style._loaded) {
          channel.port1.close();
          try {
            this.reference += 60;
            client.setZoneTimeReference(this.reference);
            resolve();
          } catch (error) {
            reject(error);
          }

          return;
        }

        if (performance.now() - started > REST_TIMEOUT_MS) {
          channel.port1.close();
          reject(new Error("The switch's style was never seen loading: the tick landed nowhere."));

          return;
        }

        channel.port2.postMessage(null);
      };
      channel.port2.postMessage(null);
    });
    await this.settled();

    return this.read();
  }

  private require(): { client: MapLibreClient; facade: MountayaMap } {
    if (!this.mounted) {
      throw new Error("The zone badge harness is not mounted. Call init() and await it first.");
    }

    return this.mounted;
  }

  /**
   * Resolves once the map has been loaded and still for a few frames and has then gone idle,
   * which is when every badge a pass placed is on the canvas.
   */
  private async settled(): Promise<void> {
    const { client, facade } = this.require();
    const map = facade.raw;
    const started = performance.now();

    await new Promise<void>((resolve) => {
      let resting = 0;
      const check = (): void => {
        resting = map.loaded() && !map.isMoving() ? resting + 1 : 0;
        if (resting >= REST_FRAMES || performance.now() - started > REST_TIMEOUT_MS) {
          resolve();

          return;
        }

        requestAnimationFrame(check);
      };

      requestAnimationFrame(check);
    });
    await client.waitForRender();
  }

  /**
   * How long placing every badge of the view in one go takes: the zones the canvas shows, as the
   * renderer hands them over, placed from nothing by the rule the engine steps through.
   */
  private work(): number {
    const map = this.require().facade.raw;
    const { clientHeight: height, clientWidth: width } = map.getCanvas();
    const corner = (x: number, y: number): [number, number] => {
      const { lat, lng } = map.unproject([x, y]);

      return [lng, lat];
    };
    const features: ZoneFeature[] = map.queryRenderedFeatures({ layers: ["zones-fills"] });
    const started = performance.now();
    placeZoneBadges(features, new Map(), {
      corners: [corner(0, 0), corner(width, 0), corner(width, height), corner(0, height)],
      height,
      width,
    });

    return performance.now() - started;
  }

  /** The closed zones whose outline holds a place, by id. */
  private zonesAt(lngLat: { lat: number; lng: number }): string[] {
    const { x, y } = MercatorCoordinate.fromLngLat(lngLat);
    const at: CanvasPoint = [x * 2 ** SCENE_ZOOM, y * 2 ** SCENE_ZOOM];

    return this.zones
      .filter((zone) => zone.endAt !== null && zone.endAt < this.reference)
      .filter((zone) => ringContains(zone.outline, at))
      .map((zone) => zone.id);
  }

  /** The badges on the canvas, as the renderer drew them. */
  private badgesDrawn(): { id: string; lngLat: [number, number] | null }[] {
    const map = this.require().facade.raw;
    // The badge layer is the one that draws the clock sprite: its id is the renderer's own.
    const layerIds = (map.getStyle().layers ?? [])
      .filter(
        (layer) => layer.type === "symbol" && layer.layout?.["icon-image"] === ZONE_CLOCK_IMAGE_ID,
      )
      .map((layer) => layer.id);
    const badges = layerIds.length > 0 ? map.queryRenderedFeatures({ layers: layerIds }) : [];

    return badges.map((badge) => {
      const [lng = 0, lat = 0] =
        badge.geometry.type === "Point" ? badge.geometry.coordinates : [Number.NaN];

      return {
        id: String(badge.properties.id),
        lngLat: badge.geometry.type === "Point" ? [lng, lat] : null,
      };
    });
  }

  /**
   * Reads the badges over relief, and what the canvas shows of each zone. With the camera tilted
   * over relief an outline is no polygon on the screen (it bends over the hill, and runs behind
   * the camera), so the canvas is read instead: the place each pixel shows, a few pixels apart,
   * which is the surface nearest the viewer and never one relief hides. A zone shows when one of
   * those places is on it, and a badge stands right when it is drawn on the canvas at a pixel
   * that shows its own zone.
   */
  private readOverRelief(): ZoneBadgeReport {
    const map = this.require().facade.raw;
    const { clientHeight: height, clientWidth: width } = map.getCanvas();

    const shown = new Set<string>();
    for (let y = RELIEF_SAMPLE_PX / 2; y < height; y += RELIEF_SAMPLE_PX) {
      for (let x = RELIEF_SAMPLE_PX / 2; x < width; x += RELIEF_SAMPLE_PX) {
        for (const id of this.zonesAt(map.unproject([x, y]))) {
          shown.add(id);
        }
      }
    }

    const badged: string[] = [];
    const places: Record<string, [number, number]> = {};
    const strays: string[] = [];
    for (const { id, lngLat } of this.badgesDrawn()) {
      badged.push(id);
      if (lngLat === null) {
        continue;
      }

      places[id] = lngLat;
      const { x, y } = map.project(lngLat);
      if (
        x < 0 ||
        x > width ||
        y < 0 ||
        y > height ||
        !this.zonesAt(map.unproject([x, y])).includes(id)
      ) {
        strays.push(`${id}@${Math.round(x)},${Math.round(y)}`);
      }
    }

    return { badged: badged.sort(), expected: [...shown].sort(), places, strays };
  }

  /** Reads the badges on the canvas, and what the zones' outlines say it should hold. */
  private read(): ZoneBadgeReport {
    const map = this.require().facade.raw;
    if (map.getTerrain() !== null) {
      return this.readOverRelief();
    }

    const { clientHeight: height, clientWidth: width } = map.getCanvas();

    // What each out-of-window zone shows of itself: its outline under the camera, cut to the
    // canvas. A zone shows when what is left encloses some area.
    const outlines = new Map<string, CanvasPoint[]>();
    const shown = new Set<string>();
    for (const zone of this.zones) {
      if (zone.endAt === null || zone.endAt >= this.reference) {
        continue;
      }

      const outline = zone.outline.map((position): CanvasPoint => {
        const { x, y } = map.project(lngLatOf(position));

        return [x, y];
      });
      outlines.set(zone.id, outline);
      if (areaOf(clipToCanvas(outline, width, height)) > 0) {
        shown.add(zone.id);
      }
    }

    // The badge layer is the one that draws the clock sprite: its id is the renderer's own.
    const layerIds = (map.getStyle().layers ?? [])
      .filter(
        (layer) => layer.type === "symbol" && layer.layout?.["icon-image"] === ZONE_CLOCK_IMAGE_ID,
      )
      .map((layer) => layer.id);
    const badges = layerIds.length > 0 ? map.queryRenderedFeatures({ layers: layerIds }) : [];

    const badged: string[] = [];
    const places: Record<string, [number, number]> = {};
    const strays: string[] = [];
    for (const badge of badges) {
      const id = String(badge.properties.id);
      badged.push(id);
      if (badge.geometry.type !== "Point") {
        // A badge laid out on a polygon of the tiles: where MapLibre anchored it is its own.
        continue;
      }

      const [lng = 0, lat = 0] = badge.geometry.coordinates;
      const { x, y } = map.project([lng, lat]);
      const outline = outlines.get(id);
      places[id] = [lng, lat];
      if (
        !shown.has(id) ||
        outline === undefined ||
        x < 0 ||
        x > width ||
        y < 0 ||
        y > height ||
        !ringContains(outline, [x, y])
      ) {
        strays.push(`${id}@${Math.round(x)},${Math.round(y)}`);
      }
    }

    return { badged: badged.sort(), expected: [...shown].sort(), places, strays };
  }
}

window.zoneBadgeHarness = new ZoneBadgeHarnessImpl();
