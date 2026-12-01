import type { RefObject } from "react";
import { useLayoutEffect, useRef, useState } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import type { EmbedProfileSections } from "@mountaya/elements/profile";
import { type ProfileVisibility, resolveProfileVisibility } from "@mountaya/elements/profile";

/**
 * UseProfileVisibilityOptions wire the profile-visibility hook to the surface geometry it
 * measures: `rootRef` is the embed root the profile is inset within, `panelRef` is the
 * open floating panel (its bottom edge is the obstruction the profile must clear), and
 * `panelOpen` gates whether that obstruction applies. `sections` is the config's enabled
 * profile sections, driving the estimated full and collapsed heights the room is compared
 * against. Both refs are nullable because the panel is only mounted while it is open and
 * the root ref is null before the first commit.
 */
export interface UseProfileVisibilityOptions {
  readonly panelOpen: boolean;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly sections: EmbedProfileSections;
}

/** What the hook is watching: the observer, the two nodes it was attached over, and its frame. */
interface Watch {
  frame: number;
  readonly observer: ResizeObserver;
  readonly panel: HTMLDivElement | null;
  readonly root: HTMLDivElement;
}

/**
 * useProfileVisibility resolves the docked profile's three-state visibility ("chart",
 * "bar", "hidden") from the live surface geometry, so a short embedding window with an
 * open floating panel hides the profile rather than burying the panel behind it. It runs a
 * single rAF-coalesced ResizeObserver over the embed root AND the open panel, reads their
 * rects relative to the root, and delegates the decision to resolveProfileVisibility. The
 * measurement runs in a layout effect, with a synchronous first pass before the observer
 * ever ticks, so the resolved tier is committed before paint and the profile never
 * flashes its default full-chart state on a surface that cannot fit it.
 *
 * Both refs are read at every commit, since a ref's node changes with no render of its own: the
 * observer is attached again only when the root or the panel is another node, so a root that
 * mounts after the hook is watched from the commit that mounts it. `sections` is read by its
 * flags, so an object written inline attaches nothing and measures nothing again. It
 * leaves the default "chart" where ResizeObserver is unavailable (a render-free/test context)
 * and while the root is not mounted.
 */
export const useProfileVisibility = (params: UseProfileVisibilityOptions): ProfileVisibility => {
  const { panelOpen, panelRef, rootRef, sections } = params;
  const { showAnalysis, showCharacteristics, showElevation } = sections;

  const [visibility, setVisibility] = useState<ProfileVisibility>("chart");
  const watch = useRef<Watch | null>(null);
  // What a measurement asks, read when it runs: the observer outlives the render that built it.
  const question = useLatestRef({ panelOpen, showAnalysis, showCharacteristics, showElevation });
  // The question the last measurement asked, so a commit that changed nothing measures nothing.
  const asked = useRef("");

  // Read the live rects each frame (the panel may mount/resize after setup) and resolve
  // the tier in the embed root's coordinate space, so an offset root still measures the
  // panel's bottom relative to its own top.
  const [measure] = useState(() => (): void => {
    const watching = watch.current;
    if (watching === null) {
      return;
    }

    const { panelOpen: open, ...flags } = question.current;
    const rootRect = watching.root.getBoundingClientRect();
    const panelRect = watching.panel === null ? null : watching.panel.getBoundingClientRect();
    const next = resolveProfileVisibility({
      panelBottom: panelRect === null ? 0 : panelRect.bottom - rootRect.top,
      panelOpen: open && panelRect !== null,
      rootHeight: rootRect.height,
      sections: flags,
    });

    setVisibility((previous) => (previous === next ? previous : next));
  });

  const [release] = useState(() => (): void => {
    const watching = watch.current;
    if (watching === null) {
      return;
    }

    watching.observer.disconnect();
    if (watching.frame !== 0) {
      window.cancelAnimationFrame(watching.frame);
    }

    watch.current = null;
  });

  // No dependency list: the two nodes are compared at every commit, and nothing else is done
  // by a commit that changed neither them nor the question.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = panelRef.current;
    const watching = watch.current;
    const sameNodes =
      watching === null ? root === null : watching.root === root && watching.panel === panel;

    if (!sameNodes) {
      release();

      if (root !== null && typeof ResizeObserver !== "undefined") {
        // A burst (the panel laying out, a collapse animating, the surface resizing) is
        // coalesced through one requestAnimationFrame so the state updates at most once per
        // frame, reading the latest rects in that frame rather than thrashing on every entry.
        const next: Watch = {
          frame: 0,
          observer: new ResizeObserver(() => {
            if (next.frame !== 0) {
              return;
            }

            next.frame = window.requestAnimationFrame(() => {
              next.frame = 0;
              measure();
            });
          }),
          panel,
          root,
        };

        next.observer.observe(root);
        if (panel !== null) {
          next.observer.observe(panel);
        }

        watch.current = next;
      }
    }

    // Measured synchronously when the nodes or the question changed, so the commit carries the
    // resolved tier before the observer's first tick and there is no default-state flash.
    const asking = [panelOpen, showAnalysis, showCharacteristics, showElevation].join();
    if (!sameNodes || asked.current !== asking) {
      asked.current = asking;
      measure();
    }
  });

  useLayoutEffect(() => release, [release]);

  return visibility;
};
