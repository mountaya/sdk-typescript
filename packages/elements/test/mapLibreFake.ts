import type { LngLatBoundsLike } from "maplibre-gl";
import { vi } from "vite-plus/test";

/**
 * MapLibre's own module, read past the mock. A suite mocks `maplibre-gl` with what this file
 * builds, so an import of that specifier here would run the mock's factory, which imports this
 * file while it is still loading.
 */
const unmocked = await vi.importActual<typeof import("maplibre-gl")>("maplibre-gl");

/**
 * MapLibre's own bounds, unmocked. The façade reads a pan lock through this class, which the
 * mocked module hands it, and so does the stand-in's `setMaxBounds`, so every shape `maxBounds`
 * takes is read by both exactly as MapLibre reads it. Exported so a suite builds the locks it
 * passes from the same class.
 */
export const LngLatBounds = unmocked.LngLatBounds;

/**
 * The zoom floor MapLibre 6.10 holds every map to, and the stand-in with it. Exported so a suite
 * states the floor a map returns to in MapLibre's own terms.
 */
export const MAPLIBRE_MIN_ZOOM = -2;

/**
 * The zoom ceiling MapLibre 6.10 builds a map with when it is given none, and the stand-in with
 * it. Exported for the reason the floor is.
 */
export const MAPLIBRE_MAX_ZOOM = 22;

/**
 * How the next stand-in is built, for the cases that need a map as MapLibre first hands it over.
 * A stand-in reads it as it is constructed, so a suite sets it before it builds a map and puts it
 * back before each case.
 */
export const renderer = {
  /**
   * Whether the map starts before its first style has loaded, which is the state a real map is
   * in for the tick its constructor returns in. `finishStyle` loads it.
   */
  startsUnloaded: false,
};

/** The part of a style document the stand-in reads: the sources it names, and its layers. */
interface StyleSources {
  readonly layers?: readonly { id: string }[] | undefined;
  readonly sources?: Record<string, unknown> | undefined;
}

/** MapLibre's `transformStyle`, as far as the stand-in calls it. */
type StyleTransform = (previous: StyleSources | undefined, next: StyleSources) => StyleSources;

/**
 * A MapLibre stand-in that keeps a real ordered layer list.
 *
 * The ordering rules are the whole point of this class, and they are expressed as
 * `beforeId` arguments, so a mock that merely records calls would let a wrong anchor pass.
 * This one splices layers where the anchor says, which is what MapLibre does, so the
 * assertions can be about the resulting draw order rather than about arguments.
 *
 * One stand-in for every suite that drives the real `MountayaMap`, since a stand-in kept in
 * several copies is how one of them quietly stops modelling what MapLibre does. It lives under
 * `test/` for the reason `placementFake.ts` gives: a module under `src/` is a published one.
 */
export class FakeMap {
  readonly layers: { id: string }[] = [];
  readonly sources = new Map<string, unknown>();
  readonly handlers = new Map<string, ((payload?: unknown) => void)[]>();
  readonly setStyleCalls: unknown[] = [];
  readonly setStyleOptions: unknown[] = [];

  queryCount = 0;
  /** How many frames the map was asked for through `triggerRepaint`. */
  repaintCount = 0;
  /** The features under the pointer, each on the layer that drew it, topmost first. */
  rendered: { layer: { id: string }; properties: Record<string, unknown> }[] = [];
  /** Every hit-test asked, with the pixel and the layers it named. */
  readonly queries: { layers: readonly string[]; point: unknown }[] = [];
  /** The canvas the map draws into, which the stylesheet probe reads once the map loads. */
  canvas: HTMLCanvasElement | null = null;
  readonly easeToCalls: { duration?: number; zoom?: number }[] = [];
  readonly maxBoundsCalls: unknown[] = [];
  readonly jumpToCalls: object[] = [];
  /**
   * Every flight asked for, a fit's included: a map flies to the camera the contract's fit
   * computes rather than handing the renderer a box, so the stand-in models no `fitBounds`.
   */
  readonly flyToCalls: object[] = [];
  /** Every `addSource` made, by id, so a case can tell a rebuilt source from one kept. */
  readonly addSourceCalls: string[] = [];
  /**
   * Every `setTiles` a tile source was handed, by the source's id, so a case can tell a source
   * asked again in place from one rebuilt, and one asked again from one left alone.
   */
  readonly setTilesCalls: string[] = [];
  /** Every `addLayer` made, by id, so a case can tell a rebuilt layer from one kept. */
  readonly addLayerCalls: string[] = [];
  /** The camera moves asked for by name alone: `zoomIn`, `zoomOut`, `resetNorthPitch`. */
  readonly moves: string[] = [];

