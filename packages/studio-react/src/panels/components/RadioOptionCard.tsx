import { Group, Radio, Stack, Text, ThemeIcon } from "@mantine/core";
import { memo, type ReactNode } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * RadioOptionCardProps describe one selectable option rendered as a Radio.Card in a
 * Radio.Group. It is a variant component, not a boolean-mode switch: the caller passes
 * the concrete value/title/description and either a `glyph` or a `media` leading
 * element plus the resolved checked flag, so a new option is a new entry in a static
 * table rather than another boolean prop. `value` is the choice the card selects (it
 * doubles as the Radio.Card value the group reads on change); `glyph` is the control
 * role shown in a ThemeIcon when no `media` is given; `media` is an alternative
 * leading element (e.g. a mini aspect-true frame, or a smaller tile for a compact
 * list) that replaces the icon ThemeIcon when present; `checked` drives the selected
 * affordance the group computes from its value; `description` is the dimmed one-line
 * summary under the title, omitted by a dense list row whose title carries the whole
 * label; `specs` is an optional dimmed one-line detail shown beneath the description,
 * either a plain string or a ready-made line (a metric row, say) the caller composes
 * itself; `disabled` greys the card and blocks selection when the group it belongs to
 * is inactive.
 */
export interface RadioOptionCardProps {
  readonly checked: boolean;
  readonly description?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly glyph?: UiGlyph | undefined;
  readonly media?: ReactNode;
  readonly specs?: ReactNode;
  readonly title: string;
  readonly value: string;
}

/**
 * RadioOptionCardBase renders one option as a bordered Radio.Card: a leading affordance
 * (a ready-made `media` element, or a glyph in a ThemeIcon via `glyph`) beside
 * the option's title, an optional dimmed one-line description, and an optional dimmed
 * spec line. The whole card is the radio target, so a click anywhere selects the
 * option; the enclosing Radio.Group owns the value and dispatches the change, keeping
 * this component presentational. The leading affordance carries no title (it is
 * decorative beside the always-present text label), and the card's accessible name is
 * the title the Radio.Card renders.
 *
 * A card given only a title takes a dense single-line treatment (tighter vertical
 * padding, leading affordance centred on the line), since there is no block of text
 * for the affordance to head. Callers pick that shape by what they pass, not a flag.
 *
 * Hover and selection are drawn by the shared rule rather than Mantine's plain
 * `withBorder`, so this card announces its state in the same vocabulary the picker
 * grids use: a hairline border at rest, gray-4 on hover, a primary border plus an
 * inset ring when checked.
 */
const RadioOptionCardBase = ({
  checked,
  description,
  disabled,
  glyph,
  media,
  specs,
  title,
  value,
}: RadioOptionCardProps) => {
  // A card carrying nothing but its title is a single-line list row, not a described
  // option, so it takes the dense treatment: tighter vertical padding and a leading
  // affordance centred on the one line rather than aligned to the top of a block. The
  // shape follows from the content the caller supplies, with no density flag to keep in
  // sync with it.
  const dense = description === undefined && specs === undefined;

  return (
    <Radio.Card
      checked={checked}
      className="mtya-radio-option-card"
      disabled={disabled}
      p={dense ? undefined : "sm"}
      px={dense ? "xs" : undefined}
      py={dense ? "xxs" : undefined}
      radius="md"
      value={value}
    >
      <Group align={dense ? "center" : "flex-start"} gap="sm" wrap="nowrap">
        {media ?? (
          <ThemeIcon size="lg" variant={checked ? "filled" : "light"}>
            {glyph ? <Glyph name={glyph} size={iconSizes.md} /> : null}
          </ThemeIcon>
        )}
        <Stack gap="xxs">
          <Text fw={500}>{title}</Text>
          {description ? (
            <Text c="dimmed" size="xs">
              {description}
            </Text>
          ) : null}
          {specs ? (
            // A div, not the default paragraph: a spec line may be a composed row
            // of elements, and a block element nested in a <p> is invalid markup the
            // browser silently reparents.
            <Text c="dimmed" component="div" size="xs">
              {specs}
            </Text>
          ) : null}
        </Stack>
      </Group>
    </Radio.Card>
  );
};

/**
 * RadioOptionCard is one option card of a mode, format or profile picker.
 *
 * Memoised: choosing one option moves exactly one card's `selected`.
 */
export const RadioOptionCard = memo(RadioOptionCardBase);
