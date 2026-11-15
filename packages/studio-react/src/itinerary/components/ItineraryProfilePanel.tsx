import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ActivitySlug } from "@mountaya/client";
import {
  applySegmentGroups,
  groupIdForSegment,
  segmentGeometries,
  segmentGroupOptionId,
  segmentIdsForOption,
} from "@mountaya/elements/data";
import { boundsOf, extractPoint } from "@mountaya/elements/geo";
import type { ElevationPoint } from "@mountaya/elements/profile";
import {
  activityForId,
  type ItinerarySegmentGroup,
  type ItinerarySurface,
  type ItineraryViewSource,
  profileMarkerIcon,
  type StudioToolContext,
  selectProfilePaceKmh,
  selectProfileSheetSnap,
} from "@mountaya/studio";
import { ProfileMarkerEngine } from "@mountaya/studio/engines";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useLiveAwareSegments } from "../../headless/hooks/useLiveAwareSegments.js";
import { useLiveAwareWaypoints } from "../../headless/hooks/useLiveAwareWaypoints.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useWaypointDetailsDialog } from "../../headless/hooks/useWaypointDetailsDialog.js";
import {
  useStudioActivities,
  useStudioActivityIconUrl,
  useStudioToolContext,
} from "../../headless/providers/studio.js";
import { useStudioEditorRoot } from "../../internal/providers/studioEditorRoot.js";
import { ItineraryAddSegmentButton } from "../../lists/components/ItineraryAddSegmentButton.js";
import { useCompactLayout } from "../../primitives/hooks/useCompactLayout.js";
import { type ActivityBadgeColors, activityBadgeOf } from "../../primitives/rules/activityBadge.js";
import { useItineraryPace } from "../hooks/useItineraryPace.js";
import { useOpenItineraryEditable } from "../hooks/useOpenItineraryEditable.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";
import { StudioItineraryProfile } from "./StudioItineraryProfile.js";

/**
 * NO_GROUPS is the empty group list an itinerary without groups (and every import
 * preview) reads. Hoisted so the store selector hands back one stable reference,
 * which is what lets the projection's no-groups short-circuit return the segment
 * array untouched instead of rebuilding it on every render.
 */
const NO_GROUPS: ItinerarySegmentGroup[] = [];

/**
 * ItineraryProfilePanelProps choose which parts of the docked profile render. The embed drives
 * them from its configuration to publish a subset of the profile; the in-app studio passes none,
 * so the full profile renders.
 */
export interface ItineraryProfilePanelProps {
  /**
   * Shrinks the profile to its characteristics row while a floating panel is open. A
   * height-aware host (the in-app studio and the embed) drives it from the resolved profile
   * visibility.
   *
   * @default false
   */
  collapsed?: boolean | undefined;
  /**
   * Whether the panel is drawn in an embed. The in-app studio renders the actions menu beside
   * the segment chooser; an embed renders none, since its download lives in a map control. It
   * also moves the analysis gate from the viewer's `profile-insights` entitlement to the
   * publisher's `showAnalysis`.
   *
   * @default false
   */
  embedded?: boolean | undefined;
  /**
   * One colour every band is painted in, in place of each segment's own, so the chart matches
   * an embed's single-colour map. Omitted, each band keeps its segment's colour.
   */
  segmentColor?: string | undefined;
  /**
   * Whether the analysis section (the surface and way-type bars) renders.
   *
   * @default true
   */
  showAnalysis?: boolean | undefined;
  /**
   * Whether the characteristics row renders.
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
   * Offers the reader their own travel pace, re-timing the profile's figures for their session
   * alone. The surfaces that publish an itinerary to somebody else (the embed and the share
   * view) pass it; the authenticated studio has a rate field per segment.
   *
   * @default false
   */
  showPaceControl?: boolean | undefined;
  /**
   * The snapshot the pace re-time is asked for. A preview that authenticates as the owner
   * passes `"published"`, so the reader's pace re-times the route a visitor is served rather
   * than the draft. Omitted, the credential decides, which is the published copy for a visitor.
   */
  surface?: ItinerarySurface | undefined;
}

