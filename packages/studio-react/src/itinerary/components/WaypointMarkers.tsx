import { Box, Tooltip, UnstyledButton } from "@mantine/core";
import { type CSSProperties, useMemo, useRef, useState } from "react";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import type { WaypointProjection } from "@mountaya/elements/profile";
import type { GlyphComponent } from "@mountaya/elements-react";
import { useProfilePlot } from "@mountaya/elements-react/elements";
import { resolveWaypointName, waypointDefaultNames } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { showsFocus } from "../rules/shownFocus.js";
import { WAYPOINT_FALLBACK_ICON, waypointGlyphTable } from "../rules/waypointGlyphs.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["waypointEditor"] as const;

/**
 * PROFILE_DOT_SIZE is the resting diameter in pixels of an on-curve profile dot: the
 * size both a waypoint marker and the cursor dot draw at when not expanded.
 */
export const PROFILE_DOT_SIZE = 8;

/**
 * PROFILE_DOT_EXPANDED_SIZE is the diameter in pixels a waypoint dot grows to on
 * hover, large enough to seat its glyph (the inner icon scales at 0.6× of this). A
 * starting value tuned visually by the caller.
 */
export const PROFILE_DOT_EXPANDED_SIZE = 24;

/**
 * ProfileDotProps drive the dot's visual. color is the fill; icon, when set, is
 * the glyph centered inside it (null/omitted renders a plain dot); size is the
 * diameter in pixels (PROFILE_DOT_SIZE when omitted).
 */
interface ProfileDotProps {
  color: string;
  icon?: GlyphComponent | null | undefined;
  size?: number | undefined;
}

/**
 * ProfileDot is the shared circular dot rendered on the elevation curve: a colored
 * disc with a white ring, optionally seating a centered glyph. Both the waypoint
 * markers and the hover cursor dot render it so the two read byte-identically. It
 * is position-agnostic (the parent places it through an absolutely-positioned
 * wrapper) and purely presentational (no store, no bus).
 */
export const ProfileDot = ({
  color,
  icon: GlyphComponent = null,
  size = PROFILE_DOT_SIZE,
}: ProfileDotProps) => {
  // The chart re-renders on every plot pointermove, so the dot's style is memoized on
  // its own inputs (the fill color + the diameter) to stay a stable reference across
  // those frames; it only rebuilds when this dot's color or size actually changes.
  const dotStyle = useMemo<CSSProperties>(
    () => ({
      alignItems: "center",
      backgroundColor: color,
      border: "1.5px solid #fff",
      borderRadius: "50%",
      boxShadow: "0 0 0 0.5px rgba(0, 0, 0, 0.2)",
      display: "flex",
      height: size,
      justifyContent: "center",
      width: size,
    }),
    [color, size],
  );

  return (
    // mantine:exempt (see dotStyle): the dot's diameter, white ring, and centering are
    // data/presentation geometry: the disc fills the data-derived `size` and the ring
    // + shadow are a pure presentation treatment Mantine has no token for.
    <Box style={dotStyle}>
      {GlyphComponent ? <GlyphComponent color="#fff" size={Math.round(size * 0.6)} /> : null}
    </Box>
  );
};

/**
 * WaypointMark is a waypoint's place on the distance axis, in meters from the route's start.
 * The elevation it sits at is not carried: the plot resolves that from the same series the
 * curve is drawn from, which is the only way a mark and the line under it cannot disagree.
 */
export type WaypointMark = Omit<WaypointProjection, "distanceKm"> & { distance: number };

/**
 * WaypointMarkersProps carry the projected positions, the waypoints (for each mark's color,
 * icon, and name), and the owner's frame-on-map callback. There is no distance domain and no
 * elevation ceiling: both come from the plot this renders inside, so a mark is placed against
 * the scale the curve was actually drawn with rather than against a copy of it kept in step by
 * hand. onWaypointSelect fires with the clicked mark's waypoint id so the owner can frame it
 * on the map through the bus; the hover routes through the plot's own cursor, so hovering a
 * mark moves the shared readout instead of opening a second one.
 */
export interface WaypointMarkersProps {
  marks: WaypointMark[];
  onWaypointSelect: (waypointId: string) => void;
  waypoints: ItineraryWaypoint[];
}

