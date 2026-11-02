/**
 * Reading one itinerary, for an element that was handed an id rather than geometry.
 *
 * **This module does not fetch.** It calls a method on a client the caller constructed and
 * passed in, which is the same arrangement `MountayaMap.search` and `MountayaMap.loadLayers`
 * have: one credential, one retry policy, one error taxonomy, and no second HTTP stack
 * anywhere in the rendering family. The built artifact contains no client code, so "never
 * calls fetch" stays a property of the bundle rather than a promise about the source.
 *
 * It is read from its own entry point for the reason `./geo` is. An element that resolves an
 * itinerary needs the client's *shape*; a package whose barrel reaches files that never draw a
 * map should not take the renderer to get it, and a consumer who wants only this should not
 * take `@mountaya/studio`'s stores and schemas either.
 *
 * The type coupling is `import type` only, and `@mountaya/client` is a peer, so a consumer
 * resolves the one copy they already installed, and a `MountayaApiError` thrown through here
 * is narrowable on their side.
 */

import type { RestSchema } from "@mountaya/client";

/**
 * An itinerary as the API returns it, with its segments, waypoints and groups.
 *
 * Aliased rather than restated, so a caller types a variable from `@mountaya/elements` alone
 * without importing the client for a name they only need in a signature: the arrangement the
 * Data API vocabulary on the package root already uses.
 */
export type ItineraryWithDetails = RestSchema.ItineraryWithDetails;

/** One segment of an itinerary, as the API returns it. */
export type ItinerarySegment = RestSchema.ItinerarySegment;

/**
 * ItinerarySegmentGroup is a named run of consecutive segments, as the wire states it.
 *
 * Aliased here beside the segment it groups, so `segmentGroups.ts` next door (the folding
 * rules that collapse a run into one row) names the wire directly rather than reaching into
 * the studio's type module for an alias of the same thing.
 */
export type ItinerarySegmentGroup = RestSchema.ItinerarySegmentGroup;

/** One waypoint of an itinerary, as the API returns it. */
export type ItineraryWaypoint = RestSchema.ItineraryWaypoint;

/**
 * Whatever can answer for an itinerary.
 *
 * Structurally the one method of the client an element needs, rather than the client itself.
 * A `Mountaya` instance satisfies it without being named, which is what lets a caller pass one
 * straight in, and a test, a cache or a server-rendered snapshot satisfies it too, without
 * standing up a transport to do so.
 *
 * Narrow on purpose. A prop typed as the whole client would let an element reach anything, and
 * the next element would, so the seam would stop being a seam.
 *
 * That a real client satisfies it is asserted in `itinerary.test.ts` rather than written here
 * as a conditional type: a conditional nothing consumes compiles whatever it resolves to, so
 * the claim would be a comment wearing a type's clothes. The test is what fails when a client
 * method signature drifts: here, rather than at a consumer's call site with an error naming a
 * type they never wrote.
 */
export interface ItinerarySource {
  readonly studio: {
    readonly itineraries: {
      /**
       * Reads one itinerary. `options.signal` is the caller's abort, handed on only when the
       * caller passed one: a client stops the request on it, and a source with nothing to stop
       * reads past it, since {@link fetchItinerary} rejects on the abort either way.
       */
      getItinerary: (
        args: {
          readonly itinerary_id: string;
          readonly query?: { readonly surface?: "published" | undefined } | undefined;
        },
        options?: { readonly signal?: AbortSignal | undefined },
      ) => Promise<{ readonly data: ItineraryWithDetails }>;
    };
  };
}

/** How an itinerary is read. */
export interface FetchItineraryOptions {
  /**
   * Aborts the read. An element passes the one its effect owns.
   *
   * The signal reaches the source, so a client stops the request, any retry of it and the
   * reading of its body. The promise rejects as the signal aborts, whatever the request goes on
   * to answer, and a signal aborted before the call sends nothing.
   */
  readonly signal?: AbortSignal | undefined;
  /**
   * Reads the published snapshot rather than the draft.
   *
   * `"published"` is the only value the API accepts, and it only ever narrows what a caller is
   * served, so an element offers it as a boolean-shaped choice and never as a way to ask for
   * a draft it might not be entitled to.
   */
  readonly surface?: "published" | undefined;
}

/**
 * abortReasonOf is what a read aborted on `signal` rejects with: the signal's own reason when it
 * is an error, and an `AbortError` for any other reason.
 */
const abortReasonOf = (signal: AbortSignal): Error =>
  signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");

/**
 * fetchItinerary reads one itinerary, with its segments and waypoints, in one round trip.
 *
 * The whole graph or nothing: the API has no `expand` or `fields` parameter here, and geometry
 * rides on each segment. So an element handed an id gets its geometry, its figures and its
 * waypoints from a single request, which is the entire reason taking an id is worth doing.
 *
 * Errors are the client's own: this adds no taxonomy of its own to catch.
 *
 * @throws The reason of `options.signal` once it aborts, or an `AbortError` when that reason is
 * no error: before the call, in which case nothing is sent, or while the request is open, in
 * which case the request's own answer or failure is dropped.
 */
export const fetchItinerary = async (
  source: ItinerarySource,
  itineraryId: string,
  options: FetchItineraryOptions = {},
): Promise<ItineraryWithDetails> => {
  const { signal, surface } = options;

  if (signal?.aborted === true) {
    throw abortReasonOf(signal);
  }

  const args = {
    itinerary_id: itineraryId,
    // Omitted rather than sent as undefined: a query object with an undefined member still
    // serializes a key in some transports, and `?surface=` is not a value this API accepts.
    ...(surface === undefined ? {} : { query: { surface } }),
  };

  if (signal === undefined) {
    return (await source.studio.itineraries.getItinerary(args)).data;
  }

  const request = source.studio.itineraries.getItinerary(args, { signal });

  // The abort is raced against the request, since a source is free to read no signal (a cache, a
  // server-rendered snapshot): the read rejects as the signal aborts, and an answer or a failure
  // that lands after it is dropped, so an element that moved on to another id never draws this one.
  return new Promise<ItineraryWithDetails>((resolve, reject) => {
    const onAbort = (): void => reject(abortReasonOf(signal));
    signal.addEventListener("abort", onAbort, { once: true });

    request.then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          reject(abortReasonOf(signal));
        } else {
          resolve(result.data);
        }
      },
      (cause: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(signal.aborted ? abortReasonOf(signal) : cause);
      },
    );
  });
};
