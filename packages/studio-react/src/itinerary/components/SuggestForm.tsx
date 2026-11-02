import { Alert } from "@mantine/core";
import { useEffect, useRef } from "react";

import { useMountayaLanguage } from "@mountaya/elements-react";
import {
  activityForId,
  defaultSpeedForActivity,
  firstActivityId,
  SUGGESTION_TARGET_COUNT,
  selectSuggestionSession,
} from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryEntryUsage } from "../../hooks/useAgreementLimits.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { SidenavContentFormBody } from "../../panels/components/SidenavContentBody.js";
import { SidenavContentHeader } from "../../panels/components/SidenavContentHeader.js";
import { FormErrorAlert } from "../../primitives/components/FormErrorAlert.js";
import { PointField } from "../../primitives/components/PointField.js";
import { SpeedInput } from "../../primitives/components/SpeedInput.js";
import { iconSizes } from "../../rules/sizing.js";
import { ActivitySelect } from "./ActivitySelect.js";
import { AscentInput } from "./AscentInput.js";
import { DistanceInput } from "./DistanceInput.js";
import { RouteTypeControl } from "./RouteTypeControl.js";
import { SuggestFormActions } from "./SuggestFormActions.js";
import { SuggestionResultsList } from "./SuggestionResultsList.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["content", "itineraryForm", "segments", "suggest"] as const;

/**
 * SuggestForm is the GENERATION body of the suggest surface, sharing the studio form
 * rhythm (a SidenavContentFormBody at the canonical gap): the shared content header backs
 * out by discarding the whole suggest session; the activity chooser (kept first,
 * since generation is gated on it) seeds the first catalog activity once on open;
 * the distance / ascent / speed inputs hold the wire units while displaying the
 * reader's units; the route-type control sits beside the points it governs
 * (revealing the end-point field when point-to-point); the start point field is
 * always shown and the end only for a point-to-point route; the results list renders
 * the candidates; the inline error and, when the route pool is spent for the current
 * constraints, an informational nudge to widen the distance/ascent both sit above
 * the footer; and the SuggestFormActions footer holds the Suggest button (gated
 * until the request-anchoring inputs are set, spelling out the keep/fresh math once
 * candidates are kept, disabled while exhausted) plus, while a candidate is
 * previewed, the filled Start-from CTA above it.
 *
 * Starting from a candidate (session.draft set) seeds the draft and hands off to the
 * unified create/edit panel's staging step (the name, owning organization,
 * visibility, collections, the editable route, and the Create action all live there,
 * not here), so this surface stays generation-only. The shell reads the whole
 * session through one shallow selector and derives the gates during render; every
 * mutation flows through the bus, the one mutation surface the agent shares.
 */
