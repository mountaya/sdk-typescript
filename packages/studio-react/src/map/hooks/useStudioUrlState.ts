import type { RefObject } from "react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { currentMapHash } from "@mountaya/elements";
import { useLatestRef } from "@mountaya/elements-react";
import { convertDuration } from "@mountaya/elements/units";
import type {
  MapStateSearchKey,
  MirroredSearch,
  StudioEntitlement,
  StudioUrlSeam,
} from "@mountaya/studio";
import {
  POIS_OVERLAY_SLUG,
  TIME_OFFSET_MAX_MINUTES,
  TIME_OFFSET_MIN_MINUTES,
  timeSliderWindow,
} from "@mountaya/studio";

import { useStudioViewer } from "../../headless/hooks/useStudioViewer.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioClock } from "../../headless/providers/studio.js";
import { type StudioMapSeams, useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/**
 * hasNow answers whether `nowMs`, the studio clock's now in epoch milliseconds, is an instant an
 * offset can be counted from.
 *
 * It asks the forecast window, so the URL and the time slider read one clock one way:
 * `timeSliderWindow` states which readings carry no instants (`NaN`, an infinite number, one out
 * of a `Date`'s reach), and under those the overlays stay on now.
 */
const hasNow = (nowMs: number): boolean => timeSliderWindow(nowMs).startMs !== null;

/**
 * minutesFromNow converts an absolute ISO instant to the URL's minutes-from-now offset
 * (rounded to the minute, clamped to the forecast window), or undefined when the instant is
 * null: the studio reads a null instant, and an absent offset, both as "now". `nowMs` is the
 * studio clock's now, in epoch milliseconds. The backend hour-rounds the instant, so the
 * minute rounding here is lossless for what the tiles actually resolve.
 *
 * It answers undefined too when there is no offset to state: `nowMs` is no instant
 * ({@link hasNow}), or `iso` parses to none. So the URL carries a finite number of minutes or no
 * key at all, and never an edge of the window that a clamp made out of an infinite offset.
 */
const minutesFromNow = (iso: string | null, nowMs: number): number | undefined => {
  if (iso === null || !hasNow(nowMs)) {
    return undefined;
  }

  const minutes = Math.round(
    convertDuration(new Date(iso).getTime() - nowMs, "millisecond", "minute"),
  );
  if (Number.isNaN(minutes)) {
    return undefined;
  }

  return Math.min(Math.max(minutes, TIME_OFFSET_MIN_MINUTES), TIME_OFFSET_MAX_MINUTES);
};

/**
 * instantFromNow resolves the URL's minutes-from-now offset to the absolute ISO instant the
 * store keeps, or null when there is none to resolve to: `nowMs`, the studio clock's now in
 * epoch milliseconds, is no instant ({@link hasNow}), or `minutes` is no number, which a host's
 * own URL parser can hand over where the studio's never does.
 */
const instantFromNow = (minutes: number, nowMs: number): string | null => {
  if (!hasNow(nowMs)) {
    return null;
  }

  const instant = new Date(nowMs + convertDuration(minutes, "minute", "millisecond"));

  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
};

/**
 * MapStatePatch is the search delta the live-write merges into the route: one
 * field per live-written map-state key, each at its own URL type (overlay/terrain
 * strings, the enrichment slug list, the time offset minutes). Its keys are pinned to
 * MAP_STATE_SEARCH_KEYS via the `satisfies` check at the call site, so the patch
 * and the shared constant the unsaved-edits blocker reads cannot drift apart.
 */
interface MapStatePatch {
  enrichments: string[] | undefined;
  overlay: string | undefined;
  terrain: string | undefined;
  time_offset: number | undefined;
}

/**
 * seedMapFromSearch initializes the map from the search the page loaded with, by dispatching one
 * tool per present param. `nowMs` is the studio clock's now, which the time offset counts from.
 *
 * The overlay and the enrichments are seeded only for a viewer who holds `map-overlays` as the
 * page loads (`holds`): the bus refuses an overlay to anyone else, and a link that named one
 * outside the scope that draws it is no reason to raise that refusal at every load.
 *
 * The content selection (`itinerary_id`) is the host's to load and is not dispatched here.
 */
const seedMapFromSearch = (
  search: MirroredSearch,
  { bus, context }: Pick<StudioMapSeams, "bus" | "context">,
  nowMs: number,
  holds: (entitlement: StudioEntitlement) => boolean,
): void => {
  if (search.terrain !== undefined) {
    void bus.dispatch(context, "studio.terrain.set", { terrain: search.terrain });
  }

  const overlaysHeld = holds("map-overlays");
  if (search.overlay !== undefined && overlaysHeld) {
    void bus.dispatch(context, "studio.overlay.set", { overlay: search.overlay });
  }

  if (search.enrichments !== undefined && overlaysHeld) {
    for (const slug of search.enrichments) {
      // The pois enrichment is programmatic (the waypoint poi-pick flow owns it), so a
      // hand-crafted ?enrichments=pois is ignored: the URL only ever seeds manual ones.
      if (slug === POIS_OVERLAY_SLUG) {
        continue;
      }

      void bus.dispatch(context, "studio.overlay.enrichment.set", {
        enabled: true,
        overlay: slug,
      });
    }
  }

  if (search.time_offset !== undefined) {
    // The URL carries minutes-from-now; the store keeps the absolute instant the
    // overlays render, so resolve it against the studio's clock at load. A clock that reads
    // no instant resolves none, as does an offset that is no number, and nothing is dispatched.
    const timestamp = instantFromNow(search.time_offset, nowMs);
    if (timestamp !== null) {
      void bus.dispatch(context, "studio.overlay.timestamp.set", { timestamp });
    }
  }
};

/**
 * useStudioItineraryUrlMirror mirrors a newly-opened itinerary id into `?itinerary_id=`. The
 * host's load drives URL→store; this writes the reverse, for an itinerary the store opened by
 * itself: creating one opens it directly in the store, so its id must land in the URL for a
 * reload to reopen it.
 *
 * It writes only when the STORE's id is another one than at the last run. The two ids also
 * differ when the URL moved alone (a link, or Back, under a host that reads the id off the
 * URL), and a child's effect runs before its host's: at that moment the store still holds the
 * itinerary being left, and writing it would take the reader back to it. That change is the
 * host's load to follow. On the first run there is no last run to compare with, and an open
 * itinerary the URL does not name is written.
 *
 * It deliberately never clears the param: a null active slot is the transient loading state
 * while the URL→store load is in flight (clearing it would fight that load), and closing an
 * itinerary navigates the URL away through the route, not here.
 *
 * @param urlItineraryId The id the URL carries, if any.
 * @param writeRef The URL seam's write as of the last render.
 */
const useStudioItineraryUrlMirror = (
  urlItineraryId: MirroredSearch["itinerary_id"],
  writeRef: RefObject<StudioUrlSeam["write"]>,
): void => {
  // A narrow selector, so only opening or closing an itinerary runs the mirror, and an edit of
  // a segment or a waypoint within it does not.
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);

  const mirroredItineraryRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = mirroredItineraryRef.current;
    mirroredItineraryRef.current = activeItineraryId;

    if (
      activeItineraryId === null ||
      activeItineraryId === previous ||
      urlItineraryId === activeItineraryId
    ) {
      return;
    }

    // replace + hash re-assert, matching the map-state live-write: the id change
    // refines the current entry and never drops the MapLibre `#view` camera. The
    // updater preserves every other key (map state, agent threads).
    writeRef.current({ itinerary_id: activeItineraryId }, { hash: currentMapHash() });
  }, [activeItineraryId, urlItineraryId, writeRef]);
};

