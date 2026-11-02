import type { Geometry, LineString, Position } from "geojson";

import { DIRECTIONS_VIA_MAX, extractLines, segmentLineCoordinates } from "@mountaya/elements/geo";

import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { selectSuggestionSession } from "../../chrome/rules/agentSelectors.js";
import type { UiState } from "../../chrome/stores/uiStore.js";
import { requireData } from "../../data/handlers/graphql.js";
import { teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import {
  activityForId,
  defaultSpeedForActivity,
  seedFromCoordinates,
} from "../../segments/rules/engine.js";
import { simplifyToVias } from "../../segments/rules/viaSimplify.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { toDataActivity } from "../rules/activity.js";
import {
  draftSessionIdentity,
  holdDuringDraftCommit,
  holdsDraftSession,
} from "../rules/draftSurface.js";
import { type ItineraryDraft, routedSegmentToDraft } from "../rules/import.js";
import {
  graphqlRouteToLiveRoute,
  type LiveSegmentRouteAnalysis,
  type LiveSegmentRouteElevation,
  routeLineOf,
} from "../rules/liveSegment.js";
import { lngLatOf } from "../rules/lngLat.js";
import {
  buildSuggestionsInput,
  mergeCandidates,
  pointToPointShortfall,
  SUGGESTION_TARGET_COUNT,
  type SuggestionCandidate,
  type SuggestionSession,
  type SuggestionStatus,
  selectedCandidate,
} from "../rules/suggest.js";
import { dropDraftSelection } from "./itinerarySelection.js";
import {
  askToDropDraft,
  leaveForSurface,
  openItinerarySurface,
  ownsDraftSurface,
} from "./surfaceOpen.js";

/**
 * candidateMissing is the refusal a verb that names a candidate answers when there is none to
 * act on: `no-session` with no suggest session open, `not-found` for a seed the batch does not
 * hold, and null when the candidate exists.
 *
 * The store's writes for an unknown seed are no-ops, or record a selection that names nothing,
 * so a verb that answered `ok` there told its caller a candidate had been previewed or kept.
 *
 * @param verb - The verb's own words for the refusal, as in `keep suggestion`.
 */
const candidateMissing = (
  ctx: StudioToolContext,
  verb: string,
  seed: number,
): ToolFailure | null => {
  const session = selectSuggestionSession(ctx.ui.getState());
  if (!session) {
    return { code: "no-session", error: `${verb}: no open suggest session`, ok: false };
  }

  return session.candidates.some((candidate) => candidate.seed === seed)
    ? null
    : { code: "not-found", error: `${verb}: seed ${seed} is not in the batch`, ok: false };
};

/**
 * select sets which generated candidate the map preview draws, by its seed. It only writes the
 * selection: the suggestion preview-sync hook reads the selected candidate and paints its route
 * (plus the start/end pins) reactively through setItineraryPreview, so the handler never
 * touches ctx.map. It is the click-to-preview a result row drives.
 */
export const select: StudioToolDefinition<"studio.itinerary.suggest.select"> = {
  handler: (ctx, input) => {
    const missing = candidateMissing(ctx, "select suggestion", input.seed);
    if (missing) {
      return missing;
    }

    const ui = ctx.ui.getState();
    ui.selectSuggestionCandidate(input.seed);

    // An agent-origin select is the deliberate pick the delegated "choose for
    // me" flow performs, recorded so startFrom's uninvited-staging gate can
    // tell delegation from a run staging straight off a generate. A human
    // select (a card hover, a panel row) records nothing: human picks stage
    // through their own click chain.
    if (ctx.origin === "agent") {
      ui.setSuggestAgentSelected(true);
    }

    return { ok: true, summary: `Previewing candidate ${input.seed}.` };
  },
};

/**
 * toggleKeep flips the kept flag of one candidate (matched by seed) so a regenerate reproduces
 * it. The store enforces the cap: a flip that would push the kept count past SUGGESTION_MAX_KEPT
 * is a no-op, so a regenerate always leaves fresh slots. The handler therefore reads the session
 * again after the toggle and reports whether the flag flipped: when the candidate stays unkept
 * after a keep attempt the cap was hit, and the summary says so (still an ok result, since the
 * no-op is the intended cap behavior, not a failure). The answer's `kept` is the flag once the
 * call has run, and `capped` is true for the keep the cap refused.
 */
export const toggleKeep: StudioToolDefinition<"studio.itinerary.suggest.toggleKeep"> = {
  handler: (ctx, input) => {
    const missing = candidateMissing(ctx, "keep suggestion", input.seed);
    if (missing) {
      return missing;
    }

    const before = selectSuggestionSession(ctx.ui.getState())?.candidates.find(
      (candidate) => candidate.seed === input.seed,
    );
    ctx.ui.getState().toggleSuggestionKeep(input.seed);
    const after = selectSuggestionSession(ctx.ui.getState())?.candidates.find(
      (candidate) => candidate.seed === input.seed,
    );

    // A keep attempt that left the flag unchanged means the store refused the
    // flip at the keep cap: report it so the caller learns the pin did not take
    // rather than reading a misleading "kept" summary.
    if (before && after && before.kept === false && after.kept === false) {
      return {
        data: { capped: true, kept: false },
        ok: true,
        summary: `Candidate ${input.seed} not kept: the keep cap was reached.`,
      };
    }

    const kept = after?.kept === true;

    return {
      data: { capped: false, kept },
      ok: true,
      summary: kept
        ? `Keeping candidate ${input.seed} across regenerate.`
        : `Stopped keeping candidate ${input.seed}.`,
    };
  },
};

/**
 * SuggestRequest is one request of the open suggest session, and what tells it from the next.
 */
interface SuggestRequest {
  /** Whether this request is still the one the session waits on. */
  isLatest: () => boolean;
  /** The refusal a request answers once another thing replaced it. */
  superseded: ToolFailure;
}

/**
 * openSuggestRequest marks the open suggest session as waiting on a request and answers the
 * means to tell, once it settles, whether the session still waits on it.
 *
 * The mark is the `generating` status itself: the store keeps the object it is handed until
 * something else writes the status, so the object is the request's identity. Every parameter
 * setter writes `idle`, a later request writes its own mark and a discard closes the session,
 * so each of them replaces this one. A request that was replaced writes nothing and answers
 * `no-session`, as the import preview's does.
 *
 * @param verb - The verb's own words for the refusal, as in `generate suggestions`.
 */
const openSuggestRequest = (ctx: StudioToolContext, verb: string): SuggestRequest => {
  const generating: SuggestionStatus = { kind: "generating" };

  ctx.ui.getState().setSuggestionStatus(generating);

  return {
    isLatest: () => selectSuggestionSession(ctx.ui.getState())?.status === generating,
    superseded: {
      code: "no-session",
      error: `${verb}: a changed parameter, a later request or a discard replaced this one before it answered`,
      ok: false,
    },
  };
};

/**
 * generatedAnswer is what `studio.itinerary.suggest.generate` answers for the batch it landed:
 * the count in the summary a reader sees, and each candidate's figures in `data`, which only
 * the model reads.
 */
const generatedAnswer = (
  candidates: readonly SuggestionCandidate[],
): ToolResult<StudioToolOutputs["studio.itinerary.suggest.generate"]> => {
  const count = candidates.length;

  // The per-candidate metrics ride `data`, never the summary. The card
  // already shows them to the user, and a summary that recites them is a
  // summary a weaker model pastes into its reply, which lists the batch
  // twice, once as the interactive card and once as prose beneath it. In
  // `data` they stay available for a DELEGATED pick ("choose the flattest")
  // without sitting in the sentence the model is composing from. Bounded:
  // the batch is at most SUGGESTION_TARGET_COUNT plus the kept seeds it
  // reproduces.
  const candidateFacts = candidates.map((candidate) => ({
    ascentMeters: Math.round(candidate.ascentMeters),
    color: candidate.color,
    distanceMeters: Math.round(candidate.distanceMeters),
    durationSeconds: Math.round(candidate.durationSeconds),
    seed: candidate.seed,
  }));

  return {
    // `data` is the model's channel: the transcript never renders it. The
    // directive rides here rather than in the summary because the summary is
    // ALSO the activity row's label in the user's transcript, and a user who
    // expands that row should not be reading instructions addressed to the
    // model.
    data: {
      candidates: candidateFacts,
      count,
      next:
        count === 0
          ? "Nothing was generated: widen the distance or ascent, or move the start."
          : "These routes are ALREADY displayed to the user as an interactive card in this conversation, with each route's distance, ascent and duration. Do NOT list, describe, or number them in your reply. END your turn now with ONE short sentence inviting the user to hover a route and pick one. Do NOT call select or startFrom unless the user explicitly asked you to choose for them.",
    },
    ok: true,
    // User-facing: this is the activity row's label.
    summary:
      count === 0
        ? "Generated 0 route suggestions."
        : `Generated ${count} route suggestion${count === 1 ? "" : "s"}.`,
  };
};

/**
 * generate is the Data API call behind both the first generate and a regenerate: the
 * include/exclude seed directives buildSuggestionsInput derives make the two identical.
 *
 * It refuses with a structured failure and no request when the Data API seam is absent
 * (requireData), no session is open, a commit of the session's draft is out
 * ({@link holdDuringDraftCommit}), the activity, the start or (for a point-to-point route) the
 * end is not set, the distance is not positive, or a point-to-point target is shorter than the
 * straight line between its ends ({@link pointToPointShortfall}). It resolves the activity the
 * way the segment-edit propose does: it reads the catalog from the cache seam
 * (`{ kind: "activities" }`), resolves the activity by id (activityForId), then maps its REST
 * slug to the Data API enum (toDataActivity); a missing catalog or an unknown activity is a
 * failure.
 *
 * It marks the session `generating`, builds the input, awaits the suggestions query, folds the
 * returned routes into the session through mergeCandidates (keeping the kept flags and
 * accumulating the seen-seed pool), and marks the session `ready`. The session is read again
 * after the await so a concurrent input change is not overwritten by a stale snapshot, and a
 * request that a parameter, a later generate or a discard replaced writes nothing
 * ({@link openSuggestRequest}). On a throw, it marks the session `error` and returns a failure.
 */
export const generate: StudioToolDefinition<"studio.itinerary.suggest.generate"> = {
  handler: async (ctx, input) => {
    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    const session = selectSuggestionSession(ctx.ui.getState());
    if (!session) {
      return {
        code: "no-session",
        error: "generate suggestions: no open suggest session",
        ok: false,
      };
    }

    // The routes a generate folds in land in a session its commit closes as it lands.
    const held = holdDuringDraftCommit(ctx, "suggest", "generate suggestions");
    if (held) {
      return held;
    }

    if (session.activityId === null) {
      return {
        code: "invalid-input",
        error: "generate suggestions: no activity selected",
        ok: false,
      };
    }

    if (session.distanceMeters <= 0) {
      return {
        code: "invalid-input",
        error: "generate suggestions: a positive target distance is required",
        ok: false,
      };
    }

    if (session.start === null) {
      return {
        code: "invalid-input",
        error: "generate suggestions: a start point is required",
        ok: false,
      };
    }

    if (session.routeType === "point_to_point" && session.end === null) {
      return {
        code: "invalid-input",
        error: "generate suggestions: an end point is required for a point-to-point route",
        ok: false,
      };
    }

    // A route is never shorter than the straight line between its ends, which the API refuses:
    // said here, with the figure to reach, rather than as a round trip.
    const straightLine = pointToPointShortfall(session);
    if (straightLine !== null) {
      return {
        code: "invalid-input",
        error: `generate suggestions: the target distance is shorter than the straight line from the start to the end (${straightLine} m)`,
        ok: false,
      };
    }

    // Resolve the activity from the catalog the useActivities cache holds (the
    // session carries only the activity UUID), then map its REST slug to the
    // Data-API enum the query expects: the same UUID → slug → toDataActivity path
    // the segment-edit propose and the directions call take. A missing catalog or
    // an unknown activity cannot route, so it is a failure rather than a request.
    const categories = ctx.api?.cache.get({ kind: "activities" });
    const activity = categories ? activityForId(categories, session.activityId) : null;
    if (!activity) {
      return {
        code: "not-found",
        error: "generate suggestions: the selected activity is not in the catalog",
        ok: false,
      };
    }

    const dataSlug = toDataActivity(activity.slug);

    // The activity's default travel speed (km/h) backs the duration estimate when
    // the user left the speed override unset: without it the server computes a
    // near-zero duration and every candidate row reads "0 min". The session's own
    // speed still wins when set.
    const defaultSpeedKmh = defaultSpeedForActivity(activity.capabilities);

    const request = openSuggestRequest(ctx, "generate suggestions");

    try {
      const query = buildSuggestionsInput(session, dataSlug, defaultSpeedKmh);
      const result = await resolved.client.data.suggestions(query);

      // The batch is for the inputs this request read. A parameter changed since, a later
      // generation or a discard replaced it, and it lands nowhere: written, it would put
      // routes for another start or distance over the cleared list and call the session ready.
      if (!request.isLatest()) {
        return request.superseded;
      }

      // Re-read the session AFTER the await so the fold runs against the live state (a kept
      // flag toggled while the request was out), not the pre-request snapshot.
      const after = selectSuggestionSession(ctx.ui.getState());
      const merged = mergeCandidates(
        after?.candidates ?? [],
        after?.seenSeeds ?? [],
        result.routes,
      );

      // The server returned fewer routes than asked for: there are no more
      // distinct routes for the current constraints, so the form nudges the user
      // to widen the distance/ascent and gates a futile regenerate. Measured on the
      // raw response, not the merged list (merge reproduces kept seeds on top).
      const exhausted = result.routes.length < SUGGESTION_TARGET_COUNT;

      const ui = ctx.ui.getState();
      ui.setSuggestionCandidates(merged.candidates, merged.seenSeeds, exhausted);
      // Preview the first candidate so a fresh batch lands with a route already drawn
      // on the map and its elevation profile shown: a DISPLAY selection, not a keep,
      // so the pin checkbox stays unchecked. A zero-candidate batch previews nothing.
      ui.selectSuggestionCandidate(merged.candidates[0]?.seed ?? null);
      // A fresh batch stales any delegated pick: the run must deliberately
      // re-select before it may stage, so a leftover delegation cannot grab a
      // candidate the user never saw.
      ui.setSuggestAgentSelected(false);
      // Record what this batch is for, so a pick applies the run's own reading of
      // the ask rather than the picking surface inferring one. Re-stated on every
      // generate (including a regenerate) so a batch never inherits the previous
      // one's purpose.
      ui.setSuggestTargetSegment(input.targetSegmentId ?? null);
      ui.setSuggestionStatus({ kind: "ready" });

      return generatedAnswer(merged.candidates);
    } catch (error) {
      if (!request.isLatest()) {
        return request.superseded;
      }

      const failure = failureFromThrown(error);

      // The session message is what the form's banner renders, so it carries the API's own
      // sentence when the throw brought one, and the technical line stays on the result.
      ctx.ui
        .getState()
        .setSuggestionStatus({ kind: "error", message: failure.detail ?? failure.error });

      return failure;
    }
  },
};

/**
 * PickSubject is what `applyCandidate` applies once its checks pass: the session and the candidate
 * the pick names, the open itinerary it changes, and the bus it changes it through.
 */
interface PickSubject {
  readonly bus: NonNullable<StudioToolContext["bus"]>;
  readonly candidate: SuggestionCandidate;
  readonly itinerary: NonNullable<UiState["activeItinerary"]>;
  readonly session: SuggestionSession;
}

/**
 * pickSubject runs the checks `applyCandidate` makes before it asks or sends anything, and
 * answers what the pick applies, or the refusal: `no-session` with no suggest session,
 * `not-found` for a seed the batch does not hold, `conflict` with no itinerary open, and
 * `internal` with no bus to apply the route through.
 */
const pickSubject = (ctx: StudioToolContext, seed: number): PickSubject | ToolFailure => {
  const state = ctx.ui.getState();
  const session = selectSuggestionSession(state);
  if (!session) {
    return { code: "no-session", error: "apply candidate: no open suggest session", ok: false };
  }

  const candidate = session.candidates.find((entry) => entry.seed === seed);
  if (!candidate) {
    return {
      code: "not-found",
      error: `apply candidate: seed ${seed} is not in the batch`,
      ok: false,
    };
  }

  const itinerary = state.activeItinerary;
  if (!itinerary) {
    return {
      code: "conflict",
      error: "apply candidate: no itinerary is open to apply the route to",
      ok: false,
    };
  }

  if (!ctx.bus) {
    return {
      code: "internal",
      error: "apply candidate: no bus to apply the route through",
      ok: false,
    };
  }

  return { bus: ctx.bus, candidate, itinerary, session };
};

/**
 * releaseStagedDraft asks before a pick drops the draft its session stages, and answers the
 * refusal when the reader keeps it, or null when the pick may go on.
 *
 * A pick that lands closes the suggest session, and a draft the session stages goes with it: the
 * name, the route and the choices the reader made in the draft editor. So it asks with the shared
 * unsaved-changes prompt ({@link askToDropDraft}), the one `studio.itinerary.suggest.clearDraft`
 * and the discard raise, and a decline answers `confirmation-denied` as theirs does, with nothing
 * sent and the session as it stood. A commit of the draft sent while the prompt stood answers
 * `conflict` once it is answered. A session that stages no draft drops nothing and is asked
 * nothing.
 */
const releaseStagedDraft = async (
  ctx: StudioToolContext,
  session: SuggestionSession,
  input: StudioToolInputs["studio.itinerary.suggest.applyCandidate"],
): Promise<ToolFailure | null> => {
  if (session.draft === null) {
    return null;
  }

  return askToDropDraft(
    ctx,
    "suggest",
    "apply candidate",
    "studio.itinerary.suggest.applyCandidate",
    input,
    "apply candidate declined: kept the staged draft and the batch",
  );
};

/**
 * applyCandidate applies a generated route to the OPEN itinerary, as a segment.
 *
 * This is the co-pilot conversation's pick, and it is deliberately NOT startFrom.
 * startFrom serves the suggest PANEL, where a candidate becomes a whole new
 * itinerary: it stages a draft with no persisted id and drives the panel to a
 * naming/visibility/Create step. Reused for a chat pick, it would take a user editing
 * their route, who asked the co-pilot for options and clicked one, onto that id-less
 * draft: the segment and waypoint lists would vanish (they render nothing for a null
 * source id), the header would relabel itself with the picked route's distance, and a
 * "Create itinerary" footer would appear for an itinerary they never asked to create.
 * A chat pick means something smaller and exact: change this route.
 *
 * Which change is the batch's own, recorded by the run at generate time and read
 * back here. A targeted batch reshapes that segment through the ordinary propose
 * path (a live, draggable edit the user saves), and an untargeted one appends a
 * new routed segment. Absent a recorded target the current selection stands in,
 * so a human who selected a segment and asked for options still gets a reshape.
 *
 * While the chain is out the session reports a request in flight, so the surface
 * that offered the pick can show that row landing rather than looking unresponsive
 * for the length of a routed create; a failure lowers it again and leaves the batch
 * pickable. It is a display signal only: nothing here relies on it to serialize
 * picks, which is the calling surface's own job.
 *
 * The suggest session closes on success: the candidates have served their purpose, and
 * leaving them live would keep painting alternatives over the route the user just
 * committed to. A suggest surface that was showing that session closes with it, so the slot
 * names no surface with nothing behind it.
 *
 * A reshape arms an edit of the open itinerary, and the itinerary behind a showing import or
 * suggest surface takes no edit. So a suggest surface that shows this session steps aside before
 * the reshape, which is where a pick that lands leaves the slot, and a reshape that is refused
 * puts it back over the batch, which stays pickable. An append arms nothing: the surface stays
 * until the segment has landed. A refusal that lands once the session is discarded puts nothing
 * back. One that lands on a session that stands and waits on another request, a parameter
 * changed meanwhile, puts the surface back and leaves the marker, which is that request's.
 * A reshape that lands on such a session leaves its surface aside for the edit it armed, and
 * ends the session, since a session ends as its surface leaves the screen; a session whose
 * surface shows again meanwhile stands.
 *
 * A session that stages a draft loses it to a pick that lands, so the pick asks first
 * ({@link releaseStagedDraft}). On a yes, or with nobody to ask, an edit armed on that draft
 * while the suggest surface shows ends before anything is sent. The yes is for the working copy
 * the session staged as it was asked: a session that stages another while the question is open
 * keeps it, and the pick answers `conflict` with nothing sent.
 */
export const applyCandidate: StudioToolDefinition<"studio.itinerary.suggest.applyCandidate"> = {
  handler: async (ctx, input) => {
    // A pick drops the session's draft, which waits while that draft's commit is out.
    const held = holdDuringDraftCommit(ctx, "suggest", "apply candidate");
    if (held) {
      return held;
    }

    const asked = pickSubject(ctx, input.seed);
    if ("ok" in asked) {
      return asked;
    }

    const questioned = draftSessionIdentity(ctx.ui.getState(), "suggest");
    const declined = await releaseStagedDraft(ctx, asked.session, input);
    if (declined) {
      return declined;
    }

    // The question is a round trip: what the pick applies is read again once it is answered,
    // the session it was asked on first.
    if (selectSuggestionSession(ctx.ui.getState())?.sessionId !== asked.session.sessionId) {
      return {
        code: "no-session",
        error: "apply candidate: the suggest session closed while the question was open",
        ok: false,
      };
    }

    // The answer is about the working copy the session staged as it was asked. Another one
    // staged since is a draft nobody was asked about, so it stands and the pick is refused.
    if (!holdsDraftSession(ctx.ui.getState(), "suggest", questioned)) {
      return {
        code: "conflict",
        error:
          "apply candidate: the suggest session staged another draft while the question was open",
        ok: false,
      };
    }

    const subject = pickSubject(ctx, input.seed);
    if ("ok" in subject) {
      return subject;
    }

    const { bus, candidate, itinerary, session } = subject;

    // The reader's word, or a studio with nobody to ask, ends the edit of the draft the pick
    // drops: left armed it would refuse the reshape, or stand on a draft that is closed.
    if (session.draft !== null && ownsDraftSurface(ctx, "suggest")) {
      teardownActiveEditSession(ctx);
    }

    // The candidate's route is a LineString (possibly collection-wrapped);
    // simplify it to the 2–45 vias a directions segment accepts, exactly as the
    // panel's startFrom does, so both paths hand the router the same shape.
    // simplifyToVias speaks GeoJSON Positions (open-ended arrays); the segment
    // tools speak fixed lng/lat pairs, so the ordinates are narrowed here, and a position that
    // states no finite pair is dropped before the simplification rather than routed through 0, 0.
    const pairs = segmentLineCoordinates(candidate.geometry).flatMap((position) => {
      const pair = lngLatOf(position);

      return pair === null ? [] : [pair];
    });
    const vias = simplifyToVias(pairs, DIRECTIONS_VIA_MAX).flatMap((position) => {
      const pair = lngLatOf(position);

      return pair === null ? [] : [pair];
    });

    // The batch's recorded target leads; the live selection stands in when it
    // recorded none. Either way the id must still name a segment of the OPEN
    // itinerary: a stale target (its segment deleted since the generate) falls
    // back to appending rather than failing the pick.
    const selection = ctx.ui.getState().selection;
    const selected = selection?.kind === "segment" ? selection.id : null;
    const wanted = session.targetSegmentId ?? selected;
    const targetSegmentId =
      wanted !== null && itinerary.segments.some((segment) => segment.id === wanted)
        ? wanted
        : null;

    // Mark the session as having a request out BEFORE the chain starts, so the surface
    // that offered the pick can show it landing: the chat card's picked row keys its
    // loader on this and its other rows go inert, which is the only feedback between
    // the tap and the settle (a routed create posts). `generating` is the session's
    // "a request of mine is in flight" marker (the panel's commit raises the same one
    // while it persists), not a claim that candidates are being produced.
    const request = openSuggestRequest(ctx, "apply candidate");

    // The session's own surface steps aside for a reshape, so the begin it dispatches is not
    // one behind a showing surface.
    const steppedAside = targetSegmentId !== null && ownsDraftSurface(ctx, "suggest");
    if (steppedAside) {
      ctx.ui.getState().setOpenContent(null);
    }

    const applied = targetSegmentId
      ? await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
          segmentId: targetSegmentId,
          vias,
        })
      : await bus.dispatch(ctx, "studio.itinerary.segment.create", {
          color: candidate.color,
          itineraryId: itinerary.id,
          mode: "directions",
          name: input.segmentName,
          vias,
        });

    if (!applied.ok) {
      // The chain is a round trip, and the reader may have discarded the session or asked
      // something else of it meanwhile.

      // The surface comes back over the session the pick stepped it aside for, while that
      // session stands and nothing took the slot. It is the pick that emptied the slot, so it
      // is the pick's to fill whatever the session waits on by now: a parameter changed
      // meanwhile leaves the session standing, and its surface would stay aside for good.
      const stands = selectSuggestionSession(ctx.ui.getState())?.sessionId === session.sessionId;
      if (steppedAside && stands && ctx.ui.getState().openContent === null) {
        ctx.ui.getState().setOpenContent("suggest");
      }

      // The marker is this pick's to lower only while the session still waits on it.
      if (!request.isLatest()) {
        return applied;
      }

      // The batch is untouched and still pickable, so lower the marker: left raised,
      // the card would stay inert forever on a pick that never landed and the user
      // could neither retry it nor choose another candidate.
      ctx.ui.getState().setSuggestionStatus({ kind: "ready" });

      return applied;
    }

    // Done with the batch: stop painting the alternatives over the route the user
    // just chose, and drop the preview the selection was driving. The session, its surface and
    // the preview are the pick's to close only while the session still waits on it: one the
    // reader discarded, opened again or changed a parameter of meanwhile is theirs, unless the
    // pick stepped its surface aside and nothing showed it again.
    if (request.isLatest()) {
      const owned = ownsDraftSurface(ctx, "suggest");
      if (owned) {
        dropDraftSelection(ctx, session.draft);
      }

      ctx.map?.setItineraryPreview(null);
      ctx.ui.getState().closeSuggest();
      if (owned) {
        ctx.ui.getState().setOpenContent(null);
      }
    } else if (
      steppedAside &&
      selectSuggestionSession(ctx.ui.getState())?.sessionId === session.sessionId &&
      ctx.ui.getState().openContent !== "suggest"
    ) {
      // The surface stays aside for the edit the reshape armed, and a session ends as its surface
      // leaves the screen, whatever it waits on: the request it waits on lands on nothing.
      ctx.map?.setItineraryPreview(null);
      ctx.ui.getState().closeSuggest();
    }

    return {
      ok: true,
      summary: targetSegmentId
        ? "Reshaped the segment from the chosen route: adjust the points and save."
        : `Added the chosen route as segment “${input.segmentName}”.`,
    };
  },
};

