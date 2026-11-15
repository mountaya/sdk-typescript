import type { WaypointDraft } from "../stores/waypointEdit.js";

/**
 * WaypointDraftBaseline is what a waypoint session's change is measured against: the draft it
 * shows, and the one leaving would not lose, or null when nothing it shows is saved.
 */
interface WaypointDraftBaseline {
  readonly draft: WaypointDraft;
  readonly savedDraft: WaypointDraft | null;
}

/** samePoint is whether two optional coordinates name the same point, or both none. */
const samePoint = (
  a: readonly [number, number] | null,
  b: readonly [number, number] | null,
): boolean => (a === null || b === null ? a === b : a[0] === b[0] && a[1] === b[1]);

/**
 * isWaypointDraftDirty is whether a waypoint session holds a change leaving would lose: its draft
 * names another point, name, icon, colour or captured place than the one saved.
 *
 * A session nobody touched reads clean: an edit of a saved waypoint shows what is saved, and a
 * create shows the nothing it opened with, unplaced or seeded where the reader asked for it. So
 * does one undone back to its start, since drafts are compared by what they hold. A co-pilot's
 * proposal is saved as nothing, so it reads as a change until it is saved or dropped. No session
 * holds no change.
 */
export const isWaypointDraftDirty = (session: WaypointDraftBaseline | null): boolean => {
  if (session === null) {
    return false;
  }

  const { draft, savedDraft } = session;
  if (savedDraft === null) {
    return true;
  }

  return (
    draft.color !== savedDraft.color ||
    draft.icon !== savedDraft.icon ||
    draft.name !== savedDraft.name ||
    !samePoint(draft.lngLat, savedDraft.lngLat) ||
    draft.poiSeed?.sourceFeatureId !== savedDraft.poiSeed?.sourceFeatureId
  );
};
