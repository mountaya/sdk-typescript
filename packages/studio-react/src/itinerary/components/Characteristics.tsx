import {
  formatAltitudeRange,
  formatDistance,
  formatDuration,
  formatElevation,
  formatSlope,
  type ProfileCharacteristics,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Stat } from "./ProfileStat.js";
import { ProfileStatStrip } from "./ProfileStatStrip.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/**
 * CharacteristicsProps carry the summary metrics and the resolved unit-format
 * options the labels render in. The summary is scoped to the selected segment, or
 * aggregated across the whole itinerary, by the panel before it reaches here.
 */
interface CharacteristicsProps {
  characteristics: ProfileCharacteristics;
  unitFormat: UnitFormatOptions;
}

/**
 * Characteristics is the metrics strip above the elevation chart: distance,
 * duration, altitude min/max, total ascent + descent, the slope range, and the
 * trail-difficulty range, each captioned by a small glyph and rendered in the
 * viewer's units. The duration is the summed segment estimate; the slope range pairs
 * the steepest descending and ascending gradients with the formatSlope unit (degrees
 * or percent); the difficulty range spans the easiest and hardest graded stretch.
 * Every stat hides itself when its metric is absent, so the row shows only what the
 * selection actually carries. The values are derived upstream (the same stored
 * metrics the segment rows read), so the strip never recomputes geometry.
 *
 * Every stat here describes the ROUTE. `stopDuration` (the time planned at the waypoints)
 * is deliberately not among them: it is a property of the places along the way rather than
 * of the line, and a second duration beside the moving one would read as a correction to
 * it. It is still summed on `ProfileCharacteristics` for a consumer who wants it, and each
 * waypoint carries its own stop and cut-off on its details card, where the place is the
 * subject.
 *
 * The one-row layout (and the swipe that reaches the overflow on a narrow
 * viewport) lives in the shared {@link ProfileStatStrip}, so this strip and the
 * hover readout that replaces it cannot drift.
 */
export const Characteristics = ({ characteristics, unitFormat }: CharacteristicsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const slopeRange =
    characteristics.slopeMin === null && characteristics.slopeMax === null
      ? ""
      : `${formatSlope(characteristics.slopeMin, unitFormat)} – ${formatSlope(characteristics.slopeMax, unitFormat)}`;

  // The difficulty grades render as their scale's short code (T1–T6 on the SAC
  // hiking scale, S0–S6 on the mountain-biking one) so the cell stays as narrow
  // as the numeric ones beside it and the strip keeps to one row; the hover
  // readout this strip swaps with reads the same code, so the metric never
  // changes vocabulary between the two. A route graded at one level collapses
  // to a single code rather than repeating it on both sides of the dash. Both
  // bounds are null together (the summary skips unclassified stretches), so a
  // route with no graded ground yields an empty value and the cell hides itself.
  const { trailDifficultyMax, trailDifficultyMin } = characteristics;
  const trailDifficultyRange =
    trailDifficultyMin === null || trailDifficultyMax === null
      ? ""
      : trailDifficultyMin === trailDifficultyMax
        ? words.profile.trailDifficultyShort[trailDifficultyMax]
        : `${words.profile.trailDifficultyShort[trailDifficultyMin]} – ${words.profile.trailDifficultyShort[trailDifficultyMax]}`;

  // "at least", because the sum skipped a segment that carries no duration. Prefixed
  // rather than worded, so the strip stays one line at any width and in any language.
  const formattedDuration = formatDuration(characteristics.duration, unitFormat);
  const durationValue =
    characteristics.durationPartial && formattedDuration !== ""
      ? `≥ ${formattedDuration}`
      : formattedDuration;

  return (
    <ProfileStatStrip>
      <Stat
        glyph="datum-distance"
        label={words.profile.distance}
        value={formatDistance(characteristics.distance, unitFormat)}
      />
      {/* A duration summed over only SOME of the segments is a lower bound, not the
          route's time, so it says so rather than presenting a partial sum as complete.
          A ski tour of three segments whose last leg alone carries a duration would
          otherwise read "3h 24min" for 56 km. */}
      <Stat
        glyph="datum-duration"
        label={
          characteristics.durationPartial ? words.profile.durationPartial : words.profile.duration
        }
        value={durationValue}
      />
      <Stat
        glyph="datum-elevation"
        label={words.profile.altitude}
        value={formatAltitudeRange(
          characteristics.altitudeMin,
          characteristics.altitudeMax,
          unitFormat,
        )}
      />
      <Stat
        glyph="ascent"
        label={words.profile.ascent}
        value={formatElevation(characteristics.ascent, unitFormat)}
      />
      <Stat
        glyph="descent"
        label={words.profile.descent}
        value={formatElevation(characteristics.descent, unitFormat)}
      />
      <Stat glyph="datum-slope" label={words.profile.slope} value={slopeRange} />
      {/* Difficulty gets the ascending level bars: a graded scale, not a shape or a
          rate, and activity-neutral so the same glyph reads for a hike and a ride. */}
      <Stat
        glyph="datum-difficulty"
        label={words.profile.trailDifficultyLabel}
        value={trailDifficultyRange}
      />
    </ProfileStatStrip>
  );
};
