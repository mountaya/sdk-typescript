import { Group, Stack, Text } from "@mantine/core";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { FieldLabel } from "../../primitives/components/FieldLabel.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["import"] as const;

/**
 * ImportPreviewLegend names the two strokes an import preview paints, because the
 * map draws every routable segment twice (solid for the candidate that would be
 * created, dashed for the one that would not), and an unlabelled second line reads
 * as a mistake rather than as an offer.
 *
 * It says solid and dashed rather than "route" and "recording" because which is
 * which is per segment: a segment left on its recording paints the ROUTED line
 * dashed, and one snapped to trails paints the recording dashed. Naming them by
 * role would be wrong on half a mixed draft.
 *
 * It sits in the panel above the segment list rather than floating over the map. The
 * rows it explains are here and the toggle that flips which stroke is which is here,
 * so a panel that reads top to bottom should not send the reader to the other half of
 * the screen for its own key, and a key read AFTER the rows is a key read too late.
 * It wears the same dimmed FieldLabel every other section on this panel wears, so it
 * reads as one of them rather than as loose text between two controls.
 *
 * A leaf: no state, two lines. The caller owns whether there is anything to tell
 * apart: a draft whose segments all carry a single candidate paints no dashed twin.
 */
export const ImportPreviewLegend = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="xxs">
      <FieldLabel>{words.import.legend.title}</FieldLabel>
      <Group gap="xs" wrap="nowrap">
        <span className={"mtya-import-legend-solid"} />
        <Text c="dimmed" size="xs">
          {words.import.legend.chosen}
        </Text>
      </Group>
      <Group gap="xs" wrap="nowrap">
        <span className={"mtya-import-legend-dashed"} />
        <Text c="dimmed" size="xs">
          {words.import.legend.other}
        </Text>
      </Group>
    </Stack>
  );
};
