import type { VideoExport } from "../stores/videoExport.js";

/** VideoStep is one step of the video export wizard: the `step` the `videoExport` slice holds. */
export type VideoStep = VideoExport["step"];

/**
 * VIDEO_STEP_ORDER is the order the video export wizard walks its steps in, first to last.
 *
 * Format leads, because it fixes the aspect that shapes the preview frame. Camera comes second,
 * the creative core, one press sooner for the director. The profile overlay is the finishing
 * layer, and Review closes.
 *
 * The slice's `step` enum is unordered, so this list is the one place the order lives: a
 * surface's rail, its step indicator and its Back and Next all walk it, and so cannot disagree.
 * Every member of the enum appears in it exactly once.
 */
export const VIDEO_STEP_ORDER: readonly VideoStep[] = ["format", "camera", "profile", "review"];
