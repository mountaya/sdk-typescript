import { Radio, SimpleGrid } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { GroupLabelledBy } from "../../primitives/components/GroupLabelledBy.js";
import { iconSizes } from "../../rules/sizing.js";
import { PickerCard } from "./PickerCard.js";

/**
 * GlyphOption is one card in a GlyphPickerGrid: the value it selects, the localized
 * name shown below the glyph, and the control ROLE rendered as the card's media.
 * Keyed by value (the map-tint and theme enums are small and fixed).
 */
export interface GlyphOption {
  readonly glyph: UiGlyph;
  readonly label: string;
  readonly value: string;
}

/**
 * GlyphPickerGridProps drive an icon-card radio grid: the column count, the optional
 * kindSlug that tags every card's DOM (`data-testid="picker-card-<kindSlug>-<value>"`) for
 * tests, the selected value, the change handler (the raw value, routed by the
 * consumer), the options, and an optional locked flag that greys and disables every
 * card.
 */
export interface GlyphPickerGridProps {
  /**
   * The id of the element that names the group, such as the section heading above the grid, so
   * a reader hears the group's name with each choice.
   */
  readonly "aria-labelledby"?: string | undefined;
  readonly cols: number;
  readonly kindSlug?: string | undefined;
  readonly locked?: boolean | undefined;
  readonly onChange: (value: string) => void;
  readonly options: readonly GlyphOption[];
  readonly value: string;
}

/**
 * GlyphPickerGrid is the shared icon picker: a Radio.Group over a SimpleGrid of
 * PickerCards, each showing a glyph as its (left-aligned, non-image) media and
 * its name below, in the exact card shape, padding, and spacing of the appearance
 * section's unit picker, so the map tint (two cards) and the embed theme (three
 * cards) read with the same control language as the unit cards rather than flush
 * image tiles. The glyph inherits the card's currentColor, so a selected card
 * tints its glyph primary the same way the unit symbol does, via PickerCard's
 * data-checked rule. It owns the grid + Radio.Group, never the dispatch.
 */
export const GlyphPickerGrid = ({
  "aria-labelledby": labelledBy,
  cols,
  kindSlug,
  locked,
  onChange,
  options,
  value,
}: GlyphPickerGridProps) => (
  <Radio.Group
    inputContainer={
      labelledBy === undefined
        ? undefined
        : (children) => <GroupLabelledBy labelledBy={labelledBy}>{children}</GroupLabelledBy>
    }
    onChange={onChange}
    value={value}
  >
    <SimpleGrid cols={cols} spacing="xs">
      {options.map(({ glyph, label, value: optionValue }) => (
        <PickerCard
          key={optionValue}
          kindSlug={kindSlug}
          locked={locked}
          name={label}
          value={optionValue}
        >
          <Glyph name={glyph} size={iconSizes.md} />
        </PickerCard>
      ))}
    </SimpleGrid>
  </Radio.Group>
);
