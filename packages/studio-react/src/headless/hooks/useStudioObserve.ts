import { useEffect } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import type { ToolDispatchObserver } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";

/**
 * useStudioObserve reports every dispatch the studio makes to `observer`, for as long as the
 * calling component is mounted.
 *
 * One observer sees the whole product surface (a person clicking a control, an agent running a
 * verb, a bridge relaying a message from a parent frame), because the bus is the one place all
 * three meet. That is what makes it the right seam for analytics, and for the two collaboration
 * reports a studio has to make: a lost-revision conflict, and an edit refused because a peer
 * holds the lock. Neither of those belongs in a handler, because a handler cannot know which
 * surface should say so.
 *
 * `observer` is read through a ref, so an inline closure over fresh props is safe and does NOT
 * re-subscribe on every render. That matters more here than it looks: an observer usually needs
 * the latest copy, the latest peer names, the latest open resource, and a caller who had to
 * memoize all of it would end up keeping the refs by hand.
 *
 * Nothing observed is a defined absence rather than a gap. A provider with no bus, or one
 * carrying a hand-written dispatch slice, has nothing to subscribe to, and an observer reports
 * on actions rather than performing them, so its absence loses a report and never an action.
 * An observer that throws changes no dispatch and stops no observer after it, so a failing sink
 * never surfaces as a tool failure. Its fault is not dropped: the bus raises the first of a
 * round as an uncaught error on a microtask, where the page's error reporting sees it.
 *
 * @param observer - Told of each dispatch once it completes; it may be written inline.
 */
export const useStudioObserve = (observer: ToolDispatchObserver): void => {
  const { bus } = useStudioDispatchSlice();
  const latest = useLatestRef(observer);

  useEffect(() => bus?.observe?.((event) => latest.current(event)), [bus, latest]);
};
