import MapLibreGlDirections, {
  type Directions,
  layersFactory,
  type MapLibreGlDirectionsConfiguration,
} from "@maplibre/maplibre-gl-directions";
import type { Position } from "geojson";
import type { LayerSpecification, Map as MapLibreMap } from "maplibre-gl";

import type { MapEventEngine } from "../../compose/engines/events.js";
import { refuseSegmentPositions } from "../../draw/rules/seeds.js";
import {
  attachCursorReassert,
  attachEditHoverCursor,
  type CursorEngine,
} from "../../editing/engines/cursor.js";
import type {
  EmitSegmentDraft,
  EmitSegmentViaPrompt,
  SegmentEditEngine,
} from "../../editing/rules/engine.js";
import { readEditColor } from "../../editing/rules/positions.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { DIRECTIONS_VIA_MAX, DIRECTIONS_VIA_MIN } from "../../geo/rules/segmentGeometry.js";
import { inDevelopment } from "../../rules/inDevelopment.js";
import { notifyListeners } from "../../rules/listeners.js";
import type {
  SegmentDraft,
  SegmentEditOptions,
  SegmentRoute,
  SegmentRouteFn,
  SegmentRouteResult,
} from "../rules/contract.js";
import { SEGMENT_ROUTE_REFUSED } from "../rules/contract.js";

/**
 * RequestData is the shape the SDK's protected `fetch` receives: the method,
 * the built URL (carrying the waypoint coordinates), and the form payload. The
 * SDK does not export it from its entry, so it is redeclared here for the
 * override's parameter; only `url` is read (the coordinates are parsed from it).
 */
interface RequestData {
  method: "get" | "post";
  payload: URLSearchParams;
  url: string;
}

/**
 * DirectionsFetchOverride is the private `fetch` slot the engine overrides on
 * the MapLibreGlDirections instance to route through the injected routeFn
 * instead of an HTTP API-provider. Declared here so the assignment site uses a
 * precise type rather than reaching through `unknown`; it mirrors the SDK's own
 * `fetch({ method, url, payload }): Promise<Directions>` signature.
 */
interface DirectionsFetchOverride {
  fetch: (request: RequestData) => Promise<Directions>;
}

// The minimum waypoints a route can form (a single point cannot be routed) and
// the maximum the router accepts. They mirror the bus-boundary via window so the
// engine never asks the routeFn for an unroutable or oversized set.

// Horizontal coord-equality tolerance for the pinned-boundary guards. Matches the
// backend's segment-continuity check, which rounds to 1e-7, so a drag
// that nudges a pinned waypoint by less than ~1cm is treated as the same point
// and admitted; anything larger is restored. The check is per-axis (lng + lat)
// rather than great-circle, mirroring the backend contract directly.
const PINNED_BOUNDARY_TOLERANCE = 1e-7;

/**
 * isPinnedWaypointIntact reports whether the waypoint at `index` still matches the
 * pinned coordinate within the backend's horizontal tolerance. A missing waypoint
 * (the vertex was deleted) reads as drifted; both axes are compared so a drag on
 * either lng or lat is caught. Both boundary guards share it: the head guard passes
 * index 0, the tail guard passes the last index.
 */
const isPinnedWaypointIntact = (
  waypoints: ReadonlyArray<readonly [number, number]>,
  pinned: Position,
  index: number,
): boolean => {
  const at = waypoints[index];
  if (!at) {
    return false;
  }

  const pinnedLng = pinned[0] ?? 0;
  const pinnedLat = pinned[1] ?? 0;

  return (
    Math.abs(at[0] - pinnedLng) <= PINNED_BOUNDARY_TOLERANCE &&
    Math.abs(at[1] - pinnedLat) <= PINNED_BOUNDARY_TOLERANCE
  );
};

/**
 * seedOnPins writes a seed's head and tail onto its pins, as the boundary guards write a via
 * dragged off one: a head or a tail further from its pin than the backend's tolerance is
 * replaced by the pin, and one within it is kept as it was given.
 *
 * A seed of fewer than two vias is kept as it was given: the pins it is opened with are placed
 * as the user draws.
 *
 * @param seed The vias the edit is seeded with.
 * @param pinnedStart The pinned start, or `undefined` for a free start.
 * @param pinnedEnd The pinned end, or `undefined` for a free end.
 * @returns A new list of the seed's vias, its head and tail on their pins.
 */
const seedOnPins = (
  seed: readonly Position[],
  pinnedStart: Position | undefined,
  pinnedEnd: Position | undefined,
): Position[] => {
  const vias = [...seed];
  if (vias.length < DIRECTIONS_VIA_MIN) {
    return vias;
  }

  const pairs = vias.map((via): readonly [number, number] => [via[0] ?? 0, via[1] ?? 0]);
  if (pinnedStart && !isPinnedWaypointIntact(pairs, pinnedStart, 0)) {
    vias[0] = pinnedStart;
  }

  if (pinnedEnd && !isPinnedWaypointIntact(pairs, pinnedEnd, vias.length - 1)) {
    vias[vias.length - 1] = pinnedEnd;
  }

  return vias;
};

/**
 * darkenColor darkens a hex color by a fraction, used for the casing layers
 * drawn beneath the routed line + the waypoints so they read against any base
 * map. The casing is a darkened shade of the segment color so the SDK's render
 * matches the rest of the studio.
 */
const darkenColor = (hex: string, fraction: number): string => {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  const r = Math.max(0, (value >> 16) - Math.round(255 * fraction));
  const g = Math.max(0, ((value >> 8) & 0x00ff) - Math.round(255 * fraction));
  const b = Math.max(0, (value & 0x0000ff) - Math.round(255 * fraction));

  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
};

/**
 * removalGuarded answers the map handed to the directions SDK: the map itself, every member read
 * from it and every method called on it, except that a layer or a source its style does not hold
 * is not removed.
 *
 * The SDK's `destroy()` ends with a `removeLayer` per configured layer and a `removeSource`, all
 * unguarded, and that is the only way to have it let go of its waypoints and its listeners on
 * the map. MapLibre holds no style while the renderer's WebGL context is lost, and removes
 * through the style it no longer holds: an edit ended then, a mount torn down among them, would
 * throw from its teardown. After a base-map switch the style holds none of the SDK's layers and
 * no source, and MapLibre reports each missing layer as an error event and throws for the
 * source. Guarded, a removal of what the style does not hold is no removal, and the rest of the
 * teardown runs as it does on a style that holds them. It is the guard TerraDraw's adapter
 * removes its layers through.
 */
const removalGuarded = (map: MapLibreMap): MapLibreMap => {
  const removeLayer = (id: string): MapLibreMap =>
    map.getLayer(id) === undefined ? map : map.removeLayer(id);
  const removeSource = (id: string): MapLibreMap =>
    map.getSource(id) === undefined ? map : map.removeSource(id);
  // A method is bound to the map once, so a call made through the guard runs on the map itself
  // and a pointer move allocates nothing.
  const bound = new Map<PropertyKey, unknown>();

  return new Proxy(map, {
    get: (target, key) => {
      if (key === "removeLayer") {
        return removeLayer;
      }

      if (key === "removeSource") {
        return removeSource;
      }

      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") {
        return value;
      }

      let method = bound.get(key);
      if (method === undefined) {
        method = value.bind(target);
        bound.set(key, method);
      }

      return method;
    },
  });
};

