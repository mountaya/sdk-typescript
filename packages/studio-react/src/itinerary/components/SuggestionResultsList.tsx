import { type SuggestionCandidate, selectSuggestionSession } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SuggestionList, SuggestionListEmpty } from "../../rows/components/SuggestionList.js";
import { SuggestionResultRow } from "./SuggestionResultRow.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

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
 * SuggestionResultsList renders the generated route candidates in the shared
 * {@link SuggestionList} frame the co-pilot's conversation offers its candidates in too: the
 * dimmed label with the pin hint in its info tooltip, the result count, and one row per
 * candidate. It owns both the populated and the resolved-empty state: with candidates it lists
 * them; with `noResults` it fills the same frame with the shared empty state, so the section
 * reads consistently whether or not a generation found routes.
 *
 * It reads the candidates and the selected seed off the suggest session through one shallow
 * selector and derives the pinned count during render; the unit-format options come from the
 * signed-in user's preferences so the row metrics render in their units. The rows dispatch
 * select and pin through the bus (the one mutation surface), so the list holds no state of its
 * own; the start-from commit and the regenerate action live in the form's footer.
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
    <SuggestionList
      count={candidates.length}
      hint={words.suggest.resultsHint}
      title={words.suggest.resultsTitle}
    >
      {candidates.length > 0 ? (
        candidates.map((candidate) => (
          <SuggestionResultRow
            candidate={candidate}
            keptCount={keptCount}
            key={candidate.seed}
            selected={candidate.seed === selectedSeed}
            unitFormat={unitFormat}
          />
        ))
      ) : noResults ? (
        <SuggestionListEmpty
          description={words.suggest.empty.description}
          title={words.suggest.empty.title}
        />
      ) : null}
    </SuggestionList>
  );
};
