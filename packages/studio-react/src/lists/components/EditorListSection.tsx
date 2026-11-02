import { Group, Stack, Text, Tooltip } from "@mantine/core";
import type { ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { FieldLabel } from "../../primitives/components/FieldLabel.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * EditorListSectionProps drive the labeled, bordered list shell the segment and
 * waypoint editors wrap their rows in. `label` is the section heading (e.g.
 * "Segments"); `count` is the number shown right-aligned in the header; `children`
 * are the rows, each direct child becoming one padded, divider-separated row inside
 * the box. `limit`, when set, turns the plain count into an "X/Y" cap that stays
 * visible even at zero so the ceiling reads before the first row lands (a ceiling a
 * host holds its list to: the studio sets none on segments or waypoints); left
 * undefined, the count keeps its default behavior and hides at zero.
 * `limitTooltip`, when set alongside `limit`, sits in an info glyph beside the
 * cap whose right-anchored tooltip explains it (rendered only when both are present).
 * `action` is an optional node seated at the header's far right, after the counter:
 * a slot rather than a flag, so a section that needs a link beside its heading (the
 * import draft's routing guide) composes one instead of the shell growing a mode.
 * `required` marks the section the way a required field is marked, for a list an empty
 * selection is not a valid answer to (the duplicate form's segments).
 */
export interface EditorListSectionProps {
  action?: ReactNode;
  children: ReactNode;
  count: number;
  label: string;
  limit?: number | undefined;
  limitTooltip?: string | undefined;
  required?: boolean | undefined;
}

/**
 * EditorListSection is the shared chrome around an editor's list of rows
 * (persisted segments/waypoints and the import draft's). It renders a header that
 * pairs the section label on the left with the row count on the right (bare and
 * hidden at zero by default, or a persistent "X/Y" cap when a `limit` is passed),
 * then a bordered container whose border and radius match the form inputs above it;
 * each direct child renders as one padded row, with a hairline divider between rows.
 * It is purely presentational (the count and the rows are passed in), so the same
 * shell serves every list. An empty list still renders the labeled header and an
 * empty box, so the section reads consistently before the first row lands.
 */
export const EditorListSection = ({
  action,
  children,
  count,
  label,
  limit,
  limitTooltip,
  required,
}: EditorListSectionProps) => {
  // The header's right slot shows the row count. A capped list (a ceiling the host
  // states) renders it as "X/Y" and keeps it visible even at zero so the ceiling reads
  // before the first row lands; an uncapped list shows the bare count and drops it at
  // zero so the header reads as a plain label rather than a stray "0".
  const showCounter = limit !== undefined || count > 0;

  let counter: ReactNode = null;
  if (showCounter && limit === undefined) {
    // Uncapped list (every list the studio places itself): the plain row count.
    counter = (
      <Text c="dimmed" size="xs">
        {count}
      </Text>
    );
  } else if (showCounter) {
    // Capped list (a ceiling the host states): the "X/Y" count paired with an info glyph
    // whose right-anchored tooltip states the ceiling. The number
    // stays a plain readout while the glyph carries the explanation. The tooltip mounts
    // only when explanatory copy is supplied.
    counter = (
      <Group gap="xxs">
        <Text c="dimmed" size="xs">
          {`${count}/${limit}`}
        </Text>
        {limitTooltip !== undefined ? (
          <Tooltip
            classNames={{ tooltip: "mtya-editor-list-limit-tooltip" }}
            label={limitTooltip}
            position="right"
          >
            <Glyph
              className="mtya-editor-list-limit-glyph"
              label={limitTooltip}
              name="info"
              size={iconSizes.xs}
            />
          </Tooltip>
        ) : null}
      </Group>
    );
  }

  return (
    <Stack gap="xxs">
      <Group justify="space-between">
        {/* The section heading IS a form input label (dimmed, xs, medium weight, NOT
        uppercase), so a list section reads as one family with the fields above it
        rather than as a louder nav-style heading. It renders through the shared
        FieldLabel so the treatment, and the required mark, come from one place. */}
        <FieldLabel required={required}>{label}</FieldLabel>
        {/* The counter is a readout and the action is a control, so they sit together
        at the far right in that order: the number stays adjacent to the label it
        counts, and the link lands where every other trailing affordance does. */}
        <Group gap="xs" wrap="nowrap">
          {counter}
          {action}
        </Group>
      </Group>

      <div className="mtya-editor-list">{children}</div>
    </Stack>
  );
};