/**
 * directionsLayers builds the SDK layer set colored with the segment color: the
 * routed line + alt routes in the color, their casings + the point casings in a
 * darkened shade, and the waypoint/snappoint/hoverpoint circles in the color.
 * The SDK accepts any `LayerSpecification[]` for its `layers` option, so this
 * recolors the factory defaults by id rather than restyling after construction.
 */
const directionsLayers = (color: string): LayerSpecification[] => {
  const casing = darkenColor(color, 0.2);

  return layersFactory().map((layer) => {
    const next = { ...layer };
    if (layer.id.includes("routeline-casing") || layer.id.includes("alt-routeline-casing")) {
      next.paint = { ...layer.paint, "line-color": casing };
    } else if (layer.id.includes("routeline") || layer.id.includes("alt-routeline")) {
      next.paint = { ...layer.paint, "line-color": color };
    } else if (
      layer.id.includes("waypoint-casing") ||
      layer.id.includes("snappoint-casing") ||
      layer.id.includes("hoverpoint-casing")
    ) {
      next.paint = { ...layer.paint, "circle-color": casing };
    } else if (
      layer.id.includes("waypoint") ||
      layer.id.includes("snappoint") ||
      layer.id.includes("hoverpoint")
    ) {
      next.paint = { ...layer.paint, "circle-color": color };
    } else if (layer.id.includes("snapline")) {
      next.paint = { ...layer.paint, "line-color": color };
    }

    // The spread widens a layer of one type into a record whose paint the checker cannot tie
    // back to that type. Each branch above writes a paint property of the type its id names,
    // so the copy is the layer it was copied from, recoloured.
    return next as LayerSpecification;
  });
};

// The paint property + color each SDK layer id is recolored with on a live
// setDraftStyle. The routed lines + circles take the segment color; the casings
// take the darkened shade. Mirrors the build above so a recolor matches the
// initial paint without rebuilding the instance.
const lineColorLayers = [
  "maplibre-gl-directions-routeline",
  "maplibre-gl-directions-alt-routeline",
  "maplibre-gl-directions-snapline",
];
const lineCasingLayers = [
  "maplibre-gl-directions-routeline-casing",
  "maplibre-gl-directions-alt-routeline-casing",
];
const circleColorLayers = [
  "maplibre-gl-directions-waypoint",
  "maplibre-gl-directions-snappoint",
  "maplibre-gl-directions-hoverpoint",
];
const circleCasingLayers = [
  "maplibre-gl-directions-waypoint-casing",
  "maplibre-gl-directions-snappoint-casing",
  "maplibre-gl-directions-hoverpoint-casing",
];

/**
 * snapWaypointsToRoute echoes each input via as a coordinate that exists on the
 * routed line, so the SDK's `buildRoutelines` coord-match loop in geojson mode
 * (which compares snappoint locations to route coords with strict 2D equality)
 * finds an anchor for every via. The first via is pinned to the route's first
 * coord, the last via to its last coord (so the start + end legs always match
 * even when the router snapped them off the input), and intermediate vias are
 * anchored to the nearest route vertex by squared 2D distance. The router
 * already returned the routed line for these vias, so the nearest vertex is the
 * point the route "passes through" for that via, exactly what the SDK wants to
 * cut a leg on.
 */
const snapWaypointsToRoute = (vias: Position[], route: [number, number][]): [number, number][] => {
  if (route.length === 0) {
    return vias.map((via) => [via[0] ?? 0, via[1] ?? 0]);
  }

  const first = route[0] ?? [0, 0];
  const last = route[route.length - 1] ?? first;

  return vias.map((via, index) => {
    if (index === 0) {
      return first;
    }

    if (index === vias.length - 1) {
      return last;
    }

    const lng = via[0] ?? 0;
    const lat = via[1] ?? 0;
    let nearest = first;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const coord of route) {
      const dx = (coord[0] ?? 0) - lng;
      const dy = (coord[1] ?? 0) - lat;
      const distance = dx * dx + dy * dy;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = coord;
      }
    }

    return nearest;
  });
};

/**
 * RouteInFlight is one call of the injected router that has not settled: its promise, and the
 * controller whose signal the router was handed.
 */
interface RouteInFlight {
  readonly call: Promise<SegmentRouteResult>;
  readonly controller: AbortController;
}

/**
 * parseWaypoints reads the waypoint coordinates out of the SDK-built request
 * URL. The SDK builds `.../profile/lng1,lat1;lng2,lat2?query`, so the engine's
 * fetch override slices the coordinate segment and parses the pairs to feed the
 * routeFn. A malformed coordinate yields NaN, which the routeFn (and the router
 * behind it) rejects.
 */
const parseWaypoints = (url: string): Position[] => {
  const coords = url.split("/").pop()?.split("?")[0] ?? "";
  if (coords.length === 0) {
    return [];
  }

  return coords.split(";").map((pair) => {
    const [lng, lat] = pair.split(",").map(Number);

    return [lng ?? 0, lat ?? 0];
  });
};

/**
 * routeFnFrom reads the router a directions edit is begun with, refusing an edit that has none.
 *
 * `SegmentEditOptions` leaves `routeFn` optional because a freehand edit takes none. A
 * directions edit with none would arm, take every click and never draw a line, with nothing to
 * say why.
 *
 * @throws {MountayaElementsError} When `routeFn` is not a function. The message names the
 * member and the two ways out.
 */
const routeFnFrom = (options: SegmentEditOptions): SegmentRouteFn => {
  const { routeFn } = options;
  if (typeof routeFn !== "function") {
    throw new MountayaElementsError(
      `DirectionsSegmentEngine: routeFn is ${String(routeFn)}. A directions edit draws the ` +
        "line its router answers: pass the function that routes the vias as routeFn, or " +
        "begin the edit in linestring mode.",
    );
  }

  return routeFn;
};

/**
 * activitySlugFrom reads the activity a directions edit routes for, refusing an edit that
 * names none.
 *
 * @throws {MountayaElementsError} When `activitySlug` is not a string, or is empty: the router
 * is asked for a route for an activity, and an empty slug names none. The message names the
 * member.
 */
const activitySlugFrom = (options: SegmentEditOptions): string => {
  const { activitySlug } = options;
  if (typeof activitySlug !== "string" || activitySlug === "") {
    const shown = typeof activitySlug === "string" ? '""' : String(activitySlug);

    throw new MountayaElementsError(
      `DirectionsSegmentEngine: activitySlug is ${shown}. A directions edit routes for one ` +
        "activity: pass the slug of the itinerary's activity as activitySlug, or begin the " +
        "edit in linestring mode.",
    );
  }

  return activitySlug;
};

