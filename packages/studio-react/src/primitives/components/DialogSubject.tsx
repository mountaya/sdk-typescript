import { Box, Group, Text } from "@mantine/core";

import type { RestActivitySlug } from "@mountaya/studio";

import { METADATA_SEPARATOR, RowMetadata } from "../../rows/components/RowMetadata.js";
import { ActivityIcon } from "./ActivityIcon.js";

/**
 * SUBJECT_BADGE_SIZE and SUBJECT_GLYPH_SIZE run the activity badge a touch under the
 * itinerary row's default so it reads as a caption beside a dialog title rather than
 * competing with it. They are the sizes the editor's own identity line uses, so a
 * subject reads at the same weight wherever it appears.
 */
const SUBJECT_BADGE_SIZE = "1.1rem";
const SUBJECT_GLYPH_SIZE = "0.7rem";

/**
 * DialogSubjectProps carry the identity of the single resource a dialog acts on: its
 * `name`, an optional activity `slug` for the leading glyph, the already-formatted
 * `distance` and `ascent` (an empty string for an absent metric, the contract
 * RowMetadata reads), and an optional `qualifier` that narrows the subject, such as the
 * segment an export or a directions sheet is scoped to. Everything but the name is
 * optional, so a resource with no activity and no measurements (a collection, an API
 * key, a security boundary) renders as its name alone.
 */
export interface DialogSubjectProps {
  ascent?: string | undefined;
  distance?: string | undefined;
  name: string;
  qualifier?: string | undefined;
  slug?: RestActivitySlug | null | undefined;
}

/**
 * DialogSubject is the identity line a dialog states under its title when it acts on
 * one concrete named resource: the activity glyph, the name, then the distance ·
 * ↗ascent through the shared RowMetadata, the same treatment the itinerary list row
 * and the editor's own header carry, so the resource reads here as the same object it
 * was picked from.
 *
 * It answers "what am I acting on", which the title cannot: a title states the verb,
 * and a static sentence under it only restates that verb. It matters most where it is
 * least expected to: a form whose fields have been rewritten until nothing else on
 * the dialog says where it came from, or a confirm a reader cannot complete and so
 * most needs to understand.
 *
 * It takes already-formatted strings rather than an id, and never fetches. Every
 * surface that shows a subject already holds its record for its own reasons, and WHICH
 * copy it holds is a decision only that surface can make: the export and directions
 * dialogs act on the publication and must name it, while the embed and video wizards
 * configure the draft and must name that. A component that fetched by id would pick
 * one and make half the headers name a copy their body will not hand over.
 */
export const DialogSubject = ({
  ascent = "",
  distance = "",
  name,
  qualifier,
  slug,
}: DialogSubjectProps) => {
  // The separator belongs to the measurements, not to the name: RowMetadata renders
  // nothing when both are absent, and a dot with nothing on its right is a dangling
  // mark. The same rule the editor header's identity line follows.
  const hasMetrics = ascent.length > 0 || distance.length > 0;

  // One dimmed color on the flex container drives the text and the
  // currentColor-stroked ascent caption alike, so the whole line reads at one weight
  // without restating the color on each child.
  return (
    <Group c="dimmed" className="mtya-dialog-subject" gap="xs" wrap="nowrap">
      {slug ? (
        <Box className="mtya-dialog-subject-pinned">
          <ActivityIcon glyphSize={SUBJECT_GLYPH_SIZE} size={SUBJECT_BADGE_SIZE} slug={slug} />
        </Box>
      ) : null}

      {/* The name is the line's ONE flexible part: it is the only element whose length
          the data model does not bound, so it gives up width first and ellipsises
          while everything beside it holds its shape. */}
      <Text className="mtya-dialog-subject-name" size="xs" truncate>
        {name}
      </Text>

      {qualifier ? (
        <Group className="mtya-dialog-subject-pinned" gap="xs" wrap="nowrap">
          <Text size="xs">{METADATA_SEPARATOR.trim()}</Text>
          <Text size="xs">{qualifier}</Text>
        </Group>
      ) : null}

      {hasMetrics ? (
        <Text className="mtya-dialog-subject-pinned" size="xs">
          {METADATA_SEPARATOR.trim()}
        </Text>
      ) : null}

      <Box className="mtya-dialog-subject-pinned">
        <RowMetadata ascent={ascent} distance={distance} />
      </Box>
    </Group>
  );
};
