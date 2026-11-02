import type { ToolFailure } from "../../bus/rules/types.js";
import { resolveActivityId } from "../../data/handlers/activityResolve.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { draftSurfaceNames, holdDuringDraftCommit } from "../rules/draftSurface.js";
import { leaveForSurface, openItinerarySurface } from "./surfaceOpen.js";

/**
 * clearSuggestionResults drops the generated candidates, the accumulated seen-seed exclude
 * pool and the previewed selection, and resets the status to idle on the open suggest session.
 *
 * Every generation input (activity, route type, distance, ascent, speed, start, end) changes
 * what the server would return, so pinned seeds only reproduce when the inputs are unchanged:
 * the moment one changes, the existing candidates and the kept set are stale and must be
 * cleared so a regenerate starts from a clean pool. Calling setSuggestionCandidates with two
 * empty lists clears the candidate list AND the seen-seed set in one store write, and, since
 * `exhausted` defaults false there, also lifts a stale "no more suggestions" flag so a widened
 * constraint re-enables the generate button; selectSuggestionCandidate(null) clears the
 * previewed selection so the map preview-sync hook drops the line reactively. A no-op when no
 * session is open (the setters guard that), so the input setters can call it unconditionally.
 */
const clearSuggestionResults = (ctx: StudioToolContext): void => {
  const ui = ctx.ui.getState();
  ui.setSuggestionCandidates([], []);
  ui.selectSuggestionCandidate(null);
  // Reset the flow to idle so a stale "ready"/"error" status does not linger past
  // an input change: the generate button + banner read the status.
  ui.setSuggestionStatus({ kind: "idle" });
};

/**
 * suggestOpen opens the suggest-itineraries surface in the studio, seeding a
 * fresh session and flipping the studio sidenav body to the suggest slot. It
 * mirrors import.open: openSuggest seeds the session the shell reads, and
 * setOpenContent("suggest") mounts the surface off the store's open-content slot. The open
 * writes nothing else: the open itinerary's slot and the url's detail keys (`creating`,
 * `itinerary_id`) stand behind the surface as `studio.itinerary.createOpen` leaves them. A
 * discard is then back on the itinerary the reader came from with no click, and a commit lands
 * on the itinerary it made.
 *
 * The co-pilot's open (ctx.origin === "agent") is HEADLESS: the session seeds so the
 * parameter setters, generate, and the map preview-sync have state to work against, but
 * no panel opens (the candidates render as an interactive card in the conversation)
 * and no start pick arms: the run supplies coordinates, and an armed pick would lock the map
 * cursor on a click nobody makes. It takes no surface, so it asks about no armed edit either.
 * It uses the tool name `studio.itinerary.suggestOpen` because the create-or-import dispatch
 * sites reference that string.
 *
 * Over the suggest surface that shows, an open keeps the session as it is. A session ends as its
 * surface leaves the screen, so the one session that stands with no surface is the one a run
 * seeded: a human open shows the surface over it and keeps it, and the summary says the surface
 * was shown over the session the run prepared. The answer's members say the same to a caller:
 * `seeded` is true for a fresh session, and `shown` is true when this call put the surface on
 * screen, which a headless open never does.
 *
 * A human open leaves what the slot was showing through {@link leaveForSurface}: an import that
 * shows ends with its session, and a staged draft or an armed edit (a zone's create or reshape,
 * or an edit of the itinerary behind) is asked about first. A decline answers
 * `confirmation-denied` and opens nothing, and a draft whose commit is out answers `conflict`.
 */
export const suggestOpen: StudioToolDefinition<"studio.itinerary.suggestOpen"> = {
  handler: async (ctx, input) => {
    const headless = ctx.origin === "agent";
    const showing = ctx.ui.getState().openContent === "suggest";

    // Re-opening an OPEN session keeps it as it is. Seeding a fresh session would silently
    // discard the parameters set since it opened: the start, the distance, the ascent and the
    // activity a caller had just set. The co-pilot's re-open stays headless.
    if (ctx.ui.getState().suggestSession && (showing || headless)) {
      return {
        data: { seeded: false, shown: false },
        ok: true,
        summary: `The ${draftSurfaceNames.suggest} surface is already open.`,
      };
    }

    if (headless) {
      ctx.ui.getState().openSuggest({ picking: null });

      // The summary doubles as the activity row's label in the transcript, so it
      // reads as the step the user is watching happen, not as an internal note
      // about which session shape opened.
      return {
        data: { seeded: true, shown: false },
        ok: true,
        summary: "Preparing route suggestions.",
      };
    }

    const kept = await leaveForSurface(ctx, "studio.itinerary.suggestOpen", "suggest", input);
    if (kept) {
      return kept;
    }

    // A human open over the session a run seeded shows the surface over it (it is how the
    // suggestions card's pick reveals the staging step).
    if (ctx.ui.getState().suggestSession) {
      openItinerarySurface(ctx, "suggest");

      return {
        data: { seeded: false, shown: true },
        ok: true,
        summary: `Showed the ${draftSurfaceNames.suggest} surface over the session the co-pilot prepared.`,
      };
    }

    ctx.ui.getState().openSuggest();
    openItinerarySurface(ctx, "suggest");

    return {
      data: { seeded: true, shown: true },
      ok: true,
      summary: `Opened the ${draftSurfaceNames.suggest} surface.`,
    };
  },
};

