import { Box, Collapse, Group, Paper, Stack } from "@mantine/core";
import {
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ItinerarySegment, ItineraryWaypoint } from "@mountaya/elements/data";
import type { OverlayFeature } from "@mountaya/elements/editor";
import {
  type ElevationPoint,
  PROFILE_CHART_HEIGHT,
  PROFILE_PLOT_RIGHT_INSET,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import {
  ItineraryProfile as ProfileElement,
  type ProfileStatKey,
} from "@mountaya/elements-react/elements";
import type { RestActivitySlug } from "@mountaya/studio";

import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import type { SegmentOption } from "../../segments/components/SegmentSelect.js";
import { useProfileOverlay } from "../hooks/useProfileOverlay.js";
import { useProfileSeries } from "../hooks/useProfileSeries.js";
import type { PaceSegmentOverlay } from "../rules/profileModel.js";
import { showsFocus } from "../rules/shownFocus.js";
import { createProfileHover } from "../stores/profileHover.js";
import { PendingProfile } from "./PendingProfile.js";
import { ProfileAnalysisBars } from "./ProfileAnalysisBars.js";
import { ProfileHeaderControls } from "./ProfileHeaderControls.js";
import { ProfileHeaderFigures } from "./ProfileHeaderFigures.js";

/**
 * inertSample is the default DEM sampler: it resolves no live terrain readout, so
 * a StudioItineraryProfile rendered without a map (a test, or a preview before the
 * map mounts) falls back to the band-derived slope and the persisted elevation
 * point. The persisted adapter injects the live map's sampler in its place.
 */
const inertSample = (): OverlayFeature | null => null;

/**
 * NO_STATS drops the element's own figure strip. The header row above states the same
 * figures and more of them, and a second strip would grow the panel and put the docked
 * profile's camera fit out of true. Hoisted so the empty list keeps one identity.
 */
const NO_STATS: readonly ProfileStatKey[] = [];

/**
 * The chart behind a memo boundary. The hovered point is held outside the profile's own state,
 * in a `ProfileHover`, and read by the two parts that draw it: the header readout live, the
 * analysis bars deferred. So a scrub renders neither the profile nor anything else it mounts.
 * The profile still renders for its own reasons (the pointer entering its region, a prop that
 * moved), and behind the boundary the chart's props compare equal and it is skipped. Each part
 * the profile mounts memoizes the surfaces it mounts in its own module.
 */
const Chart = memo(ProfileElement);

/**
 * profileInsetStyle ends the chart where the analysis bars' strips end. The element draws
 * its curve edge to edge, and the bars leave the same room on the right, so a surface band
 * and the stretch of curve above it line up at both ends. The LEFT gutter is not here: the
 * element reserves it for its own axis labels, which is what the bars' caption column is
 * sized to match.
 */
const profileInsetStyle = {
  paddingInlineEnd: PROFILE_PLOT_RIGHT_INSET,
} satisfies CSSProperties;

/**
 * StudioItineraryProfileProps drive the presentational elevation chart. It is pure: it reads no
 * store, dispatches nothing and reads no tool context, so everything it draws and every report
 * it makes passes through these members.
 */
export interface StudioItineraryProfileProps {
  /** The activity whose badge the header draws, or null before the catalog resolves. */
  activitySlug: RestActivitySlug | null;
  /**
   * Shrinks the docked profile while a floating panel (layers, preferences) is open, so the
   * panel does not collide with the full-height profile. With characteristics shown the chart
   * and analysis bars collapse to leave the characteristics row; with characteristics off but
   * analysis on, only the analysis bars collapse; with neither it changes nothing. A
   * height-aware host drives it, and hides the whole profile when even the characteristics row
   * does not fit.
   *
   * @default false
   */
  collapsed?: boolean | undefined;
  /**
   * Switches the profile to its touch layout: the analysis bars stop hiding behind a hover the
   * device cannot perform, and the host's sheet snap decides whether they render instead.
   *
   * @default false
   */
  compact?: boolean | undefined;
  /**
   * The id of the user who created the itinerary, handed to the actions menu with
   * `organizationId` so it offers the items that change the itinerary only to a reader who may,
   * or undefined in a preview.
   */
  createdById?: string | undefined;
  /**
   * Whether the profile is drawn in a public embed. The in-app studio renders the actions menu
   * beside the segment chooser; an embed renders none, since its download lives in a map
   * control. In the studio the analysis bars need both `showAnalysis` and `withInsights`; in an
   * embed `showAnalysis`, the publisher's choice, decides alone, since an anonymous visitor
   * holds no entitlement.
   *
   * @default false
   */
  embedded?: boolean | undefined;
  /**
   * What the reader can DO from the empty profile: the add-segment affordance in the in-app
   * studio, nothing on the public embed.
   *
   * A slot rather than a control this component mounts, because the add affordance reads the
   * store and dispatches, and this component does neither. The owner that already holds the
   * bus passes it down, which is also what keeps it off the embed: a visitor has no segment to
   * add.
   */
  emptyAction?: ReactNode;
  /**
   * The itinerary the header's actions menu acts on, or null in a preview, where no saved
   * itinerary stands and no menu is mounted.
   */
  itineraryId: string | null;
  /**
   * Renders the profile's own controls inert while an agent run drives the workspace: the
   * segment chooser, whose pick moves the selection and the camera. The chart stays readable
   * and hoverable, so the reader watches what the run is doing. An embed hosts no agent and
   * never sets it.
   *
   * @default false
   */
  locked?: boolean | undefined;
  /**
   * Told the point under the cursor as it moves, and null as it leaves, so the owner can move a
   * map marker with it.
   */
  onHover: (point: ElevationPoint | null) => void;
  /**
   * Reports the reader's own pace, or `null` when they clear it and go back to the author's
   * figures. The pair is type-symmetric with {@link paceKmh}: a cleared pace is a report the
   * handler receives, as a pace is.
   */
  onPaceKmhChange?: ((paceKmh: number | null) => void) | undefined;
  /** Told the segment the reader picks in the chooser, or null for the whole chain. */
  onSegmentSelect: (segmentId: string | null) => void;
  /** Told the id of a waypoint mark the reader clicks, so the owner can frame it on the map. */
  onWaypointSelect: (waypointId: string) => void;
  /**
   * The id of the organization that owns the itinerary, handed to the actions menu so its
   * output gates run against the real owner, or null in a preview. It travels beside
   * {@link published} because the two fail alike: the menu renders no item it cannot answer
   * for, so a host that leaves one out loses an action with nothing to say it went.
   */
  organizationId: string | null;
  /**
   * The reader's OWN travel rate for this itinerary, in km/h on level ground, or null when they
   * are reading the author's. Controlled: the persisted adapter owns it, because setting it is
   * a tool-bus dispatch and this component dispatches nothing.
   */
  paceKmh?: number | null | undefined;
  /**
   * The itinerary re-timed at `paceKmh`, keyed by the segment's own id, or null while there is
   * no override or its answer has not arrived.
   *
   * It is overlaid onto the segments BEFORE anything is derived from them, so the header
   * duration, the per-segment figures and the hover strip's resolved-speed cell all follow
   * from one server answer. Joined by id rather than by position: the payload carries the ids
   * precisely so two calls cannot drift apart.
   */
  paceSegments?: ReadonlyMap<string, PaceSegmentOverlay> | null | undefined;
  /**
   * Keeps the panel MOUNTED while a segment's geometry is still being resolved, rather than
   * unmounting it as a route with no elevation.
   *
   * The two cases it separates look identical from inside this component and are opposites. A
   * 2D itinerary carries no elevation and never will, so the panel drops out entirely and the
   * host's layout reclaims the height. A segment under construction carries none YET: the
   * draft's geometry is null until the first route comes back. Set, the panel renders its frame
   * and its characteristics row (which fill in live as the route resolves) with a placeholder
   * where the curve goes.
   *
   * @default false
   */
  pending?: boolean | undefined;
  /**
   * Whether the itinerary has a publication, handed to the actions menu so its Unpublish item
   * appears here as it does on the sidenav row and the detail header.
   */
  published: boolean;
  /**
   * The live elevation reader the header readout enriches the hovered point from. Omitted, the
   * readout states what the segments carry, and the chart renders without a map.
   */
  sampleAt?: ((lngLat: [number, number]) => OverlayFeature | null) | undefined;
  /**
   * One colour every stretch of the curve is painted in, the embed's segment tint, matching
   * what its map paints. Omitted (the in-app studio and the share view), each stretch keeps its
   * own segment's colour.
   */
  segmentColor?: string | undefined;
  /** How many segments the itinerary holds, which gates the actions menu's outputs. */
  segmentCount: number;
  /** The segments the chooser offers. */
  segmentOptions: SegmentOption[];
  /**
   * The segments the chart plots, already scoped to the selection (one segment, or the whole
   * chain) and carrying any live edit in flight.
   */
  segments: ItinerarySegment[];
  /** The segment the chooser shows picked, or null for the whole chain. */
  selectedSegmentId: string | null;
  /**
   * Whether the analysis section (the way-type and surface bars) renders, for an embed that
   * publishes a subset of the profile.
   *
   * @default true
   */
  showAnalysis?: boolean | undefined;
  /**
   * Whether the first row renders: the activity badge, the key-figures strip (and the cursor
   * readout that swaps in on hover), the segment chooser and, in the studio, the actions menu.
   *
   * @default true
   */
  showCharacteristics?: boolean | undefined;
  /**
   * Whether the elevation chart renders.
   *
   * @default true
   */
  showElevation?: boolean | undefined;
  /**
   * Offers the pace control: a rate field a reader enters their own travel speed into,
   * re-timing the figures beside it for their session alone. It stays off the authenticated
   * studio, where an owner edits committed rates through the segment row's own control, and
   * two competing rate fields on one surface would be the wrong product.
   *
   * @default false
   */
  showPaceControl?: boolean | undefined;
  /** The units the figures and the readout are written in. */
  unitFormat: UnitFormatOptions;
  /** The waypoints marked along the curve. */
  waypoints: ItineraryWaypoint[];
  /**
   * Whether this viewer is shown the route's analysis: the surface and way-type bars, and the
   * slope, aspect, surface, way-type and trail-grade cells of the hovered point's readout.
   *
   * It carries the `profile-insights` entitlement: a host decides who holds it, and the
   * studio's own panel answers it with `useStudioEntitlement("profile-insights")`. In an embed
   * (`embedded`) it is not read, since the publisher's `showAnalysis` decides alone there.
   */
  withInsights: boolean;
}

/** What {@link useProfileReveal} answers: whether the bars are revealed, and the region's props. */
interface ProfileReveal {
  /** The handlers and the ref the profile region takes, as one spread. */
  readonly region: {
    readonly onBlur: (event: FocusEvent<HTMLDivElement>) => void;
    readonly onFocus: (event: FocusEvent<HTMLDivElement>) => void;
    readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
    readonly onMouseEnter: () => void;
    readonly onMouseLeave: () => void;
    readonly ref: RefObject<HTMLDivElement | null>;
  };
  /** Whether the pointer is over the region or a focus the browser shows is inside it. */
  readonly revealed: boolean;
}

/**
 * useProfileReveal holds what reveals the analysis bars, the profile's own framework state:
 * the pointer over the profile region (the chart, the bars, or the gap between them), or a
 * focus the browser shows inside it.
 *
 * @param collapsed Whether a panel-driven collapse is on, under which the region reads no focus.
 * @param hasElevation Whether the route carries elevation, which mounts the region.
 * @param showElevation Whether the chart is shown, which mounts it.
 */
const useProfileReveal = (
  collapsed: boolean,
  hasElevation: boolean,
  showElevation: boolean,
): ProfileReveal => {
  // Whether the cursor is anywhere over the profile region (the elevation chart, the
  // analysis bars, or the gap between them). The analysis bars are a hover detail
  // revealed off this: driving the reveal off the whole region rather than the chart
  // alone stops it from oscillating as the cursor crosses from the chart onto the bars
  // (the reveal grows the region downward, so the cursor never leaves it). Both the
  // embed and the in-app studio read it, so the bars reveal on hover on either surface.
  const [profileHovered, setProfileHovered] = useState(false);

  // Whether a focus the browser shows is inside the same region. The chart keeps a keyboard
  // path, and a reader on it has no pointer to hover with, so that focus reveals the bars as a
  // hover does. A pointer press focuses the chart too, and the browser shows no focus for it:
  // it reveals nothing, so the bars close once the pointer has left.
  const [profileFocused, setProfileFocused] = useState(false);

  // The profile region's enter/leave drives the analysis-bars reveal. Both fire
  // on the region wrapper that encloses the chart AND the bars, so a move from the chart
  // onto the bars stays "inside" the region and never collapses them, which keeps the
  // reveal from oscillating in the gap between the two. Stable identities so the wrapper
  // is not re-subscribed on the high-frequency hover re-renders.
  const onProfileEnter = useCallback(() => setProfileHovered(true), []);
  const onProfileLeave = useCallback(() => setProfileHovered(false), []);
  const onProfileFocus = useCallback((event: FocusEvent<HTMLDivElement>) => {
    setProfileFocused(showsFocus(event.target));
  }, []);
  // The browser shows a focus the pointer made from the first key on, and reports no focus event
  // for it, so a key pressed inside the region reads the focus again.
  const onProfileKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    setProfileFocused(showsFocus(event.currentTarget.ownerDocument.activeElement));
  }, []);
  const onProfileBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    // Focus that moves between two parts of the region has not left it.
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setProfileFocused(false);
    }
  }, []);

  // The region itself, asked what holds focus where no event says.
  const regionRef = useRef<HTMLDivElement>(null);

  // Three things unmount the chart, the bars or the whole region: a panel-driven collapse, a
  // route that carries no elevation, and a chart the caller hides. An element that unmounts
  // while it holds focus reports no blur. So each time one of the three changes and the profile
  // is not collapsed, the focus the region is held to have is read off the document again:
  // nothing in a part that was unmounted holds it, and a chart that stayed mounted still may.

  // biome-ignore lint/correctness/useExhaustiveDependencies: the two flags mount the region, they are not read
  useEffect(() => {
    if (collapsed) {
      return;
    }

    const region = regionRef.current;
    const focused = region?.ownerDocument.activeElement ?? null;
    setProfileFocused((region?.contains(focused) ?? false) && showsFocus(focused));
  }, [collapsed, hasElevation, showElevation]);

  return {
    region: {
      onBlur: onProfileBlur,
      onFocus: onProfileFocus,
      onKeyDown: onProfileKeyDown,
      onMouseEnter: onProfileEnter,
      onMouseLeave: onProfileLeave,
      ref: regionRef,
    },
    revealed: profileHovered || profileFocused,
  };
};

