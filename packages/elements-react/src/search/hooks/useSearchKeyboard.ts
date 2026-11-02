import { type KeyboardEvent, useCallback, useLayoutEffect, useRef, useState } from "react";

import type { SearchRow } from "@mountaya/elements/search";

/**
 * The options of {@link useSearchKeyboard}: the rows on screen, the highlight the caller owns, and
 * what Enter and Escape do.
 */
export interface UseSearchKeyboardOptions {
  /** The rows currently on screen, flattened in render order. The cursor moves over these. */
  readonly rows: readonly SearchRow[];
  /**
   * Where the caller draws the highlight: a position in `rows`, or `-1` for no row.
   *
   * An index the caller sets itself (a reset when the query changes, a row under a pointer) puts
   * the cursor on the row at that position. From then on the cursor is held on that row, by its
   * `id`, and this index is how the caller is told where the row is.
   */
  readonly selectedIndex: number;
  /**
   * Reports where the highlight belongs. The caller owns the index and renders the highlight.
   *
   * Called for a key that moves the cursor, and when `rows` changes under it: with the new
   * position of the cursor's row, or with `-1` once that row has left the list. The second kind
   * is reported before the browser paints, so no frame shows the highlight on another row.
   */
  readonly onSelectedIndexChange: (index: number) => void;
  /** Commits the row under the cursor: the pick, not the movement that reached it. */
  readonly onSelect: (row: SearchRow) => void;
  /** Escape. Whether that clears the query or only closes the list is the caller's choice. */
  readonly onClear: () => void;
}

/**
 * What {@link useSearchKeyboard} answers: the handler the input's `onKeyDown` takes, and how many
 * rows the cursor can reach.
 */
export interface UseSearchKeyboardResult {
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** How many rows the cursor can reach, for a caller rendering the highlight. */
  readonly rowCount: number;
}

/** The row a cursor is on, and the position the caller was drawing it at when it was put there. */
interface CursorAnchor {
  /** The row's id, or `undefined` for a cursor on no row. */
  readonly id: string | undefined;
  readonly index: number;
}

/** The anchor of a cursor placed by position: the row at `index`, or no row. */
const anchorAt = (rows: readonly SearchRow[], index: number): CursorAnchor => ({
  id: rows[index]?.id,
  index,
});

/**
 * useSearchKeyboard owns ↑/↓/Enter/Escape over the rows a search is showing.
 *
 * The cursor is scoped to what is VISIBLE, not to everything the search found: a user filtered to
 * zones moves through zones. Arrow keys are inert while a round is in flight, because there is
 * nothing yet to move through, and that falls out of the row list being empty rather than needing a
 * state of its own.
 *
 * **The cursor is on a row, never on a position.** A search paints each branch as it lands and
 * refreshes as the map moves, so the list re-flows under the cursor. The hook holds the `id` of the
 * row the cursor was put on: when that row moves, the highlight is reported at its new position,
 * and when it leaves the list the cursor is cleared. A cleared cursor holds no row, so a later list
 * that has the row again starts with none lit. Enter therefore picks the row the reader arrowed to,
 * or nothing.
 *
 * **Enter never activates implicitly.** No row is selected until the user arrows into the list, so
 * a bare Enter on a half-typed query submits nothing. The alternative (Enter takes the first
 * result) moves the map somewhere the user never looked at, and the only way back is undo, which a
 * map does not have.
 *
 * **A key pressed while an input method composes is the input method's.** The arrows that walk its
 * candidates and the Enter that commits one reach neither the cursor nor a row.
 */
export const useSearchKeyboard = ({
  onClear,
  onSelect,
  onSelectedIndexChange,
  rows,
  selectedIndex,
}: UseSearchKeyboardOptions): UseSearchKeyboardResult => {
  const rowCount = rows.length;

  const [anchor, setAnchor] = useState<CursorAnchor>(() => anchorAt(rows, selectedIndex));
  // What this hook last asked the caller to draw, until the next commit. An index that arrives
  // equal to it is the caller answering, so the cursor keeps the row it was asked for even when
  // the list moved again between the ask and the answer.
  const asked = useRef<CursorAnchor | null>(null);

  // The index moved since the anchor was taken: by the caller's answer to this hook, or by the
  // caller placing it. A placement names the row now at that position.
  let held = anchor;
  if (anchor.index !== selectedIndex) {
    held = asked.current?.index === selectedIndex ? asked.current : anchorAt(rows, selectedIndex);
    setAnchor(held);
  }

  // Where the cursor's row is in the list as it stands, or -1 when the cursor is on no row.
  const heldId = held.id;
  const cursor = heldId === undefined ? -1 : rows.findIndex((row) => row.id === heldId);

  // No dependency list: an ask is spent at the commit after it, whatever that commit carried.
  useLayoutEffect(() => {
    asked.current = null;
    if (cursor !== selectedIndex) {
      // A row that left takes the hold with it: asked for with its id kept, the cursor would be
      // back on the row, with no key pressed, in the first later list to hold that id.
      asked.current = { id: cursor === -1 ? undefined : heldId, index: cursor };
      onSelectedIndexChange(cursor);
    }
  });

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      // 229 is what a browser reports for a key the input method took, where it sets no flag.
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        onClear();

        return;
      }

      if (rowCount === 0) {
        return;
      }

      const move = (next: number) => {
        event.preventDefault();
        asked.current = anchorAt(rows, next);
        onSelectedIndexChange(next);
      };

      if (event.key === "ArrowDown") {
        move(Math.min(rowCount - 1, cursor + 1));

        return;
      }

      if (event.key === "ArrowUp") {
        move(Math.max(0, cursor - 1));

        return;
      }

      if (event.key === "Enter") {
        const target = rows[cursor];

        if (target !== undefined) {
          event.preventDefault();
          onSelect(target);
        }
      }
    },
    [cursor, onClear, onSelect, onSelectedIndexChange, rowCount, rows],
  );

  return { onKeyDown, rowCount };
};
