import { Button, Group } from "@mantine/core";

import { formatLngLat } from "@mountaya/elements/geo";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { FieldLabel } from "./FieldLabel.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * PointFieldProps drive one map-point picker: its `label`, the picked `point`
 * ([lng, lat] or null before a pick), whether a map-pick is currently `armed` for
 * it, and the `onBegin` the button fires to arm one. Controlled: the surface that
 * owns the point (a suggest session, a zone create) dispatches its own tools through
 * the callbacks, so this component knows nothing about which point it is setting and
 * stays shared between them.
 *
 * No point this row serves is unset from it: a route's start and end and a zone's
 * origin are each corrected by placing them again, so every point reads the same
 * single control.
 */
interface PointFieldProps {
  armed: boolean;
  disabled?: boolean | undefined;
  label: string;
  onBegin: () => void;
  point: [number, number] | null;
}

/**
 * PointField is the shared map-point picker: one row with a field label and a
 * button that both states the point and re-opens it for picking.
 *
 * The button's label IS the point once one is placed (hemisphere-suffixed
 * degrees, latitude first), so the field says which place it holds rather than
 * asking again for one; before a pick it reads "Set on map". The icon carries the
 * same distinction (a pin before, a crosshair after). Pressing it while a point
 * exists arms a fresh pick, which is how a placed point is MOVED.
 *
 * While armed, what the map is doing this instant outranks what it did a moment
 * ago: the label flips to "Positioning…", the button is disabled (the map takes
 * the next click), and a blue pulse marks the wait. The ways out of an armed pick
 * are Escape and a map click, both wired by the surface's picking hook, never this
 * row.
 */
export const PointField = ({ armed, disabled, label, onBegin, point }: PointFieldProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Group justify="space-between">
      <FieldLabel required>{label}</FieldLabel>
      <Button
        className={armed ? "mtya-point-armed-pulse" : undefined}
        color={armed ? "blue" : undefined}
        disabled={armed || disabled}
        leftSection={
          point ? (
            <Glyph name="action-pick-point" size={iconSizes.xs} />
          ) : (
            <Glyph name="pin" size={iconSizes.xs} />
          )
        }
        onClick={onBegin}
        variant={armed ? "light" : "default"}
      >
        {armed
          ? words.suggest.positioning
          : ((point ? formatLngLat(point) : null) ?? words.suggest.setOnMap)}
      </Button>
    </Group>
  );
};