/**
 * StudioItineraryProfile is the presentational elevation chart: from the segments it is
 * handed it derives the route's geometry, a characteristics summary, the surface and
 * way-type bars, and the waypoint positions, then renders them around the published
 * `<ItineraryProfile>` element of `@mountaya/elements-react/elements`. The first row is one
 * non-wrapping line: the activity badge plus either the route's characteristics summary or,
 * while the chart is hovered, the hovered point's readout (CursorReadout swaps in for the
 * summary in place) on the left, the compact segment chooser plus the itinerary actions menu
 * on the right; picking a segment calls onSegmentSelect.
 *
 * The element owns the curve, the scrub and the cursor; everything the studio adds to it
 * (the header readout, the waypoint marks, the analysis bars) hangs off the one hover
 * it reports. Passing `onHover` is also what suppresses the element's own default of
 * driving the map directly, which is how the on-map follow-marker stays a tool-bus
 * dispatch rather than a second mutation surface. The waypoint marks are a CHILD of the
 * element rather than a layer beside it, so they place themselves against the scale the
 * curve was drawn with; their own hover scrubs the shared cursor, so hovering a mark
 * moves the readout to that waypoint instead of losing it.
 *
 * The surface and way-type rows and bars are gated to a viewer who holds the insights
 * (`withInsights`) because they reflect the post-enrichment analysis; a viewer who does not sees
 * the chart, the characteristics, and the waypoint markers. The hovered point is held outside
 * this component's state and read by the header readout live and by the bars deferred, so the
 * high-frequency scrub renders those two and never this body. It renders nothing when the route
 * carries no geometry.
 */
