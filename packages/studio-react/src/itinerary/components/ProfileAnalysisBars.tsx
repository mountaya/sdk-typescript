import { Stack } from "@mantine/core";
import { memo, useCallback, useDeferredValue, useSyncExternalStore } from "react";

import { distanceToFraction, surfaceColors, wayTypeColors } from "@mountaya/elements/profile";
import { METERS_PER_KILOMETER } from "@mountaya/elements/units";
import type { SurfaceType, WayType } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import type { ProfileModel } from "../rules/profileModel.js";
import { type ProfileHover, readNoHoverPoint } from "../stores/profileHover.js";
import { ProfileBar } from "./ProfileBar.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/**
 * A bar behind a memo boundary, so a render of the bars that moves nothing of one bar skips it.
 * `memo` erases a component's type parameter, and a bar is typed by the vocabulary of the bands
 * it is handed, so the generic signature is stated back.
 */
const AnalysisBar = memo(ProfileBar) as typeof ProfileBar;

/**
 * The colour a band of each analysis bar is drawn in. Hoisted because a bar memoizes its cells
 * on its resolvers: declared inline they are new functions on every render, and every band
 * cell is rebuilt at pointer rate.
 */
const wayTypeColorOf = (value: WayType): string => wayTypeColors[value];
const surfaceColorOf = (value: SurfaceType): string => surfaceColors[value];

/** ProfileAnalysisBarsProps are what the two analysis bars are drawn from. */
interface ProfileAnalysisBarsProps {
  /** The hovered point, read here so a scrub renders the bars and not the profile. */
  readonly hover: ProfileHover;
  readonly model: ProfileModel;
}

/**
 * ProfileAnalysisBars is the way-type bar over the surface bar, each with the cursor's line.
 *
 * The bars stay on the deferred path: they are many positioned divs, so a deferred cursor
 * line keeps the high-frequency scrub off that work. The element's own cursor line and dot
 * run off the live hover, so they track the cursor with no lag.
 */
export const ProfileAnalysisBars = memo(function ProfileAnalysisBars({
  hover,
  model,
}: ProfileAnalysisBarsProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const deferredHovered = useDeferredValue(
    useSyncExternalStore(hover.subscribe, hover.read, readNoHoverPoint),
  );

  // The words a band of each analysis bar is named by, held for the reason the colour
  // resolvers are hoisted: the bar memoizes its cells on them.
  const wayTypeLabelOf = useCallback((value: WayType) => words.profile.waytype[value], [words]);
  const surfaceLabelOf = useCallback((value: SurfaceType) => words.profile.surface[value], [words]);

  const activeFraction =
    deferredHovered === null
      ? null
      : distanceToFraction(deferredHovered.distance / METERS_PER_KILOMETER, model.totalKm);

  return (
    <Stack gap="xxs">
      <AnalysisBar
        activeFraction={activeFraction}
        bands={model.waytypeBands}
        colorOf={wayTypeColorOf}
        label={words.profile.waytypeLegend}
        labelOf={wayTypeLabelOf}
        totalKm={model.totalKm}
      />
      <AnalysisBar
        activeFraction={activeFraction}
        bands={model.surfaceBands}
        colorOf={surfaceColorOf}
        label={words.profile.surfaceLabel}
        labelOf={surfaceLabelOf}
        totalKm={model.totalKm}
      />
    </Stack>
  );
});
