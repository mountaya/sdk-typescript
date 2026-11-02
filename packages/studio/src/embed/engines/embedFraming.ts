import {
  type ItineraryWithDetails,
  segmentGeometries,
  segmentsForSelection,
} from "@mountaya/elements/data";
import { boundsOf } from "@mountaya/elements/geo";
import type {
  BoundingBox,
  FitBoundsPadding,
  MapClient,
  MapConstraints,
} from "@mountaya/elements/map-client";
import { type EmbedProfileSections, embedFitPadding } from "@mountaya/elements/profile";

import { ITINERARY_FIT_MAX_ZOOM } from "../../map/rules/itineraryFit.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import {
  type EmbedCanvasSize,
  type EmbedConstraintsInput,
  type EmbedZoomRange,
  embedConstraintsFor,
  measuredCanvas,
} from "../rules/embedConstraints.js";

/**
 * EmbedFramingCollection is a collection an embed frames: its id, and the extent of the
 * itineraries its tiles draw, as the collection's specification states it (`bbox`).
 */
export interface EmbedFramingCollection {
  /**
   * The extent, `[west, south, east, north]`: the box the collection's specification answers for
   * the credential and the surface its tiles are asked with.
   */
  readonly bounds: BoundingBox;
  /** The collection's id, which tells one collection's framing from the next one's. */
  readonly id: string;
}

/**
 * EmbedFramingConfig is what an embed's initial framing runs against, all of it replaceable
 * mid-life through {@link EmbedFramingEngine.configure}.
 */
export interface EmbedFramingConfig {
  /**
   * The size of the map's canvas, or null while it is unmeasured: the size a fit frames. It
   * sizes the pan lock from the view the embed opens on (see `embedConstraintsFor`). A change
   * while a fit is on its way frames again with it, except a change to a canvas that measures
   * nothing (null, or no area): there is nothing to frame on one, so the fit on its way stands,
   * and a canvas that comes back at the size it had asks nothing new. Another input that changes
   * while the canvas measures nothing is a question of its own: under no size at all it is
   * framed as it stands, and under a canvas with no area no fit starts for it, so the canvas that
   * comes back is the one framed. The fit on its way then settles nothing if it lands first: it
   * framed the inputs as they were. A change that can start no fit (after the settle, under a
   * publisher's own view, or while the next itinerary loads) moves no camera: the pan lock alone
   * is widened for a canvas that outgrew it, and it is never tightened for one that shrank.
   *
   * An embed that opens on a canvas with no area, a frame the page has laid out and not shown,
   * starts no fit and settles nothing: a renderer gives such a container a canvas of its own
   * default size, and a fit would frame that. The organization's zoom range applies at once, and
   * the itinerary is framed in the first canvas with an area. Null is another statement: a host
   * that measures no canvas at all is framed at once, as it stands.
   *
   * WHEN a host hands a size over decides what the renderer makes of it, and the two uses want
   * opposite orders. A fit frames the canvas the renderer holds, so a size that frames again is
   * handed over once the renderer has resized: earlier, the fit frames the canvas as it was. The
   * renderer enforces the lock as IT resizes, so a size that widens a lock is handed over before
   * the renderer has resized: later, the lock is widened under a camera the renderer has
   * already zoomed in. One size cannot arrive at both moments. A host that learns a size ahead
   * of the renderer states it as {@link EmbedFramingConfig.lockCanvasSize}, and states it here
   * once the renderer has resized to it.
   */
  readonly canvasSize: EmbedCanvasSize | null;
  /**
   * The map client the embed frames and locks, or null while there is no map, in which case
   * nothing is framed.
   *
   * Required even so, because an engine without a client is silent: a key the caller has to write
   * makes forgetting it a compile error rather than an embed that never frames. Compared by
   * identity: a replaced client is framed and locked afresh.
   */
  readonly client: MapClient | null;
  /**
   * The collection the embed frames while no itinerary is active or expected, or null when there
   * is none to frame: no collection is configured, its specification has not answered, or it
   * answered no extent (a `bbox` that is null or absent, since its tiles draw no itinerary). An
   * itinerary wins over it: while one is active or expected, the collection is not framed.
   *
   * It is framed as an itinerary is, through `fitCollection`, with the same padding and the same
   * zoom ceiling, and once: a collection that stays the one stated is not framed again after its
   * view settled, whatever extent a later answer states. A content switch to another collection,
   * or back to the same one after an itinerary, is framed in its turn. Compared by value: the id
   * and the four edges.
   *
   * Read only with `fitCollection` stated: a configuration that states none frames no collection.
   *
   * @default No collection: the embed frames an itinerary, or the base map alone.
   */
  readonly collection?: EmbedFramingCollection | null | undefined;
  /**
   * The id of the itinerary the embed is configured with, or null for an embed of the base map
   * alone. A change of it while no itinerary is active is a content switch owed one settle,
   * whatever `expectsItinerary` says: the base map's, on its next paint, when no itinerary is
   * expected, and otherwise the settle the expectation ends on, the itinerary's framing or the
   * base map's. So a host that already holds the failure of the itinerary it switches to, and
   * never expects one, still hears how the switch ended. A change made while the base map's
   * settle is on its way shares that settle. While an itinerary is active the switch is read off
   * `itinerary`, and a change here settles nothing by itself.
   *
   * The id's change and `expectsItinerary` each signal a switch, and they are one settle only
   * when one configure brings both. An expectation that rises in a later configure, once the
   * base map has started to settle for the id's change, is a wait of its own and is owed its own
   * settle: a host whose data layer shows the failure it holds and then fetches again hears a
   * report for each, the first of them possibly while the itinerary is expected. Such a host
   * raises `expectsItinerary` in the configure that brings the id.
   *
   * @default No id is stated: a content switch is read off `itinerary` and `expectsItinerary`
   * alone, so one that changes neither settles nothing.
   */
  readonly configuredItineraryId?: string | null | undefined;
  /**
   * Whether a collection will frame this embed: one is configured and its specification has not
   * answered yet. While it holds and nothing is framed, the settle waits for the collection as it
   * waits for an expected itinerary (see `expectsItinerary`), except on the cold load of a map a
   * publisher's own view frames. An expectation that ends with no collection to frame (the read
   * failed, or it answered no extent) settles the base map again, so a host hears how it ended.
   *
   * Read only with `fitCollection` stated.
   *
   * @default false
   */
  readonly expectsCollection?: boolean | undefined;
  /**
   * Whether an itinerary will frame this embed: one is configured and its detail has not failed to
   * load. While it holds and no itinerary is active, the settle waits for one, except on the cold
   * load of a map a publisher's own view frames; otherwise the view settles on the map's next
   * paint. An expectation that ends with no itinerary (its detail failed to load) settles the base
   * map again, so a host hears how the switch ended.
   *
   * A flag the host states rather than one read off the active itinerary, so the moment between
   * the itinerary's detail arriving and the store activating it never settles an off-route view.
   */
  readonly expectsItinerary: boolean;
  /**
   * Frames the whole active itinerary with `padding`, at once rather than animated, so the first
   * painted frame is already the route. It goes through the bus in a studio
   * (`studio.map.fitBoundsToSegment` with a null segment), the one camera mutation surface, and
   * resolves once the camera has moved. Read when a framing starts.
   */
  readonly fit: (padding: FitBoundsPadding) => Promise<void>;
  /**
   * Frames `bounds`, the collection's extent, with `padding` and no closer than `maxZoom`, at once
   * rather than animated: the collection's twin of `fit`, under the zoom ceiling an itinerary's
   * fit holds. It goes through the bus in a studio (`studio.map.fitBounds` with `animate: false`),
   * and resolves once the camera has moved. Read when a framing of the collection starts.
   *
   * @default No collection is framed: `collection` and `expectsCollection` are read as absent.
   */
  readonly fitCollection?:
    | ((bounds: BoundingBox, padding: FitBoundsPadding, maxZoom: number) => Promise<void>)
    | undefined;
  /** The itinerary the store has active, or null while none is. */
  readonly itinerary: ItineraryWithDetails | null;
  /**
   * The size the page has laid the canvas out at, or null while it is unmeasured, for a host
   * that learns it before the renderer has resized to it. The pan lock is widened from it and no
   * fit ever frames it: the lock covers the wider and the taller of this size and `canvasSize`,
   * so the renderer resizes inside a lock already sized for the canvas it grows to.
   *
   * While it measures a canvas `canvasSize` does not state, a resize is under way: the renderer
   * has yet to resize, and `canvasSize` has yet to follow. A fit asked for then would frame the
   * canvas as it was, so none starts, and one already on its way settles nothing when it
   * paints. The framing runs once the two sizes agree, on the canvas the renderer holds by then,
   * so the view settles on the fit of the last canvas. A host that states this size therefore
   * states the same one as `canvasSize` once the renderer has resized, or a fitted itinerary
   * never settles: the organization's zoom range and the lock of the last framing are all that
   * stand on the map meanwhile. Under a publisher's own view no fit reads the canvas, and nothing
   * waits.
   *
   * @default The size `canvasSize` states: the pan lock is widened when `canvasSize` changes,
   * and no resize is ever under way.
   */
  readonly lockCanvasSize?: EmbedCanvasSize | null | undefined;
  /**
   * The docked elevation profile's measured height, in CSS pixels, or null before it is measured
   * or when no profile is docked. It sizes the fit's bottom inset (`embedFitPadding`), and a change
   * before the framing has settled frames again with it.
   */
  readonly measuredPanelHeight: number | null;
  /**
   * Receives each settle of the initial view, framed on the `[west, south, east, north]` extent
   * of the itinerary or the collection that frames it, or null when neither does. An embed lifts
   * its loading cover and posts its ready event from it (see `EmbedReadyEngine`). Read when a
   * framing settles. One that throws stops nothing: the settle stands, and its fault reaches the
   * program as an uncaught error on a microtask.
   */
  readonly onFramed?: ((bounds: BoundingBox | null) => void) | undefined;
  /** The profile sections the embed docks, which size the fit's bottom inset. */
  readonly sections: EmbedProfileSections;
  /**
   * The organization's zoom range. One that changes, or first arrives, is applied at once,
   * whatever stands on the map: with the next framing, or over the framing that stands, at the
   * floor that framing lowered and with no fit. One that leaves is released the same way: a
   * configuration that states no range over a map this engine wrote one to hands the map a null
   * for each end, which gives it back its own window.
   */
  readonly zoomRange: EmbedZoomRange;
}

