import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  type ItineraryCreateParams,
  type ItineraryDuplicateParams,
  MountayaApiError,
  MountayaBadRequestError,
  MountayaNotFoundError,
  type SegmentCreateParams,
  type SegmentGroupCreateParams,
  type WaypointCreateParams,
} from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { lockHolderOf } from "../../bus/rules/errors.js";
import { RevisionConflictError, SegmentDeleteNotEdgeError } from "../../data/rules/restErrors.js";
import {
  createItinerary,
  createSegment,
  createSegmentGroup,
  createWaypoint,
  deleteSegment,
  deleteSegmentGroup,
  deleteWaypoint,
  duplicateItinerary,
  publishItinerary,
  unpublishItinerary,
  updateSegmentGroup,
  updateWaypoint,
} from "./restItineraries.js";

const client = fakeStudioClient();

/**
 * jsonResponse builds a fetch Response shaped the way the API answers, so the client's
 * transport decodes the instants its operation declares to a Date on the way through.
 */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

/** emptyResponse models the body-less success envelope a delete returns. */
const emptyResponse = (status = 200): Response => new Response(null, { status });

/**
 * notLastEnvelope is the refusal the API answers for a delete of an interior segment, under a
 * 409: CONFLICT and the server's own sentence, naming no lock holder.
 */
const notLastEnvelope = {
  errors: [
    {
      extensions: { code: "CONFLICT" },
      message: "Only the first or last segment of an itinerary can be deleted",
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test("createItinerary posts the params and returns the echoed shell", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({ data: { id: "it-1", name: "New Tour", segments: [], waypoints: [] } }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const params: ItineraryCreateParams = {
    activity_id: "activity-1",
    is_private: false,
    name: "New Tour",
  };
  const itinerary = await createItinerary(client, params);

  expect(itinerary?.id).toBe("it-1");
  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries");
  expect(call?.[1]?.method).toBe("POST");
  expect(JSON.parse(String(call?.[1]?.body))).toEqual(params);
});

test("createSegment posts to the segments path and returns the segment the create names", async () => {
  // The create answers the whole itinerary and names the segment it made at
  // `extensions.metadata.created.id`, which is the one read out of it.
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse(
      {
        data: {
          id: "it-1",
          segments: [
            { id: "seg-0", itinerary_id: "it-1", position: 0 },
            { id: "seg-1", itinerary_id: "it-1", position: 1 },
          ],
          waypoints: [],
        },
        extensions: { metadata: { created: { id: "seg-1" } } },
      },
      201,
    ),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const params: SegmentCreateParams = {
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [7, 46],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "linestring",
    name: "Day 1",
  };
  const segment = await createSegment(client, "it-1", params);

  expect(segment.id).toBe("seg-1");
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/it-1/segments");
  expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
});

test("createSegment throws RevisionConflictError on a 409", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ errors: [] }, 409)),
  );

  const params: SegmentCreateParams = {
    geojson: {
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "MultiPoint",
    },
    mode: "directions",
    name: "Day 1",
  };

  await expect(createSegment(client, "it-1", params)).rejects.toBeInstanceOf(RevisionConflictError);
});

test("deleteSegment resolves on success and targets the segment path with DELETE", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => emptyResponse());
  vi.stubGlobal("fetch", fetchSpy);

  await expect(deleteSegment(client, "it-1", "seg-1")).resolves.toBeUndefined();

  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/segments/seg-1");
  expect(call?.[1]?.method).toBe("DELETE");
});

test("deleteSegment throws SegmentDeleteNotEdgeError on the refusal of an interior segment", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse(notLastEnvelope, 409)),
  );

  await expect(deleteSegment(client, "it-1", "seg-mid")).rejects.toBeInstanceOf(
    SegmentDeleteNotEdgeError,
  );
});

test("deleteSegment throws RevisionConflictError on a 409 that names no cause", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ errors: [] }, 409)),
  );

  await expect(deleteSegment(client, "it-1", "seg-1")).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
});

test("deleteSegment throws a generic error on an unrelated 400", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse({ errors: [{ extensions: { code: "BAD_REQUEST" }, message: "nope" }] }, 400),
    ),
  );

  const error = await deleteSegment(client, "it-1", "seg-1").catch((thrown) => thrown);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(SegmentDeleteNotEdgeError);
});

