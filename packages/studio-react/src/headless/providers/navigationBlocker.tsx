import { createContext, type ReactNode, use, useEffect } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import {
  inertNavigationBlocker,
  type StudioNavigationAttempt,
  type StudioNavigationBlocker,
  type StudioNavigationHold,
} from "@mountaya/studio/seams";

/**
 * The React delivery of the studio's navigation seam, plus the half of the guard that is a DOM
 * API and has no port.
 *
 * {@link StudioNavigationBlocker} and its inert default are `@mountaya/studio`'s, beside the
 * rest of the host checklist. What could not go with them is `beforeunload`: the browser's own
 * close-tab prompt is the gate that needs no host at all (it is the half that actually catches
 * a reader losing work), and it is also the half a Flutter port reimplements as something else
 * entirely.
 */

const StudioNavigationBlockerContext =
  createContext<StudioNavigationBlocker>(inertNavigationBlocker);

/** The props of {@link StudioNavigationBlockerProvider}. */
export interface StudioNavigationBlockerProviderProps {
  /** The host's router binding, handed on as it is given. */
  readonly blocker: StudioNavigationBlocker;
  /** The guards that read the binding. */
  readonly children: ReactNode;
}

/**
 * StudioNavigationBlockerProvider supplies the host's router binding to every guard beneath it.
 *
 * `blocker` is handed on as it is given, and held by nothing here: a guard reads the binding
 * again whenever the function is a new one. A binding declared once, at module scope or under
 * `useCallback`, renders no guard of its own accord.
 */
export const StudioNavigationBlockerProvider = ({
  blocker,
  children,
}: StudioNavigationBlockerProviderProps) => (
  <StudioNavigationBlockerContext value={blocker}>{children}</StudioNavigationBlockerContext>
);

/**
 * useStudioNavigationBlock holds a departure the studio is not ready to allow.
 *
 * Two gates, and only one of them needs a host. `blockUnload` is the browser's own close-tab
 * prompt, which is a DOM API and is wired here, so a studio with no host binding still catches
 * the reader who closes the tab mid-edit, which is the half that actually loses work.
 * `shouldBlock` is IN-APP navigation, which only the host's router can intercept; with no
 * binding nothing is held and the reader leaves.
 *
 * Both predicates are read at fire time through a ref rather than captured, so a guard may read
 * live store state (an engine armed a moment ago, a run that has just ended) without attaching
 * the browser listener again on every render.
 *
 * @returns The hold the host's router binding answers, or one that holds nothing where no
 * binding is mounted.
 */
export const useStudioNavigationBlock = ({
  blockUnload,
  shouldBlock,
}: {
  readonly blockUnload: () => boolean;
  readonly shouldBlock: (attempt: StudioNavigationAttempt) => boolean;
}): StudioNavigationHold => {
  const blockUnloadRef = useLatestRef(blockUnload);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!blockUnloadRef.current()) {
        return;
      }

      // Both spellings, because they are not interchangeable across browsers: the modern one
      // is preventDefault, and the assignment is what several engines still read. Neither
      // chooses the wording: a native close-tab prompt is the browser's own.
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", onBeforeUnload);

    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [blockUnloadRef]);

  return use(StudioNavigationBlockerContext)(shouldBlock);
};