/**
 * useProfileFollowMarker answers the profile's hover handler, which rests the map marker that
 * follows the pointer along the curve.
 *
 * The marker is written through `studio.itinerary.profileMarker.set`, fire-and-forget. It is
 * open to every viewer and works in a persisted and a preview (import) view alike: the marker
 * tool and the map's own marker know nothing of the view, and the import draft is surfaced
 * through the same source.
 *
 * @param activitySlug The slug of the itinerary's activity, whose glyph the marker's head
 * draws, or null where the catalog holds none for it.
 */
const useProfileFollowMarker = (
  activitySlug: ActivitySlug | null,
): ((point: ElevationPoint | null) => void) => {
  const { dispatch } = useStudioDispatch();
  const activityIconUrl = useStudioActivityIconUrl();
  const studioRootRef = useStudioEditorRoot();

  // The follow-marker's head in the activity badge's own colours, so the on-map pin and the
  // header badge read as one mark. The colours are those of the scheme the studio's root states,
  // read as a scrub enters the chart; the head itself is memoized on the slug, the resolver and the
  // pair, so the throttled hover dispatch reuses one icon object per scheme.
  const markerIconFor = useMemo(() => {
    const built = new Map<ActivityBadgeColors, ReturnType<typeof profileMarkerIcon>>();

    return (badge: ActivityBadgeColors): ReturnType<typeof profileMarkerIcon> => {
      const held = built.get(badge);
      if (held !== undefined) {
        return held;
      }

      const icon = profileMarkerIcon(activitySlug, activityIconUrl, badge);
      built.set(badge, icon);

      return icon;
    };
  }, [activityIconUrl, activitySlug]);

  // Write the map marker at a hovered point. The icon rides every write that places it: the map
  // applies it when it creates the marker, and a leave followed by a re-entry creates it again.
  //
  // The badge colours are read off the studio's root once as a scrub enters the chart, and held
  // until it leaves: a scrub writes once per throttle window, and a style read in every write
  // would put one on the pointer's path.
  const scrubBadgeRef = useRef<ActivityBadgeColors | null>(null);
  const writeMarker = useCallback(
    (point: ElevationPoint | null) => {
      if (point === null) {
        scrubBadgeRef.current = null;
      } else if (scrubBadgeRef.current === null) {
        scrubBadgeRef.current = activityBadgeOf(studioRootRef);
      }
      const badge = scrubBadgeRef.current;
      void dispatch("studio.itinerary.profileMarker.set", {
        icon: badge === null ? null : markerIconFor(badge),
        // The coordinate rides along on the sample, so placing the marker costs no second
        // walk of the geometry. Copied into a mutable pair because the tool's payload is one.
        lngLat: point ? [point.lngLat[0], point.lngLat[1]] : null,
      });
    },
    [dispatch, markerIconFor, studioRootRef],
  );

  // The latest write, for the listener below: a marker moved after the icon resolved is written
  // with the icon the panel has now.
  const writeMarkerRef = useRef(writeMarker);
  writeMarkerRef.current = writeMarker;

  // The scrub's throttle is the studio's engine, one for the panel's life. The panel hands it
  // every hover and writes the marker where the engine rests it.
  const [marker] = useState(() => new ProfileMarkerEngine());
  useEffect(() => {
    const release = marker.subscribe(() => writeMarkerRef.current(marker.getSnapshot()));

    return () => {
      // A panel that goes away is a leave: a marker with no chart under it would stay on the
      // map. It is made here because a parent's cleanup runs ahead of its children's, so the
      // leave the chart reports as it unmounts would find no listener. It drops a held hover
      // unwritten, and the release then ends the window.
      marker.hover(null);
      release();
    };
  }, [marker]);

  const onHover = useCallback(
    (point: ElevationPoint | null) => {
      marker.hover(point);
    },
    [marker],
  );

  return onHover;
};

