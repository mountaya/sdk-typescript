import { useCallback, useMemo } from "react";

import { routeLines } from "@mountaya/elements/geo";
import type { StreetViewBounds } from "@mountaya/elements-react";

import { useStudioDispatch } from "./useStudioDispatch.js";
import { useUiStore } from "./useUiStore.js";

/**
 * STREETVIEW_CORRIDOR_METERS is how far from the itinerary a bounded Street View drop (and a
 * walking step inside the panorama) may stray before it is refused.
 *
 * Itineraries follow the roads and trails where Street View lives, so a tight corridor accepts a
 * near-itinerary drop while bounding the panorama to the itinerary. It is a number rather than a
 * hit test against a drawn shape because the gate runs before a coverage call is billed.
 */
export const STREETVIEW_CORRIDOR_METERS = 100;

/**
 * StreetViewCorridor is a surface's half of `<StreetViewControl>`: the itinerary it bounds a drop
 * to (`bounds`, undefined for no bound), and the drag and open handlers that take the control's
 * defaults away from it.
 */
export interface StreetViewCorridor {
  /** The itinerary a drop is bounded to, or undefined where nothing bounds it. */
  readonly bounds: StreetViewBounds | undefined;
  /** Takes the coverage raster and the corridor band down, on every path that ends a drag. */
  readonly onDragEnd: () => void;
  /** Shows the coverage raster, and the corridor band where a drop is bounded. */
  readonly onDragStart: () => void;
  /** Opens the panorama at an accepted drop, longitude first. */
  readonly onOpen: (lngLat: [number, number]) => void;
}

/**
 * useStreetViewCorridor wires the Street View handle onto the tool bus, bounded to the active
 * itinerary when a surface asks for it.
 *
 * The control ships a complete interaction (grab, coverage raster, corridor band, drop,
 * corridor gate, coverage check, open), and every part that touches the MAP is behind an `on*`
 * that suppresses the default. Those are taken here, because a studio's mutations go through
 * one bus: an agent's `studio.streetview.open` and a user's drop become one path rather than
 * two that have to be kept agreeing.
 *
 * What is NOT taken is the pipeline between the drop and the open: the unproject, the corridor
 * gate, the billed coverage check, the refusal notice beside the handle. Those stay the
 * control's, so a drop accepted on one integration is accepted on every other. `bounds` is data
 * that gate runs on, not a handler replacing it.
 *
 * @param bounded - Whether a drop is bounded to the open itinerary. A read-only surface passes
 * true: an embed bounds Street View to the itinerary it is showing, so a visitor cannot walk a
 * shared Maps key across the globe. An editor passes false, accepts any covered drop, and
 * reads no itinerary at all for it.
 * @returns The {@link StreetViewCorridor} to spread onto `<StreetViewControl>`.
 */
export const useStreetViewCorridor = (bounded: boolean): StreetViewCorridor => {
  const { dispatch } = useStudioDispatch();

  // Read only when bounded, and narrowed to the SEGMENTS, because this runs inside a control
  // stack. The active itinerary is rewritten by every editing tool (each itinerary update,
  // each commit, each group change), so subscribing to the whole record would render every
  // control on the map again on each edit tick. Narrowing to segments means a rename or a
  // metadata change does not churn the corridor either.
  const segments = useUiStore((state) => (bounded ? state.activeItinerary?.segments : undefined));

  // Memoised on those segments rather than rebuilt per render: the control compares this by
  // identity to decide whether the corridor it drew is still the one it should be drawing, and
  // a fresh object every render answers "no" on every one of them.
  const bounds = useMemo(
    (): StreetViewBounds | undefined =>
      bounded
        ? { lines: routeLines(segments ?? []), radiusMeters: STREETVIEW_CORRIDOR_METERS }
        : undefined,
    [bounded, segments],
  );

  const onDragStart = useCallback(() => {
    void dispatch("studio.streetview.coverage.set", { visible: true });
    if (bounds === undefined) {
      return;
    }

    // Strip each itinerary coordinate to [lng, lat]: itinerary geometry carries a third elevation
    // ordinate the band ignores and the tool's 2D schema rejects.
    void dispatch("studio.streetview.corridor.set", {
      lines: bounds.lines.map((line) =>
        line.coordinates.map<[number, number]>((position) => [position[0] ?? 0, position[1] ?? 0]),
      ),
      radiusMeters: bounds.radiusMeters,
    });
  }, [bounds, dispatch]);

  // Called on EVERY path that ends a drag: a release, a pointer cancel, and a zoom falling
  // below the threshold with the handle still held. An override that SHOWS something has to be
  // told to take it down again by all three, or the raster sticks on with nothing left to clear
  // it, which is why the control states that in its own contract.
  const onDragEnd = useCallback(() => {
    void dispatch("studio.streetview.coverage.set", { visible: false });
    if (bounds === undefined) {
      return;
    }

    void dispatch("studio.streetview.corridor.set", {
      lines: null,
      radiusMeters: bounds.radiusMeters,
    });
  }, [bounds, dispatch]);

  const onOpen = useCallback(
    ([lng, lat]: [number, number]) => {
      void dispatch("studio.streetview.open", { lat, lng });
    },
    [dispatch],
  );

  return useMemo(
    () => ({ bounds, onDragEnd, onDragStart, onOpen }),
    [bounds, onDragEnd, onDragStart, onOpen],
  );
};