/**
 * RoutedBase is the routed 3D base a started-from draft seeds on: the routed line
 * + its metrics, plus the elevation summary and surface/way-type/slope analysis
 * (each null when the route carried none) the draft's first segment shows its
 * full profile from. The analysis/elevation ride in the persisted snake_case +
 * REST shape the panel reads, so routedSegmentToDraft sets them straight onto the
 * draft candidate.
 */
interface RoutedBase {
  analysis: LiveSegmentRouteAnalysis | null;
  distanceMeters: number;
  durationSeconds: number;
  elevation: LiveSegmentRouteElevation | null;
  routedGeometry: LineString;
}

/**
 * routedBaseFor resolves the routed 3D base a started-from draft seeds on, from the selected
 * candidate. The draft's first segment needs a 3D geometry it can show the profile from at once
 * and route again from on edit, plus the elevation and the analysis the profile's
 * characteristics and bars read.
 *
 * When the candidate's own geometry already carries elevation (a 3rd ordinate on its first
 * vertex), that geometry IS the routed base, the candidate's distance and duration are the
 * metrics, and the candidate's already-converted analysis and elevation ride through, with no
 * server call. Otherwise the simplified vias are routed once through the SAME non-persisting
 * directions seam the segment editor's directions mode uses (never the persisting
 * createSegment), and the routed line, its metrics and the route's analysis and elevation
 * (converted to the persisted shape through graphqlRouteToLiveRoute) come back from that. A
 * no-route response is null, which the caller surfaces as a failure leaving the candidates
 * intact.
 */
