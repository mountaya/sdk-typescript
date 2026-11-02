import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * togglePanel opens the named floating panel, or closes it when it is
 * already open. Only one panel is open at a time, so toggling one panel open
 * implicitly replaces whichever was open. It is a view-level display verb
 * that writes only the UI store. ctx is the first positional parameter.
 */
export const togglePanel: StudioToolDefinition<"studio.panel.toggle"> = {
  handler: (ctx, input) => {
    const current = ctx.ui.getState().openPanel;
    const next = current === input.panel ? null : input.panel;
    ctx.ui.getState().setOpenPanel(next);

    return {
      ok: true,
      summary: next ? `Opened the ${next} panel.` : `Closed the ${input.panel} panel.`,
    };
  },
};

/**
 * closePanel dismisses whichever floating panel is open, and is a no-op when
 * none is. It is deliberately IDEMPOTENT where toggle is not: dismissal
 * fires from several places at once (an outside click, and any map control
 * the user reaches for next), and a toggle dispatched against an
 * already-closed panel would re-OPEN it. Every dismissal path therefore
 * routes through this verb, and the toggle stays reserved for the two
 * control buttons that own a panel's open/close. Like toggle it only writes
 * the UI store. ctx is the first positional parameter.
 */
export const closePanel: StudioToolDefinition<"studio.panel.close"> = {
  handler: (ctx) => {
    const current = ctx.ui.getState().openPanel;
    ctx.ui.getState().setOpenPanel(null);

    return {
      ok: true,
      summary: current ? `Closed the ${current} panel.` : "No panel was open.",
    };
  },
};