test("createSegmentGroup posts to the groups path and returns the refreshed itinerary", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({ data: { groups: [{ id: "grp-1" }], id: "it-1", segments: [], waypoints: [] } }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const params: SegmentGroupCreateParams = {
    color: "#ff0000",
    name: "Day 1",
    segment_ids: ["seg-1", "seg-2"],
  };
  const itinerary = await createSegmentGroup(client, "it-1", params);

  // The whole itinerary comes back, not the group: creating one rewrites the
  // group_id of every member, so a group-only response would leave them stale.
  expect(itinerary.groups[0]?.id).toBe("grp-1");
  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/segment-groups");
  expect(call?.[1]?.method).toBe("POST");
  expect(JSON.parse(String(call?.[1]?.body))).toEqual(params);
});

test("createSegmentGroup throws on a 400 refusing a non-contiguous run", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse({ errors: [{ message: "segments.group_not_contiguous" }] }, 400),
    ),
  );

  await expect(
    createSegmentGroup(client, "it-1", {
      color: "#ff0000",
      name: "Day 1",
      segment_ids: ["seg-1", "seg-3"],
    }),
  ).rejects.toThrow(MountayaBadRequestError);
});

test("updateSegmentGroup patches the group path and returns the refreshed itinerary", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({ data: { groups: [{ id: "grp-1" }], id: "it-1", segments: [], waypoints: [] } }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  await updateSegmentGroup(client, "it-1", "grp-1", { name: "Stage 2" });

  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/segment-groups/grp-1");
  expect(call?.[1]?.method).toBe("PATCH");
});

test("deleteSegmentGroup returns the refreshed itinerary rather than nothing", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({ data: { groups: [], id: "it-1", segments: [], waypoints: [] } }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  // Unlike a segment/waypoint delete, dissolving a group answers with the whole
  // itinerary so the caller sees the cleared group_id on every former member.
  const itinerary = await deleteSegmentGroup(client, "it-1", "grp-1");

  expect(itinerary.groups).toEqual([]);
  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/segment-groups/grp-1");
  expect(call?.[1]?.method).toBe("DELETE");
});

test("deleteSegmentGroup throws RevisionConflictError on a 409", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ errors: [] }, 409)),
  );

  await expect(deleteSegmentGroup(client, "it-1", "grp-1")).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
});

test("duplicateItinerary posts the selection and returns the created copy", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({ data: { groups: [], id: "it-2", segments: [], waypoints: [] } }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const params: ItineraryDuplicateParams = {
    name: "Tour (copy)",
    organization_id: "org-2",
    segment_ids: ["seg-1", "seg-2"],
    waypoint_ids: ["wp-1"],
  };
  const copy = await duplicateItinerary(client, "it-1", params);

  expect(copy?.id).toBe("it-2");
  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/duplicate");
  expect(call?.[1]?.method).toBe("POST");
  expect(JSON.parse(String(call?.[1]?.body))).toEqual(params);
});

test("duplicateItinerary leaves an omitted list out of the body and sends an empty one as it is", async () => {
  // The API reads an absent list as the whole source and an empty one as none, so a list left
  // undefined must not reach the wire as anything at all.
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({ data: { groups: [], id: "it-2", segments: [], waypoints: [] } }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  await duplicateItinerary(client, "it-1", {
    name: "Tour (copy)",
    organization_id: undefined,
    segment_ids: undefined,
    waypoint_ids: [],
  });

  const body: unknown = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
  expect(body).toStrictEqual({ name: "Tour (copy)", waypoint_ids: [] });
});

test("publishItinerary posts with no body and returns the published itinerary", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: {
        groups: [],
        has_unpublished_changes: false,
        id: "it-1",
        segments: [],
        status: "published",
        waypoints: [],
      },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const itinerary = await publishItinerary(client, "it-1");

  expect(itinerary.status).toBe("published");
  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/publication");
  expect(call?.[1]?.method).toBe("POST");
  expect(call?.[1]?.body).toBeUndefined();
});

test("publishItinerary throws RevisionConflictError on a 409 that names no lock holder", async () => {
  // The contract's 409 with no holder in its metadata: another writer reached the itinerary
  // first. The shared segment-write classifier maps it to the conflict error a refetch answers.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ errors: [] }, 409)),
  );

  await expect(publishItinerary(client, "it-1")).rejects.toBeInstanceOf(RevisionConflictError);
});

test("publishItinerary throws RevisionConflictError on the 409 that refuses an itinerary with no segments", async () => {
  // The contract answers a publish with nothing to serve with a 409 coded CONFLICT, naming no
  // field and no holder. It reads as the stale revision a refetch answers: the refetched chain
  // shows the itinerary holds no segment, and the API's sentence stays on the cause.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          errors: [
            {
              extensions: { code: "CONFLICT" },
              message: "Add at least one segment before publishing",
            },
          ],
        },
        409,
      ),
    ),
  );

  const refusal = await publishItinerary(client, "it-1").then(
    () => undefined,
    (error: unknown) => error,
  );

  expect(refusal).toBeInstanceOf(RevisionConflictError);
  expect(lockHolderOf(refusal)).toBeUndefined();
  expect((refusal as RevisionConflictError).cause).toBeInstanceOf(MountayaApiError);
  expect(((refusal as RevisionConflictError).cause as MountayaApiError).status).toBe(409);
});

