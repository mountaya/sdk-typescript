import { useCallback, useRef, useState } from "react";

import { defaultSegmentName, generateFriendlyName } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useFriendlyNameBanks } from "./useFriendlyNameBanks.js";

/**
 * StartFromSuggestion is what {@link useStartFromSuggestion} answers: the handler, and whether a
 * start it sent is still out.
 */
interface StartFromSuggestion {
  /** True from a press until `studio.itinerary.suggest.startFrom` has answered it. */
  readonly pending: boolean;
  /**
   * Starts a new itinerary from the previewed suggested route. A press while a start is out does
   * nothing. Stable across renders, so a button takes it as its `onClick`.
   */
  readonly startFrom: () => void;
}

/**
 * useStartFromSuggestion returns the handler the selected result row fires to
 * start a new itinerary from the previewed suggested route. The itinerary lands
 * with a generated friendly name (the tool bus is a leaf with no i18n or name
 * banks, so it is generated here from the active locale's word banks, the same
 * banks the create form draws from). The first segment lands with the positional
 * "Segment #1" label, matching the create and import flows. Both ride into
 * `studio.itinerary.suggest.startFrom` as input. The tool sequences the commit +
 * opens the first segment for editing; the row only supplies the names and
 * dispatches.
 *
 * The start routes the candidate before it stages anything, so the handler holds from a press
 * until the verb answers: a second press in between dispatches nothing and draws no second
 * name. Nothing is read off the answer's `staged`. It is false only for a run that asks over a
 * draft staged already, and a reader's press is never that call: `ok` here means the draft is
 * staged, and a route that could not be read is shown by the suggest session's own status.
 */
export const useStartFromSuggestion = (): StartFromSuggestion => {
  const { dispatch } = useStudioDispatch();
  const friendlyBanks = useFriendlyNameBanks();
  const [pending, setPending] = useState(false);
  // The ref refuses a second press that lands before the render that would disable the button.
  const pendingRef = useRef(false);

  const startFrom = useCallback(() => {
    if (pendingRef.current) {
      return;
    }

    pendingRef.current = true;
    setPending(true);
    void dispatch("studio.itinerary.suggest.startFrom", {
      itineraryName: generateFriendlyName(friendlyBanks, Math.random),
      segmentName: defaultSegmentName(0),
    }).finally(() => {
      pendingRef.current = false;
      setPending(false);
    });
  }, [dispatch, friendlyBanks]);

  return { pending, startFrom };
};
