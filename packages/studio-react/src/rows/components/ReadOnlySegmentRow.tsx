import { Group } from "@mantine/core";
import { memo, useCallback, useEffect, useRef } from "react";

import { useMapHoveredRow } from "../../headless/hooks/useMapHoveredRow.js";
import { useStudioDispatchUnsafe } from "../../headless/hooks/useStudioDispatchUnsafe.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SegmentColorCircle } from "../../segments/components/SegmentColorCircle.js";
import { SegmentRowBody, type SegmentRowPosture, type SegmentRowRename } from "./SegmentRowBody.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

/**
 * readonlyPosture, inertGesture and inertRename satisfy the editable row's contract with a row
 * that has no editable state at all: under the readonly posture the body renders plain content,
 * so neither gesture and no field is ever reached. Module constants rather than inline literals
 * so the memoised body receives the same references on every render and its boundary holds.
 */
const readonlyPosture: SegmentRowPosture = { kind: "readonly" };
const inertGesture = () => {};
const inertRename: SegmentRowRename = {
  ariaLabel: "",
  errorMessage: "",
  onBlur: inertGesture,
  onChange: inertGesture,
  onKeyDown: inertGesture,
  value: "",
};

/**
 * ReadOnlySegmentRowProps carry the row's resolved content and what its hover emphasises.
 *
 * `ascent` and `distance` arrive FORMATTED, the way every row in this family takes them: the
 * unit system and the number's locale are the host's, and a second formatting path here would
 * be a second answer to the same question.
 *
 * `itineraryId` scopes the hover emphasis alone: `emphasis.set` is a view verb a read-only
 * surface does grant, so hovering the row still focuses its segment on the map.
 * `emphasisSegmentIds` is present only when the row stands for SEVERAL chain entries (a
 * collapsed group), and names the real ids the hover lights up, because the row's own id is
 * then synthetic and matches no feature on the map.
 */
export interface ReadOnlySegmentRowProps {
  readonly ascent: string;
  readonly color?: string | null | undefined;
  readonly distance: string;
  readonly emphasisSegmentIds?: readonly string[] | undefined;
  readonly itineraryId: string;
  readonly name: string;
  readonly segmentId: string;
}

/**
 * ReadOnlySegmentRow is the segment row a surface with no editor capability renders: the colour
 * swatch, the name, and the distance/ascent line, with every mutating affordance withheld.
 *
 * There is no rename, no geometry edit, no speed control, no menu, no collaboration lock and no
 * agent badge: a visitor holds none of those verbs, and the bus would deny each one.
 *
 * It is a component of its own rather than a variant of the editable row because the name
 * column is very nearly all the two share. The editable row exists to hold the double-click
 * rename and its deferred single-click begin-edit, the lock and drive postures, the speed and
 * engine popovers, and the chain menu, none of which have a read-only counterpart to branch
 * on. Folding the two into one would save one file and cost every one of those code paths a
 * union read that only ever means "not here".
 *
 * Hovering still emphasises the segment on the map, because reading and navigating an itinerary is
 * not an editing act. A row removed while it is hovered hands the emphasis back to the itinerary
 * as it unmounts, as its leave does.
 */
export const ReadOnlySegmentRow = memo(function ReadOnlySegmentRow({
  ascent,
  color = null,
  distance,
  emphasisSegmentIds,
  itineraryId,
  name,
  segmentId,
}: ReadOnlySegmentRowProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatchUnsafe();

  // The other half of the row/geometry hover pair: the row lights and scrolls into view while
  // the pointer is over this segment's line on the map, the mirror of the emphasis its own
  // hover puts on that line.
  const { hovered: mapHovered, rowRef } = useMapHoveredRow("segment", segmentId);

  // A row standing for a whole collapsed group carries its members' real ids: the row's own id
  // is then the group's synthetic one, which matches no map feature, so emphasising it would
  // dim the entire itinerary instead of lighting the run.
  // Whether the emphasis on the map is this row's: taken by its hover, given back by its leave.
  const emphasised = useRef(false);

  const onMouseEnter = useCallback(() => {
    emphasised.current = true;
    void dispatch(
      "studio.itinerary.emphasis.set",
      emphasisSegmentIds
        ? { ids: [...emphasisSegmentIds], mode: "segments" }
        : { id: segmentId, mode: "segment" },
    );
  }, [dispatch, emphasisSegmentIds, segmentId]);

  const onMouseLeave = useCallback(() => {
    emphasised.current = false;
    void dispatch("studio.itinerary.emphasis.set", { id: itineraryId, mode: "itinerary" });
  }, [dispatch, itineraryId]);

  // React fires no mouseleave for a row it unmounts under the pointer, so a row removed while
  // hovered would leave the map on its segment. The leave is read through a ref: the effect is
  // about the unmount, and never runs for an itinerary or a dispatch that changes under it.
  const leave = useRef(onMouseLeave);
  leave.current = onMouseLeave;
  useEffect(
    () => () => {
      if (emphasised.current) {
        leave.current();
      }
    },
    [],
  );

  return (
    <Group
      align="center"
      // data-map-hovered takes the row's hover highlight (painted by the list section's CSS on
      // the padded row) while the pointer is over this segment's line ON THE MAP, so the two
      // surfaces answer each other; data-readonly drops the row's pointer cursor for good, this
      // row not being a click target at all.
      data-map-hovered={mapHovered || undefined}
      data-readonly
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      ref={rowRef}
    >
      <SegmentColorCircle
        color={color}
        disabled
        label={words.segments.recolor}
        onRecolor={inertGesture}
      />

      <SegmentRowBody
        ascent={ascent}
        distance={distance}
        name={name}
        onEditGeometry={inertGesture}
        onStartRename={inertGesture}
        posture={readonlyPosture}
        reasonMessage={null}
        rename={inertRename}
      />
    </Group>
  );
});
