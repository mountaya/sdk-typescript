import { Stack } from "@mantine/core";
import type { ReactNode } from "react";

import { STUDIO_FORM_GAP, StudioFormStack } from "./StudioFormStack.js";

/**
 * SidenavContentBodyProps carry the panel's content, and nothing else.
 *
 * The geometry is the body's own: the field gap, the fill height and the inset are the
 * contract that makes the sticky header and footer seat correctly, so a panel that could pass a
 * deviating one would silently unseat its own footer. There is no layout prop left over once
 * those three are withheld, so rather than publish a design system's whole prop table with
 * three holes in it, the body takes its children and lays them out.
 */
export interface SidenavContentBodyProps {
  children: ReactNode;
}

/**
 * SidenavContentBody is a sidenav panel's body: the container a panel wraps its content in,
 * and the middle member of the panel chrome, between {@link SidenavContentHeader} and the footer
 * the panel pins to its bottom edge.
 *
 * It carries three load-bearing properties, which is why it is a component rather than three
 * props restated per panel:
 *
 * - `p="md"`, the inset. The panel track itself carries no padding, so each panel pads its own
 *   content; that is what lets the sticky header and footer break out to the panel's true edge.
 * - `mih="100%"`, which fills the track's scrolling viewport even when the content is shorter.
 *   Without it the flex column collapses to its content, the footer's `margin-top: auto` has no
 *   slack to consume, and the action stops seating at the panel's bottom edge.
 * - the studio's form gap (`md`): one vertical rhythm across every panel.
 *
 * The studio's own form panels take a variant of it that adds the compact input tier on top of
 * this same geometry.
 */
export const SidenavContentBody = ({ children }: SidenavContentBodyProps) => (
  <Stack gap={STUDIO_FORM_GAP} mih="100%" p="md">
    {children}
  </Stack>
);

/**
 * SidenavContentFormBody is {@link SidenavContentBody} for a panel whose content is a form: the
 * same panel geometry, wrapped in the studio form's compact input tier so its fields run at the
 * size every other studio form field does.
 *
 * It is a separate component rather than a flag on the body because the compact tier is a
 * nested theme provider rather than a style: a panel either is a form surface or it is not,
 * and the two read differently at the call site.
 */
export const SidenavContentFormBody = ({ children }: SidenavContentBodyProps) => (
  <StudioFormStack mih="100%" p="md">
    {children}
  </StudioFormStack>
);