/**
 * suggestSessionClosed answers the `no-session` refusal of a verb aimed at a suggest session that
 * is not open, and null while one is.
 *
 * The store's setters are no-ops while no session is open, so a verb that answered `ok` there
 * would tell a caller that set the start, the distance, the ascent and the activity before
 * opening the surface that each write had worked, until generate answered
 * "no activity selected". A write that went nowhere says so, and says what to do about it,
 * because the ordering is not guessable from the tool names.
 *
 * The refusal names the verb, as the import's gate does, and stops at the verb to call first:
 * a caller that asked to discard is not told to set parameters.
 */
const suggestSessionClosed = (ctx: StudioToolContext, verb: string): ToolFailure | null =>
  ctx.ui.getState().suggestSession
    ? null
    : {
        // The bus's code for a verb aimed at a session that is not open: an ordering mistake,
        // where `conflict` names a write that lost a race.
        code: "no-session",
        error: `${verb}: the suggest surface is not open; open it with studio.itinerary.suggestOpen first`,
        ok: false,
      };

/**
 * requireSuggestSession is the gate every verb that writes an open suggest session starts with:
 * the parameter setters, the map pick, the staging setters, the discard and the draft's clear. It
 * answers null while a session is open and no commit of its draft is out, the `no-session`
 * refusal while none is open ({@link suggestSessionClosed}), and the `conflict` refusal while its
 * commit is out ({@link holdDuringDraftCommit}): the commit sent the session as it stood, so a
 * write made meanwhile reaches no itinerary.
 *
 * @param verb - The verb's own words for the refusal, as in `set suggestion start`.
 */
export const requireSuggestSession = (ctx: StudioToolContext, verb: string): ToolFailure | null =>
  suggestSessionClosed(ctx, verb) ?? holdDuringDraftCommit(ctx, "suggest", verb);

/**
 * setActivity sets the resolved activity id on the open suggest session (null
 * clears it). The activity scopes routing, so a previously-generated
 * candidate would not reproduce under a new activity: changing it clears the
 * candidates, the seen-seed exclude pool, and the previewed selection so a
 * regenerate starts clean.
 */
export const setActivity: StudioToolDefinition<"studio.itinerary.suggest.setActivity"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion activity");
    if (closed) {
      return closed;
    }

    if (input.activityId === null) {
      ctx.ui.getState().setSuggestActivity(null);
      clearSuggestionResults(ctx);

      return { ok: true, summary: "Cleared the suggestion activity." };
    }

    // Resolve against the live catalog rather than storing the string given.
    // Stored unchecked, a caller's "HIKING_AND_TRAIL" would report success here
    // and fail calls later inside generate, which names a different tool and a
    // different noun than the write that caused it.
    const resolved = resolveActivityId(ctx, input.activityId);
    if ("failure" in resolved) {
      return resolved.failure;
    }

    ctx.ui.getState().setSuggestActivity(resolved.id);
    clearSuggestionResults(ctx);

    return { ok: true, summary: `Set the suggestion activity to ${resolved.id}.` };
  },
};

/**
 * setRouteType switches the route shape (loop vs. point-to-point) on the open
 * suggest session. The shape changes what the server returns (and whether an end
 * point rides the input), so it clears the candidates, the seen-seed pool, and
 * the previewed selection.
 */
export const setRouteType: StudioToolDefinition<"studio.itinerary.suggest.setRouteType"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion route type");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestRouteType(input.routeType);
    clearSuggestionResults(ctx);

    return { ok: true, summary: `Set the suggestion route type to ${input.routeType}.` };
  },
};

/**
 * setDistance sets the target distance in meters on the open suggest session.
 * The distance shapes the route, so a generated candidate would not reproduce at
 * a new target: changing it clears the candidates, the seen-seed pool, and the
 * previewed selection.
 */
