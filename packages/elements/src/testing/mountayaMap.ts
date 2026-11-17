/**
 * A `MountayaMap` double for a suite with no WebGL context: a consumer's own, and this package's.
 *
 * `MountayaMap` builds a real MapLibre map in its constructor, so a suite with no WebGL context
 * has nowhere to hand a map double in. This emulates the slice of the map that the editor's
 * client and overlay renderer drive, over a raw map or a fake of one, and it MODELS that state
 * rather than stubbing it: the ordering assertions read back the anchor each insert resolved, so
 * a double that appended would pass what a real map fails.
 */

import type {
  AddLayerObject,
  LngLatBoundsLike,
  Map as MapLibreMap,
  StyleSpecification,
  TransformStyleFunction,
} from "maplibre-gl";
import { LngLat, Marker } from "maplibre-gl";

import { MapEventEngine } from "../compose/engines/events.js";
import {
  MountayaMap,
  STREETVIEW_COVERAGE_LAYER,
  STREETVIEW_COVERAGE_SOURCE,
  STREETVIEW_COVERAGE_TILES,
  ZOOM_EASE_MS,
} from "../compose/engines/mountayaMap.js";
import { beforeIdForRank } from "../compose/rules/layerOrder.js";
import type { CameraConstraints } from "../compose/rules/mapOptions.js";
import { isBoundingBox, readBoxLock } from "../compose/rules/panLock.js";
import { statedMembers } from "../compose/rules/patch.js";
import { ENRICHMENT_SLOT_PREFIX, SPECIFICATION_SLOT_PREFIX } from "../compose/rules/slotNames.js";
import type { MarkerOptions, MountOptions, Overlay, RasterPaint } from "../compose/rules/types.js";
import { readZoomLimits } from "../compose/rules/viewOptions.js";
import { errorFrom, MountayaElementsError } from "../errors/rules/errors.js";
import type { BoundingBox } from "../geo/rules/types.js";
import { lucideIconProvider } from "../icons/rules/lucideMarkers.gen.js";
import { LayerRank, rankForTileLayer } from "../layers/rules/order.js";
import type { TileSpecification } from "../rules/types.js";
import { browserGeolocation } from "../seams/rules/geolocation.js";
import { applySpecification, removeSpecification } from "../style/rules/apply.js";
import {
  applyLanguageToStyle,
  clampMapLanguage,
  type MapLanguage,
} from "../style/rules/language.js";

/**
 * DoubleSlot is one overlay slot's intent (the specification it wants drawn and the
 * caller's post-mount hook), held together so the style-swap replay can redraw the
 * layers AND re-run the hook, which is the pair the renderer's own state depends on.
 */
interface DoubleSlot {
  readonly onMounted?: MountOptions["onMounted"];
  readonly specification: TileSpecification;
}

/**
 * The exclusive category-overlay slot. It mirrors the façade's own name, as the slot prefixes
 * this double reads from the map's rules do, so a slot here answers to the same name it does
 * there.
 */
const OVERLAY_SLOT = "overlay";

/**
 * MountayaMapDoubleOptions is what a double is built from beside its raw map: the two options of
 * a `MountayaMap` that decide the language of a map given none.
 */
export interface MountayaMapDoubleOptions {
  /**
   * The client whose language the labels follow, read as a `MountayaMap` reads its own: the
   * language the client sends with its requests. A `Mountaya` client satisfies it, and so does
   * an object holding that one member.
   *
   * @default No client: the labels follow the environment's language.
   */
  readonly client?:
    | { readonly transport: { readonly requestLanguage?: string | undefined } }
    | undefined;
  /**
   * The language the labels are drawn in, as `MountayaMapOptions.language` states it.
   *
   * @default The client's language, then the environment's (`navigator.language`), read by
   *   `clampMapLanguage`: by its primary subtag, and English where the tiles carry no labels in
   *   it.
   */
  readonly language?: MapLanguage | undefined;
}

/**
 * boxLock writes a `BoundingBox` pan lock as `setMaxBounds` takes it, through the one rule a
 * `MountayaMap` reads a box lock by ({@link readBoxLock}): canonical form, the whole world a
 * hair under a turn wide, and the refusal of a lock with no area.
 *
 * A lock in one of MapLibre's other shapes is refused by name. A `MountayaMap` has MapLibre
 * read those, and this double holds no MapLibre to read them with, so an assertion about one
 * belongs against a `MountayaMap`.
 *
 * @throws `MountayaElementsError` for a lock that is no `BoundingBox`, and for a box with an
 *   edge at no finite coordinate, no width or no height.
 */
