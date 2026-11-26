import { useMemo } from "react";

import { itineraryWaypoint } from "@mountaya/elements/data";
import { waypointSummary } from "@mountaya/elements/profile";
import { useMountayaScopedStrings } from "@mountaya/elements-react";
import { resolveWaypointName, type WaypointIcon, waypointDefaultNames } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useWaypointDetailsDialog } from "../../headless/hooks/useWaypointDetailsDialog.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { RailSwitcher, type RailSwitcherOption } from "../../sections/components/RailSwitcher.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";
import { PlaceMark } from "./PlaceMark.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["placeEditor", "waypointDetails", "waypointEditor"] as const;

/** The elements sections a row's summary reads, which are the card's own. */
const CARD_SECTIONS = ["amenities", "waypointCard"] as const;

/** The mark at row size, the disc the sidenav row draws, so the two lists read alike. */
const ROW_MARK_SIZE = 24;

/** The mark inside the switcher's own line, which stands at an input's height. */
const SWITCHER_MARK_SIZE = 22;

/**
 * WaypointSwitcherProps carry the waypoint the dialog is open on, the mark and the name its form
 * holds, and whether a move to another waypoint is held.
 */
interface WaypointSwitcherProps {
  /**
   * The name the open waypoint reads while it carries none of its own, for the glyph the form
   * holds: its row in the list draws that glyph, so it states the name the glyph gives.
   */
  readonly autoName: string;
  /** The colour the open waypoint's mark is drawn in, as the form holds it. */
  readonly color: string;
  /** The id of the waypoint the dialog is open on. */
  readonly currentId: string;
  /**
   * Whether a move to another waypoint is held: while the form holds an unsaved edit, and
   * while a save is out. A held switcher opens nothing.
   */
  readonly held: boolean;
  /** The glyph the open waypoint's mark is drawn with, as the form holds it. */
  readonly icon: WaypointIcon | null;
  /** The name the open waypoint is shown under: the typed one, or the automatic one. */
  readonly name: string;
  /** Whether the form holds an unsaved edit, which the switcher states under its line. */
  readonly unsaved: boolean;
}

/**
 * WaypointSwitcher heads the editor's rail: which waypoint is open, where it stands among the
 * itinerary's, and the way to another one.
 *
 * **It is the organization switcher of the account pages, for a waypoint.** That rail opens on
 * the thing its pages are about and lets a reader change it without leaving; this one opens on
 * the waypoint whose sections are listed under it. One compact line, so the sections keep the
 * rail, with the whole list one press away.
 *
 * **The list is the work made visible.** An itinerary arrives with many waypoints on it, most
 * carrying nothing but an icon, and describing them is a pass somebody does with the list in
 * front of them. Each row states what its waypoint RECORDS rather than what kind of point it
 * is (its own line, or the sentence the card's header states for its details), so what is left
 * to do reads without opening one.
 *
 * **Moving is held while there are unsaved edits**, deliberately. The alternatives are worse:
 * silently discarding the edit, silently saving it, or holding many drafts in memory and
 * reconciling them against a collaborator's writes. The switcher says so under its own line,
 * where the refused control is. It is held while a save is out as well, since a waypoint left
 * then would be unmounted under its own save.
 *
 * An itinerary that holds one waypoint has nowhere to move to, and the line is then no button.
 */
export const WaypointSwitcher = ({
  autoName,
  color,
  currentId,
  held,
  icon,
  name,
  unsaved,
}: WaypointSwitcherProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  // The card's own words, read from the elements bundle: a row states the sentence the card's
  // header does, which is what makes the list a reading of the work and no second opinion.
  const elementWords = useMountayaScopedStrings(CARD_SECTIONS);
  const units = useStudioUnits();
  const { open } = useWaypointDetailsDialog();
  const places = useItineraryView().source.waypoints;
  // The name each waypoint shows when it carries none of its own, counted in one pass.
  const defaultNames = useMemo(
    () => waypointDefaultNames(places, words.waypointEditor.iconName),
    [places, words.waypointEditor.iconName],
  );
  const position = places.findIndex((place) => place.id === currentId) + 1;

  // Each row states what its waypoint records: its own line, or the sentence the card's header
  // states for its details. The open row draws the form's mark, so it names an unnamed waypoint
  // after the glyph the form holds.
  const options = places.map((place, index): RailSwitcherOption => {
    const current = place.id === currentId;
    const element = itineraryWaypoint(place);

    return {
      description:
        place.description?.trim() ||
        (element === null ? null : waypointSummary(element.details, elementWords, units)) ||
        elementWords.waypointCard.empty,
      id: place.id,
      mark: (
        <PlaceMark
          color={current ? color : place.color}
          icon={current ? icon : place.icon}
          size={ROW_MARK_SIZE}
        />
      ),
      name: resolveWaypointName(place.name, current ? autoName : (defaultNames[index] ?? "")),
    };
  });

  return (
    <RailSwitcher
      ariaLabel={words.waypointDetails.switcherLabel}
      // The refusal states itself where the refused control is, and not as a message that
      // appears after a press that did nothing.
      caption={
        unsaved
          ? words.placeEditor.moveBlocked
          : words.waypointDetails.position(position, places.length)
      }
      held={held}
      listLabel={words.waypointEditor.listLabel}
      mark={<PlaceMark color={color} icon={icon} size={SWITCHER_MARK_SIZE} />}
      name={name}
      onSelect={open}
      options={options}
      value={currentId}
    />
  );
};
