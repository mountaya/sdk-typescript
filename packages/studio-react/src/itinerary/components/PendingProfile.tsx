import { Box, Group, Paper, Stack, Text } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";

import { PROFILE_CHART_HEIGHT, type UnitFormatOptions } from "@mountaya/elements/profile";
import type { RestActivitySlug } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { iconSizes } from "../../rules/sizing.js";
import type { ProfileCharacteristics } from "../rules/profileModel.js";
import { Characteristics } from "./Characteristics.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/**
 * profilePendingStyle reserves the chart's exact height while the curve is still being
 * routed, so the panel does not grow under the map when it arrives.
 *
 * The height is load-bearing rather than cosmetic: the caller lays a floating panel out
 * against the docked profile's measured height, so a placeholder shorter than the chart would
 * have the layers panel jump the moment the first route came back.
 */
const profilePendingStyle = {
  alignItems: "center",
  display: "flex",
  height: PROFILE_CHART_HEIGHT,
  justifyContent: "center",
} satisfies CSSProperties;

/**
 * PROFILE_DRAW_PROMPT_MAX_WIDTH bounds the "draw your first points" block so its two lines stay
 * two lines.
 *
 * The docked profile runs the full width of the map (a thousand pixels and more), and the
 * EmptyState's row fills whatever it is given, so unbounded the description would set as one
 * very long line across an otherwise empty strip. The cap is also what keeps the block inside
 * {@link profilePendingStyle}'s fixed height: that height is the chart's, held so the panel
 * does not resize when the curve arrives, and copy free to wrap to a third line would spill out
 * of it.
 */
const PROFILE_DRAW_PROMPT_MAX_WIDTH = 420;

/**
 * profileEmptyStyle holds the same slot as {@link profilePendingStyle} but as a FLOOR
 * rather than a fixed height.
 *
 * The pending placeholder is one dimmed line and fits the chart's height exactly, which is what
 * keeps the panel from resizing when the curve arrives. The empty state carries an ACTION, and
 * a fixed height would have the add button overflow the box it is centred in. A minimum keeps
 * the property that matters (the panel never shrinks below the chart, so a floating panel
 * laid out against it does not jump) while letting the one state that needs more room have it.
 */
const profileEmptyStyle = {
  alignItems: "center",
  display: "flex",
  justifyContent: "center",
  minHeight: PROFILE_CHART_HEIGHT,
} satisfies CSSProperties;

/** PendingProfileProps are what the profile's frame shows while it has no curve yet. */
interface PendingProfileProps {
  readonly activitySlug: RestActivitySlug | null;
  readonly characteristics: ProfileCharacteristics;
  readonly emptyAction: ReactNode;
  /** Whether no line has been drawn at all, which is an invitation and not a wait. */
  readonly nothingDrawn: boolean;
  readonly showCharacteristics: boolean;
  readonly showElevation: boolean;
  readonly unitFormat: UnitFormatOptions;
}

/**
 * PendingProfile is the profile's frame while a segment's geometry is still being resolved:
 * the live figures where there are some, and a placeholder where the curve goes.
 */
export const PendingProfile = ({
  activitySlug,
  characteristics,
  emptyAction,
  nothingDrawn,
  showCharacteristics,
  showElevation,
  unitFormat,
}: PendingProfileProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Paper px="sm" py="xs" radius="sm" w="100%" withBorder>
      <Stack>
        {/* The activity badge belongs to a ROUTE: it labels the figures beside it. With
            nothing drawn there are no figures, and a lone badge over an invitation to start
            drawing reads as a header for content that is not there. */}
        {showCharacteristics && !nothingDrawn ? (
          <Group align="center" gap="sm" wrap="nowrap">
            {activitySlug ? (
              <Box visibleFrom="xs">
                <ActivityIcon size="2.25rem" slug={activitySlug} />
              </Box>
            ) : null}
            {/* The live figures, which DO arrive before the curve does: distance and
                ascent update per routed response while the geometry is still null. */}
            <Characteristics characteristics={characteristics} unitFormat={unitFormat} />
          </Group>
        ) : null}
        {showElevation ? (
          // mantine:exempt (the chart's own height, held so the panel does not resize
          // under the map when the curve arrives). The caller lays a floating panel out
          // against this height, so growing into it later would shift the layers panel.
          <Box style={nothingDrawn ? profileEmptyStyle : profilePendingStyle}>
            {/* Two different absences, and only one of them is a wait.
                Nothing has been drawn yet, so there is no profile to be patient for: the
                panel is at its widest and emptiest exactly when the reader has just opened
                the editor and is looking for what to do, and an ellipsis in dimmed 11px
                would tell them to wait for something that is never coming. It carries the
                EmptyState the rest of the studio's absences are drawn with (the same
                inline block the segment list uses a few hundred pixels away), so the
                invitation reads as part of the editor rather than as a stalled panel.
                Once a line exists, the wait is real and the wording names it. */}
            {nothingDrawn ? (
              <Box maw={PROFILE_DRAW_PROMPT_MAX_WIDTH}>
                <EmptyState
                  action={emptyAction}
                  description={words.profile.draw.description}
                  icon={<Glyph name="action-pick-point" size={iconSizes.md} />}
                  size="inline"
                  title={words.profile.draw.title}
                />
              </Box>
            ) : (
              <Text c="dimmed" size="xs">
                {words.profile.pending}
              </Text>
            )}
          </Box>
        ) : null}
      </Stack>
    </Paper>
  );
};
