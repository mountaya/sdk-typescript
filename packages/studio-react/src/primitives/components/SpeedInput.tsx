import { NumberInput } from "@mantine/core";

import {
  formatPaceClock,
  kilometersPerHourToDisplay,
  paceClockNumberToMinutes,
  paceMinutesToClockNumber,
  parseSpeedToKmh,
  speedUnitFor,
} from "@mountaya/elements/profile";
import {
  isPaceUnit,
  SECONDS_PER_MINUTE,
  type UnitLength,
  type UnitPace,
} from "@mountaya/elements/units";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useSpeedControlLabel } from "../hooks/useSpeedControlLabel.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

/**
 * SpeedInputProps drive the optional travel-rate control: the current rate in `kmh`
 * (the wire unit, null = use the activity default), the activity's `defaultSpeedKmh`
 * (km/h, null until the catalog resolves) that seeds the empty input, the `length`
 * measurement system and the `pace` form, which together select the display unit,
 * and the `onChange` the consumer wires to its own tool. `placeholder` overrides the
 * default "activity default" copy for a surface that cannot honour a specific number.
 * Controlled: the consuming session or form owns the value.
 */
interface SpeedInputProps {
  /**
   * Renders the control for a dense row of chrome rather than for a form: `xs`, and the
   * label carried as an `aria-label` instead of visible text above the field.
   *
   * The label does not merely move out of sight, which is why this is one flag rather
   * than a `size` and a `hideLabel`: the two go together. A visible "Speed"/"Pace"
   * caption is what a FORM needs, where the field sits among other fields and the reader
   * is filling things in. In a control row the field sits beside a segment chooser and an
   * actions menu, none of which caption themselves, and a two-line control there breaks
   * the row's single baseline. The name still has to reach a screen reader either way.
   */
  compact?: boolean | undefined;
  defaultSpeedKmh: number | null;
  disabled?: boolean | undefined;
  kmh: number | null;
  length: UnitLength;
  onChange: (kmh: number | null) => void;
  pace: UnitPace;
  placeholder?: string | undefined;
}

/** One step of the clock form: five seconds, the granularity a pace is actually adjusted in. */
const PACE_STEP_SECONDS = 5;

/** The same step in the `mm.ss` space the input carries, where `.05` reads as five seconds. */
const PACE_STEP = PACE_STEP_SECONDS / 100;

/** The slowest pace the field will hold, so a step down cannot reach zero. */
const PACE_MIN = PACE_STEP;

/**
 * SpeedInput is THE optional travel-rate override across the studio: the segment row's
 * speed popover, the segment group, the reachability zone, and the suggest form all render
 * this one control, so a rate is asked for the same way wherever it is asked for. The value
 * crosses in and out in km/h (the wire unit); the control derives what it shows from the
 * reader's two preferences and converts back before reporting.
 *
 * It is ONE Mantine NumberInput on both forms, and that is the whole design rather than an
 * implementation detail. A rate stated per unit of distance is a duration, `13:20`, which
 * looks like it wants a masked text field, and a text field cannot carry Mantine's stepper,
 * whose chrome is positioned by a CSS-module class the Styles API does not expose. Two
 * controls is exactly the inconsistency this field must not have: the reader would get a
 * suffix, a stepper, a minimum and a start-from-default on one preference and none of them
 * on the other, next to a distance and an ascent field that have all four.
 *
 * So the clock is rendered by the number input itself: two fixed decimals separated by a
 * colon, where the decimals ARE the seconds. The encoding is `paceMinutesToClockNumber`'s
 * and it is positional, not linear, which is the one thing Mantine does not know. Its
 * stepper adds `0.05` and walks a field through `13:60`, `13:65`; the value is controlled,
 * so `onChange` normalizes every step back into clock form before it is stored. A carry is
 * read from the value alone; a BORROW cannot be, so a step down across a minute is corrected
 * against the value the field already held.
 *
 * The rate is optional on both forms: an empty field reports null, which every consumer
 * reads as "use the activity default". While empty, the placeholder spells that default out
 * in the reader's own unit ("4.5 km/h (activity default)", "13:20 min/km (activity
 * default)") and the stepper starts from it, so a first +/- lands a sensible value instead
 * of the floor. Both fall back when the catalog has not resolved, or when the consumer
 * passes its own placeholder because it cannot promise a specific number.
 *
 * Neither form reports a rate that is not above zero: `onChange` is not called for a typed
 * `0`, nor for a pace of `0:00`. Every contract that takes a speed refuses one, and the field
 * shows it only while a rate is being typed.
 */
