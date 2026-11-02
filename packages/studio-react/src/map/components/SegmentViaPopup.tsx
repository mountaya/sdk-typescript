import { Button, Divider, Stack, Text } from "@mantine/core";
import { useCallback } from "react";

import type { MapClient } from "@mountaya/elements/editor";
import { selectSegmentViaPrompt } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { MapAnchoredPopup } from "./MapAnchoredPopup.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segmentEditing"] as const;

/**
 * POPUP_WIDTH is narrower than the right-click readout menu: this popup carries a
 * one-line question and two actions, so a readout's width would read as a panel.
 */
const POPUP_WIDTH = 232;

/** SegmentViaPopupProps are what {@link SegmentViaPopup} takes: the map it floats over. */
interface SegmentViaPopupProps {
  /**
   * The live map client the popup floats over. The popup is dismissed on the map's next camera
   * move, the same way the right-click readout menu is. A null client subscribes to no move.
   */
  client: MapClient | null;
}

/**
 * SegmentViaPopup is the prompt raised when a gesture lands on an existing handle of the
 * segment being edited, asking whether to pass through the point again or remove it.
 *
 * Clicking a handle is ambiguous (a user tidying up wants it gone, a user closing a loop
 * clicked it to route through it again), and a segment edit has no undo affordance on the map
 * itself, so the engines refuse their destructive default and ask here instead.
 *
 * Two actions, both routed through the bus (the single mutation surface, so the agent can
 * drive the same resolutions): pass through the point again, which appends its coordinate to
 * the end of the draft and is how a loop is closed; and remove it, the destructive path, in
 * the app's red treatment. Dismissing changes nothing. This popup IS the confirmation, so
 * there is no ConfirmModal behind it.
 *
 * It renders in the shared {@link MapAnchoredPopup}, which owns the anchoring, the arrow, and
 * the dismissal trio (camera move, Escape, outside pointerdown): the same shell the
 * right-click readout menu uses, so the two read as one family.
 */
export const SegmentViaPopup = ({ client }: SegmentViaPopupProps) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  // The open prompt. useShallow settles on an unchanged index + anchor, so a
  // re-render that leaves the prompt where it is does not churn the popup.
  const prompt = useUiStoreShallow(selectSegmentViaPrompt);

  const close = useCallback(() => {
    void dispatch("studio.itinerary.segment.via.promptClose", {});
  }, [dispatch]);

  // Both actions run the same shape: dispatch the resolution and, when a bound
  // refuses it (the two-point floor, the pinned start that continues the previous
  // segment, the router's via cap), surface the localized reason as a map alert and
  // dismiss: a silent no-op would read as a dead button. The tool layer stays the
  // authoritative guard; this only reacts to its structured failure.
  const resolve = useCallback(
    (
      tool: "studio.itinerary.segment.via.remove" | "studio.itinerary.segment.via.repeat",
      index: number,
      refusedMessage: string,
    ) => {
      void dispatch(tool, { index }).then((result) => {
        if (result.ok) {
          return;
        }

        void dispatch("studio.alert.show", { level: "info", message: refusedMessage });
        close();
      });
    },
    [dispatch, close],
  );

  // The slot is null (no prompt open): render nothing. Guarding after the hooks
  // keeps them unconditional.
  if (!prompt) {
    return null;
  }

  return (
    <MapAnchoredPopup client={client} onClose={close} point={prompt.point} width={POPUP_WIDTH}>
      <Text fw={600} pt="sm" px="sm" size="sm">
        {words.segmentEditing.viaPrompt.title}
      </Text>
      <Text c="dimmed" px="sm" size="xs">
        {words.segmentEditing.viaPrompt.body}
      </Text>

      <Divider mt="sm" />
      <Stack gap="xxs" p="sm">
        <Button
          fullWidth
          leftSection={<Glyph name="action-repeat-via" size={iconSizes.xs} />}
          onClick={() =>
            resolve(
              "studio.itinerary.segment.via.repeat",
              prompt.index,
              words.segmentEditing.viaPrompt.repeatRefused,
            )
          }
        >
          {words.segmentEditing.viaPrompt.repeat}
        </Button>
        <Button
          color="red"
          fullWidth
          leftSection={<Glyph name="action-delete" size={iconSizes.xs} />}
          onClick={() =>
            resolve(
              "studio.itinerary.segment.via.remove",
              prompt.index,
              words.segmentEditing.viaPrompt.removeRefused,
            )
          }
          variant="light"
        >
          {words.segmentEditing.viaPrompt.remove}
        </Button>
      </Stack>
    </MapAnchoredPopup>
  );
};
