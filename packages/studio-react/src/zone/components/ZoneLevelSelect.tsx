import { Input } from "@mantine/core";
import { useMemo } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";
import { zoneLevelColors } from "@mountaya/elements/layers";
import { type ZoneEditLevel, zoneEditLevelSchema } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SegmentIcon } from "../../primitives/components/SegmentIcon.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["zoneForm"] as const;

/**
 * levelGlyphs maps each severity level to the role that conveys it: an info
 * mark, a check for resolved, a warning triangle, and an alert octagon for danger.
 * Tinted with the level's zoneLevelColors hue (the same source the engine and tiles
 * paint from), the glyph reads the severity at a glance. Module-const so the mapping
 * is built once; typed as a total Record over ZoneEditLevel so a level added to the
 * enum surfaces here as a compile error rather than a missing glyph.
 */
const levelGlyphs: Record<ZoneEditLevel, UiGlyph> = {
  danger: "danger",
  info: "info",
  resolved: "success",
  warning: "warning",
};

/**
 * ZoneLevelSelectProps drive the zone severity picker: the current `value`, the
 * `onChange` the consumer fires to recolor the draft, and `disabled` so a
 * permission-gated panel freezes it. Controlled, mirroring ZoneModeSelect.
 */
interface ZoneLevelSelectProps {
  disabled?: boolean | undefined;
  onChange: (level: ZoneEditLevel) => void;
  value: ZoneEditLevel;
}

/**
 * ZoneLevelSelect is the zone severity picker: the shared StudioSegmentedControl of the
 * levels (info / resolved / warning / danger), each rendered as a severity glyph (a
 * {@link SegmentIcon}, with the level name on its hover tooltip and accessible name) tinted
 * with its zoneLevelColors hue, so the color the zone will paint reads at a glance and the
 * labels never have to fit the sidenav width.
 *
 * It is a required control of the create flow and the live recolor seam in edit: changing it
 * recolors the draft (the panel dispatches studio.zone.setLevel). The options are derived from
 * the zod level enum so a level added or removed there flows here without a parallel list,
 * each labeled from the `zoneForm.levels.*` locale bank, glyphed from {@link levelGlyphs},
 * and tinted from the SHARED zoneLevelColors map (the one source the engine and the tiles
 * also read, so a tint can never drift from the painted color). Sits inside an
 * `Input.Wrapper` for the labeled chrome, like ZoneModeSelect.
 */
export const ZoneLevelSelect = ({ disabled, onChange, value }: ZoneLevelSelectProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const data = useMemo(
    () =>
      zoneEditLevelSchema.options.map((level) => ({
        label: (
          <SegmentIcon
            color={zoneLevelColors[level]}
            glyph={levelGlyphs[level]}
            label={words.zoneForm.levels[level]}
          />
        ),
        value: level,
      })),
    [words],
  );

  return (
    <Input.Wrapper label={words.zoneForm.levelLabel} required>
      <StudioSegmentedControl
        // The wrapper's label is bound to no control, so the group carries its name itself.
        aria-label={words.zoneForm.levelLabel}
        data={data}
        disabled={disabled}
        onChange={(next) => onChange(zoneEditLevelSchema.parse(next))}
        value={value}
      />
    </Input.Wrapper>
  );
};
