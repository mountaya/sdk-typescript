import { useEffect } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import {
  languageSchema,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
} from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";

/**
 * useVideoProfileSeed seeds the wizard's video-scoped profile units and language from the
 * viewer's identity preferences when the wizard opens, falling back to the schema defaults
 * (metric, per-time, degrees, English) for any preference the viewer has not set. The profile
 * slice opens on those same defaults; this overrides them once so the overlay formats in the
 * units and language the viewer already reads the rest of the studio in, without coupling the
 * export to the global preferences thereafter (a later change in the step is local to the
 * export). It dispatches through the bus like every other profile mutation (units.set with the
 * length, pace and slope, then language.set), so the seed flows through the same validated path
 * a click would.
 *
 * It runs once on mount: the wizard subtree is keyed by the itinerary id, so a fresh open
 * remounts this hook and re-seeds from the prefs current at open time. The identity prefs widen
 * each field to a plain string (the store defaults unset fields to ""), so each is narrowed
 * through its domain schema with a default fallback at this boundary: an unset or out-of-range
 * value lands on the default rather than a free string.
 */
export const useVideoProfileSeed = (): void => {
  const { dispatch } = useStudioDispatch();
  // Through a ref, and that is the whole seeding rule expressed as a dependency rather than as
  // an omission: the prefs read at OPEN TIME are the seed, and a later in-step units or
  // language change is local to the export, so a preference changing while the wizard is open
  // must not re-fire this. Listing `preferences` would re-seed and silently discard what the
  // reader had just chosen in the Overlay step; leaving it off the list and reading it directly
  // is the same behaviour written as a stale closure nothing checks.
  const preferencesRef = useLatestRef(useStudioPreferences());

  // The wizard subtree is keyed by itinerary id, so a fresh open remounts this hook and
  // re-seeds from the prefs current at that moment.
  useEffect(() => {
    const preferences = preferencesRef.current;
    const length = unitLengthSchema.catch("metric").parse(preferences?.length);
    const pace = unitPaceSchema.catch("per-time").parse(preferences?.pace);
    const slope = unitSlopeSchema.catch("degrees").parse(preferences?.slope);
    const language = languageSchema.catch("en").parse(preferences?.language);

    void dispatch("studio.video.profile.units.set", { length, pace, slope });
    void dispatch("studio.video.profile.language.set", { language });
  }, [dispatch, preferencesRef]);
};