export const SpeedInput = ({
  compact = false,
  defaultSpeedKmh,
  disabled,
  kmh,
  length,
  onChange,
  pace,
  placeholder,
}: SpeedInputProps) => {
  const strings = useStudioScopedStrings(SECTIONS).segments;
  const label = useSpeedControlLabel(length, pace);

  const speedUnit = speedUnitFor(length, pace);
  const isPace = isPaceUnit(speedUnit);
  const unitLabel = {
    "kilometer-per-hour": strings.speedUnitKmh,
    "mile-per-hour": strings.speedUnitMph,
    "minute-per-kilometer": strings.speedUnitMinKm,
    "minute-per-mile": strings.speedUnitMinMi,
  }[speedUnit];

  /** A km/h rate as the number this field carries: a rounded rate, or the `mm.ss` clock. */
  const toDisplay = (rate: number | null): number | null => {
    const converted = kilometersPerHourToDisplay(rate, speedUnit);
    if (converted === null) {
      return null;
    }

    return isPace ? paceMinutesToClockNumber(converted) : Math.round(converted * 10) / 10;
  };

  const displayed = toDisplay(kmh);
  const defaultDisplayed = toDisplay(defaultSpeedKmh);

  // The placeholder's clock goes through the published formatter rather than being built
  // from the mm.ss number, which would be the same hand-rolled `m:ss` this package already
  // removed once. The number is a rendering encoding for the INPUT; the string a reader is
  // shown is the formatter's.
  const defaultConverted = kilometersPerHourToDisplay(defaultSpeedKmh, speedUnit);
  const defaultLabel = isPace
    ? formatPaceClock(defaultConverted) || null
    : defaultConverted === null
      ? null
      : String(Math.round(defaultConverted * 10) / 10);

  const resolvedPlaceholder =
    placeholder ??
    (defaultLabel === null
      ? strings.speedPlaceholder
      : strings.speedPlaceholderDefault(`${defaultLabel} ${unitLabel}`));

  /**
   * report converts what the field now shows back into the km/h the wire carries.
   *
   * The pace form's correction lives here because it is about the STEPPER's arithmetic, not
   * about units: Mantine hands back `previous ± 0.05` in decimal space, which is a carry
   * going up (13.55 → 13.60 is 14:00) and a borrow coming down (14.00 → 13.95 is 13:55).
   * Only the second needs the previous value to read, because only it is ambiguous: 13.95
   * is ninety-five seconds read on its own and a borrow when the stepper produced it.
   *
   * The borrow is recognised by an EXACT one-step decrease, and the exactness is load-bearing
   * rather than defensive. A looser window catches a TYPED edit that happens to fall inside
   * it (one second down from 13:16 is not a step, and treating it as one silently subtracts
   * five). At exactly one step the two readings agree wherever both are defined: a canonical
   * `previous` minus 0.05 is `previous` minus five seconds whenever its seconds reach five,
   * and is the borrow whenever they do not. So there is no edit this can misread.
   */
  const report = (next: number | string) => {
    if (next === "") {
      onChange(null);

      return;
    }

    const value = Number(next);
    if (!Number.isFinite(value)) {
      return;
    }

    if (!isPace) {
      // Zero is a rate every contract that takes a speed refuses, and what the field shows
      // while a rate under one is being typed. It is held back, as a non-positive pace is.
      if (value > 0) {
        onChange(parseSpeedToKmh(value, length, pace));
      }

      return;
    }

    const steppedDown = displayed !== null && Math.abs(displayed - value - PACE_STEP) < 1e-9;
    const minutes = steppedDown
      ? (paceClockNumberToMinutes(displayed) ?? 0) - PACE_STEP_SECONDS / SECONDS_PER_MINUTE
      : paceClockNumberToMinutes(value);

    if (minutes === null || minutes <= 0) {
      return;
    }

    onChange(parseSpeedToKmh(minutes, length, pace));
  };

  return (
    <NumberInput
      allowNegative={false}
      // The name reaches a screen reader on both forms. Compact moves it off the screen
      // rather than dropping it: a number field called nothing is a number field nobody
      // can identify, and this one asks for a rate in a unit the reader chose.
      aria-label={compact ? label : undefined}
      decimalScale={isPace ? 2 : 1}
      decimalSeparator={isPace ? ":" : undefined}
      disabled={disabled}
      fixedDecimalScale={isPace}
      label={compact ? undefined : label}
      min={isPace ? PACE_MIN : 0.5}
      onChange={report}
      placeholder={resolvedPlaceholder}
      size={compact ? "xs" : undefined}
      startValue={defaultDisplayed ?? undefined}
      step={isPace ? PACE_STEP : 0.5}
      suffix={` ${unitLabel}`}
      value={displayed ?? ""}
    />
  );
};
