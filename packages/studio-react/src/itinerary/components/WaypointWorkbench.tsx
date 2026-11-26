import { Box, Button, Group, Stack, Tabs, Text, Tooltip } from "@mantine/core";
import { useId } from "@mantine/hooks";
import { useRef, useState } from "react";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import {
  previewWaypoint,
  WAYPOINT_SECTIONS,
  type WaypointEditorSection,
  type WaypointIcon,
} from "@mountaya/studio";

import { FullscreenHeader } from "../../fullscreen/components/FullscreenHeader.js";
import { FullscreenModal } from "../../fullscreen/components/FullscreenModal.js";
import { useReportUnsavedForm } from "../../guards/hooks/useReportUnsavedForm.js";
import { useUnsavedEditsGuard } from "../../guards/hooks/useUnsavedEditsGuard.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useWaypointDetailsEditor } from "../hooks/useWaypointDetailsEditor.js";
import { useWaypointSectionEntries } from "../hooks/useWaypointSectionEntries.js";
import { WaypointSectionFields } from "./WaypointDetailFields.js";
import { WaypointPreviewCard } from "./WaypointPreviewCard.js";
import { WaypointSectionNav, WaypointSectionTabs } from "./WaypointSectionNav.js";
import { WaypointSwitcher } from "./WaypointSwitcher.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "amenities",
  "amenityGroups",
  "editor",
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
 * **It is laid out as the account and organization pages are**, so an author who has changed a
 * setting already knows where everything is. A rail down the leading side: which waypoint is
 * open, on a line that leads to the itinerary's others, then the waypoint's sections one under
 * the other. The open section beside it, under its own name and one sentence, in cards. And the
 * save pinned along the bottom edge, saying what stands unsaved.
 *
 * **Three columns, because the job asks three questions at the same time.** Which waypoint am I
 * on and which part of it: that is the rail. What am I changing: that is the open section. What
 * will a reader actually see: that is the card. A layout that answers them one at a time makes
 * the author carry the other two in their head.
 *
 * **The rail says where the work stands.** A section's row counts what the section records, so
 * the ones still empty read at a glance, and it wears a warning while one of its fields is to
 * correct. Save is withheld by a field the author may not be looking at, and the sentence that
 * says why names no section: the row does.
 *
 * **The summary is the published element**, not a second rendering of it: `<WaypointCard>` from
 * `@mountaya/elements-react`, the card an application built on the elements draws for a place.
 * It states everything the waypoint records at once, which the sections, open one at a time,
 * cannot.
 *
 * **The whole waypoint is here, not only its details.** With the name, the icon and the colour
 * editable only from the sidenav row (a double-click for one and a disc popover for the other
 * two), an author who opens this to describe a place would close it again to rename the thing
 * they are describing. One surface over one waypoint is what makes a single click on a marker a
 * complete answer.
 *
 * Everything is local state until Save, including the mark (see `useWaypointDetailsEditor`).
 *
 * **Leaving with unsaved edits asks first**, whichever way the reader leaves: Cancel, the close
 * button and Escape are one dismissal, and each of them over a changed form raises the question
 * the studio asks wherever unsaved work would be dropped. An untouched form closes at once. A
 * dismissal while a save is out is not taken: the save closes the surface itself when it lands.
 *
 * In a studio too narrow for three columns the summary is the first to go, and in a narrower
 * one the rail lies across the top, its sections side by side, so a phone keeps every section
 * one touch away.
 */
