import { Checkbox, ColorSwatch, Group, Stack, UnstyledButton } from "@mantine/core";
import { type CSSProperties, memo, useCallback } from "react";

import {
  formatDistance,
  formatDuration,
  formatElevation,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { SUGGESTION_MAX_KEPT, type SuggestionCandidate } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { RouteMetricLine } from "../../rows/components/RouteMetricLine.js";
import { SWATCH_SIZE } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * metricColumnStyle lets the metric column shrink so a long metric line truncates
 * inside the row's `wrap="nowrap"` Group rather than pushing the pin checkbox out:
 * the flex/min-width convention the editor rows use. Hoisted for a stable reference;
 * Mantine has no min-width prop.
 */
const metricColumnStyle = { flex: 1, minWidth: 0 } satisfies CSSProperties;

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
 * SuggestionResultRow renders one generated route option as an editor-style row,
 * laid out like the segment editor row: the candidate's distinct color swatch on the
 * LEFT (a read-only spine, sized to the editor row's color circle), the route's
 * metric line (distance · ↗ascent · duration) in the center, and the keep/pin
 * checkbox on the RIGHT. The swatch paints the candidate's own vivid color (assigned
 * across the batch so every option reads as its own), the same hue the map preview
 * draws its line in, so the row and the map agree at a glance. The candidates all
 * share the same target distance, so the metric line reads near-identical across rows
 * save for the ascent and the duration it implies; carrying all three lets the user
 * compare them without opening each. The route name is intentionally absent (the
 * server summary read as a name adds no signal the metrics do not), so the row is
 * purely its color + metrics. A flat route carries no ascent, so the ↗ part (and its
 * separators) drop out, leaving distance · duration. It is the suggest flow's OWN row,
 * not the shared SegmentRow/WaypointRow chrome, so it can carry its pin + preview
 * affordances without bending the editors' rename/recolor chrome.
 *
 * Hovering the row, focusing it, or clicking its body all preview the route on the map
 * (studio.itinerary.suggest.select), so the list reads one candidate at a time and the
 * previewed row takes the primary edge and reads its metric line bolder. That is the
 * SAME grammar the co-pilot's in-chat suggestion card offers (hover previews, focus
 * mirrors it for the keyboard, the previewed row is marked by its edge and its bolder
 * metrics), because a candidate offered in the panel and the same candidate offered in
 * the conversation are one action, and behaving differently would make them read as
 * two. The two surfaces still keep their own row COMPONENT: the chat row is a single
 * Button whose click confirms the pick, while this row carries a trailing pin checkbox
 * beside its preview body, and a control may not nest inside a button. Mirroring by
 * convention is the price of that; the shared vocabulary (the same tool, the same
 * hover/focus pair, the same edge + weight signals, the same paint tokens) is what
 * keeps them from drifting.
 *
 * The pin checkbox keeps the candidate so a regenerate reproduces it, disabling once
 * SUGGESTION_MAX_KEPT others are pinned. The swatch is non-interactive (a candidate's
 * color is system-assigned, not user-chosen), and the checkbox and the preview body
 * are siblings, so no interactive control nests inside another. Every mutation flows
 * through the bus, the one mutation surface.
 */
export const SuggestionResultRow = memo(function SuggestionResultRow({
  candidate,
  keptCount,
  selected,
  unitFormat,
}: SuggestionResultRowProps) {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  const distance = formatDistance(candidate.distanceMeters, unitFormat);
  const duration = formatDuration(candidate.durationSeconds, unitFormat);

  // A flat route carries no ascent, so the empty string drops the ↗ caption and its
  // separator and the line reads as distance · duration.
  const ascent =
    candidate.ascentMeters > 0 ? formatElevation(candidate.ascentMeters, unitFormat) : "";

  const keepDisabled = !candidate.kept && keptCount >= SUGGESTION_MAX_KEPT;

  // One preview action behind the row's three entry points (pointer, keyboard focus,
  // and a click on the body), so the three can never drift into three behaviours.
  const preview = useCallback(() => {
    void dispatch("studio.itinerary.suggest.select", { seed: candidate.seed });
  }, [dispatch, candidate.seed]);

  // The checkbox is disabled at the cap as this row last rendered it, and a pin may land in
  // between (a run's, or another row's). The keep then answers `capped`: nothing was pinned,
  // and the reader is told how many pins a set carries.
  const toggleKeep = useCallback(async (): Promise<void> => {
    const toggled = await dispatch("studio.itinerary.suggest.toggleKeep", {
      seed: candidate.seed,
    });
    if (toggled.ok && toggled.data.capped) {
      void dispatch("studio.alert.show", { level: "info", message: words.suggest.resultsHint });
    }
  }, [candidate.seed, dispatch, words]);

  return (
    <Group
      align="center"
      // data-selected marks the row while it is the previewed candidate; the list
      // frame's CSS paints it as the primary EDGE rather than a fill, so the previewed
      // row can still take the hover surface on top of it instead of swallowing it.
      data-selected={selected || undefined}
      // Hovering anywhere on the row previews its route, and focus mirrors it so a
      // keyboard user compares candidates by tabbing exactly the way a pointer user
      // compares them by sweeping: the pair the in-chat suggestion card carries.
      onFocus={preview}
      onMouseEnter={preview}
    >
      {/* The candidate's distinct color reads as the row's left spine: the same hue
          the map preview draws this route's line in. It is a read-only display (the
          color is system-assigned, not user-chosen), so it carries no interaction and
          sizes to the editor row's color circle for cross-view alignment. */}
      <ColorSwatch color={candidate.color} size={SWATCH_SIZE} />

      {/* mantine:exempt (see metricColumnStyle): flex:1 + minWidth:0 lets the
          metric column shrink so a long line truncates inside the nowrap row rather
          than forcing the row wider; Mantine has no min-width prop. */}
      <Stack gap="xxs" style={metricColumnStyle}>
        {/* The metric line is the row's preview control: a Tab lands here first, and
            the focus it takes is what bubbles to the row's handler and paints the
            route. Clicking it previews the same route the pointer already previewed on
            entry, so a deliberate click confirms rather than doing nothing. */}
        <UnstyledButton onClick={preview}>
          {/* The shared metric grammar: distance, then (when the route climbs) the ↗
              ascent caption, then the duration. The whole line reads bolder while the
              row is the previewed candidate. */}
          <RouteMetricLine
            ascent={ascent}
            distance={distance}
            duration={duration}
            emphasized={selected}
          />
        </UnstyledButton>
      </Stack>

      {/* The keep/pin checkbox closes the row on the RIGHT, mirroring the editor
          row's trailing control. Pinning keeps this candidate so a regenerate
          reproduces it; it disables once SUGGESTION_MAX_KEPT others are pinned (a
          pinned row past the cap stays enabled so it can be unpinned). */}
      <Checkbox
        aria-label={words.suggest.pinAria}
        checked={candidate.kept}
        disabled={keepDisabled}
        onChange={() => {
          void toggleKeep();
        }}
        // Focus bubbles, so tabbing onto the pin would otherwise reach the row's own
        // onFocus and repaint the map with a route the user never asked to look at:
        // pinning a candidate is not previewing it, and the two verbs must stay
        // separable from the keyboard. The guard sits on the control it exempts rather
        // than as a target check on the row, so a future sibling control opts out the
        // same way rather than growing a condition the row has to know about.
        onFocus={(event) => {
          event.stopPropagation();
        }}
      />
    </Group>
  );
});
