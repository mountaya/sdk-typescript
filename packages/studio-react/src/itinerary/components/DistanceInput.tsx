import { NumberInput } from "@mantine/core";

import { distanceUnitFor, parseDistanceToMeters } from "@mountaya/elements/profile";
import { convertLength, type UnitLength } from "@mountaya/elements/units";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * DistanceInputProps drive the target-distance control: the session's distance in
 * `meters` (the wire unit), and the `length` measurement system that selects the
 * display unit. Controlled: the suggest session is the source of truth, so this
 * renders the value and reports a change through the bus.
 */
interface DistanceInputProps {
  length: UnitLength;
  meters: number;
}

/**
 * DistanceInput is the required target-distance field in the suggest form: a
 * Mantine NumberInput shown in the reader's length unit (km for metric, mi for
 * imperial) with that unit as a suffix. The suggest session always holds the
 * distance in meters; this control derives the displayed value from the session
 * meters during render, converting into the unit distanceUnitFor resolves, and
 * converts the typed value back to meters through parseDistanceToMeters, which
 * resolves the same unit, before dispatching studio.itinerary.suggest.setDistance,
 * so the wire stays in meters regardless of the displayed unit. A cleared field is
 * not dispatched (the distance is required and the tool rejects a non-positive
 * value), so the session keeps its last positive distance until the user types a
 * new one. Every mutation flows through the bus, the one mutation surface.
 */
export const DistanceInput = ({ length, meters }: DistanceInputProps) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  const unit = distanceUnitFor(length);
  const unitSuffix =
    unit === "mile" ? ` ${words.suggest.units.miles}` : ` ${words.suggest.units.kilometers}`;
  const display = Math.round(convertLength(meters, "meter", unit) * 10) / 10;

  return (
    <NumberInput
      allowNegative={false}
      decimalScale={1}
      label={words.suggest.distance.label}
      min={0.1}
      onChange={(value) => {
        if (value === "") {
          return;
        }

        void dispatch("studio.itinerary.suggest.setDistance", {
          distanceMeters: parseDistanceToMeters(Number(value), length),
        });
      }}
      placeholder={words.suggest.distance.placeholder}
      required
      step={0.5}
      suffix={unitSuffix}
      value={display}
    />
  );
};
