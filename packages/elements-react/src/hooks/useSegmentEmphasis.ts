import { useEffect, useRef } from "react";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/** How {@link useSegmentEmphasis} draws the lit stretch. */
export interface UseSegmentEmphasisOptions {
  /**
   * The colour the lit stretch is drawn in.
   *
   * @default The facade's own emphasis colour.
   */
  readonly color?: string | undefined;
}

/**
 * useSegmentEmphasis lights the leg a reader is pointing at, if there is a map.
 *
 * The other half of what a hovered row means. The pin says WHERE the leg ends; this says which
 * stretch of the route it is, and on an itinerary whose legs are twenty kilometers each, the
 * pin alone answers a question nobody asked. Mountaya's own studio draws both beside its
 * segment list, and this is that behaviour published.
 *
 * It writes the facade's emphasis slot, never search's highlight: a pointer crossing a table
 * would otherwise wipe the search result the reader was still looking at.
 *
 * Handed the leg's own geometry rather than an id, because that is what the element already
 * holds. Matching an id against the drawn tiles would mean waiting for them to load and
 * guessing at a feature-state contract the element does not own, to arrive at the same line.
 *
 * @param geometry The leg to light, or `null` to take the lit stretch down.
 * @param options How the lit stretch is drawn.
 */
export const useSegmentEmphasis = (
  geometry: GeoJSON.Geometry | null,
  { color }: UseSegmentEmphasisOptions = {},
): void => {
  const map = useMountayaMap();

  // Whether the slot currently holds ours. Clearing a slot we never wrote is harmless on the
  // facade and wrong here: two tables over one map would take turns clearing each other.
  const lit = useRef(false);

  useEffect(() => {
    if (map === null) {
      return;
    }

    if (geometry === null) {
      if (lit.current) {
        map.clearEmphasis();
        lit.current = false;
      }

      return;
    }

    map.setEmphasis({ geometry, properties: {}, type: "Feature" }, { color });
    lit.current = true;
  }, [color, geometry, map]);

  // The lit stretch is ours, so it goes when we do, and when the map changes underneath it,
  // which would otherwise strand a line on a map nothing is pointing at any more.
  useEffect(
    () => () => {
      if (lit.current) {
        map?.clearEmphasis();
        lit.current = false;
      }
    },
    [map],
  );
};