/**
 * refuseUnroutableEdit refuses a directions edit that states no router or no activity, or opens
 * on positions no map can place ({@link refuseSegmentPositions}), as
 * {@link DirectionsSegmentEngine} does when it is built, and builds nothing.
 *
 * A seed whose head or tail is not on its pin is no refusal: the engine opens on the pin in its
 * place, as it does for a via dragged off one.
 *
 * A map client reads it before it ends the edit a begin replaces, so a begin the engine would
 * refuse leaves the edit that stood open.
 *
 * @throws {MountayaElementsError} When `routeFn` is not a function, or `activitySlug` is not a
 * string or is empty, and when a pin or a seed via is refused. The message names the member.
 */
export const refuseUnroutableEdit = (options: SegmentEditOptions): void => {
  routeFnFrom(options);
  activitySlugFrom(options);
  refuseSegmentPositions(options, "DirectionsSegmentEngine");
};

/**
 * DirectionsSegmentEngine is the routed-vias segment-edit engine the MapLibreClient builds for a
 * `directions` edit. It wraps `@maplibre/maplibre-gl-directions` (which lives in this quarantined
 * package alongside maplibre-gl): the SDK draws the draggable waypoints AND the routed line between
 * them and handles drag-to-reroute + click-route-to-insert natively, so this engine owns the
 * directions rendering + manipulation internally and the editor needs no separate routed-line
 * layer.
 *
 * Routing is INJECTED: the SDK's HTTP request is overridden with the routeFn the host hands
 * `beginSegmentEdit`, so the engine computes a route without naming what routes, and this package
 * calls no `fetch`. A request identical to one still in flight shares its routing call, and the
 * router is handed a signal that aborts as the engine drops the request it answers: a request for
 * other waypoints replaced it, or the edit ended. Every waypoint add/move/insert/remove flows out
 * through the draft sink as the via array; a commit persists the vias (the backend re-routes
 * authoritatively), not the SDK's display route. The latest routed result rides back on
 * `SegmentDraft.route`, the engine's private routing extension over the shared base contract, so
 * the client never grows a routing member the freehand engine lacks. It implements the same
 * SegmentEditEngine contract as the TerraDraw engine, so the client's engine-agnostic concerns sit
 * above it identically.
 */
export class DirectionsSegmentEngine implements SegmentEditEngine {
  private directions: MapLibreGlDirections | null = null;
  private color: `#${string}`;
  private readonly routeFn: SegmentRouteFn;
  private readonly activitySlug: string;
  // The vias the SDK currently holds, mirrored here so a base-map-switch replay
  // can re-seed the rebuilt instance from the last known state.
  private vias: Position[];
  // The pinned first-vertex coordinate. When set, the head of the SDK's
  // waypoints is locked to this position: any interactive change (move-vertex-0
  // or remove-vertex-0) that drifts it past `PINNED_BOUNDARY_TOLERANCE` triggers
  // a programmatic revert. The constraint expresses the backend's segment
  // continuity (segment N's start = segment N-1's end) inside the editor so a
  // drag never breaks the chain.
  private readonly pinnedStart: Position | undefined;
  // The pinned last-vertex coordinate, the mirror of pinnedStart: segment N's end
  // locked to segment N+1's start. Set only for an insert, which is the one edit
  // with a successor to meet. It also changes where a click lands: an added
  // waypoint is moved in FRONT of the pin so the drawn line always finishes on its
  // neighbour rather than running past it.
  private readonly pinnedEnd: Position | undefined;
  // Reports an interactive add declined by the via cap, so the app can say so. The
  // decline is otherwise invisible: the SDK's waypoint is reverted and no draft is
  // emitted, leaving the click indistinguishable from a miss.
  private readonly onViaCapRefused: (() => void) | undefined;
  // Guard against re-entering the setwaypoints listener during a pinned-start
  // revert: the programmatic setWaypoints call fires its own setwaypoints
  // event, which would otherwise re-run the same check on the just-restored
  // state. The flag is raised before the revert call and cleared after the
  // event drains.
  private reverting = false;
  // Detaches the routed-line "+"-insert cursor affordance (our listeners through
  // the shared event engine), set when the engine attaches and cleared on dispose.
  private detachRouteCursor: (() => void) | null = null;
  // Detaches the map-level mousemove re-assert (our listener through the shared
  // event engine), set when the engine attaches and cleared on dispose. It
  // counters the SDK's own global move handler, which writes the canvas cursor
  // directly and re-enables drag-pan when the pointer is off every sensitive
  // layer: i.e. over empty map, the from-scratch "add the next point" state.
  private detachCursorReassert: (() => void) | null = null;
  // The most recent SegmentRoute the injected routeFn returned for the current
  // vias, kept on the engine so the next SegmentDraft emit can carry it to the
  // live elevation panel. The SDK consumes a 2D-projected sibling; this field
  // holds the full 3D geometry + elevation + analysis the live preview reads.
  private lastRoute: SegmentRoute | null = null;
  // The last via set whose route the routeFn ACCEPTED, kept as the restore point
  // for a refused route. It trails `vias`: the SDK's waypoint events update
  // `vias` the moment a click lands, while the accept/refuse verdict only
  // arrives when the router resolves, so the two differ exactly across an
  // in-flight placement, which is the window a refusal has to undo.
  private acceptedVias: Position[];
  // Monotonic guard for out-of-order routeFn resolutions. Each computeRoute call
  // captures the token it bumps before awaiting the router; on resolution it
  // updates lastRoute and emits the fresh-route draft ONLY when its token is
  // still current, so a superseded via-set's late resolution cannot clobber a
  // newer route or push a stale live profile. Mirrors the freehand engine's
  // analyzeToken, the same race guard both engines need over an async resolver.
  // dispose() bumps it too, so a resolution landing after the edit ended emits nothing.
  private routeToken = 0;
  // The routing calls still in flight, by the request the SDK built (its URL encodes the
  // waypoints). A request identical to one in flight shares that call rather than asking the
  // router twice, and still resolves under its own token, with its own emit. Only a call in
  // flight is shared, and only within this engine: a settled answer read back later would skip
  // the route a restore needs emitted again, and an answer another engine asked for is that
  // engine's to emit.
  //
  // Each call holds the controller whose signal its router was handed. A call the engine drops
  // (a request for other waypoints replaced the one it answered, or the edit ended) is aborted
  // and taken out of the map in the same step, so a later request for its waypoints shares
  // nothing with a call whose router was told to stop.
  private readonly routesInFlight = new Map<string, RouteInFlight>();

  // Whether the app currently holds a via prompt open. While true the SDK's own
  // interactivity is off, so no click adds, moves, or removes a waypoint until
  // the prompt resolves.
  private viaPromptPending = false;

  // Whether this edit has said in the console that its router threw.
  private routeFaultReported = false;

  // Whether the edit is over. The plugin is gone both after a dispose and between the detach
  // before a style reload and the replay after it, and only the second has a replay to come:
  // there the engine reads and writes the vias it holds, and here it holds none.
  private disposed = false;

