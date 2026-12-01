import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { MountayaApiError, MountayaNotFoundError } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { lockHolderOf } from "../../bus/rules/errors.js";
import { RevisionConflictError, SegmentDeleteNotEdgeError } from "../../data/rules/restErrors.js";
import {
  convertSegment,
  createSegment,
  createWaypoint,
  deleteItinerary,
  mergeSegment,
  splitSegment,
  updateItinerary,
  updateSegment,
  updateWaypoint,
} from "./restItineraries.js";
// A member the record's type marks required and nullable, which this fixture leaves out, reads
// null as the answer is decoded, so a record is matched by the members it states.
import { fetchItineraryRecord } from "./restItineraryRecord.js";

/**
 * The itinerary writes a handler suite replaces with a double, called here against the wire:
 * where each one goes, what it sends, how it reads the answer and how it reads a refusal.
 */

const client = fakeStudioClient();

/**
 * A response shaped the way the API answers, so the transport decodes it as it would a real one.
 */
const answered = (body: object, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

/** A fetch that answers every request with `body`, stubbed in for the suite's client. */
const wireAnswering = (body: object, status = 200) => {
  const wire = vi.fn<typeof fetch>(async () => answered(body, status));
  vi.stubGlobal("fetch", wire);

  return wire;
};

/** What the first request on a wire sent: where, how and with what body. */
const requestOf = (wire: ReturnType<typeof wireAnswering>) => {
  const [url, init] = wire.mock.calls[0] ?? [];
  // The body is JSON text on the wire, so what it parses to is unknown until a case compares it.
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;

  return { body, method: init?.method, url: String(url) };
};

/** A segment as the wire states one whose analysis was never computed: each list is absent. */
const bareSegment = { id: "seg-a", itinerary_id: "it-1", position: 0 };

/** The lists an analysed segment holds, which a reader iterates with no guard. */
const emptyAnalysis = {
  slope_info: [],
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
};

/** An itinerary of one bare segment, as each write below answers it. */
const refreshed = { data: { id: "it-1", name: "Tour", segments: [bareSegment], waypoints: [] } };

/** The 409 of a held collaboration lock, which names the member holding it. */
const heldBy = (holderId: string) => ({
  errors: [{ extensions: { code: "CONFLICT" }, message: "Another member is editing this." }],
  extensions: { metadata: { holder: { id: holderId } } },
});

/** What a promise rejects with, or `undefined` when it resolves. */
const rejectionOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchItineraryRecord", () => {
  test("reads the draft by naming no surface, and normalizes each segment's analysis lists", async () => {
    const wire = wireAnswering(refreshed);

    const itinerary = await fetchItineraryRecord(client, "it-1");

    expect(requestOf(wire)).toMatchObject({
      method: "GET",
      url: "https://api.test/v1/itineraries/it-1",
    });
    expect(itinerary.segments).toMatchObject([{ ...bareSegment, ...emptyAnalysis }]);
  });

  test("asks for the published surface when it is asked for it, and for no surface otherwise", async () => {
    const published = wireAnswering(refreshed);
    await fetchItineraryRecord(client, "it-1", "published");

    expect(requestOf(published).url).toBe("https://api.test/v1/itineraries/it-1?surface=published");

    const unasked = wireAnswering(refreshed);
    await fetchItineraryRecord(client, "it-1", undefined);

    expect(requestOf(unasked).url).toBe("https://api.test/v1/itineraries/it-1");
  });

  test("keeps the analysis a segment does state", async () => {
    const steps = [{ distance: 120, instruction: "Turn left" }];
    wireAnswering({
      data: { ...refreshed.data, segments: [{ ...bareSegment, steps }] },
    });

    const itinerary = await fetchItineraryRecord(client, "it-1");

    expect(itinerary.segments[0]).toMatchObject({ slope_info: [], steps });
  });

  test("lets a 404 through as the client's own error", async () => {
    wireAnswering({ errors: [] }, 404);

    await expect(fetchItineraryRecord(client, "it-9")).rejects.toBeInstanceOf(
      MountayaNotFoundError,
    );
  });
});

