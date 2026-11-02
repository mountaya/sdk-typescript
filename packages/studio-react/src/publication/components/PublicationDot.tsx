import { Box } from "@mantine/core";

import { type PublicationState, publicationColor } from "@mountaya/studio/strings";

/**
 * PublicationDotProps carry the state to paint. The caller names the state in words
 * beside it; the dot only carries the hue.
 */
interface PublicationDotProps {
  state: PublicationState;
}

/**
 * PublicationDot is the publication state as a single coloured mark, for the status
 * line in the editor's header.
 *
 * It is the quiet form of {@link PublicationBadge}. A badge is a label with a filled
 * background and a hue of its own, which is the right weight when the state is the
 * only thing on the surface (the unpublished panel), and the wrong one in a header,
 * where a filled label is the loudest thing in the panel and reads as a fault rather than
 * as a stage. A dot spends the same colour on a tenth of the
 * ink and leaves the words beside it to do the naming, which is what lets the whole
 * state fit on one line with its action.
 *
 * It is decorative on purpose: it carries no accessible name, because the state is
 * already written out in the text it sits beside and a screen reader announcing the
 * colour as well would say the same thing twice.
 */
export const PublicationDot = ({ state }: PublicationDotProps) => (
  <Box aria-hidden bg={publicationColor[state]} className="mtya-publication-dot" />
);