  /**
   * Whether a write to the style throws while the style is not loaded, as MapLibre's
   * `Style._checkLoaded` does. Off unless a case is about that window, since most cases are not.
   */
  checksLoaded = false;
  /**
   * How many of the next `setStyle` calls fail to fetch their document: MapLibre keeps the style
   * it had, fires `error`, then `idle` once the map settles, and never `style.load`.
   */
  failingStyles = 0;
  /**
   * Whether `setStyle` holds the document it is asked for until the case delivers it
   * ({@link deliverStyle}) or fails it ({@link failStyle}). Until then the style on the map is the
   * one that was there, layers included, as MapLibre keeps it while a document is fetched.
   */
  holdsStyles = false;
  removed = false;

  private zoom = 12;
  private minZoom = MAPLIBRE_MIN_ZOOM;
  private maxZoom = MAPLIBRE_MAX_ZOOM;
  private styleLoaded = !renderer.startsUnloaded;
  /** The document of the style on the map: the one it was built with, then each that arrived. */
  private shown: unknown;
  /** The document the latest `setStyle` asked for, which is the one a held swap delivers. */
  private asked: unknown;
  /** The `transformStyle` the latest `setStyle` was handed, which reads that document as it lands. */
  private askedTransform: StyleTransform | undefined;
  /**
   * The style kept aside while the WebGL context is lost, and null while the map holds one and
   * where the style on the map had not loaded at the loss, which MapLibre keeps none of.
   */
  private lostStyle: { layers: { id: string }[]; sources: Map<string, unknown> } | null = null;
  /** Whether the WebGL context is lost. */
  private contextLost = false;
  /** Whether the style set again as the context returned has yet to load. */
  private returning = false;
  /**
   * Whether the map holds a style at all: none once `setStyle(null)` has dropped it, and none
   * from the loss of the WebGL context until a style is set again or stood up for a write.
   */
  private held = true;
  /**
   * Whether no style has loaded on the map yet. MapLibre 6.10 calls a `transformStyle` once the
   * style it holds has loaded, so under one it waits for good on a style that never does.
   */
  private neverLoaded = renderer.startsUnloaded;

  constructor(readonly options: Record<string, unknown>) {
    this.shown = options.style;
  }

  /** The element the map was built into, as MapLibre answers it, where its controls are drawn. */
  getContainer(): HTMLElement {
    return this.options.container as HTMLElement;
  }

  /**
   * Commits the document asked for, and answers whether it changed anything of the style on the
   * map, as MapLibre 6.10 reads it on a real canvas. It applies a swap as a diff against the
   * style it holds, every source and layer added since included, and a diff that holds no
   * operation changes nothing and fires nothing, `style.load` least of all. A style that never
   * loaded has nothing to diff against and is rebuilt.
   *
   * A `transformStyle` reads the document first, beside the style on the map as MapLibre
   * serializes it. A source added since that its answer names is carried over, and every other
   * one goes with the layers. An answer that holds the serialized layers themselves is the style
   * on the map handed back: its layers stay, and the document shown is the one that was.
   *
   * A `transformStyle` that throws is caught inside MapLibre's diff. MapLibre then drops the
   * style it had, builds the next from scratch and calls the hook again on a frame of its own,
   * where a second throw is dropped: nothing is left on the map, nothing loads and nothing is
   * fired.
   */
  private commit() {
    const previous = { layers: [...this.layers], sources: Object.fromEntries(this.sources) };
    const next =
      typeof this.asked === "object" && this.asked !== null ? this.asked : { sources: {} };
    let answer: StyleSources | undefined;
    try {
      answer = this.askedTransform?.(previous, next);
    } catch {
      this.layers.length = 0;
      this.sources.clear();
      this.styleLoaded = false;

      return false;
    }

    const named = answer?.sources ?? {};
    const handedBack = answer?.layers === previous.layers;
    const carried = [...this.sources].filter(([id]) => id in named);
    const changesNothing =
      this.styleLoaded &&
      carried.length === this.sources.size &&
      (handedBack || this.layers.length === 0) &&
      (handedBack || JSON.stringify(this.asked) === JSON.stringify(this.shown));
    if (changesNothing) {
      return false;
    }

    if (!handedBack) {
      this.shown = this.asked;
      this.layers.length = 0;
    }
    this.sources.clear();
    for (const [id, source] of carried) {
      this.sources.set(id, source);
    }

    return true;
  }

