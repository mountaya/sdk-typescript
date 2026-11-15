import type { Geometry, Position } from "geojson";

/**
 * draftPositionCount reads how many handle coordinates a stored segment draft carries. The store
 * edit session holds the draft as a single-leaf GeometryCollection (a MultiPoint of vias in
 * directions mode, a LineString in linestring mode, both exposing `coordinates: Position[]`), so
 * the count is that leaf's coordinate length.
 *
 * It is the render-time signal a Save reads to disable a commit below {@link SEGMENT_MIN_VIAS}. It
 * lives here rather than beside whatever builds the draft because a footer has to read it without
 * pulling in a renderer.
 *
 * Anything unexpected (a non-collection geometry, an empty collection, or a leaf that is neither a
 * MultiPoint nor a LineString) yields 0 so the Save stays disabled rather than committing an
 * unroutable draft.
 */
export const draftPositionCount = (geometry: Geometry): number => {
  const leaf = geometry.type === "GeometryCollection" ? geometry.geometries[0] : geometry;
  if (leaf && (leaf.type === "MultiPoint" || leaf.type === "LineString")) {
    return leaf.coordinates.length;
  }

  return 0;
};

/**
 * draftCoordinates extracts the editable handle coordinates from a stored draft geometry: the vias
 * of a directions draft's MultiPoint or the vertices of a linestring draft's LineString, flattening
 * the GeometryCollection. A null or empty draft yields an empty list (the handles clear). It is the
 * inverse of the wrap that builds a draft, reading the leaf a draft restore must apply again.
 */
export const draftCoordinates = (draft: Geometry | null): Position[] => {
  if (!draft) {
    return [];
  }

  const leaves = draft.type === "GeometryCollection" ? draft.geometries : [draft];
  for (const leaf of leaves) {
    if (leaf.type === "MultiPoint" || leaf.type === "LineString") {
      return leaf.coordinates;
    }
  }

  return [];
};

/**
 * segmentDraftHandles answers the handles a segment session shows: its draft's, or the seed it
 * opened with while it holds no draft, which is every moment before the first change and after
 * an undo back to the start.
 */
export const segmentDraftHandles = (
  draft: Geometry | null,
  seedVias: readonly (readonly number[])[],
): readonly (readonly number[])[] => (draft === null ? seedVias : draftCoordinates(draft));

/** sameHandles is whether two handle lists name the same points, in the same order. */
export const sameHandles = (
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[],
): boolean =>
  a.length === b.length &&
  a.every((handle, index) => {
    const other = b[index];

    return other !== undefined && handle[0] === other[0] && handle[1] === other[1];
  });

/**
 * SegmentDraftBaseline is what a segment session's change is measured against: the handles it
 * shows, read off its draft and its seed, and the handles leaving would not lose.
 */
interface SegmentDraftBaseline {
  readonly draft: Geometry | null;
  readonly savedVias: readonly (readonly number[])[];
  readonly seedVias: readonly (readonly number[])[];
}

/**
 * isSegmentDraftDirty is whether a segment session holds a change leaving would lose: the handles
 * it shows differ from the ones saved.
 *
 * A session nobody touched holds no draft and shows its seed, which is what it saved, so it reads
 * clean. So does one whose handle was dragged away and back, and one undone back to its start,
 * since handles are compared by the points they name. A co-pilot's proposal is saved as nothing,
 * so it reads as a change until it is saved or dropped. No session holds no change.
 */
export const isSegmentDraftDirty = (session: SegmentDraftBaseline | null): boolean =>
  session !== null &&
  !sameHandles(segmentDraftHandles(session.draft, session.seedVias), session.savedVias);
