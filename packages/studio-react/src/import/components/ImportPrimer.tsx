import { Anchor, Group, Stack, Text, ThemeIcon } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";
import type { StudioStrings } from "@mountaya/studio/strings";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { FieldLabel } from "../../primitives/components/FieldLabel.js";
import { iconSizes } from "../../rules/sizing.js";
import { useImportRoutingGuide } from "../providers/ImportRoutingGuideProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["import"] as const;

/**
 * ImportRoutingGuideLink is the one door to the routing guide, rendered at both
 * points in the import flow where the question comes up: beside the dropzone, where
 * a reader has not yet seen what matching a recording to the trail network does, and
 * beside the segment list, where the per-segment toggles act on it.
 *
 * It exists as its own component rather than as markup copied twice because the two
 * call sites must open the SAME dialog with the SAME glyph and the SAME run-lock
 * behaviour: a second copy is a second thing to keep in step.
 *
 * The guide is read-only, but it is still a dialog over the workspace: raising one
 * mid-run puts a modal between the user and the run they are watching, so the link
 * goes inert with every other studio control while the co-pilot drives.
 */
export const ImportRoutingGuideLink = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { open } = useImportRoutingGuide();
  const agentDriving = useAgentDriving();

  return (
    // An Anchor carries no disabled treatment of its own, so the run lock dims it to
    // the helper-text hue alongside the native disabled attribute, so the link stays
    // legible but plainly not actionable.
    <Anchor
      c={agentDriving ? "dimmed" : undefined}
      component="button"
      disabled={agentDriving}
      onClick={open}
      size="xs"
      type="button"
    >
      {/* The link carries the glyph the guide's own header wears, so the dialog reads
          as this link's surface rather than an unrelated one. An Anchor has no
          leftSection, so the pair is composed inline. */}
      <Group component="span" gap="xxs" wrap="nowrap">
        <Glyph name="help" size={iconSizes.xs} />
        {words.import.guide.trigger}
      </Group>
    </Anchor>
  );
};

/**
 * PRIMER_STEPS are the things that happen to a dropped file, in order, each
 * paired with the glyph its result wears elsewhere in the studio: the track that is
 * read, the trail network it is matched against (the same route glyph the snapped
 * option and the routing guide carry), and the editor it lands in.
 *
 * A static table, so another step is a row here rather than another branch.
 */
const PRIMER_STEPS: {
  glyph: UiGlyph;
  key: keyof StudioStrings["import"]["education"];
}[] = [
  { glyph: "place", key: "readTitle" },
  { glyph: "routed", key: "matchTitle" },
  { glyph: "authoring", key: "editTitle" },
];

/**
 * ImportPrimer says what is about to happen to the reader's file, between the
 * activity they just chose and the file they are about to drop.
 *
 * The lines are the guide's argument at a glance: read the track, match it to
 * the trail network, get measurements off the mapped trail and rows you can still
 * edit. The import's whole value is the middle one, and until a preview resolves
 * nothing else on this surface mentions it; a reader who does not know it is coming
 * reads the segment list that follows as an unexplained set of numbers. Setting the
 * expectation before the wait is also what makes the wait legible.
 *
 * The guide link sits opposite the heading: these lines say what happens, and a
 * reader who wants to see it is one click from the two pictures. The dialog
 * introduces itself once per browser, so the link is how it is reached after that.
 *
 * It is a leaf: no state and no data.
 */
export const ImportPrimer = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="xs">
      <Group align="center" justify="space-between" wrap="nowrap">
        <FieldLabel>{words.import.education.title}</FieldLabel>
        <ImportRoutingGuideLink />
      </Group>
      {PRIMER_STEPS.map(({ glyph, key }) => (
        <Group gap="xs" key={key} wrap="nowrap">
          <ThemeIcon size="sm" variant="light">
            <Glyph name={glyph} size={iconSizes.xs} />
          </ThemeIcon>
          <Text c="dimmed" size="xs">
            {words.import.education[key]}
          </Text>
        </Group>
      ))}
    </Stack>
  );
};