/**
 * useStudioUrlState bridges the studio's URL and its map state in both directions.
 *
 * On load it initializes the map from the search by dispatching one tool per present param
 * (terrain, overlay, enrichments, overlay time), so the URL drives the map through the same
 * single mutation surface a click or the agent uses, never a direct store write. An overlay and
 * the enrichments are seeded only for a viewer who holds `map-overlays` as the page loads. It then
 * live-writes the store back into the search as the user changes it, so the URL stays a
 * shareable snapshot of the visible map.
 *
 * The content selection (`itinerary_id`) is the host's to load, from the URL into the store.
 * The reverse direction is mirrored here, for a store write the URL did not drive: creating
 * an itinerary opens it directly in the store, and its id is written into `?itinerary_id=`
 * so a reload reopens it. The id is written when the store's id is another one than when the
 * mirror last ran and the URL does not carry it, so a URL that moved alone (a host's
 * navigation) is never written back over. The param is never cleared here.
 *
 * The camera lives in the map's `#view` hash, which MapLibre owns; navigating
 * with a `search` updater leaves the hash untouched, so the two coexist.
 *
 * The overlay time is `time_offset`, minutes from the studio `Clock` seam's now, in both
 * directions. Under a clock that reads no instant there is no now to count from: the load
 * dispatches no `studio.overlay.timestamp.set`, and the live-write leaves `time_offset` out.
 *
 * This hook reads the store and writes the URL only. Mutations stay on the tool bus, so the
 * store is never written here directly. It is mounted on the authenticated studio; the embed
 * reads its display config statically and does not mount it.
 *
 * @param url The host's URL seam: the search read once on load, read live, written as a
 *   patch, and subscribed to.
 */