/**
 * EmbedFramingSnapshot is what an {@link EmbedFramingEngine} answers: whether the initial view of
 * what the embed frames (the active itinerary, the collection, or the base map alone) has
 * settled, and on what.
 *
 * It names what it answers for, so a reader holding a snapshot never takes one content's framing
 * for the next one's: after a content switch it reads unframed, under the new id, until the new
 * framing settles. Both ids are null for the base map alone.
 */
export interface EmbedFramingSnapshot {
  /**
   * The extent the view was framed on, the itinerary's or the collection's, or null while
   * unframed or with none to frame.
   */
  readonly bounds: BoundingBox | null;
  /** The collection the answer is for: the one framed while no itinerary is, or null. */
  readonly collectionId: string | null;
  /**
   * Whether the initial view has painted: after the framing fit or, with no fit to wait for, on
   * the map's next paint.
   */
  readonly framed: boolean;
  /** The itinerary the answer is for: the active one, or null while none is. */
  readonly itineraryId: string | null;
}

/**
 * ContentKey names what one framing answers for: the active itinerary, or the collection framed
 * while no itinerary is active or expected. Both null is the base map alone.
 */
interface ContentKey {
  readonly collectionId: string | null;
  readonly itineraryId: string | null;
}

/** baseMapContent is the key of the base map alone: no itinerary and no collection frames it. */
const baseMapContent: ContentKey = { collectionId: null, itineraryId: null };

/** sameContent reports whether two keys name the same content. */
const sameContent = (a: ContentKey, b: ContentKey): boolean =>
  a.collectionId === b.collectionId && a.itineraryId === b.itineraryId;

/** isBaseMap reports whether a key names the base map alone. */
const isBaseMap = (content: ContentKey): boolean => sameContent(content, baseMapContent);

/**
 * collectionOf reads the collection a configuration frames when no itinerary does, or null: a
 * collection is read only with the fit that frames it.
 */
const collectionOf = (config: EmbedFramingConfig): EmbedFramingCollection | null =>
  config.fitCollection === undefined ? null : (config.collection ?? null);

/**
 * expectsCollectionOf reports whether a configuration waits for a collection: one is expected,
 * and read with the fit that frames it.
 */
const expectsCollectionOf = (config: EmbedFramingConfig): boolean =>
  config.fitCollection !== undefined && config.expectsCollection === true;

/** expectsContent reports whether a configuration waits for an itinerary or a collection. */
const expectsContent = (config: EmbedFramingConfig): boolean =>
  config.expectsItinerary || expectsCollectionOf(config);

/**
 * contentOf reads what a configuration frames: the active itinerary, else the collection while no
 * itinerary is expected, else the base map alone. An itinerary expected and still loading wins
 * over the collection, so nothing is framed while it loads.
 */
const contentOf = (config: EmbedFramingConfig): ContentKey => {
  if (config.itinerary !== null) {
    return { collectionId: null, itineraryId: config.itinerary.id };
  }

  const collection = collectionOf(config);

  return collection === null || config.expectsItinerary
    ? baseMapContent
    : { collectionId: collection.id, itineraryId: null };
};