  /**
   * Builds the directions plugin over the map and opens the edit on its seed. A seed whose head
   * or tail is further from its pin than the backend's tolerance opens with the pin in its place.
   *
   * @param map The map the edit is drawn on.
   * @param events The event engine the cursor listeners are registered through.
   * @param cursor The cursor engine the edit's cursors are locked on.
   * @param options The edit: its colour, its seed and pins, its router and its activity.
   * @param emitDraft The sink every change of the vias, and every route, is pushed at.
   * @param emitViaPrompt The sink a click on an existing via is handed to.
   *
   * @throws {MountayaElementsError} When `options.routeFn` is not a function, when
   * `options.activitySlug` is missing or empty, when `options.pinnedStart`, `options.pinnedEnd`
   * or a seed via is not a longitude and a latitude a map can place (two finite numbers, the
   * latitude from -90 to 90), and when `options.color` is neither `#rrggbb` nor `#rgb`. Each is
   * refused before the directions plugin is built, so a refused edit leaves no layer, source or
   * listener on the map.
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly events: MapEventEngine,
    private readonly cursor: CursorEngine,
    options: SegmentEditOptions,
    private readonly emitDraft: EmitSegmentDraft,
    private readonly emitViaPrompt: EmitSegmentViaPrompt,
  ) {
    // Read first: each one throws for an edit that could route nothing, and nothing has been
    // attached to the map yet.
    this.routeFn = routeFnFrom(options);
    this.activitySlug = activitySlugFrom(options);
    const { endPin: pinnedEnd, startPin: pinnedStart } = refuseSegmentPositions(
      options,
      "DirectionsSegmentEngine",
    );
    this.color = readEditColor(options.color, "DirectionsSegmentEngine");
    this.vias = seedOnPins(options.seedVias ?? [], pinnedStart, pinnedEnd);
    // The seed is accepted by construction: it is the segment's saved shape, not
    // a placement the user is making now, so it is the restore point a refusal
    // falls back to from the very first click.
    this.acceptedVias = [...this.vias];
    // The pinned head locks segment N's first via to segment N-1's last via so
    // the backend's continuity contract holds through the edit; null when the
    // edit is the first segment in the itinerary (no predecessor to anchor to).
    this.pinnedStart = pinnedStart;
    // The pinned tail locks segment N's last via to segment N+1's first via for an
    // insert; undefined for an append or a reshape, whose end is the user's to drag.
    this.pinnedEnd = pinnedEnd;
    this.onViaCapRefused = options.onViaCapRefused;

    const directions = this.attach();

    // Seed an existing segment's saved vias so the route + draggable markers render
    // immediately. setWaypoints fires the setwaypoints event, which the engine
    // emits as a PROGRAMMATIC draft, so the seed is not recorded as a fresh history
    // entry: it restores saved state rather than being a user edit. A new segment
    // seeds nothing; its first via comes from the SDK's click-to-add.
    if (this.vias.length > 0) {
      void directions.setWaypoints(this.toLngLatPairs(this.vias));
    }
  }

  setDraftStyle(style: { color: string }): void {
    this.color = readEditColor(style.color, "DirectionsSegmentEngine");
    const map = this.map;
    const casing = darkenColor(this.color, 0.2);

    for (const id of lineColorLayers) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, "line-color", this.color);
      }
    }

    for (const id of lineCasingLayers) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, "line-color", casing);
      }
    }

    for (const id of circleColorLayers) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, "circle-color", this.color);
      }
    }

    for (const id of circleCasingLayers) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, "circle-color", casing);
      }
    }
  }

  readDraft(): Position[] | null {
    // The edit is over, and a disposed engine holds no draft.
    if (this.disposed) {
      return null;
    }

    // The plugin is destroyed between the detach and the replay, and the line still exists: it
    // is the vias the engine holds for the replay, answered as a list of the caller's own.
    return this.directions ? [...this.directions.waypoints] : this.vias.map((via) => [...via]);
  }

  setViaPromptPending(pending: boolean): void {
    this.viaPromptPending = pending;

    if (this.directions) {
      // The SDK's whole click/drag grammar rides one flag, so suspending it stops
      // the append that would otherwise ride the click dismissing the prompt.
      this.directions.interactive = !pending;
    }
  }

  applyDraft(coordinates: Position[]): void {
    // The edit is over. A disposed engine writes and builds nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // Between the detach and the replay there is no plugin to write into, so the draft is held,
    // the latest one alone, as the vias the replay seeds the plugin it builds from. That seed
    // reports it, programmatic, as the write below would have.
    if (!this.directions) {
      this.lastRoute = null;
      this.vias = [...coordinates];

      return;
    }

    // A programmatic re-seed (undo/redo restore): setWaypoints fires the setwaypoints
    // event SYNCHRONOUSLY, which the engine emits as a PROGRAMMATIC draft, so a history
    // subscriber skips it. Invalidate the cached route FIRST: it belongs to the PREVIOUS
    // vias, so the synchronous echo must not carry it: a stale route would overwrite the
    // restored elevation the store just set (the "profile stuck after cmd+z" bug). The echo
    // rides route:null; the SDK's own re-route for the restored vias emits the fresh route
    // when it resolves.
    this.lastRoute = null;
    this.vias = [...coordinates];
    void this.directions.setWaypoints(this.toLngLatPairs(coordinates));
  }

  dispose(): void {
    this.detachRouteCursor?.();
    this.detachRouteCursor = null;
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;
    this.lastRoute = null;
    // Supersedes every resolution still in flight: the edit it would emit into has ended.
    this.routeToken += 1;
    // Each router still routing is told so: nobody reads its answer.
    this.dropRoutesInFlight();
    // A dispose inside the detach window ends an edit whose replay never comes: a late replay
    // builds nothing, a late draft is held by nothing, and a late read answers no line.
    this.disposed = true;

    // destroy removes every MapLibreGlDirections layer and source and detaches the SDK's own
    // interaction listeners, which leaves the map clean. An edit that ends is no change to its
    // geometry, so the clear inside it reaches no subscriber.
    this.destroyDirections();
  }

  /**
   * destroyDirections destroys the SDK instance, if one stands, and pushes nothing at the draft
   * sink while it does.
   *
   * The SDK's `destroy()` calls `clear()`, which is `setWaypoints([])`, which fires
   * `setwaypoints`. The engine's own listener reads that event as a programmatic change: it
   * replaces `this.vias` with the SDK's empty list and emits a draft with no via and no route.
   * `reverting` is the flag that listener already stands down for, so the destroy runs under it
   * at every teardown: the end of an edit, and the detach before a style reload.
   */
  private destroyDirections(): void {
    this.reverting = true;
    try {
      this.directions?.destroy();
    } finally {
      this.reverting = false;
    }
    this.directions = null;
  }

  /**
   * detachBeforeStyleReload destroys the MapLibreGlDirections instance BEFORE the swap,
   * so {@link replayAfterStyleReload} can build a fresh one on the style that arrives.
   * See {@link EditEngine.detachBeforeStyleReload} for the shared half of the reason;
   * two things are specific to this engine.
   *
   * **The order is not a preference.** `destroy()` ends with a `removeLayer` per
   * configured layer and one `removeSource`, unguarded in the SDK. Run before the swap,
   * every one of them is still on the style and is removed with the edit. Run after, the
   * swap has already taken them off, and the map the SDK is handed through
   * {@link removalGuarded} removes nothing that is gone: unguarded, MapLibre would fire an
   * `ErrorEvent` per missing layer and throw on the missing source.
   *
   * **And the teardown wipes the vias it is about to be replayed from.** `destroy()`
   * calls `clear()`, which is `setWaypoints([])`, which fires `setwaypoints`, which the
   * engine's own listener turns into `emitFromSdk(true)`, and that replaces `this.vias`
   * with the SDK's now-empty list and pushes an empty draft at the sink. `reverting` is
   * the guard this engine already owns for exactly that re-entry, so the destroy sits
   * inside it. Without this the replay below would re-seed nothing even once the
   * instance rebuilt correctly.
   */
  detachBeforeStyleReload(): void {
    // The edit is over. A disposed engine writes and builds nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    this.detachRouteCursor?.();
    this.detachRouteCursor = null;
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;
    this.lastRoute = null;

    this.destroyDirections();
  }

