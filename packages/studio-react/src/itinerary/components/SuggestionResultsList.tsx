import { Group, Stack, Text, Tooltip } from "@mantine/core";
import type { CSSProperties } from "react";

import { type SuggestionCandidate, selectSuggestionSession } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { iconSizes } from "../../rules/sizing.js";
import { SuggestionResultRow } from "./SuggestionResultRow.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * dimmedTint tints the hint glyph to match the dimmed text beside it.
 *
 * A style rather than a prop: a glyph paints from `currentColor` and takes no colour of its
 * own. Hoisted so it is one object rather than a fresh literal per render.
 */
const dimmedTint = { color: "var(--mantine-color-dimmed)" } satisfies CSSProperties;

/**
 * EMPTY_CANDIDATES is the stable empty list the no-session branch of the selector
 * returns. The shallow-compared selector must hand back the SAME array reference
 * each render when there is no session, or a fresh `[]` literal would defeat
 * useShallow's equality and spin the snapshot into a re-render loop: the same
 * guard the suggestion preview-sync hook takes.
 */
const EMPTY_CANDIDATES: SuggestionCandidate[] = [];

/**
 * SuggestionResultsListProps carry `noResults`, the form's signal that a generation
 * resolved with zero candidates. The candidates, the selected seed, and the kept count are read off the
 * store here (not threaded as props) so the list owns one subscription and the rows
 * stay presentational; `noResults` rides as a prop because the resolved-empty state
 * is a status fact the form already derives.
 */
interface SuggestionResultsListProps {
  noResults: boolean;
}

/**
 * SuggestionResultsList renders the generated route candidates in a labeled,
 * bordered frame that reads as one family with the studio segment and waypoint
 * editor lists: a dimmed field-style label on the left (with an info tooltip
 * explaining the pin affordance, kept out of the row chrome) paired with the result
 * count on the right, over a bordered box whose padded, divider-separated rows preview
 * their route under the pointer or the keyboard, painting in the co-pilot chat card's
 * vocabulary so the same candidate reads the same on both surfaces (see
 * SuggestionResultRow). It owns both the populated and the resolved-empty state: with
 * candidates it lists them; with `noResults` it renders the shared compact
 * EmptyState inside the same box so the section reads consistently whether or not a
 * generation found routes. It is the suggest flow's OWN list shell (its own frame
 * styles, its own SuggestionResultRow), deliberately not the shared EditorListSection,
 * so the results surface can grow its pin/preview affordances without perturbing the
 * editors. It reads the candidates + selected seed off the suggest session through
 * one shallow selector and derives the pinned count during render; the unit-format
 * options come from the signed-in user's preferences so the row ascent renders in
 * their units. The rows dispatch select / pin through the bus (the one mutation
 * surface), so the list holds no state of its own; the start-from commit and the
 * regenerate action live in the form's footer.
 */
export const SuggestionResultsList = ({ noResults }: SuggestionResultsListProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();

  const { candidates, selectedSeed } = useUiStoreShallow((state) => {
    const session = selectSuggestionSession(state);

    return {
      candidates: session?.candidates ?? EMPTY_CANDIDATES,
      selectedSeed: session?.selectedSeed ?? null,
    };
  });

  const keptCount = candidates.filter((candidate) => candidate.kept).length;

  return (
    <Stack gap="xxs">
      <Group justify="space-between">
        {/* The label matches the form input labels (dimmed, xs, medium weight) so the
            results read as one family with the fields above; the pin hint rides an
            info tooltip beside it rather than as a line of row chrome. */}
        <Group gap="xxs">
          <Text c="dimmed" fw={500} fz="xs">
            {words.suggest.resultsTitle}
          </Text>
          {/* The hint opens into the panel (position right) at the standard studio
              tooltip size (a single xs line, theme arrow/radius), matching the map
              controls rather than a wide multiline bubble. The label takes the tooltip's
              own colour, which inverts with the colour scheme as its background does. */}
          <Tooltip label={<Text size="xs">{words.suggest.resultsHint}</Text>} position="right">
            {/* The span is the tooltip TARGET: the published glyph draws an svg and forwards
                neither a ref nor a hover, so a trigger attached to it would never open. */}
            <span aria-label={words.suggest.resultsHint} role="img" style={dimmedTint}>
              <Glyph name="info" size={iconSizes.xs} />
            </span>
          </Tooltip>
        </Group>
        {candidates.length > 0 ? (
          <Text c="dimmed" size="xs">
            {candidates.length}
          </Text>
        ) : null}
      </Group>

      <div className={"mtya-suggestion-list-box"}>
        {candidates.length > 0
          ? candidates.map((candidate) => (
              <SuggestionResultRow
                candidate={candidate}
                keptCount={keptCount}
                key={candidate.seed}
                selected={candidate.seed === selectedSeed}
                unitFormat={unitFormat}
              />
            ))
          : null}
        {/* A resolved generation that found nothing fills the box with the shared
            compact empty state, nudging the inputs. It is static copy, not a
            selectable row, so it opts out of the row hover/pointer chrome via
            emptyRow: the same opt-out the segment/waypoint lists take. */}
        {candidates.length === 0 && noResults ? (
          <div className={"mtya-suggestion-list-empty-row"}>
            <EmptyState
              description={words.suggest.empty.description}
              icon={<Glyph name="explore" size={iconSizes.lg} />}
              size="compact"
              title={words.suggest.empty.title}
            />
          </div>
        ) : null}
      </div>
    </Stack>
  );
};