/**
 * FramingQuestion is every input one framing is decided from. A change to any of them before the
 * framing settles frames again; the callbacks are read when they are used and are not part of it.
 */
interface FramingQuestion {
  readonly canvasHeight: number | null;
  readonly canvasWidth: number | null;
  readonly client: MapClient;
  readonly collectionBounds: BoundingBox | null;
  readonly collectionId: string | null;
  readonly expectsCollection: boolean;
  readonly expectsItinerary: boolean;
  readonly itinerary: ItineraryWithDetails | null;
  readonly lockHeight: number | null;
  readonly lockWidth: number | null;
  readonly measuredPanelHeight: number | null;
  readonly showAnalysis: boolean;
  readonly showCharacteristics: boolean;
  readonly showElevation: boolean;
  readonly zoomMax: number | undefined;
  readonly zoomMin: number | undefined;
}

/**
 * lockSizeOf reads the size a configuration widens its pan lock from: its `lockCanvasSize`, or
 * its `canvasSize` when it states none.
 */
const lockSizeOf = (config: EmbedFramingConfig): EmbedCanvasSize | null =>
  config.lockCanvasSize === undefined ? config.canvasSize : config.lockCanvasSize;

/** questionOf reads the framing question a configuration asks, on the client it names. */
const questionOf = (config: EmbedFramingConfig, client: MapClient): FramingQuestion => ({
  canvasHeight: config.canvasSize?.height ?? null,
  canvasWidth: config.canvasSize?.width ?? null,
  client,
  collectionBounds: collectionOf(config)?.bounds ?? null,
  collectionId: collectionOf(config)?.id ?? null,
  expectsCollection: expectsCollectionOf(config),
  expectsItinerary: config.expectsItinerary,
  itinerary: config.itinerary,
  lockHeight: lockSizeOf(config)?.height ?? null,
  lockWidth: lockSizeOf(config)?.width ?? null,
  measuredPanelHeight: config.measuredPanelHeight,
  showAnalysis: config.sections.showAnalysis,
  showCharacteristics: config.sections.showCharacteristics,
  showElevation: config.sections.showElevation,
  zoomMax: config.zoomRange.zoomMax,
  zoomMin: config.zoomRange.zoomMin,
});

/**
 * sameQuestion reports whether two framings would be decided from the same inputs. The numbers are
 * compared with `Object.is`: a size that is not a number equals itself, where `===` would read it
 * as a change on every configure and fit again each time. A collection is compared by its id and
 * its four edges, so a host that states the same one afresh on every render frames it once.
 */
const sameQuestion = (a: FramingQuestion, b: FramingQuestion): boolean =>
  a.client === b.client &&
  a.itinerary === b.itinerary &&
  a.expectsItinerary === b.expectsItinerary &&
  a.collectionId === b.collectionId &&
  sameLock(a.collectionBounds, b.collectionBounds) &&
  a.expectsCollection === b.expectsCollection &&
  Object.is(a.measuredPanelHeight, b.measuredPanelHeight) &&
  Object.is(a.canvasWidth, b.canvasWidth) &&
  Object.is(a.canvasHeight, b.canvasHeight) &&
  Object.is(a.lockWidth, b.lockWidth) &&
  Object.is(a.lockHeight, b.lockHeight) &&
  a.showAnalysis === b.showAnalysis &&
  a.showCharacteristics === b.showCharacteristics &&
  a.showElevation === b.showElevation &&
  Object.is(a.zoomMax, b.zoomMax) &&
  Object.is(a.zoomMin, b.zoomMin);

/** sameSize reports whether two canvas sizes are one size, or both unmeasured. */
const sameSize = (a: EmbedCanvasSize | null, b: EmbedCanvasSize | null): boolean =>
  a === null || b === null ? a === b : Object.is(a.width, b.width) && Object.is(a.height, b.height);

/**
 * largestOf is the canvas as wide as the wider and as tall as the taller of two sizes, or null
 * when neither measures anything. A size that measures nothing counts for nothing.
 */
const largestOf = (
  a: EmbedCanvasSize | null,
  b: EmbedCanvasSize | null,
): EmbedCanvasSize | null => {
  const first = measuredCanvas(a);
  const second = measuredCanvas(b);

  if (first === null || second === null) {
    return first ?? second;
  }

  return {
    height: Math.max(first.height, second.height),
    width: Math.max(first.width, second.width),
  };
};

/**
 * laidOutAtNoArea reports whether a size states a canvas the page has laid out and given no
 * area: a width and a height that are numbers, one of them zero or less. Not for no size at
 * all, and not for a size that is not a number, each of which is no measurement of a layout.
 */
const laidOutAtNoArea = (size: EmbedCanvasSize | null): boolean =>
  size !== null &&
  Number.isFinite(size.width) &&
  Number.isFinite(size.height) &&
  (size.width <= 0 || size.height <= 0);

/** isEmpty reports whether a set of constraints decides nothing, so applying it would be a no-op. */
const isEmpty = (constraints: MapConstraints): boolean =>
  constraints.maxBounds === undefined &&
  constraints.maxZoom === undefined &&
  constraints.minZoom === undefined;

/** sameLock reports whether two pan locks are one box, or both the release of one. */
const sameLock = (a: BoundingBox | null | undefined, b: BoundingBox | null | undefined): boolean =>
  a === null || a === undefined || b === null || b === undefined
    ? a === b
    : a.every((edge, index) => Object.is(edge, b[index]));

/**
 * standsAs reports whether every constraint `decided` states already stands on the map as
 * `applied` left it. A member `decided` leaves out asks for nothing, so it is the same as any.
 */
const standsAs = (decided: MapConstraints, applied: MapConstraints): boolean =>
  (decided.maxBounds === undefined || sameLock(decided.maxBounds, applied.maxBounds)) &&
  (decided.maxZoom === undefined || Object.is(decided.maxZoom, applied.maxZoom)) &&
  (decided.minZoom === undefined || Object.is(decided.minZoom, applied.minZoom));

/** sameRange reports whether two zoom ranges state the same ends. */
const sameRange = (a: EmbedZoomRange, b: EmbedZoomRange): boolean =>
  Object.is(a.zoomMax, b.zoomMax) && Object.is(a.zoomMin, b.zoomMin);

/**
 * A settle on its way: the content it answers for (both ids null for the base map alone) and the
 * bounds it reports. Compared by identity, so a settle that was replaced or dropped reports
 * nothing: a settle for an itinerary cleared before it painted is dropped.
 */
interface Pending extends ContentKey {
  readonly bounds: BoundingBox | null;
}

/**
 * The constraints standing on a client from the last itinerary or collection framed on it: the
 * content they were decided for, and what they were decided from. Kept so a canvas that outgrows
 * its lock is locked again from the same camera, and so an itinerary still loading leaves them in
 * place.
 */
interface Standing {
  readonly content: ContentKey;
  readonly input: EmbedConstraintsInput;
}

