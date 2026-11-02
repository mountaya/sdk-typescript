import { Input, type InputProps, useProps } from "@mantine/core";
import { lazy, Suspense } from "react";

import { useStudioFormatters } from "../../headless/providers/studio.js";

/**
 * LazyDateTimePickerField is `DateTimePickerField` behind a chunk of its own: the picker holds
 * the calendar and the date library the calendar brings, which a studio needs only once a date
 * field mounts. This module is on the package root's eager graph, so a static import of the
 * picker would put both in every consumer's first request. The named export is adapted to a
 * default here, at the single lazy mount site.
 */
const LazyDateTimePickerField = lazy(() =>
  import("./DateTimePickerField.js").then((module) => ({ default: module.DateTimePickerField })),
);

/** What decides the box of the picker's field: the three members a theme draws it by. */
type PickerDrawing = Pick<InputProps, "radius" | "size" | "variant">;

/**
 * The theme keys Mantine's `DateTimePicker` reads its own props from, in its order. It states the
 * size it resolves there, `sm` where no key names one, to the base under it.
 */
const PICKER_THEME_KEYS = ["Input", "InputWrapper", "DateTimePicker"];

/**
 * The theme keys the base under every Mantine date picker reads for what the picker left unset.
 * The key of the plain input base, `InputBase`, is not among them: no date picker reads it.
 */
const PICKER_BASE_THEME_KEYS = ["Input", "InputWrapper", "PickerInputBase"];

/**
 * usePickerDrawing reads the size, the radius and the variant the theme gives the date picker,
 * through the keys the picker reads them from and in the picker's order: its own keys first,
 * then its base's for a radius or a variant its own leave unset. The size is the picker's own
 * alone, since the picker always states one to its base.
 */
const usePickerDrawing = (): PickerDrawing => {
  const stated = useProps<PickerDrawing, { size: "sm" }>(PICKER_THEME_KEYS, { size: "sm" }, {});
  const base = useProps<PickerDrawing>(PICKER_BASE_THEME_KEYS, {}, {});

  return {
    radius: stated.radius ?? base.radius,
    size: stated.size,
    variant: stated.variant ?? base.variant,
  };
};

/**
 * DateTimeInputProps drive the shared local-datetime field: the current `value` (a
 * Date, or null for "no bound"), the `onChange` that fires with the parsed Date (or
 * null when cleared), the `label`, an optional `error` shown beneath, and `disabled`.
 * Controlled: the caller owns the value and decides what a change means (a
 * local-state set on create, a metadata-direct dispatch on edit).
 */
export interface DateTimeInputProps {
  /** Names the field where there is no visible label, as for a control inside a list row. */
  "aria-label"?: string | undefined;
  disabled?: boolean | undefined;
  error?: string | undefined;
  label?: string | undefined;
  onChange: (value: Date | null) => void;
  placeholder?: string | undefined;
  value: Date | null;
}

/**
 * DateTimeInput is the shared date-time field: a zone window's start and end bounds, a
 * waypoint's cut-off and a waypoint's dated property render it, so the Date and picker-string
 * conversion lives in one place and no call site threads the two helpers.
 *
 * The picker is a calendar and a time control in one popover, and it loads in a chunk of its
 * own the first time a field mounts. Until it has, a stand-in holds the field's place: the same
 * label, the same error beneath it and the same margins, drawn at the size, the radius and the
 * variant the theme declares for the picker, with the room the picker keeps for its clear
 * button, marked `aria-busy`, showing the instant through the host's `formatDateTime` (or the
 * placeholder for null), so a form keeps its layout and a bound that exists never reads as an
 * absent one. The picker spells the instant in the host's `dateTimePattern`, so a field sized
 * to its content is as wide as the two spellings are alike. The stand-in opens nothing and
 * never calls `onChange`. Every later field mounts the picker at once.
 *
 * A null `value` is the explicit "no bound" an unbounded start or end carries, and clearing the
 * field reports it. A Date that holds no instant, as `new Date` answers for text it cannot read,
 * is no bound a field can show and reads as null. Presentational: the field holds no state and
 * dispatches nothing.
 */
export const DateTimeInput = (props: DateTimeInputProps) => {
  const { formatDateTime } = useStudioFormatters();
  const { disabled, error, label, placeholder } = props;
  // An instant that is none has no wall-clock digits for the picker to read, which throws on it,
  // and nothing for the stand-in to say. Both are handed the no-bound it amounts to.
  const value = props.value !== null && Number.isNaN(props.value.getTime()) ? null : props.value;
  // A theme draws the picker through the picker's own key (a studio form stack sizes it there)
  // and through the key of the base under it, and neither reaches another input. The stand-in
  // reads the same keys, and is built from the wrapper and the input the picker's base is built
  // from, so it reads no key the picker does not: the field that holds the place is drawn as the
  // field that arrives.
  const { radius, size, variant } = usePickerDrawing();
  // The picker shows its clear button while it holds a value and is enabled, and a field sized
  // to its content is that much wider for it. The stand-in keeps the same room, empty.
  const keepsClearRoom = value !== null && !disabled;

  return (
    <Suspense
      fallback={
        <Input.Wrapper error={error} label={label} mb={0} mt={0} size={size} variant={variant}>
          <Input
            aria-busy
            aria-label={props["aria-label"]}
            component="button"
            disabled={disabled}
            error={error}
            multiline
            radius={radius}
            rightSection={keepsClearRoom ? <span aria-hidden /> : undefined}
            rightSectionPointerEvents="none"
            size={size}
            type="button"
            variant={variant}
          >
            {value === null ? (
              <Input.Placeholder>{placeholder}</Input.Placeholder>
            ) : (
              formatDateTime(value)
            )}
          </Input>
        </Input.Wrapper>
      }
    >
      <LazyDateTimePickerField {...props} value={value} />
    </Suspense>
  );
};