const routedBaseFor = async (
  ctx: StudioToolContext,
  candidateGeometry: Geometry,
  vias: Position[],
  candidateDistanceMeters: number,
  candidateDurationSeconds: number,
  candidateAnalysis: LiveSegmentRouteAnalysis,
  candidateElevation: LiveSegmentRouteElevation,
  activitySlug: string,
): Promise<RoutedBase | { failure: ToolFailure } | null> => {
  // Every line the candidate holds, laid end to end. A candidate is one LineString on the
  // wire, and that leaf is kept as it is, so the draft's routed line is the object the preview
  // painted. Several lines (a MultiLineString, a collection of tracks) become one over all of
  // their coordinates, as every reader of a segment's geometry walks them.
  const candidateLine: LineString | null =
    extractLines(candidateGeometry).length === 0 ? null : routeLineOf(candidateGeometry);

  // A 3D candidate already carries the elevation + analysis the profile needs, so
  // it is the routed base directly with the candidate's own metrics, and no routing
  // round-trip.
  const firstVertex = candidateLine?.coordinates[0];
  if (candidateLine && firstVertex !== undefined && firstVertex[2] !== undefined) {
    return {
      analysis: candidateAnalysis,
      distanceMeters: candidateDistanceMeters,
      durationSeconds: candidateDurationSeconds,
      elevation: candidateElevation,
      routedGeometry: candidateLine,
    };
  }

  // A 2D candidate must be routed once to obtain a 3D line + metrics + analysis.
  // Use the non-persisting directions query (the same seam the directions-mode
  // segment editor routes through), never createSegment, so nothing is persisted.
  // A missing seam is the seam's own failure, never a route that could not be found.
  const resolved = requireData(ctx);
  if ("ok" in resolved) {
    return { failure: resolved };
  }

  const result = await resolved.client.data.directions({
    activity: toDataActivity(activitySlug),
    waypoints: vias.map((via) => [...via]),
  });
  const route = result.routes[0];
  if (!route) {
    return null;
  }

  // The geometry scalar is a GeoJSON geometry and a routed result is a line, read as one by
  // routeLineOf, as buildRouteFn reads it. The shared graphqlRouteToLiveRoute converts the
  // route's analysis and elevation to the persisted snake_case and REST shape the draft
  // candidate carries.
  const routedGeometry = routeLineOf(route.geometry);
  const live = graphqlRouteToLiveRoute({
    analysis: route.analysis,
    distance: route.distance,
    duration: route.duration,
    elevation: route.elevation,
    geometry: routedGeometry,
  });

  return {
    analysis: live.analysis ?? null,
    distanceMeters: route.distance,
    durationSeconds: route.duration,
    elevation: live.elevation ?? null,
    routedGeometry,
  };
};

