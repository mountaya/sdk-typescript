import { NumberInput, type NumberInputProps } from "@mantine/core";
import { useState } from "react";

/**
 * PlanNumberFieldProps are a numeric field of the camera plan: Mantine's own, over the plan's
 * value.
 */
interface PlanNumberFieldProps extends Omit<NumberInputProps, "onBlur" | "onChange" | "value"> {
  /**
   * The least number the field sends. A number under it is held back while it is typed, for a
   * field whose floor a reader types through: a floor above zero is reached by typing a digit
   * under it first.
   */
  readonly floor?: number | undefined;
  /** Called with each number the field sends: a finite one, at or over `floor`. */
  readonly onSend: (value: number) => void;
  /** The plan's own value, in the unit the field shows. */
  readonly value: number;
}

/**
 * PlanNumberField is one numeric field over a value the camera plan holds: a shot's zoom, its
 * approach speed, the flight's length.
 *
 * It sends each number a reader types, and holds back what is no number to send: an empty
 * field, a lone sign or decimal mark, a number under `floor`. What it holds back shows while the
 * reader is in the field, and no longer: once they leave, and whenever the plan's value moves,
 * the field reads the plan's own value again, so it never states a value the plan does not
 * have.
 *
 * A field with a `floor` takes `clampBehavior="none"` and an `isAllowed` for its ceiling: a
 * strict clamp refuses every keystroke under the floor, which is every first digit, and a clamp
 * on blur sends the floor for a value the reader never chose.
 */
export const PlanNumberField = ({ floor, onSend, value, ...field }: PlanNumberFieldProps) => {
  // What the reader has typed, as the field reports it, or undefined while the field reads the
  // plan's own value. It is kept with the value it was typed over, and dropped when that moves.
  const [typed, setTyped] = useState<{ readonly over: number; readonly text: number | string }>();
  const shown = typed !== undefined && typed.over === value ? typed.text : value;

  return (
    <NumberInput
      {...field}
      onBlur={() => setTyped(undefined)}
      onChange={(next) => {
        setTyped({ over: value, text: next });
        if (typeof next === "number" && Number.isFinite(next) && (floor ?? next) <= next) {
          onSend(next);
        }
      }}
      value={shown}
    />
  );
};