export const StudioItineraryProfile = ({
  activitySlug,
  collapsed = false,
  compact = false,
  createdById,
  emptyAction,
  embedded = false,
  itineraryId,
  locked = false,
  onHover,
  onPaceKmhChange,
  onSegmentSelect,
  onWaypointSelect,
  organizationId,
  paceKmh = null,
  paceSegments = null,
  pending = false,
  published,
  sampleAt = inertSample,
  segmentColor,
  segmentCount,
  segmentOptions,
  segments,
  selectedSegmentId,
  showAnalysis = true,
  showCharacteristics = true,
  showElevation = true,
  showPaceControl = false,
  unitFormat,
  waypoints,
  withInsights,
}: StudioItineraryProfileProps) => {
  // The hovered point as the element resolved it, held outside this component's state: the
  // header readout reads it live and the bars read it deferred, each for itself.
  // One object for the life of the mount, so handing it to a memoized part never renders it.
  const [hover] = useState(createProfileHover);

  const { characteristics, committedPaceKmh, model, waypointMarks } = useProfileSeries({
    paceSegments,
    segmentColor,
    segments,
    waypoints,
  });

  // The single hover entry point: it holds the point the element resolved (driving the header
  // readout and the bars' cursor line) and notifies the owner so it can place a map marker.
  // Both the element's own scrub and a waypoint mark's hover arrive here, because the mark
  // scrubs the element's cursor rather than opening a second one.
  const onScrub = useCallback(
    (point: ElevationPoint | null) => {
      hover.write(point);
      onHover(point);
    },
    [hover, onHover],
  );

  const marks = useProfileOverlay({
    embedded,
    itineraryId,
    onWaypointSelect,
    waypointMarks,
    waypoints,
  });

  // The reveal of the analysis bars: the pointer over the region, or a focus the browser shows
  // inside it.
  const reveal = useProfileReveal(collapsed, model.hasElevation, showElevation);

  // Whether this reader is shown the analysis, the readout's cells and the bars alike: the
  // in-app studio reserves it for a viewer who holds the insights, while an embed exposes it
  // whenever the publisher enabled analysis, since an anonymous visitor holds no entitlement.
  const insights = showAnalysis && (embedded || withInsights);

  if (!model.hasElevation) {
    // A route that will never carry elevation drops the panel, so the caller's layout
    // reclaims the height (see `hasElevation`). One that does not carry it YET keeps the
    // frame: the profile is a permanent part of the editor, and a panel that disappears the
    // moment the first segment is drawn (and comes back only on commit) reads as the
    // editor losing a feature rather than as data still arriving.
    if (!pending) {
      return null;
    }

    return (
      <PendingProfile
        activitySlug={activitySlug}
        characteristics={characteristics}
        emptyAction={emptyAction}
        // Nothing has been drawn yet. The two sub-states of this frame are not the same thing
        // and do not get the same treatment: with a line on the map there are live figures
        // arriving and a curve to wait for, and with no line there is neither.
        nothingDrawn={model.totalKm === 0}
        showCharacteristics={showCharacteristics}
        showElevation={showElevation}
        unitFormat={unitFormat}
      />
    );
  }

  // A panel-driven collapse, honored on both surfaces: a height-aware caller (the in-app
  // studio and the embed) sets `collapsed` when a floating panel would otherwise collide
  // with the docked profile. When active it shrinks the profile out of the panel's way:
  // the elevation chart collapses only when the characteristics row stays as the visible
  // summary; the analysis bars collapse whenever the panel is open. With neither
  // characteristics nor analysis shown nothing here collapses, so it is a no-op.
  const collapseActive = collapsed;
  const collapseElevation = collapseActive && showCharacteristics;
  // Whether the analysis section renders at all: the publisher's showAnalysis AND a
  // viewer allowed the enrichment (an embed visitor, or an in-app viewer with the insights) AND the
  // itinerary actually carries surface/way-type bands. The band check is what keeps an
  // unanalyzed itinerary from mounting an empty analysis section that the hover-reveal
  // would expand into a gap that never closes. Hoisted so the hover-region wrapper and
  // the bars both gate on one expression.
  const hasAnalysisBands = model.surfaceBands.length > 0 || model.waytypeBands.length > 0;
  const analysisShown = insights && hasAnalysisBands;
  // The analysis bars are a hover detail on both surfaces: they show only while the
  // cursor is over the profile region (the chart, the bars, or the gap between them) and
  // collapse on leave, reusing the same Collapse animation as the panel-open collapse; an
  // open floating panel (via collapseActive) also collapses them. The hover gate applies
  // only when there is an elevation chart to engage (showElevation): with the chart
  // hidden the bars are the only content, so they stay visible.
  // The analysis bars are a HOVER detail on a pointer device. A touch device has no
  // hover, so on a compact layout the caller's sheet snap has already decided whether
  // they render at all (showAnalysis above) and they stay open once shown: gating
  // them on a hover that never fires would leave them permanently unreachable.
  // Focus inside the region counts as the hover does, for a reader on the keyboard.
  const collapseAnalysis = collapseActive || (!compact && showElevation && !reveal.revealed);

  // The pace control needs a publisher who offered it, an itinerary to re-time, and a
  // way to report the rate. A surface that threads the flag but no handler would render
  // a field that silently does nothing, which is worse than not offering one.
  //
  // It also needs the CHART and the CHARACTERISTICS row, for two different reasons.
  //
  // The chart, because the rate is read against the curve: entering one re-times the
  // figures the curve is drawn from, and with no curve on screen the field is a number box
  // beside nothing that moves. `showElevation` is already narrowed by the caller for a
  // compact viewport, so on a phone the field follows the chart out of the `peek` snap
  // rather than sitting alone above a map.
  //
  // The characteristics row, because that row IS where it renders. The control belongs in
  // the profile's chrome beside the segment chooser rather than in a band of its own, and
  // with characteristics off there is no such row to sit in.
  const paceShown = showPaceControl && showElevation && showCharacteristics && itineraryId !== null;

  return (
    <Paper px="sm" py="xs" radius="sm" w="100%" withBorder>
      <Stack>
        {showCharacteristics ? (
          // The first row IS the characteristics: the activity badge plus the
          // key-figures summary (hover-swapped to the cursor readout) on the left, the
          // segment chooser plus (in the in-app studio only) the actions menu on the
          // right. With characteristics off the whole row drops so the panel never
          // carries an empty header band.
          <Group align="center" justify="space-between" wrap="nowrap">
            {/* flex + miw={0} let the stat strip shrink to whatever the row has left
                (its own ScrollArea then makes the overflow swipeable) rather than
                pushing the chooser off a narrow viewport. */}
            <Group align="center" flex={1} gap="sm" miw={0} wrap="nowrap">
              {/* The activity badge is decorative; below xs the row needs its width
                  for the stats, so it drops out there. */}
              {activitySlug ? (
                <Box visibleFrom="xs">
                  <ActivityIcon size="2.25rem" slug={activitySlug} />
                </Box>
              ) : null}
              <ProfileHeaderFigures
                characteristics={characteristics}
                hover={hover}
                insights={insights}
                model={model}
                sampleAt={sampleAt}
                unitFormat={unitFormat}
              />
            </Group>
            <ProfileHeaderControls
              committedPaceKmh={committedPaceKmh}
              createdById={createdById}
              embedded={embedded}
              itineraryId={itineraryId}
              locked={locked}
              onPaceKmhChange={onPaceKmhChange}
              onSegmentSelect={onSegmentSelect}
              organizationId={organizationId}
              paceKmh={paceKmh}
              paceShown={paceShown}
              published={published}
              segmentCount={segmentCount}
              segmentOptions={segmentOptions}
              selectedSegmentId={selectedSegmentId}
              unitFormat={unitFormat}
            />
          </Group>
        ) : null}

        {/* The profile's hover region wraps the elevation chart and the analysis bars as
            one. The bars reveal while the cursor is anywhere over this region and never
            oscillate as it crosses from the chart onto the bars (the reveal grows the
            region downward, so the cursor stays inside). Both surfaces attach the region
            hover, so the bars reveal on hover in the embed and the in-app studio alike. */}
        {showElevation || analysisShown ? (
          <Stack {...reveal.region}>
            {showElevation ? (
              // The chart animate-collapses when a floating panel opens and the
              // characteristics row is the kept summary; otherwise it stays expanded. The
              // height-aware caller drives this on both surfaces via `collapsed`.
              // keepMounted=false unmounts the chart once collapsed (after the exit
              // animation) so it does not sit hidden behind the open panel.
              <Collapse expanded={!collapseElevation} keepMounted={false}>
                {/* mantine:exempt (see profileInsetStyle): the right inset the bars leave
                    too, so the chart and the strips end on the same x. */}
                <Box style={profileInsetStyle}>
                  <Chart
                    // Sea level, not the route's own floor. The studio's profile is read
                    // beside an altitude range in the header, so the curve's height in the
                    // frame is information: a route that starts at 1,200 m should not draw
                    // identically to one that starts at 12 m.
                    anchor="sea-level"
                    axis
                    curveColors={model.curveColors}
                    // Always interactive. `locked` renders the studio's OWN controls inert
                    // during an agent run; disabling the element would kill the scrub, the
                    // map dot and the keyboard path, and watching the run is the reason
                    // the chart stays readable while everything around it is locked.
                    disabled={false}
                    height={PROFILE_CHART_HEIGHT}
                    onHover={onScrub}
                    // The element's own strip is dropped: the header row above states the
                    // same figures with more of them, and a second strip would grow the
                    // panel and put the camera fit out of true.
                    segments={model.chain}
                    stats={NO_STATS}
                    units={unitFormat}
                  >
                    {marks}
                  </Chart>
                </Box>
              </Collapse>
            ) : null}

            {analysisShown ? (
              // The two bars sit tighter to each other (xxs) than to the chart above
              // (the region's xs), so the way-type and surface rows read as one grouped
              // pair. In the in-app studio the bars are gated on the insights (post-enrichment
              // analysis); in an embed the publisher's with_profile_analysis flag
              // (showAnalysis) alone decides, since an anonymous visitor holds no entitlement.
              // The bars collapse unless the cursor is over the profile region (an
              // on-hover detail on both surfaces), and whenever a floating panel opens
              // (collapseActive) on either surface. keepMounted=false unmounts the bars
              // once collapsed so they do not sit hidden.
              <Collapse expanded={!collapseAnalysis} keepMounted={false}>
                <ProfileAnalysisBars hover={hover} model={model} />
              </Collapse>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Paper>
  );
};
