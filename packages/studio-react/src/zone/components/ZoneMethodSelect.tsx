import { Input, Stack, Text } from "@mantine/core";
import { useMemo } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";
import {
  REACHABILITY_GLYPH,
  type ZoneCreateMethod,
  zoneCreateMethodSchema,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SegmentIconLabel } from "../../primitives/components/SegmentIconLabel.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["zoneForm"] as const;

/**
 * methodGlyphs maps each authoring method to the role that stands for it: a drawing
 * pen for the hand-drawn area, and the shared reachability mark for the computed one,
 * the SAME mark the map's own right-click menu offers the flow under, so a user who
 * started there recognises where they landed. Typed as a total Record over
 * ZoneCreateMethod so a method added to the enum surfaces here as a compile error
 * rather than a missing glyph.
 */
const methodGlyphs: Record<ZoneCreateMethod, UiGlyph> = {
  draw: "action-draw",
  reachability: REACHABILITY_GLYPH,
};

/**
 * ZoneMethodSelectProps drive the authoring-method picker: the current `value` and
 * the `onChange` the consumer wires to its create state, plus `disabled` so a
 * permission-gated panel freezes it. Controlled, mirroring the shape and severity
 * pickers beside it.
 */
interface ZoneMethodSelectProps {
  disabled?: boolean | undefined;
  onChange: (method: ZoneCreateMethod) => void;
  value: ZoneCreateMethod;
}

/**
 * ZoneMethodSelect is the first choice of the zone create flow: whether the area
 * is drawn by hand or computed from a point. It is the branch key the rest of the
 * form reads (picking `draw` reveals the shape picker, picking `reachability`
 * reveals the origin, activity and budget), so it sits above both.
 *
 * Unlike the shape and severity pickers, the segments keep their TEXT: there are only
 * two, so the words fit the sidenav width, and "draw" versus "reachability" is a
 * distinction no pair of icons makes legible on its own. A glyph leads each word
 * anyway, not to replace it, but to give the pair a mark that repeats where the same
 * idea appears elsewhere, which for reachability is the map's own right-click menu.
 * The options derive from the zod method enum so a method added there flows here
 * without a parallel list.
 */
export const ZoneMethodSelect = ({ disabled, onChange, value }: ZoneMethodSelectProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const data = useMemo(
    () =>
      zoneCreateMethodSchema.options.map((method) => ({
        label: (
          <SegmentIconLabel glyph={methodGlyphs[method]} label={words.zoneForm.methods[method]} />
        ),
        value: method,
      })),
    [words],
  );

  return (
    <Input.Wrapper label={words.zoneForm.methodLabel} required>
      <Stack gap="xxs">
        <StudioSegmentedControl
          // The wrapper's label is bound to no control, so the group carries its name itself.
          aria-label={words.zoneForm.methodLabel}
          data={data}
          disabled={disabled}
          fullWidth
          onChange={(next) => onChange(zoneCreateMethodSchema.parse(next))}
          value={value}
        />

        <Text c="dimmed" size="xs">
          {words.zoneForm.methodHint}
        </Text>
      </Stack>
    </Input.Wrapper>
  );
};
