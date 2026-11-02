import type { ReactNode } from "react";

import type { UnitLength, UnitPace } from "@mountaya/elements/units";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { PointField } from "../../primitives/components/PointField.js";
import { SpeedInput } from "../../primitives/components/SpeedInput.js";
import { ZoneRangeInput, type ZoneRangeType } from "./ZoneRangeInput.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments", "suggest", "zoneForm"] as const;

/**
 * ZoneReachabilityFieldsProps are the parameters a computed zone is generated
 * from, plus the callbacks reporting each change. Controlled throughout: the panel
 * owns the values (some in the store, some in local form state) and this renders
 * them, so the SAME group serves a create and an edit of a saved computed zone.
 *
 * `activity` is a SLOT rather than a picker's worth of props. A create begun inside
 * an open itinerary takes that itinerary's activity and offers no choice at all, so
 * the caller decides whether there is a control here; this group only decides where
 * it sits.
 */
interface ZoneReachabilityFieldsProps {
  activity: ReactNode;
  defaultSpeedKmh: number | null;
  disabled?: boolean | undefined;
  length: UnitLength;
  pace: UnitPace;
  onBeginOriginPick: () => void;
  onRangeChange: (range: number) => void;
  onRangeTypeChange: (rangeType: ZoneRangeType) => void;
  onSpeedChange: (speedKmh: number | null) => void;
  origin: [number, number] | null;
  picking: boolean;
  range: number;
  rangeType: ZoneRangeType;
  speedKmh: number | null;
}

/**
 * ZoneReachabilityFields is the parameter group a computed zone's polygon is
 * generated from: the origin it is measured from, the activity whose routing
 * profile it follows, the travel budget, and (for a time budget) the pace to
 * measure it at.
 *
 * It is shared by the create flow and the edit of a saved computed zone, which is
 * the whole point of the group existing: a computed zone's shape IS these values,
 * so editing them and re-saving recomputes it, and the panel needs no second
 * vocabulary for "change the query" versus "set it up".
 *
 * The activity leads: it is what the area is computed FOR. It picks the routing
 * profile every other value is then measured against, and it is the one parameter
 * a reader must settle before the rest mean anything. An inherited create passes no
 * control at all, so the group opens on the origin instead.
 *
 * The origin uses the same "Set on map" affordance the suggest form's endpoints
 * use rather than raw coordinate fields: a point on a map is chosen by pointing
 * at it. The speed only shows for a TIME budget: a distance budget is
 * speed-independent, and offering a pace beside one would imply an effect it
 * cannot have.
 *
 * Every control here names what it does and nothing else. The panel is a single
 * column at sidenav width where each explanatory line costs a field's worth of
 * height, so a line only earns its place by saying something the control cannot:
 * the budget's unit is on the budget, and the pace's fallback is in the pace
 * field's own placeholder, which spells the activity's actual km/h.
 */
export const ZoneReachabilityFields = ({
  activity,
  defaultSpeedKmh,
  disabled,
  length,
  onBeginOriginPick,
  onRangeChange,
  onRangeTypeChange,
  onSpeedChange,
  origin,
  pace,
  picking,
  range,
  rangeType,
  speedKmh,
}: ZoneReachabilityFieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <>
      {activity}

      <PointField
        armed={picking}
        disabled={disabled}
        label={words.zoneForm.originLabel}
        onBegin={onBeginOriginPick}
        point={origin}
      />

      <ZoneRangeInput
        disabled={disabled}
        length={length}
        onChange={onRangeChange}
        onRangeTypeChange={onRangeTypeChange}
        range={range}
        rangeType={rangeType}
      />

      {rangeType === "time" ? (
        <SpeedInput
          defaultSpeedKmh={defaultSpeedKmh}
          disabled={disabled}
          kmh={speedKmh}
          length={length}
          onChange={onSpeedChange}
          pace={pace}
        />
      ) : null}
    </>
  );
};
