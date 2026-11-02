import { useCallback, useEffect, useRef } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";

import { useStudioDispatch } from "./useStudioDispatch.js";

/** UseRowEmphasisOptions name what a row lights on the map, and the itinerary it belongs to. */
interface UseRowEmphasisOptions {
  /** The segment or the waypoint the row stands for. */
  readonly id: string;
  /**
   * The itinerary whose emphasis the row gives back. Undefined is a draft's row, whose id is on
   * no tile.
   */
  readonly itineraryId: string | undefined;
  /** Which of the two the row is, as the emphasis verb spells it. */
  readonly mode: "segment" | "waypoint";
}

/** RowEmphasis is the pair a row calls as the pointer enters it and leaves it. */
interface RowEmphasis {
  /** Emphasises the row's entity on the map. A row with no itinerary sends nothing. */
  readonly emphasise: () => void;
  /** Gives the itinerary its emphasis back. A row that emphasised nothing sends nothing. */
  readonly restore: () => void;
}

/**
 * useRowEmphasis pairs the emphasis a row puts on the map with its restore.
 *
 * One module, because a segment row and a waypoint row differ in the mode they send and in
 * nothing else. The restore is sent on leave and on unmount, since the leave never arrives for a
 * row removed while the pointer is on it. A row with no itinerary sends the map no emphasis: an
 * emphasis that lights nothing dims every line and every marker.
 */
export const useRowEmphasis = ({ id, itineraryId, mode }: UseRowEmphasisOptions): RowEmphasis => {
  const { dispatch } = useStudioDispatch();

  // The itinerary whose emphasis this row replaced with its own, until it is restored. Held in
  // a ref: it is read when the pointer leaves and when the row unmounts, and never drawn.
  const emphasisedOver = useRef<string | null>(null);

  const emphasise = useCallback(() => {
    if (itineraryId === undefined) {
      return;
    }

    emphasisedOver.current = itineraryId;
    void dispatch("studio.itinerary.emphasis.set", { id, mode });
  }, [dispatch, id, itineraryId, mode]);

  const restore = useCallback(() => {
    const restored = emphasisedOver.current;
    if (restored === null) {
      return;
    }

    emphasisedOver.current = null;
    void dispatch("studio.itinerary.emphasis.set", { id: restored, mode: "itinerary" });
  }, [dispatch]);

  const restoreOnUnmount = useLatestRef(restore);
  useEffect(() => () => restoreOnUnmount.current(), [restoreOnUnmount]);

  return { emphasise, restore };
};
