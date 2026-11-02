import { Box, Collapse } from "@mantine/core";
import { type ReactNode, type PointerEvent as ReactPointerEvent, useCallback, useRef } from "react";

import { type ProfileSheetSnap, selectProfileSheetSnap } from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useCompactLayout } from "../../primitives/hooks/useCompactLayout.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/**
 * SNAP_ORDER is the sheet's snap points from smallest to largest. The tap-to-cycle
 * walks it forwards and wraps, and a drag steps one place along it, so the two
 * gestures agree on what "the next size up" means.
 */
const SNAP_ORDER: readonly ProfileSheetSnap[] = ["peek", "half", "full"];

/**
 * DRAG_SNAP_THRESHOLD_PX is how far the finger must travel before a release
 * changes the snap. Below it the gesture reads as a tap and cycles instead, so a
 * user who means to tap the handle is never punished for a few pixels of jitter.
 */
const DRAG_SNAP_THRESHOLD_PX = 24;

/**
 * DRAG_MAX_OFFSET_PX bounds the live translate the sheet follows the finger by. It
 * is feedback, not a resize: the sheet nudges to acknowledge the gesture and then
 * settles onto a snap, so it never needs to track the full travel.
 */
const DRAG_MAX_OFFSET_PX = 48;

/**
 * stepSnap returns the snap one place along {@link SNAP_ORDER} in `direction`,
 * clamped at both ends: a drag past `full` stays `full` rather than wrapping,
 * because a wrap mid-gesture reads as the sheet slamming shut.
 */
const stepSnap = (snap: ProfileSheetSnap, direction: 1 | -1): ProfileSheetSnap => {
  const next = SNAP_ORDER.indexOf(snap) + direction;

  return SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, Math.max(0, next))] ?? snap;
};

/**
 * cycleSnap returns the next snap up, wrapping `full` back to `peek`. It is the
 * TAP behaviour (and the keyboard one), where a wrap is what the user wants: a
 * single repeated activation walks the whole range without needing two directions.
 */
const cycleSnap = (snap: ProfileSheetSnap): ProfileSheetSnap =>
  SNAP_ORDER[(SNAP_ORDER.indexOf(snap) + 1) % SNAP_ORDER.length] ?? snap;

/**
 * ItineraryProfileSheetProps wrap the docked profile. `expanded` is the desktop
 * visibility the height-aware resolver drives (the profile collapses out of an
 * open floating panel's way); it is ignored on a compact viewport, where the snap
 * is the user's to choose and the sheet must never disappear on its own.
 */
interface ItineraryProfileSheetProps {
  children: ReactNode;
  expanded: boolean;
}

/**
 * ItineraryProfileSheet is the docked elevation profile's container, in the two forms the
 * two layouts need.
 *
 * On a desktop layout it is a Collapse the height-aware resolver opens and closes, sliding
 * the profile out of an open floating panel's way in one vertical motion.
 *
 * On a compact viewport it is a bottom sheet with a drag handle, because a phone has no
 * hover: the desktop profile reveals its analysis bars on pointer-enter and scrubs its
 * readout on pointer-move, neither of which a touch device performs, so two of the
 * profile's features would be unreachable. The snap point replaces the hover as the
 * reveal, and (unlike the height resolver) it belongs to the user: `peek` keeps the key
 * figures with the map almost fully visible, `half` adds the chart, `full` adds the
 * analysis. Nothing auto-hides.
 *
 * Both gestures reach every snap. A drag steps one place in its direction, with
 * the sheet following the finger through a CSS custom property written on a REF
 * (no React state per frame, so the gesture costs no re-render). A tap (or Enter on
 * the handle, which is a real button) cycles forward and wraps, so the range is
 * reachable without a pointer at all. Both settle through the bus, the single
 * mutation surface.
 *
 * The handle goes inert while an agent run drives the workspace: the snap is stored
 * state the run reads, and a disabled button takes neither the tap nor the drag, so
 * both gestures stop at once. The profile itself stays visible throughout.
 */
export const ItineraryProfileSheet = ({ children, expanded }: ItineraryProfileSheetProps) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const compact = useCompactLayout();
  const snap = useUiStore(selectProfileSheetSnap);
  const agentDriving = useAgentDriving();

  const sheetRef = useRef<HTMLDivElement>(null);
  // The gesture's start position and whether it has passed the tap threshold. Both
  // live in a ref: they change on every pointermove and no render reads them.
  const dragRef = useRef<{ moved: boolean; startY: number } | null>(null);

  const applySnap = useCallback(
    (next: ProfileSheetSnap) => {
      void dispatch("studio.itinerary.profile.sheet.set", { snap: next });
    },
    [dispatch],
  );

  /** setDragOffset writes the live finger offset straight to the DOM, bypassing React. */
  const setDragOffset = useCallback((offset: number | null) => {
    const sheet = sheetRef.current;
    if (!sheet) {
      return;
    }

    if (offset === null) {
      sheet.style.removeProperty("--mtya-sheet-drag");
      delete sheet.dataset.dragging;

      return;
    }

    sheet.style.setProperty("--mtya-sheet-drag", `${offset}px`);
    sheet.dataset.dragging = "true";
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    // Capture so the gesture keeps reporting once the finger leaves the handle: a
    // drag upward travels off the button almost immediately. Guarded because pointer
    // capture is not universal (a render-free test environment has no implementation),
    // and losing the capture only costs precision, never the gesture.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { moved: false, startY: event.clientY };
  }, []);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag) {
        return;
      }

      const dy = event.clientY - drag.startY;
      if (Math.abs(dy) > DRAG_SNAP_THRESHOLD_PX) {
        drag.moved = true;
      }

      setDragOffset(Math.max(-DRAG_MAX_OFFSET_PX, Math.min(DRAG_MAX_OFFSET_PX, dy)));
    },
    [setDragOffset],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragOffset(null);
      if (!drag) {
        return;
      }

      // Below the threshold the gesture is a tap: cycle forward so a repeated tap
      // walks the whole range. Past it, step one snap in the drag's direction:
      // dragging UP opens the sheet, which is the direction it grows.
      if (!drag.moved) {
        applySnap(cycleSnap(snap));

        return;
      }

      applySnap(stepSnap(snap, event.clientY < drag.startY ? 1 : -1));
    },
    [applySnap, setDragOffset, snap],
  );

  // A cancelled press (a system gesture, palm rejection, a dialog taking the pointer) is no tap
  // and no drag the reader finished: the gesture ends and the sheet stays at its snap.
  const onPointerCancel = useCallback(() => {
    dragRef.current = null;
    setDragOffset(null);
  }, [setDragOffset]);

  // The desktop dock: the height-aware resolver opens and closes it.
  if (!compact) {
    return (
      <Collapse expanded={expanded} keepMounted={false}>
        {children}
      </Collapse>
    );
  }

  return (
    <Box className={"mtya-elevation-sheet-sheet"} ref={sheetRef}>
      <button
        aria-label={words.profile.sheet.handle}
        className={"mtya-elevation-sheet-handle"}
        disabled={agentDriving}
        // A KEYBOARD activation (Enter/Space) fires click with no pointer behind
        // it (detail 0) and is the only click this handles: a real tap already
        // settled through onPointerUp, and acting on both would cycle twice.
        onClick={(event) => {
          if (event.detail === 0) {
            applySnap(cycleSnap(snap));
          }
        }}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        type="button"
      >
        <Box className={"mtya-elevation-sheet-grip"} />
      </button>
      {children}
    </Box>
  );
};
