import { Box } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * SidenavContentFooterProps carry the action content the footer pins to the bottom of a
 * sidenav panel, typically the panel's primary button.
 */
interface SidenavContentFooterProps {
  children: ReactNode;
}

/**
 * SidenavContentFooter is the bottom-pinned half of a sidenav panel's chrome, and the
 * counterpart of {@link SidenavContentHeader}.
 *
 * It sticks to the bottom of the panel's own scrolling viewport so the action stays reachable
 * while the fields scroll beneath it. The page background fills the cell to occlude rows
 * passing under it, a hairline top divider separates it from the scrolling body, and negative
 * inline and bottom margins break it out of the panel's own inset so the divider spans the
 * panel's full width and the footer seats flush at the very bottom.
 *
 * Those margins are why it has to be rendered inside a {@link SidenavContentBody}: the breakout
 * cancels that body's padding by exactly the amount the body applies it.
 */
export const SidenavContentFooter = ({ children }: SidenavContentFooterProps) => (
  <Box className="mtya-sidenav-footer">{children}</Box>
);
