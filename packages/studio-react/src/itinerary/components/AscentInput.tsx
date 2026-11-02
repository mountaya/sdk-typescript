import { NumberInput } from "@mantine/core";

import { elevationUnitFor, parseAscentToMeters } from "@mountaya/elements/profile";
import { convertLength, type UnitLength } from "@mountaya/elements/units";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * AscentInputProps drive the optional target-ascent control: the session's ascent
 * in `meters` (null = use the activity default), and the `length` measurement
 * system that selects the display unit. Controlled: the suggest session is the
 * source of truth.
 */
interface AscentInputProps {
  length: UnitLength;
  meters: number | null;
}

/**
 * AscentInput is the optional target-ascent field in the suggest form: a Mantine
 * NumberInput shown in the reader's elevation unit (m for metric, ft for imperial)
 * with that unit as a suffix. The ascent is optional: clearing the field
 * dispatches a null ascent, which the server reads as "rank by distance alone, use
 * the activity default", so the placeholder reads as that default. While empty the
 * stepper starts from 50 m expressed in the reader's unit (startValue: 50 m
 * metric, ~164 ft imperial) so a first +/- lands a meaningful climb rather than
 * the zero floor. The suggest session holds the ascent in meters; this control
 * derives the displayed value from the session meters during render, converting
 * into the unit elevationUnitFor resolves, and converts the typed value back to
 * meters through parseAscentToMeters, which resolves the same unit, before
 * dispatching studio.itinerary.suggest.setAscent. Every mutation flows through the
 * bus, the one mutation surface.
 */
export const AscentInput = ({ length, meters }: AscentInputProps) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  const unit = elevationUnitFor(length);
  const unitSuffix =
    unit === "foot" ? ` ${words.suggest.units.feet}` : ` ${words.suggest.units.meters}`;
  const display = meters === null ? "" : Math.round(convertLength(meters, "meter", unit));

  return (
    <NumberInput
      allowNegative={false}
      decimalScale={0}
      label={words.suggest.ascent.label}
      min={0}
      onChange={(value) => {
        void dispatch("studio.itinerary.suggest.setAscent", {
          ascentMeters: value === "" ? null : parseAscentToMeters(Number(value), length),
        });
      }}
      placeholder={words.suggest.ascent.placeholder}
      startValue={Math.round(convertLength(50, "meter", unit))}
      step={50}
      suffix={unitSuffix}
      value={display}
    />
  );
};
