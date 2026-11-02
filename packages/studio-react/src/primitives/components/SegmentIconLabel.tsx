import { Group } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * SegmentIconLabelProps drive one glyph-and-text segment of a studio
 * SegmentedControl: the `glyph` role that stands for the option and the localized
 * `label` beside it.
 */
interface SegmentIconLabelProps {
  readonly glyph: UiGlyph;
  readonly label: string;
}

/**
 * SegmentIconLabel is the two- or three-option segment: a glyph leading its own
 * visible name. It is the counterpart of {@link SegmentIcon}, which drops the text
 * entirely: that is the right trade for a many-option picker, where no set of words
 * fits the sidenav width, but the wrong one at two, where the words fit easily and a
 * bare glyph asks the reader to guess. A control offering "draw an area" against
 * "compute how far you can get" needs both: the words carry the meaning and the glyph
 * makes the pair scannable and gives the choice a mark that repeats wherever else the
 * same idea appears.
 *
 * The glyph is the xs tier, a step below the icon-only segment's: it sits beside text
 * rather than standing in for it, so matching the label's own weight keeps the
 * segment from reading as a glyph with a caption.
 */
export const SegmentIconLabel = ({ glyph, label }: SegmentIconLabelProps) => (
  <Group gap="xxs" justify="center" wrap="nowrap">
    <Glyph name={glyph} size={iconSizes.xs} />
    <span>{label}</span>
  </Group>
);
