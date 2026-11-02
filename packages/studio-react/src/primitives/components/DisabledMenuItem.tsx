import { Box, Menu, Tooltip } from "@mantine/core";
import type { ReactNode } from "react";

import { DisabledReason } from "./DisabledReason.js";

/**
 * DisabledMenuItemProps drive one shown-but-inert item: the verb's glyph and label as the live
 * item would carry them, the `reason` sentence that explains the refusal, and the optional
 * `color` the destructive item keeps so Delete reads red whether or not it is available.
 */
interface DisabledMenuItemProps {
  color?: string | undefined;
  icon: ReactNode;
  label: string;
  reason: string;
}

/**
 * DisabledMenuItem is how every contextual menu in this package refuses: the verb stays where
 * the user reaches for it, dimmed, naming WHY rather than vanishing and reading as a missing
 * feature.
 *
 * It lives here rather than beside one menu because several surfaces draw it: `SegmentRowMenu`,
 * `ItineraryActionsMenu`, and the plugin renderers, which need it for the agent lock. One
 * component is what keeps every refusal in the studio identical.
 *
 * The Box is load-bearing rather than decoration. A disabled `Menu.Item` renders a native
 * `<button disabled>`, which swallows pointer events, so a Tooltip placed directly on it never
 * fires; the Box receives the hover instead while the item keeps its role and keyboard
 * navigation still skips it. {@link DisabledReason} carries the same sentence into the
 * accessible name, so a reader who never hovers anything hears the verb and its reason together.
 *
 * Unexported from the package. It takes no `strings`: the sentence is the caller's, because the
 * reason a verb is refused belongs to whoever knows the rule.
 */
export const DisabledMenuItem = ({ color, icon, label, reason }: DisabledMenuItemProps) => (
  <Tooltip label={reason} withinPortal>
    <Box>
      <Menu.Item color={color} disabled fz="xs" leftSection={icon}>
        {label}
        <DisabledReason>{reason}</DisabledReason>
      </Menu.Item>
    </Box>
  </Tooltip>
);
