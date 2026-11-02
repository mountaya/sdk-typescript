import { Box, type ComboboxData, Group, Input, MultiSelect, SegmentedControl } from "@mantine/core";
import { type ReactNode, useRef, useState } from "react";

import {
  type AllowlistMode,
  allowlistForMode,
  allowlistMode,
  allowlistUnrestricted,
  type AllowlistVariant as StudioAllowlistVariant,
} from "@mountaya/studio";

/**
 * AllowlistVariant selects how the field reads and writes the empty allowlist, which the two
 * surfaces interpret differently. It is the studio's own type, under the name the field's
 * props state it by.
 *
 * A `cap` field enforces the list (an org security rule): an empty list is a real deny-all, so
 * it offers a `none` mode distinct from `all`. A `display` field only widens or narrows what an
 * embed shows (a default prop the org's own cap still bounds): an empty list is treated as
 * show-all, identical to the wildcard, so it offers no `none` mode.
 */
export type AllowlistVariant = StudioAllowlistVariant;

/** Every mode, in the order the control lists them. */
const ALLOWLIST_MODES = ["all", "none", "specific"] as const satisfies readonly AllowlistMode[];

/** isAllowlistMode narrows the control's string value to a mode by membership. */
const isAllowlistMode = (value: string): value is AllowlistMode =>
  ALLOWLIST_MODES.some((mode) => mode === value);

/**
 * AllowlistFieldProps drive one allowlist control: its label and optional
 * description, the current `string[]` value and its change callback, the Mantine
 * option data (flat terrains or grouped overlay categories), the variant that fixes
 * the empty-list semantics, and the localized mode labels. The value encodes the
 * mode as the studio's `allowlistMode` reads it: a list holding the wildcard anywhere is all,
 * `[]` is none for a cap or all for a display field, and any other list is that specific set.
 * The field writes a mode back through `allowlistForMode`. `placeholder`,
 * `nothingFoundMessage`, `disabled`, and `readOnly` pass through to the picker so a
 * caller matches the surrounding form's loading, empty, and inert states. `onChange`
 * is optional because a `readOnly` field never emits, so a display-only card can omit it.
 */
export interface AllowlistFieldProps {
  label: string;
  description?: string | undefined;
  value: string[];
  onChange?: ((next: string[]) => void) | undefined;
  data: ComboboxData;
  variant: AllowlistVariant;
  modeLabels: { all: string; none?: string | undefined; specific: string };
  placeholder?: string | undefined;
  nothingFoundMessage?: string | undefined;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  /**
   * Why the list was refused, shown under the picker, which it marks invalid and describes. A
   * refusal answered at an entry of the list (an entry the catalogue no longer holds) belongs
   * here, beside the entry the reader removes, rather than in a toast. Left out, the field
   * shows none.
   */
  error?: ReactNode | undefined;
}

/**
 * sameList reports whether two allowlists carry the same values in the same order.
 * The reseed guard compares by contents rather than reference so a parent that
 * recomputes an equal value each render (a common `value ?? []` fallback) is not
 * mistaken for an external reseed, which would loop the during-render state sync.
 */
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((slug, index) => slug === b[index]);

/**
 * AllowlistField is the allowlist control every surface that caps a catalogue binds to (the
 * embed wizard's terrain and overlay lists, and an organization's own security rules): an
 * explicit All / None / Specific SegmentedControl gating a MultiSelect. The segment fixes the
 * intent (allow all, allow none, or allow a specific set), and the MultiSelect is enabled only
 * in the Specific mode, so a publisher never types the `["*"]` wildcard by hand. The `none`
 * segment shows only for a `cap` variant, where an empty list is an enforced deny-all; a
 * `display` variant treats empty as show-all and omits it. The value is a `string[]`. When
 * a description is present, the control row sits an `xs` gap below it so the help text
 * never crowds the controls (flush under the label otherwise), matching UnitPickerField.
 * The segment overrides only the theme's full-width default to a natural-width control so
 * it sits inline to the picker's left rather than stretching across its own row; its size
 * is the theme default (matching the adjacent picker) like every other control. The row
 * never wraps (the natural-width segment plus the `flex:1` picker, which absorbs the
 * remaining width and shrinks to fit), so even in the narrow wizard rail the segment and
 * the picker stay on one line rather than the picker dropping to a second row.
 *
 * The mode is local state seeded from the derived mode and latched: it re-derives
 * only on an external reseed (an org switch, a discarded edit, or a config reset),
 * meaning an incoming value that changed since the last render and does not match what the
 * field last emitted. A controlled parent echoing the emission straight back leaves
 * the latched mode alone, so a mid-edit Specific selection that momentarily empties
 * does not snap the segment back to None or All. Two refs (the previous value prop
 * and the field's last emission) tell an external reseed apart from the field's own
 * echo.
 */
