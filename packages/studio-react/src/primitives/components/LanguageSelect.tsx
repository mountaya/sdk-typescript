import { CheckIcon, Group, Select } from "@mantine/core";
import type { ReactNode } from "react";

import type { MapLanguage } from "@mountaya/elements/i18n";

/**
 * MARK_WIDTH_PX is the rendered width of a language mark, and the one value in the closed
 * input's left-section sizing that has no spacing token behind it.
 *
 * Naming it keeps the `calc` below readable: the insets around the mark stay on the `xs` token,
 * and this single number documents the footprint they wrap. A mark drawn wider than this still
 * renders (the section clips nothing); it simply sits closer to the text than the dropdown's
 * own gap, which is the difference the geometry here exists to remove.
 */
const MARK_WIDTH_PX = 18;

/**
 * LanguageSelectProps drive the language picker.
 *
 * `value` and each option carry a {@link MapLanguage}, so the mark, the label and whatever the
 * choice dispatches all read one typed code rather than a raw combobox string: the component
 * narrows the string back through `options` before it calls `onChange`, so an off-list value
 * never reaches a caller.
 *
 * `renderMark` is the seam this component exists for. A language picker conventionally draws
 * something beside each name (a flag, a locale badge, nothing at all), and which of those is a
 * product decision this package cannot take: a flag is a country and a language is not, so a
 * product that serves one language across many countries is right to draw no flag, and one that
 * ships its own artwork is right to draw that. Absent, the picker is a plain list of endonyms,
 * which is a correct and complete language picker.
 *
 * `aria-label` names the control when the picker sits under a section heading rather than
 * carrying its own `label`: the mark is decorative and announces nothing.
 */
export interface LanguageSelectProps {
  "aria-label"?: string | undefined;
  description?: string | undefined;
  disabled?: boolean | undefined;
  label?: string | undefined;
  onChange: (language: MapLanguage) => void;
  options: readonly { label: string; value: MapLanguage }[];
  /** Shows the language without letting it change, still legible and focusable. */
  readOnly?: boolean | undefined;
  renderMark?: ((language: MapLanguage) => ReactNode) | undefined;
  value: MapLanguage;
}

/**
 * listedLanguage narrows a raw combobox string back to the caller's typed language, or answers
 * undefined for a value the options do not list.
 */
const listedLanguage = (
  options: LanguageSelectProps["options"],
  raw: string | null,
): MapLanguage | undefined => options.find((candidate) => candidate.value === raw)?.value;

/** renderOptionMark draws the caller's mark beside a listed option, and nothing otherwise. */
const renderOptionMark = (
  options: LanguageSelectProps["options"],
  renderMark: LanguageSelectProps["renderMark"],
  raw: string,
): ReactNode => {
  const language = listedLanguage(options, raw);

  return language === undefined ? null : renderMark?.(language);
};

/**
 * LanguageSelect is the language picker: a Select carrying an optional mark flush-left in its
 * input and beside every option, with the selected row carrying the native combobox check.
 *
 * It owns no state and no dispatch. A caller passes the current language and an `onChange` that
 * routes the choice wherever it belongs (through a tool bus, into a form), so a person clicking
 * and an agent setting the same preference travel the same path.
 *
 * What the component is actually for is the geometry, which is easy to get wrong and invisible
 * until the two halves are open at once: Mantine centres a left section and lays out a dropdown
 * option on its own gap, so a mark in the closed input and the same mark in the open list sit at
 * different distances from their text. Both are pinned to one spacing token here.
 */
export const LanguageSelect = ({
  "aria-label": ariaLabel,
  description,
  disabled,
  label,
  onChange,
  options,
  readOnly,
  renderMark,
  value,
}: LanguageSelectProps) => (
  <Select
    allowDeselect={false}
    aria-label={ariaLabel}
    data={options}
    description={description}
    disabled={disabled}
    label={label}
    leftSection={renderMark?.(value)}
    // The closed input pins the mark flush-left and sizes the section so the mark-to-text gap
    // matches the dropdown option's `gap="xs"`: an `xs` inset, the mark, and an `xs` gap, all on
    // the token the option row already uses.
    leftSectionProps={{
      style: {
        justifyContent: "flex-start",
        paddingInlineStart: "var(--mantine-spacing-xs)",
      },
    }}
    leftSectionWidth={
      renderMark ? `calc(2 * var(--mantine-spacing-xs) + ${MARK_WIDTH_PX}px)` : undefined
    }
    onChange={(raw) => {
      // Narrow the raw combobox string back through the options the caller passed. The lookup
      // keeps the typed union the caller's and never lets an off-list value through.
      const language = listedLanguage(options, raw);

      if (language !== undefined) {
        onChange(language);
      }
    }}
    readOnly={readOnly}
    renderOption={({ option, checked }) => (
      <Group justify="space-between" w="100%">
        <Group gap="xs">
          {/* The combobox hands the value back as a plain string; the listed option is the
              caller's typed language, found as `onChange` finds it. */}
          {renderOptionMark(options, renderMark, option.value)}
          <span>{option.label}</span>
        </Group>
        {/* renderOption replaces Mantine's own check, so its rules are re-applied here rather
            than inherited: a 0.8em square at currentColor, dimmed to 0.4 and lifted to full
            opacity once the row is selected. Without it a bare check renders at full opacity and
            reads heavier than every other Select's on the same page. */}
        {checked ? <CheckIcon className="mtya-language-select-check" /> : null}
      </Group>
    )}
    value={value}
  />
);
