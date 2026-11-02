import { Input, Stack, Text } from "@mantine/core";
import { useMemo } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";
import { type ZoneEditMode, zoneEditModeSchema } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SegmentIcon } from "../../primitives/components/SegmentIcon.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["zoneForm"] as const;

/**
 * modeGlyphs maps each zone authoring mode to the role that stands in for it
 * in the shape picker: a circle for the drag-to-size circle, a polygon for the
 * vertex-by-vertex area, a pie wedge for the angular sector, a radar sweep for the
 * sensor field, and a squiggly line for the freehand line. Module-const so the mapping is
 * built once and the picker's option memo carries no dependency on it. Typed as a
 * total Record over ZoneEditMode so a mode added to the enum surfaces here as a
 * compile error rather than a missing glyph.
 */
const modeGlyphs: Record<ZoneEditMode, UiGlyph> = {
  circle: "zone-mode-circle",
  freehand: "zone-mode-freehand",
  polygon: "zone-mode-polygon",
  sector: "zone-mode-sector",
  sensor: "zone-mode-sensor",
};

/**
 * ZoneModeSelectProps drive the zone shape picker: the current `value` (null shows no
 * shape picked), the `onChange` the consumer fires to record the picked shape, and
 * `locked`, true once the draw is armed or in edit mode, since the mode is immutable for
 * the life of a zone (a draw never swaps draw modes mid-session, and a saved zone's
 * geometry primitive cannot change). Controlled, like ActivitySelect.
 */
interface ZoneModeSelectProps {
  locked: boolean;
  onChange: (mode: ZoneEditMode) => void;
  value: ZoneEditMode | null;
}

/**
 * ZoneModeSelect is the shape picker of a drawn zone's create flow: the shared
 * StudioSegmentedControl (sized to match the form's other inputs) of the zone shapes
 * (circle / polygon / sector / sensor / freehand). The shape picked is the one
 * "Create and draw on map" arms the draw engine in.
 *
 * Each segment is an icon (a {@link SegmentIcon}, with the shape name on its hover tooltip
 * and accessible name) rather than text: text labels never fit the sidenav width, and a
 * shape reads better as a glyph than a truncated word. The mode is IMMUTABLE once chosen
 * (the geometry primitive a zone is drawn as cannot change after the fact), so the control
 * is disabled (but still shown, so the chosen shape stays visible) once `locked`, which the
 * panel sets once the draw is armed and always in edit mode. The options are derived from
 * the zod mode enum so a mode added or removed there flows here without a parallel list,
 * each labeled from the `zoneForm.modes.*` locale bank and glyphed from {@link modeGlyphs}.
 *
 * SegmentedControl carries no `label` prop, so it sits inside an `Input.Wrapper` for the
 * labeled chrome the rest of the form uses (the same pattern the import granularity control
 * follows). Below the control, a dimmed hint that the shape locks once drawing starts is
 * shown at all times, in the same Stack + dimmed Text chrome the visibility control uses for
 * its explanation, so the constraint reads upfront rather than only appearing once the shape
 * is already locked.
 */
export const ZoneModeSelect = ({ locked, onChange, value }: ZoneModeSelectProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const data = useMemo(
    () =>
      zoneEditModeSchema.options.map((mode) => ({
        label: <SegmentIcon glyph={modeGlyphs[mode]} label={words.zoneForm.modes[mode]} />,
        value: mode,
      })),
    [words],
  );

  return (
    <Input.Wrapper label={words.zoneForm.modeLabel} required>
      <Stack gap="xxs">
        <StudioSegmentedControl
          // The wrapper's label is bound to no control, so the group carries its name itself.
          aria-label={words.zoneForm.modeLabel}
          data={data}
          disabled={locked}
          onChange={(next) => onChange(zoneEditModeSchema.parse(next))}
          // A null value shows no segment selected, as an empty string, and the parse on change
          // narrows the raw value back to the mode union.
          value={value ?? ""}
        />

        <Text c="dimmed" size="xs">
          {words.zoneForm.modeLocked}
        </Text>
      </Stack>
    </Input.Wrapper>
  );
};
