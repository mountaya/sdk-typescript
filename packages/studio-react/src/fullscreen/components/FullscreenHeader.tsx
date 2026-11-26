import { ActionIcon, Box, Group, Text } from "@mantine/core";
import type { ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * FullscreenHeaderProps drive the shared full-screen top bar: the surface `title`, an
 * optional dimmed `subject` rendered after a dot separator (the identity of the
 * itinerary the surface acts on, hidden until it resolves), the `onClose` handler the
 * close affordance dispatches with its accessible `closeLabel`, and an optional
 * centered slot (`children`) for a surface with something of its own to put in the bar.
 *
 * The subject is a node rather than a string so a full-screen surface states the SAME
 * identity a centered dialog does (the shared DialogSubject, glyph and measurements
 * included) instead of a name the two surfaces would have to keep in step by hand.
 */
export interface FullscreenHeaderProps {
  readonly children?: ReactNode;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly subject?: ReactNode;
  readonly title: string;
}

/**
 * FullscreenHeader is the editor-style top bar shared by the full-screen studio
 * surfaces (the export-as-video and embed-in-website wizards and the waypoint details
 * workbench): one row carrying the surface title with the subject (the itinerary name)
 * beside it after a dot, an optional centered slot, and the close affordance. The close
 * carries an aria-label only (no tooltip, since a bare close glyph reads on its own), so
 * every surface presents an identical header. The header owns no state; the caller
 * passes the title, subject, and slot.
 *
 * The title holds its width and the subject is what yields: a long name ellipsises
 * inside the room the bar has left, and never pushes the close affordance out of it. In
 * a narrow studio the subject stands under the title, at the bar's full width.
 */
export const FullscreenHeader = ({
  children,
  closeLabel,
  onClose,
  subject,
  title,
}: FullscreenHeaderProps) => (
  <Box className={"mtya-fullscreen-header"} px="md" py="xs">
    <Group justify="space-between" wrap="nowrap">
      <Box className={"mtya-fullscreen-header-identity"}>
        {/* The one heading treatment every dialog title shares, reached through the
            theme variant rather than restated here: a centered dialog gets the same
            class through Mantine's own title slot, so the two cannot drift. */}
        <Text
          className={"mtya-fullscreen-header-title"}
          component="h2"
          truncate
          variant="dialog-title"
        >
          {title}
        </Text>
        {subject ? (
          <Group className={"mtya-fullscreen-header-subject"} gap="xs" wrap="nowrap">
            <Text c="dimmed" className={"mtya-fullscreen-header-dot"}>
              ·
            </Text>
            {subject}
          </Group>
        ) : null}
      </Box>

      {children}

      <ActionIcon aria-label={closeLabel} onClick={onClose} variant="subtle">
        <Glyph name="close" size={iconSizes.md} />
      </ActionIcon>
    </Group>
  </Box>
);
