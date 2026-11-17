import { Box, Input } from "@mantine/core";
import { useId } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";

import { type GlyphOption, GlyphPickerGrid } from "../../panels/components/GlyphPickerGrid.js";

/**
 * tintGlyph pairs each map-tint value with the glyph its card shows: a sun
 * for the light (Day) tint, a moon for the dark (Night) tint. Hoisted as a module
 * constant since the mapping never changes; an unknown value falls back to the sun.
 */
const tintGlyph: Record<string, UiGlyph> = {
  dark: "theme-dark",
  light: "theme-light",
};

/**
 * EmbedTintPickerProps drive the map-tint card grid: the localized Day/Night options
 * to render (value/label pairs), the currently selected tint value, the field label
 * the Input.Wrapper shows, the change callback the caller patches the config through, and
 * whether the choice is shown read-only. Selection is single-choice and cannot be cleared, so
 * onChange only ever fires a concrete tint value.
 */
export interface EmbedTintPickerProps {
  description?: string | undefined;
  label: string;
  /** Shows the choice without letting it change: every card is greyed and inert. */
  locked?: boolean | undefined;
  onChange: (value: string) => void;
  options: readonly { label: string; value: string }[];
  value: string;
}

/**
 * EmbedTintPicker renders the embed's map tint as the shared GlyphPickerGrid: the
 * SAME left-aligned, non-image card the appearance section's unit pickers use, so the
 * tint cards read with the exact card padding, spacing, and selected-state treatment
 * as the unit cards (a sun/moon glyph aligned left, not a centered glyph flush in an
 * image slot). Selection is single-choice with no deselect (the embed always carries a
 * tint), so a card click always emits a concrete value the caller narrows back to the
 * tint union on patch.
 */
export const EmbedTintPicker = ({
  description,
  label,
  locked,
  onChange,
  options,
  value,
}: EmbedTintPickerProps) => {
  const cards: GlyphOption[] = options.map((option) => ({
    glyph: tintGlyph[option.value] ?? "theme-light",
    label: option.label,
    value: option.value,
  }));

  // The cards are one group, named by the label above them.
  const labelId = useId();

  return (
    <Input.Wrapper description={description} label={label} labelProps={{ id: labelId }}>
      <Box className="mtya-field-control" mod={{ described: Boolean(description) }}>
        <GlyphPickerGrid
          aria-labelledby={labelId}
          cols={2}
          kindSlug="embed-tint"
          locked={locked}
          onChange={onChange}
          options={cards}
          value={value}
        />
      </Box>
    </Input.Wrapper>
  );
};
