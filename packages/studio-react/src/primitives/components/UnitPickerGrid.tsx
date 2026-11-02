import { Radio, SimpleGrid, Text } from "@mantine/core";

import type { UnitOption } from "@mountaya/studio/strings";

import { PickerCard } from "../../panels/components/PickerCard.js";
import { GroupLabelledBy } from "./GroupLabelledBy.js";

/**
 * UnitPickerGridProps drive a two-column grid of unit PickerCards. `kindSlug`, when given, tags
 * every card's DOM (`data-testid="picker-card-<kindSlug>-<value>"`) so a given
 * grid and option can be targeted in tests without overloading the value; the
 * preferences panel, the embed form and the video profile step pass distinct slugs so their
 * grids stay addressable side by side. `options` are the unit cards to render, `value` is the
 * selected unit, and `onChange` fires the raw value (the consumer narrows it back
 * to its unit union and routes it through the bus). `locked` greys and disables
 * every card.
 */
interface UnitPickerGridProps {
  /**
   * The id of the element that names the group, such as the section heading above the grid, so
   * a reader hears the group's name with each choice.
   */
  "aria-labelledby"?: string | undefined;
  kindSlug?: string | undefined;
  locked?: boolean | undefined;
  onChange: (value: string) => void;
  options: readonly UnitOption[];
  value: string;
}

/**
 * UnitPickerGrid is the shared unit picker: a Radio.Group over a two-column
 * SimpleGrid of PickerCards, each showing its unit symbol as the card media and
 * its unit name below. It owns the grid shape and the Radio.Group, never the
 * dispatch (the consumer's onChange routes the choice through the bus), so the
 * preferences panel's grids, the embed form's and the video profile step's all render
 * identically. The enclosing section label stays at the call site, since the
 * grids share copy but not their headings.
 */
export const UnitPickerGrid = ({
  "aria-labelledby": labelledBy,
  kindSlug,
  locked,
  onChange,
  options,
  value,
}: UnitPickerGridProps) => (
  <Radio.Group
    inputContainer={
      labelledBy === undefined
        ? undefined
        : (children) => <GroupLabelledBy labelledBy={labelledBy}>{children}</GroupLabelledBy>
    }
    onChange={onChange}
    value={value}
  >
    <SimpleGrid cols={2} spacing="xs">
      {options.map((option) => (
        <PickerCard
          key={option.value}
          kindSlug={kindSlug}
          locked={locked}
          name={option.name}
          value={option.value}
        >
          <Text fw={600}>{option.symbol}</Text>
        </PickerCard>
      ))}
    </SimpleGrid>
  </Radio.Group>
);
