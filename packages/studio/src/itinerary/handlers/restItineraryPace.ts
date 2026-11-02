import type { ItineraryPaceSegment, Mountaya } from "@mountaya/client";

import type { ItinerarySurface } from "../rules/export.js";

/**
 * ItineraryPaceOptions is the rate to re-time at and, optionally, which copy of
 * the itinerary to re-time and the signal that abandons the request.
 *
 * `speedKmh` is the flat pace on LEVEL ground, in km/h, which is the wire unit
 * everywhere. A surface showing mph, min/km or min/mi converts before it gets here.
 *
 * `surface` is the same opt-in the itinerary read and the export carry: a caller
 * authenticated as a member re-times the DRAFT unless it asks for "published". It
 * only ever narrows, so an embed and a share link need no plumbing for it.
 */
interface ItineraryPaceOptions {
  /**
   * Aborts the request: the returned promise then rejects with the signal's reason, as every
   * client call taking a signal does. A caller whose question changed while the answer was on
   * its way passes one, so the superseded request stops rather than running to completion.
   */
  signal?: AbortSignal | undefined;
  speedKmh: number;
  surface?: ItinerarySurface | undefined;
}

/**
 * ItineraryPaceResult is one itinerary re-timed at one pace: the total in
 * seconds, and every segment that made it up, indexed by the segment's own id.
 *
 * It is a Map rather than the wire's array because every consumer joins it to a
 * chain it already holds. Joining by position across two calls is the failure the
 * server's per-segment `id` exists to prevent, and handing the caller an array
 * would invite it right back.
 */
export interface ItineraryPaceResult {
  bySegmentId: ReadonlyMap<string, ItineraryPaceSegment>;
  durationSeconds: number;
}

/**
 * fetchItineraryPace asks the server how long an itinerary takes at a rate the
 * reader named, and returns the answer keyed by segment id.
 *
 * The re-time is computed SERVER-SIDE, by the one travel-time model, rather than
 * rescaled here. A client-side `duration * (stored / requested)` is exact only
 * between the model's two clamps (a floor on the cost multiplier and a ceiling on
 * the resolved speed), so a large enough change walks a descent straight through
 * one of them and reports a route as hours faster than it is. It is also why the
 * answer carries `speed_info`: the duration a header shows and the speed the
 * profile shows under the cursor come out of ONE walk and cannot disagree.
 *
 * It costs the server no routing call and no elevation read, which is what makes
 * it safe behind a control a reader drags.
 *
 * @param client - The client the request is made through. Its credential decides which copy is
 *   re-timed when `options.surface` is omitted.
 * @param itineraryId - The itinerary to re-time.
 * @param options - The rate, and optionally the surface and the abort signal.
 * @returns The total in seconds and every segment's duration and speed band, by segment id.
 * @throws The client's typed error for a non-ok response, and the signal's reason once
 *   `options.signal` aborts.
 */
export const fetchItineraryPace = async (
  client: Mountaya,
  itineraryId: string,
  { signal, speedKmh, surface }: ItineraryPaceOptions,
): Promise<ItineraryPaceResult> => {
  const params = {
    itinerary_id: itineraryId,
    // The absent option is omitted rather than sent empty, the shape the export
    // uses: the server reads its own default for an omitted parameter.
    query: {
      speed: speedKmh,
      ...(surface === undefined ? {} : { surface }),
    },
  };
  // The request options likewise: a call with no signal passes none.
  const { data } = await (signal === undefined
    ? client.studio.itineraries.getItineraryPace(params)
    : client.studio.itineraries.getItineraryPace(params, { signal }));

  return {
    bySegmentId: new Map(data.segments.map((segment) => [segment.id, segment])),
    durationSeconds: data.duration,
  };
};
