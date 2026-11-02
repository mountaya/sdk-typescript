/**
 * What the editing tooltip SAYS, for every authoring state a gesture can be in.
 *
 * Three families draw a cursor-following tooltip while an edit is armed (segment, waypoint,
 * zone), and each shows a different line depending on what the draft already holds and what the
 * cursor is over. Those choices are the studio's: whether a segment past the router's via
 * ceiling reads as a warning or a refusal, whether a waypoint with a draft says "move" or
 * "drop", whether a zone with a shape says "reshape" or "draw". A port writing its own tooltip
 * widget calls these and gets the same wording for the same state.
 *
 * The NODE is not here and could not be. `attachEditTooltip` in `@mountaya/studio-react` builds
 * a DOM element, measures it, writes it once per animation frame and paints it in Mantine's
 * palette variables: three things this package's `boundary.test.ts` refuses outright, and
 * rightly, since a Flutter port reuses none of it. What survives the boundary is the decision,
 * which is the half that has a right answer.
 *
 * Every function here is pure and takes its copy as an argument rather than reading a bundle,
 * so the high-frequency pointer path resolves a locale once and then writes text without
 * touching the i18n runtime per frame.
 */

import type { SegmentEditMode } from "@mountaya/elements/data";
import {
  DIRECTIONS_VIA_COUNTER_THRESHOLD,
  DIRECTIONS_VIA_MAX,
  SEGMENT_MIN_VIAS,
} from "@mountaya/elements/geo";

/**
 * EditTooltipTone is the tooltip's colour register. `info` is the ordinary
 * instructional blue; `warning` is the orange a routed draft turns once it nears
 * the router's via cap; `limit` is the red it turns at the cap itself. The tone is
 * read per frame alongside the text so a tooltip that is already open recolours the
 * moment the count crosses a boundary.
 */
export type EditTooltipTone = "info" | "limit" | "warning";

/**
 * SegmentEditTooltipTexts are the localized strings the segment editing
 * tooltip shows, captured once per locale so the high-frequency pointer-move
 * path writes text without touching the i18n runtime each frame. `viaCapCounter`
 * is a formatter rather than a string because its `{{count}}` changes with the
 * draft; the hook memoizes it by count so a locale's interpolation runs once per
 * distinct value, not once per frame.
 */
export interface SegmentEditTooltipTexts {
  addPoint: string;
  finishHint: string;
  reshape: string;
  viaCapCounter: (count: number) => string;
  viaCapReached: string;
}

/**
 * SegmentEditTooltipContent is what the tooltip renders for the current editing
 * context: the primary line, the secondary hint (null hides it), and the tone the
 * node paints.
 */
export interface SegmentEditTooltipContent {
  hint: string | null;
  primary: string;
  tone: EditTooltipTone;
}

/**
 * WaypointEditTooltipTexts are the localized strings the waypoint editing
 * tooltip shows. The four entries cover the four states the user can be in:
 * `point` mode before / after the first drop, and `poi-pick` mode with / without
 * a POI under the cursor. Captured once per locale for the same reason as
 * SegmentEditTooltipTexts.
 */
export interface WaypointEditTooltipTexts {
  clickAPoi: string;
  clickToCapture: string;
  clickToDrop: string;
  clickToMove: string;
}

/**
 * ZoneEditTooltipTexts are the localized strings the zone editing tooltip shows.
 * `draw` is the primary line cueing the draw gesture before a shape exists,
 * `reshape` is the primary line once a shape is on the map (drag its handles),
 * and `finishHint` is the shared Enter-to-finish / Esc-to-cancel secondary line.
 * Captured once per locale for the same reason as SegmentEditTooltipTexts: the
 * high-frequency pointer-move path writes text without touching the i18n runtime
 * each frame.
 */
export interface ZoneEditTooltipTexts {
  draw: string;
  finishHint: string;
  reshape: string;
}

/**
 * zoneEditTooltipText picks the primary tooltip line for the current zone
 * authoring context: "drag the handles to reshape the zone" once a shape exists
 * on the map (the area/line is drawn and its vertices are draggable), and "click
 * to draw the zone" while no shape has been started. The `hasShape` flag is the
 * draft-present signal the hook tracks from the draft-change stream. Pure so the
 * choice is unit-testable apart from the DOM.
 */
export const zoneEditTooltipText = (texts: ZoneEditTooltipTexts, hasShape: boolean): string => {
  if (hasShape) {
    return texts.reshape;
  }

  return texts.draw;
};

/**
 * segmentEditTooltipContent picks what the segment editing tooltip shows for the
 * current context. Below the counter threshold it teaches the gesture: "drag line
 * to add points and reshape" once the draft has a line to shape (≥ two handles, the
 * same state the "pointer" insert cursor cues over the line, so the copy reads
 * identically whether the pointer is over the line or off it), and "click to add
 * the next point" while the line is still being started, both with the Enter/Esc
 * hint underneath.
 *
 * A ROUTED draft past {@link DIRECTIONS_VIA_COUNTER_THRESHOLD} points swaps all of
 * that for a live "n / max points" readout ({@link DIRECTIONS_VIA_MAX}) in orange, and red
 * at the cap. Someone who has placed that many points knows how to draw a segment; what
 * they cannot see is how much room is left before the router stops accepting clicks, and
 * hitting that ceiling unwarned is what makes a segment look like it silently stopped
 * drawing. The hint drops with the instructions so the readout stays a single glanceable
 * line.
 *
 * Freehand drafts have no cap and never leave the instructional register.
 * Pure so the choice is unit-testable apart from the DOM.
 */
export const segmentEditTooltipContent = (
  texts: SegmentEditTooltipTexts,
  viaCount: number,
  mode: SegmentEditMode,
): SegmentEditTooltipContent => {
  if (mode === "directions" && viaCount >= DIRECTIONS_VIA_MAX) {
    return { hint: null, primary: texts.viaCapReached, tone: "limit" };
  }

  if (mode === "directions" && viaCount >= DIRECTIONS_VIA_COUNTER_THRESHOLD) {
    return { hint: null, primary: texts.viaCapCounter(viaCount), tone: "warning" };
  }

  return {
    hint: texts.finishHint,
    primary: viaCount >= SEGMENT_MIN_VIAS ? texts.reshape : texts.addPoint,
    tone: "info",
  };
};

/**
 * waypointEditTooltipText picks the primary tooltip line for the current
 * waypoint authoring context: in `point` mode the text switches between
 * "click to drop the waypoint" (no draft yet) and "click to move the
 * waypoint" (a draft is on the map); in `poi-pick` mode it switches between
 * "click a POI to capture it" (cursor on empty space) and "click to capture
 * this POI" (cursor over a POI feature). Pure so the choice is unit-testable
 * apart from the DOM.
 *
 * @param mode - The waypoint session's mode.
 * @param hasDraft - Whether a draft waypoint is on the map (`point` mode).
 * @param poiUnderCursor - Whether the cursor is over a POI feature (`poi-pick` mode).
 */
export const waypointEditTooltipText = (
  texts: WaypointEditTooltipTexts,
  mode: "point" | "poi-pick",
  hasDraft: boolean,
  poiUnderCursor: boolean,
): string => {
  if (mode === "point") {
    return hasDraft ? texts.clickToMove : texts.clickToDrop;
  }

  return poiUnderCursor ? texts.clickToCapture : texts.clickAPoi;
};
