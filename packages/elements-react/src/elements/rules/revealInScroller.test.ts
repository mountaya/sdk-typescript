// @vitest-environment happy-dom

import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { revealInScroller } from "./revealInScroller.js";

/** A box at a vertical position, as the browser would measure it. */
const boxAt = (top: number, height: number): DOMRect => new DOMRect(0, top, 0, height);

/** How an element is placed: whether it scrolls, and how much it holds. */
interface Placement {
  /** The element's `overflow-y`. Unset, it clips and scrolls nothing. */
  readonly overflowY?: string;
  /**
   * The height of what the element holds. Unset, it holds its own height over again, so an
   * element that scrolls has something to scroll.
   */
  readonly contentHeight?: number;
}

/**
 * An element with a scroll recorder and a measured box, appended under `parent`.
 *
 * happy-dom lays nothing out and reports zero for `clientHeight` and `scrollHeight` alike, so
 * both are stated: the box's own height, and the height of what it holds.
 */
const placed = (parent: Element, box: DOMRect, placement: Placement = {}) => {
  const element = document.createElement("div");
  const scrolledBy = vi.fn();
  element.style.overflowY = placement.overflowY ?? "";
  element.getBoundingClientRect = () => box;
  element.scrollBy = scrolledBy;
  Object.defineProperties(element, {
    clientHeight: { value: box.height },
    scrollHeight: { value: placement.contentHeight ?? box.height * 2 },
  });
  parent.append(element);

  return { element, scrolledBy };
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("revealInScroller", () => {
  test("scrolls the nearest scrolling ancestor down by what the element lacks", () => {
    const scroller = placed(document.body, boxAt(100, 200), { overflowY: "auto" });
    const row = placed(scroller.element, boxAt(320, 40));

    revealInScroller(row.element, "smooth");

    expect(scroller.scrolledBy).toHaveBeenCalledWith({ behavior: "smooth", top: 60 });
  });

  test("scrolls up to the top of an element that starts above the frame", () => {
    const scroller = placed(document.body, boxAt(100, 200), { overflowY: "scroll" });
    const row = placed(scroller.element, boxAt(70, 40));

    revealInScroller(row.element, "auto");

    expect(scroller.scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: -30 });
  });

  test("shows the start of an element taller than the frame", () => {
    const scroller = placed(document.body, boxAt(100, 200), { overflowY: "auto" });
    const row = placed(scroller.element, boxAt(90, 400));

    revealInScroller(row.element, "auto");

    expect(scroller.scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: -10 });
  });

  test("keeps the start of an element taller than the frame in view, scrolled to the frame's top", () => {
    // The frame runs from 100 to 300 and the element from 150 to 550. Scrolling by what its
    // end lacks, 250, would carry its start to -100, above the frame.
    const scroller = placed(document.body, boxAt(100, 200), { overflowY: "auto" });
    const row = placed(scroller.element, boxAt(150, 400));

    revealInScroller(row.element, "auto");

    expect(scroller.scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: 50 });
  });

  test("leaves an element taller than the frame alone once its start is at the frame's top", () => {
    const scroller = placed(document.body, boxAt(100, 200), { overflowY: "auto" });
    const row = placed(scroller.element, boxAt(100, 400));

    revealInScroller(row.element, "auto");

    expect(scroller.scrolledBy).not.toHaveBeenCalled();
  });

  test("leaves an element already in view where it is", () => {
    const scroller = placed(document.body, boxAt(100, 200), { overflowY: "auto" });
    const row = placed(scroller.element, boxAt(100, 200));

    revealInScroller(row.element, "smooth");

    expect(scroller.scrolledBy).not.toHaveBeenCalled();
  });

  test("scrolls the nearest scroller and none above it", () => {
    const outer = placed(document.body, boxAt(0, 100), { overflowY: "auto" });
    const inner = placed(outer.element, boxAt(0, 100), { overflowY: "auto" });
    const row = placed(inner.element, boxAt(150, 40));

    revealInScroller(row.element, "auto");

    expect(inner.scrolledBy).toHaveBeenCalledTimes(1);
    expect(outer.scrolledBy).not.toHaveBeenCalled();
  });

  test("passes an ancestor that clips without scrolling", () => {
    const scroller = placed(document.body, boxAt(0, 100), { overflowY: "auto" });
    const clipped = placed(scroller.element, boxAt(0, 100), { overflowY: "hidden" });
    const row = placed(clipped.element, boxAt(150, 40));

    revealInScroller(row.element, "auto");

    expect(clipped.scrolledBy).not.toHaveBeenCalled();
    expect(scroller.scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: 90 });
  });

  test("passes an ancestor that could scroll and holds nothing to scroll", () => {
    // A wrapper with `overflow-x: auto`, around a wide table in a narrow sidebar, computes
    // `overflow-y: auto` as well. It holds no more than its own height, so scrolling it moves
    // nothing, and the sidebar above it is the container the row is out of sight in.
    const sidebar = placed(document.body, boxAt(0, 100), { overflowY: "auto" });
    const wrapper = placed(sidebar.element, boxAt(0, 400), {
      contentHeight: 400,
      overflowY: "auto",
    });
    const row = placed(wrapper.element, boxAt(150, 40));

    revealInScroller(row.element, "auto");

    expect(wrapper.scrolledBy).not.toHaveBeenCalled();
    expect(sidebar.scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: 90 });
  });

  test("never scrolls the page: an element in no scrolling container stays put", () => {
    const pageScrolled = vi.fn();
    document.body.style.overflowY = "auto";
    document.body.scrollBy = pageScrolled;
    document.documentElement.scrollBy = pageScrolled;
    const row = placed(document.body, boxAt(5000, 40));

    revealInScroller(row.element, "smooth");

    expect(pageScrolled).not.toHaveBeenCalled();
    document.body.style.overflowY = "";
  });
});