test("publishItinerary rejects a 400 as the client's error, never as a revision conflict", async () => {
  // A 400 is a malformed request, never a state of the itinerary: it is re-thrown as it came.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse(
        { errors: [{ extensions: { code: "VALIDATION_FAILED" }, message: "Bad request" }] },
        400,
      ),
    ),
  );

  const refusal = await publishItinerary(client, "it-1").then(
    () => undefined,
    (error: unknown) => error,
  );

  expect(refusal).toBeInstanceOf(MountayaBadRequestError);
  expect(refusal).not.toBeInstanceOf(RevisionConflictError);
});

test("publishItinerary rejects a 409 that names a lock holder with the client's error and its holder", async () => {
  // A held collaboration lock, an edit a member has not committed, names that member at
  // `extensions.metadata.holder.id`. It is no stale revision: the error is re-thrown as it
  // came, so the tool bus reads the holder off it and answers `collab-locked`.
  const holderId = "8f14e45f-ceea-467a-9575-3f1b1a2d9c47";
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          errors: [
            {
              extensions: { code: "CONFLICT" },
              message: "Another member is editing this itinerary.",
            },
          ],
          extensions: { metadata: { holder: { id: holderId } } },
        },
        409,
      ),
    ),
  );

  const refusal = await publishItinerary(client, "it-1").then(
    () => undefined,
    (error: unknown) => error,
  );

  expect(refusal).toBeInstanceOf(MountayaApiError);
  expect(refusal).not.toBeInstanceOf(RevisionConflictError);
  expect(lockHolderOf(refusal)).toBe(holderId);
});

test("unpublishItinerary deletes the publication and returns the itinerary back on draft", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: {
        groups: [],
        has_unpublished_changes: false,
        id: "it-1",
        published_at: null,
        segments: [],
        status: "draft",
        waypoints: [],
      },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const itinerary = await unpublishItinerary(client, "it-1");

  // The same path its twin posts to, with the method carrying the direction, so a reader
  // checking which verb withdraws has one URL to look at rather than two.
  expect(itinerary.status).toBe("draft");
  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/publication");
  expect(call?.[1]?.method).toBe("DELETE");
  expect(call?.[1]?.body).toBeUndefined();
});

test("unpublishItinerary lets a 404 through as the client's own error", async () => {
  // The asymmetry with publish, pinned. Withdrawal declares no 409 and no 400, so there is
  // no chain-shape refusal to translate: running it through the segment-write classifier
  // would add a domain meaning the operation does not have. A 404 is an itinerary the caller
  // cannot see, which already carries the server's sentence.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ errors: [] }, 404)),
  );

  await expect(unpublishItinerary(client, "it-1")).rejects.toBeInstanceOf(MountayaNotFoundError);
});

test("createWaypoint posts to the waypoints path and returns the waypoint the create names", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse(
      {
        data: {
          id: "it-1",
          segments: [],
          waypoints: [
            { id: "wp-0", itinerary_id: "it-1", position: 0 },
            { id: "wp-1", itinerary_id: "it-1", position: 1 },
          ],
        },
        extensions: { metadata: { created: { id: "wp-1" } } },
      },
      201,
    ),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const params: WaypointCreateParams = {
    geojson: { coordinates: [6.9, 45.9], type: "Point" },
    icon: "droplet",
    mode: "poi",
    position: 0,
  };
  const waypoint = await createWaypoint(client, "it-1", params);

  expect(waypoint.id).toBe("wp-1");
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/it-1/waypoints");
  expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
});

test("updateWaypoint patches the waypoint path and returns the moved waypoint, read out of the itinerary", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: {
        id: "it-1",
        segments: [],
        waypoints: [{ id: "wp-1", itinerary_id: "it-1", position: 0 }],
      },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const waypoint = await updateWaypoint(client, "it-1", "wp-1", {
    geojson: { coordinates: [6.9, 45.9], type: "Point" },
  });

  expect(waypoint.id).toBe("wp-1");
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/it-1/waypoints/wp-1");
  expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("PATCH");
});

test("deleteWaypoint resolves on success and targets the waypoint path with DELETE", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => emptyResponse());
  vi.stubGlobal("fetch", fetchSpy);

  await expect(deleteWaypoint(client, "it-1", "wp-1")).resolves.toBeUndefined();

  const call = fetchSpy.mock.calls[0];
  expect(call?.[0]).toBe("https://api.test/v1/itineraries/it-1/waypoints/wp-1");
  expect(call?.[1]?.method).toBe("DELETE");
});

