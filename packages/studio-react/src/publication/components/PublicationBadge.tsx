import { Badge } from "@mantine/core";

import {
  type PublicationState,
  publicationColor,
  publicationLabel,
} from "@mountaya/studio/strings";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish"] as const;

/**
 * PublicationBadgeProps carry the state to name. The caller decides whether to
 * render at all; the badge only owns the word and the hue.
 */
interface PublicationBadgeProps {
  state: PublicationState;
}

/**
 * PublicationBadge names an itinerary's publication state in one word, in the one
 * colour {@link publicationColor} assigns it.
 *
 * It never shrinks. It sits beside explanatory copy that is free to wrap, and a
 * badge that gives up its own width to that copy is a badge that stops saying
 * anything.
 *
 * It is a leaf: it takes one prop and forwards nothing. A caller that wants it to be
 * a Tooltip target must wrap it in a Box or span for the cloned ref and the hover
 * handlers to land on: a Tooltip placed straight on it is silently unreachable.
 */
export const PublicationBadge = ({ state }: PublicationBadgeProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Badge color={publicationColor[state]} flex="0 0 auto" size="sm" variant="light">
      {publicationLabel(words.publish, state)}
    </Badge>
  );
};
