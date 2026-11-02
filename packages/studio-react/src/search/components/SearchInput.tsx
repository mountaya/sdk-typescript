import { Box, CloseButton, TextInput } from "@mantine/core";
import type { KeyboardEvent } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { STUDIO_CONTROL_ICON_SIZE } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["search"] as const;

/**
 * CLEAR_SECTION_WIDTH reserves room for the inline clear button once the field has
 * content so the text never slides under it. Hoisted so the bar reuses one value
 * across renders.
 */
const CLEAR_SECTION_WIDTH = 36;

/**
 * SearchInputProps wire the controlled search bar. The input owns the keyboard
 * cursor (onKeyDown is the hook's verbatim handler) and exposes the combobox ARIA
 * the results listbox pairs with: `open` flips aria-expanded and paints the held
 * tint, `listboxId` is the controlled listbox, and `activeDescendantId` points at
 * the keyboard-selected row. The owner hears focus arrive and leave on the search's
 * root, where the bar's focus events reach it with the dropdown's.
 */
interface SearchInputProps {
  activeDescendantId?: string | undefined;
  /** Renders the bar inert while an agent run drives the workspace. */
  disabled?: boolean | undefined;
  listboxId: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  open: boolean;
  value: string;
}

/**
 * SearchInput renders the studio's single-row search bar, skinned to match the
 * floating map controls (md radius, soft shadow, neutral gray) so it reads as a
 * sibling of the POI button beside it. A left search glyph anchors its identity;
 * an inline clear button shows once the field has content. The trim happens at the
 * consumer (debounced effect), keeping the cursor put while typing.
 */
export const SearchInput = ({
  activeDescendantId,
  disabled,
  listboxId,
  onChange,
  onKeyDown,
  open,
  value,
}: SearchInputProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Box className={"mtya-search-bar-row"}>
      <TextInput
        aria-activedescendant={activeDescendantId}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-expanded={open}
        aria-label={words.search.placeholder}
        // `-studio-` infix, not decoration: `@mountaya/elements-react` publishes its own
        // `.mtya-search-input` for the bare input inside its SearchControl, and this
        // stylesheet bundles it. See the rule in styles.css.
        classNames={{ input: "mtya-studio-search-input" }}
        // The held tint mirrors an open control panel; the owner flips `open`.
        data-active={open ? true : undefined}
        disabled={disabled}
        leftSection={<Glyph name="search" size={STUDIO_CONTROL_ICON_SIZE} />}
        mb={0}
        mt={0}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        placeholder={words.search.placeholder}
        radius="md"
        rightSection={
          value.length > 0 ? (
            <CloseButton
              aria-label={words.search.clearAria}
              // Clearing must win over the bar's blur-close: the bar's onBlur
              // fires when the button takes the pointer, so prevent the default
              // focus shift and run the clear on click, keeping focus in the
              // input rather than closing the dropdown out from under the click.
              onClick={() => onChange("")}
              onMouseDown={(event) => event.preventDefault()}
              size="sm"
            />
          ) : null
        }
        rightSectionPointerEvents="auto"
        rightSectionWidth={value.length > 0 ? CLEAR_SECTION_WIDTH : undefined}
        // The states above are a combobox's. A plain text box holds none of them, so the role
        // is stated: the listbox it controls is the results', named by `aria-controls`.
        role="combobox"
        value={value}
      />
    </Box>
  );
};
