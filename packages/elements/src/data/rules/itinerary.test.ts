import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";

import { fetchItinerary, type ItinerarySource, type ItineraryWithDetails } from "./itinerary.js";

/** The narrowest response `fetchItinerary` reads, cast once so no test restates the shape. */
const itineraryOf = (over: Partial<ItineraryWithDetails> = {}): ItineraryWithDetails =>
  ({
    groups: [],
    id: "itin_1",
    name: "Itinerary",
    segments: [],
    waypoints: [],
    ...over,
  }) as unknown as ItineraryWithDetails;

const sourceOf = (
  itinerary: ItineraryWithDetails = itineraryOf(),
): { readonly source: ItinerarySource; readonly getItinerary: ReturnType<typeof vi.fn> } => {
  const getItinerary = vi.fn(async () => ({ data: itinerary }));

  return { getItinerary, source: { studio: { itineraries: { getItinerary } } } };
};

describe("ItinerarySource", () => {
  it("is satisfied by a real client", () => {
    // The seam is structural on purpose: a prop typed as the whole client would let an
    // element reach anything. This is what keeps the narrow type honest: a client method
    // signature that drifts fails HERE rather than at a consumer's call site, with an error
    // naming a type they never wrote.
    expectTypeOf<Mountaya>().toExtend<ItinerarySource>();
  });
});

describe("fetchItinerary", () => {
  it("reads the whole graph in one round trip", async () => {
    // The entire reason taking an id is worth doing: geometry, figures and waypoints arrive
    // together, so one prop replaces a fetch, a state variable and three mappings.
    const itinerary = itineraryOf({ name: "UTMB" });
    const { getItinerary, source } = sourceOf(itinerary);

    await expect(fetchItinerary(source, "itin_1")).resolves.toBe(itinerary);
    expect(getItinerary).toHaveBeenCalledTimes(1);
    expect(getItinerary).toHaveBeenCalledWith({ itinerary_id: "itin_1" });
  });

  it("omits the query entirely rather than sending an undefined surface", () => {
    // `?surface=` is not a value this API accepts, and a query object with an undefined
    // member still serializes a key in some transports.
    const { getItinerary, source } = sourceOf();

    void fetchItinerary(source, "itin_1");
    expect(getItinerary.mock.calls[0]?.[0]).not.toHaveProperty("query");
  });

  it("asks for the published snapshot when told to", async () => {
    const { getItinerary, source } = sourceOf();

    await fetchItinerary(source, "itin_1", { surface: "published" });
    expect(getItinerary).toHaveBeenCalledWith({
      itinerary_id: "itin_1",
      query: { surface: "published" },
    });
  });

  it("refuses to answer once the caller has aborted", async () => {
    // The request is already in flight by the time an abort arrives. Checking on the way out
    // is what stops a resolved itinerary being applied to an element that moved to another id:
    // the stale-response race, which renders the wrong itinerary and reports no error at all.
    const controller = new AbortController();
    const { source } = sourceOf();
    controller.abort();

    await expect(fetchItinerary(source, "itin_1", { signal: controller.signal })).rejects.toThrow();
  });

  it("hands the signal to the source, and an abort wins over whatever the request answers", async () => {
    // A client aborts the request, its retries and the reading of its body on this signal. Kept
    // from it, an aborted read runs to its end, and one that fails on the way rejects with its
    // own error where the caller aborted.
    const controller = new AbortController();
    const reason = new Error("the element moved to another itinerary");
    let failRequest: (cause: unknown) => void = () => undefined;
    const getItinerary = vi.fn(
      (_args: unknown, _options?: unknown) =>
        new Promise<{ readonly data: ItineraryWithDetails }>((_resolve, reject) => {
          failRequest = reject;
        }),
    );
    const read = fetchItinerary({ studio: { itineraries: { getItinerary } } }, "itin_1", {
      signal: controller.signal,
    });

    expect(getItinerary).toHaveBeenCalledWith(
      { itinerary_id: "itin_1" },
      { signal: controller.signal },
    );

    // At once, with the request still open, and with the signal's own reason.
    controller.abort(reason);
    await expect(read).rejects.toBe(reason);

    // The request's own failure arrives later and is nobody's to handle.
    failRequest(new Error("connection reset"));
  });

  it("rejects with the abort's reason when the request fails first, and when it answers", async () => {
    // A source that reads no signal (a cache, a snapshot) settles as it would have. Either way
    // the caller aborted, and that is the answer.
    const reason = new Error("the element moved to another itinerary");

    for (const settle of ["answers", "fails"] as const) {
      const controller = new AbortController();
      const source: ItinerarySource = {
        studio: {
          itineraries: {
            getItinerary: async () => {
              controller.abort(reason);

              if (settle === "fails") {
                throw new Error("connection reset");
              }

              return { data: itineraryOf() };
            },
          },
        },
      };

      await expect(fetchItinerary(source, "itin_1", { signal: controller.signal })).rejects.toBe(
        reason,
      );
    }
  });

  it("sends nothing for a signal aborted before the call", async () => {
    const controller = new AbortController();
    const reason = new Error("unmounted");
    const { getItinerary, source } = sourceOf();
    controller.abort(reason);

    await expect(fetchItinerary(source, "itin_1", { signal: controller.signal })).rejects.toBe(
      reason,
    );
    expect(getItinerary).not.toHaveBeenCalled();
  });

  it("an abort with no reason of the Error kind rejects with an AbortError", async () => {
    const controller = new AbortController();
    const { source } = sourceOf();
    controller.abort("stop");

    await expect(
      fetchItinerary(source, "itin_1", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("answers normally when the signal is still open", async () => {
    const controller = new AbortController();
    const { source } = sourceOf();

    await expect(
      fetchItinerary(source, "itin_1", { signal: controller.signal }),
    ).resolves.toBeDefined();
  });
});
