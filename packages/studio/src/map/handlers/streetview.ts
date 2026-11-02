import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * openStreetview opens the Street View panorama at the given [lng, lat]. An agent-supplied
 * drop point is validated identically to a pegman drop, since both arrive through the same
 * published position schema. Street View is a viewer-only action (it writes only the UI store,
 * never server state), so it works for a real embedded visitor and in the owner's preview, not
 * just the authenticated app. Its visibility is gated separately at the control-visibility
 * layer: the pegman renders only where the surface's `withStreetviewControl` is on and a Maps
 * key is configured. ctx is the first positional parameter.
 */
export const openStreetview: StudioToolDefinition<"studio.streetview.open"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setStreetview(input);

    return { ok: true, summary: `Opened Street View at ${input.lng}, ${input.lat}.` };
  },
};

/**
 * moveStreetview updates the Street View open position as the walker steps forward in the
 * panorama: the Maps SDK fires position_changed and the modal dispatches this tool, so the UI
 * store mirrors the panorama position and the mini-map (which anchors on the store value)
 * follows the walk. It takes the same position as the open tool (same shape, same
 * validation), so an agent-driven move and a human-driven step share the same write path.
 * Viewer-only (UI-store write), so it works in a real embed and the owner's preview. ctx is
 * the first positional parameter.
 */
export const moveStreetview: StudioToolDefinition<"studio.streetview.move"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setStreetview(input);

    return { ok: true, summary: `Moved Street View to ${input.lng}, ${input.lat}.` };
  },
};

/**
 * closeStreetview closes the Street View panorama by clearing the open
 * position. Viewer-only: it writes the UI store and nothing else.
 */
export const closeStreetview: StudioToolDefinition<"studio.streetview.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setStreetview(null);

    return { ok: true, summary: "Closed Street View." };
  },
};

/**
 * setStreetviewCoverage shows or hides the Street View coverage raster overlay
 * on the map (drawn while the pegman is being dragged). It is a client tool
 * driving the map surface, so it guards on a mounted map and returns a
 * structured failure rather than throwing when none is present. Viewer-only: it
 * drives the map surface and writes nothing to the server. ctx is the first
 * positional parameter.
 */
export const setStreetviewCoverage: StudioToolDefinition<"studio.streetview.coverage.set"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.setStreetviewCoverage(input.visible);

    return {
      ok: true,
      summary: input.visible ? "Showed Street View coverage." : "Hid Street View coverage.",
    };
  },
};

/**
 * setStreetviewCorridor draws or clears the Street View corridor band on the map: the embed
 * surface's droppable zone, a soft band along the active itinerary shown while the pegman is
 * dragged, alongside the coverage overlay so a visitor sees both where they may drop and where
 * Street View exists. A client tool driving the map surface, so it guards on a mounted map and
 * returns a structured failure rather than throwing when none is present. Viewer-only: it
 * drives the map surface and writes nothing to the server. ctx is the first positional
 * parameter.
 */
export const setStreetviewCorridor: StudioToolDefinition<"studio.streetview.corridor.set"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.setStreetviewCorridor(input.lines, input.radiusMeters);

    return {
      ok: true,
      summary: input.lines ? "Showed the Street View corridor." : "Hid the Street View corridor.",
    };
  },
};