/**
 * columnStyle is the mark's hit column: it spans the plot's full height so a hover over the
 * dot or its drop line both register, and opts back into pointer events because the marks
 * layer it renders into is pointer-transparent. Only the horizontal position is per-mark, so
 * everything else is hoisted rather than rebuilt per mark per render.
 */
const columnStyle = {
  background: "transparent",
  border: 0,
  cursor: "pointer",
  insetBlockEnd: 0,
  insetBlockStart: 0,
  pointerEvents: "auto",
  position: "absolute",
  transform: "translateX(-50%)",
  width: "12px",
} as const;

/**
 * WaypointMarkers overlays the itinerary's waypoints on the elevation chart at each point the
 * route passes near them, so a doubling-back route shows a waypoint once per close pass. Each
 * mark renders as a small colored dot sitting on the elevation curve at the waypoint's
 * distance, with a thin vertical line dropping from the dot to the plot's baseline so the eye
 * reads its position against the axis.
 *
 * It is a CHILD of the elevation element rather than a layer beside it, and reads its geometry
 * from `useProfilePlot()`. That is what removes a whole class of bug: a dot's height taken from
 * a pixel conversion against a y-ceiling the chart is separately told about slides every mark
 * off the line it is supposed to sit on, on any disagreement between the two (a changed inset,
 * a different rounding). `curveAt` answers with the position the curve itself was drawn at, in
 * the percentages the plot is laid out in.
 *
 * Each mark is interactive: a full-height hit column at the mark's x catches a hover over the
 * dot or its drop line, which expands the dot to seat the waypoint's glyph, opens a tooltip
 * with the waypoint's name, and scrubs the profile's own cursor to that distance so the shared
 * readout follows the mark instead of losing it as the cursor leaves the plot; clicking it
 * frames the waypoint on the map through the owner's callback. The name tooltip is anchored to
 * the dot wrapper (not the full hit column) so it floats just above the circle on the curve
 * rather than above the whole column at the plot's top. An agent-created waypoint appears here
 * purely via the waypoints array. Renders nothing when there is nothing to place.
 *
 * A mark draws its position and its NAME, and nothing else the place declares. Services
 * stacked as badges above the dot and a cut-off as a chip at the foot of the column cannot
 * hold on a chart this size: a place can declare many services, several places sit within a
 * few percent of each other, and the two rows would turn the top and the bottom of the plot
 * into bands of chrome over the curve they annotate. This is an ELEVATION profile: the line,
 * where the places are on it, and which one you are pointing at.
 *
 * What a place declares is read where it can be read properly: the waypoint's own details
 * card, which this mark opens on click. `<ItineraryProfileAmenities>` publishes the badge
 * treatment for a consumer composing a taller chart; this surface simply does not mount it.
 *
 * The accessible name follows the same line. A mark is a single button and its `aria-label`
 * replaces its contents wholesale, so it says exactly what the tooltip beside it says (the
 * waypoint's name) rather than reciting facts the chart does not draw.
 */
