import { Group, Text } from "@mantine/core";
import { useMemo } from "react";

import {
  formatDistance,
  formatElevation,
  profileCharacteristics,
} from "@mountaya/elements/profile";

import { useLiveAwareSegments } from "../../headless/hooks/useLiveAwareSegments.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { RowMetadata } from "../../rows/components/RowMetadata.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segment"] as const;

/**
 * ItineraryHeaderMeta renders an itinerary's live total distance + ascent under a
 * header title, in the same RowMetadata treatment the itinerary list row uses (the
 * distance, an interpunct, then a TrendingUp-captioned ascent), so the header reads
 * with the list at a glance. It is the meta line for a header that shows no activity
 * (a share surface, say); the editor folds the same measurements into its one identity
 * line beside the activity (see {@link ItineraryHeaderIdentity}), where the activity
 * holds the line open and this block's placeholder is not needed. It reads the segments
 * from the itinerary view (the store-backed source the segment list and elevation panel
 * render from), then overlays the in-flight segment edit through useLiveAwareSegments,
 * so the totals track a segment being reshaped live, not only on commit, and still
 * recompute the moment a segment is added or removed. profileCharacteristics
 * aggregates the per-segment distance + ascent across the chain; the unit
 * formatters return an empty string for an absent metric, which RowMetadata drops.
 * Until a segment carries a distance (the itinerary has none, or its first segment is
 * still being drawn and has not resolved into any geometry) there is nothing to
 * summarize, so rather than collapse the line (and pull the header's bottom divider
 * above the co-pilot header's, which it must stay flush with) it holds the slot with a
 * dimmed "No segment" placeholder, so the two headers align whether or not the
 * itinerary has any routable segment yet.
 */
export const ItineraryHeaderMeta = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { source } = useItineraryView();
  const unitFormat = useStudioUnits();

  const segments = useLiveAwareSegments(source.segments);
  const characteristics = useMemo(() => profileCharacteristics(segments), [segments]);

  if (characteristics.distance === null) {
    // No segment carries a distance yet: either the itinerary has no segment, or its
    // first segment is still being drawn and has not resolved into any geometry. Hold the
    // slot with the SAME dimmed flex line-box RowMetadata (and the co-pilot header's
    // subtitle) render. A block Text and a flex Group resolve their single line to
    // sub-pixel-different heights, which would nudge the shared bottom divider off: the
    // very drift this placeholder exists to avoid.
    return (
      <Group c="dimmed" gap="xxs">
        <Text size="xs">{words.segment.none}</Text>
      </Group>
    );
  }

  return (
    <RowMetadata
      ascent={formatElevation(characteristics.ascent, unitFormat)}
      distance={formatDistance(characteristics.distance, unitFormat)}
    />
  );
};