/**
 * EmbedFramingEngine is the machine behind an embed's initial framing: it frames the active
 * itinerary, or the collection an embed of one is configured with, locks the camera to it, and
 * reports when the initial view has painted, so the embed's loading cover never shows a visitor
 * the map's default, off-route centre.
 *
 * A collection is framed as an itinerary is. While no itinerary is active or expected, the
 * collection's extent (`collection`, the `bbox` its specification answers) is what the embed
 * frames: fitted through `fitCollection` with the same padding and under the same zoom ceiling,
 * locked to, deferred to a publisher's own view, and reported on its extent, once per
 * collection. While its specification has not answered (`expectsCollection`) the settle waits for
 * it, and an answer with no extent leaves the base map alone, which settles as it does with
 * nothing to frame. What follows says "itinerary" for either, a content switch included, except
 * where `configuredItineraryId` and a failed detail are concerned, which are the itinerary's own.
 *
 * What it does, in the order a cold load meets it:
 *
 * - **Constraints.** As soon as a client is set, the organization's zoom range is applied; once
 *   the itinerary is active, the pan lock too, both decided by `embedConstraintsFor` and handed to
 *   `client.setConstraints` in one call. Constraints that already stand on the map as decided
 *   are not written again, so a step that decides nothing new costs the renderer nothing.
 * - **Framing.** The whole itinerary is framed through `fit`, with the profile-aware padding
 *   `embedFitPadding` sizes to the docked profile, unless the map was built with a publisher's own
 *   `#view` (`client.hadInitialViewHash()`), which the embed defers to. The camera the fit lands on
 *   (`client.cameraForBounds` under the same ceiling, `ITINERARY_FIT_MAX_ZOOM`) lowers the zoom
 *   floor for a short viewport and sizes the pan lock. Under a publisher's own view the lock is
 *   sized from the camera the map shows (`client.getViewport()`) and the itinerary together, so it
 *   never zooms that view in.
 * - **The settle.** The view has settled on the first render after the fit
 *   (`client.waitForRender()`), not merely once the fit is dispatched, so the cover lifts on the
 *   painted framing. With nothing to fit (an embed of the base map alone, an itinerary that failed
 *   to load, a publisher's own view) it settles on the map's next render instead. Each settle is
 *   reported once, through `onFramed` and the snapshot.
 *
 * The framing is the INITIAL view only. Before it settles, a change to what it is decided from (a
 * measured profile height, a measured canvas, the itinerary's detail arriving again) frames again
 * and the earlier fit's settle is dropped, so the cover lifts on the final framing. After it
 * settles, nothing reframes that itinerary while it stays active, so a visitor's own pan, tilt or
 * zoom is never pulled back to the route.
 *
 * The pan lock grows with the canvas for as long as it stands. A canvas that grows after the
 * settle, at any moment under a publisher's own view, or while the next itinerary loads under
 * the lock of the outgoing one, shows more ground at the same camera, so the lock alone is
 * applied again, sized from the same camera on the larger canvas: no fit, no report, and the
 * zoom range is left as the framing set it. It never shrinks back: a lock tightened ahead of the
 * renderer's own resize would be narrower than the canvas the renderer still holds, and zoom the
 * camera in. See {@link EmbedFramingConfig.canvasSize} for when a host hands the size over.
 *
 * That is a choice, and it has two costs. A reader of a frame that left full screen keeps the
 * full screen's lock, so they can pan and zoom out as far as it allowed: tightening it would
 * take a second step once the renderer has resized, and a lock looser than the canvas harms
 * nothing. And under a publisher's own view, a host that measures its canvas after the first
 * step gets the bare route's lock until the size arrives, which can zoom that view in for a
 * moment: such a host states the size with the client, as `MountayaStudioViewer` does.
 *
 * The zoom range follows the configuration for as long as a framing stands. One that changes, or
 * first arrives, after the settle is applied over the standing framing, decided by
 * `embedConstraintsFor` from that framing's own inputs: the ceiling as stated and the floor no
 * higher than the zoom the fit landed on. No fit runs and nothing is reported, so a visitor's
 * camera is moved only when the new floor is above it, and then only up to that floor, which is
 * where the embed would have opened under the same range. The same holds while the next
 * itinerary loads under the outgoing framing.
 *
 * A host that learns of a resize before the renderer states two sizes: `lockCanvasSize`, the
 * canvas the page has laid out, and `canvasSize`, the one the renderer holds. While the first
 * measures a canvas the second does not state, the renderer has yet to resize, and the two uses
 * of a size part ways. The lock is widened for the size ahead at once, whatever stands on the
 * map, the lock of a fit still on its way included, so the renderer never resizes under a lock
 * narrower than its canvas. A fit waits: none starts, and one that paints meanwhile settles
 * nothing, since it framed a canvas that is gone. The zoom range does not wait with it: on a
 * client nothing was framed on it applies at once, as it does while an itinerary loads. The
 * framing runs in full once the two sizes agree, so a burst of resizes ends on one fit, of the
 * last canvas, and that fit is the settle reported. A view no fit moves waits for nothing.
 *
 * A content switch starts over, whichever way the view settles: another active itinerary, or the
 * same one activated again after it was cleared, is framed, locked and reported in its turn. A
 * settle on its way for an itinerary that is switched away from, or cleared, before it painted is
 * dropped, so a report never names an itinerary that is no longer active, and so is the base
 * map's for an itinerary activated before it painted: a switch is one report, whichever drawing
 * lands first. A replaced client starts over too, subscribed to or not. The snapshot is the
 * record: it reads unframed from the switch until that settle.
 *
 * What stands between two itineraries depends on whether another one is expected:
 *
 * - **One is.** The constraints of the last framing stay until the next framing replaces them,
 *   and the pan lock among them still follows the canvas. Putting the organization's zoom floor
 *   back under a view framed below it would make the renderer zoom the camera in for the length
 *   of a load, and under a publisher's own view no fit follows the load to put right a camera
 *   zoomed in by a lock the canvas outgrew.
 * - **None is.** The embed is the base map alone: the pan lock is released (a null `maxBounds`,
 *   as it is for a next itinerary with no extent to lock to), the organization's zoom range
 *   applies as it is, and the view settles again, to be reported.
 *   That holds for an itinerary that was cleared and for one that never came: a base-map embed
 *   switched to an itinerary whose detail fails to load settles on the base map once more, which
 *   is the settle a host hears `"not_found"` from. A switch to an itinerary whose failure the
 *   host already holds changes neither `itinerary` nor `expectsItinerary`, so it is read off
 *   `configuredItineraryId`: a change of it with no itinerary active and none expected settles
 *   the base map once more. The id's change and an expectation each signal a switch, and they
 *   are one settle only when one configure brings both (see
 *   {@link EmbedFramingConfig.configuredItineraryId}).
 *
 * Under a publisher's own view no fit will move the camera, so the cold load does not wait for the
 * itinerary: the first settle on a client is the map's next render, whatever is active then. While
 * the itinerary's detail is still loading that is the base map, reported with null bounds, and
 * the itinerary settles in its turn, on its own extent, once it is active; an itinerary active
 * before that first render lands takes its place, so the two are reported as one settle. After
 * that first settle a content switch waits for its itinerary, as a fitted one does, so the
 * switch is reported on its itinerary and not on the base map first.
 *
 * It reads the itinerary and the collection it is handed and never writes a store: the camera
 * moves through `fit` and `fitCollection` and the constraints through the client, so the tool bus
 * stays the one mutation surface.
 *
 * It holds no timer and takes no `Clock`: it waits on the map's own paint, never on time.
 *
 * A host's `onFramed` that throws, and a listener that throws, stop neither the engine nor the
 * listeners after it: the settle is the engine's to complete, and a throw left to travel would
 * surface as an unhandled rejection from the paint the settle waited on, or as a `configure`
 * that failed. The fault leaves through `surfaceFault` and `notifyListeners`: an uncaught error
 * on a microtask, for the program that handed the callback over.
 *
 * The lifecycle is the listeners. Constructing one touches no client; the first subscriber frames
 * the current configuration; the last unsubscribe parks: a settle that arrives while parked is
 * dropped, with or without a fit, and the next subscriber settles again what it left unsettled.
 * React's StrictMode mounts, unmounts and mounts again before a fit can settle, which parks and
 * resumes and leaves one fit in flight and one settle. `dispose()` is the latch, for an owner that
 * is not a component.
 *
 * @example
 * ```ts
 * declare const client: MapClient;
 * declare const ready: EmbedReadyEngine;
 *
 * const framing = new EmbedFramingEngine({
 *   canvasSize: { height: 480, width: 800 },
 *   client,
 *   expectsItinerary: true,
 *   fit: (padding) =>
 *     bus
 *       .dispatch(ctx, "studio.map.fitBoundsToSegment", { animate: false, padding, segmentId: null })
 *       .then(() => undefined),
 *   itinerary: store.getState().activeItinerary,
 *   measuredPanelHeight: null,
 *   onFramed: (bounds) => ready.settle(bounds),
 *   sections: { showAnalysis: true, showCharacteristics: true, showElevation: true },
 *   zoomRange: { zoomMax: 14, zoomMin: 9 },
 * });
 * const release = framing.subscribe(() => undefined);
 * ```
 */
