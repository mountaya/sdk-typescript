import { type RefObject, useEffect, useRef } from "react";

import type { ItinerarySelection } from "@mountaya/studio";

import { useUiStore } from "./useUiStore.js";

/**
 * MapHoveredRow is what a list row needs to answer the map's pointer: whether the feature this
 * row stands for is the one under the cursor, and the ref to hang on the row element so it can
 * be brought into view when it is.
 */
export interface MapHoveredRow<TElement extends HTMLElement = HTMLDivElement> {
  /** Whether the pointer is over this row's feature on the map. */
  readonly hovered: boolean;
  /** The ref to hang on the row element, which is scrolled into view as its feature lights. */
  readonly rowRef: RefObject<TElement | null>;
}

/**
 * useMapHoveredRow tells one editor row whether the pointer is over ITS feature on the map, and
 * scrolls it into view when it becomes so. It is the receiving half of the map→list hover: the
 * map records which segment or waypoint the pointer entered, and each row reads only whether
 * that record names it.
 *
 * The selector is a BOOLEAN rather than the hovered entity. A long itinerary renders one row
 * per segment and per waypoint, and every one of them subscribes: reading the object would
 * render the whole list again on every pointer enter and leave, while reading "is it me"
 * renders the two rows whose answer changed, the one lighting up and the one going dark.
 *
 * Scrolling is scoped to the false→true edge and uses `block: "nearest"`, so a row already on
 * screen is never moved. Without it the feature is only followed for the rows that happen to be
 * visible, which on a long itinerary is most of them missing. `scrollIntoView` is called
 * optionally because it is a layout API a headless test environment does not implement, and a
 * hover echo is not worth a thrown render.
 *
 * The smooth scroll is an ANIMATION the pointer triggers, and it fires repeatedly as the cursor
 * crosses an itinerary, so it honours the viewer's reduced-motion setting: with motion off the row
 * is still brought into view, it simply arrives at once.
 *
 * A ref and a scroll are not rendering: this hook decides nothing about markup, and the element
 * it scrolls is whichever one the consumer chose to hang the ref on. It is generic over that
 * element (`HTMLDivElement` unless stated), so a consumer wiring their own markup off the
 * headless entry hangs it on a `<div>`, an `<li>`, an `<article>` or anything else: the ref is
 * read once per hover edge, for `scrollIntoView`, which every element has.
 *
 * @param kind - Whether the row stands for a segment or a waypoint.
 * @param id - The id of the entity the row stands for.
 * @returns Whether the row's feature is hovered, and the ref to hang on the row.
 */
export const useMapHoveredRow = <TElement extends HTMLElement = HTMLDivElement>(
  kind: ItinerarySelection["kind"],
  id: string,
): MapHoveredRow<TElement> => {
  const rowRef = useRef<TElement | null>(null);
  const hovered = useUiStore(
    (state) => state.hoveredEntity?.kind === kind && state.hoveredEntity.id === id,
  );

  useEffect(() => {
    if (!hovered) {
      return;
    }

    // Read at scroll time rather than subscribed: the preference is consulted once per hover
    // edge, and a row that subscribed to it would re-render every one of a long list on a
    // setting nothing renders from.
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    rowRef.current?.scrollIntoView?.({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }, [hovered]);

  return { hovered, rowRef };
};