  /** Refuses a write to a style that is not loaded, when the case asked for MapLibre's check. */
  private checkLoaded() {
    if (this.checksLoaded && !this.styleLoaded) {
      throw new Error("Style is not done loading.");
    }
  }

  /**
   * Loses the WebGL context, as MapLibre 6.10 answers it: it keeps the style it shows aside,
   * drops the style on the map, and reports the loss.
   *
   * It keeps a style aside only where that style has loaded. One that failed to load, one
   * still being built and one set again a step ago by an earlier return go with the context,
   * and nothing says so.
   */
  loseContext() {
    this.lostStyle =
      this.held && this.styleLoaded
        ? { layers: [...this.layers], sources: new Map(this.sources) }
        : null;
    this.contextLost = true;
    this.returning = false;
    this.layers.length = 0;
    this.sources.clear();
    this.styleLoaded = false;
    this.held = false;
    this.fire("webglcontextlost", {
      originalEvent: new Event("webglcontextlost"),
      type: "webglcontextlost",
    });
  }

  /**
   * Gives the WebGL context back, as MapLibre 6.10 answers it: the style kept aside as the
   * context was lost is set again in place of whatever was written since, the return is
   * reported, and the style says it loaded on a later frame.
   *
   * Where no style was kept aside none is set again: the return is reported with no
   * `styledataloading` ahead of it, no load follows, and the map holds the style stood up for a
   * write made meanwhile, or none.
   */
  restoreContext() {
    if (!this.contextLost) {
      return;
    }

    this.contextLost = false;
    const lost = this.lostStyle;
    this.lostStyle = null;
    if (lost === null) {
      this.fire("webglcontextrestored", {
        originalEvent: new Event("webglcontextrestored"),
        type: "webglcontextrestored",
      });

      return;
    }

    this.layers.length = 0;
    this.layers.push(...lost.layers);
    this.sources.clear();
    for (const [id, source] of lost.sources) {
      this.sources.set(id, source);
    }
    this.styleLoaded = false;
    this.held = true;
    this.fire("styledataloading", { dataType: "style", type: "styledataloading" });
    this.fire("webglcontextrestored", {
      originalEvent: new Event("webglcontextrestored"),
      type: "webglcontextrestored",
    });
    this.returning = true;
  }

  /** Loads the style set again as the context returned, on the frame MapLibre loads it on. */
  finishRestore() {
    if (!this.returning) {
      return;
    }

    this.returning = false;
    this.styleLoaded = true;
    this.fire("style.load");
  }

  /**
   * Builds the empty style MapLibre stands up for a source or a layer added while the map has
   * none, which loads in the step it is built and says so.
   */
  private buildEmptyStyleWhenDropped() {
    if (!this.held) {
      this.held = true;
      this.styleLoaded = true;
      this.fire("style.load");
    }
  }

  /**
   * Drops the style on the map and starts building the next from scratch, as MapLibre does for a
   * switch it cannot apply as a change to the style it holds: it says so with
   * `styledataloading`, and the style under construction takes no write until it has loaded
   * ({@link finishStyle}).
   */
  rebuildStyle() {
    this.layers.length = 0;
    this.sources.clear();
    this.styleLoaded = false;
    this.fire("styledataloading", { dataType: "style", type: "styledataloading" });
  }

  /**
   * Loads the style a map built unloaded started on, and says so as MapLibre does as a document
   * parses: `styledata` first, then `style.load`.
   */
  finishStyle() {
    this.styleLoaded = true;
    this.fire("styledata");
    this.fire("style.load");
  }

  /**
   * Brings in the document a held `setStyle` asked for: every source and layer of the style
   * before it goes, and the style says it loaded.
   */
  deliverStyle() {
    if (!this.commit()) {
      return;
    }

    this.styleLoaded = true;
    this.fire("style.load");
  }

  /**
   * Reports a failure and lets the map settle, as MapLibre does for a document it cannot fetch
   * and for a tile that fails while a document is still on its way: `error`, then `idle`.
   */
  failStyle() {
    this.fire("error", { error: new Error("style document: 503") });
    this.fire("idle");
  }

