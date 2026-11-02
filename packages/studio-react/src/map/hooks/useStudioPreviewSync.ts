import { useEffect, useRef } from "react";

import type { ItineraryWithDetails } from "@mountaya/client";
import type { MapClient } from "@mountaya/elements/editor";
import { boundsOf } from "@mountaya/elements/geo";
import type {
  ItineraryDraft,
  PreviewGlyphs,
  SuggestionCandidate,
  SuggestionPreviewInputs,
  SuggestRouteType,
  ZonePreview,
} from "@mountaya/studio";
import {
  draftGeometries,
  previewProjection,
  selectActiveDraftSession,
  selectSuggestionSession,
} from "@mountaya/studio";

import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/**
 * PreviewState is every store value the preview paint reads, in one shallow-compared snapshot:
 * the active draft, the ids of the entities under a live geometry edit, the open suggest
 * session's candidates and endpoints, the zone panel's reachability preview, and the open
 * itinerary.
 *
 * One selector hands the whole set back, so the one effect runs again on any change that
 * matters and computes the one preview again. The suggest session is read as flat fields, since
 * a shallow comparison holds a session object built per read to be new every time.
 */
interface PreviewState {
  /** The itinerary the editor has open, painted only by a studio whose writes reach no tiles. */
  activeItinerary: ItineraryWithDetails | null;
  candidates: SuggestionCandidate[];
  draft: ItineraryDraft | null;
  /** The working copy `draft` is, kept across its edits, or null with no draft answering. */
  draftId: number | null;
  editSegmentId: string | null;
  editWaypointId: string | null;
  end: [number, number] | null;
  hasSession: boolean;
  routeType: SuggestRouteType;
  selectedSeed: number | null;
  start: [number, number] | null;
  zonePreview: ZonePreview | null;
}

/**
 * The stable empty list the selector answers for a closed suggest session.
 *
 * The selector is compared shallowly, so it has to hand back the same array on every read with
 * no session: a fresh `[]` each time is a new reference, which reads as a changed snapshot and
 * re-renders without end.
 */
const EMPTY_CANDIDATES: SuggestionCandidate[] = [];

/**
 * useStudioPreviewSync paints the map's preview overlay from the studio's store. It is the
 * only writer of `setItineraryPreview` and of `setItineraryExclusions` in this package.
 *
 * A persisted itinerary is drawn by its tiles. A draft, a suggested candidate and a zone's
 * reachability bands have none, so each is painted as a read-only overlay through the map
 * client. `previewProjection` in `@mountaya/studio` decides which of them owns the overlay and
 * what it paints, and this hook applies the answer in one effect, so the overlay has one writer
 * and no source's change clears another's paint.
 *
 * What the binding adds to the rule:
 *
 * - **The paint is a direct client call**, a reflection of store state, as `useStudioMapSync`
 *   applies the base terrain. `client.setItineraryPreview` replaces what it holds, waits for
 *   the style to load and replays after a base-map switch, so applying the same answer again
 *   is safe and nothing here waits on the style.
 * - **A draft is framed once**, through the `studio.map.fitBounds` tool, so an import a reader
 *   made and one an agent issued frame through one path. The guard is the working copy the
 *   session names (`draftId`): an edit of the draft (a speed, a removed segment, a rename)
 *   repaints and leaves the camera where the reader put it, and a draft staged in its place
 *   frames again.
 * - **A suggestion is painted while its session stands.** A session ends as its surface leaves
 *   the screen, so a session that stands is the surface's that shows or the co-pilot's, which
 *   takes no surface and paints from the start. A staged draft takes the overlay over it.
 * - **Whether the store paints the open itinerary** is read off the persistence seam on the
 *   tool context (`persistence.tiled`), never guessed from the shape of a client. A context
 *   with no `api` persists nothing, so there is no local write to paint.
 * - **The overlay is cleared** when the answer moves on and when the hook unmounts, with the
 *   tile exclusions it set, so no source or layer outlives what it showed.
 *
 * @param client The map to paint on, or null while none is mounted.
 * @param glyphs The marker vocabulary the previews are drawn with.
 */
export const useStudioPreviewSync = (client: MapClient | null, glyphs: PreviewGlyphs): void => {
  const { bus, context } = useStudioMapEditSeams();
  const {
    activeItinerary,
    candidates,
    draft,
    draftId,
    editSegmentId,
    editWaypointId,
    end,
    hasSession,
    routeType,
    selectedSeed,
    start,
    zonePreview,
  } = useUiStoreShallow((state): PreviewState => {
    const session = selectSuggestionSession(state);
    const drafting = selectActiveDraftSession(state);

    return {
      activeItinerary: state.activeItinerary,
      candidates: session?.candidates ?? EMPTY_CANDIDATES,
      draft: drafting?.draft ?? null,
      draftId: drafting?.draftId ?? null,
      editSegmentId: state.segmentEditSession?.segmentId ?? null,
      editWaypointId: state.waypointEditSession?.waypointId ?? null,
      end: session?.end ?? null,
      hasSession: session !== null,
      routeType: session?.routeType ?? "loop",
      selectedSeed: session?.selectedSeed ?? null,
      start: session?.start ?? null,
      zonePreview: state.zonePreview,
    };
  });

  // The working copy framed last. Every write of a draft puts a new object in the session, so
  // the object tells nothing: `draftId` is kept across the edits of one working copy and minted
  // for a draft staged in its place.
  const framedDraftIdRef = useRef<number | null>(null);

  const tiled = context.api?.persistence.tiled !== false;

  useEffect(() => {
    const suggestion: SuggestionPreviewInputs | null = hasSession
      ? { candidates, end, routeType, selectedSeed, start }
      : null;

    if (!client) {
      framedDraftIdRef.current = null;

      return;
    }

    const projection = previewProjection(glyphs, {
      activeItinerary,
      draft,
      editSegmentId,
      editWaypointId,
      suggestion,
      tiled,
      zonePreview,
    });

    // The tile copy steps aside before its replacement is painted: both on the map at once is
    // two versions of one itinerary.
    if (projection.exclusions) {
      client.setItineraryExclusions(projection.exclusions);
    }

    client.setItineraryPreview(projection.render);

    if (projection.draft === null) {
      framedDraftIdRef.current = null;
    } else if (framedDraftIdRef.current !== draftId) {
      framedDraftIdRef.current = draftId;

      const bounds = boundsOf(draftGeometries(projection.draft));
      if (bounds) {
        void bus.dispatch(context, "studio.map.fitBounds", { bounds });
      }
    }

    if (projection.render === null) {
      return;
    }

    return () => {
      if (projection.exclusions) {
        client.setItineraryExclusions({ segmentIds: [], waypointIds: [] });
      }

      client.setItineraryPreview(null);
    };
  }, [
    activeItinerary,
    bus,
    candidates,
    client,
    context,
    draft,
    draftId,
    editSegmentId,
    editWaypointId,
    end,
    glyphs,
    hasSession,
    routeType,
    selectedSeed,
    start,
    tiled,
    zonePreview,
  ]);
};
