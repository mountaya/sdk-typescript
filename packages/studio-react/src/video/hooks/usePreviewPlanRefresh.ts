import { useEffect, useRef } from "react";

import type { CameraPlan } from "@mountaya/elements/camera";
import type { MapClient } from "@mountaya/elements/editor";
import { PREVIEW_PLAN_REFRESH_DEBOUNCE_MS, previewRefreshDisposition } from "@mountaya/studio";

import {
  type StudioDispatchFn,
  useStudioDispatch,
} from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreApi } from "../../headless/hooks/useUiStore.js";

/**
 * parkPreview parks the preview's camera on `fraction` of the flight: a seek, then a pause once
 * the seek answers that it parked. The seek leaves the status `parked`, from which a Play flies
 * on, and the pause lands it on idle: the frame is a still of the plan the surface chose, no
 * place its reader scrubbed to, so the next Play flies the whole plan.
 *
 * A seek that a newer command overtook while it warmed parks nothing and answers
 * `parked: false`. It is not paused: the pause would stop that command's flight, which is a
 * Play pressed while the park was still on its way. A refused seek is not paused either.
 *
 * @param dispatch The studio's dispatch.
 * @param fraction Where on the flight the camera parks, from 0 to 1.
 */
export const parkPreview = async (dispatch: StudioDispatchFn, fraction: number): Promise<void> => {
  const seek = await dispatch("studio.video.preview.seek", { fraction });
  if (seek.ok && seek.data.parked) {
    await dispatch("studio.video.preview.pause", {});
  }
};

/**
 * usePreviewPlanRefresh refreshes the preview whenever the Camera Plan changes, so the WYSIWYG
 * preview reflects the latest shots after each director (or user) edit. It watches the plan
 * reference and, on a change after the first one it sees, debounces a refresh (by the studio's
 * PREVIEW_PLAN_REFRESH_DEBOUNCE_MS, which coalesces a burst of edits into one) through the bus that
 * MATCHES the transport's state: while a rehearsal is actually playing
 * (`status.kind === "previewing"`) it restarts the flight from frame 0 (a plan edit changes the
 * whole flight, so frame 0 is the sensible anchor); while at rest (`idle`, or `parked` on a frame
 * its reader scrubbed to) it RE-PARKS on the new plan's representative travelling fraction (a seek
 * + pause) instead, so the selected style stays visible: auto-playing the whole flight on every
 * preset click or duration nudge would keep the map thrashing while the user is still choosing. It
 * skips the very first plan because PreviewMap already parks the preview on client-ready, and it
 * no-ops until the wizard map is live (the dispatch would be a structured no-op anyway). The timer
 * is cleared on the next change and on unmount so a parked restart never outlives the surface.
 */
export const usePreviewPlanRefresh = (client: MapClient | null, plan: CameraPlan): void => {
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();
  // The last plan reference the hook reacted to. The plan is a fresh object on
  // every edit (the tools spread a new plan into the store), so a reference
  // compare detects an edit; seeding it from the first render skips the initial
  // plan, which PreviewMap's own client-ready effect already parks on.
  const lastPlanRef = useRef<CameraPlan | null>(null);

  useEffect(() => {
    // Until the wizard map registers, there is nothing to fly; record the plan so
    // the first plan after the map mounts is treated as the baseline, not an edit.
    if (!client) {
      lastPlanRef.current = plan;

      return;
    }

    // The first plan seen with a live map is the baseline PreviewMap already
    // parked: adopt it without refreshing so the surface opens once, not twice.
    if (lastPlanRef.current === null || lastPlanRef.current === plan) {
      lastPlanRef.current = plan;

      return;
    }

    lastPlanRef.current = plan;
    const timer = setTimeout(() => {
      // Read the live status at fire time (not as reactive state): the edits the
      // debounce coalesced may have paused or started the rehearsal meanwhile. What the status
      // asks of the preview is the studio's rule: a recording and a closed wizard keep the
      // camera as it is.
      const status = uiStore.getState().videoExport?.status ?? null;
      const disposition = previewRefreshDisposition(status, plan);
      if (disposition.kind === "restart") {
        void dispatch("studio.video.preview.start", {});
      } else if (disposition.kind === "park") {
        void parkPreview(dispatch, disposition.fraction);
      }
    }, PREVIEW_PLAN_REFRESH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [client, dispatch, plan, uiStore]);
};