  /**
   * The style as MapLibre writes it out: its layers, and its sources in the order they were
   * added, each as its specification, the way `getSource` answers it without its `setData` or
   * its `setTiles`.
   */
  getStyle() {
    const sources = [...this.sources].map(([id, source]) => {
      const {
        setData: _setData,
        setTiles: _setTiles,
        ...specification
      } = source as { setData?: unknown; setTiles?: unknown };

      return [id, specification] as const;
    });

    return { layers: this.layers, sources: Object.fromEntries(sources) };
  }

  getLayersOrder() {
    // The draw-order ids, exactly as the renderer answers them: what the anchor resolver
    // walks, where getStyle above serializes the full layer objects.
    return this.layers.map((l) => l.id);
  }

  /**
   * Stores a Source OBJECT, not the specification it was given.
   *
   * That is what MapLibre hands back from `getSource`, and a GeoJSON source's `setData` is
   * how live data is replaced without rebuilding the layers over it. A fake that stored the
   * bare spec turns every `setData` into a TypeError, which is a fake bug that reads
   * exactly like a real one. A tile source's `setTiles` is how its addresses are replaced in
   * place, the source fetching its tiles anew under the layers over it, and only a tile source
   * holds one.
   */
  addSource(
    id: string,
    spec: { data?: GeoJSON.FeatureCollection; tiles?: string[]; type: string },
  ) {
    this.buildEmptyStyleWhenDropped();
    this.checkLoaded();
    this.addSourceCalls.push(id);
    const source = {
      ...spec,
      setData: (data: GeoJSON.FeatureCollection) => {
        source.data = data;
      },
      ...(["raster", "raster-dem", "vector"].includes(spec.type)
        ? {
            setTiles: (tiles: string[]) => {
              this.setTilesCalls.push(id);
              source.tiles = tiles;
            },
          }
        : {}),
    };
    this.sources.set(id, source);
  }

  getSource(id: string) {
    return this.sources.get(id);
  }

  removeSource(id: string) {
    this.checkLoaded();
    this.sources.delete(id);
  }

  addLayer(spec: { id: string }, beforeId?: string) {
    this.buildEmptyStyleWhenDropped();
    this.checkLoaded();
    this.addLayerCalls.push(spec.id);
    const at = beforeId === undefined ? -1 : this.layers.findIndex((l) => l.id === beforeId);
    if (at === -1) {
      this.layers.push(spec);

      return;
    }

    this.layers.splice(at, 0, spec);
  }

  getLayer(id: string) {
    return this.layers.find((l) => l.id === id);
  }

  removeLayer(id: string) {
    this.checkLoaded();
    const at = this.layers.findIndex((l) => l.id === id);
    if (at !== -1) {
      this.layers.splice(at, 1);
    }
  }

  /** Moves a layer to sit under `beforeId`, or on top when none is named, as MapLibre does. */
  moveLayer(id: string, beforeId?: string) {
    this.checkLoaded();
    const at = this.layers.findIndex((l) => l.id === id);
    if (at === -1) {
      throw new Error(`moveLayer on an absent layer: ${id}`);
    }

    const [layer] = this.layers.splice(at, 1);
    const anchor = beforeId === undefined ? -1 : this.layers.findIndex((l) => l.id === beforeId);
    if (layer !== undefined) {
      this.layers.splice(anchor === -1 ? this.layers.length : anchor, 0, layer);
    }
  }

  /** Writes onto the layer, as MapLibre does, so a paint is readable back. */
  setPaintProperty(id: string, name: string, value: unknown) {
    this.checkLoaded();
    const layer = this.layers.find((l) => l.id === id) as
      | { id: string; paint?: Record<string, unknown> }
      | undefined;
    if (layer === undefined) {
      throw new Error(`setPaintProperty on an absent layer: ${id}`);
    }

    layer.paint = { ...layer.paint, [name]: value };
  }

  /** Writes onto the layer, as MapLibre does, so visibility is readable back. */
  setLayoutProperty(id: string, name: string, value: unknown) {
    this.checkLoaded();
    const layer = this.layers.find((l) => l.id === id) as
      | { id: string; layout?: Record<string, unknown> }
      | undefined;
    if (layer === undefined) {
      throw new Error(`setLayoutProperty on an absent layer: ${id}`);
    }

    layer.layout = { ...layer.layout, [name]: value };
  }

  on(event: string, handler: (payload?: unknown) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }

  /**
   * Removes by REFERENCE, exactly as MapLibre does.
   *
   * That detail is the whole reason MapEventEngine exists (an anonymous handler cannot be
   * passed back), so a fake that cleared by event name would make the leak test pass for
   * the wrong reason.
   */
  off(event: string, handler: (payload?: unknown) => void) {
    const remaining = (this.handlers.get(event) ?? []).filter((entry) => entry !== handler);
    this.handlers.set(event, remaining);
  }

  /**
   * Self-clearing after one firing, as MapLibre's does.
   *
   * Modelled rather than aliased to `on`, because the difference is load-bearing: a
   * terrain switch registers two one-shot `style.load` listeners, and a fake that kept them
   * would report a leak on every switch that the real map does not have.
   */
  once(event: string, handler: (payload?: unknown) => void) {
    const wrapped = (payload?: unknown) => {
      this.off(event, wrapped);
      handler(payload);
    };
    this.on(event, wrapped);
  }

  /** Every listener currently attached, across all events. */
  listenerCount() {
    return [...this.handlers.values()].reduce((total, list) => total + list.length, 0);
  }

  fire(event: string, payload?: unknown) {
    if (event === "style.load") {
      this.neverLoaded = false;
    }

    // Iterating a copy: a once-listener removes itself as it fires, and mutating the array
    // mid-loop would skip the handler after it.
    for (const handler of [...(this.handlers.get(event) ?? [])]) {
      handler(payload);
    }
  }

  setStyle(style: unknown, options?: { transformStyle?: StyleTransform }) {
    this.setStyleCalls.push(style);
    this.setStyleOptions.push(options);
    if (style === null) {
      // MapLibre drops the style it holds and fires nothing.
      this.layers.length = 0;
      this.sources.clear();
      this.styleLoaded = false;
      this.held = false;

      return;
    }

    // MapLibre drops the document of an earlier swap as it is asked for the next.
    this.asked = style;
    this.askedTransform = options?.transformStyle;

    if (!this.held) {
      // No style to diff against and none to serialize: the style is built from the document,
      // which MapLibre says with `styledataloading` and which a `transformStyle` reads beside
      // no style before it.
      this.held = true;
      this.fire("styledataloading", { dataType: "style", type: "styledataloading" });
      if (this.failingStyles > 0) {
        this.failingStyles -= 1;
        // The document never arrives. The style under construction is the one the map holds
        // and never loads, the hook is never called, and a map with no loaded style draws no
        // frame to report `idle` from.
        queueMicrotask(() => {
          this.fire("error", { error: new Error("style document: 503") });
        });

        return;
      }

      options?.transformStyle?.(undefined, typeof style === "object" ? style : { sources: {} });
      this.shown = style;
      queueMicrotask(() => {
        this.styleLoaded = true;
        this.fire("style.load");
      });

      return;
    }

    if (options?.transformStyle !== undefined && this.neverLoaded) {
      // The hook waits on a `style.load` of the style the map holds, which never loaded.
      return;
    }

    if (this.holdsStyles) {
      return;
    }

    if (this.failingStyles > 0) {
      this.failingStyles -= 1;
      // The document never arrives, so the style on the map is the one that was there. A map no
      // style has loaded on draws no frame, so no `idle` follows the error there.
      const drawsFrames = !this.neverLoaded;
      queueMicrotask(() => {
        this.fire("error", { error: new Error("style document: 503") });
        if (drawsFrames) {
          this.fire("idle");
        }
      });

      return;
    }

    // MapLibre destroys everything on a style swap. Reproducing that is the only way the
    // replay test can fail when replay is broken.
    if (!this.commit()) {
      return;
    }

    this.styleLoaded = false;

    queueMicrotask(() => {
      this.styleLoaded = true;
      this.fire("style.load");
    });
  }

  /** Answers nothing for a map that holds no style, as MapLibre does. */
  isStyleLoaded() {
    return this.held ? this.styleLoaded : undefined;
  }

  /** Counts the frames asked for. The stand-in draws none, and reports `idle` where a case fires it. */
  triggerRepaint() {
    this.repaintCount += 1;
  }

  getZoom() {
    return this.zoom;
  }

  setZoom(zoom: number) {
    this.zoom = zoom;
  }