export const useStudioUrlState = (url: StudioUrlSeam): void => {
  const { bus, context } = useStudioMapEditSeams();
  // Whose entitlements the seed reads, as they stand when it runs.
  const viewer = useStudioViewer();
  const viewerRef = useLatestRef(viewer);
  // Where "now" comes from, for both directions of the time offset: a host that pins or replays
  // time moves the offset with it. Read through a ref, so a host handing over a new clock object
  // re-runs neither the once-only init nor the live-write.
  const clock = useStudioClock();
  const clockRef = useLatestRef(clock);

  // The first-render search is the init source. Reading the whole search here is
  // safe: the init effect runs once behind a ran-once guard, so a later search
  // change (including this hook's own live-write) re-renders with a new value but
  // never re-dispatches the init tools.
  const initialSearch = url.readOnce();

  // The current URL values the live-write compares against, read with a narrow
  // selector so only a change to one of the four mirrored keys re-runs the write
  // (an agent-thread write touching `threads`/`activeThread` does not).
  const urlState = useSyncExternalStore(url.subscribe, url.read, url.read);

  // The store is the single source of truth for the live-write; subscribe with a
  // narrow selector to exactly the four facets the URL mirrors so an unrelated
  // store change never re-runs the write.
  const { activeEnrichments, activeOverlay, overlayTimestamp, terrain } = useUiStoreShallow(
    (state) => ({
      activeEnrichments: state.activeEnrichments,
      activeOverlay: state.activeOverlay,
      overlayTimestamp: state.overlayTimestamp,
      terrain: state.terrain,
    }),
  );

  // navigate + the first-render search change identity across renders; refs let
  // the effects use the latest value without listing them as deps, so the init
  // runs once and the write re-runs only on a store change.
  const writeRef = useLatestRef(url.write);
  const initialSearchRef = useLatestRef(initialSearch);

  // Read-on-load: dispatch one tool per present param so the URL initializes the
  // map through the bus. Runs exactly once; the content selection (itinerary_id)
  // is the host's to load and is intentionally not dispatched here.
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) {
      return;
    }

    initializedRef.current = true;
    seedMapFromSearch(
      initialSearchRef.current,
      { bus, context },
      clockRef.current.now(),
      (entitlement) => viewerRef.current.hasEntitlement(entitlement),
    );
  }, [bus, clockRef, context, initialSearchRef, viewerRef]);

  // A stable primitive key for the URL enrichment list so the live-write effect below
  // depends on its CONTENTS, not the array reference the router hands back each render.
  // Joined on a NUL character, which no overlay slug holds, so entries never blur together.
  const urlEnrichmentsKey = (urlState.enrichments ?? []).join("\0");

  // Live-write: reflect the store into the search as the user changes it. Default
  // values are omitted (overlay null, no enrichments, instant null) so the URL
  // stays clean, and the write is skipped when the computed values already match
  // the URL, closing the init -> write -> init loop, since the values the init
  // read back are exactly what this would write.
  useEffect(() => {
    // The patch keeps each key at its own URL type and the `satisfies` check
    // pins its key set to MAP_STATE_SEARCH_KEYS, so the keys this hook mirrors are
    // the SAME shared constant the unsaved-edits blocker exempts: the two cannot
    // drift. Default values are omitted (overlay null, no enrichments, instant
    // null) so the URL stays clean. `pois` is a programmatic enrichment (the
    // waypoint poi-pick flow), so it is filtered out: the URL mirrors only the
    // manual enrichment switches, never the transient poi source.
    const manualEnrichments = activeEnrichments.filter((slug) => slug !== POIS_OVERLAY_SLUG);
    const mapStatePatch = {
      enrichments: manualEnrichments.length > 0 ? manualEnrichments : undefined,
      overlay: activeOverlay ?? undefined,
      terrain,
      time_offset: minutesFromNow(overlayTimestamp, clockRef.current.now()),
    } satisfies MapStatePatch & Record<MapStateSearchKey, unknown>;

    const unchanged =
      urlState.overlay === mapStatePatch.overlay &&
      urlState.terrain === mapStatePatch.terrain &&
      urlEnrichmentsKey === manualEnrichments.join("\0") &&
      urlState.time_offset === mapStatePatch.time_offset;
    if (unchanged) {
      return;
    }

    // replace (not push): the map state churns as the user pans the time slider or
    // toggles overlays, so each change refines the current entry rather than
    // stacking history. The `search` updater preserves every other key (the
    // agent-thread params), and `hash` re-asserts the live `#view` camera so a
    // search write never drops it: MapLibre owns that hash through
    // history.replaceState, which the router does not observe.
    writeRef.current(mapStatePatch, { hash: currentMapHash() });
    // Depends on the URL values as primitives, not the urlState object: the write
    // must re-run only when a store facet or a mirrored URL value actually
    // changes, regardless of whether the router hands back a fresh object each
    // render.
  }, [
    activeEnrichments,
    activeOverlay,
    clockRef,
    overlayTimestamp,
    terrain,
    urlEnrichmentsKey,
    urlState.overlay,
    urlState.terrain,
    urlState.time_offset,
    writeRef,
  ]);

  useStudioItineraryUrlMirror(urlState.itinerary_id, writeRef);
};
