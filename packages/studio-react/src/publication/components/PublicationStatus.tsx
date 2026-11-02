import { Group, Text, Tooltip } from "@mantine/core";

import type { PublicationState } from "@mountaya/studio/strings";

import { METADATA_SEPARATOR } from "../../rows/components/RowMetadata.js";
import { PublicationDot } from "./PublicationDot.js";

/**
 * HINT_TOOLTIP_WIDTH lets the explanatory sentence wrap to a readable measure instead
 * of running off as one long line: the tooltip is prose, not a label.
 */
const HINT_TOOLTIP_WIDTH = 220;

/**
 * PublicationStatusProps are the four values usePublicationHint resolves for a publication
 * band's left half: the state the mark is coloured by, the word for it, the dimmed age of what
 * is live (null when nothing has ever been published), and the sentence explaining the state on
 * hover.
 */
interface PublicationStatusProps {
  detail: string | null;
  hint: string;
  label: string;
  state: PublicationState;
}

/**
 * PublicationStatus is a publication band's left half: a mark, the state word, then the dimmed
 * age of what the public sees, in the metadata idiom the itinerary and segment rows already read
 * in. The sentence explaining it is the tooltip: the line is legible without it, so it is there
 * for whoever wants the reason rather than in everybody's way.
 *
 * It is its own component because each band returns from several places (the settled row and
 * the actionable one) and because the itinerary's band and the zone's say the same thing of two
 * kinds of resource. This half is identical in all of them: written more than once it would be
 * one edit away from two of them disagreeing about how the same state reads.
 */
export const PublicationStatus = ({ detail, hint, label, state }: PublicationStatusProps) => (
  <Tooltip label={hint} multiline w={HINT_TOOLTIP_WIDTH}>
    <Group className="mtya-subheader-status" gap="xxs" wrap="nowrap">
      <PublicationDot state={state} />
      <Text fw={500} fz="xs">
        {label}
      </Text>
      {detail === null ? null : (
        <Text c="dimmed" className="mtya-subheader-age" fz="xs" truncate>
          {`${METADATA_SEPARATOR}${detail}`}
        </Text>
      )}
    </Group>
  </Tooltip>
);
