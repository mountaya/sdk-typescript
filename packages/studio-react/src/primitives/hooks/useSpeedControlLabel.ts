import { speedUnitFor } from "@mountaya/elements/profile";
import { isPaceUnit, type UnitLength, type UnitPace } from "@mountaya/elements/units";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: the two labels the hook chooses between. */
const SECTIONS = ["segments"] as const;

/**
 * useSpeedControlLabel names the rate field for the form the reader asked for: "Speed" over
 * km/h and mph, "Pace" over min/km and min/mi.
 *
 * The two are not synonyms and the product does not treat them as such: the preferences screen
 * offers them as the two answers to one question, under exactly these words. A field called
 * Speed holding `13:20` for a reader who chose Pace would name the option they did not pick, on
 * the one control their choice is about. So the label resolves through `speedUnitFor` and
 * `isPaceUnit`, as the placeholder, the stepper's start value, the suffix and the value reported
 * back do.
 *
 * A hook shared by `SpeedInput` and the popover that frames it, rather than a branch at each,
 * because a control and its own title disagreeing is the version of this mismatch that is
 * hardest to see.
 */
export const useSpeedControlLabel = (length: UnitLength, pace: UnitPace): string => {
  const strings = useStudioScopedStrings(SECTIONS).segments;

  return isPaceUnit(speedUnitFor(length, pace)) ? strings.paceLabel : strings.speedLabel;
};