/**
 * agentStagingAnswer is what `studio.itinerary.suggest.startFrom` answers a run before it
 * stages anything: the truth when a draft is already staged, a refusal when the reader has not
 * picked and did not delegate the pick, and null when the run may go on or the caller is a
 * person. The truth over a staged draft answers `staged` false: this call staged nothing.
 */
const agentStagingAnswer = (
  ctx: StudioToolContext,
  session: SuggestionSession,
): ToolResult<StudioToolOutputs["studio.itinerary.suggest.startFrom"]> | null => {
  // A draft is already staged: the user picked from the conversation's card
  // (the app stages that pick client-side) or started from a candidate in the
  // panel, and they may already be dragging its vias. A run that stages again
  // (which a weaker model does on reading the pick message, however plainly
  // the prompt says not to) would re-route the same route, re-arm the edit
  // under the user's hands, and overwrite the draft's name with whatever the
  // model passed. Report the truth and change nothing.
  if (ctx.origin === "agent" && session.draft !== null) {
    return {
      data: { staged: false },
      ok: true,
      summary: "That route is already staged in the editor for the user to adjust: nothing to do.",
    };
  }

  // The pick belongs to the USER unless they explicitly delegated it. A run
  // staging straight off a generate would always find a candidate (the batch
  // auto-previews its first), and the staged draft flips the sidenav to the
  // staging panel over whatever the user was editing. So an agent-origin
  // startFrom requires the deliberate agent-origin select the delegated flow
  // performs and the uninvited one skips. Human dispatches (the suggestions
  // card's pick chain, the panel row) are untouched. Prompt guidance alone
  // does not hold here: a weaker model reads "end your turn" and stages
  // anyway, so the contract is enforced where it cannot be ignored.
  if (ctx.origin === "agent" && !session.agentSelected) {
    return {
      code: "conflict",
      error:
        "start from suggestion: the user has not picked a candidate, and the suggestions card in the conversation is awaiting their choice. End your turn; call studio.itinerary.suggest.select first only when the user explicitly asked you to choose for them.",
      ok: false,
    };
  }

  return null;
};