const boxLock = (bounds: BoundingBox | LngLatBoundsLike): BoundingBox => {
  if (!isBoundingBox(bounds)) {
    throw new MountayaElementsError(
      "createMountayaMapDouble: setConstraints models a maxBounds written as a BoundingBox, " +
        "[west, south, east, north]. A lock in another of MapLibre's shapes is read by MapLibre, " +
        "so pass a BoundingBox here, or assert that lock against a MountayaMap.",
    );
  }

  return readBoxLock(bounds);
};

/**
 * The slice of the façade this double actually implements.
 *
 * Named as a `Pick` rather than left to inference so that a signature change on any of these
 * members is a compile error here, in the file that has to answer for it. The façade publishes
 * far more than this, and the members below are the ones the renderer calls onto it: a
 * boundary that only widens as the renderer delegates more, which is precisely why it should
 * not be held by a cast alone.
 */
type StubbedFacade = Pick<
  MountayaMap,
  | "addEnrichmentSpecification"
  | "addLayer"
  | "addMarker"
  | "clearEnrichments"
  | "clearOverlay"
  | "clearSpecifications"
  | "easeIntoZoomRange"
  | "events"
  | "geolocation"
  | "getLanguage"
  | "getSpecifications"
  | "getZoomLimits"
  | "icons"
  | "isLayerVisible"
  | "raw"
  | "removeEnrichment"
  | "removeLayer"
  | "removeMarker"
  | "removeSpecification"
  | "setConstraints"
  | "setLanguage"
  | "setLayerVisibility"
  | "setOverlaySpecification"
  | "setSpecification"
  | "setStreetviewCoverage"
  | "setStyle"
>;

/**
 * createMountayaMapDouble builds a `MountayaMap` double over a raw map, or over a fake of one.
 *
 * It models the slice of the map the editor's client and overlay renderer drive: the raw map,
 * the shared listener manager, the ranked insert and its teardown half, the style swap, layer
 * visibility and the label language, the markers, and the slots every drawing is mounted into
 * (the category overlay, the enrichment stack, and one named specification per tile source). A
 * member outside that slice throws a `MountayaElementsError` naming it.
 *
 * It models a map whose WebGL context is never lost: a style switch is handed to the fake at
 * once. A suite that holds a lost context holds it on a real canvas, as this repository's browser
 * suite does.
 *
 * The state is MODELLED rather than stubbed, because every one of these is a question the
 * renderer asks and then acts on. Visibility is kept whether or not the layer exists, so a
 * category toggled before its overlay arrives is born hidden, and the language is applied again
 * on each style load through the package's own walk. A slot draws and tears down through
 * `applySpecification` and `removeSpecification`, the map's own, and what is modelled around
 * them is the bookkeeping: a mount is asynchronous where a clear is not, mounting a slot replaces
 * what it held, and a style swap redraws every slot and runs its hook again.
 *
 * `setConstraints` hands the raw map the zoom limits and the pan lock a call names, as a
 * `MountayaMap` hands them. The zoom window is read by the map's own rule against the window the
 * raw map holds (`getMinZoom`, `getMaxZoom`): a limit the map refuses is refused here in the same
 * words, and a window above the one in place has its ceiling written before its floor. A lock
 * written as a `BoundingBox` goes through the rules a `MountayaMap` writes one by, and a lock in
 * another of MapLibre's shapes is refused by name, since MapLibre is what reads those. A call
 * refused for either half applies nothing.
 *
 * `getLanguage` answers the language last set, and until one is set the language a `MountayaMap`
 * built from the same options starts in ({@link MountayaMapDoubleOptions}).
 *
 * A mount waits on the style, and one a later mount of its slot or a clear supersedes while it
 * waits draws nothing and runs no hook.
 *
 * `addLayer` holds a layer added before any style has parsed, as a `MountayaMap` holds it: the
 * layer is placed as the first style loads, the last of several adds of one id is the one
 * placed, and `removeLayer` withdraws it. The style is read as the double is built and where no
 * load has said so since, through `isStyleLoaded`: a fake that answers none is one no case holds
 * at the style, and takes a layer at once. `setStreetviewCoverage` reads a paint member stated
 * as `undefined` as left out, as the map does.
 *
 * A fake that reports an `error` while a `setStyle` is on its way is asked for a frame through
 * `triggerRepaint` where it answers one, and for nothing where it answers none: such a fake
 * reports the `idle` that gives the switch up itself.
 *
 * The body is one long closure on purpose. Every member reads the same registries (the rank of
 * each layer, the hidden set, what each slot wants and holds), as the methods of the class it
 * stands in for read one instance, and a member lifted out would take them all as parameters.
 *
 * @param map The MapLibre map, or the fake of one, every member of the double reads and writes.
 * @param options What decides the language of a map given none.
 * @returns The double, typed as the map it stands in for. A method outside the slice it
 *   models throws a `MountayaElementsError` that names it.
 * @throws `MountayaElementsError` from `setConstraints`: for a zoom limit that is no finite
 *   number, a floor under the lowest zoom a map takes, and a floor above its ceiling, the one
 *   stated beside it or the one the raw map holds; and for a `maxBounds` that is no `BoundingBox`
 *   and for a box with no area.
 */
