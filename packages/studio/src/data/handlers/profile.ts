import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * setProfileMarker drops (or clears) the map marker that echoes the elevation
 * profile's hovered position, so the point under the chart cursor is shown on
 * the map. The follow-marker is available to every viewer: no entitlement
 * gates this seam, and the surfaces `profile-insights` gates (the elevation
 * panel's enrichment-derived surface and way-type rows and bars) live in their
 * own components and tools. This handler is a thin pass-through: it guards on a
 * mounted map and drives ctx.map.setProfileMarker, returning a structured
 * failure rather than throwing when no map is present. ctx is the first
 * positional parameter.
 */
export const setProfileMarker: StudioToolDefinition<"studio.itinerary.profileMarker.set"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.setProfileMarker(input.lngLat, input.icon ?? null);

    return {
      ok: true,
      summary: input.lngLat ? "Placed the profile marker." : "Cleared the profile marker.",
    };
  },
};

/**
 * setProfileSheet opens the elevation profile's bottom sheet to a snap point on a
 * compact viewport: `peek` (the characteristics strip alone), `half` (+ the
 * elevation chart), or `full` (+ the surface and way-type analysis bars).
 *
 * It is the touch-reachable replacement for the desktop profile's hover reveal: a
 * phone has no hover, so the analysis bars would otherwise be unreachable. It writes
 * only the UI store, and is inert on a desktop layout, which renders the fixed dock.
 * ctx is the first positional parameter.
 */
export const setProfileSheet: StudioToolDefinition<"studio.itinerary.profile.sheet.set"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setProfileSheetSnap(input.snap);

    return { ok: true, summary: `Opened the elevation profile to ${input.snap}.` };
  },
};

/**
 * setProfilePace sets, or clears, the reader's own travel pace for the open
 * itinerary, so the profile's duration, its per-segment rows and its hover speed
 * cell are all read at a rate THEY named rather than the one the author committed.
 *
 * It writes the UI store and nothing else. No itinerary is mutated, no request is
 * made from here (the surface watches the override and asks the server for the
 * re-time), and nothing is persisted, which is what makes this safe to offer an
 * anonymous embed visitor. A null pace is the way back: the committed figures are
 * still in the itinerary store, so dropping the override restores them with no
 * refetch.
 *
 * The override is keyed to the itinerary it was entered against, read off the
 * active itinerary here, so opening a different route shows the author's pace
 * without anything having to clear it. A pace set with no itinerary open is
 * refused as `no-session` rather than stored against nothing: it is an ordering
 * mistake, not a fault. Clearing one is accepted either way, so a surface
 * unmounting never has to check first. ctx is the first positional parameter.
 */
export const setProfilePace: StudioToolDefinition<"studio.itinerary.profile.pace.set"> = {
  handler: (ctx, input) => {
    if (input.speedKmh === null) {
      ctx.ui.getState().setProfilePace(null);

      return { ok: true, summary: "Cleared the reader's pace; showing the author's figures." };
    }

    const itineraryId = ctx.ui.getState().activeItinerary?.id;
    if (!itineraryId) {
      return { code: "no-session", error: "no itinerary is currently open", ok: false };
    }

    ctx.ui.getState().setProfilePace({ itineraryId, speedKmh: input.speedKmh });

    return { ok: true, summary: `Reading the itinerary at ${input.speedKmh} km/h.` };
  },
};
