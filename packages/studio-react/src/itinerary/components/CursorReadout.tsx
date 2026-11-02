import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import type { CursorReadoutData } from "../rules/cursorReadoutData.js";
import { Stat } from "./ProfileStat.js";
import { ProfileStatStrip } from "./ProfileStatStrip.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/**
 * CursorReadoutProps carry the fully-resolved readout for the hovered point. Every
 * field is the display string the panel already formatted in the viewer's units and
 * language, so this strip stays presentational and does no formatting itself.
 */
export interface CursorReadoutProps {
  data: CursorReadoutData;
}

/**
 * CursorReadout is the metrics strip the panel swaps into the header while the chart
 * is hovered: it morphs the route summary into the hovered point's readout, rendered
 * in the same stat-cell style as Characteristics. Progress pairs the cursor's
 * distance along the track with its percentage and always renders; the altitude,
 * slope, speed, aspect, way-type, surface, and difficulty cells each hide themselves
 * when their value is empty (a viewer without the `profile-insights` entitlement, or a
 * stretch that is unanalyzed or unclassified), so the strip shows only what the cursor
 * actually carries. The slope cell carries the slope-tint dot.
 *
 * It renders in the shared {@link ProfileStatStrip}, the same one-row frame
 * Characteristics uses, so swapping between the two never changes the header's
 * height.
 */
export const CursorReadout = ({ data }: CursorReadoutProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <ProfileStatStrip>
      <Stat
        glyph="datum-distance"
        label={words.profile.progress}
        value={`${data.distance} (${data.progress})`}
      />
      <Stat glyph="datum-elevation" label={words.profile.altitude} value={data.elevation} />
      <Stat
        color={data.slopeColor}
        glyph="datum-slope"
        label={words.profile.slope}
        value={data.slope}
      />
      <Stat glyph="datum-speed" label={words.profile.speed} value={data.speed} />
      <Stat glyph="datum-aspect" label={words.profile.aspect} value={data.aspect} />
      {/* Way type gets a road rather than the route glyph: that one already stands for
          the itinerary entity AND the routing engine across the studio, so a third
          meaning here would make the cell unreadable at 16px. The road's silhouette
          pairs with the layered stack beside it: the way, then what it is made of. */}
      <Stat glyph="datum-waytype" label={words.profile.waytypeLabel} value={data.waytype} />
      <Stat glyph="datum-surface" label={words.profile.surfaceLabel} value={data.surface} />
      {/* Difficulty closes the strip, as it closes the characteristics row this one
          swaps with, so the eye finds the grade in the same place either way. */}
      <Stat
        glyph="datum-difficulty"
        label={words.profile.trailDifficultyLabel}
        value={data.trailDifficulty}
      />
    </ProfileStatStrip>
  );
};