export const createMountayaMapDouble = (
  map: MapLibreMap,
  options: MountayaMapDoubleOptions = {},
): MountayaMap => {
  const layerRankById = new Map<string, number>();
  // Which layers are meant to be hidden. Keyed by layer id and kept whether or not the layer
  // is on the map, so the intent outlives a style swap exactly as the façade's does.
  const hiddenLayerIds = new Set<string>();
  const events = new MapEventEngine(map);

  // Whether a style has parsed, which is all a style needs to take a layer, read as the façade
  // reads it: off the renderer as the double is built, and again where no load has said so yet.
  // A fake that states no `isStyleLoaded` cannot be held at the style, and is read as parsed.
  const reportsLoaded = (): boolean =>
    typeof map.isStyleLoaded !== "function" || map.isStyleLoaded() === true;
  let styleParsed = reportsLoaded();
  const hasStyleParsed = (): boolean => {
    styleParsed ||= reportsLoaded();

    return styleParsed;
  };

  // The layers of the caller's own added before any style had parsed, by id and in the order
  // each was last asked for, until the first style that loads takes them.
  const pendingLayers = new Map<
    string,
    { readonly layer: AddLayerObject; readonly rank: LayerRank }
  >();
  let awaitingFirstStyle = false;

  /**
   * placeLayer writes one layer of the caller's own at its rank, or moves one already on the
   * style to it, as a `MountayaMap` does: a layer added again at the rank it holds is left
   * where it is.
   */
  const placeLayer = (layer: AddLayerObject, rank: LayerRank): void => {
    const placed = map.getLayer(layer.id) !== undefined;
    if (placed && layerRankById.get(layer.id) === rank) {
      return;
    }

    // Anchor first, rank second, so a layer can never anchor against itself. A layer moving to
    // another rank is on the style already, so its own entry leaves the registry first.
    layerRankById.delete(layer.id);
    const beforeId = beforeIdForRank(map, layerRankById, rank);
    layerRankById.set(layer.id, rank);

    if (!placed) {
      map.addLayer(layer, beforeId);

      return;
    }

    // A fake of the renderer that answers no `moveLayer` keeps no draw order to move within.
    if (typeof map.moveLayer === "function") {
      map.moveLayer(layer.id, beforeId);
    }
  };

  /** placePendingLayers places every layer that waited on the first style, in order. */
  const placePendingLayers = (): void => {
    const waiting = [...pendingLayers.values()];
    pendingLayers.clear();
    for (const { layer, rank } of waiting) {
      placeLayer(layer, rank);
    }
  };

  // What each slot wants drawn, and what it currently has drawn. Two maps rather than one
  // for the reason the façade keeps two: the intent survives a style swap that destroys
  // every layer, and the replay reads the first to rebuild the second.
  const desiredBySlot = new Map<string, DoubleSlot>();
  const mountedBySlot = new Map<string, { layerIds: string[]; sourceIds: string[] }>();

  // Which request holds each slot: a mount draws only while it is the latest request for its
  // slot, so one a later mount or a clear supersedes draws nothing and runs no hook.
  const requestBySlot = new Map<string, number>();
  let requestCount = 0;

  /**
   * claimSlot records a new request for a slot and returns its token, which supersedes a mount
   * still waiting to draw into the slot.
   */
  const claimSlot = (slot: string): number => {
    requestCount += 1;
    requestBySlot.set(slot, requestCount);

    return requestCount;
  };

  /** drawSlot renders one slot's specification, every layer at its own rank. */
  const drawSlot = (slot: string, entry: DoubleSlot): void => {
    mountedBySlot.set(
      slot,
      applySpecification(map, entry.specification, {
        anchorFor: (layer) => {
          // Anchor first, rank second, so a layer can never anchor against itself.
          const rank = rankForTileLayer(layer);
          const anchor = beforeIdForRank(map, layerRankById, rank);
          layerRankById.set(layer.id, rank);

          return anchor;
        },
        hidden: hiddenLayerIds,
      }),
    );
  };

  const unmountSlot = (slot: string, options: { keepDesired?: boolean | undefined } = {}): void => {
    // A removal supersedes every mount still waiting to draw into the slot.
    if (options.keepDesired !== true) {
      requestBySlot.delete(slot);
    }

    const live = mountedBySlot.get(slot);
    if (live !== undefined) {
      removeSpecification(map, live);
      for (const id of live.layerIds) {
        layerRankById.delete(id);

        // Visibility intent outlives a re-mount of the same slot and ends with a real
        // removal, so a later layer reusing the id starts at its own default.
        if (options.keepDesired !== true) {
          hiddenLayerIds.delete(id);
        }
      }
      mountedBySlot.delete(slot);
    }

    if (options.keepDesired !== true) {
      desiredBySlot.delete(slot);
    }
  };

  /**
   * mountSlot records what a slot wants, draws it, and hands the live ids to the hook.
   *
   * The wait before drawing is the point: the façade holds a mount until the map is ready to
   * take sources and layers, so a mount never completes in the caller's own turn and layers
   * asked for during a style swap land on the style that survives rather than the one being
   * discarded. Recording the intent BEFORE the wait is the other half: a slot is replayable
   * from the moment it is asked for, so a swap that lands mid-flight still redraws it.
   *
   * **It deliberately does not ease the camera, where the façade's two slot methods do.**
   * Modelling the ease would mean reimplementing the zoom arithmetic here and then asserting
   * against this file's own copy of it, which proves nothing about either. The consequence is
   * worth knowing before writing a test: an assertion about the camera moving on a slot mount
   * would pass here unconditionally, so it belongs in `mountayaMap.test.ts` beside the real
   * implementation. What this double is for is the slot BOOKKEEPING: which ids reached the
   * style, what survives a replay, and in what order.
   */
  const mountSlot = async (
    slot: string,
    specification: TileSpecification,
    options: MountOptions,
  ): Promise<void> => {
    const entry: DoubleSlot = { onMounted: options.onMounted, specification };
    const token = claimSlot(slot);
    desiredBySlot.set(slot, entry);

    await new Promise<void>((resolve) => {
      events.afterStyleLoad(resolve);
    });

    // A later mount of the slot, or a clear, made while the style loaded owns it by now.
    if (requestBySlot.get(slot) !== token) {
      return;
    }

    unmountSlot(slot, { keepDesired: true });
    drawSlot(slot, entry);

    const live = mountedBySlot.get(slot);
    await options.onMounted?.({
      layerIds: live?.layerIds ?? [],
      sourceIds: live?.sourceIds ?? [],
      specification,
    });
  };

  /**
   * replaySlots redraws every slot onto a freshly-loaded style and re-runs its hook.
   *
   * The hooks run in a SECOND pass, after every slot is live, rather than inside the draw
   * loop: a hook's job is to add or re-assert something against what the package drew, and
   * interleaving would run the first one against a style holding only the first slot.
   */
  const replaySlots = async (): Promise<void> => {
    for (const [slot, entry] of desiredBySlot) {
      drawSlot(slot, entry);
    }

    for (const [slot, entry] of desiredBySlot) {
      const live = mountedBySlot.get(slot);
      await entry.onMounted?.({
        layerIds: live?.layerIds ?? [],
        sourceIds: live?.sourceIds ?? [],
        specification: entry.specification,
      });
    }
  };

  // The label language, re-applied on every style load exactly as the façade does: a fresh
  // style's symbol layers all carry the default `name` text-field, so a base-map switch that
  // did not re-apply would silently drop back to it. The walk itself is the package's own
  // export, so this double cannot answer differently from the map it stands in for.
  let language: MapLanguage | null = null;
  let watchingStyleLoad = false;

  // What `getLanguage` answers until a language is set, resolved once, here, as the façade
  // resolves its own at construction: the language the double is built with, then the client's,
  // then the environment's. It is never applied to the style: only `setLanguage` writes labels.
  const initialLanguage =
    options.language ??
    clampMapLanguage(options.client?.transport.requestLanguage ?? globalThis.navigator?.language);
  const applyLanguage = (): void => {
    if (language !== null) {
      applyLanguageToStyle(map, language, { skip: (layerId) => layerRankById.has(layerId) });
    }
  };

  // The marker registry, kept the way the façade keeps it: id-keyed, so adding under an id in
  // use replaces rather than stacks, and a removal can find one. Built on a real Marker so a
  // suite that stubs the maplibre module still observes the construction: the double is meant
  // to be indistinguishable from the façade at this seam, not a second implementation of it.
  const markers = new Map<string, Marker>();

  const double: StubbedFacade = {
    addEnrichmentSpecification: (overlay: Overlay, options: MountOptions = {}): Promise<void> =>
      // Keyed on the overlay's own slug, so enrichments stack where the category overlay
      // replaces, and `removeEnrichment` answers by the same name.
      mountSlot(`${ENRICHMENT_SLOT_PREFIX}${overlay.slug}`, { sources: overlay.sources }, options),
    addLayer: (layer: AddLayerObject, rank: LayerRank): void => {
      // An add of this id that waited is replaced by this one, and waits again last.
      pendingLayers.delete(layer.id);
      if (!hasStyleParsed()) {
        pendingLayers.set(layer.id, { layer, rank });
        // One wait stands for every layer held: it ends as the first style loads.
        if (!awaitingFirstStyle) {
          awaitingFirstStyle = true;
          events.afterStyleLoad(() => {
            awaitingFirstStyle = false;
            styleParsed = true;
            placePendingLayers();
          });
        }

        return;
      }

      placePendingLayers();
      placeLayer(layer, rank);
    },
    addMarker: (marker: MarkerOptions): void => {
      markers.get(marker.id)?.remove();

      const instance = new Marker()
        .setLngLat(new LngLat(marker.lngLat[0], marker.lngLat[1]))
        .addTo(map);
      markers.set(marker.id, instance);
    },
    clearEnrichments: (): void => {
      for (const slot of [...desiredBySlot.keys()]) {
        if (slot.startsWith(ENRICHMENT_SLOT_PREFIX)) {
          unmountSlot(slot);
        }
      }
    },
    clearOverlay: (): void => {
      unmountSlot(OVERLAY_SLOT);
    },
    clearSpecifications: (): void => {
      for (const slot of [...desiredBySlot.keys()]) {
        if (slot.startsWith(SPECIFICATION_SLOT_PREFIX)) {
          unmountSlot(slot);
        }
      }
    },
    easeIntoZoomRange: (range: { maxzoom: number; minzoom: number }): void => {
      // The façade's body, forwarded onto the same raw map the assertions read. A layer
      // out of zoom range renders nothing AND reports nothing, so the camera meets it.
      const zoom = map.getZoom();
      if (zoom >= range.minzoom && zoom <= range.maxzoom) {
        return;
      }

      map.easeTo({
        duration: ZOOM_EASE_MS,
        zoom: zoom < range.minzoom ? range.minzoom : range.maxzoom,
      });
    },
    events,
    // The real seam, not a stub: it reads `globalThis.navigator` at CALL time, so a suite that
    // stubs the browser's geolocation still drives exactly what an application drives. A double
    // that answered on its own would be a second implementation for the editor's camera framing
    // to be asserted against.
    geolocation: browserGeolocation(),
    getLanguage: (): MapLanguage => language ?? initialLanguage,
    getSpecifications: (): readonly string[] =>
      // Answered from what the slots WANT drawn, so a name asked for during a style swap is
      // reported before its layers land: the same emptiness `removeSpecification` addresses.
      [...desiredBySlot.keys()]
        .filter((slot) => slot.startsWith(SPECIFICATION_SLOT_PREFIX))
        .map((slot) => slot.slice(SPECIFICATION_SLOT_PREFIX.length)),
    // Read off the raw map, as the façade reads it, so the window `setConstraints` wrote is the
    // window answered.
    getZoomLimits: (): { readonly max: number; readonly min: number } => ({
      max: map.getMaxZoom(),
      min: map.getMinZoom(),
    }),
    // The glyph set every sprite the renderer bakes is drawn from. The double carries the
    // application's real provider rather than an empty one, so a sprite assertion runs
    // against the glyph table it was written for.
    icons: lucideIconProvider,
    isLayerVisible: (id: string): boolean => !hiddenLayerIds.has(id),
    raw: map,
    removeEnrichment: (slug: string): void => {
      unmountSlot(`${ENRICHMENT_SLOT_PREFIX}${slug}`);
    },
    removeLayer: (id: string): void => {
      // A layer still waiting on the first style is withdrawn, and never placed.
      pendingLayers.delete(id);
      if (map.getLayer(id) !== undefined) {
        map.removeLayer(id);
      }

      layerRankById.delete(id);
      // A real removal ends the visibility intent too: manifest layer ids carry a per-source
      // prefix that is not stable, so intent kept past the layer it described can land on an
      // unrelated layer that reuses the id.
      hiddenLayerIds.delete(id);
    },
    removeMarker: (id: string): void => {
      markers.get(id)?.remove();
      markers.delete(id);
    },
    removeSpecification: (name: string): void => {
      unmountSlot(`${SPECIFICATION_SLOT_PREFIX}${name}`);
    },
    setConstraints: (constraints: CameraConstraints): void => {
      // Both halves are read before either is written, so a call refused for one applies nothing,
      // as the façade applies nothing. The zoom window is read by the façade's own rule, against
      // the window the raw map holds.
      const zoom = readZoomLimits(
        constraints.zoom,
        { max: map.getMaxZoom(), min: map.getMinZoom() },
        "setConstraints",
      );
      const lock =
        constraints.maxBounds == null ? constraints.maxBounds : boxLock(constraints.maxBounds);

      // The window is written far limit first: MapLibre refuses a floor above the ceiling it
      // holds, so a window above the one in place has its ceiling raised before its floor.
      if (zoom.ceilingFirst && zoom.max !== undefined) {
        map.setMaxZoom(zoom.max);
      }
      if (zoom.min !== undefined) {
        map.setMinZoom(zoom.min);
      }
      if (!zoom.ceilingFirst && zoom.max !== undefined) {
        map.setMaxZoom(zoom.max);
      }
      if (lock !== undefined) {
        map.setMaxBounds(lock);
      }
    },
    setLanguage: (next: string): void => {
      language = clampMapLanguage(next);

      // Watch from the first language onwards rather than from construction: a fresh style's
      // symbol layers all carry the default `name`, so the choice has to be re-applied on
      // every style load, but until one is made there is nothing to re-apply, and a double
      // that subscribed regardless would demand an event surface from every fake that builds
      // one, including the minimal ones that never touch language.
      if (!watchingStyleLoad) {
        watchingStyleLoad = true;
        events.on("style.load", applyLanguage);
      }

      events.afterStyleLoad(applyLanguage);
    },
    setLayerVisibility: (id: string, visible: boolean): void => {
      // Intent first and unconditionally, so a layer toggled before it mounts is BORN with
      // the choice rather than corrected a frame after it appears.
      if (visible) {
        hiddenLayerIds.delete(id);
      } else {
        hiddenLayerIds.add(id);
      }

      // The live write waits out a swap in flight: writing a layout property onto a style
      // about to be replaced accomplishes nothing, and the replay re-applies it anyway.
      events.afterStyleLoad(() => {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
        }
      });
    },
    setOverlaySpecification: (overlay: Overlay, options: MountOptions = {}): Promise<void> =>
      // One slot for every category overlay, so a second replaces the first rather than
      // stacking on it: the exclusivity classic overlays are drawn under.
      mountSlot(OVERLAY_SLOT, { sources: overlay.sources }, options),
    setSpecification: (
      name: string,
      specification: TileSpecification,
      options: MountOptions = {},
    ): Promise<void> =>
      // One slot per caller-chosen name, so mounting the same name again replaces what it
      // held rather than stacking a second copy, which is what makes it safe to restate on
      // every render.
      mountSlot(`${SPECIFICATION_SLOT_PREFIX}${name}`, specification, options),
    setStreetviewCoverage: (visible: boolean, paint: RasterPaint = {}): void => {
      // The façade's body, forwarded onto the same raw map the assertions read: the source
      // id, layer id, tile URL and rank band are all its constants, so a change to any of
      // them shows up here rather than in a copy that agrees with the old ones.
      events.afterStyleLoad(() => {
        if (!visible) {
          // Layer before source: MapLibre refuses to remove a source a layer still draws
          // from. Removing the layer also drops its rank, so a hidden coverage stops
          // anchoring the inserts after it.
          if (map.getLayer(STREETVIEW_COVERAGE_LAYER) !== undefined) {
            map.removeLayer(STREETVIEW_COVERAGE_LAYER);
          }
          layerRankById.delete(STREETVIEW_COVERAGE_LAYER);

          if (map.getSource(STREETVIEW_COVERAGE_SOURCE) !== undefined) {
            map.removeSource(STREETVIEW_COVERAGE_SOURCE);
          }

          return;
        }

        if (map.getSource(STREETVIEW_COVERAGE_SOURCE) !== undefined) {
          return;
        }

        map.addSource(STREETVIEW_COVERAGE_SOURCE, {
          tileSize: 256,
          tiles: [STREETVIEW_COVERAGE_TILES],
          type: "raster",
        });

        double.addLayer(
          {
            id: STREETVIEW_COVERAGE_LAYER,
            // A member stated as `undefined` names no paint, as the façade reads it.
            paint: { "raster-fade-duration": 0, "raster-opacity": 0.75, ...statedMembers(paint) },
            source: STREETVIEW_COVERAGE_SOURCE,
            type: "raster",
          },
          LayerRank.STREETVIEW_COVERAGE,
        );
      });
    },
    setStyle: (
      style: StyleSpecification | string,
      options: { transformStyle?: TransformStyleFunction | undefined } = {},
    ): Promise<void> => {
      layerRankById.clear();
      // The swap destroys every layer, so what each slot HAS drawn is gone; what each slot
      // WANTS drawn is not, and is what the replay reads.
      mountedBySlot.clear();
      events.beginStyleReload();
      try {
        map.setStyle(
          style,
          options.transformStyle === undefined
            ? undefined
            : { transformStyle: options.transformStyle },
        );
      } catch (error) {
        // The façade's synchronous failure path, modelled rather than left out because it
        // is the one that decides whether work queued behind `afterStyleLoad` ever runs.
        // `setStyle` rejects a style document it cannot parse BEFORE it fires anything, so
        // a reload announced a statement earlier would sit waiting for a `style.load` that
        // is never coming, and every caller's replay with it. Cancelling ends the reload,
        // which lowers the hold and drains the queue against the style still installed.
        //
        // Without this a double whose swap "failed" would throw out of a method the façade
        // returns a rejected promise from, and no test could reach the path at all.
        events.cancelStyleReload();

        return Promise.reject(
          errorFrom(error, "createMountayaMapDouble: the raw map refused the style at setStyle."),
        );
      }

      // The replay waits for the new style rather than running here: layers added to a
      // style mid-teardown are added to the one being discarded, which draws nothing and
      // reports nothing. The promise settles when the replay does, so a caller awaiting
      // the swap is awaiting a finished map.
      return new Promise<void>((resolve, reject) => {
        events.afterStyleLoad(() => {
          void replaySlots().then(resolve, reject);
        });
      });
    },
  };

  refuseOutsideSlice(double);

  // The one place the façade's remainder is vouched for. Everything above is checked against it
  // by `StubbedFacade`, and every other method of the façade throws by name, so this widens the
  // slice to the whole interface without a member answered wrongly.
  return double as unknown as MountayaMap;
};

/**
 * refuseOutsideSlice defines every method and accessor of `MountayaMap` the double does not
 * model as one that throws a `MountayaElementsError` naming it and the slice. Each is defined
 * non-enumerable, so a test runner's printer, which reads the enumerable keys, reads none.
 */
const refuseOutsideSlice = (double: StubbedFacade): void => {
  const modelled = Object.keys(double).sort();
  const refusal = (name: string): never => {
    throw new MountayaElementsError(
      `createMountayaMapDouble models ${modelled.join(", ")}; ${name} is outside it. Assert ` +
        `${name} against a MountayaMap on a real canvas.`,
    );
  };

  for (const name of Object.getOwnPropertyNames(MountayaMap.prototype)) {
    if (name === "constructor" || Object.hasOwn(double, name)) {
      continue;
    }

    const descriptor = Object.getOwnPropertyDescriptor(MountayaMap.prototype, name);
    Object.defineProperty(
      double,
      name,
      typeof descriptor?.value === "function"
        ? { configurable: true, enumerable: false, value: () => refusal(name) }
        : { configurable: true, enumerable: false, get: () => refusal(name) },
    );
  }
};