export const setDistance: StudioToolDefinition<"studio.itinerary.suggest.setDistance"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion distance");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestDistance(input.distanceMeters);
    clearSuggestionResults(ctx);

    return {
      ok: true,
      summary: `Set the suggestion target distance to ${input.distanceMeters} m.`,
    };
  },
};

/**
 * setAscent sets the target ascent in meters on the open suggest session (null =
 * the activity default, so the candidates are ranked by distance alone). The
 * ascent biases candidate ranking, so changing it clears the candidates, the
 * seen-seed pool, and the previewed selection.
 */
export const setAscent: StudioToolDefinition<"studio.itinerary.suggest.setAscent"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion ascent");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestAscent(input.ascentMeters);
    clearSuggestionResults(ctx);

    return {
      ok: true,
      summary:
        input.ascentMeters === null
          ? "Cleared the suggestion target ascent."
          : `Set the suggestion target ascent to ${input.ascentMeters} m.`,
    };
  },
};

/**
 * setSpeed sets the travel-speed override in km/h on the open suggest session
 * (null = the activity default). The speed adjusts the estimated duration on the
 * returned candidates, so changing it clears the candidates, the seen-seed pool,
 * and the previewed selection so the durations are recomputed on the next
 * generate.
 */
export const setSpeed: StudioToolDefinition<"studio.itinerary.suggest.setSpeed"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion speed");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestSpeed(input.speedKmh);
    clearSuggestionResults(ctx);

    return {
      ok: true,
      summary:
        input.speedKmh === null
          ? "Cleared the suggestion speed override."
          : `Set the suggestion speed to ${input.speedKmh} km/h.`,
    };
  },
};

/**
 * setStart sets the start map point ([lng, lat]) on the open suggest session.
 * The start anchors every candidate, so changing it clears the candidates, the
 * seen-seed pool, and the previewed selection. It also clears the picking slot
 * (setSuggestPicking(null)) because a placement completes the one-shot pick:
 * the map hook armed the point-pick when picking became "start", and writing the
 * point disarms it.
 */
export const setStart: StudioToolDefinition<"studio.itinerary.suggest.setStart"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion start");
    if (closed) {
      return closed;
    }

    const ui = ctx.ui.getState();
    ui.setSuggestStart([input.lngLat[0], input.lngLat[1]]);
    ui.setSuggestPicking(null);
    clearSuggestionResults(ctx);

    return { ok: true, summary: "Set the suggestion start point." };
  },
};

/**
 * setEnd sets the end map point ([lng, lat], null clears it) on the open suggest
 * session, used only for a point-to-point route. Like the start, the end shapes
 * every candidate, so changing it clears the candidates, the seen-seed pool, and
 * the previewed selection, and clears the picking slot since a placement
 * completes the one-shot pick.
 */
export const setEnd: StudioToolDefinition<"studio.itinerary.suggest.setEnd"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion end");
    if (closed) {
      return closed;
    }

    const ui = ctx.ui.getState();
    ui.setSuggestEnd(input.lngLat === null ? null : [input.lngLat[0], input.lngLat[1]]);
    ui.setSuggestPicking(null);
    clearSuggestionResults(ctx);

    return {
      ok: true,
      summary:
        input.lngLat === null
          ? "Cleared the suggestion end point."
          : "Set the suggestion end point.",
    };
  },
};

/**
 * beginPick arms a one-shot map-pick for the start or end point on the open
 * suggest session by writing the picking slot. It only sets state: the app's
 * suggestion-picking hook reads `session.picking` and arms the map's
 * PointPickEngine reactively (locking the cursor + mounting the tooltip), so the
 * handler never touches ctx.map. The matching setStart/setEnd clears the slot
 * when the click resolves.
 */
export const beginPick: StudioToolDefinition<"studio.itinerary.suggest.beginPick"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "begin suggestion pick");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestPicking(input.target);

    return { ok: true, summary: `Arming a map pick for the ${input.target} point.` };
  },
};

/**
 * cancelPick disarms an armed map-pick on the open suggest session by clearing
 * the picking slot. Like beginPick it only sets state: the picking hook reads
 * the cleared slot and disarms the map's PointPickEngine reactively (releasing
 * the cursor + tearing the tooltip down), so the handler never touches ctx.map.
 */
export const cancelPick: StudioToolDefinition<"studio.itinerary.suggest.cancelPick"> = {
  handler: (ctx) => {
    // Disarming a pick writes nothing a commit sends, so it is not held.
    const closed = suggestSessionClosed(ctx, "cancel suggestion pick");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestPicking(null);

    return { ok: true, summary: "Cancelled the map pick." };
  },
};