/** What a press on the profile selects: a segment option of the chooser, or a waypoint mark. */
interface ProfileSelection {
  readonly onSegmentSelect: (optionId: string | null) => void;
  readonly onWaypointSelect: (waypointId: string) => void;
}

/**
 * useProfileSelection answers the handlers a press on the profile reaches: the segment
 * chooser's pick, which selects and frames, and a waypoint mark's, which opens the place and
 * frames it.
 *
 * @param source The itinerary the profile plots.
 * @param isPersisted Whether the view is the saved itinerary's. A preview drives no selection.
 */
const useProfileSelection = (
  source: ItineraryViewSource,
  isPersisted: boolean,
): ProfileSelection => {
  const { dispatch } = useStudioDispatch();
  const { open: openWaypointDetails } = useWaypointDetailsDialog();

  // The chooser dispatches both the selection and a map fit, so picking a segment
  // from the chart frames it on the map: the same two tools the sidenav's segment
  // row dispatches. A preview view has no persisted selection to drive.
  //
  // A collapsed group is picked as one option, but the selection it produces is
  // still a real segment: its FIRST member. The camera, in contrast, frames the
  // whole run, because the run is what the user just pointed at, so the group's
  // members' geometry is fitted directly rather than through the single-segment fit.
  //
  // The camera follows the selection's answer. A selection refused (another edit is armed)
  // moves nothing, and so does one that answers `held: false` for a segment: what the editor
  // shows does not hold it, so the map has no such line to frame. A cleared selection names no
  // entity and always answers `held: false`, so its fit of the whole itinerary follows `ok`.
  const selectAndFrame = useCallback(
    async (optionId: string | null): Promise<void> => {
      if (!isPersisted) {
        return;
      }

      if (optionId === null) {
        const cleared = await dispatch("studio.itinerary.segment.select", { segmentId: null });
        if (cleared.ok) {
          void dispatch("studio.map.fitBoundsToSegment", { segmentId: null });
        }

        return;
      }

      const memberIds = segmentIdsForOption(source.segments, optionId);
      const segmentId = memberIds[0] ?? optionId;
      const selected = await dispatch("studio.itinerary.segment.select", { segmentId });
      if (!selected.ok || !selected.data.held) {
        return;
      }

      if (memberIds.length <= 1) {
        void dispatch("studio.map.fitBoundsToSegment", { segmentId });

        return;
      }

      const members = source.segments.filter((segment) => memberIds.includes(segment.id));
      const bounds = boundsOf(segmentGeometries(members));
      if (bounds) {
        void dispatch("studio.map.fitBounds", { bounds });
      }
    },
    [dispatch, isPersisted, source.segments],
  );

  const onSegmentSelect = useCallback(
    (optionId: string | null) => {
      void selectAndFrame(optionId);
    },
    [selectAndFrame],
  );

  // Clicking a waypoint mark on the profile OPENS THE PLACE and frames it on the map.
  //
  // The dialog is the answer to what the click was asking: a mark on the elevation curve is a
  // waypoint at a distance, and the reader pointing at it wants to know what is there: the same
  // question the marker on the map answers, so it answers it the same way. It is open to every
  // viewer, and the dialog renders its read-only card where the capability set withholds
  // `editor`, so an embed's profile marks are as informative as an editor's.
  //
  // The camera still moves, because the dialog is a centred panel over a map the reader goes
  // back to: closing it leaves them looking at the place they asked about rather than wherever
  // they were before. Fly to the waypoint's point at a close zoom and reset the orientation to
  // north, so a tilted/rotated map snaps back to a clean top-down view centered on the point.
  // The waypoint's geometry arrives as a GeometryCollection of one Point, so extractPoint
  // flattens it; a waypoint without an extractable point (no location yet) frames nothing but
  // still opens: its services and its opening hours do not depend on having a coordinate.
  const onWaypointSelect = useCallback(
    (waypointId: string) => {
      // A mark names a waypoint of the chain it was drawn from, and the chain may have moved
      // since (a collaborator's write, another itinerary opened). An id the itinerary no
      // longer holds opens no dialog: it would resolve to no place.
      const waypoint = source.waypoints.find((candidate) => candidate.id === waypointId);
      if (waypoint === undefined) {
        return;
      }

      openWaypointDetails(waypointId);

      const point = extractPoint(waypoint.geojson);
      // A GeoJSON position is an unbounded number[], so destructure the first two
      // and guard: a degenerate point missing a coordinate frames nothing rather
      // than flying to an undefined center.
      const [lng, lat] = point?.coordinates ?? [];
      if (lng === undefined || lat === undefined) {
        return;
      }

      void dispatch("studio.map.fitBoundsOrFly", { point: [lng, lat], zoom: 15 });
      void dispatch("studio.map.resetNorth", {});
    },
    [dispatch, openWaypointDetails, source.waypoints],
  );

  return { onSegmentSelect, onWaypointSelect };
};