  /**
   * replayAfterStyleReload re-renders the active edit's scene after a base-map
   * switch wiped the style. setStyle removed the SDK's layers + sources, so a whole
   * MapLibreGlDirections instance is built on the fresh style and re-seeded with the
   * vias the engine held; attach() re-wires the fetch override + the SDK's interaction
   * listeners + the cursor affordances.
   *
   * The instance it replaces was destroyed by {@link detachBeforeStyleReload}, before
   * the swap rather than here: without that this rebuilds onto layers the swap has
   * already taken away, and `this.vias` has been emptied by the teardown's own
   * `setwaypoints`. Both cursor listeners were detached there and are re-created by
   * attach(), so the pair is net-zero (no double-bind). Unlike the waypoint engines,
   * which leave their map-level subscriptions alone because a map-level listener
   * survives setStyle untouched, the map-level cursor re-assert is rebuilt
   * deliberately: it was bound to the destroyed SDK instance, so it is re-registered
   * AFTER the rebuilt SDK attaches its own move handler, preserving the dispatch order
   * attach() relies on.
   */
  replayAfterStyleReload(): void {
    // The edit is over. A disposed engine writes and builds nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // Defensive rather than ordinary: the pair is driven by the host, which detaches
    // before the swap and replays after it. An instance still standing here means the
    // detach was skipped, and building a second one over it would leak the first's
    // layers and listeners onto the map.
    if (this.directions) {
      this.detachBeforeStyleReload();
    }

    const directions = this.attach();

    if (this.vias.length > 0) {
      void directions.setWaypoints(this.toLngLatPairs(this.vias));
    }
  }

  /**
   * attach builds the MapLibreGlDirections instance with the segment-colored
   * layers, overrides its request to route through the injected routeFn (sharing
   * a call still in flight), wires the typed waypoint events to the draft sink,
   * reconciles the SDK's internal cursor handling so our cross/"+" win on the
   * routed line, and enables interactivity so a click adds a waypoint. It is the single
   * construct-and-wire point, reused by the constructor and the style-reload
   * replay. Returns the built instance so a caller can re-seed it without
   * re-reading the field (the control-flow narrowing cannot see this method
   * reassigns it).
   */
  private attach(): MapLibreGlDirections {
    // The api/profile are placeholders: the fetch override below never makes
    // an HTTP request, so the URL the SDK builds is parsed for its
    // coordinates and discarded. requestOptions ask for GeoJSON geometry + a
    // full overview so the built URL is well-formed. dragThreshold is set to
    // 0 so a click on the routed line (which the SDK only treats as an
    // insert when the mouseup screen position moved past the threshold from
    // mousedown) registers on every realistic user gesture: a "click" via
    // mouse hardware lands with a few pixels of natural jitter between
    // mousedown and mouseup, so the default-10 threshold swallows
    // them. At 0 any real motion counts, and the click-route-insert
    // affordance the "+" cursor cues actually fires.
    const configuration: Partial<MapLibreGlDirectionsConfiguration> = {
      api: "https://routing.invalid/route/v1",
      dragThreshold: 0,
      layers: directionsLayers(this.color),
      profile: "route",
      requestOptions: { geometries: "geojson", overview: "full" },
    };
    // Through the guard, so the SDK's own teardown removes nothing the style does not hold.
    const directions = new MapLibreGlDirections(removalGuarded(this.map), configuration);
    this.directions = directions;

    // Override the SDK's request to route through the injected routeFn instead of
    // an HTTP provider; an identical request still in flight shares its call.
    // Through `unknown`: the plugin declares `fetch` protected, and a class with a protected
    // member converts to no interface that declares it public.
    (directions as unknown as DirectionsFetchOverride).fetch = (request) =>
      this.routeViaInjection(request);

    // The typed waypoint events are the draft seam, and the SDK's own event
    // taxonomy carries the interactive/programmatic distinction directly: an add
    // (click-to-add or click-route-insert), a move (drag-reroute), and a remove are
    // INTERACTIVE user gestures, while setwaypoints fires only from the SDK's
    // setWaypoints method: i.e. a programmatic re-seed (the constructor seed, an
    // applyDraft restore). So each event emits the current vias with its inherent
    // flag rather than a time-windowed suppression boolean, mirroring the TerraDraw
    // engine's origin-tagged distinction.
    directions.on("addwaypoint", () => {
      // An interactive add (click-to-add or click-route-insert) can push the via
      // count past the router's cap; refuse it before the draft emits rather than
      // routing an over-cap set (which the routeFn floors to NoRoute, clearing the
      // whole line). The revert restores the pre-insert vias and keeps the current
      // routed line intact.
      if (this.enforceViaCap()) {
        return;
      }

      // With a pinned tail the SDK's append would leave the added via PAST the
      // neighbour's start; move it back in front so the line still finishes there.
      // The reorder emits its own draft, so this listener stops here.
      if (this.enforcePinnedEnd(true)) {
        return;
      }

      this.emitFromSdk(false);
    });
    // Clicking an existing via is ambiguous: the SDK's default is to delete it,
    // but a user closing a loop clicked it to route through it a second time. The
    // cancelable `before` hook is the only place that default can be stopped, so
    // it is refused here and the ambiguity is handed to the app as a prompt
    // anchored at the clicked via. Nothing about the draft changes yet; whichever
    // resolution the user picks comes back through applyDraft.
    directions.on("beforeremovewaypoint", (event) => {
      event.preventDefault();

      const via = this.vias[event.data.index];
      if (!via) {
        return;
      }

      notifyListeners([this.emitViaPrompt], {
        index: event.data.index,
        lngLat: [via[0] ?? 0, via[1] ?? 0],
      });
    });
    directions.on("removewaypoint", () => {
      // A remove reaches this listener only from a programmatic setWaypoints (the
      // interactive path is refused above), but the pinned boundaries are restored
      // here all the same so a subscriber never sees the broken-continuity state.
      if (this.enforcePinnedStart() || this.enforcePinnedEnd()) {
        return;
      }

      this.emitFromSdk(false);
    });
    directions.on("movewaypoint", () => {
      // A drag on either pinned boundary drifts it off its neighbour; restore it
      // before the draft emits so the chain stays intact.
      if (this.enforcePinnedStart() || this.enforcePinnedEnd()) {
        return;
      }

      this.emitFromSdk(false);
    });
    directions.on("setwaypoints", () => {
      // A revert call fires its own setwaypoints event; skip the emit so the
      // restored state does not enter history a second time. The flag is
      // cleared at the end of the revert's synchronous tick.
      if (this.reverting) {
        return;
      }

      this.emitFromSdk(true);
    });

    // Enable interactivity so a click adds a waypoint and a drag reroutes (and,
    // over empty map, the SDK leaves drag-pan enabled so a drag pans). Wire this
    // BEFORE attachRouteCursor so MapLibre dispatches the SDK's mousemove listener
    // before ours: our mousemove cursor re-pin then runs LAST and overwrites the
    // SDK's own `canvas.style.cursor` write with our two-state affordance. A style
    // reload that happens while a via prompt is open rebuilds through here, so the
    // suspend is re-applied rather than silently lifted.
    directions.interactive = !this.viaPromptPending;

    // Reconcile the SDK's internal cursor: it writes the canvas cursor directly on
    // its routeline hover, which would bypass our cursor lock. Pushing the
    // "pointer" override on a routed-line mouseenter and popping it on mouseleave
    // makes OUR insert affordance win while the SDK still drives the actual insert
    // on click. The listeners go through the shared event engine so they detach
    // by reference; they are scoped to the SDK's sensitive routeline layer.
    this.detachRouteCursor = this.attachRouteCursor();

    // Counter the SDK's GLOBAL move handler with the shared map-level re-assert:
    // over empty map it clears `canvas.style.cursor` on every move (wiping the
    // locked "+" cross, the "add the next point" append state) and on the
    // routeline it overwrites it; `reassert` re-pins whichever tier is held, so
    // one listener covers both. Registered LAST so MapLibre dispatches us after
    // the SDK's own move handler the `interactive = true` setter just attached,
    // and it leaves the SDK's drag-pan management alone so a drag over empty map
    // pans.
    this.detachCursorReassert = this.attachCursorReassert();

    return directions;
  }

