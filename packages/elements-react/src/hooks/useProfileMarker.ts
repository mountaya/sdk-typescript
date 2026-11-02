import { useEffect, useRef } from "react";

import { MountayaElementsNotFoundError } from "@mountaya/elements/errors";
import type { ElevationPoint } from "@mountaya/elements/profile";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/** The id the profile's cursor marker is pinned under, unless a caller names another. */
export const PROFILE_CURSOR_MARKER_ID = "mtya-profile-cursor";

/** What the pin this hook added was drawn with, which an edit of its position leaves alone. */
interface PinnedWith {
  readonly color: string | undefined;
  readonly glyph: string;
}

/** A pin write waiting on a frame, and the frame it is waiting on. */
interface MarkerQueue {
  frame: number | null;
  write: (() => void) | null;
}

/**
 * Drops a queued write.
 *
 * Its own function because both the removal path and the teardown need it, and both need it
 * to happen BEFORE they touch the map: a write scheduled a moment earlier would otherwise
 * land after the removal and strand a pin on a map nothing is pointing at.
 */
const cancelQueuedWrite = (queue: MarkerQueue): void => {
  if (queue.frame !== null) {
    cancelAnimationFrame(queue.frame);
    queue.frame = null;
  }

  queue.write = null;
};

/** How {@link useProfileMarker} draws its pin, and the id it holds it under. */
export interface UseProfileMarkerOptions {
  /**
   * Colour of the pin.
   *
   * @default The map's own marker colour.
   */
  readonly color?: string | undefined;
  /**
   * A glyph role the map's marker set can draw.
   *
   * @default "pin-filled"
   */
  readonly glyph?: string | undefined;
  /**
   * The id the pin is held under.
   *
   * Namespaced so it cannot collide with a marker the application placed itself, and
   * overridable so two profiles over one map do not fight for the same pin.
   *
   * @default {@link PROFILE_CURSOR_MARKER_ID}
   */
  readonly markerId?: string | undefined;
}

/**
 * useProfileMarker shows the hovered point of a profile on the map, if there is a map.
 *
 * This is the default half of the profile's `on*` seam. Given a point it pins a marker
 * through the facade and moves it as the cursor sweeps; given `null` it takes the pin down.
 * The element suppresses it by passing `null` whenever the caller supplied their own
 * `onHover`, which is how Mountaya's studio routes the cursor through its tool bus while
 * rendering this exact component.
 *
 * Exported so an application drawing its own chart drives the same pin with the same lifetime
 * guarantees and the same ceiling of one write per frame, rather than reinventing either.
 *
 * The pin is this hook's own, and only that. A colour or a glyph that changes while it stands
 * is drawn at the next frame, as a pin built again. A pin something else took down (another
 * holder of the same `markerId`, a host's `clearMarkers`) is added again at the next point.
 * The hook removes the pin it added, on a `null` point, on unmount and when the map or the id
 * changes, and never a marker it did not add.
 *
 * @param point The hovered point, or `null` to take the pin down.
 * @param options How the pin is drawn and the id it is held under.
 */
export const useProfileMarker = (
  point: ElevationPoint | null,
  {
    color,
    glyph = "pin-filled",
    markerId = PROFILE_CURSOR_MARKER_ID,
  }: UseProfileMarkerOptions = {},
): void => {
  const map = useMountayaMap();
  // What the facade holds of ours: the colour and the glyph the pin was added with, or null
  // while this hook has added none. editMarker throws on an id it never saw, so "add once then
  // edit" needs to know which of the two it is doing, and a ref rather than state because
  // nothing renders differently either way.
  const pinned = useRef<PinnedWith | null>(null);
  // The write a frame is holding, so a scrub costs one facade call per frame rather than one
  // per pointer event. A pointer reports faster than a compositor paints (several times
  // faster on the high-rate mice this chart is scrubbed with), and every position but the
  // last of them is overwritten before anything is drawn, so only the last is worth writing.
  const queue = useRef<MarkerQueue>({ frame: null, write: null });

  useEffect(() => {
    const pending = queue.current;

    if (map === null || point === null) {
      // Synchronously, and cancelling first: taking the pin down is the end of the gesture,
      // and a queued edit resolving after it would re-add through the branch below.
      cancelQueuedWrite(pending);

      if (map !== null && pinned.current !== null) {
        map.removeMarker(markerId);
        pinned.current = null;
      }

      return;
    }

    const lngLat: [number, number] = [point.lngLat[0], point.lngLat[1]];
    pending.write = () => {
      const drawn = pinned.current;

      // editMarker rather than a second addMarker: a rebuild would drop a popup the caller
      // opened and restart any transition on the element, on every pointer move. A pin whose
      // colour or glyph changed is the one case built again, since an edit cannot take a
      // colour off.
      if (drawn !== null && drawn.color === color && drawn.glyph === glyph) {
        try {
          map.editMarker(markerId, { lngLat });

          return;
        } catch (error) {
          // The marker is gone: another holder of this id removed it, or the host cleared
          // every marker. The pin is added again below. Any other failure is the map's own.
          if (!(error instanceof MountayaElementsNotFoundError)) {
            throw error;
          }
        }
      }

      map.addMarker({ color, glyph, id: markerId, lngLat });
      pinned.current = { color, glyph };
    };

    // Only when nothing is queued. Cancelling and re-asking on each pointer event would look
    // equivalent and is not: a pointer that outruns the compositor would then cancel every
    // frame it asked for, one event before it ran, and the pin would never move at all.
    if (pending.frame !== null) {
      return;
    }

    pending.frame = requestAnimationFrame(() => {
      const write = pending.write;
      pending.frame = null;
      pending.write = null;

      if (write !== null) {
        write();
      }
    });
  }, [color, glyph, map, markerId, point]);

  // The pin is ours, so it goes when we do, and when the map or the id changes underneath
  // it, which would otherwise strand a marker on a map nothing is pointing at any more. Only
  // a pin this hook added: another holder of the same id keeps the marker it is editing.
  useEffect(
    () => () => {
      cancelQueuedWrite(queue.current);
      if (pinned.current !== null) {
        map?.removeMarker(markerId);
        pinned.current = null;
      }
    },
    [map, markerId],
  );
};
