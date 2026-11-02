import { memo, useMemo, useSyncExternalStore } from "react";

import type { OverlayFeature } from "@mountaya/elements/editor";
import {
  formatDistance,
  formatElevation,
  formatProportion,
  formatSlope,
  formatSpeed,
  slopeRampColor,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { convertProportion } from "@mountaya/elements/units";
import { profileCursorReadout } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import type { CursorReadoutData } from "../rules/cursorReadoutData.js";
import type { ProfileCharacteristics, ProfileModel } from "../rules/profileModel.js";
import { type ProfileHover, readNoHoverPoint } from "../stores/profileHover.js";
import { Characteristics } from "./Characteristics.js";
import { CursorReadout } from "./CursorReadout.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/**
 * The two surfaces the header swaps between, each behind a memo boundary: the strip renders at
 * pointer rate while the chart is scrubbed, and the one it does not show keeps its props.
 */
const Readout = memo(CursorReadout);
const Summary = memo(Characteristics);

/** ProfileHeaderFiguresProps are what the header's figures are drawn from. */
interface ProfileHeaderFiguresProps {
  /** The route's figures, shown while no point is hovered. */
  readonly characteristics: ProfileCharacteristics;
  /** The hovered point, read here so a scrub renders this strip and not the profile. */
  readonly hover: ProfileHover;
  /** Whether this reader is shown the analysis cells of the readout. */
  readonly insights: boolean;
  readonly model: ProfileModel;
  readonly sampleAt: (lngLat: [number, number]) => OverlayFeature | null;
  readonly unitFormat: UnitFormatOptions;
}

/**
 * ProfileHeaderFigures is the left of the profile's first row: the route's characteristics, and in
 * their place the hovered point's readout while the chart is scrubbed.
 *
 * It reads the hovered point off the {@link ProfileHover} itself, which is what keeps the
 * profile's own body off the scrub path.
 */
export const ProfileHeaderFigures = memo(function ProfileHeaderFigures({
  characteristics,
  hover,
  insights,
  model,
  sampleAt,
  unitFormat,
}: ProfileHeaderFiguresProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const hovered = useSyncExternalStore(hover.subscribe, hover.read, readNoHoverPoint);

  // The header readout for the hovered point, resolved once per hovered sample so the single
  // band scan + DEM read stays off every unrelated re-render. Null when nothing is hovered,
  // which restores the characteristics summary in its place.
  //
  // WHAT each cell states is `profileCursorReadout`'s to decide: which of the terrain and the
  // route's analysis answers, and which cells this reader is shown at all. This memo reads the
  // terrain under the cursor and writes each value in the reader's units and language.
  const readout = useMemo<CursorReadoutData | null>(() => {
    if (hovered === null) {
      return null;
    }

    const [lng, lat] = hovered.lngLat;

    // The live DEM under the hovered coordinate, sampled on demand off the loaded 3D terrain
    // through the injected sampler; the read is synchronous, so the per-pixel scrub can call it
    // without batching. The analysis cells are shown to a viewer allowed the analysis: the
    // in-app studio reserves them for a viewer who holds the insights, while an embed exposes
    // them whenever the publisher enabled analysis (the same showAnalysis gate the bars use),
    // since an anonymous visitor holds no entitlement.
    const cursor = profileCursorReadout(hovered, sampleAt([lng, lat]), model, insights);

    // An empty value lets the readout hide a cell without a boolean prop per cell.
    return {
      aspect: cursor.aspect === null ? "" : words.profile.aspectName[cursor.aspect],
      distance: formatDistance(cursor.distanceMeters, unitFormat),
      elevation: formatElevation(cursor.elevationMeters, unitFormat),
      // The percent as the reader's language writes one: where the sign sits, and what
      // separates it from the figure, are the language's.
      progress: formatProportion(
        convertProportion(cursor.progressPercent, "percent", "ratio"),
        unitFormat,
      ),
      slope: cursor.slopeDegrees === null ? "" : formatSlope(cursor.slopeDegrees, unitFormat),
      slopeColor:
        cursor.slopeDegrees === null ? "transparent" : slopeRampColor(cursor.slopeDegrees),
      speed: formatSpeed(cursor.speedKmh, unitFormat),
      surface: cursor.surface === null ? "" : words.profile.surface[cursor.surface],
      // The grade reads as its scale's short code (T1 to T6 on the SAC hiking scale, S0 to S6
      // on the mountain-biking one): the notation the grade is published and talked about in,
      // and the same code the characteristics row this strip swaps with shows, so the cell
      // never changes vocabulary between the two.
      trailDifficulty:
        cursor.trailDifficulty === null
          ? ""
          : words.profile.trailDifficultyShort[cursor.trailDifficulty],
      waytype: cursor.waytype === null ? "" : words.profile.waytype[cursor.waytype],
    };
  }, [hovered, insights, model, sampleAt, words, unitFormat]);

  return readout !== null ? (
    <Readout data={readout} />
  ) : (
    <Summary characteristics={characteristics} unitFormat={unitFormat} />
  );
});
