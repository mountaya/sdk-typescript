import { Group, Input, NumberInput } from "@mantine/core";
import { useId } from "react";

import { distanceUnitFor } from "@mountaya/elements/profile";
import { convertDuration, convertLength, type UnitLength } from "@mountaya/elements/units";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest", "zoneForm"] as const;

/**
 * ZoneRangeType is how a reachability zone's budget is measured: travel `time`
 * (seconds) or travel `distance` (meters), the same vocabulary the wire
 * ZoneSource.range_type carries. It lives here because this field owns both halves
 * of the budget: the number and the unit it is counted in.
 */
export type ZoneRangeType = "distance" | "time";

/**
 * ZoneRangeInputProps drive the travel-budget field: the current `range` in the
 * wire base unit (seconds for time, meters for distance), which `rangeType` it is
 * measured in, the reader's `length` system for the distance unit, and the two
 * callbacks reporting a new budget (in the wire unit) and a new measure.
 */
interface ZoneRangeInputProps {
  disabled?: boolean | undefined;
  length: UnitLength;
  onChange: (range: number) => void;
  onRangeTypeChange: (rangeType: ZoneRangeType) => void;
  range: number;
  rangeType: ZoneRangeType;
}

/**
 * ZoneRangeInput is the single travel budget a reachability zone is computed for:
 * one labelled group holding the number and, directly beside it, the unit that
 * number is counted in (minutes, or the reader's own distance unit).
 *
 * The unit is the measure. Time versus distance is the one choice in this form a
 * reader can get wrong without noticing, because "30" is a plausible number of
 * minutes AND a plausible number of kilometers, so rather than name the measure
 * abstractly in a control of its own, the segments ARE the units, sitting against
 * the number they apply to. The field reads as the sentence it means: "within 30
 * min". A measure named somewhere above the number cannot do that.
 *
 * A zone carries ONE budget, and it is typed rather than chosen: the useful value
 * is usually a specific one ("we have until four, so ninety minutes"), which no set
 * of preset shortcuts covers without becoming a wall of options.
 *
 * Distance leads the pair, and is what a zone opens on. It is the measure that needs
 * nothing else: a distance is speed-independent, so choosing it withdraws the pace
 * field, while a time budget is only as good as the pace it is measured at.
 *
 * The wire unit never reaches the input: seconds and meters are converted on the way
 * in and back on the way out, a time into minutes (a travel budget is stated in minutes
 * and hours, never in seconds) and a distance into the unit distanceUnitFor resolves, so
 * an imperial reader sees miles here exactly as everywhere else.
 */
export const ZoneRangeInput = ({
  disabled,
  length,
  onChange,
  onRangeTypeChange,
  range,
  rangeType,
}: ZoneRangeInputProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const inputId = useId();

  const isTime = rangeType === "time";
  const unit = distanceUnitFor(length);

  const distanceUnit = unit === "mile" ? words.suggest.units.miles : words.suggest.units.kilometers;

  const shown = isTime
    ? convertDuration(range, "second", "minute")
    : convertLength(range, "meter", unit);
  const display = Math.round(shown * 10) / 10;

  return (
    // The wrapper's label names the FIELD, and is handed the number input's own id so
    // the two stay bound. The unit control beside it is a second control under that
    // one label, which only a wrapper can hold, and it carries its own name, since
    // the label already points at the number.
    <Input.Wrapper id={inputId} label={words.zoneForm.rangeLabel} required>
      <Group gap="xs" grow wrap="nowrap">
        <NumberInput
          allowNegative={false}
          decimalScale={1}
          disabled={disabled}
          id={inputId}
          min={0.1}
          onChange={(value) => {
            // Only a budget is reported. The budget is required and a non-positive one has no
            // polygon, so a cleared field, a zero and a separator alone are keys on the way to
            // a number: the last valid budget stands until the reader has typed another.
            const typed = value === "" ? Number.NaN : Number(value);
            if (!Number.isFinite(typed) || typed <= 0) {
              return;
            }

            onChange(
              isTime
                ? convertDuration(typed, "minute", "second")
                : convertLength(typed, unit, "meter"),
            );
          }}
          required
          step={isTime ? 5 : 1}
          value={display}
        />

        <StudioSegmentedControl
          aria-label={words.zoneForm.measureLabel}
          data={[
            { label: distanceUnit, value: "distance" },
            { label: words.zoneForm.rangeUnitMinutes, value: "time" },
          ]}
          disabled={disabled}
          fullWidth
          onChange={(next) => onRangeTypeChange(next === "distance" ? "distance" : "time")}
          value={rangeType}
        />
      </Group>
    </Input.Wrapper>
  );
};