export class EmbedFramingEngine {
  private config: EmbedFramingConfig;

  private snapshot: EmbedFramingSnapshot;
  private readonly listeners = new Set<() => void>();

  /** The client the framing below was made on; a replaced one starts from nothing. */
  private framingClient: MapClient | null = null;
  /** The question the last framing step answered, or null when the next step must run in full. */
  private asked: FramingQuestion | null = null;
  /** The fit waiting for its paint, or null. */
  private pendingFit: Pending | null = null;
  /** The settle with no fit waiting for its paint, or null. */
  private pendingReveal: Pending | null = null;
  /**
   * Whether a settle has been reported on {@link framingClient}. Until one has, a publisher's own
   * view settles without waiting for its itinerary, which is what lifts a cold load's cover.
   */
  private reported = false;
  /**
   * The constraints the last itinerary or collection framed on {@link framingClient} left
   * standing, or null.
   */
  private standing: Standing | null = null;
  /**
   * Every constraint written to {@link framingClient}, each member as it was written last. A
   * member never written is absent, so the first write of anything is news.
   */
  private applied: MapConstraints = {};
  /**
   * Whether a pan lock stands on {@link framingClient}. The next constraints that decide no lock
   * (the base map alone, an itinerary with no extent) release it.
   */
  private locked = false;
  /**
   * Whether a content switch made with nothing framed is still unanswered: an itinerary or a
   * collection is, or was, expected, or the configured id changed, and since then nothing was
   * framed and the base map alone was not set to settle again. A switch that ends with nothing to
   * frame settles the base map again. Answered when that settle starts, not when it paints, so an
   * expectation that rises after it is a wait of its own, owed its own settle.
   */
  private awaited: boolean;
  /** The configured itinerary's id as last stated, or undefined when it was left out. */
  private configuredId: string | null | undefined;

  /** Whether nobody is watching. A parked engine frames nothing and reports nothing. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the configuration and does nothing else: no client is read, framed or
   * constrained. A React binding constructs during a render React is free to throw away, and a
   * constructor with a side effect would leave the discarded copy framing.
   */
  constructor(config: EmbedFramingConfig) {
    this.config = config;
    const content = contentOf(config);
    this.awaited = isBaseMap(content) && expectsContent(config);
    this.configuredId = config.configuredItineraryId;
    this.snapshot = { bounds: null, framed: false, ...content };
  }

