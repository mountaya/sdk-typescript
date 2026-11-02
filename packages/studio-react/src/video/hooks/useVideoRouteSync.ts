import { useEffect } from "react";

import { itineraryToRouteGeometry, type ProfileSource } from "@mountaya/elements/camera";
import { segmentsForSelection } from "@mountaya/elements/data";
import { buildElevationPoints, buildInfoBands } from "@mountaya/elements/profile";
import { activityForId, videoRouteSpans } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioActivities, useStudioActivityIconUrl } from "../../headless/providers/studio.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/**
 * useVideoRouteSync feeds the open video export wizard its route, the plan-independent
 * profile source the live overlay samples per frame, AND the resolved activity glyph
 * URL the moving focus marker masks. The wizard is opened from an itinerary list row,
 * which is not necessarily the studio's active itinerary, so none of the route, the
 * analysis, nor the activity can be read off the editor state;
 * instead this hook fetches the exported itinerary's detail by id (the same read the
 * sidenav rows use, so it shares the cache and the
 * credential), flattens it to a RouteGeometry (narrowed to the wizard's segment when one
 * is set), derives the profile source from the SAME selected segments, and dispatches
 * both through studio.video.route.set on the bus. The route.set tool stores the route
 * + source and regenerates the preset plan from the route, which is what makes the
 * preview fly, the Cinematic/Drone radio land, and the profile overlay read real data.
 *
 * The profile source is built on the same cumulative-km axis the route is flattened
 * on: surface/way-type/slope bands via buildInfoBands, the elevation series via
 * buildElevationPoints, and the per-segment name+speed spans via the studio's
 * videoRouteSpans, all over the one selection, so honoring the segmentId filter the
 * route honors keeps every channel aligned to the same km origin (a single-segment
 * flight starts every channel at km 0). It runs only while a wizard is open and the
 * detail has loaded; the query is disabled when there is no itinerary id, so a wizard
 * opened without one simply never dispatches. Mounted in the wizard so it lives exactly
 * as long as the wizard does.
 */
export const useVideoRouteSync = (): void => {
  const { dispatch } = useStudioDispatch();
  const { itineraryId, segmentId } = useUiStoreShallow((state) => ({
    itineraryId: state.videoExport?.itineraryId ?? null,
    segmentId: state.videoExport?.segmentId ?? null,
  }));

  // Without an itinerary there is nothing to fetch, so the query stays disabled and no
  // route lands.
  //
  // The PUBLISHED surface: a recording is a published artifact, so the flight, the
  // profile source, and the tiles must all describe the itinerary a share link or an
  // embed serves, not the editor's work in progress. Absence spells the draft, so the
  // surface is asked for explicitly. A never-published itinerary reads nothing here, and
  // the wizard shell shows the publish panel instead of a preview.
  const { data } = useStudioItinerary(itineraryId ?? undefined, "published");

  // Resolve the itinerary's immutable activity_id to its silhouette URL (the same
  // activityForId + host resolver path the elevation panel's follow-marker uses), so
  // the moving focus dot masks the activity glyph. Null while the catalog loads or when
  // the itinerary carries no activity (a plain disc). Computed in render (a pure lookup),
  // so the effect re-fires and re-dispatches once the glyph resolves.
  const categories = useStudioActivities();
  const activityIconUrl = useStudioActivityIconUrl();
  const activity = data ? activityForId(categories, data.activity_id ?? "") : null;
  const activityGlyphUrl = (activity ? activityIconUrl(activity.slug) : null) ?? null;

  useEffect(() => {
    // Only feed the route once the wizard is open and its detail has loaded; the
    // route-set tool no-ops against a closed wizard anyway, but skipping the
    // dispatch keeps it from firing a null route over the seeded plan on open.
    if (!itineraryId || !data) {
      return;
    }

    const route = itineraryToRouteGeometry(data, segmentId);
    // No usable route means no flight and nothing to overlay; clear the source AND the
    // marker glyph so a stale analysis or glyph never rides an empty plan.
    if (!route) {
      void dispatch("studio.video.route.set", {
        activityGlyphUrl: null,
        profileSource: null,
        route: null,
      });

      return;
    }

    // The analysis is derived from the SAME selected segments the route flattens, so
    // every channel shares the route's km origin and the segmentId filter is honored
    // identically. The bands + elevation come from the shared core builders, and the
    // per-segment spans from the studio's rule over the same selection.
    const segments = segmentsForSelection(data, segmentId);
    const profileSource: ProfileSource = {
      elevationPoints: buildElevationPoints(segments),
      segmentSpans: videoRouteSpans(data, segmentId),
      slopeBands: buildInfoBands(segments, (segment) => segment.slope_info),
      surfaceBands: buildInfoBands(segments, (segment) => segment.surface_info),
      waytypeBands: buildInfoBands(segments, (segment) => segment.way_type_info),
    };

    void dispatch("studio.video.route.set", { activityGlyphUrl, profileSource, route });
  }, [activityGlyphUrl, dispatch, data, itineraryId, segmentId]);
};