/**
 * armStagedSegment opens the first segment of a draft `startFrom` staged for a directions
 * edit, seeded from the vias the draft was built on. A draft with no segment, or a context
 * with no bus, arms nothing.
 */
const armStagedSegment = async (
  ctx: StudioToolContext,
  draft: ItineraryDraft,
  vias: Position[],
  activitySlug: string,
): Promise<void> => {
  // Arm the seeded segment's geometry edit at once so "Start from this itinerary"
  // opens the route draggable, in edit mode. The draft is a
  // single directions segment and the editable [lng, lat] seed the draft row's "Edit
  // geometry" derives is the simplified `vias` seedFromCoordinates narrows here, so the
  // auto-arm seeds the directions engine identically to the manual edit. The edit
  // commits back into the draft via the DraftSink, exactly the pre-persist edit the
  // import draft exercises. Chaining through ctx.bus keeps the bus the single mutation
  // surface: the handler never arms the map engine itself. The created itinerary opens
  // in VIEW mode (the suggest commit arms nothing on activate), so the armed edit
  // lives only during this pre-create staging step.
  const segment = draft.segments[0];
  if (segment && ctx.bus) {
    const seed = seedFromCoordinates(vias);
    await ctx.bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      activitySlug,
      color: segment.color,
      mode: "directions",
      seedVias: seed.seedVias,
      segmentId: segment.id,
    });
  }
};

