/**
 * The parts of the viewer seam every binding shares: the viewer a surface reads when no host
 * supplied one, and the comparison an object-valued reading of the seam is held to.
 *
 * Beside `viewer.ts`, which declares the seam, because a binding in any framework needs both to
 * read it: `inertViewer` is what a surface outside a studio answers with, and
 * {@link sameViewerValues} is what lets a reading keep its identity while its values hold.
 */

import { createStaticViewer, type StudioViewer } from "./viewer.js";

/**
 * sameViewerValues reports whether two readings of the viewer seam hold the same values: two
 * `ViewerPreferences`, or two sets of units resolved from them. It compares each key of either
 * object with `!==`, so it is exact for the flat shapes the seam carries and for nothing nested.
 *
 * A binding needs it to hold a reading by identity. A store binding compares snapshots by
 * identity, and `ViewerPreferences` is sparse: a host binds it by assembling the fields its own
 * profile carries, which is a fresh literal per call. Read as it comes, such a snapshot differs
 * from itself on every check and the surface never settles. A binding keeps the previous object
 * while this answers true, and takes the new one otherwise.
 *
 * It walks the keys rather than naming them, so it cannot fall behind the shape. A written field
 * list misses the member added after it, and the symptom is no type error and no crash: the
 * snapshot compares equal, the re-render is skipped, and the control that changed the preference
 * appears to do nothing until another preference changes. The walk is over the union of both
 * objects' keys, so a field going from set to absent counts as a change.
 */
export const sameViewerValues = <T extends object>(a: T, b: T): boolean => {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    // Read by name off each object: the keys are the objects' own, so no cast names a member.
    if (Reflect.get(a, key) !== Reflect.get(b, key)) {
      return false;
    }
  }

  return true;
};

/**
 * inertViewer is the viewer a surface reads when no host supplied one: no user, no entitlement,
 * no ceiling and no preferences, with a `setPreferences` that keeps nothing and a `subscribe`
 * that never calls back. It answers what {@link createStaticViewer} answers with no overrides.
 *
 * One constant rather than a viewer built at each call site, because a binding subscribes to the
 * `subscribe` it is handed: a fresh object per render would resubscribe on every one. A host
 * that has a viewer to describe builds its own with `createStaticViewer` or `createMemoryViewer`.
 */
export const inertViewer: StudioViewer = /*#__PURE__*/ createStaticViewer();
