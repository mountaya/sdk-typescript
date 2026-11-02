import { notifyListeners } from "../../rules/listeners.js";
import type { PointPickChange } from "../rules/contract.js";
import type { MapLockGuard } from "./mapLockGuard.js";

/**
 * MapClickSeam is the minimal interface the point-pick engine reaches for on
 * the client: subscribing to unscoped map clicks. It is the platform-neutral
 * click helper MapClient already exposes, so the engine works against any implementation
 * that satisfies this shape; in production it is passed the live
 * MapLibreClient. It is the click half of the waypoint family's MapClickQuery:
 * the point-pick engine needs no pointer-move signal and no POI query, so it
 * takes only this one seam.
 */
interface MapClickSeam {
  onMapClick: (cb: (lngLat: [number, number]) => void) => () => void;
}

/**
 * EmitPointPickChange is the sink the engine pushes a captured coordinate into
 * on each click; the client broadcasts it to every onPointPickChange
 * subscriber. Held as a callback (not a direct subscriber set) so the engine
 * stays render-free and platform-neutral: it knows only how to capture a
 * click, not how the client fans the change out.
 */
type EmitPointPickChange = (change: PointPickChange) => void;

/**
 * PointPickEngine implements the generic "click the map to pick a coordinate"
 * primitive the client builds for a point-pick session. It renders nothing of
 * its own (no marker, no source, no layer: the start/end pins paint through
 * the shared itinerary preview overlay); it only subscribes to unscoped map
 * clicks and emits the clicked coordinate through the supplied sink.
 *
 * While armed it refuses a base-map switch through the shared MapLockGuard so a
 * terrain swap mid-pick cannot interrupt the capture; the lock is released on
 * dispose. Drag-pan stays enabled (the guard never touches pan) so the user can
 * roam the map to the target before clicking, the same stance the waypoint family
 * takes. The engine's only external listener is the click subscription it opened
 * on construction; dispose detaches it and releases the lock. It owns no rendered
 * scene, so a base-map switch needs no replay from it.
 *
 * The pick `target` (a route endpoint, or the point a segment is split at) is
 * NOT this engine's concern: the client carries it on the begin call for
 * symmetry/telemetry, and the cursor + tooltip the user sees are mounted
 * app-side by the shared edit-engine driver. This engine is purely click-capture
 * + the base-map-switch block, so every surface that captures a coordinate gets
 * the same capture and the same terrain-swap block without a branch here.
 */
export class PointPickEngine {
  private readonly detachClick: () => void;

  constructor(
    emitChange: EmitPointPickChange,
    seam: MapClickSeam,
    private readonly lock: MapLockGuard,
  ) {
    // Block a base-map switch for the duration of the pick so a terrain swap
    // cannot interrupt the capture. Drag-pan stays enabled (a point pick lets the
    // user roam the map to the target before clicking) and the guard never
    // touches pan, so the roam is unimpeded. Released on dispose.
    this.lock.acquire("point-pick");

    // Each click emits the clicked coordinate through the sink; the client fans
    // it out to every onPointPickChange subscriber. A click off any feature
    // still emits: the engine captures a raw coordinate, not a feature hit, so
    // there is no "miss" to drop.
    this.detachClick = seam.onMapClick((lngLat) => {
      notifyListeners([emitChange], { lngLat });
    });
  }

  /**
   * dispose detaches the click subscription and releases the base-map-switch
   * block. Idempotent in effect: the click seam's unsubscribe and the guard's
   * release both tolerate a repeat call, so a defensive double-dispose lands the
   * lock down and leaves no listener attached. The engine owns no rendered
   * source or layer, so there is nothing on the style to tear down: a teardown
   * is purely the listener detach plus the lock release.
   */
  dispose(): void {
    this.detachClick();
    this.lock.release("point-pick");
  }
}