/**
 * StartFromAnswer is what `studio.itinerary.suggest.startFrom` answers.
 */
type StartFromAnswer = ToolResult<StudioToolOutputs["studio.itinerary.suggest.startFrom"]>;

/**
 * StagingSubject is what `startFrom` stages from once its checks pass: the selected candidate,
 * the session's activity and that activity's slug in the catalog.
 */
interface StagingSubject {
  readonly activityId: string;
  readonly activitySlug: string;
  readonly candidate: SuggestionCandidate;
}

/**
 * stagingSubject runs the checks `startFrom` makes before it routes anything, and answers what
 * it stages from, or the verb's own answer where nothing is staged: `no-session` with no suggest
 * session, `invalid-input` with no activity, `not-found` with no selected candidate or an
 * activity the catalog does not hold, and what {@link agentStagingAnswer} says to a run.
 */
const stagingSubject = (ctx: StudioToolContext): StagingSubject | StartFromAnswer => {
  const session = selectSuggestionSession(ctx.ui.getState());
  if (!session) {
    return {
      code: "no-session",
      error: "start from suggestion: no open suggest session",
      ok: false,
    };
  }

  if (session.activityId === null) {
    return {
      code: "invalid-input",
      error: "start from suggestion: no activity selected",
      ok: false,
    };
  }

  const candidate = selectedCandidate(session);
  if (candidate === null) {
    return {
      code: "not-found",
      error:
        "start from suggestion: no candidate selected; select one with studio.itinerary.suggest.select",
      ok: false,
    };
  }

  const agentAnswer = agentStagingAnswer(ctx, session);
  if (agentAnswer) {
    return agentAnswer;
  }

  // Resolve the activity from the catalog the useActivities cache holds (the
  // session carries only the activity UUID) the same way generate does. A
  // missing catalog or unknown activity cannot route or seed the draft, so it
  // is a structured failure rather than a partial seed.
  const categories = ctx.api?.cache.get({ kind: "activities" });
  const activity = categories ? activityForId(categories, session.activityId) : null;
  if (!activity) {
    return {
      code: "not-found",
      error: "start from suggestion: the selected activity is not in the catalog",
      ok: false,
    };
  }

  return { activityId: session.activityId, activitySlug: activity.slug, candidate };
};

