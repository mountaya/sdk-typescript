import { Group, ScrollArea } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * ProfileStatStripProps carry the strip's stat cells. The strip owns only the
 * one-row layout; each caller supplies its own {@link Stat} children.
 */
interface ProfileStatStripProps {
  children: ReactNode;
}

/**
 * ProfileStatStrip is the single-row frame both profile stat strips render in (the
 * route summary, {@link Characteristics}, and the hovered-point readout,
 * {@link CursorReadout}), so the two cannot drift in gap, wrapping, or overflow
 * behaviour.
 *
 * The row NEVER wraps. The elevation panel's height budget (the docked embed
 * profile's fit padding and its collapse tiers) is computed from a single-line
 * characteristics row, so a strip that wrapped to two or three lines on a narrow
 * viewport would silently inflate the panel and push the camera fit out of true.
 * `wrap="nowrap"` pins it to one line and the ScrollArea makes the overflow
 * reachable by swipe instead of hiding it, so a phone viewer still reads every
 * stat.
 *
 * The scrollbar is suppressed (`type="never"`, `scrollbarSize={0}`): a visible
 * gutter would add height to the very row whose height is load-bearing, and the
 * strip sits inside a hover-sensitive panel where a scrollbar reads as chrome.
 * The gap tightens below `sm` (see the stylesheet) so more cells fit before any
 * scrolling is needed at all.
 */
export const ProfileStatStrip = ({ children }: ProfileStatStripProps) => (
  <ScrollArea scrollbarSize={0} scrollbars="x" type="never" w="100%">
    <Group className={"mtya-profile-strip-row"} wrap="nowrap">
      {children}
    </Group>
  </ScrollArea>
);
