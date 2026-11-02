import { type CameraPlan, representativeStillFraction } from "@mountaya/elements/camera";

import type { VideoExportStatus } from "../stores/videoExport.js";

/**
 * PreviewRefreshDisposition is what a change of camera plan does to the preview of the video
 * wizard, as {@link previewRefreshDisposition} decides it.
 *
 * - `restart`: a rehearsal is playing, so the new plan is flown from its first frame
 *   (`studio.video.preview.start`).
 * - `park`: nothing is playing, so the camera is parked on `fraction` of the new plan's flight
 *   (`studio.video.preview.seek`, then `studio.video.preview.pause` once the seek answers
 *   `data.parked: true`), which shows the selected style without flying the whole plan.
 * - `keep`: the preview is left as it is, and nothing is dispatched.
 */
export type PreviewRefreshDisposition =
  | { kind: "keep" }
  | { fraction: number; kind: "park" }
  | { kind: "restart" };

/**
 * previewRefreshDisposition decides what a surface does to the wizard's preview once the camera
 * plan has changed, from the wizard's status and the new plan.
 *
 * - A rehearsal that is playing (`previewing`) restarts. A plan edit changes the whole flight,
 *   so its first frame is the anchor that still means something.
 * - A preview at rest (`idle`, or `parked` on the frame a seek left the camera on) parks on the
 *   new plan's `representativeStillFraction`: past a preset's opening hold, where its travelling
 *   framing shows, and on the first frame of a director's plan. Playing the whole flight on
 *   every preset click or duration nudge keeps the map moving while the reader is still
 *   choosing, and a camera a scrub parked is no rehearsal to restart.
 * - A recording keeps the camera, and so does a wizard that is closed: there is no preview to
 *   refresh, and `studio.video.preview.seek` is refused while a recording runs.
 *
 * A surface reads the status as it is about to refresh and not as the plan changes: the edits a
 * debounce coalesces (`PREVIEW_PLAN_REFRESH_DEBOUNCE_MS`) may start or pause the rehearsal
 * meanwhile.
 *
 * @param status The wizard's status, or null when no wizard is open.
 * @param plan The plan the wizard holds once it has changed.
 * @returns What to do with the preview.
 *
 * @example
 * ```ts
 * declare const status: VideoExportStatus | null;
 * declare const plan: CameraPlan;
 *
 * const disposition = previewRefreshDisposition(status, plan);
 * if (disposition.kind === "restart") {
 *   await bus.dispatch(ctx, "studio.video.preview.start", {});
 * } else if (disposition.kind === "park") {
 *   const seek = await bus.dispatch(ctx, "studio.video.preview.seek", {
 *     fraction: disposition.fraction,
 *   });
 *   // A seek that a newer command overtook parks nothing and answers `data.parked: false`.
 *   // It is not paused: the pause would stop that command's flight.
 *   if (seek.ok && seek.data.parked) {
 *     await bus.dispatch(ctx, "studio.video.preview.pause", {});
 *   }
 * }
 * ```
 */
export const previewRefreshDisposition = (
  status: VideoExportStatus | null,
  plan: CameraPlan,
): PreviewRefreshDisposition => {
  if (status === null || status.kind === "recording") {
    return { kind: "keep" };
  }

  if (status.kind === "previewing") {
    return { kind: "restart" };
  }

  return { fraction: representativeStillFraction(plan), kind: "park" };
};