  /**
   * routeViaInjection is the fetch override body: it parses the waypoints from the
   * SDK-built URL, resolves them through the injected routeFn (sharing a call an
   * identical request has in flight, see {@link routeOnce}), and shapes the result
   * into the SDK's Directions response. Fewer than two waypoints or a null routeFn
   * result yields a NoRoute response so the SDK clears the routed line rather than
   * drawing a stale one.
   */
  private routeViaInjection(request: RequestData): Promise<Directions> {
    return this.computeRoute(parseWaypoints(request.url), request.url);
  }

  /**
   * routeOnce calls the injected routeFn for one request, or joins the call an identical
   * request already has in flight, keyed by the request's URL. The call is forgotten as it
   * settles, so the next request for the same waypoints routes again.
   *
   * The router is handed the signal of the call's own controller, which
   * {@link dropRoutesInFlight} aborts. It is the engine's and not the plugin's: the plugin
   * aborts its request at every write of its waypoints, a re-seed with the same ones included,
   * and that request shares this call.
   */
  private routeOnce(key: string, waypoints: Position[]): RouteInFlight {
    const inFlight = this.routesInFlight.get(key);
    if (inFlight !== undefined) {
      return inFlight;
    }

    const controller = new AbortController();
    const call = this.routeFn(this.activitySlug, waypoints, { signal: controller.signal });
    const request: RouteInFlight = { call, controller };
    this.routesInFlight.set(key, request);
    const forget = (): void => {
      if (this.routesInFlight.get(key) === request) {
        this.routesInFlight.delete(key);
      }
    };
    call.then(forget, forget);

    return request;
  }

  /**
   * dropRoutesInFlight aborts every routing call in flight but the one for `kept`, and forgets
   * each: the request it answered was replaced by one for other waypoints, or the edit ended,
   * and nobody reads its answer. With no `kept`, every call is dropped.
   *
   * A call is forgotten before it is aborted, so a request made from inside a router's own
   * `abort` listener joins no call that is being told to stop.
   *
   * @param kept The key of the request being asked for, whose call in flight is shared.
   */
  private dropRoutesInFlight(kept?: string): void {
    for (const [key, request] of [...this.routesInFlight]) {
      if (key !== kept) {
        this.routesInFlight.delete(key);
        request.controller.abort();
      }
    }
  }

