import { expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";

import { fetchItineraryPace } from "./restItineraryPace.js";

/**
 * The one pace read, as the platform would see it: the query it carries, the request options it
 * hands the client, and the answer keyed by segment id.
 */

/** The request options one pace read carries, as the generated operation takes them. */
interface PaceRequestOptions {
  readonly signal?: AbortSignal;
}

/** paceClient is a client whose one pace read is a spy answering `duration` at once. */
const paceClient = (read?: (options?: PaceRequestOptions) => Promise<unknown>) => {
  const getItineraryPace = vi.fn(
    (_params: unknown, options?: PaceRequestOptions): Promise<unknown> =>
      read?.(options) ??
      Promise.resolve({ data: { duration: 3_600, segments: [{ duration: 60, id: "seg-1" }] } }),
  );
  const client = { studio: { itineraries: { getItineraryPace } } } as unknown as Mountaya;

  return { client, getItineraryPace };
};

test("hands the signal to the client, so an abandoned re-time stops", async () => {
  const { client, getItineraryPace } = paceClient();
  const controller = new AbortController();

  await fetchItineraryPace(client, "itin-1", { signal: controller.signal, speedKmh: 4.5 });

  expect(getItineraryPace).toHaveBeenCalledWith(
    { itinerary_id: "itin-1", query: { speed: 4.5 } },
    { signal: controller.signal },
  );
});

test("passes no request options when the caller names no signal", async () => {
  const { client, getItineraryPace } = paceClient();

  await fetchItineraryPace(client, "itin-1", { speedKmh: 4.5, surface: "published" });

  expect(getItineraryPace.mock.calls[0]).toEqual([
    { itinerary_id: "itin-1", query: { speed: 4.5, surface: "published" } },
  ]);
});

test("rejects with the signal's reason when the client aborts the read", async () => {
  // The client rejects an aborted call with the signal's own reason, never rewrapped, and the
  // re-time hands that rejection on unchanged.
  const controller = new AbortController();
  const { client } = paceClient(
    (options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal?.reason));
      }),
  );

  const asked = fetchItineraryPace(client, "itin-1", { signal: controller.signal, speedKmh: 5 });
  controller.abort();

  await expect(asked).rejects.toBe(controller.signal.reason);
});

test("answers the total and every segment by its own id", async () => {
  const { client } = paceClient();

  const answer = await fetchItineraryPace(client, "itin-1", { speedKmh: 4.5 });

  expect(answer.durationSeconds).toBe(3_600);
  expect(answer.bySegmentId.get("seg-1")).toEqual({ duration: 60, id: "seg-1" });
});