export const WaypointMarkers = ({ marks, onWaypointSelect, waypoints }: WaypointMarkersProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const iconNames = words.waypointEditor.iconName;
  const { curveAt, scrubTo } = useProfilePlot();
  // The hovered mark's key (waypoint id + distance, so a doubling-back route's two passes
  // hover independently); null when no mark is hovered. Drives both the dot expand and the
  // tooltip so the two stay in lockstep.
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  // The key of the mark a focus the browser shows has disclosed; null when none has. Its blur
  // clears the profile's cursor, which a pointer clears by leaving the curve.
  const focusDisclosedKey = useRef<string | null>(null);

  // The name each waypoint shows when it carries none of its own, counted in one pass over the
  // list, so a hover, which rebuilds the marks, walks the list no more.
  const defaultNames = useMemo(
    () => waypointDefaultNames(waypoints, iconNames),
    [iconNames, waypoints],
  );

  // The marks depend only on the data, the plot, and the hovered key (never on the cursor's
  // live distance), so memoizing the rendered array keeps a scrub, which re-renders the
  // parent, from rebuilding every mark's positioned nodes. The plot's identity is stable
  // across a scrub for exactly this reason.
  const renderedMarks = useMemo(() => {
    // Index the waypoints by id, keeping each one's position so a mark can resolve the same
    // icon-derived default name the sidenav shows (the occurrence number reads this order).
    const byId = new Map(waypoints.map((waypoint, index) => [waypoint.id, { index, waypoint }]));

    return marks.map((mark) => {
      // A mark the curve has no sample under has no point on the line to sit on, so it is
      // dropped rather than pinned to the baseline, which would claim an elevation of zero.
      const at = curveAt(mark.distance);
      if (at === null) {
        return null;
      }

      const entry = byId.get(mark.waypointId);
      const waypoint = entry?.waypoint;
      const color = waypoint?.color ?? DEFAULT_WAYPOINT_COLOR;
      // The display name falls back to the icon-derived positional label ("Point #2") when the
      // waypoint carries no user-set name, matching the sidenav row, so a one-tap-created
      // (unnamed) waypoint still names itself on the profile.
      const name = entry
        ? resolveWaypointName(entry.waypoint.name, defaultNames[entry.index] ?? "")
        : "";
      const Glyph = waypointGlyphTable[waypoint?.icon ?? WAYPOINT_FALLBACK_ICON];
      const key = `${mark.waypointId}-${mark.distance}`;
      const isHovered = hoveredKey === key;
      const disclose = () => {
        setHoveredKey(key);
        scrubTo(mark.distance);
      };
      const conceal = () => setHoveredKey((current) => (current === key ? null : current));
      const blur = () => {
        conceal();
        if (focusDisclosedKey.current === key) {
          focusDisclosedKey.current = null;
          scrubTo(null);
        }
      };

      return (
        /* mantine:exempt (see columnStyle): the hit column is positioned by data-derived
            geometry, `insetInlineStart` being the mark's own place on the plot's x-scale. */
        <UnstyledButton
          aria-label={name}
          key={key}
          // The enter both flags this mark hovered (the dot expand + name tooltip) and moves
          // the profile's own cursor to its distance, so the readout, the chart's cursor line
          // and the map's follow-marker all follow the mark. The leave only clears the local
          // hovered key: the plot re-scrubs when the cursor returns to the curve and clears on
          // a real exit, so leaving the cursor alone here avoids a flicker between the two. A
          // focus the browser shows discloses the same to the keyboard and its blur clears the
          // cursor, since a keyboard has no exit from the curve. A focus a pointer press leaves
          // discloses nothing, so the press holds nothing open once it has left.
          onBlur={blur}
          onClick={() => onWaypointSelect(mark.waypointId)}
          onFocus={(event) => {
            if (showsFocus(event.currentTarget)) {
              focusDisclosedKey.current = key;
              disclose();
            }
          }}
          onMouseEnter={disclose}
          onMouseLeave={conceal}
          style={{ ...columnStyle, insetInlineStart: `${at.x}%` }}
        >
          {/* mantine:exempt: the drop line is positioned by data-derived geometry relative to
              the hit column, which spans the plot: it starts at the dot's own height and falls
              to the baseline, both as percentages of the same box the curve is drawn in. */}
          <div
            style={{
              backgroundColor: color,
              insetBlockEnd: 0,
              insetBlockStart: `${at.y}%`,
              insetInlineStart: "50%",
              opacity: 0.55,
              position: "absolute",
              transform: "translateX(-50%)",
              width: "2px",
            }}
          />
          {/* The name tooltip wraps only the dot wrapper so it floats just above the circle on
              the curve, not above the full-height hit column. It stays driven by the controlled
              hover key so the dot expand and the tooltip open in lockstep. */}
          <Tooltip label={name} opened={isHovered && Boolean(name)} position="top" withinPortal>
            {/* mantine:exempt: the dot wrapper is positioned by data-derived geometry relative
                to the hit column, centered on the curve's own point. */}
            <Box
              style={{
                insetBlockStart: `${at.y}%`,
                insetInlineStart: "50%",
                position: "absolute",
                transform: "translate(-50%, -50%)",
              }}
            >
              <ProfileDot
                color={color}
                icon={isHovered ? Glyph : null}
                size={isHovered ? PROFILE_DOT_EXPANDED_SIZE : PROFILE_DOT_SIZE}
              />
            </Box>
          </Tooltip>
        </UnstyledButton>
      );
    });
  }, [curveAt, defaultNames, hoveredKey, marks, onWaypointSelect, scrubTo, waypoints]);

  if (marks.length === 0) {
    return null;
  }

  return <>{renderedMarks}</>;
};