describe("updateItinerary", () => {
  test("patches the itinerary with the members it was handed and answers it normalized", async () => {
    const wire = wireAnswering(refreshed);

    const itinerary = await updateItinerary(client, "it-1", { description: null, name: "Tour" });

    expect(requestOf(wire)).toEqual({
      body: { description: null, name: "Tour" },
      method: "PATCH",
      url: "https://api.test/v1/itineraries/it-1",
    });
    expect(itinerary.segments).toMatchObject([{ ...bareSegment, ...emptyAnalysis }]);
  });

  test("sends the members the update declares and no other, whatever the value it was handed", async () => {
    // A record read back and spread into an update carries members of the read, and the closed
    // body would refuse the first of them with a 400.
    const wire = wireAnswering(refreshed);
    const read = { id: "it-1", name: "Tour", revision: 3 };

    await updateItinerary(client, "it-1", read);

    expect(requestOf(wire).body).toEqual({ name: "Tour" });
  });

  test("sends no condition: a patch keeps what it does not change", async () => {
    const wire = wireAnswering(refreshed);

    await updateItinerary(client, "it-1", { is_private: true });

    const [, init] = wire.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).has("If-Match")).toBe(false);
  });

  test("rejects a 409 as the client's own error, which no segment-write reading is applied to", async () => {
    wireAnswering({ errors: [] }, 409);

    const refusal = await rejectionOf(updateItinerary(client, "it-1", { name: "Tour" }));

    expect(refusal).toBeInstanceOf(MountayaApiError);
    expect(refusal).not.toBeInstanceOf(RevisionConflictError);
  });
});

describe("updateSegment", () => {
  test("patches the segment's own path and answers the segment, read out of the itinerary", async () => {
    const wire = wireAnswering(refreshed);

    const segment = await updateSegment(client, "it-1", "seg-a", { color: null, name: "Day 1" });

    expect(requestOf(wire)).toEqual({
      body: { color: null, name: "Day 1" },
      method: "PATCH",
      url: "https://api.test/v1/itineraries/it-1/segments/seg-a",
    });
    expect(segment).toMatchObject({ ...bareSegment, ...emptyAnalysis });
  });

  test("refuses an answer whose itinerary holds no such segment, saying the write landed", async () => {
    wireAnswering({ data: { ...refreshed.data, segments: [] } });

    await expect(updateSegment(client, "it-1", "seg-a", { name: "Day 1" })).rejects.toThrow(
      /^update segment: the write landed/,
    );
  });

  test("reads a 412 as a stale revision: the itinerary moved past the version the write named", async () => {
    wireAnswering(
      { errors: [{ extensions: { code: "PRECONDITION_FAILED" }, message: "Stale" }] },
      412,
    );

    await expect(updateSegment(client, "it-1", "seg-a", { name: "Day 1" })).rejects.toBeInstanceOf(
      RevisionConflictError,
    );
  });

  test("reads a 409 that names no holder as a stale revision, with the client's error as its cause", async () => {
    wireAnswering({ errors: [] }, 409);

    const refusal = await rejectionOf(updateSegment(client, "it-1", "seg-a", { name: "Day 1" }));

    expect(refusal).toBeInstanceOf(RevisionConflictError);
    expect(refusal instanceof Error ? refusal.cause : undefined).toBeInstanceOf(MountayaApiError);
  });

  test("rejects a 409 that names a holder as it came, so the bus reads the holder off it", async () => {
    const holderId = "8f14e45f-ceea-467a-9575-3f1b1a2d9c47";
    wireAnswering(heldBy(holderId), 409);

    const refusal = await rejectionOf(updateSegment(client, "it-1", "seg-a", { name: "Day 1" }));

    expect(refusal).toBeInstanceOf(MountayaApiError);
    expect(refusal).not.toBeInstanceOf(RevisionConflictError);
    expect(lockHolderOf(refusal)).toBe(holderId);
  });

  test("reads the chain's refusal of an interior delete as no such thing: an update is no delete", async () => {
    wireAnswering(
      {
        errors: [
          {
            extensions: { code: "VALIDATION_FAILED" },
            message: "Only the first or last segment of an itinerary can be deleted",
          },
        ],
      },
      400,
    );

    const refusal = await rejectionOf(updateSegment(client, "it-1", "seg-a", { name: "Day 1" }));

    expect(refusal).toBeInstanceOf(MountayaApiError);
    expect(refusal).not.toBeInstanceOf(SegmentDeleteNotEdgeError);
  });
});

describe("deleteItinerary", () => {
  test("deletes the itinerary's path and answers nothing", async () => {
    const wire = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", wire);

    await expect(deleteItinerary(client, "it-1")).resolves.toBeUndefined();
    expect(requestOf(wire)).toMatchObject({
      method: "DELETE",
      url: "https://api.test/v1/itineraries/it-1",
    });
  });

  test("rejects when the API refuses, with the client's own error", async () => {
    wireAnswering({ errors: [] }, 404);

    await expect(deleteItinerary(client, "it-9")).rejects.toBeInstanceOf(MountayaNotFoundError);
  });
});

