import { studioSeamAbsences } from "../../seams/rules/seams.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import type { UiStoreApi } from "../stores/uiStore.js";

/**
 * AUTO_DISMISS_MS is how long a map alert stays visible before it auto-clears: long enough
 * for a glance and a follow-up read without blocking the surface beneath it.
 */
const AUTO_DISMISS_MS = 4000;

/**
 * pendingDismissals holds, for each UI store, the cancel of its armed auto-dismiss timer.
 *
 * Keyed by the store, because the alert is the store's: a page that mounts two studios has two
 * stores and two alerts, and an alert shown or dismissed in one never touches the timer of the
 * other. The store rather than the context, because a host is free to assemble a context per
 * dispatch and the store is what those contexts share. Held weakly, so a studio that unmounts
 * takes its entry with it. Nothing cancels a timer on unmount: one that is still armed then fires
 * within {@link AUTO_DISMISS_MS} and clears an alert on a store nobody reads.
 *
 * The value is the CANCEL and not a handle, because that is what the clock seam hands back. A
 * handle would have to be stored, narrowed against null, and cleared through whichever global
 * armed it, which is the bookkeeping the seam exists to end.
 */
const pendingDismissals = new WeakMap<UiStoreApi, () => void>();

/**
 * clearPendingTimer cancels the store's in-flight auto-dismiss timer, if one is armed.
 * Called when a new alert lands (the old timer would race the new alert's
 * dismiss) and on an explicit dismiss (the alert is gone, so its timer should
 * not still fire).
 */
const clearPendingTimer = (ui: UiStoreApi): void => {
  pendingDismissals.get(ui)?.();
  pendingDismissals.delete(ui);
};

/**
 * scheduleDismiss arms a fresh auto-dismiss timer that clears the alert slot
 * after AUTO_DISMISS_MS. Replaces the store's in-flight timer so a rapid second
 * alert does not stack timers.
 *
 * Through the clock seam rather than `setTimeout`, because the window is a PRODUCT decision:
 * a studio in a driving app wants longer, one rendering a frame server-side wants a clock that
 * never waits at all, and neither is something this package can know. A context that names no
 * clock waits on the absence `studioSeamAbsences` states, which is the platform's own timers.
 */
const scheduleDismiss = (ctx: StudioToolContext): void => {
  const { ui } = ctx;
  clearPendingTimer(ui);

  pendingDismissals.set(
    ui,
    (ctx.clock ?? studioSeamAbsences.clock).after(AUTO_DISMISS_MS, () => {
      pendingDismissals.delete(ui);
      ui.getState().setMapAlert(null);
    }),
  );
};

/**
 * showMapAlert surfaces a map-level alert (a banner at the bottom of the
 * studio map) for a brief window. An agent-supplied alert is validated
 * identically to a UI surface raising one, since both arrive through the same
 * published schema. A new alert replaces whichever was visible; the
 * auto-dismiss timer is reset so each new alert gets its own visible window.
 * ctx is the first positional parameter.
 */
export const showMapAlert: StudioToolDefinition<"studio.alert.show"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setMapAlert(input);
    scheduleDismiss(ctx);

    return { ok: true, summary: `Showed a ${input.level} alert: ${input.message}` };
  },
};

/**
 * dismissMapAlert clears any visible map-level alert and cancels its pending
 * auto-dismiss timer. The alert banner's own close button drives it, on the
 * embed as much as in the authenticated studio. ctx is the first positional
 * parameter.
 */
export const dismissMapAlert: StudioToolDefinition<"studio.alert.dismiss"> = {
  handler: (ctx) => {
    clearPendingTimer(ctx.ui);
    ctx.ui.getState().setMapAlert(null);

    return { ok: true, summary: "Dismissed the map alert." };
  },
};
