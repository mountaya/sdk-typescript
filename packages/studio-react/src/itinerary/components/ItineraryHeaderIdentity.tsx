import { Box, Group, Text, Tooltip, VisuallyHidden } from "@mantine/core";
import { useMemo } from "react";

import { localizedName } from "@mountaya/elements/i18n";
import {
  formatDistance,
  formatElevation,
  profileCharacteristics,
} from "@mountaya/elements/profile";
import { useMountayaLanguage } from "@mountaya/elements-react";
import { activityForId } from "@mountaya/studio";

import { useLiveAwareSegments } from "../../headless/hooks/useLiveAwareSegments.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import { METADATA_SEPARATOR, RowMetadata } from "../../rows/components/RowMetadata.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["itineraryForm"] as const;

/**
 * ItineraryHeaderIdentity is everything the editor's header says about the itinerary
 * BESIDES its name, on ONE dimmed line: what it is routed for, how far it goes, and
 * how much it climbs.
 *
 * All three are the same KIND of statement (facts about the thing being edited that
 * the reader reads and does not set), so they belong on one line rather than two. Two
 * lines would cost a row of the narrow panel the segment list wants, and would make the
 * activity read as a field of its own with the measurements as its caption, which is
 * backwards: the activity is the least changeable thing in the header.
 *
 * The activity is a pure readout by design: it drives routing and recommendations, so
 * it is fixed at creation. It carries no padlock glyph: a padlock earns its place
 * beside a control someone might otherwise try to use, and there is no control here to
 * mistake it for. The reason stays on the line's tooltip for anyone who looks.
 *
 * It DOES carry the activity silhouette, at the reduced badge size the zone source
 * badge uses rather than the list rows' full one. The glyph is what the reader
 * recognises before they read anything: it is the same mark the list row they arrived
 * from wore, so the panel confirms which itinerary opened at a glance instead of asking
 * them to parse a word. It costs no measurement either: the badge is `flex: none` and
 * the name is the line's flexible part, so the badge's width comes out of an activity
 * name that already ellipsises, never out of the distance or the ascent.
 *
 * Publication is deliberately NOT here. It is a statement about a second copy of the
 * itinerary that other people see, not about the thing being edited, and beside the
 * activity it would make the header a list of unlike facts. It has its own band
 * directly below (see {@link ItinerarySubHeader}), which is also where its badge lives,
 * so the state is named once.
 *
 * The measurements track the in-flight segment edit through useLiveAwareSegments, so
 * the totals move as a segment is reshaped rather than only on commit, and recompute
 * the moment a segment is added or removed. An itinerary with no routable geometry yet
 * shows the activity alone: the activity holds the line open in every state, so
 * nothing collapses under the reader and no placeholder is needed.
 */
export const ItineraryHeaderIdentity = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const language = useMountayaLanguage();
  // The activity id lives on the itinerary detail, not on the view source the segment
  // list renders from, so this reads the store directly: a narrow selector that
  // re-runs only when the open itinerary is replaced.
  const itinerary = useUiStore((state) => state.activeItinerary);
  const categories = useStudioActivities();
  const { source } = useItineraryView();
  const unitFormat = useStudioUnits();

  const segments = useLiveAwareSegments(source.segments);
  const characteristics = useMemo(() => profileCharacteristics(segments), [segments]);

  const activity = itinerary ? activityForId(categories, itinerary.activity_id) : undefined;
  const hasMetrics = characteristics.distance !== null;

  // One dimmed color on the flex container drives the text and the currentColor-stroked
  // ascent caption alike, so the whole line reads at one weight without restating the
  // color per child.
  return (
    <Group c="dimmed" className={"mtya-itinerary-identity-line"} gap="xxs" wrap="nowrap">
      {activity ? (
        <Tooltip label={words.itineraryForm.activityLocked}>
          <Group className={"mtya-itinerary-identity-activity"} gap="xxs" wrap="nowrap">
            {/* Decorative: the name beside it already says which activity this is, so
                the badge is aria-hidden by its own component and adds no second
                announcement. Sized to the line rather than to a list row: the zone
                source badge's step, which is the one built for a glyph riding inline
                with xs text. */}
            <ActivityIcon glyphSize="0.7rem" size="1.1rem" slug={activity.slug} />
            <Text className={"mtya-itinerary-identity-activity-name"} size="xs" truncate>
              {localizedName(activity, language)}
            </Text>
            {/* The tooltip carries the reason for a pointer; this carries it for a
                reader who has none: the badge is decorative and the name states the
                activity, not that it is fixed. */}
            <VisuallyHidden>{words.itineraryForm.activityLocked}</VisuallyHidden>
          </Group>
        </Tooltip>
      ) : null}

      {/* The separator belongs to the measurements, not to the activity: it shows only
          when there is something on its other side, so an itinerary whose first segment
          is still being drawn reads as the activity alone rather than as the activity
          followed by a dangling dot. */}
      {activity && hasMetrics ? <Text size="xs">{METADATA_SEPARATOR.trim()}</Text> : null}

      {/* The measurements hold their shape: they are short, fixed-form numbers, and a
          distance that ellipsises has stopped being a distance. Pinning them is also
          what makes the activity the line's flexible part rather than leaving the two
          to shrink together into a pair of half-read facts. */}
      <Box flex="0 0 auto">
        <RowMetadata
          ascent={formatElevation(characteristics.ascent, unitFormat)}
          distance={formatDistance(characteristics.distance, unitFormat)}
        />
      </Box>
    </Group>
  );
};
