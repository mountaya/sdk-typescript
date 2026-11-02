import { Button, Group, Overlay, Paper, Stack, Text } from "@mantine/core";
import type { ReactElement } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { useDirectorChat, useDirectorStore } from "../providers/DirectorChatProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["director"] as const;

/**
 * WizardDirectingIndicator is the "directing the camera…" cue + the single Stop over the wizard's
 * preview stage while the director's run drives the Camera Plan. It does NOT Portal out to
 * document.body and does NOT rely on an `inert` lock: it is an absolutely-positioned Mantine
 * Overlay that fills its nearest positioned ancestor, so the wizard places it over the whole
 * preview stage (the aspect frame AND the transport beneath it), dimming the preview the plan edits
 * drive while the director chat (mounted in the Camera rail's slot, outside this overlay) stays
 * fully interactive. The wizard additionally disables the mode cards (under a bare scrim), the
 * preview transport, and the footer while directing; this overlay is the visible cue + the live
 * Stop, which disposes the director run through the provider. It renders nothing when idle so the
 * overlay leaves the tree entirely rather than relying on opacity.
 */
export const WizardDirectingIndicator = (): ReactElement | null => {
  const words = useStudioScopedStrings(SECTIONS);
  const { directing, stop } = useDirectorChat();
  const activeTool = useDirectorStore((store) => store.activeTool);

  if (!directing) {
    return null;
  }

  return (
    // The Overlay fills its nearest positioned ancestor (the preview stage is a
    // relative box wrapping the aspect frame + the transport), dimming the whole
    // preview. The color is left at the black default: the scrim wants neutral
    // dimming, not a theme hue, and the style guard forbids a hex shortcut.
    <Overlay backgroundOpacity={0.35} blur={1} center>
      <Paper p="md" shadow="md" withBorder>
        <Stack>
          <Text fw={500}>{words.director.directing}</Text>
          <Text c="dimmed">{activeTool ?? words.director.activity}</Text>
          <Group justify="flex-end">
            <Button
              color="red"
              leftSection={<Glyph name="action-stop" size={iconSizes.sm} />}
              onClick={stop}
              variant="light"
            >
              {words.director.stop}
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Overlay>
  );
};
