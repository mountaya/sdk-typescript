import { Box, Button, Group, Stack, Tabs, Text, Tooltip } from "@mantine/core";
import { useState } from "react";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import {
  previewWaypoint,
  WAYPOINT_SECTIONS,
  type WaypointEditorSection,
  type WaypointIcon,
  waypointSectionLabel,
} from "@mountaya/studio";

import { FullscreenHeader } from "../../fullscreen/components/FullscreenHeader.js";
import { FullscreenModal } from "../../fullscreen/components/FullscreenModal.js";
import { useReportUnsavedForm } from "../../guards/hooks/useReportUnsavedForm.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { useWaypointDetailsEditor } from "../hooks/useWaypointDetailsEditor.js";
import { WaypointSectionFields } from "./WaypointDetailFields.js";
import { WaypointPlacesColumn } from "./WaypointPlacesColumn.js";
import { WaypointPreviewCard } from "./WaypointPreviewCard.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "amenities",
  "amenityGroups",
  "placeEditor",
  "segments",
  "waypointDetails",
  "waypointEditor",
] as const;

/** The context column: a card about one place, at the width the card's photo grid needs. */
const ASIDE_WIDTH = 330;

/** WaypointWorkbenchProps carry the place, the itinerary every write is qualified by, and the
 * name the place reads with its name field empty. */
interface WaypointWorkbenchProps {
  /**
   * The name the place reads once its name field is empty, under the glyph the form holds. The
   * field shows it as its placeholder and the card previews it: a point's automatic name, which
   * follows the glyph, and a point of interest's own, which does not.
   */
  readonly autoNameOf: (icon: WaypointIcon | null) => string;
  readonly itineraryId: string;
  readonly onClose: () => void;
  readonly waypoint: ItineraryWaypoint;
}

/**
 * WaypointWorkbench is where a waypoint stops being a pin and becomes a place.
 *
 * **It is full-screen, and that is a reachability decision rather than an ambition.** A centred
 * dialog with every section in it puts Save several hundred pixels below the fold on the surface
 * the author saves from, so its sections end up collapsed, and a collapsed section is a section
 * most authors never open. A place carries more than a dialog holds: an icon, a colour, its
 * services, a cut-off, the ways to contact it, a photo gallery and the author's own fields.
 *
 * **Three columns, because the job asks three questions at the same time.** Which place am I on,
 * and how many are left: that is the list. What am I changing: that is the tabbed sheet. What
 * will a reader actually see: that is the card. A layout that answers them one at a time makes
 * the author carry the other two in their head.
 *
 * **The list is the job made visible.** An itinerary arrives with many places on it, every one
 * named after its icon and carrying nothing else, because the places were captured from the map
 * and describing them is a separate pass somebody does later with a list in front of them. Each
 * row states what its place RECORDS rather than what kind of point it is, so the work remaining
 * is legible without opening anything.
 *
 * **The preview is the published element**, not a second rendering of it: `<WaypointCard>` from
 * `@mountaya/elements-react`, the same component an embed visitor and a share-link recipient
 * meet. What the author approves here is literally what ships.
 *
 * **The whole waypoint is here, not only its details.** With the name, the icon and the colour
 * editable only from the sidenav row (a double-click for one and a disc popover for the other
 * two), an author who opens this to describe a place would close it again to rename the thing
 * they are describing. One surface over one waypoint is what makes a single click on a marker a
 * complete answer.
 *
 * Everything is local state until Save, including the mark (see `useWaypointDetailsEditor`).
 *
 * **Moving is blocked while there are unsaved edits**, deliberately. The alternatives are worse:
 * silently discarding the edit, silently saving it, or holding many drafts in memory and
 * reconciling them against a collaborator's writes. Save or cancel is one click, and the
 * footer's own action does both at once. It is blocked while a save is out as well, since a
 * place left then would be unmounted under its own save.
 */
