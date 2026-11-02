/**
 * ChainSegment is the minimal shape these helpers read off one entry of an ordered segment chain: a
 * stable id. Structural rather than the full `ItinerarySegment` so a persisted segment, an
 * import-draft segment, and a hand-built fixture all satisfy it: the chain rules depend on order
 * and identity alone, never on geometry.
 */
export interface ChainSegment {
  id: string;
}

/**
 * ChainRunBounds are the inclusive chain indices a contiguous selection spans: `first` the index of
 * its head, `last` the index of its tail. A single-segment run has `first === last`. It is what a
 * range control reads to place its extend/shrink affordances at the two ends of the run.
 */
export interface ChainRunBounds {
  first: number;
  last: number;
}

/**
 * indexById maps each chain entry's id onto its position in the chain, so the run helpers resolve
 * an arbitrary id set in one pass instead of scanning the chain per id. The caller passes the chain
 * in order, and that order IS the position ordering the API assigns: every entry carries its own
 * `position`, assigned by the API, and the chain is read back ordered by it.
 */
const indexById = (segments: readonly ChainSegment[]): Map<string, number> => {
  const indices = new Map<string, number>();
  for (const [index, segment] of segments.entries()) {
    indices.set(segment.id, index);
  }

  return indices;
};

/**
 * runBoundsFrom resolves an id selection against a prebuilt index map and returns the
 * inclusive chain span it covers, or null when the selection is empty, carries an id the
 * chain does not hold, names an id twice, or leaves a hole. The ids need not be in chain
 * order.
 *
 * The contiguity rule is the span matching the count: `last - first + 1 === size`.
 * That single predicate is what both the group range and the duplication selection
 * are held to, and it is the same rule the API enforces. Trimming from the ends IS
 * contiguity, so it cannot be sidestepped by dropping interior entries one at a time
 * the way an "only an end may be dropped" rule can. A repeat is refused rather than
 * collapsed because the API refuses it too: both selections are `uniqueItems` on the wire.
 */
const runBoundsFrom = (
  indices: ReadonlyMap<string, number>,
  ids: Iterable<string>,
): ChainRunBounds | null => {
  const seen = new Set<string>();
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;

  for (const id of ids) {
    const index = indices.get(id);
    // An id the chain does not carry leaves the run undefined rather than silently
    // narrowing it: a stale id must fail the check, not pass it. A repeated one is a
    // selection the write refuses, so it fails the check for the same reason.
    if (index === undefined || seen.has(id)) {
      return null;
    }

    seen.add(id);
    first = Math.min(first, index);
    last = Math.max(last, index);
  }

  if (seen.size === 0) {
    return null;
  }

  return last - first + 1 === seen.size ? { first, last } : null;
};

/**
 * contiguousRunBounds returns the inclusive chain span the given ids cover when they
 * form one unbroken run, whatever their order, and null otherwise: an empty set, an id
 * absent from the chain, a repeated id, or a selection with a hole in it.
 *
 * It is the shared source of both the predicate and the geometry of a run: a
 * validator reads only whether it is null (see {@link isContiguousRun}), while a
 * range control reads `first`/`last` to anchor the controls that extend or shrink
 * the run by one entry at each end.
 */
export const contiguousRunBounds = (
  segments: readonly ChainSegment[],
  ids: Iterable<string>,
): ChainRunBounds | null => runBoundsFrom(indexById(segments), ids);

/**
 * isContiguousRun reports whether the given ids form one unbroken run of the chain.
 * An empty selection is not a run, and an id the chain lacks, or one named twice,
 * fails the check rather than being ignored.
 *
 * This is the client-side twin of the rule the API enforces on a group's members and
 * on a duplication's segment selection, so a surface can disable an impossible choice
 * instead of letting the write fail.
 */
export const isContiguousRun = (
  segments: readonly ChainSegment[],
  ids: Iterable<string>,
): boolean => contiguousRunBounds(segments, ids) !== null;

/**
 * toggleableSegmentIds returns every chain id whose toggle (dropping it when it is kept, adding it
 * when it is not) leaves the kept set a NON-EMPTY contiguous run. It is the one rule behind both a
 * duplication dialog's checkboxes and a group range control's extend/shrink affordances, so neither
 * surface re-derives it.
 *
 * Three consequences fall out of the single predicate, and they are the whole point: only the two
 * ends of a run may be dropped (dropping an interior entry would leave a hole); only the entries
 * immediately outside the run may be added back (adding a detached one would leave a hole); and the
 * last remaining entry may not be dropped, because an empty selection is not a run.
 *
 * The kept set is expected to already be contiguous (every surface driving it can only reach
 * contiguous states), and when it IS, those three consequences ARE the answer: run the head and the
 * tail, plus the entry either side of the run. That is resolved directly from
 * {@link contiguousRunBounds}, in one pass over the ids rather than one simulated toggle per chain
 * entry, because the surfaces that drive this re-run it on every checkbox tick and every
 * extend/shrink click.
 *
 * The function stays total for any input all the same. An empty selection offers the whole chain
 * (every toggle from nothing yields a one-entry run), and a kept set that is NOT a run (a hole in
 * it, or an id the chain does not carry) falls back to simulating each toggle against the same
 * predicate rather than assuming a shape. Both the fast path and the fallback answer with the same
 * set; the fallback is what makes that provable for inputs no surface can produce.
 *
 * The kept ids are read as given, by the rule {@link contiguousRunBounds} holds a run to: an id
 * named twice is never collapsed, so a selection that repeats one is no run. Dropping an id drops
 * every mention of it, which makes dropping the repeated id the one toggle that can leave a run.
 */
export const toggleableSegmentIds = (
  segments: readonly ChainSegment[],
  keptIds: Iterable<string>,
): Set<string> => {
  const indices = indexById(segments);
  const keptList = [...keptIds];
  const kept = new Set(keptList);
  const toggleable = new Set<string>();

  // Nothing kept: each toggle seeds a one-entry run, which is contiguous, so a surface
  // starting from an empty selection can begin anywhere.
  if (kept.size === 0) {
    for (const segment of segments) {
      toggleable.add(segment.id);
    }

    return toggleable;
  }

  // The ids as given and not the set of them, so a repeat reads as it does to the run rule.
  const bounds = runBoundsFrom(indices, keptList);
  if (bounds !== null) {
    const head = segments[bounds.first];
    const tail = segments[bounds.last];

    // Dropping an end leaves a shorter run, unless the run is a single entry, whose removal empties
    // the selection, and an empty selection is not a run.
    if (head && tail && bounds.last > bounds.first) {
      toggleable.add(head.id);
      toggleable.add(tail.id);
    }

    // Adding the entry immediately outside either end extends the run by one; anything
    // beyond them would leave a hole. An index off either end of the chain reads as
    // undefined, which is the whole bound check.
    const above = bounds.first > 0 ? segments[bounds.first - 1] : undefined;
    const below = segments[bounds.last + 1];
    if (above) {
      toggleable.add(above.id);
    }

    if (below) {
      toggleable.add(below.id);
    }

    return toggleable;
  }

  // The kept set is not a run. No end and no neighbour is defined, so the answer is whatever the
  // predicate itself says, simulated toggle by toggle.
  for (const segment of segments) {
    const candidate = kept.has(segment.id)
      ? keptList.filter((id) => id !== segment.id)
      : [...keptList, segment.id];

    if (runBoundsFrom(indices, candidate) !== null) {
      toggleable.add(segment.id);
    }
  }

  return toggleable;
};
