import { Box, Card, Group, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

/** PlaceCardProps carry the card's heading, the line under it, an optional action, and its body. */
interface PlaceCardProps {
  /** A control pinned to the right of the title row: an add, a count, a reset. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
  /** The section's one-line "what this is", dimmed under the title. */
  readonly description: ReactNode;
  readonly title: ReactNode;
}

/**
 * PlaceCard is the titled card every section of the place editor renders in.
 *
 * A padded, bordered Card whose header stacks a semibold title over a dimmed one-line
 * description, with an optional control pinned to the right of the title row: the settings-card
 * shape a reader already knows from an account's settings, so the editor reads as one before a
 * word of it is read.
 *
 * The three Card props are stated rather than inherited: a host's theme gives a Card whatever
 * theirs says, and a published card that read as a borderless box in somebody else's app would
 * be this shape only by coincidence.
 *
 * **The description is required.** Every section here is written for somebody other than the
 * author (a visitor reading the card, a runner checking a cut-off, an app following a link),
 * and saying who is the difference between a form and an editor.
 *
 * The action never shrinks; the title column absorbs the squeeze. A Mantine Button sets
 * `overflow: hidden`, which collapses a flex item's automatic minimum size to zero, so without
 * the fixed basis the control would give up width to a long title and clip its own label, which
 * has no ellipsis to soften it.
 */
export const PlaceCard = ({ action, children, description, title }: PlaceCardProps) => (
  <Card padding="lg" radius="md" withBorder>
    <Group align="flex-start" justify="space-between" mb="sm">
      <Stack gap="xxs">
        <Text fw={600}>{title}</Text>
        <Text c="dimmed">{description}</Text>
      </Stack>
      {action === undefined ? null : <Box flex="0 0 auto">{action}</Box>}
    </Group>
    {children}
  </Card>
);