export const WaypointWorkbench = ({
  autoNameOf,
  itineraryId,
  onClose,
  waypoint,
}: WaypointWorkbenchProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const [section, setSection] = useState<WaypointEditorSection>("appearance");

  const editor = useWaypointDetailsEditor({
    autoNameOf,
    itineraryId,
    onSaved: onClose,
    waypoint,
  });
  // Details typed and not saved are work leaving the editor would lose, so it asks first.
  useReportUnsavedForm("waypointDetails", editor.dirty);

  return (
    <FullscreenModal ariaLabel={words.waypointDetails.title} onClose={onClose}>
      {/* No subject line. The header of a full-screen surface is a page bar, and which place is
          open is already said twice below it (by the lit row in the places column and by the
          card on the right), so a third copy in the chrome is a row that only ever repeats. */}
      <FullscreenHeader
        closeLabel={words.actions.close}
        onClose={onClose}
        title={words.waypointDetails.title}
      />

      <Group align="stretch" flex={1} gap={0} mih={0} wrap="nowrap">
        <WaypointPlacesColumn
          autoName={editor.autoName}
          color={editor.color}
          currentId={waypoint.id}
          held={editor.dirty || editor.pending}
          icon={editor.icon}
          unsaved={editor.dirty}
        />

        <Box className="mtya-fullscreen-stage" flex={1} miw={0}>
          <Tabs
            onChange={(value) =>
              // A tab's value is a section's id. One the sections do not hold opens the first.
              setSection(WAYPOINT_SECTIONS.find((entry) => entry.id === value)?.id ?? "appearance")
            }
            value={section}
          >
            {/* The tab row draws its own underline, so the stage adds none: two hairlines a pixel
                apart is the seam looking like a mistake. */}
            <Tabs.List px="md">
              {WAYPOINT_SECTIONS.map((entry) => (
                <Tabs.Tab
                  key={entry.id}
                  leftSection={
                    // Every tab's glyph reads at the surface's own weight. The appearance one
                    // wearing the place's colour would make one tab shout and repaint the row on
                    // every touch of the colour wheel.
                    <Box display="flex">
                      <Glyph name={entry.glyph} size={iconSizes.xs} />
                    </Box>
                  }
                  value={entry.id}
                >
                  {waypointSectionLabel(words, entry.id)}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs>

          {/* `xl` between cards, which is the gap every settings page in the product stacks its
              own sections at, so a tab holding two cards reads as one of those pages rather
              than as a form that happens to be boxed. */}
          <Box className="mtya-pe-scroll mtya-pe-canvas" px="xl" py="xl">
            <Stack className="mtya-pe-sheet" gap="xl">
              <WaypointSectionFields editor={editor} section={section} />
            </Stack>
          </Box>
        </Box>

        {/* Headed the same way the places column is, at the same rhythm: the two columns frame
            the stage and a heading on one side only reads as a panel beside a bare card. */}
        <Box
          aria-label={words.placeEditor.summarySection}
          className="mtya-pe-aside mtya-studio-visible-from-lg"
          p="md"
          role="region"
          w={ASIDE_WIDTH}
        >
          <Stack gap="xs">
            <Text px="xs" variant="section-label">
              {words.placeEditor.summarySection}
            </Text>
            <WaypointPreviewCard
              name={editor.name.trim() === "" ? editor.autoName : editor.name.trim()}
              waypoint={previewWaypoint(waypoint, editor)}
            />
          </Stack>
        </Box>
      </Group>

      {/* The same bar the export and embed wizards carry (the shell's own divider, an abandon
          and a primary), so a reader who has saved a video knows where Save is here without
          looking. One action row and nothing else on it: moving between places is the column's
          job, and a second way to do it in the footer would put two controls on screen for one
          gesture. A refused save explains itself ON the button rather than after it, in a tooltip
          pointed UP: the bar sits at the bottom edge of the studio the dialog fills, and a tooltip
          below it would hang past that edge. The span shim is there because a disabled Button dispatches no pointer
          events to its Tooltip parent, so without it the reason would be unreachable by exactly
          the reader who needs it. */}
      <Box className="mtya-fullscreen-footer" px="md" py="sm">
        <Group gap="sm" justify="flex-end" wrap="nowrap">
          <Button disabled={editor.pending} onClick={onClose} variant="transparent">
            {words.actions.cancel}
          </Button>

          {editor.confirmDisabledReason === undefined ? (
            // Disabled until something has MOVED, which is the behaviour every settings card in
            // the application already has: a live Save on an untouched form invites a write that
            // would change nothing, and a reader learns nothing from having pressed it.
            <Button disabled={!editor.dirty} loading={editor.pending} onClick={editor.save}>
              {words.waypointDetails.save}
            </Button>
          ) : (
            <Tooltip label={editor.confirmDisabledReason} position="top" withinPortal>
              <span>
                <Button disabled>{words.waypointDetails.save}</Button>
              </span>
            </Tooltip>
          )}
        </Group>
      </Box>
    </FullscreenModal>
  );
};
