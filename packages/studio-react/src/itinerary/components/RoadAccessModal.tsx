import { Text } from "@mantine/core";
import { useCallback } from "react";

import { roadAccessColors, roadAccessGlyph } from "@mountaya/elements/style";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { MarkerGlyph } from "../../internal/components/MarkerGlyph.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { iconSizes } from "../../rules/sizing.js";
import { scopeSubjectToSegment, useItinerarySubject } from "../hooks/useItinerarySubject.js";

/** The sections these words come from. */
const SECTIONS = ["actions", "roadAccess"] as const;

/**
 * RoadAccessModal tells about the restricted stretch whose warning icon was clicked on the map:
 * what kind of way the route goes through there, who that way is open to, and that the signs on
 * the ground outrank the map.
 *
 * It only reads, so it offers no action: like the activity guide, it closes from its header, by
 * Escape or by a click outside it. It is mounted once at the studio root and reads the store slot
 * the `roadAccessOpen` tool writes, on the waypoint details dialog's arrangement, so the editing
 * studio and the read-only viewer answer an icon alike.
 *
 * The header carries the kind's own glyph in the colour the map draws it with, so the dialog
 * reads as that icon's explanation, as the location dialog carries its control's glyph. The
 * identity line under the title is the itinerary narrowed to the segment the stretch lies on
 * (`scopeSubjectToSegment`), the subject the export and directions dialogs state for a segment.
 * It is read from the itinerary on screen when the stretch is that itinerary's, so a rename is
 * shown; a viewer drawing a collection holds no single itinerary, and the line is then left
 * out. The body states the warning once, as a confirm states its consequence, and the note
 * beneath it is dimmed, as the location dialog's is.
 */
export const RoadAccessModal = () => {
  const stretch = useUiStore((state) => state.roadAccessDialog);
  const open = useUiStore((state) => state.activeItinerary);
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();

  const itinerary = open !== null && open.id === stretch?.itineraryId ? open : null;
  const segment = itinerary?.segments.find((entry) => entry.id === stretch?.segmentId) ?? null;
  const subject = scopeSubjectToSegment(useItinerarySubject(itinerary), segment, unitFormat);

  const close = useCallback(() => {
    void dispatch("studio.itinerary.segment.roadAccessClose", {});
  }, [dispatch]);

  if (stretch === null) {
    return null;
  }

  const told = words.roadAccess.kinds[stretch.kind];

  return (
    <AppModal
      closeLabel={words.actions.close}
      description={subject === null ? null : <DialogSubject {...subject} />}
      icon={<MarkerGlyph name={roadAccessGlyph(stretch.kind)} size={iconSizes.md} />}
      iconColor={roadAccessColors[stretch.kind]}
      onClose={close}
      opened
      size="sm"
      title={told.title}
    >
      <Text>{told.sentence}</Text>
      <Text c="dimmed" size="xs">
        {words.roadAccess.caution}
      </Text>
    </AppModal>
  );
};