test("deleteWaypoint throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "not found" }, 404)),
  );

  await expect(deleteWaypoint(client, "it-1", "missing")).rejects.toThrow(MountayaNotFoundError);
});

/**
 * madeAnswer is the 409 a repeat of a write's key is answered with once the write was made and
 * its answer cannot be given again, its first answer described by `metadata`.
 */
const madeAnswer = (metadata?: Readonly<Record<string, unknown>>): Response =>
  jsonResponse(
    {
      errors: [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "Made." }],
      ...(metadata === undefined ? {} : { extensions: { metadata } }),
    },
    409,
  );

/** A fetch that answers each call with the next of `answers`, recording what was asked. */
const answering = (...answers: (() => Response)[]) => {
  const spy = vi.fn<typeof fetch>(async () => {
    const next = answers.shift();
    if (next === undefined) {
      throw new Error("no answer left for this call");
    }

    return next();
  });
  vi.stubGlobal("fetch", spy);

  return spy;
};

/** The method and path each call of a fetch spy asked for. */
const requests = (spy: ReturnType<typeof answering>) =>
  spy.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);

/** The itinerary a read answers once a made write is read again. */
const savedItinerary = {
  groups: [],
  id: "it-9",
  name: "Saved Tour",
  segments: [],
  status: "published",
  waypoints: [],
};

/** The two creates whose answer names a new itinerary, each sent through its own path. */
const madeCreates = [
  {
    name: "createItinerary",
    path: "POST https://api.test/v1/itineraries",
    write: () =>
      createItinerary(client, { activity_id: "activity-1", is_private: true, name: "Saved Tour" }),
  },
  {
    name: "duplicateItinerary",
    path: "POST https://api.test/v1/itineraries/it-1/duplicate",
    write: () => duplicateItinerary(client, "it-1", { name: "Saved Tour" }),
  },
];

test.each(madeCreates)(
  "$name reads the itinerary a made write's Location names, and never sends it again",
  async ({ path, write }) => {
    const spy = answering(
      () => madeAnswer({ location: "/v1/itineraries/it-9", status: 201 }),
      () => jsonResponse({ data: savedItinerary }),
    );

    const created = await write();

    expect(created?.id).toBe("it-9");
    expect(requests(spy)).toEqual([path, "GET https://api.test/v1/itineraries/it-9"]);
  },
);

test.each(madeCreates)(
  "$name answers null for a made write whose answer names nothing, and sends it once",
  async ({ path, write }) => {
    // A 5xx answered after the itinerary was written carries no Location: it exists, and nothing
    // names it, so the caller reads its listings again rather than making it a second time.
    const spy = answering(() => madeAnswer({ status: 504 }));

    await expect(write()).resolves.toBeNull();
    expect(requests(spy)).toEqual([path]);
  },
);

test.each(madeCreates)(
  "$name answers null where the itinerary a made write names cannot be read",
  async ({ write }) => {
    const spy = answering(
      () => madeAnswer({ location: "/v1/itineraries/it-9", status: 201 }),
      () => jsonResponse({ errors: [{ message: "Gone." }] }, 404),
    );

    await expect(write()).resolves.toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
  },
);

test.each([
  ["publishItinerary", () => publishItinerary(client, "it-9"), "POST"],
  ["unpublishItinerary", () => unpublishItinerary(client, "it-9"), "DELETE"],
])(
  "%s answers the itinerary read again for a write the API made, and sends it once",
  async (_name, write, method) => {
    const spy = answering(
      () => madeAnswer({ status: 504 }),
      () => jsonResponse({ data: savedItinerary }),
    );

    const itinerary = await write();

    // The draft surface is read, which carries the publication the write left.
    expect(itinerary.status).toBe("published");
    expect(requests(spy)).toEqual([
      `${method} https://api.test/v1/itineraries/it-9/publication`,
      "GET https://api.test/v1/itineraries/it-9",
    ]);
  },
);

test("publishItinerary lets the read of a made publication fail as the read's own error", async () => {
  // The publication was made. A read that fails is a failure of the read, not of the write, and
  // it is never answered by sending the publication again.
  const spy = answering(
    () => madeAnswer({ status: 504 }),
    () => jsonResponse({ errors: [{ message: "Gone." }] }, 404),
  );

  await expect(publishItinerary(client, "it-9")).rejects.toBeInstanceOf(MountayaNotFoundError);
  expect(spy).toHaveBeenCalledTimes(2);
});