/**
 * ItineraryProfilePanel is the docked elevation profile of the itinerary in view: the chart, its
 * characteristics and its analysis, which the `profile-insights` entitlement gates.
 *
 * It reads the itinerary from the nearest {@link ItineraryViewProvider}, or from the studio's
 * active itinerary where none is mounted, and derives the series the chart plots, scoped to the
 * selection and with a live edit swapped in. What the profile drives goes through the tool bus:
 * a hover moves the map's follow-marker (`studio.itinerary.profileMarker.set`, throttled and
 * fire-and-forget), the segment chooser selects a segment and fits the map to it
 * (`studio.itinerary.segment.select`, `studio.map.fitBoundsToSegment`), and a waypoint mark's
 * click opens the place and frames it (`studio.map.fitBoundsOrFly`, `studio.map.resetNorth`).
 * The tooltip's terrain readout comes from the live map's DEM sampler.
 *
 * The follow-marker moves in a preview (import) view as in a persisted one: the import draft
 * reaches the panel through the same view. Selection is a persisted-editing concern, so a preview
 * drives none. The panel renders nothing with no itinerary in view, and the chart renders nothing
 * for a series that carries no elevation (2D geometry). Each section prop is forwarded to the
 * chart as given, so a caller (the embed) can publish a subset of sections; a mount that passes
 * none renders the full profile.
 */
