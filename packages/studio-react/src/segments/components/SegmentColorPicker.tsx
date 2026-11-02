import { ColorPicker, ColorSwatch, Stack, TextInput } from "@mantine/core";
import { useEffect, useRef, useState } from "react";

import { LIVELY_PALETTE } from "@mountaya/elements/style";
import { hexColorSchema } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

// HEX_INPUT_MAX_LENGTH is a "#" plus the six hex digits a full color carries; the hex
// field caps its input there so a keystroke cannot grow the value past a well-formed
// color. The API enforces the same shape: the contract's OpenAPI color pattern, which
// hexColorSchema mirrors, ^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$.
const HEX_INPUT_MAX_LENGTH = 7;

// nonHex matches every character a hex color body may not contain; hoisted so the hex
// field's per-keystroke sanitize does not rebuild the pattern.
const nonHex = /[^0-9a-fA-F]/g;

// sanitizeHexInput constrains the field to a hex shape as the user types: a single
// leading "#" then at most six hex digits, dropping any other character (so a paste of
// "40C057" or "#40c057ff" lands as "#40C057"). It does not assert a complete color
// (hexColorSchema and commit do); it only limits what the field can hold.
const sanitizeHexInput = (raw: string): string => `#${raw.replace(nonHex, "").slice(0, 6)}`;

/**
 * SegmentColorPickerProps carry the current color and the change handlers. value
 * is the controlled hex; onChange fires continuously as the user drags a field
 * (live preview); onChangeEnd fires once the interaction settles (a swatch click,
 * the end of a drag, or a typed hex that differs from the colour last settled) and is
 * where the recolor is persisted, so a drag does not fire a write per pixel and a hex
 * field that is only visited fires none.
 */
export interface SegmentColorPickerProps {
  onChange: (color: string) => void;
  onChangeEnd: (color: string) => void;
  value: string;
}

/**
 * SegmentColorPicker is the shared recolor surface shown inside the segment and
 * waypoint color popovers: a compact color picker with the lively segment palette
 * as quick swatches, above a hex field that shows the current color and accepts a
 * typed or pasted hex. It is code-split (loaded lazily by its callers) because the
 * picker pulls in Mantine's color-field widgets that the sidenav does not otherwise
 * need until a recolor is opened.
 */
export const SegmentColorPicker = ({ onChange, onChangeEnd, value }: SegmentColorPickerProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // draft is the hex field's own text buffer: it lets the field hold an in-progress
  // hex (a partial like "#40c") while typing without pushing an invalid value to the
  // shared color. It re-seeds from value whenever a picker drag or swatch click moves
  // the color, keeping the field and the picker in sync.
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  // The colour the picker last handed over as settled: the one it opened on, then each one a
  // drag, a swatch or the hex field wrote. The hex field is seeded with the live colour, which
  // always parses, so "the field holds a colour" says nothing about a choice: what it writes is
  // a colour that differs from this one. A field that is only read writes nothing, and a caller
  // whose opening colour is a placeholder for "none" keeps none.
  const settled = useRef(value);

  const settle = (color: string) => {
    settled.current = color;
    onChangeEnd(color);
  };

  // commit settles the typed hex on blur or Enter: a valid hex that moves the colour persists
  // once through onChangeEnd (the recolor write), so Enter and the blur after it are one write.
  // An invalid one reverts to the live value so the field never shows a broken color.
  const commit = () => {
    const parsed = hexColorSchema.safeParse(draft);
    if (!parsed.success) {
      setDraft(value);

      return;
    }

    const typed = parsed.data.toLowerCase();
    if (typed !== settled.current.toLowerCase()) {
      settle(typed);
    }
  };

  // handleHexChange constrains the raw input to a hex shape, mirrors it into the draft
  // buffer, and previews a complete valid hex live (onChange, no persist) while keeping
  // a partial or invalid one confined to the buffer.
  const handleHexChange = (raw: string) => {
    const next = sanitizeHexInput(raw);
    setDraft(next);

    const parsed = hexColorSchema.safeParse(next);
    if (parsed.success) {
      onChange(parsed.data.toLowerCase());
    }
  };

  return (
    <Stack gap="xxs">
      <ColorPicker
        format="hex"
        onChange={onChange}
        onChangeEnd={settle}
        size="sm"
        swatches={[...LIVELY_PALETTE]}
        swatchesPerRow={6}
        value={value}
      />
      {/* Zero any TextInput margins a host's theme gives its standalone forms: in this tight
          popover the field sits snug under the picker and flush to the dropdown's bottom
          padding rather than carrying a standalone-form rhythm. */}
      <TextInput
        aria-label={words.segments.colorHex}
        leftSection={<ColorSwatch color={value} size={16} />}
        maxLength={HEX_INPUT_MAX_LENGTH}
        mb={0}
        mt={0}
        onBlur={commit}
        onChange={(event) => handleHexChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit();
          }
        }}
        size="xs"
        value={draft}
      />
    </Stack>
  );
};
