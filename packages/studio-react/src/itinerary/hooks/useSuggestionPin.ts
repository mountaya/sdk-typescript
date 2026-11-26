import { useCallback } from "react";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * useSuggestionPin returns the handler a suggestion's pin fires: it pins or unpins the candidate
 * with that seed through `studio.itinerary.suggest.toggleKeep`, so the next batch reproduces a
 * pinned one. The suggestions panel and the co-pilot's conversation share it, so a pin reads and
 * behaves the same on both.
 *
 * A pin is disabled at the cap as its row last rendered it, and another may land in between (a
 * run's, or another row's). The keep then answers `capped`: nothing was pinned, and the reader is
 * told how many pins a set carries.
 *
 * @returns The handler, taking the candidate's seed. Stable while the studio's dispatch and words
 *   are, so a row passes it straight through.
 */
export const useSuggestionPin = (): ((seed: number) => void) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  return useCallback(
    (seed: number) => {
      void dispatch("studio.itinerary.suggest.toggleKeep", { seed }).then((toggled) => {
        if (toggled.ok && toggled.data.capped) {
          void dispatch("studio.alert.show", { level: "info", message: words.suggest.resultsHint });
        }
      });
    },
    [dispatch, words],
  );
};
