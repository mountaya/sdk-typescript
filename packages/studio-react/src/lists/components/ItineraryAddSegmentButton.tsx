import { useMemo } from "react";

import { activityForId, availableEnginesForActivity } from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useActivityGuide } from "../../itinerary/providers/ActivityGuideProvider.js";
import { AddSegmentButton } from "./AddSegmentButton.js";
import { verbFailureSentence } from "./EditorSegmentRow.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "segmentEditor", "segmentGroup", "segments"] as const;

/**
 * ItineraryAddSegmentButton is {@link AddSegmentButton} bound to the ACTIVE itinerary.
 *
 * The published control takes its activity, its engine choice and its inert sentences as props,
 * because a host composing their own segment list has to be able to answer them. Every surface
 * inside this application answers them the same way (off the activity catalogue and the studio's
 * own copy bundle), so the derivation lives here once and a second placement of the control
 * cannot drift from the first. An itinerary carries no segment ceiling, so no limit holds it shut.
 *
 * The add affordance stands in TWO places: the foot of the segment list, and the empty
 * elevation profile, which is the other thing a reader is looking at when an itinerary has no
 * segments yet. They are the same control (same menu, same engine choice), so the second one
 * never behaves differently the first time an agent run is in force.
 *
 * The list's own placement passes the four through the `SegmentList` primitive rather than
 * mounting this: the primitive owns WHERE the button sits in the list, and it is published for
 * hosts who replace the list around it.
 *
 * Renders nothing while a segment session is armed: that gate is the control's own, and the
 * reason the empty profile does not grow an add button underneath an open edit.
 */
export const ItineraryAddSegmentButton = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const categories = useStudioActivities();
  const activityId = useUiStore((state) => state.activeItinerary?.activity_id ?? null);
  const { open: openActivityGuide } = useActivityGuide();
  const reportFailure = useStudioFailureAlert();
  const agentDriving = useAgentDriving();

  const activity = useMemo(
    () => (activityId ? activityForId(categories, activityId) : null),
    [activityId, categories],
  );

  // The engines a new segment of the activity may open in, built once per activity: this
  // renders inside a panel that re-renders on every throttled tick of a chart hover. None is an
  // activity nothing can be drawn for, and the control then renders nothing.
  const engines = useMemo(() => availableEnginesForActivity(activity?.capabilities), [activity]);

  return (
    <AddSegmentButton
      activitySlug={activity?.slug ?? undefined}
      agentLockHint={agentDriving ? words.agentLock.rowLocked : null}
      engineChoice={engines.length > 1}
      mode={engines[0] ?? null}
      onExplainEngines={openActivityGuide}
      onRefused={(result) => reportFailure(result, verbFailureSentence(words, "insert"))}
    />
  );
};