  /**
   * computeRoute calls the injected routeFn for the waypoints and maps the result
   * onto the SDK's Directions shape (a single route with the GeoJSON line +
   * distance/duration, the snapped waypoints echoed). A below-floor waypoint count
   * or a null result (the router found nothing) returns a NoRoute response; a
   * thrown routeFn (a transport error, an unknown activity slug, a partial GraphQL
   * response) is absorbed into NoRoute so the edit stays usable rather than
   * surfacing inside the renderer, and {@link warnOnRouteFault} says it in the console,
   * once per edit and in development only, so a line that never paints has a reason.
   *
   * The returned geometry strips the elevation axis so the SDK's interactive math
   * (`Ve` compares snappoint locations to route coords with strict 2D equality in
   * geojson mode) sees coordinates of the same dimension as the snappoints the
   * SDK builds: a 3D-vs-2D mismatch otherwise drops every intermediate leg to a
   * one-coord empty slice in buildRoutelines and the routed line never paints.
   * The snappoints echo a route-anchored coordinate so the SDK's coord-match loop
   * finds them: the first via lands at the route's first coord, the last via at
   * its last coord, and any intermediate via at its nearest route vertex. That
   * is the only contract buildRoutelines needs to cut a route into legs.
   *
   * `key` names the request, for {@link routeOnce} to share a call still in flight. Every call
   * in flight for other waypoints is dropped as this one begins ({@link dropRoutesInFlight}),
   * and a dropped request rejects here with the abort's reason, whatever its router answers:
   * a route, no route, or a rejection. The plugin reads that as a request of its own that it
   * aborted, and draws nothing for it.
   */
  private async computeRoute(waypoints: Position[], key: string): Promise<Directions> {
    const noRoute: Directions = { code: "NoRoute", routes: [], waypoints: [] };

    // Bump + capture the resolution token before the await: a later computeRoute
    // (a fresher via-set) bumps it again, so when an older resolution lands its
    // token no longer matches and its live-preview side effects are dropped. A request
    // for the same waypoints shares the call and is handed its route: the plugin draws
    // the same line for both. Only lastRoute + the emit are gated by the token.
    this.routeToken += 1;
    const token = this.routeToken;

    // This request replaces the one each call for other waypoints answered: those calls are
    // dropped, and their routers told. A call for these same waypoints is kept, and shared.
    this.dropRoutesInFlight(key);

    if (waypoints.length < DIRECTIONS_VIA_MIN || waypoints.length > DIRECTIONS_VIA_MAX) {
      this.lastRoute = null;

      return noRoute;
    }

    let request: RouteInFlight | null = null;
    let route: SegmentRouteResult;
    try {
      request = this.routeOnce(key, waypoints);
      route = await request.call;
    } catch (fault) {
      // What the router of a dropped request rejects with is the abort it was told of, not a
      // fault of the route: see below for why the plugin is answered as it answers itself.
      request?.controller.signal.throwIfAborted();

      // A routeFn throw (transport, auth, malformed response) is absorbed into
      // NoRoute so the renderer stays usable rather than surfacing inside it.
      this.warnOnRouteFault(fault);
      if (token === this.routeToken) {
        this.lastRoute = null;
      }

      return noRoute;
    }

    // A dropped request answers the plugin as the plugin's own `fetch` answers a request it
    // aborted, whatever its router came back with: it rejects with the abort's reason, and the
    // plugin then draws nothing for it. The plugin draws whatever it is answered and reads no
    // signal once the answer is in. So a "no route" for a request it has replaced would wipe
    // the line its reader still sees until the newer answer lands, and a route for it that
    // lands after the newer one would be drawn over the vias that replaced it. A router is free
    // to resolve to a route, to null or to a refusal once it is told to stop.
    request.controller.signal.throwIfAborted();

    // The user was asked to accept this route and declined, so the placement that
    // produced it is undone: the SDK is re-seeded with the last accepted vias,
    // which fires a fresh routing round-trip that repaints the route they kept.
    // lastRoute is deliberately left alone: it still describes the accepted
    // shape, and clearing it would blank the live elevation panel between here
    // and that round-trip.
    if (route === SEGMENT_ROUTE_REFUSED) {
      if (token === this.routeToken) {
        this.revertToAcceptedVias();
      }

      return noRoute;
    }

    if (!route) {
      if (token === this.routeToken) {
        this.lastRoute = null;
      }

      return noRoute;
    }

    // When still current, cache the full route (3D geometry + elevation +
    // analysis) AND emit it as a fresh-route draft so the live elevation panel
    // reflects THIS resolution: the authoritative emit the SDK's waypoint events
    // never fire after a fetch settles (they carry the previous lastRoute, so the
    // profile would otherwise lag one routing round-trip and never catch the
    // final shape once a drag ends). programmatic:true updates the live segment
    // without re-entering undo history: the gesture already recorded the
    // geometry. The draft is settled, as every programmatic write is. An older
    // request for these same waypoints skips both and still returns the response
    // below, which is the route the newer one draws.
    if (token === this.routeToken) {
      this.lastRoute = route;
      // These vias now have an accepted route behind them, so they become the
      // restore point the next refusal reverts to.
      this.acceptedVias = [...waypoints];
      notifyListeners([this.emitDraft], {
        phase: "settled",
        programmatic: true,
        route,
        vias: waypoints,
      });
    }

    const coordinates2d = route.geometry.coordinates.map((coordinate): [number, number] => [
      coordinate[0] ?? 0,
      coordinate[1] ?? 0,
    ]);

    const snapped = snapWaypointsToRoute(waypoints, coordinates2d);

    // The SDK's buildRoutelines iterates legs[] to cut the route geometry into
    // per-leg features and pulls each leg's annotation while doing so; an empty
    // legs array short-circuits the loop and the routed line never paints. A
    // minimal leg per gap between vias (one fewer than the via count) is all the
    // slicer needs: the values are zeros because the live preview reads the
    // route metrics directly, not the leg-level numbers.
    const legs = Array.from({ length: Math.max(waypoints.length - 1, 0) }, () => ({
      annotation: { congestion: [], distance: [], duration: [] },
      distance: 0,
      duration: 0,
      steps: [],
      summary: "",
    }));

    return {
      code: "Ok",
      routes: [
        {
          distance: route.distance,
          duration: route.duration,
          geometry: { coordinates: coordinates2d },
          legs,
        },
      ],
      waypoints: snapped.map((location) => ({ location })),
    };
  }

  /**
   * warnOnRouteFault says in the console, once per edit and in development only, that the
   * injected router threw.
   *
   * The engine reads a throw as no route found, so nothing the host holds rejects and the line
   * simply does not paint. The console is where the developer who wired the router is looking,
   * and the error rides beside the sentence with its stack. Once per edit, because a drag asks
   * for a route at every position it settles on and a router that is down fails each one for
   * the same reason. A production build says nothing: the fault is the host's to report through
   * its own router.
   */
  private warnOnRouteFault(fault: unknown): void {
    if (this.routeFaultReported || !inDevelopment()) {
      return;
    }

    this.routeFaultReported = true;
    console.warn(
      "[@mountaya/elements] DirectionsSegmentEngine: routeFn threw, so the edit draws no route " +
        "for these vias. A router that finds no route resolves to null; one that throws is read " +
        "the same way and the edit stays open. The error it threw follows.",
      fault,
    );
  }

  /**
   * enforcePinnedStart inspects the SDK's current first waypoint against the
   * pinned-start coordinate. If the head drifted past the backend's horizontal
   * tolerance (or was removed outright), it restores `pinnedStart` at index 0
   * via a programmatic setWaypoints, flagged through `reverting` so the
   * resulting setwaypoints event short-circuits in the listener and the
   * revert never enters history. Returns true when a revert ran so the caller
   * (the interactive move/remove listener) skips its own normal emit; the
   * revert's own setwaypoints event would have emitted a programmatic draft,
   * but the `reverting` guard suppresses it: the restored state is the same
   * state the next interactive gesture will read, so a duplicate emit is just
   * noise. Without a pinnedStart configured, the guard always returns false.
   */
  private enforcePinnedStart(): boolean {
    if (!this.pinnedStart || !this.directions) {
      return false;
    }

    const current = this.directions.waypoints;
    if (isPinnedWaypointIntact(current, this.pinnedStart, 0)) {
      return false;
    }

    const pinned: [number, number] = [this.pinnedStart[0] ?? 0, this.pinnedStart[1] ?? 0];
    // Build the corrected list: the pinned head at index 0, the rest of the
    // current waypoints after it. A head-remove (vertex 0 gone) shifts the
    // previous index-1 into the head slot; this restores the lock by
    // prepending the pinned coord so the rest of the chain stays as the user
    // had it after the interactive edit. A head-drag replaces the drifted
    // first coord with the pinned one and leaves the tail untouched.
    const tail = current.slice(1);
    const corrected: [number, number][] = [pinned, ...tail];

    this.reverting = true;
    try {
      void this.directions.setWaypoints(corrected);
    } finally {
      this.reverting = false;
    }
    // Mirror the restored state onto the engine's via cache so a base-map
    // replay or readDraft after the revert reflects the locked head.
    this.vias = corrected.map((point): Position => [point[0], point[1]]);

    return true;
  }

