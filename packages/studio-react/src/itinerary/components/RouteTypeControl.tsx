import { Group, Input } from "@mantine/core";

import { type SuggestRouteType, suggestRouteTypeSchema } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["suggest"] as const;

/**
 * RouteTypeControlProps drive the route-shape control: the current `routeType` it
 * reflects. Controlled: the suggest session is the source of truth, so this only
 * renders the value and reports a flip through the bus.
 */
interface RouteTypeControlProps {
  routeType: SuggestRouteType;
}

/**
 * RouteTypeControl is the loop vs. point-to-point chooser in the suggest form: a
 * shared StudioSegmentedControl (sized to match the form's other inputs) wrapped in
 * an Input.Wrapper so it carries the same label chrome. Each segment is an icon
 * beside its label in a centered, no-wrap Group (the `route-loop` glyph for the loop,
 * which returns to its start and is the default, and `route-point-to-point` for the
 * other, which shapes a line between a start and an end and reveals the end-point
 * field), laid out exactly like the PrivacyControl segments, with the label a plain
 * span so it inherits the control's own label font. Flipping it dispatches
 * studio.itinerary.suggest.setRouteType through the bus, the one mutation surface,
 * which clears any generated candidates, since the route shape changes what the
 * server returns. The raw value is parsed back to the route-type enum at the
 * boundary so a stray string can never reach the tool.
 */
export const RouteTypeControl = ({ routeType }: RouteTypeControlProps) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Input.Wrapper label={words.suggest.routeType.label} required>
      <StudioSegmentedControl
        data={[
          {
            label: (
              <Group justify="center">
                <Glyph name="route-loop" size={iconSizes.xs} />
                <span>{words.suggest.routeType.loop}</span>
              </Group>
            ),
            value: "loop",
          },
          {
            label: (
              <Group justify="center">
                <Glyph name="route-point-to-point" size={iconSizes.xs} />
                <span>{words.suggest.routeType.pointToPoint}</span>
              </Group>
            ),
            value: "point_to_point",
          },
        ]}
        onChange={(value) => {
          void dispatch("studio.itinerary.suggest.setRouteType", {
            routeType: suggestRouteTypeSchema.parse(value),
          });
        }}
        value={routeType}
      />
    </Input.Wrapper>
  );
};
