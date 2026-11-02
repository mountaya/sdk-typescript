import { Group, Text } from "@mantine/core";

import type { RestActivitySlug } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import { METADATA_SEPARATOR } from "../../rows/components/RowMetadata.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["zoneForm"] as const;

/**
 * ACTIVITY_GLYPH_SIZE matches the editor header's own activity mark, so the line
 * that says "this zone belongs to that itinerary" is drawn at the size the itinerary
 * names itself at.
 */
const ACTIVITY_GLYPH_SIZE = "1rem";

/**
 * ZoneInheritedContextProps carry what a create begun inside an open itinerary took
 * from it: the itinerary's `name`, its activity (`activitySlug` for the glyph and
 * `activityName` for the word, both null while the catalog is still resolving), and
 * the `collections` it belongs to, already resolved to their names.
 */
interface ZoneInheritedContextProps {
  activityName: string | null;
  activitySlug: RestActivitySlug | null;
  collections: readonly string[];
  name: string;
}

/**
 * ZoneInheritedContext is the one line a zone create shows in place of the
 * organization, collection and activity pickers it inherited.
 *
 * The controls go because there is nothing left to decide: a zone begun from inside
 * an open itinerary belongs to that itinerary's organization, its collections, and
 * its activity, and three pickers pre-filled with those answers are three chances to
 * change one by accident. The line stays because "gone" and "decided" look identical
 * on an empty panel: a user who cannot see where the zone will be filed has no way
 * to notice it is about to land in the wrong organization, which is the one mistake
 * here that cannot be undone from the panel.
 *
 * It is a readout and not a control. Changing any of it means starting the zone from
 * somewhere else, which the panel's own back affordance already offers.
 */
export const ZoneInheritedContext = ({
  activityName,
  activitySlug,
  collections,
  name,
}: ZoneInheritedContextProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // Each part shows only when it has something to say, and the separators are built
  // from what survived, so an itinerary in no collection reads as itself and its
  // activity, not as a name trailing an empty dot.
  const parts = [activityName, collections.length > 0 ? collections.join(", ") : null].filter(
    (part): part is string => part !== null,
  );

  return (
    <Group c="dimmed" gap="xxs" wrap="nowrap">
      {activitySlug ? <ActivityIcon size={ACTIVITY_GLYPH_SIZE} slug={activitySlug} /> : null}
      <Text size="xs" truncate>
        {[words.zoneForm.inheritedFrom(name), ...parts].join(METADATA_SEPARATOR)}
      </Text>
    </Group>
  );
};