/**
 * stagingBase reads the routed base `startFrom` builds its draft on, or the failure it answers
 * where there is none.
 *
 * The routing read is wrapped in a try so a throw never escapes the bus (which re-throws into
 * the fire-and-forget dispatch and would surface nothing): a failure lands on the session status
 * (the suggest error shape) and the candidates stay intact. A request the session stopped
 * waiting on writes nothing and answers `request.superseded`.
 */
const stagingBase = async (
  ctx: StudioToolContext,
  request: SuggestRequest,
  subject: StagingSubject,
  vias: Position[],
): Promise<RoutedBase | ToolFailure> => {
  const { candidate } = subject;

  let base: Awaited<ReturnType<typeof routedBaseFor>>;
  try {
    base = await routedBaseFor(
      ctx,
      candidate.geometry,
      vias,
      candidate.distanceMeters,
      candidate.durationSeconds,
      candidate.analysis,
      candidate.elevation,
      subject.activitySlug,
    );
  } catch (error) {
    if (!request.isLatest()) {
      return request.superseded;
    }

    const failure = failureFromThrown(error);

    // As generate's catch: the API's own sentence on the session, the technical line on
    // the result.
    ctx.ui
      .getState()
      .setSuggestionStatus({ kind: "error", message: failure.detail ?? failure.error });

    return failure;
  }

  // The session this verb read was discarded, replaced or given other inputs while the
  // route was out. Nothing is staged and no edit is armed over what stands there now.
  if (!request.isLatest()) {
    return request.superseded;
  }

  if (base !== null && "failure" in base) {
    ctx.ui.getState().setSuggestionStatus({ kind: "idle" });

    return base.failure;
  }

  if (!base) {
    const message = "start from suggestion: the selected route could not be routed";
    ctx.ui.getState().setSuggestionStatus({ kind: "error", message });

    return { code: "not-found", error: message, ok: false };
  }

  return base;
};

/**
 * StagedNames are the two names `startFrom` is handed: the itinerary's and its first segment's.
 */
interface StagedNames {
  readonly itineraryName: string;
  readonly segmentName: string;
}

/**
 * stageRoutedDraft stages the draft `startFrom` built its routed base for: it asks about an edit
 * the suggest surface would take the slot from, puts that surface on screen where the session
 * took none, writes the draft and the itinerary's name onto the session, and arms the draft's
 * first segment.
 *
 * @param input - The verb's own input, which the confirmation request carries and the draft is
 *   named from.
 */
