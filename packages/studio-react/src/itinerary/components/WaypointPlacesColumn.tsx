import { Box, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import { memo, useMemo } from "react";

import { itineraryWaypoint } from "@mountaya/elements/data";
import { waypointSummary } from "@mountaya/elements/profile";
import { useMountayaScopedStrings } from "@mountaya/elements-react";
import { resolveWaypointName, type WaypointIcon, waypointDefaultNames } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useWaypointDetailsDialog } from "../../headless/hooks/useWaypointDetailsDialog.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";
import { PlaceMark } from "./PlaceMark.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["placeEditor", "waypointEditor"] as const;

/** The elements sections the row summary reads, which are the card's own. */
const CARD_SECTIONS = ["amenities", "waypointCard"] as const;

/** The places column: a name and the line under it, at the studio's own row rhythm. */
const LIST_WIDTH = 300;

/** The mark at list size, the disc the sidenav row draws, so the two lists read alike. */
const ROW_MARK_SIZE = 24;

/**
 * WaypointPlacesColumnProps carry the place the workbench is open on, the mark its form holds,
 * and whether a move to another place is held.
 */
interface WaypointPlacesColumnProps {
  /**
   * The name the open place reads while it carries none of its own, for the glyph the form
   * holds: its row draws that glyph, so it states the name the glyph gives.
   */
  readonly autoName: string;
  /** The colour the open place's mark is drawn in, as the form holds it. */
  readonly color: string;
  /** The id of the place the workbench is open on, whose row is lit. */
  readonly currentId: string;
  /**
   * Whether a move to another place is held: while the form holds an unsaved edit, and while a
   * save is out. A held column is inert.
   */
  readonly held: boolean;
  /** The glyph the open place's mark is drawn with, as the form holds it. */
  readonly icon: WaypointIcon | null;
  /** Whether the form holds an unsaved edit, which the column states above its rows. */
  readonly unsaved: boolean;
}

/**
 * PlacesColumn draws the column {@link WaypointPlacesColumn} publishes to the workbench: the
 * heading with the count, the sentence of a held move, and a row per place.
 */
const PlacesColumn = ({
  autoName,
  color,
  currentId,
  held,
  icon,
  unsaved,
}: WaypointPlacesColumnProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  // The card's own words, read from the elements bundle: the row states the sentence the card's
  // header does, which is what makes the list a reading of the work and no second opinion.
  const elementWords = useMountayaScopedStrings(CARD_SECTIONS);
  const units = useStudioUnits();
  const { open } = useWaypointDetailsDialog();
  const places = useItineraryView().source.waypoints;
  // The name each place shows when it carries none of its own, counted in one pass.
  const defaultNames = useMemo(
    () => waypointDefaultNames(places, words.waypointEditor.iconName),
    [places, words.waypointEditor.iconName],
  );

  return (
    <Box
      aria-label={words.waypointEditor.listLabel}
      className="mtya-fullscreen-rail mtya-studio-visible-from-md"
      pb="md"
      pt="md"
      px="sm"
      role="region"
      w={LIST_WIDTH}
    >
      <Stack gap="xs">
        <Group gap="xs" justify="space-between" px="sm" wrap="nowrap">
          <Text variant="section-label">{words.waypointEditor.listLabel}</Text>
          <Text c="dimmed" size="xs">
            {places.length}
          </Text>
        </Group>

        {/* The refusal states itself where the refused control is, and not as a message that
            appears after a click that did nothing. */}
        {unsaved ? (
          <Text c="dimmed" px="sm" size="xs">
            {words.placeEditor.moveBlocked}
          </Text>
        ) : null}

        <Box inert={held || undefined}>
          <Stack gap={0}>
            {places.map((place, position) => {
              const current = place.id === currentId;
              // The open row draws the form's glyph, so it names an unnamed place after it.
              const rowName = resolveWaypointName(
                place.name,
                current ? autoName : (defaultNames[position] ?? ""),
              );
              const element = itineraryWaypoint(place);
              const line =
                place.description?.trim() ||
                (element === null ? null : waypointSummary(element.details, elementWords, units)) ||
                elementWords.waypointCard.empty;

              return (
                <UnstyledButton
                  className="mtya-pe-list-row"
                  data-active={current || undefined}
                  key={place.id}
                  onClick={() => open(place.id)}
                >
                  <Group gap="sm" wrap="nowrap">
                    <PlaceMark
                      color={current ? color : place.color}
                      icon={current ? icon : place.icon}
                      size={ROW_MARK_SIZE}
                    />
                    <Stack gap={0} miw={0}>
                      <Text fw={current ? 600 : 400} size="sm" truncate>
                        {rowName}
                      </Text>
                      <Text c="dimmed" size="xs" truncate>
                        {line}
                      </Text>
                    </Stack>
                  </Group>
                </UnstyledButton>
              );
            })}
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
};

/**
 * WaypointPlacesColumn is the workbench's list of the itinerary's places: how many there are,
 * which one is open, and what each records.
 *
 * Each row states what its place records (its own line, or the sentence the card's header
 * states for its details), so the work left is legible without opening one. A press on a row
 * opens the workbench on that place.
 *
 * It is drawn again only when a prop of its own moves, and a key typed in a field moves none
 * past the first, which makes the edit unsaved: a row costs a name, a summary and a mark, and
 * an itinerary holds many of them.
 *
 * A move is held while the form holds an unsaved edit, which the column says where the held
 * control is, and while a save is out: a place left then would be unmounted under its own save.
 */
export const WaypointPlacesColumn = memo(PlacesColumn);