  easeTo(options: { duration?: number; zoom?: number }) {
    // A plain copy, as MapLibre merges a call's options over its defaults: a member that
    // arrives as `undefined` is kept, and replaces the default it stands over.
    this.easeToCalls.push({ ...options });
    if (options.zoom !== undefined) {
      this.zoom = options.zoom;
    }
  }

  jumpTo(options: object) {
    this.jumpToCalls.push({ ...options });
  }

  flyTo(options: object) {
    this.flyToCalls.push({ ...options });
  }

  zoomIn() {
    this.moves.push("zoomIn");
  }

  zoomOut() {
    this.moves.push("zoomOut");
  }

  resetNorthPitch() {
    this.moves.push("resetNorthPitch");
  }

  project(lngLat: [number, number]) {
    return { x: lngLat[0] * 10, y: lngLat[1] * 10 };
  }

  unproject(point: [number, number]) {
    return { lat: point[1] / 10, lng: point[0] / 10 };
  }

  /**
   * Refuses a lock whose longitude edges wrap onto one meridian, or whose latitude edges are one
   * parallel, as MapLibre 6.10 does.
   *
   * MapLibre reads a lock through `LngLatBounds.convert`, then wraps both of its longitude edges
   * into one world before it measures the lock, so the edges of a lock a whole turn wide meet, as
   * do those of a lock no width at all, the lock measures nothing, and its constrain divides by
   * that and throws a TypeError from inside the transform. It divides by the lock's height the
   * same way, so a lock no height at all ends on the same line. The lock is read here through the
   * same class, so a BoundingBox, a pair of corners and an `LngLatBounds` are refused alike.
   * Modelled rather than accepting every lock, because a fake that took the whole world written
   * as [-180, 180] would pass here the lock that throws in a browser.
   */
  setMaxBounds(bounds: LngLatBoundsLike | null) {
    if (bounds !== null) {
      const lock = LngLatBounds.convert(bounds);
      const meridian = (lng: number) => (((lng + 180) % 360) + 360) % 360;
      if (
        meridian(lock.getWest()) === meridian(lock.getEast()) ||
        lock.getSouth() === lock.getNorth()
      ) {
        throw new TypeError("Cannot read properties of null (reading '0')");
      }
    }

    this.maxBoundsCalls.push(bounds);
  }

  /**
   * Refuses a floor under MapLibre's own or above the current ceiling, in MapLibre 6.10's words.
   * Modelled because the order two valid limits are applied in is what a fake that took any
   * number would never see.
   */
  setMinZoom(minZoom: number) {
    if (!(minZoom >= MAPLIBRE_MIN_ZOOM && minZoom <= this.maxZoom)) {
      throw new Error(
        `minZoom must be between ${MAPLIBRE_MIN_ZOOM} and the current maxZoom, inclusive`,
      );
    }

    this.minZoom = minZoom;
  }

  /** Refuses a ceiling under the current floor, in MapLibre 6.10's words. */
  setMaxZoom(maxZoom: number) {
    if (!(maxZoom >= this.minZoom)) {
      throw new Error("maxZoom must be greater than the current minZoom");
    }

    this.maxZoom = maxZoom;
  }

  getMinZoom() {
    return this.minZoom;
  }

  getMaxZoom() {
    return this.maxZoom;
  }

  getCenter() {
    return { lat: 45.83, lng: 6.86 };
  }

  getBearing() {
    return 0;
  }

  getPitch() {
    return 0;
  }

  /**
   * Counted, because "was this queried at all" is the assertion for the hover guard, and
   * answered from {@link rendered} on the layers the query names, as the renderer scopes it.
   */
  queryRenderedFeatures(point?: unknown, options?: { layers?: readonly string[] }) {
    const layers = options?.layers ?? [];
    this.queryCount += 1;
    this.queries.push({ layers, point });

    return this.rendered.filter((feature) => layers.includes(feature.layer.id));
  }

  getCanvas() {
    return this.canvas;
  }

  /** The images registered on the map, by id, as MapLibre's image registry holds them. */
  readonly images = new Map<string, unknown>();
  /**
   * The resolver MapLibre asks for an image the style names and the map does not hold, as the
   * map was last handed it, or null once it is cleared.
   */
  missingImageResolver: ((id: string) => void | Promise<void>) | null = null;

  hasImage(id: string) {
    return this.images.has(id);
  }

  addImage(id: string, image: unknown) {
    this.images.set(id, image);
  }

