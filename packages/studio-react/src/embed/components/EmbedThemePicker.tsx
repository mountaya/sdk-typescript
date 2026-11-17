import { Box, Input } from "@mantine/core";
import { useId } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";

import { type GlyphOption, GlyphPickerGrid } from "../../panels/components/GlyphPickerGrid.js";

/**
 * themeGlyph pairs each embed theme with the glyph its card shows: a sun for
 * light, a moon for dark. The embed has no "auto" theme, so there is no sun-and-moon
 * card. Hoisted as a module constant since the mapping never changes; an unknown value
 * falls back to the light glyph.
 */
const themeGlyph: Record<string, UiGlyph> = {
  dark: "theme-dark",
  light: "theme-light",
};

/**
 * EmbedThemePickerProps drive the embed theme card grid: the localized light/dark
 * options to render (value/label pairs), the currently selected theme, the field label
 * the Input.Wrapper shows, the change callback the caller patches through, and whether the
 * choice is shown read-only. Selection is single-choice with no deselect, so onChange only ever
 * fires a concrete theme value.
 */
export interface EmbedThemePickerProps {
  description?: string | undefined;
  label: string;
  /** Shows the choice without letting it change: every card is greyed and inert. */
  locked?: boolean | undefined;
  onChange: (value: string) => void;
  options: readonly { label: string; value: string }[];
  value: string;
}

/**
 * EmbedThemePicker renders the embed's default theme as the shared GlyphPickerGrid (the
 * same left-aligned card the map-tint and unit pickers use), so the theme choice reads as
 * a radio-card pair of light/dark glyphs rather than a plain Select. Single-choice with no
 * deselect (an embed always resolves a theme).
 */
export const EmbedThemePicker = ({
  description,
  label,
  locked,
  onChange,
  options,
  value,
}: EmbedThemePickerProps) => {
  const cards: GlyphOption[] = options.map((option) => ({
    glyph: themeGlyph[option.value] ?? "theme-light",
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
          kindSlug="embed-theme"
          locked={locked}
          onChange={onChange}
          options={cards}
          value={value}
        />
      </Box>
    </Input.Wrapper>
  );
};
