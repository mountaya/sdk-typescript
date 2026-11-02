import type { ItinerarySelection } from "../../itinerary/stores/itinerary.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * StudioStateFingerprint is the model's world model reduced to the handful of
 * scalars a mutation can move: which itinerary is open and how much is in it,
 * what is selected, what is armed for editing, and which overlay is on.
 *
 * It is deliberately flat and scalar. A delta is compared field by field and read
 * by a model mid-run, so a nested value would either compare by reference (and
 * report a change that did not happen) or need a deep compare on every dispatch.
 * Geometry is absent for the same reason it is absent from the snapshot: it is
 * large, it changes constantly, and the model is not meant to reason over raw
 * coordinates.
 *
 * Every field is derived from the same store reads {@link buildStudioSnapshot}
 * uses, minus its one async call, so a fingerprint costs nothing at dispatch time.
 */
export interface StudioStateFingerprint {
  /** Slug of the active overlay, or null when none is on. */
  activeOverlay: string | null;
  /** Id of the resource armed for editing, or null when nothing is. */
  editingId: string | null;
  /** What kind of edit is armed, or null when none is. */
  editingKind: StudioEditingKind | null;
  /** Id of the open itinerary, or null when none is open. */
  itineraryId: string | null;
  /** Name of the open itinerary, or null when none is open. */
  itineraryName: string | null;
  /** Id of the current selection, or null when nothing is selected. */
  selectionId: string | null;
  /** What kind of thing is selected, or null when nothing is. */
  selectionKind: ItinerarySelection["kind"] | null;
  /** How many segments the open itinerary has. */
  segmentCount: number;
  /** How many waypoints the open itinerary has. */
  waypointCount: number;
}

/** StudioEditingKind is the kind of entity an armed edit session reshapes. */
type StudioEditingKind = "segment" | "waypoint" | "zone";

/**
 * StudioStateDelta is the subset of a fingerprint that a tool call actually
 * moved. Absent fields did not change, so a model reading one learns exactly what
 * its call did without being re-told the state it already had.
 */
type StudioStateDelta = Partial<StudioStateFingerprint>;

/**
 * editingOf reads the armed edit session as an (id, kind) pair. The three session
 * slices are mutually exclusive by store invariant, so the first one set is the
 * answer.
 */
const editingOf = (
  ui: ReturnType<StudioToolContext["ui"]["getState"]>,
): [string | null, StudioEditingKind | null] => {
  if (ui.segmentEditSession) {
    return [ui.segmentEditSession.segmentId ?? null, "segment"];
  }
  if (ui.waypointEditSession) {
    return [ui.waypointEditSession.waypointId ?? null, "waypoint"];
  }
  if (ui.zoneEditSession) {
    return [ui.zoneEditSession.zoneId ?? null, "zone"];
  }

  return [null, null];
};

/**
 * captureStudioState reads the current fingerprint off the live stores.
 *
 * Synchronous by requirement, not by convenience: it is taken immediately before
 * and immediately after a tool runs, and an await between the two would let an
 * unrelated update land in the gap and be reported as this tool's doing.
 */
export const captureStudioState = (ctx: StudioToolContext): StudioStateFingerprint => {
  const ui = ctx.ui.getState();
  const itinerary = ui.activeItinerary;
  const [editingId, editingKind] = editingOf(ui);

  return {
    activeOverlay: ui.activeOverlay ?? null,
    editingId,
    editingKind,
    itineraryId: itinerary?.id ?? null,
    itineraryName: itinerary?.name ?? null,
    segmentCount: itinerary?.segments.length ?? 0,
    selectionId: ui.selection?.id ?? null,
    selectionKind: ui.selection?.kind ?? null,
    waypointCount: itinerary?.waypoints.length ?? 0,
  };
};

/**
 * diffStudioState returns what moved between two fingerprints, or undefined when
 * nothing did.
 *
 * Returning undefined for "no change" is what keeps this free on the overwhelming
 * majority of calls: a read tool cannot move any of these fields, so it never
 * carries a delta and never pays for one. That is a property of what the tool did
 * rather than of how it was labelled, so it stays correct for a tool with no
 * playbook entry and for one whose entry is wrong.
 */
export const diffStudioState = (
  before: StudioStateFingerprint,
  after: StudioStateFingerprint,
): StudioStateDelta | undefined => {
  const delta: StudioStateDelta = {};
  let changed = false;

  // `Object.keys` answers strings. A fingerprint is a closed object `captureStudioState` builds
  // with exactly the interface's members, so each key it holds is one of them.
  for (const key of Object.keys(after) as Array<keyof StudioStateFingerprint>) {
    if (before[key] !== after[key]) {
      // The union of the field types is wider than any single field, so the
      // assignment is made per key rather than through the index signature.
      Object.assign(delta, { [key]: after[key] });
      changed = true;
    }
  }

  return changed ? delta : undefined;
};