export const AllowlistField = ({
  label,
  description,
  value,
  onChange,
  data,
  variant,
  modeLabels,
  placeholder,
  nothingFoundMessage,
  disabled,
  readOnly,
  error,
}: AllowlistFieldProps) => {
  const [mode, setMode] = useState<AllowlistMode>(() => allowlistMode(value, variant));
  const [selection, setSelection] = useState<string[]>(() =>
    allowlistUnrestricted(value) ? [] : value,
  );

  // The value the field last emitted, and the value prop from the previous render,
  // together tell an external reseed apart from the field's own echo. The mode
  // re-derives only when the incoming value changed since the last render AND does not
  // match what the field last emitted: an external reseed (org switch, discarded
  // edit, config reset). A controlled parent echoing the emission back, or an
  // equal-but-fresh `value ?? []` fallback, leaves the latched mode alone. Both
  // comparisons are by contents, not reference, so the during-render sync never loops.
  const lastEmitted = useRef<string[] | null>(null);
  const previousValue = useRef<string[]>(value);

  if (!sameList(previousValue.current, value)) {
    previousValue.current = value;

    if (lastEmitted.current === null || !sameList(lastEmitted.current, value)) {
      // A reseed ends the exchange the emission belonged to. Kept, it would take a later reseed
      // to an equal value for the field's own echo and leave the mode on the value before it.
      lastEmitted.current = null;
      setMode(allowlistMode(value, variant));
      setSelection(allowlistUnrestricted(value) ? [] : value);
    }
  }

  const emit = (nextMode: AllowlistMode, nextSelection: string[]) => {
    const next = allowlistForMode(nextMode, variant, nextSelection);
    lastEmitted.current = next;
    onChange?.(next);
  };

  const handleModeChange = (nextMode: string) => {
    // The control lists the modes below and no other value, so one that is none is no choice.
    if (!isAllowlistMode(nextMode)) {
      return;
    }

    setMode(nextMode);

    // Selecting Specific seeds the picker from the current value; the other modes
    // leave the remembered selection untouched so a round-trip back to Specific
    // restores it.
    if (nextMode === "specific") {
      const seeded = allowlistUnrestricted(value) ? selection : value;
      setSelection(seeded);
      emit(nextMode, seeded);

      return;
    }

    emit(nextMode, selection);
  };

  const handleSelectionChange = (next: string[]) => {
    setSelection(next);
    emit("specific", next);
  };

  // The none segment exists only for a cap field, where an empty list is an enforced
  // deny-all; a display field treats empty as show-all, so it offers only all and
  // specific.
  const modeData: { label: string; value: AllowlistMode }[] = [
    { label: modeLabels.all, value: "all" },
  ];
  if (variant === "cap" && modeLabels.none) {
    modeData.push({ label: modeLabels.none, value: "none" });
  }

  modeData.push({ label: modeLabels.specific, value: "specific" });

  return (
    <Input.Wrapper description={description} label={label}>
      <Box mt={description ? "xs" : 0}>
        <Group align="flex-start" gap="sm">
          <SegmentedControl
            data={modeData}
            disabled={disabled}
            // Hold the picker at its natural width in the narrow embed rail: without this
            // the flex row shrinks it (flex-shrink defaults to 1) until only the first
            // segment shows while the MultiSelect eats the room.
            flex="0 0 auto"
            fullWidth={false}
            onChange={handleModeChange}
            readOnly={readOnly}
            value={mode}
          />
          <MultiSelect
            clearable
            data={data}
            disabled={disabled || mode !== "specific"}
            // On the picker rather than the outer wrapper: the picker's own wrapper is the one its
            // input reads, so only there is the sentence the input's description and the input
            // marked invalid, and it sits under the entries a refusal names.
            error={error}
            flex={1}
            // Let the picker shrink below its selected-pill content width in the nowrap
            // row (flexbox's default min-width:auto would otherwise force it wider and
            // overflow the narrow embed rail), so its pills wrap inside the field instead.
            miw={0}
            nothingFoundMessage={nothingFoundMessage}
            onChange={handleSelectionChange}
            placeholder={placeholder}
            readOnly={readOnly}
            searchable
            value={selection}
          />
        </Group>
      </Box>
    </Input.Wrapper>
  );
};