export const ItineraryProfilePanel = ({
  collapsed = false,
  embedded = false,
  segmentColor,
  showAnalysis = true,
  showCharacteristics = true,
  showElevation = true,
  showPaceControl = false,
  surface,
}: ItineraryProfilePanelProps = {}) => {
  const { dispatch } = useStudioDispatch();
  // The live MapClient, for the DEM sampler below. The one thing this panel reads off the tool
  // context rather than off a seam of its own: sampling elevation needs the map that is drawing.
  const ctx = useStudioToolContext<StudioToolContext>();

  const unitFormat = useStudioUnits();

  // On a compact viewport the sheet's snap decides which sections render, replacing
  // the desktop's hover reveal, which a phone lacks. The snap only ever NARROWS what
  // the caller allowed: an embed whose publisher switched the analysis off keeps it
  // off at every snap.
  const compact = useCompactLayout();
  const snap = useUiStore(selectProfileSheetSnap);
  // While a run drives, the profile's segment chooser goes inert with the rest of the
  // workspace: its pick moves the selection AND the camera. The chart itself stays
  // hoverable, so the follow-marker keeps tracking what the run is working over.
  const agentDriving = useAgentDriving();

  const { mode, source } = useItineraryView();
  const isPersisted = mode === "persisted";

  // The reader's OWN travel rate for this itinerary, and the figures it produces.
  //
  // The rate lives on the UI store, keyed to the itinerary, so it never leaks onto the
  // next route and nothing persists it. The figures come from the server's travel-time
  // model rather than from a rescale here: the model is not linear in the flat pace between
  // its two clamps, so a client-side division answers a plausible-looking number that the
  // same model would not.
  const paceItineraryId = isPersisted ? source.id : null;
  const paceKmh = useUiStore(selectProfilePaceKmh(paceItineraryId));
  // Which state of the route the figures are for: a segment saved under the same id is another
  // route at the same rate, so its figures are asked again rather than kept.
  const paceRevision = useMemo(
    () => source.segments.map((segment) => `${segment.id}:${segment.revision}`).join(","),
    [source.segments],
  );
  const pace = useItineraryPace(
    showPaceControl ? paceItineraryId : null,
    paceKmh,
    surface,
    paceRevision,
  );

  const onPaceKmhChange = useCallback(
    (speedKmh: number | null) => {
      void dispatch("studio.itinerary.profile.pace.set", { speedKmh });
    },
    [dispatch],
  );

  // Resolve the itinerary's immutable activity id to its slug through the catalog.
  // The slug drives both the header's activity badge and the hover follow-marker's
  // head icon. The read goes through the studio's own client, so it carries the
  // mounting surface's credentials: the in-app studio its session, the embed its
  // publishable key, without which the anonymous cross-origin iframe's catalog read is
  // refused and the badge and marker lose their activity icon. Null
  // while the catalog loads or when the itinerary carries no activity, in which case the
  // badge is hidden and the marker falls back to a plain pin.
  const categories = useStudioActivities();
  const activitySlug = activityForId(categories, source.activity_id ?? "")?.slug ?? null;

  // The follow-marker is open to everyone; the entitlement gates only the enrichment-derived
  // rows and bars (surface, way type, slope), which is what `profile-insights` names: those
  // reflect the post-enrichment analysis the entitlement grants beyond the chart itself.
  const withInsights = useStudioEntitlement("profile-insights");

  // Selection is persisted-editing state, and the edit session says whether a curve is still
  // on its way. The selectors are narrow + useShallow so the panel re-renders on a selection
  // change or a live-segment write, not on every other store mutation.
  const { editedSegmentId, liveSegment, selection } = useUiStoreShallow((state) => ({
    editedSegmentId: state.segmentEditSession?.segmentId ?? null,
    liveSegment: state.segmentEditSession?.liveSegment ?? null,
    selection: state.selection,
  }));

  // The chain with what is live swapped in, by the one swap the header's totals and the segment
  // rows read: the in-flight edit over the persisted entry it reshapes, a segment being inserted
  // in the gap it is bound for, a from-scratch one at the tail, and a collaborator's live draft
  // while no local edit is open. A preview's chain takes the same swap, so a started-from
  // suggestion or an import draft live-follows its own directions drag.
  const liveSegments = useLiveAwareSegments(source.segments);
  // The waypoints as the open session's draft stands, so a mark follows a move and its undo live.
  const liveWaypoints = useLiveAwareWaypoints(source.waypoints, source.id ?? "");

  const selectedSegmentId = isPersisted && selection?.kind === "segment" ? selection.id : null;

  // The active itinerary's true owning org backs the actions menu's embed gate. The
  // render-model source carries no org id (it is a narrow subset shared with import
  // previews), so read it straight off the active itinerary in the store: in a
  // persisted view the source IS that itinerary, so its org is the right owner. A
  // preview view has no persisted itinerary, so the menu is not mounted and this is
  // unused.
  const organizationId = useUiStore((state) => state.activeItinerary?.organization_id ?? null);
  // Its author completes the owner the menu asks whether the reader may change the itinerary.
  const createdById = useUiStore((state) => state.activeItinerary?.created_by.id);

  // Whether the reader may edit the open itinerary, which is what the empty profile's add
  // affordance offers: a reader who may not gets the empty frame without it.
  const editable = useOpenItineraryEditable();

  // Whether the active itinerary currently has a publication, which is what puts Unpublish
  // in the actions menu. Read here for the same reason the org id above is: the render-model
  // source is the narrow subset shared with import previews and carries no status, so a menu
  // mounted from it alone would offer every other itinerary-level verb and silently drop the
  // one that withdraws the published copy, on the surface a reader is most likely to be
  // looking at.
  const published = useUiStore((state) => state.activeItinerary?.status === "published");

  // Segment groups are a persisted-itinerary concern, and (like the org id above)
  // the render-model source is the narrow subset an import preview shares, so they
  // are read straight off the active itinerary. A preview view has none, so the
  // projection below short-circuits and every consumer sees the raw chain.
  const groups = useUiStore((state) => state.activeItinerary?.groups ?? NO_GROUPS);

  // A group containing the segment currently under edit temporarily UN-collapses: while you
  // are reshaping one member you want to see that member, not the run it belongs to. The
  // group re-collapses the moment the edit commits.
  const activeGroups = useMemo(() => {
    if (editedSegmentId === null) {
      return groups;
    }

    const editedGroupId = groupIdForSegment(source.segments, editedSegmentId);

    return editedGroupId === null ? groups : groups.filter((group) => group.id !== editedGroupId);
  }, [editedSegmentId, groups, source.segments]);

  // The projected chain: each group collapsed into one synthetic segment carrying
  // its name, colour, and speed. It is the PERSISTED chain, hoisted above the chooser's
  // options, the segment count and the selected option, because a group must read as one
  // leg in each of them and in the plotted chain below, or the chart and the chooser disagree.
  // StudioItineraryProfile and SegmentSelect need no knowledge of groups at all: they
  // receive a chain, and this is that chain.
  const projected = useMemo(
    () => applySegmentGroups(source.segments, activeGroups),
    [activeGroups, source.segments],
  );

  // What the chooser shows as selected. The store's selection is always a REAL
  // segment id (widening it with a "group" kind would leak into the collaboration
  // signal payload, peer-selection rendering, and the map emphasis filter), so a
  // member selection is translated to its group's synthetic id HERE, at the panel
  // boundary, and nowhere else. A segment the projection left standing (ungrouped,
  // or in a group un-collapsed by an open edit) is its own option.
  const selectedOptionId = useMemo(() => {
    if (selectedSegmentId === null) {
      return null;
    }

    if (projected.some((entry) => entry.id === selectedSegmentId)) {
      return selectedSegmentId;
    }

    const groupId = groupIdForSegment(source.segments, selectedSegmentId);

    return groupId === null ? selectedSegmentId : segmentGroupOptionId(groupId);
  }, [projected, selectedSegmentId, source.segments]);

  // The plotted chain: the live-aware chain under the same group projection the chooser reads,
  // so a group is one band and an edit, an insert or a collaborator's draft shows where it
  // stands. The swap runs BEFORE the projection: a collapsed group is then built from its
  // members as they are live, and an inserted segment is placed against the real ids its
  // anchor names, which a collapsed chain no longer holds.
  const plotted = useMemo(
    () => applySegmentGroups(liveSegments, activeGroups),
    [activeGroups, liveSegments],
  );

  // A preview view has no selection scope, so its whole chain is plotted. A persisted view
  // plots the selected option alone, or the whole chain where none is selected.
  const segments = useMemo(
    () =>
      isPersisted && selectedOptionId !== null
        ? plotted.filter((segment) => segment.id === selectedOptionId)
        : plotted,
    [isPersisted, plotted, selectedOptionId],
  );

  const onHover = useProfileFollowMarker(activitySlug);
  const { onSegmentSelect, onWaypointSelect } = useProfileSelection(source, isPersisted);

  // The chooser lists the PROJECTED chain, so a group appears once under its own
  // name rather than once per member.
  const segmentOptions = useMemo(
    () => projected.map((segment) => ({ label: segment.name, value: segment.id })),
    [projected],
  );

  // The live DEM readout under the cursor: sampled synchronously off the loaded
  // 3D terrain. A getter over the live map client (read at call time) so the
  // sampler tracks the map mounting after the panel; null-safe when no map.
  const sampleAt = useCallback(
    (lngLat: [number, number]) => ctx.map?.sampleOverlayAt(lngLat) ?? null,
    [ctx],
  );

  // No itinerary in scope: a persisted view with no active itinerary collapses to
  // the empty view (null id, empty lists), the nothing-to-show case. A preview view
  // always carries an import projection, so it never hits this. StudioItineraryProfile
  // separately renders nothing for a 2D series.
  //
  // Read off `segments` (the LIVE chain) and not off `projected`, which is the PERSISTED
  // one. They differ in exactly one place: while the FIRST segment of a new itinerary is
  // being drawn there is nothing persisted yet, so `projected` is empty while `segments`
  // already carries the in-flight draft substituteLiveSegment appended. A bail on the
  // persisted chain would unmount the whole panel the moment drawing starts and keep it
  // unmounted until the edit commits, and only for the first segment, because from the
  // second onwards `projected` is non-empty.
  //
  // An itinerary that IS open and simply has no segments yet is not that case, and the two are
  // easy to confuse: a brand-new itinerary reads as "nothing to show" by exactly the same
  // measurements as no itinerary at all, so a panel leaving on those would leave the reader who
  // has just created one on a bare map with nowhere for the profile to appear. `openId`
  // separates them: a persisted view with a real id has an itinerary to draw FOR, and the
  // profile stays to say so.
  const openId = isPersisted ? source.id : null;
  if (segments.length === 0 && source.waypoints.length === 0 && openId === null) {
    return null;
  }

  // Nothing has been drawn for this itinerary yet, so the profile holds its frame and invites
  // the first points instead of rendering as a route with no elevation (which is a different
  // thing: a 2D itinerary that will never carry any still drops the panel, so the caller's
  // layout reclaims the height). Measured on the PERSISTED chain, because an open edit already
  // sets `pending` through the two reads beside it.
  const noSegmentsYet = openId !== null && projected.length === 0;

  return (
    <StudioItineraryProfile
      activitySlug={activitySlug}
      collapsed={compact ? snap === "peek" : collapsed}
      compact={compact}
      createdById={isPersisted ? createdById : undefined}
      embedded={embedded}
      // The add affordance the empty profile offers, and it is THE one from the segment list
      // rather than a lookalike: same menu, same engine choice, same ceiling and agent-run
      // tooltips. A reader looking at an itinerary with no segments is looking at two empty
      // surfaces, and both have to offer the same way out of it.
      //
      // Passed from here because the profile itself is pure (it reads no store and dispatches
      // nothing), and withheld on the embed, where a visitor has no segment to add, as from a
      // reader who may not edit the itinerary.
      emptyAction={embedded || !editable ? undefined : <ItineraryAddSegmentButton />}
      itineraryId={isPersisted ? source.id : null}
      locked={agentDriving}
      onHover={onHover}
      onPaceKmhChange={showPaceControl ? onPaceKmhChange : undefined}
      onSegmentSelect={onSegmentSelect}
      onWaypointSelect={onWaypointSelect}
      organizationId={isPersisted ? organizationId : null}
      paceKmh={paceKmh}
      paceSegments={pace?.bySegmentId ?? null}
      // An open geometry edit is the "not yet" case: the draft segment is seeded with a null
      // geojson and only carries 3D geometry once the first route comes back, so without this
      // the panel would mount and then immediately render nothing until the route landed:
      // the same disappearance, one guard further down.
      pending={liveSegment !== null || editedSegmentId !== null || noSegmentsYet}
      published={isPersisted && published}
      sampleAt={sampleAt}
      segmentColor={segmentColor}
      segmentCount={projected.length}
      segmentOptions={segmentOptions}
      segments={segments}
      selectedSegmentId={selectedOptionId}
      showAnalysis={showAnalysis && (!compact || snap === "full")}
      showCharacteristics={showCharacteristics}
      showElevation={showElevation && (!compact || snap !== "peek")}
      // On a compact viewport the rate field follows the chart: at `peek` the sheet is the
      // key figures over an almost-full map, and a labelled input there would cost the map
      // the height the snap exists to give it.
      showPaceControl={showPaceControl && (!compact || snap !== "peek")}
      unitFormat={unitFormat}
      waypoints={liveWaypoints}
      withInsights={withInsights}
    />
  );
};