  // MapLibre 6 holds the missing-sprite resolver on the map rather than taking it as a
  // `styleimagemissing` listener, and the event engine clears it on dispose. A stand-in
  // without it fails in teardown rather than in an assertion. It keeps the resolver, so a case
  // asks it for an image as MapLibre would.
  setMissingStyleImageResolver(resolver: ((id: string) => void | Promise<void>) | null) {
    this.missingImageResolver = resolver;
  }

  remove() {
    this.removed = true;
  }
}

/**
 * Every stand-in the mocked module has built, in order, so the last is the one the latest
 * `MountayaMap` draws into. A suite reads its map here, and empties it before each case.
 */
export const built: FakeMap[] = [];

/** A marker the façade pinned, as the stand-in below recorded it. */
interface PinnedMarker {
  readonly element: HTMLElement | undefined;
  lngLat: unknown;
  /** The popup's text, when the marker was given one. */
  label: string | undefined;
  /** Whether the popup's text went through `setText`, which never parses markup. */
  labelIsText: boolean;
  removed: boolean;
}

/**
 * Every marker the façade has pinned through the mocked module, in order. A suite reads its
 * markers here, and empties it before each case.
 */
export const pinned: PinnedMarker[] = [];

/**
 * fakeMapLibreModule answers the module a suite mocks `maplibre-gl` with: {@link FakeMap} as its
 * `Map`, each map it builds recorded in {@link built}, a `Marker` that records into
 * {@link pinned}, a `Popup` that keeps its text, MapLibre's own {@link LngLatBounds}, and the
 * worker seam.
 *
 * A suite hands it to `vi.mock` through a dynamic import of this module, since the mock is
 * hoisted above every import, and a runner with no hoisting hands it to `vi.doMock` before it
 * imports the façade. Each call builds its classes afresh, over the registries of this module.
 *
 * The answer is typed as a module's named exports and no closer: a stand-in class is no MapLibre
 * type, and the classes built per call hold private members no declaration of this function can
 * name.
 */
export const fakeMapLibreModule = (): Record<string, unknown> => {
  class Map_ extends FakeMap {
    constructor(options: Record<string, unknown>) {
      super(options);
      built.push(this);
    }
  }

  // NAMED exports, not members of a `default` object. MapLibre 6 is ESM-only and publishes
  // no default export, so `mountayaMap.ts` imports the namespace, and a mock still shaped
  // as `{ default: … }` resolves every one of these to undefined, which surfaces as
  // `Map_ is not a constructor` rather than as a wrong mock.
  return {
    // The worker seam the façade settles before it constructs a map. `getWorkerUrl` answers
    // truthy so `ensureMapLibreWorker` takes its "somebody already chose" path: a suite over
    // this stand-in is about the façade, and the real path runs `new URL(…, import.meta.url)`
    // against a specifier that only resolves once the package is built.
    getVersion: () => "6.10.0",
    getWorkerUrl: () => "https://example.test/maplibre-gl-worker.mjs",
    setWorkerUrl: () => {},
    LngLatBounds,
    Map: Map_,
    Marker: class {
      private readonly record: PinnedMarker;

      constructor(options: { element?: HTMLElement } = {}) {
        this.record = {
          element: options.element,
          label: undefined,
          labelIsText: false,
          lngLat: undefined,
          removed: false,
        };
        pinned.push(this.record);
      }
      setLngLat(lngLat: unknown) {
        this.record.lngLat = lngLat;

        return this;
      }
      /**
       * Appends the marker's element to the map's container where the map was built in an element,
       * as MapLibre appends it to its canvas container, so the order of the elements is the order
       * the markers stack in.
       */
      addTo(map: { getContainer: () => unknown }) {
        const container = map.getContainer();
        if (
          typeof container === "object" &&
          container !== null &&
          "append" in container &&
          this.record.element !== undefined
        ) {
          (container as HTMLElement).append(this.record.element);
        }

        return this;
      }
      getElement() {
        return this.record.element;
      }
      setPopup(popup: { text?: string; viaText?: boolean }) {
        this.record.label = popup.text;
        this.record.labelIsText = popup.viaText === true;

        return this;
      }
      remove() {
        this.record.removed = true;
        this.record.element?.remove();
      }
    },
    Popup: class {
      text: string | undefined;
      viaText = false;

      setText(text: string) {
        this.text = text;
        this.viaText = true;

        return this;
      }
      setHTML(html: string) {
        this.text = html;

        return this;
      }
    },
  };
};