export const SuggestForm = () => {
  // The active language drives the activity labels, read off the elements provider so
  // the chooser localizes the same way the create + import surfaces do.
  const language = useMountayaLanguage();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const categories = useStudioActivities();
  const { length, pace } = useStudioUnits();

  // The whole open session through one shallow selector: the fields drive the
  // gates + the rendered values, and the results list reads its own narrow slice.
  const session = useUiStoreShallow((state) => selectSuggestionSession(state));

  // Whether the itinerary limit is reached where the suggestion can land: the Suggest button
  // disables with the limit's reason and the host's limit prompt shows, so generation is held
  // before it runs. An organization the staging form can pick lifts the personal space's
  // ceiling. The Start-from action needs no gate, since no candidate can be previewed at the
  // limit. The server enforces the limit as well.
  const { atLimit, limit } = useItineraryEntryUsage(session?.organizationId ?? null);

  // The session whose activity this form seeded, so a deliberate clear back to null is not
  // re-seeded on the next render. Held in a ref so it survives re-renders, and keyed to the
  // session: the form stays mounted with none, and the next one opened is seeded in its turn.
  const seededSessionRef = useRef<number | null>(null);

  const sessionId = session?.sessionId ?? null;
  const sessionActivityId = session?.activityId ?? null;

  // Default the activity to the first in the catalog once it resolves, matching
  // the create + import flows. This also un-gates generation. Only seeds once a session: a
  // deliberate clear back to null is the user's choice and must not be re-seeded.
  useEffect(() => {
    if (
      sessionId === null ||
      sessionActivityId !== null ||
      seededSessionRef.current === sessionId
    ) {
      return;
    }

    const first = firstActivityId(categories);
    if (!first) {
      return;
    }

    seededSessionRef.current = sessionId;
    void dispatch("studio.itinerary.suggest.setActivity", { activityId: first });
  }, [dispatch, categories, sessionActivityId, sessionId]);

  if (!session) {
    return null;
  }

  const isPointToPoint = session.routeType === "point_to_point";
  const generating = session.status.kind === "generating";
  const errorMessage = session.status.kind === "error" ? session.status.message : null;
  const hasCandidates = session.candidates.length > 0;
  // A generation resolved with nothing to show (status ready, zero candidates): the
  // results slot becomes an empty state nudging the inputs rather than a blank gap.
  const noResults = session.status.kind === "ready" && session.candidates.length === 0;
  // While a candidate is previewed the footer surfaces a filled "Start from" CTA
  // above the Suggest button, which demotes to a secondary variant: exactly one
  // filled primary shows at a time.
  const hasSelection = session.selectedSeed !== null;
  // The data API came back short of the requested count, so there are no more
  // distinct routes for the current constraints. With a partial batch already shown
  // (1..TARGET-1 candidates) the form surfaces an informational nudge to widen the
  // distance/ascent; a futile regenerate under the same constraints is gated in the
  // footer. Editing any constraint clears the candidates, which lifts exhausted.
  const exhausted = session.exhausted;
  const showExhaustedNudge = exhausted && hasCandidates;

  // The chosen activity's default travel speed (km/h) seeds the speed input's
  // placeholder + empty-input stepper. Null until an activity is picked or the
  // catalog resolves, in which case the input shows its plain fallback.
  const defaultSpeedKmh =
    session.activityId === null
      ? null
      : defaultSpeedForActivity(activityForId(categories, session.activityId)?.capabilities);

  // The Suggest button always asks the server for SUGGESTION_TARGET_COUNT
  // candidates: the kept ones are reproduced and the rest are filled fresh, so the
  // fresh count is the target minus the kept count. Before the first generation it
  // reads as the plain "Suggest itineraries" verb; once a batch exists with nothing
  // kept it reads "Suggest more itineraries", since a press regenerates; and
  // once a candidate is kept it spells the math into its own label (the kept count
  // and how many it draws fresh to refill the batch), so a press is never a mystery.
  const keptCount = session.candidates.filter((candidate) => candidate.kept).length;
  const suggestLabel =
    keptCount > 0
      ? words.suggest.suggestMoreKeep(SUGGESTION_TARGET_COUNT - keptCount, keptCount)
      : hasCandidates
        ? words.suggest.suggestMore
        : words.suggest.suggest;

  // Generation is gated on the inputs that anchor a request: an activity (scopes
  // routing), a positive distance, a start point, and (for a point-to-point route)
  // an end point. A loop needs no end (it returns to its start).
  const canGenerate =
    session.activityId !== null &&
    session.distanceMeters > 0 &&
    session.start !== null &&
    (!isPointToPoint || session.end !== null);

  return (
    <SidenavContentFormBody>
      {/* The back affordance discards the whole suggest session: starting from a
          candidate hands off to the unified panel's staging step (where its own back
          steps the draft back to the candidates), so this surface is always the
          generation step and its back always discards. */}
      <SidenavContentHeader
        backLabel={words.content.backToList}
        description={words.content.suggest.description}
        onBack={() => void dispatch("studio.itinerary.suggest.discard", {})}
        title={words.content.suggest.title}
      />

      <ActivitySelect
        categories={categories}
        language={language}
        locked={false}
        onChange={(activityId) => {
          void dispatch("studio.itinerary.suggest.setActivity", { activityId });
        }}
        value={session.activityId}
      />

      <DistanceInput length={length} meters={session.distanceMeters} />
      <AscentInput length={length} meters={session.ascentMeters} />
      <SpeedInput
        defaultSpeedKmh={defaultSpeedKmh}
        kmh={session.speedKmh}
        length={length}
        onChange={(speedKmh) => {
          void dispatch("studio.itinerary.suggest.setSpeed", { speedKmh });
        }}
        pace={pace}
      />

      <RouteTypeControl routeType={session.routeType} />

      <PointField
        armed={session.picking === "start"}
        label={words.suggest.start.label}
        onBegin={() => {
          void dispatch("studio.itinerary.suggest.beginPick", { target: "start" });
        }}
        point={session.start}
      />
      {isPointToPoint ? (
        <PointField
          armed={session.picking === "end"}
          label={words.suggest.end.label}
          onBegin={() => {
            void dispatch("studio.itinerary.suggest.beginPick", { target: "end" });
          }}
          point={session.end}
        />
      ) : null}

      {/* The results list owns both the populated and the resolved-empty state,
          so it renders whenever there are candidates OR a generation resolved
          with none: the empty state lives inside its bordered frame. */}
      {hasCandidates || noResults ? <SuggestionResultsList noResults={noResults} /> : null}

      {/* The inline error sits directly above the footer, the one position every
          studio form panel surfaces a failure in. A failed generation lands its
          message on the session status, which is already localized, so it passes
          straight through. */}
      <FormErrorAlert message={errorMessage} />

      {/* The pool is spent for the current constraints but a partial batch is
          already shown: an informational (not error) nudge to widen the distance
          or ascent for more. It sits above the footer like the error; editing a
          constraint lifts exhausted and the nudge clears. */}
      {showExhaustedNudge ? (
        <Alert
          color="blue"
          icon={<Glyph name="explore" size={iconSizes.sm} />}
          title={words.suggest.exhausted.title}
        >
          {words.suggest.exhausted.description}
        </Alert>
      ) : null}

      <SuggestFormActions
        atLimit={atLimit}
        canGenerate={canGenerate}
        exhausted={exhausted}
        generating={generating}
        hasSelection={hasSelection}
        limit={limit}
        suggestLabel={suggestLabel}
      />
    </SidenavContentFormBody>
  );
};
