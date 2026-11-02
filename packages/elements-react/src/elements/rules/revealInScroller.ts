/** The `overflow-y` values under which an element scrolls its own content. */
const SCROLLING_OVERFLOWS: readonly string[] = ["auto", "overlay", "scroll"];

/**
 * scrollsItsContent reports whether an element scrolls what it holds, along the block axis.
 *
 * Two facts, and the style alone is not enough: an element with `overflow-x: auto` computes
 * `overflow-y: auto` as well, and scrolling one that holds no more than its own height moves
 * nothing.
 */
const scrollsItsContent = (element: Element): boolean =>
  SCROLLING_OVERFLOWS.includes(getComputedStyle(element).overflowY) &&
  element.scrollHeight > element.clientHeight;

/**
 * nearestScroller answers the nearest ancestor that scrolls its own content, short of the page.
 *
 * The document's body and root are left out on purpose. They are the page, which is the
 * reader's to scroll.
 */
const nearestScroller = (element: Element): Element | null => {
  const { body, documentElement } = element.ownerDocument;

  for (
    let ancestor = element.parentElement;
    ancestor !== null && ancestor !== body && ancestor !== documentElement;
    ancestor = ancestor.parentElement
  ) {
    if (scrollsItsContent(ancestor)) {
      return ancestor;
    }
  }

  return null;
};

/**
 * revealInScroller brings an element into view inside the nearest ancestor that scrolls, and
 * moves nothing else.
 *
 * `Element.scrollIntoView` scrolls every scrolling ancestor, the page included. For a row lit
 * because a pointer is tracing the route on a map, that scrolls the page away from under the
 * pointer whenever the table sits below the fold. This scrolls one container, the nearest that
 * has something to scroll (a panel, a sidebar, a table with a height of its own), by the least
 * that shows the element, and an element in no such container is left where it is. An ancestor
 * that holds no more than its own height is passed over for the next one out.
 *
 * An element taller than its container is shown from its start: the scroll stops where the
 * element's top meets the container's.
 *
 * @param element The element to show.
 * @param behavior Whether the container glides or jumps.
 */
export const revealInScroller = (element: Element, behavior: ScrollBehavior): void => {
  const scroller = nearestScroller(element);
  if (scroller === null) {
    return;
  }

  const frame = scroller.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  const above = box.top - frame.top;
  const below = box.bottom - frame.bottom;
  // An element starting above the frame is brought down to the frame's top. One ending below
  // it is brought up by what its end lacks, and by no more than carries its start to the
  // frame's top: its start is what a reader reads first.
  const top = above < 0 ? above : Math.min(above, Math.max(0, below));

  if (top !== 0) {
    scroller.scrollBy({ behavior, top });
  }
};
