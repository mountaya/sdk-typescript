import { Box, Input } from "@mantine/core";
import { useId } from "react";

import type { UnitOption } from "@mountaya/studio/strings";

import { UnitPickerGrid } from "./UnitPickerGrid.js";

/**
 * UnitPickerFieldProps drive a labelled unit picker: the `label` and optional
 * `description` rendered through the shared Input.Wrapper treatment, plus the
 * grid's own props (`kindSlug`, `options`, `value`, `onChange`, and the read-only
 * `locked`). The consumer narrows the raw `onChange` string back to its unit union.
 */
export interface UnitPickerFieldProps {
  description?: string | undefined;
  kindSlug?: string | undefined;
  label: string;
  locked?: boolean | undefined;
  onChange: (value: string) => void;
  options: readonly UnitOption[];
  value: string;
}

/**
 * UnitPickerField is the shared labelled unit picker: a two-column grid of unit cards
 * under an Input.Wrapper that carries the label and an optional description, so a unit choice
 * reads like any other labelled control on the page that offers it. When a description is
 * present the grid sits an `xs` gap below it (so the help text never crowds the cards);
 * with no description the grid sits flush under the label, matching the no-description
 * controls. The gap is the stylesheet's (`mtya-field-control`), a default a host's own field
 * layout replaces. It owns the spacing only (the consumer keeps the value, the options, and the
 * narrowing onChange), so every page that offers a unit choice, such as a host's account
 * preferences or an organization's defaults, renders its unit pickers identically from one
 * place.
 */
export const UnitPickerField = ({
  description,
  kindSlug,
  label,
  locked,
  onChange,
  options,
  value,
}: UnitPickerFieldProps) => {
  // The field's label names the group the grid is.
  const labelId = useId();

  return (
    <Input.Wrapper description={description} label={label} labelProps={{ id: labelId }}>
      <Box className="mtya-field-control" mod={{ described: Boolean(description) }}>
        <UnitPickerGrid
          aria-labelledby={labelId}
          kindSlug={kindSlug}
          locked={locked}
          onChange={onChange}
          options={options}
          value={value}
        />
      </Box>
    </Input.Wrapper>
  );
};
