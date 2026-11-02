import { Box, Button, Stack, Tooltip } from "@mantine/core";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SidenavContentFooter } from "../../panels/components/SidenavContentFooter.js";
import { useStartFromSuggestion } from "../hooks/useStartFromSuggestion.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["itineraryForm", "suggest"] as const;

/**
 * SuggestFormActionsProps carry the derived generation state the two buttons read:
 * `suggestLabel` is the localized Suggest verb (plain, or the keep/fresh math once
 * candidates are pinned); `canGenerate` and `exhausted` gate the Suggest button (the latter
 * because regenerating under spent constraints is futile); `atLimit` also gates it
 * at the agreement's itinerary limit, wearing the reason (which names the `limit`) in a
 * tooltip; `generating` marks it busy; and `hasSelection` is whether a
 * candidate is previewed, which both reveals the Start-from button and demotes the
 * Suggest button to a secondary variant.
 */
interface SuggestFormActionsProps {
  atLimit: boolean;
  canGenerate: boolean;
  exhausted: boolean;
  generating: boolean;
  hasSelection: boolean;
  limit: number | null;
  suggestLabel: string;
}

/**
 * SuggestFormActions is the suggest generation footer: the bottom-pinned primary
 * action(s) the generation phase renders through SidenavContentFooter. Unlike the
 * shared single-verb SidenavFormActions, it stacks TWO buttons when a candidate is
 * previewed: "Start from this itinerary" (the filled primary that shapes the
 * previewed route into an editable draft) on top, then "Suggest itineraries"
 * demoted to the Mantine default variant below, so exactly one filled primary
 * shows. With nothing previewed only the Suggest button renders, filled. The
 * Suggest button is disabled until the request-anchoring inputs are set
 * (`canGenerate`) and while the pool is spent for the current constraints
 * (`exhausted`), since a regenerate would return the same short batch; editing a
 * constraint clears `exhausted` and re-enables it. Both buttons route through the
 * tool bus, the one mutation surface, so the footer holds no state of its own;
 * the Start-from handler generates the itinerary + segment names from the active
 * locale's word banks before dispatching, since the bus is a leaf with no name
 * banks.
 */
export const SuggestFormActions = ({
  atLimit,
  canGenerate,
  exhausted,
  generating,
  hasSelection,
  limit,
  suggestLabel,
}: SuggestFormActionsProps) => {
  // No organization in scope here: a suggest run creates into whatever the form's own picker
  // holds, and the prompt this reads is about the reader's agreement rather than one org.
  const billing = useStudioBillingGate(null);
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  // The start-from handler generates the itinerary + segment names from the active
  // locale's word banks before dispatching, and is stable, so the button passes it
  // straight to onClick. It holds while its own start is out, and the button shows it.
  const { pending: starting, startFrom } = useStartFromSuggestion();

  // The Suggest button, disabled while generation is not allowed, the pool is spent, or
  // the itinerary limit is reached. At the limit it wears the reason in a
  // tooltip through the Box shim below (a disabled Button swallows the pointer events its
  // Tooltip parent needs).
  const suggestButton = (
    <Button
      disabled={!canGenerate || exhausted || atLimit}
      fullWidth
      loading={generating}
      onClick={() => {
        void dispatch("studio.itinerary.suggest.generate", {});
      }}
      size="sm"
      variant={hasSelection ? "default" : undefined}
    >
      {suggestLabel}
    </Button>
  );

  return (
    <SidenavContentFooter>
      <Stack gap="xxs">
        {/* The host's limit prompt sits directly above the Suggest action, so a reader at the
            limit meets it right where generation is held.

            Gated on `atLimit` here, like every other surface that places it. The prompt carries
            NO gate of its own (the studio decides where and while it applies), so rendering it
            unconditionally would show it to every reader, including those with no itinerary
            limit, whom it can never apply to. */}
        {atLimit ? billing.limitPrompt : null}

        {/* The previewed candidate's commit affordance: the single filled primary,
            carried with no icon (the explicit verb carries the meaning). It shows
            only while a candidate is previewed, above the demoted Suggest button. */}
        {/* Held while a generation is out too: the batch that lands replaces the candidates,
            so a start pressed meanwhile would stage a route the list no longer shows. */}
        {hasSelection ? (
          <Button disabled={generating} fullWidth loading={starting} onClick={startFrom} size="sm">
            {words.suggest.startFrom}
          </Button>
        ) : null}

        {atLimit && limit !== null ? (
          <Tooltip label={words.itineraryForm.limit.guard(limit)}>
            {/* A disabled Button does not bubble pointer events to its Tooltip parent, so
                the reason stays unreachable; the Box shim restores the hover surface
                without changing the disabled affordance. */}
            <Box>{suggestButton}</Box>
          </Tooltip>
        ) : (
          suggestButton
        )}
      </Stack>
    </SidenavContentFooter>
  );
};
