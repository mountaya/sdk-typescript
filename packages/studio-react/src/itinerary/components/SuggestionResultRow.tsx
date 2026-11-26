import { memo, useCallback } from "react";

import {
  formatDistance,
  formatDuration,
  formatElevation,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { SUGGESTION_MAX_KEPT, type SuggestionCandidate } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import {
  SuggestionRowLayout,
  SuggestionRowPin,
} from "../../rows/components/SuggestionRowLayout.js";
import { useSuggestionPin } from "../hooks/useSuggestionPin.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * SuggestionResultRowProps carry one generated candidate plus the context the row
 * renders against: whether this row is the `selected` (previewed) one, the current
 * `keptCount` across the list (so the pin checkbox disables itself at the cap), and the
 * resolved `unitFormat` the metric line renders in.
 */
interface SuggestionResultRowProps {
  candidate: SuggestionCandidate;
  keptCount: number;
  selected: boolean;
  unitFormat: UnitFormatOptions;
}

/**
 * SuggestionResultRow is the suggestions panel's row for one generated route option: the
 * shared {@link SuggestionRowLayout} the co-pilot's conversation offers its candidates in too,
 * closed by the pin. The candidates all share the same target distance, so the metric line reads
 * near-identical across rows save for the ascent and the duration it implies; carrying all three
 * lets the reader compare them without opening each.
 *
 * Hovering the row, focusing it, or clicking its metric line previews the route on the map
 * (`studio.itinerary.suggest.select`), so the list reads one candidate at a time, and a
 * deliberate click confirms the preview the pointer already made rather than doing nothing. The
 * pick itself is the form footer's "Start from" action. The pin keeps the candidate so a
 * regenerate reproduces it, disabling once SUGGESTION_MAX_KEPT others are pinned (a pinned row
 * past the cap stays enabled so it can be unpinned). Every mutation flows through the bus, the
 * one mutation surface.
 */
export const SuggestionResultRow = memo(function SuggestionResultRow({
  candidate,
  keptCount,
  selected,
  unitFormat,
}: SuggestionResultRowProps) {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const togglePin = useSuggestionPin();

  const distance = formatDistance(candidate.distanceMeters, unitFormat);
  const duration = formatDuration(candidate.durationSeconds, unitFormat);

  // A flat route carries no ascent, so the empty string drops the ↗ caption and its
  // separator and the line reads as distance · duration.
  const ascent =
    candidate.ascentMeters > 0 ? formatElevation(candidate.ascentMeters, unitFormat) : "";

  const keepDisabled = !candidate.kept && keptCount >= SUGGESTION_MAX_KEPT;

  // One preview action behind the row's three entry points (pointer, keyboard focus,
  // and a click on the metric line), so the three can never drift into three behaviours.
  const preview = useCallback(() => {
    void dispatch("studio.itinerary.suggest.select", { seed: candidate.seed });
  }, [dispatch, candidate.seed]);

  const toggle = useCallback(() => {
    togglePin(candidate.seed);
  }, [togglePin, candidate.seed]);

  return (
    <SuggestionRowLayout
      ascent={ascent}
      color={candidate.color}
      distance={distance}
      duration={duration}
      onBodyClick={preview}
      onPreview={preview}
      selected={selected}
    >
      <SuggestionRowPin
        checked={candidate.kept}
        disabled={keepDisabled}
        label={words.suggest.pinAria}
        onToggle={toggle}
      />
    </SuggestionRowLayout>
  );
});