export const WaypointWorkbench = ({
  autoNameOf,
  itineraryId,
  onClose,
  waypoint,
}: WaypointWorkbenchProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const [section, setSection] = useState<WaypointEditorSection>("appearance");
  const tabsId = useId();
  const stageRef = useRef<HTMLDivElement>(null);

  const editor = useWaypointDetailsEditor({
    autoNameOf,
    itineraryId,
    onSaved: onClose,
    waypoint,
  });
  // Details typed and not saved are work leaving the editor would lose, so it asks first.
  useReportUnsavedForm("waypointDetails", editor.dirty);
  const entries = useWaypointSectionEntries(editor);

  // A section opens at its top. The stage is one scrolling column the sections share, so
  // without this a section opened from the foot of a long one would open scrolled.
  const openSection = (next: WaypointEditorSection) => {
    if (stageRef.current !== null) {
      stageRef.current.scrollTop = 0;
    }

    setSection(next);
  };

  // The one dismissal Cancel, the close button and Escape share, which asks first over a
  // changed form and takes nothing while a save is out.
  const { dismiss, question } = useUnsavedEditsGuard({
    changed: editor.dirty,
    onClose,
    pending: editor.pending,
  });

  const shownName = editor.name.trim() === "" ? editor.autoName : editor.name.trim();
  // What the bar says beside its actions: why Save is withheld, or that there is something to
  // save. One line, since the two never hold at once in a way a reader needs both of.
  const standing =
    editor.confirmDisabledReason ?? (editor.dirty ? words.editor.unsavedEdits.title : "");

  return (
    <>
      <FullscreenModal ariaLabel={words.waypointDetails.title} onClose={dismiss}>
        {/* No subject line. The header of a full-screen surface is a page bar, and which
            waypoint is open is said by the line that heads the rail under it. */}
        <FullscreenHeader
          closeLabel={words.actions.close}
          onClose={dismiss}
          title={words.waypointDetails.title}
        />

        <WaypointSectionTabs
          className="mtya-wp-layout"
          id={tabsId}
          onChange={openSection}
          value={section}
        >
          <Box className="mtya-section-rail">
            <WaypointSwitcher
              autoName={editor.autoName}
              color={editor.color}
              currentId={waypoint.id}
              held={editor.dirty || editor.pending}
              icon={editor.icon}
              name={shownName}
              unsaved={editor.dirty}
            />
            <WaypointSectionNav entries={entries} id={tabsId} value={section} />
          </Box>

          {/* `xl` between cards, which is the gap every settings page in the product stacks its
              own sections at, so a section holding two cards reads as one of those pages rather
              than as a form that happens to be boxed. */}
          <Box
            className="mtya-fullscreen-stage mtya-pe-scroll mtya-pe-canvas mtya-wp-stage"
            ref={stageRef}
          >
            {WAYPOINT_SECTIONS.map((entry) => (
              <Tabs.Panel className="mtya-pe-sheet" key={entry.id} value={entry.id}>
                <WaypointSectionFields editor={editor} section={entry.id} />
              </Tabs.Panel>
            ))}
          </Box>

          {/* Headed as a column of its own: it frames the stage from the other side, and a
              bare card there would read as part of the section beside it. */}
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
              <WaypointPreviewCard name={shownName} waypoint={previewWaypoint(waypoint, editor)} />
            </Stack>
          </Box>
        </WaypointSectionTabs>

        {/* The same bar the export and embed wizards carry (the shell's own divider, an abandon
            and a primary), so a reader who has saved a video knows where Save is here without
            looking. Moving between waypoints is the rail's job, and a second way to do it in
            the footer would put two controls on screen for one gesture. A refused save explains
            itself beside the button as well as on it: the sentence stands in the bar, where a
            reader on a touch screen meets it, and the tooltip repeats it under a pointer,
            pointed UP because the bar sits at the bottom edge of the studio the dialog fills.
            The span shim is there because a disabled Button dispatches no pointer events to its
            Tooltip parent. */}
        <Box className="mtya-fullscreen-footer" px="md" py="sm">
          <Group gap="sm" justify="space-between" wrap="nowrap">
            {/* It stands for as long as the bar does, empty while there is nothing to say: a
                live region is announced when its content changes, and one mounted with its
                first sentence would be new at the one moment it has something to say. */}
            <Text
              aria-live="polite"
              c={editor.confirmDisabledReason === undefined ? "dimmed" : "red"}
              flex={1}
              lineClamp={2}
              miw={0}
              size="xs"
            >
              {standing}
            </Text>

            <Group gap="sm" wrap="nowrap">
              <Button disabled={editor.pending} onClick={dismiss} variant="transparent">
                {words.actions.cancel}
              </Button>

              {editor.confirmDisabledReason === undefined ? (
                // Disabled until something has MOVED, which is the behaviour every settings card
                // in the application already has: a live Save on an untouched form invites a
                // write that would change nothing, and a reader learns nothing from having
                // pressed it.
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
          </Group>
        </Box>
      </FullscreenModal>

      {/* The question the studio asks wherever leaving would drop unsaved work, in the same
          words, so abandoning a waypoint's edit reads as abandoning any other. */}
      {question}
    </>
  );
};