  /**
   * enforcePinnedEnd is the tail mirror of {@link enforcePinnedStart}, with one
   * extra job. It keeps the pinned coordinate LAST, which covers two situations:
   *
   * - a drag or a programmatic remove moved the tail off the neighbour's start, so
   *   the pin is restored in place exactly as the head guard restores index 0;
   * - an interactive add appended a via PAST the pin, so the pin is moved back
   *   behind it. The click is kept, not reverted: the user asked for a point and
   *   gets one, it just lands before the neighbour instead of after it.
   *
   * The second case is a real geometry change, so `emitInteractive` makes the
   * reorder emit its own interactive draft (the `reverting` flag suppresses the
   * setwaypoints event's emit, and the added via must still reach history and the
   * router). The restore cases pass false and stay silent, like the head guard.
   *
   * Returns true when it corrected the waypoints, so the caller skips its own emit.
   * Without a pinnedEnd configured it always returns false.
   */
  private enforcePinnedEnd(emitInteractive = false): boolean {
    if (!this.pinnedEnd || !this.directions) {
      return false;
    }

    const current = this.directions.waypoints;
    if (isPinnedWaypointIntact(current, this.pinnedEnd, current.length - 1)) {
      return false;
    }

    const pinned: [number, number] = [this.pinnedEnd[0] ?? 0, this.pinnedEnd[1] ?? 0];
    // Where the pin sits now. Found means an add pushed past it, so it is lifted out
    // and re-appended and every other via (including the new one) keeps its order.
    // Not found means the pin itself drifted or was dropped, so the last via is the
    // corrupted one and gets replaced, the same correction the head guard applies.
    const pinIndex = current.findIndex((_waypoint, index) =>
      isPinnedWaypointIntact(current, pinned, index),
    );
    const rest =
      pinIndex === -1 ? current.slice(0, -1) : current.filter((_wp, index) => index !== pinIndex);
    const corrected: [number, number][] = [...rest, pinned];

    this.reverting = true;
    try {
      void this.directions.setWaypoints(corrected);
    } finally {
      this.reverting = false;
    }
    this.vias = corrected.map((point): Position => [point[0], point[1]]);

    if (emitInteractive) {
      this.emitFromSdk(false);
    }

    return true;
  }

  /**
   * enforceViaCap refuses an interactive add that would push the via count past
   * `DIRECTIONS_VIA_MAX`. The router floors an over-cap set to a NoRoute response
   * (the SDK then clears the whole routed line), so rather than route it, the
   * engine reverts the SDK to the pre-insert vias it still holds in `this.vias`
   * and keeps the current `lastRoute` so the painted line survives the declined
   * insert. The revert is a programmatic setWaypoints flagged through `reverting`,
   * so the resulting setwaypoints event short-circuits in the listener and the
   * decline never enters history. Returns true when a revert ran so the
   * `addwaypoint` listener skips its own emit; false (the common case) leaves the
   * add to flow through normally. Mirrors `enforcePinnedStart`'s revert exactly.
   */
  private enforceViaCap(): boolean {
    if (!this.directions || this.directions.waypoints.length <= DIRECTIONS_VIA_MAX) {
      return false;
    }

    this.reverting = true;
    try {
      void this.directions.setWaypoints(this.toLngLatPairs(this.vias));
    } finally {
      this.reverting = false;
    }

    // Say so. Everything above this line is invisible to the user: the dot never
    // appears, the line does not change, and no draft flows out, so an unannounced
    // decline reads as a click that simply missed.
    if (this.onViaCapRefused !== undefined) {
      notifyListeners([this.onViaCapRefused]);
    }

    return true;
  }

  /**
   * revertToAcceptedVias undoes an in-flight placement by re-seeding the SDK with
   * the last via set whose route was accepted. `vias` is reset alongside so the
   * engine's mirror does not keep describing the refused set, and the `reverting`
   * guard keeps the resulting `setwaypoints` event from re-entering the pinned
   * checks on the just-restored state, the same shape as enforceViaCap's revert.
   *
   * The re-seed fires its own routing round-trip, for vias the router has already
   * answered and the user accepted: a router that asks the user before it answers
   * asks nothing of a set it answered before (the studio's remembers them), and the
   * route the user kept repaints.
   */
  private revertToAcceptedVias(): void {
    if (!this.directions) {
      return;
    }

    this.vias = [...this.acceptedVias];
    this.reverting = true;
    try {
      void this.directions.setWaypoints(this.toLngLatPairs(this.acceptedVias));
    } finally {
      this.reverting = false;
    }
  }

  /**
   * emitFromSdk reads the SDK's current waypoints, mirrors them onto the engine's
   * via cache, and forwards them as a draft with the given programmatic flag. The
   * flag comes from the event that triggered it (false for an interactive
   * add/move/remove, true for a programmatic setwaypoints re-seed) so a restore's
   * setwaypoints event does not re-enter history while a user gesture does.
   *
   * Every draft it forwards is `settled`. The SDK reports a waypoint once per gesture: an add
   * on the click, a move when the drag lets go (it reports no frame while `refreshOnMove` is
   * off, as this engine leaves it), a re-seed in one call. So there is never a frame to report.
   */
  private emitFromSdk(programmatic: boolean): void {
    if (!this.directions) {
      return;
    }

    const vias = [...this.directions.waypoints];
    this.vias = vias;

    // The cached route is the latest routeFn response the engine resolved for
    // these vias; it rides the draft so the live elevation panel reads the same
    // elevation + analysis the SDK just painted. null when no route currently
    // resolves (a below-floor via count, a routeFn throw, a NoRoute result).
    const draft: SegmentDraft = { phase: "settled", programmatic, route: this.lastRoute, vias };
    notifyListeners([this.emitDraft], draft);
  }

  /**
   * attachRouteCursor shows "pointer" as an override while the pointer sits on the SDK's
   * sensitive routeline layer, through the shared {@link attachEditHoverCursor}, and the base
   * "+" append cross off it. So the cursor reads "pointer" on the routed line between two
   * existing points, where a click inserts a point, and "+" elsewhere, where a click adds the
   * next one. The override (not a fresh lock) keeps the base cross intact, the same
   * reconciliation the rest of the cursor system uses.
   *
   * The SDK's own `onMove` writes `canvas.style.cursor` directly on every move (clearing it over
   * empty map, overwriting it on the routeline); the map-level {@link attachCursorReassert}
   * re-pins the effective held cursor after it, the routeline override included.
   */
  private attachRouteCursor(): () => void {
    return attachEditHoverCursor({
      cursor: this.cursor,
      events: this.events,
      layers: [{ cursor: "pointer", kind: "fixed", layerId: "maplibre-gl-directions-routeline" }],
      map: this.map,
    });
  }

  /**
   * attachCursorReassert subscribes the shared map-level mousemove re-assert that
   * re-pins the EFFECTIVE held cursor (the routeline "pointer" override when one
   * is held, else the locked "+" cross) after the SDK's own global move handler
   * has run. The SDK's `onMove` writes `canvas.style.cursor` directly: over empty
   * map (the "add the next point" append state) it clears it to "", on the
   * routeline it overwrites it; one map-level listener counters both because
   * `reassert` re-pins whichever tier is held.
   *
   * It deliberately does NOT touch drag-pan: the SDK owns pan itself: it enables
   * panning over empty map (so a drag pans the map while editing, and a click
   * still adds the next point) and disables it only while dragging a waypoint or
   * the routed line (so that drag reshapes). Registering it LAST (after
   * `interactive = true` has attached the SDK's move handler) means MapLibre
   * dispatches us after the SDK, so our cursor re-pin wins; it detaches by
   * reference through the shared manager.
   */
  private attachCursorReassert(): () => void {
    return attachCursorReassert(this.events, this.cursor);
  }

  /** toLngLatPairs widens Position[] to the [number, number][] the SDK's setWaypoints expects, defaulting a missing axis to 0. */
  private toLngLatPairs(coordinates: Position[]): [number, number][] {
    return coordinates.map((coordinate) => [coordinate[0] ?? 0, coordinate[1] ?? 0]);
  }
}
