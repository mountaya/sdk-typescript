/**
 * MapLockHolder names who holds the base-map-switch block: an edit family, or a point pick.
 *
 * At most one edit of a family is armed at a time, so the family is the holder: an edit re-armed
 * on another target holds through the same name, and two families armed side by side (a point
 * pick over an open segment edit) hold through two.
 */
export type MapLockHolder = "boundary" | "point-pick" | "segment" | "waypoint" | "zone";

/**
 * MapLockGuard owns the base-map-switch block an authoring edit holds over the
 * map, so every edit raises and lowers it through one place rather than each
 * begin/end method toggling a flag inline.
 *
 * The block is what setBaseTerrain reads (via isLocked) to refuse a terrain
 * swap mid-edit, so setStyle cannot wipe the editable feature out from under the
 * user. Every edit family (segment, waypoint, zone, boundary, point pick) raises it.
 *
 * It stands while any holder holds it. Each holder acquires and releases under its own
 * {@link MapLockHolder}, so a point pick that ends beside an open edit lets go of its own hold
 * and lifts nothing of the edit's.
 *
 * Drag-pan is deliberately NOT a guard concern: each edit engine owns pan itself.
 * The directions SDK and the TerraDraw adapter disable pan only while dragging
 * their own handles (a waypoint, a vertex, a midpoint) and leave it enabled over
 * empty map, so a drag over empty map pans while editing and a click adds/places
 * a point. Forcing pan off at the lock level would fight that and strand the user
 * unable to pan, so the guard holds only the base-map-switch block.
 *
 * acquire is idempotent per holder: a second acquire by a holder that already holds keeps one
 * hold, so an edit re-armed on an unchanged session never churns the lock. release lets go of
 * that holder's hold alone and is safe to call when it holds nothing.
 */
export class MapLockGuard {
  // Who holds the block between an acquire and a release: setBaseTerrain reads whether anyone
  // does (via isLocked) to refuse a base-map switch while an edit is active. Plain guard state:
  // adding or removing a holder touches nothing on the map.
  private readonly holders = new Set<MapLockHolder>();

  /**
   * acquire raises the base-map-switch block for one holder, for the duration of its edit. Safe
   * to call when that holder already holds: it holds once, so an edit re-armed on an unchanged
   * session does not churn the lock.
   *
   * @param holder Who holds the block: the edit family that is arming, or `point-pick`.
   */
  acquire(holder: MapLockHolder): void {
    this.holders.add(holder);
  }

  /**
   * release lets go of one holder's hold on the base-map-switch block. The block stands while
   * another holder holds it. Safe to call when the holder holds nothing (a defensive end*Edit
   * with no active engine), so an end call always leaves its own hold down.
   *
   * @param holder Who lets go: the name the hold was acquired under.
   */
  release(holder: MapLockHolder): void {
    this.holders.delete(holder);
  }

  /** isLocked reports whether any holder holds the base-map-switch block, so setBaseTerrain can refuse a switch mid-edit. */
  isLocked(): boolean {
    return this.holders.size > 0;
  }
}