/** Each structural write of a segment, by the request it makes. */
const structuralWrites = [
  {
    body: undefined,
    method: "POST",
    name: "mergeSegment",
    url: "https://api.test/v1/itineraries/it-1/segments/seg-a/merge",
    write: () => mergeSegment(client, "it-1", "seg-a"),
  },
  {
    body: { first_name: "Day 1a", fraction: 0.4, second_name: "Day 1b" },
    method: "POST",
    name: "splitSegment",
    url: "https://api.test/v1/itineraries/it-1/segments/seg-a/split",
    write: () =>
      splitSegment(client, "it-1", "seg-a", {
        first_name: "Day 1a",
        fraction: 0.4,
        second_name: "Day 1b",
      }),
  },
  {
    body: { mode: "linestring" },
    method: "POST",
    name: "convertSegment",
    url: "https://api.test/v1/itineraries/it-1/segments/seg-a/convert",
    write: () => convertSegment(client, "it-1", "seg-a", { mode: "linestring" }),
  },
] as const;

describe.each(structuralWrites)("$name", ({ body, method, url, write }) => {
  test("goes to its own path with its own body and answers the itinerary normalized", async () => {
    const wire = wireAnswering(refreshed, 201);

    const itinerary = await write();

    expect(requestOf(wire)).toEqual({ body, method, url });
    expect(itinerary.segments).toMatchObject([{ ...bareSegment, ...emptyAnalysis }]);
  });

  test("reads a 409 that names no holder as a stale revision", async () => {
    wireAnswering({ errors: [] }, 409);

    await expect(write()).rejects.toBeInstanceOf(RevisionConflictError);
  });

  test("rejects a 409 that names a holder as it came, with its holder", async () => {
    wireAnswering(heldBy("member-2"), 409);

    const refusal = await rejectionOf(write());

    expect(refusal).not.toBeInstanceOf(RevisionConflictError);
    expect(lockHolderOf(refusal)).toBe("member-2");
  });

  test("rejects any other refusal as the client's own error", async () => {
    wireAnswering({ errors: [] }, 404);

    await expect(write()).rejects.toBeInstanceOf(MountayaNotFoundError);
  });
});

describe("createSegment", () => {
  /** The itinerary a create answers, naming the segment it created at `created.id`. */
  const created = {
    ...refreshed,
    extensions: { metadata: { created: { id: "seg-a" } } },
  };

  test("appends with no successor named, and answers the segment the create names", async () => {
    const wire = wireAnswering(created, 201);

    const segment = await createSegment(client, "it-1", {
      geojson: { coordinates: [], type: "LineString" },
      mode: "linestring",
      name: "Tail",
    });

    expect(requestOf(wire)).toMatchObject({
      method: "POST",
      url: "https://api.test/v1/itineraries/it-1/segments",
    });
    expect(requestOf(wire).body).not.toHaveProperty("before_segment_id");
    expect(segment).toMatchObject({ ...bareSegment, ...emptyAnalysis });
  });

  test("inserts ahead of the segment it names, on the same path", async () => {
    const wire = wireAnswering(created, 201);

    await createSegment(client, "it-1", {
      before_segment_id: "seg-b",
      geojson: { coordinates: [], type: "LineString" },
      mode: "linestring",
      name: "Link",
    });

    expect(requestOf(wire)).toMatchObject({
      body: { before_segment_id: "seg-b", name: "Link" },
      url: "https://api.test/v1/itineraries/it-1/segments",
    });
  });

  test("reads a 409 that names no holder as a stale revision", async () => {
    wireAnswering({ errors: [] }, 409);

    await expect(
      createSegment(client, "it-1", {
        geojson: { coordinates: [], type: "LineString" },
        mode: "linestring",
        name: "Tail",
      }),
    ).rejects.toBeInstanceOf(RevisionConflictError);
  });
});

describe("the waypoint writes", () => {
  /** A waypoint as the itinerary a waypoint write answers holds it. */
  const waypoint = { id: "wp-a", itinerary_id: "it-1", position: 0 };
  const answer = { data: { ...refreshed.data, waypoints: [waypoint] } };

  test("a create answers the waypoint the create names, read out of the itinerary", async () => {
    wireAnswering({ ...answer, extensions: { metadata: { created: { id: "wp-a" } } } }, 201);

    await expect(
      createWaypoint(client, "it-1", {
        geojson: { coordinates: [6, 45], type: "Point" },
        mode: "point",
        position: 0,
      }),
    ).resolves.toMatchObject(waypoint);
  });

  test("an update answers the waypoint it updated, read out of the itinerary", async () => {
    const wire = wireAnswering(answer);

    await expect(updateWaypoint(client, "it-1", "wp-a", { name: "Hut" })).resolves.toMatchObject(
      waypoint,
    );
    expect(requestOf(wire)).toMatchObject({
      body: { name: "Hut" },
      method: "PATCH",
      url: "https://api.test/v1/itineraries/it-1/waypoints/wp-a",
    });
  });
});