  /** getSnapshot returns the current answer, by reference and stable between changes. */
  getSnapshot(): EmbedFramingSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent.
   *
   * The first listener resumes the engine and the last one leaving parks it, which is the whole
   * lifecycle a component can express correctly: React tears an effect down and sets it up again
   * with the same object under StrictMode, so a latch here would leave a live surface bound to a
   * dead engine.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }

    const subscription = (): void => listener();
    this.listeners.add(subscription);

    if (this.parked) {
      this.parked = false;
      this.step();
    }

    return () => {
      if (!this.listeners.delete(subscription) || this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
    };
  }

  /**
   * configure replaces the configuration, and frames again only when what a framing is decided
   * from changed.
   *
   * A binding calls it after every render, so it compares the inputs a framing reads (the client
   * and the itinerary by identity, the rest by value) and does nothing more when they are
   * unchanged: `fit`, `fitCollection` and `onFramed` are read when they are used, so a fresh
   * closure per render costs nothing. Parked or not, the snapshot answers for the new content,
   * and for a replaced client, before this returns: unframed, under the active id, until its
   * framing settles. Only the framing waits for a subscriber.
   */
  configure(config: EmbedFramingConfig): void {
    if (this.disposed) {
      return;
    }

    this.config = config;
    if (config.client !== this.framingClient) {
      // A framing made on another client is no answer for this one, subscribed to or not.
      this.restart(config.client);
    }

    const content = contentOf(config);
    if (!sameContent(content, this.snapshot)) {
      // Another content's settle is no answer for this one, so the next step runs in full even
      // when its question reads as one already asked (a switch away and back while parked).
      this.asked = null;
      this.publish({ bounds: null, framed: false, ...content });
    }

    // An id stated for the first time, or left out, is no switch: there is no earlier id to
    // tell it from.
    const configuredId = config.configuredItineraryId;
    const switched =
      configuredId !== undefined &&
      this.configuredId !== undefined &&
      configuredId !== this.configuredId;
    this.configuredId = configuredId;

    if (isBaseMap(content) && !this.awaited && (expectsContent(config) || switched)) {
      // Noted here, parked or not, and the next step runs in full: an expectation that comes and
      // goes while nobody watches leaves the question it found, and is still owed its settle. So
      // is a switch to an itinerary whose failure the host already holds, which changes no
      // question at all.
      this.awaited = true;
      this.asked = null;
    }

    this.step();
  }

  /**
   * dispose parks the engine and drops every listener, for good: a settle still on its way reports
   * nothing.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down
   * mid-load should not have to guard the calls it already queued.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.pendingFit = null;
    this.pendingReveal = null;
    this.listeners.clear();
  }

  /**
   * step brings the framing in line with the configuration. It runs in full only when the question
   * changed since the last step, when the active itinerary did, or when work the last one started
   * was dropped while parked.
   */
  private step(): void {
    if (this.parked || this.disposed) {
      return;
    }

    const { client } = this.config;
    if (client !== this.framingClient) {
      this.restart(client);
    }

    if (client === null) {
      return;
    }

    const question = questionOf(this.config, client);
    if (
      this.asked !== null &&
      (sameQuestion(this.asked, question) || sameQuestion(this.asked, this.whileFitting(question)))
    ) {
      return;
    }

    // The configuration's own question is the one recorded and framed, never the one
    // `whileFitting` answers: a framing decided for a canvas with no area is recorded as asked for
    // no canvas, so the canvas that comes back is a question nobody answered.
    this.asked = question;
    this.frame(client, question);
  }

  /**
   * whileFitting answers `question` as the fit on its way was asked it, when the canvas has since
   * gone to nothing: neither size the configuration states measures anything (see
   * `measuredCanvas`). A canvas with no area has nothing to frame, so it asks nothing new, the fit
   * on its way stands, and a canvas that comes back at the size that fit was asked for is the
   * question already answered. With no fit on its way, or while either size still measures
   * something, the question is the configuration's own.
   *
   * It is read to compare and never to record: another input that changes while the canvas
   * measures nothing is a question of its own, recorded with the sizes the configuration states.
   * It starts no fit while the page has laid the canvas out at no area (see {@link unlaid}), so
   * the canvas that comes back is the one framed for it.
   */
  private whileFitting(question: FramingQuestion): FramingQuestion {
    const asked = this.asked;

    if (
      asked === null ||
      this.pendingFit === null ||
      largestOf(this.config.canvasSize, lockSizeOf(this.config)) !== null
    ) {
      return question;
    }

    return {
      ...question,
      canvasHeight: asked.canvasHeight,
      canvasWidth: asked.canvasWidth,
      lockHeight: asked.lockHeight,
      lockWidth: asked.lockWidth,
    };
  }

  /**
   * restart forgets every framing made on the previous client, so a replaced client (or the map
   * arriving) frames and locks from nothing. A settle still on its way for the previous client is
   * dropped.
   */
  private restart(client: MapClient | null): void {
    this.framingClient = client;
    this.asked = null;
    this.pendingFit = null;
    this.pendingReveal = null;
    this.reported = false;
    this.standing = null;
    this.locked = false;
    this.applied = {};

    const content = contentOf(this.config);
    if (this.snapshot.framed || !sameContent(this.snapshot, content)) {
      this.publish({ bounds: null, framed: false, ...content });
    }
  }

  /** frame runs one framing step for `question` on `client`. */
  private frame(client: MapClient, question: FramingQuestion): void {
    const { itinerary, zoomRange } = this.config;
    // Read off the client rather than the live address bar, so a view the map wrote into the hash
    // itself (or a remount left there) never stops a preview from framing.
    const deferred = client.hadInitialViewHash();
    const content = contentOf(this.config);
    const collection = collectionOf(this.config);

    if (isBaseMap(content)) {
      // A settle on its way for an itinerary or a collection answers nothing once neither is
      // framed, so it is dropped. The base map's own settle stays.
      this.pendingFit = null;
      if (this.pendingReveal !== null && !isBaseMap(this.pendingReveal)) {
        this.pendingReveal = null;
      }

      if (expectsContent(this.config)) {
        this.awaitContent(client, deferred);
      } else {
        this.showBaseMap(client);
      }

      return;
    }

    // What the embed waited for is here, which answers the wait.
    this.awaited = false;
    // The base map's settle on its way answers for a view the reader has left: the content's own
    // framing is the one settle of the switch, whichever drawing lands first.
    if (this.pendingReveal !== null && isBaseMap(this.pendingReveal)) {
      this.pendingReveal = null;
    }

    // Settled, or settling on a publisher's own view: a re-render, the store activating the
    // itinerary again under the same id, a collection's extent answered again, or a profile
    // height measured late must neither reframe (which would pull a visitor's own camera back to
    // the route) nor tighten the zoom floor the framing lowered. The zoom range follows the
    // configuration and the pan lock the canvas.
    if (
      this.settledFor(content) ||
      (this.pendingReveal !== null && sameContent(this.pendingReveal, content))
    ) {
      this.rangeAgain(client, content);
      this.lockAgain(client, content);

      return;
    }

    if (!deferred && (this.unlaid() || this.resizing())) {
      this.awaitResize(client);

      return;
    }

    // What the content spans: the itinerary's geometry, or the box the collection's
    // specification states for the itineraries its tiles draw.
    const bounds =
      itinerary === null
        ? (collection?.bounds ?? null)
        : boundsOf(segmentGeometries(segmentsForSelection(itinerary, null)));
    const padding = embedFitPadding(
      {
        showAnalysis: question.showAnalysis,
        showCharacteristics: question.showCharacteristics,
        showElevation: question.showElevation,
      },
      question.measuredPanelHeight,
    );
    const framing =
      !deferred && bounds !== null
        ? client.cameraForBounds(bounds, padding, ITINERARY_FIT_MAX_ZOOM)
        : null;
    const input: EmbedConstraintsInput = {
      bounds,
      // The larger of the two sizes: under a publisher's own view the lock is sized for a canvas
      // the page has laid out and the renderer has yet to resize to. Under a fit the two agree.
      canvasSize: largestOf(this.config.canvasSize, lockSizeOf(this.config)),
      framing,
      padding,
      // Read before the lock is applied: the camera no fit will move, which the lock must hold.
      view: deferred ? client.getViewport() : null,
      zoomRange,
    };

    this.standing = { content, input };
    this.constrain(client, embedConstraintsFor(input));

    if (deferred) {
      // A publisher's own view frames the camera: no fit runs against it, and the content
      // settles on the map's next render.
      this.revealWithoutFit(client, bounds, content);

      return;
    }

    // Replaces a fit already on its way, whose settle is then dropped, even one asked for these
    // very inputs: an itinerary cleared and activated again had its own settle dropped at the
    // clear, so only a fit asked for since then reports it.
    const pending: Pending = { bounds, ...content };
    this.pendingFit = pending;
    // The collection's fit frames its box under the ceiling the camera above was computed with,
    // so the fit lands where the lock and the lowered floor expect it. The itinerary's fit holds
    // that ceiling by default.
    const fitting =
      itinerary === null && collection !== null && this.config.fitCollection !== undefined
        ? this.config.fitCollection(collection.bounds, padding, ITINERARY_FIT_MAX_ZOOM)
        : this.config.fit(padding);
    fitting
      .then(() => client.waitForRender())
      .then(
        () => {
          if (this.pendingFit !== pending) {
            return;
          }

          this.pendingFit = null;
          if (this.parked || this.disposed) {
            // Dropped while parked: the next subscriber frames it again.
            this.asked = null;

            return;
          }

          if (this.resizing()) {
            // The fit framed a canvas the renderer is resizing away from, so its paint is no
            // view to settle on. The two sizes agreeing is a question not asked yet, so the
            // step that finds them so runs in full and fits again.
            return;
          }

          if (this.asked !== question && this.unlaid()) {
            // An input changed while the canvas had no area, and no fit started for it: this
            // one framed the inputs as they were. Its paint is no view to settle on, and the
            // question is left open, so the canvas that comes back is framed as they stand.
            this.asked = null;

            return;
          }

          this.settle(pending);
        },
        () => {
          // A fit that failed settles nothing, and the embed's deadline lifts the cover. Asking
          // again waits for the question to change, so a failing fit is never retried in a loop.
          if (this.pendingFit === pending) {
            this.pendingFit = null;
          }
        },
      );
  }

  /**
   * resizing reports whether the page has laid the canvas out at a size the renderer has yet to
   * resize to: `lockCanvasSize` measures a canvas `canvasSize` does not state. Never with no
   * `lockCanvasSize`, and never while it measures nothing.
   */
  private resizing(): boolean {
    const ahead = measuredCanvas(lockSizeOf(this.config));

    return ahead !== null && !sameSize(ahead, measuredCanvas(this.config.canvasSize));
  }

  /**
   * unlaid reports whether the page has laid the canvas out at no area: no size the
   * configuration states measures anything, and one of them, `canvasSize` or `lockCanvasSize`,
   * states a layout with no area (see {@link laidOutAtNoArea}). An embed mounted in a frame
   * nobody is shown yet reads so. Never for a host that states no size at all, or one that is
   * not a number: neither is a layout, and the embed is framed as it stands.
   *
   * A renderer gives a container with no area a canvas of its own default size, so a fit asked
   * for now would frame a canvas nobody sees, and its settle would report a view the reader is
   * never shown.
   */
  private unlaid(): boolean {
    const { canvasSize } = this.config;
    const lockSize = lockSizeOf(this.config);

    return (
      largestOf(canvasSize, lockSize) === null &&
      (laidOutAtNoArea(canvasSize) || laidOutAtNoArea(lockSize))
    );
  }

  /**
   * awaitResize runs the framing step for an itinerary a fit frames while there is no canvas to
   * frame yet: the page has laid it out at no area (see {@link unlaid}), or the renderer has yet
   * to resize to it (see {@link resizing}). It starts no fit, since one asked for now would
   * frame the canvas as it was, and it leaves a fit already on its way in flight. The step that
   * finds a canvas with an area, at a size the two agree on, frames in full, and the fit it
   * starts replaces that one.
   *
   * What stands on the client meanwhile is what {@link awaitContent} leaves there. The pan lock
   * of the last framing, this itinerary's or the outgoing one's, is widened for the size ahead
   * (see {@link lockAgain}), so the renderer resizes inside it. On a client nothing was framed
   * on, the organization's zoom range applies at once: it reads no canvas, so it has nothing to
   * wait for, and a host whose two sizes never agree is not left with a map no range holds.
   */
  private awaitResize(client: MapClient): void {
    if (this.standing === null) {
      this.constrain(client, this.zoomRangeAlone());
    } else {
      this.rangeAgain(client, this.standing.content);
      this.lockAgain(client, this.standing.content);
    }
  }

  /**
   * awaitContent runs the framing step for an itinerary or a collection that is expected and not
   * framed yet: the itinerary's detail is loading, a content switch cleared the outgoing one
   * first, or the collection's specification has not answered.
   *
   * The constraints of the last itinerary or collection framed on this client stay until the next
   * framing replaces them, the zoom floor that framing lowered included; the pan lock among them
   * still follows a canvas that outgrows it (see {@link lockAgain}). On a client nothing was
   * framed on, the organization's zoom range applies at once.
   */
  private awaitContent(client: MapClient, deferred: boolean): void {
    if (this.standing === null) {
      // The zoom range alone, which reads neither the canvas nor a padding.
      this.constrain(client, this.zoomRangeAlone());
    } else {
      // Over the outgoing framing, so the zoom floor it lowered stays: a range that changed is
      // decided from that framing's own inputs. Under a publisher's own view no fit follows the
      // load: a camera the renderer zoomed in to keep a grown canvas inside the outgoing lock
      // would stay zoomed in for good.
      this.rangeAgain(client, this.standing.content);
      this.lockAgain(client, this.standing.content);
    }

    // Only a publisher's own view settles without its content, and only for the first settle on
    // this client: after it, a content switch waits for its content, as a fitted one does.
    if (deferred && !this.reported) {
      this.revealWithoutFit(client, null, baseMapContent);
    }
  }

  /**
   * showBaseMap runs the framing step for the base map alone: no itinerary or collection is
   * framed and none is expected. The organization's zoom range applies as it is, the pan lock an
   * itinerary or a collection left standing is released (see {@link constrain}), and the view
   * settles on the map's next render.
   */
  private showBaseMap(client: MapClient): void {
    this.standing = null;
    this.constrain(client, this.zoomRangeAlone());

    if (this.awaited) {
      // What the embed waited for never came, so the base map's earlier settle is no answer for
      // how the switch ended: it settles again, and is reported again.
      this.awaited = false;
      if (this.snapshot.framed) {
        this.publish({ bounds: null, framed: false, ...baseMapContent });
      }
    }

    this.revealWithoutFit(client, null, baseMapContent);
  }

  /** zoomRangeAlone decides the constraints with no itinerary to lock to: the zoom range alone. */
  private zoomRangeAlone(): MapConstraints {
    return embedConstraintsFor({
      bounds: null,
      canvasSize: null,
      framing: null,
      padding: 0,
      zoomRange: this.config.zoomRange,
    });
  }

  /**
   * rangeAgain applies the configuration's zoom range over the framing of `content` when it is not
   * the range that framing was decided from: the same route, camera, canvas and padding, under
   * the range as it is stated now. The zoom range alone, so the pan lock stays as it is and no
   * camera is moved by a fit.
   *
   * The floor is the one a framing under this range would have set, lowered to the zoom the fit
   * landed on, so a range that arrives late leaves the embed where it would have opened. A range
   * that does not state both ends decides no clamp, so the one on the map is released
   * (see {@link rangeRelease}).
   */
  private rangeAgain(client: MapClient, content: ContentKey): void {
    const standing = this.standing;
    const { zoomRange } = this.config;

    if (
      standing === null ||
      !sameContent(standing.content, content) ||
      sameRange(standing.input.zoomRange, zoomRange)
    ) {
      return;
    }

    const input: EmbedConstraintsInput = { ...standing.input, zoomRange };
    this.standing = { content, input };

    const { maxZoom, minZoom } = embedConstraintsFor(input);
    this.apply(
      client,
      maxZoom !== undefined && minZoom !== undefined ? { maxZoom, minZoom } : this.rangeRelease(),
    );
  }

  /**
   * rangeRelease is the constraints that release the zoom range this engine wrote to the client:
   * a null for each end, which hands the map back its own window. Nothing while no range of the
   * engine's stands there, so a map no range was written to is told nothing.
   */
  private rangeRelease(): MapConstraints {
    const { maxZoom, minZoom } = this.applied;

    return typeof maxZoom === "number" || typeof minZoom === "number"
      ? { maxZoom: null, minZoom: null }
      : {};
  }

  /**
   * lockAgain widens the pan lock of the framing of `content` when the canvas has outgrown the one
   * it was sized for: the same route, camera and padding, on a canvas as wide as the widest and as
   * tall as the tallest it has been handed since the framing, as `canvasSize` or as
   * `lockCanvasSize`. The lock alone, so the zoom range stays as the framing set it, and no
   * camera is moved.
   *
   * The lock only grows. The renderer keeps its canvas inside the lock at the size the canvas has
   * when the lock is applied, and a new size is handed over before the renderer resizes: a lock
   * sized for a smaller canvas would be narrower than the one the renderer still holds. A canvas
   * that reads unmeasured changes nothing either.
   */
  private lockAgain(client: MapClient, content: ContentKey): void {
    const standing = this.standing;

    if (
      standing === null ||
      !sameContent(standing.content, content) ||
      standing.input.bounds === null
    ) {
      return;
    }

    const sizedFor = measuredCanvas(standing.input.canvasSize);
    const largest = largestOf(sizedFor, largestOf(this.config.canvasSize, lockSizeOf(this.config)));
    if (largest === null || sameSize(sizedFor, largest)) {
      return;
    }

    const input: EmbedConstraintsInput = { ...standing.input, canvasSize: largest };
    this.standing = { content, input };

    const { maxBounds } = embedConstraintsFor(input);
    if (maxBounds !== undefined) {
      this.apply(client, { maxBounds });
    }
  }

  /**
   * constrain applies one framing step's constraints, in one call, and only when they decide
   * something.
   *
   * Constraints that decide no pan lock release the one standing, with a null `maxBounds`: there
   * is no route left to hold the camera to, whether the embed is the base map alone or its next
   * itinerary has no extent. Constraints that decide no zoom range release the one standing the
   * same way (see {@link rangeRelease}): the configuration states none any more.
   */
  private constrain(client: MapClient, decided: MapConstraints): void {
    const ranged = decided.maxZoom === undefined ? { ...decided, ...this.rangeRelease() } : decided;
    const constraints =
      ranged.maxBounds === undefined && this.locked ? { ...ranged, maxBounds: null } : ranged;

    this.apply(client, constraints);
    if (constraints.maxBounds !== undefined) {
      this.locked = constraints.maxBounds !== null;
    }
  }

  /**
   * apply writes `constraints` to the client, unless they decide nothing or every member they
   * state already stands there as stated. A resize under the zoom range alone, and a framing
   * asked again for the inputs it had, decide what the map already holds, and writing it again
   * would have the renderer enforce an unchanged range and lock once more.
   *
   * The set is written whole when any member is news, so a caller's one call stays one call.
   */
  private apply(client: MapClient, constraints: MapConstraints): void {
    if (isEmpty(constraints) || standsAs(constraints, this.applied)) {
      return;
    }

    client.setConstraints(constraints);
    this.applied = { ...this.applied, ...constraints };
  }

  /**
   * revealWithoutFit settles the view on the map's next render, for a view no fit will move: an
   * embed of the base map alone, an itinerary that failed to load, or a publisher's own view.
   *
   * Once for what it answers, `content`: a view already settled for it, or settling, is left
   * alone. A settle on its way for anything else is replaced, since both would wait on the same
   * render and only the active one is worth reporting.
   */
  private revealWithoutFit(
    client: MapClient,
    bounds: BoundingBox | null,
    content: ContentKey,
  ): void {
    if (
      this.settledFor(content) ||
      (this.pendingReveal !== null && sameContent(this.pendingReveal, content))
    ) {
      return;
    }

    const pending: Pending = { bounds, ...content };
    this.pendingReveal = pending;
    client.waitForRender().then(
      () => {
        if (this.pendingReveal !== pending) {
          return;
        }

        this.pendingReveal = null;
        if (this.parked || this.disposed) {
          // Dropped while parked: the next subscriber settles it again.
          this.asked = null;

          return;
        }

        this.settle(pending);
      },
      () => {
        if (this.pendingReveal === pending) {
          this.pendingReveal = null;
        }
      },
    );
  }

  /**
   * settledFor reports whether the initial view of `content` has settled on the current client.
   * The snapshot is the one record of it: it answers for the active content and reads unframed
   * from a content switch, or a replaced client, until that settle.
   */
  private settledFor(content: ContentKey): boolean {
    return this.snapshot.framed && sameContent(this.snapshot, content);
  }

  /**
   * settle reports one settle: through the snapshot, then to `onFramed`. A settle on its way for
   * anything but the active content is dropped before it lands (see {@link frame}), so the
   * snapshot is written only for the content it answers for, and never goes back to a content
   * the reader has left.
   */
  private settle(pending: Pending): void {
    this.reported = true;
    if (sameContent(pending, contentOf(this.config))) {
      this.publish({
        bounds: pending.bounds,
        collectionId: pending.collectionId,
        framed: true,
        itineraryId: pending.itineraryId,
      });
    }

    try {
      this.config.onFramed?.(pending.bounds);
    } catch (fault) {
      // The settle is complete by now: the snapshot answers and every listener has heard. This
      // runs at the end of the promise the paint resolved, so a throw left to travel would be an
      // unhandled rejection in whatever surface holds the engine, with no caller placed to catch
      // it. The host's own program hears of its defect.
      surfaceFault(fault);
    }
  }

  /** publish shows `snapshot` and tells every listener. */
  private publish(snapshot: EmbedFramingSnapshot): void {
    this.snapshot = snapshot;
    notifyListeners(this.listeners);
  }
}
