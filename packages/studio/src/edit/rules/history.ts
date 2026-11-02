/**
 * The one cap every edit history is held to, and the append that applies it.
 *
 * An edit session keeps its undo steps in memory for as long as it is open, and a segment step
 * holds a whole routed segment beside its geometry. The stores record one step per gesture, so a
 * long session still grows with every gesture it takes, and the cap bounds it. The oldest step
 * is the one that goes: an undo walks back from the newest, and a session
 * {@link EDIT_HISTORY_LIMIT} gestures deep has stopped asking for its first.
 */

/**
 * EDIT_HISTORY_LIMIT is the most undo steps an edit session keeps: its history holds at most this
 * many steps behind the draft.
 */
export const EDIT_HISTORY_LIMIT = 100;

/**
 * appendHistoryStep returns the history with `step` appended as its newest entry, dropping the
 * oldest entries past {@link EDIT_HISTORY_LIMIT}. The history it is handed is never mutated, so a
 * store keeps its previous state intact.
 */
export const appendHistoryStep = <T>(history: readonly T[], step: T): T[] => {
  const next = [...history, step];

  return next.length > EDIT_HISTORY_LIMIT ? next.slice(next.length - EDIT_HISTORY_LIMIT) : next;
};