const stageRoutedDraft = async (
  ctx: StudioToolContext,
  request: SuggestRequest,
  subject: StagingSubject,
  staged: { readonly base: RoutedBase; readonly vias: Position[] },
  input: StagedNames,
): Promise<StartFromAnswer> => {
  // The staging below takes the suggest surface where it is not showing, so an edit armed on
  // what shows now is asked about first, as an open of the surface asks. Asked here, in the
  // turn that stages, so nothing armed during the routing read is staged over.
  const kept = await leaveForSurface(ctx, "studio.itinerary.suggest.startFrom", "suggest", input);
  if (kept) {
    if (request.isLatest()) {
      ctx.ui.getState().setSuggestionStatus({ kind: "ready" });
    }

    return kept;
  }

  // The reader may have discarded the session or changed an input while they were asked.
  if (!request.isLatest()) {
    return request.superseded;
  }

  // Build the editable draft: a single directions segment carrying the vias (for
  // re-edit), the routed 3D line + metrics + elevation/analysis (for rendering +
  // the elevation panel's full profile), the selected candidate's own color, and
  // the supplied segment name. The draft reuses the hue the results row swatch and
  // the map preview line have shown all along, so the route the user audited is the
  // color the created itinerary opens in, with no jarring recolor on "start from".
  // The draft is shaped exactly like an imported directions
  // draft so it edits + commits through the identical code paths. Writing the draft
  // flips the suggest surface to its draft-editing mode and the preview-sync hook
  // paints the routed line reactively.
  const draft = routedSegmentToDraft({
    activityId: subject.activityId,
    analysis: staged.base.analysis,
    color: subject.candidate.color,
    distanceMeters: staged.base.distanceMeters,
    durationSeconds: staged.base.durationSeconds,
    elevation: staged.base.elevation,
    name: input.segmentName,
    routedGeometry: staged.base.routedGeometry,
    vias: staged.vias,
  });

  // The surface first, where the session took none: the draft staged next answers for the
  // editor from its first write, and the edit armed below is the draft's.
  if (!ownsDraftSurface(ctx, "suggest")) {
    openItinerarySurface(ctx, "suggest");
  }

  const ui = ctx.ui.getState();
  // Staged, never set: a draft built from another candidate is another working copy.
  ui.stageSuggestDraft(draft);
  ui.setSuggestName(input.itineraryName);

  await armStagedSegment(ctx, draft, staged.vias, subject.activitySlug);

  // Mark ready last so the surface settles on the staging step after the edit arms.
  ui.setSuggestionStatus({ kind: "ready" });

  return {
    data: { staged: true },
    ok: true,
    summary: "Shaped the suggested route into an editable draft for review.",
  };
};

/**
 * startFrom seeds the suggest session's editable draft from the selected suggested route,
 * driving the unified create/edit panel into its staging step, where the user names it, sets
 * visibility/owner/collections, and tweaks the route before Create.
 *
 * It persists nothing and never navigates: it resolves the activity the same way generate does,
 * simplifies the candidate's first line to the 2–45 vias a directions segment accepts, obtains a
 * routed 3D base (the candidate's own geometry when it already carries elevation, otherwise the
 * simplified vias routed once through the non-persisting directions seam), and builds a
 * single-directions-segment draft from it through routedSegmentToDraft (carrying the vias for
 * the next edit, the routed line and its metrics, the selected candidate's own color, and the
 * supplied segment name). It writes that draft and the supplied itinerary name onto the session.
 * The organization and privacy defaults are seeded by the staging form's effect (privacy already
 * seeds true in openSuggest), so they are not set here. It then ARMS the seeded segment's
 * geometry edit (chaining studio.itinerary.segment.editBegin through ctx.bus) so "Start from
 * this itinerary" opens the route draggable in edit mode, the same pre-persist edit the import
 * draft exercises. The created itinerary opens in view mode: the suggest commit arms nothing on
 * activate.
 *
 * It requires an open session, a selected candidate and a resolvable activity: any missing is a
 * structured failure with nothing seeded. While a 2D candidate routes it marks the session
 * in-progress (`generating`); a routing failure lands on the session status (the suggest error
 * shape) and returns a failure, leaving the candidates intact so the user can pick another. It
 * does at most a routing read, but it is the gate into the commit path.
 *
 * A draft answers for the editor only while its surface shows, so the staging puts the suggest
 * surface on screen where the session took none (the co-pilot's own, whose delegated pick
 * stages here). That is an open of the surface, and it asks as one does: an edit armed on what
 * the slot was showing is put to the reader through {@link leaveForSurface} once the route is
 * in hand, and a decline answers `confirmation-denied`, stages nothing and leaves the batch
 * pickable.
 */
export const startFrom: StudioToolDefinition<"studio.itinerary.suggest.startFrom"> = {
  handler: async (ctx, input) => {
    // Another draft staged over one whose commit is out waits until the commit settles.
    const held = holdDuringDraftCommit(ctx, "suggest", "start from");
    if (held) {
      return held;
    }

    const subject = stagingSubject(ctx);
    if ("ok" in subject) {
      return subject;
    }

    // The chosen candidate's route is a LineString (possibly collection-wrapped);
    // walk every line it holds and simplify the path to the 2–45 vias a directions segment
    // accepts so the draft seeds on the pre-shaped route, and so a re-edit seeds the
    // SDK's draggable waypoints from them. simplifyToVias returns GeoJSON Positions.
    const vias = simplifyToVias(
      segmentLineCoordinates(subject.candidate.geometry),
      DIRECTIONS_VIA_MAX,
    );

    // Mark the session in-progress while a 2D candidate routes; a 3D candidate
    // returns synchronously below and the status flip is harmless.
    const request = openSuggestRequest(ctx, "start from suggestion");

    const base = await stagingBase(ctx, request, subject, vias);
    if ("ok" in base) {
      return base;
    }

    return stageRoutedDraft(ctx, request, subject, { base, vias }, input);
  },
};
