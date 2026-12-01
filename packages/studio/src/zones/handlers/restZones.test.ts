import type { Polygon } from "geojson";
import { expect, test, vi } from "vite-plus/test";

import {
  MountayaBadRequestError,
  MountayaBillingError,
  MountayaConflictError,
  MountayaForbiddenError,
  MountayaNotFoundError,
  type ZoneSource,
  type ZoneUpdateParams,
} from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { failureFromThrown } from "../../bus/rules/errors.js";
import { ZoneSourceRefusedError, zoneSourceRefused } from "../rules/zoneSourceRefusal.js";
import {
  addZoneToCollection,
  createZone,
  deleteZone,
  publishZone,
  removeZoneFromCollection,
  unpublishZone,
  updateZone,
  zoneFeature,
} from "./restZones.js";

// A member the record's type marks required and nullable, which this fixture leaves out, reads
// null as the answer is decoded, so a record is matched by the members it states.

const client = fakeStudioClient();

/**
 * jsonResponse builds a fetch Response carrying application/json at the given
 * status, so the mutation's ok-branch (or its throw) can be exercised.
 */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

/**
 * headerValue reads a header off the RequestInit a mutation built, tolerating
 * both the Headers instance the request assembles and a plain record.
 */
const headerValue = (init: RequestInit | undefined, name: string): string | null => {
  const headers = init?.headers;
  if (headers === undefined) {
    return null;
  }

  // Normalized through Headers because a HeadersInit is legitimately any of three shapes,
  // and the client sends a plain object. Reading only the Headers case reported a missing
  // header that was in fact present, which is a false negative in the test rather than a
  // defect in the code under it.
  return new Headers(headers).get(name);
};

const polygonFeature = {
  geometry: { coordinates: [], type: "Polygon" as const },
  properties: {},
  type: "Feature" as const,
};

test("createZone POSTs the params with the privacy the caller states, and returns the echoed zone", async () => {
  const created = { id: "z-new", level: "warning", mode: "circle" };
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: created }));
  vi.stubGlobal("fetch", fetchSpy);

  const result = await createZone(client, {
    description: "Closure",
    geojson: polygonFeature,
    is_private: true,
    level: "warning",
    mode: "circle",
    name: "Col closure",
  });

  expect(result).toMatchObject(created);
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/zones");
  expect((init as RequestInit | undefined)?.method).toBe("POST");
  expect(headerValue(init as RequestInit, "Content-Type")).toBe("application/json");
  expect((init as RequestInit | undefined)?.credentials).toBe("include");
  expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({
    description: "Closure",
    is_private: true,
    level: "warning",
    mode: "circle",
    name: "Col closure",
  });

  vi.unstubAllGlobals();
});

test("createZone sends a public zone as public", async () => {
  // A zone is public or private as an itinerary is: the value the caller states is the one sent.
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: { id: "z-new" } }));
  vi.stubGlobal("fetch", fetchSpy);

  await createZone(client, {
    geojson: polygonFeature,
    is_private: false,
    level: "info",
    mode: "polygon",
    name: "Open meadow",
  });

  const [, init] = fetchSpy.mock.calls[0] ?? [];
  expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ is_private: false });

  vi.unstubAllGlobals();
});

test("updateZone sends a privacy change alone", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: { id: "z-9" } }));
  vi.stubGlobal("fetch", fetchSpy);

  await updateZone(client, "z-9", { is_private: false });

  const [, init] = fetchSpy.mock.calls[0] ?? [];
  expect(JSON.parse((init as RequestInit).body as string)).toEqual({ is_private: false });

  vi.unstubAllGlobals();
});

test("publishZone POSTs the zone's publication with no body and returns the zone it answers", async () => {
  const published = { id: "z-9", status: "published" };
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: published }));
  vi.stubGlobal("fetch", fetchSpy);

  await expect(publishZone(client, "z-9")).resolves.toMatchObject(published);

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/zones/z-9/publication");
  expect((init as RequestInit | undefined)?.method).toBe("POST");
  expect((init as RequestInit | undefined)?.body).toBeUndefined();

  vi.unstubAllGlobals();
});

test("publishZone throws the 402 an agreement without Map Publishing answers", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          errors: [
            {
              extensions: { code: "PAYMENT_REQUIRED" },
              message: "Map Publishing is not part of this organization's agreement.",
            },
          ],
        },
        402,
      ),
    ),
  );

  await expect(publishZone(client, "z-9")).rejects.toThrow(MountayaBillingError);

  vi.unstubAllGlobals();
});

test("unpublishZone DELETEs the zone's publication and returns the draft it answers", async () => {
  const draft = { id: "z-9", published_at: null, status: "draft" };
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: draft }));
  vi.stubGlobal("fetch", fetchSpy);

  await expect(unpublishZone(client, "z-9")).resolves.toMatchObject(draft);

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/zones/z-9/publication");
  expect((init as RequestInit | undefined)?.method).toBe("DELETE");

  vi.unstubAllGlobals();
});

test("createZone rejects a name another zone of the organization carries as a conflict", async () => {
  // A zone name is unique within its organization, and the API answers a taken one with a
  // 409 naming the zone that holds it. The rejection reaches the handler as the conflict the
  // bus reports as `conflict`, which the zone form words as a taken name.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          errors: [
            {
              extensions: { code: "CONFLICT", metadata: { zone: { id: "z-held" } } },
              message: "A zone with this name already exists.",
            },
          ],
        },
        409,
      ),
    ),
  );

  await expect(
    createZone(client, {
      geojson: polygonFeature,
      is_private: true,
      level: "info",
      mode: "polygon",
      name: "Col closure",
    }),
  ).rejects.toThrow(MountayaConflictError);

  vi.unstubAllGlobals();
});

test("zoneFeature wraps a polygon with no id and an empty property bag", () => {
  // The API mints a zone's feature id and keeps none of its properties, so a write sends
  // neither: whatever the caller's own Feature carried stays behind.
  const geometry = {
    coordinates: [
      [
        [6, 45],
        [6.1, 45],
        [6.1, 45.1],
        [6, 45],
      ],
    ],
    type: "Polygon" as const,
  };

  expect(zoneFeature(geometry)).toEqual({ geometry, properties: {}, type: "Feature" });
  expect(zoneFeature(geometry)).not.toHaveProperty("id");
});

test("zoneFeature leaves a Polygon's bbox and foreign members behind, since the API refuses any member but type and coordinates", () => {
  // RFC 7946 lets a geometry carry a `bbox`, and many exporters write one; the API's Polygon
  // admits no member past `type` and `coordinates`, so either would be a 400 at the geometry.
  const coordinates = [
    [
      [6.78, 45.86],
      [6.8, 45.86],
      [6.8, 45.87],
      [6.78, 45.86],
    ],
  ];
  const geometry: Polygon & { readonly foreign: unknown } = {
    bbox: [6.78, 45.86, 6.8, 45.87],
    coordinates,
    foreign: { source: "exporter" },
    type: "Polygon",
  };

  const feature = zoneFeature(geometry);

  expect(feature.geometry).toEqual({ coordinates, type: "Polygon" });
  expect(Object.keys(feature.geometry).sort()).toEqual(["coordinates", "type"]);
});

test("zoneFeature cuts a position to its first three values, and keeps two and three as they are", () => {
  // A measure past the altitude is a 400 at the position; the altitude is accepted and not kept.
  const geometry = {
    coordinates: [
      [
        [6.78, 45.86, 2400, 17],
        [6.8, 45.86, 2410],
        [6.8, 45.87],
        [6.78, 45.86, 2400, 17],
      ],
      // A hole keeps its place among the rings, cut the same way.
      [
        [6.785, 45.862, 2401, 3, 9],
        [6.79, 45.862],
        [6.79, 45.865],
        [6.785, 45.862, 2401, 3, 9],
      ],
    ],
    type: "Polygon" as const,
  };

  expect(zoneFeature(geometry).geometry.coordinates).toEqual([
    [
      [6.78, 45.86, 2400],
      [6.8, 45.86, 2410],
      [6.8, 45.87],
      [6.78, 45.86, 2400],
    ],
    [
      [6.785, 45.862, 2401],
      [6.79, 45.862],
      [6.79, 45.865],
      [6.785, 45.862, 2401],
    ],
  ]);
  // The caller's geometry is read, never rewritten.
  expect(geometry.coordinates[0]?.[0]).toEqual([6.78, 45.86, 2400, 17]);
});

test("zoneFeature sends a Polygon holding no ring as it is, for the API to refuse", () => {
  expect(zoneFeature({ coordinates: [], type: "Polygon" }).geometry).toEqual({
    coordinates: [],
    type: "Polygon",
  });
});

test("createZone sends a geometry built by zoneFeature with no bbox and no fourth value on the wire", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: { id: "z-new" } }));
  vi.stubGlobal("fetch", fetchSpy);

  await createZone(client, {
    geojson: zoneFeature({
      bbox: [6.78, 45.86, 6.8, 45.87],
      coordinates: [
        [
          [6.78, 45.86, 2400, 17],
          [6.8, 45.86],
          [6.8, 45.87],
          [6.78, 45.86, 2400, 17],
        ],
      ],
      type: "Polygon",
    }),
    is_private: true,
    level: "warning",
    mode: "polygon",
    name: "Col closure",
  });

  const [, init] = fetchSpy.mock.calls[0] ?? [];
  const sent = JSON.parse((init as RequestInit).body as string) as {
    geojson: { geometry: Record<string, unknown> };
  };
  expect(sent.geojson.geometry).toEqual({
    coordinates: [
      [
        [6.78, 45.86, 2400],
        [6.8, 45.86],
        [6.8, 45.87],
        [6.78, 45.86, 2400],
      ],
    ],
    type: "Polygon",
  });

  vi.unstubAllGlobals();
});

test("createZone throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "bad geometry" }, 400)),
  );

  await expect(
    createZone(client, {
      description: "x",
      geojson: polygonFeature,
      is_private: true,
      level: "info",
      mode: "polygon",
      name: "Rockfall",
    }),
  ).rejects.toThrow(MountayaBadRequestError);

  vi.unstubAllGlobals();
});

test("updateZone PATCHes a metadata-only change and returns the echoed zone", async () => {
  const updated = { id: "z-9", level: "resolved" };
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: updated }));
  vi.stubGlobal("fetch", fetchSpy);

  const params: ZoneUpdateParams = { level: "resolved" };
  const result = await updateZone(client, "z-9", params);

  expect(result).toMatchObject(updated);
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/zones/z-9");
  expect((init as RequestInit | undefined)?.method).toBe("PATCH");
  // No geojson in a metadata-only update: the server carries the geometry forward.
  const sent = JSON.parse((init as RequestInit).body as string);
  expect(sent).toEqual({ level: "resolved" });
  expect(sent.geojson).toBeUndefined();

  vi.unstubAllGlobals();
});

test("updateZone forwards a geojson reshape when present", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: { id: "z-9" } }));
  vi.stubGlobal("fetch", fetchSpy);

  await updateZone(client, "z-9", { geojson: polygonFeature, level: "danger" });

  const [, init] = fetchSpy.mock.calls[0] ?? [];
  const sent = JSON.parse((init as RequestInit).body as string);
  expect(sent.geojson).toEqual(polygonFeature);
  expect(sent.level).toBe("danger");

  vi.unstubAllGlobals();
});

test("updateZone surfaces the 409 a taken name produces", async () => {
  // A rename to a name another zone of the organization carries is the one 409 a zone
  // update answers.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {
          errors: [
            {
              extensions: { code: "CONFLICT", metadata: { zone: { id: "z-held" } } },
              message: "A zone with this name already exists.",
            },
          ],
        },
        409,
      ),
    ),
  );

  await expect(updateZone(client, "z-9", { name: "Col closure" })).rejects.toThrow(
    MountayaConflictError,
  );

  vi.unstubAllGlobals();
});

test("deleteZone DELETEs the zone and resolves to void", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await expect(deleteZone(client, "z-9")).resolves.toBeUndefined();
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/zones/z-9");
  expect((init as RequestInit | undefined)?.method).toBe("DELETE");

  vi.unstubAllGlobals();
});

test("deleteZone throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({}, 404)),
  );

  await expect(deleteZone(client, "z-9")).rejects.toThrow(MountayaNotFoundError);

  vi.unstubAllGlobals();
});

test("addZoneToCollection POSTs the zone batch as a JSON body", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await addZoneToCollection(client, "col-1", ["z-1", "z-2"]);

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-1/zones");
  expect((init as RequestInit | undefined)?.method).toBe("POST");
  expect(JSON.parse((init as RequestInit).body as string)).toEqual({ zone_ids: ["z-1", "z-2"] });

  vi.unstubAllGlobals();
});

test("removeZoneFromCollection DELETEs the one zone's own path, with no body", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await removeZoneFromCollection(client, "col-7", "z-9");

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-7/zones/z-9");
  expect((init as RequestInit | undefined)?.method).toBe("DELETE");
  expect((init as RequestInit | undefined)?.body).toBeUndefined();

  vi.unstubAllGlobals();
});

test("addZoneToCollection throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "forbidden" }, 403)),
  );

  await expect(addZoneToCollection(client, "col-1", ["z-1"])).rejects.toThrow(
    MountayaForbiddenError,
  );

  vi.unstubAllGlobals();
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

const savedZone = { id: "zone-9", level: "warning", mode: "circle", name: "Col closure" };

test("createZone reads the zone a made create's Location names, and never sends it again", async () => {
  const spy = answering(
    () => madeAnswer({ location: "/v1/zones/zone-9", status: 201 }),
    () => jsonResponse({ data: savedZone }),
  );

  const created = await createZone(client, {
    is_private: true,
    level: "warning",
    mode: "circle",
    name: "Col closure",
  });

  expect(created).toMatchObject(savedZone);
  expect(requests(spy)).toEqual([
    "POST https://api.test/v1/zones",
    "GET https://api.test/v1/zones/zone-9",
  ]);
  vi.unstubAllGlobals();
});

test("createZone answers null for a made create whose answer names no zone", async () => {
  // A 5xx answered after the zone was written carries no Location: the zone exists, and nothing
  // names it, so the caller reads its listings again rather than creating it a second time.
  const spy = answering(() => madeAnswer({ status: 504 }));

  await expect(
    createZone(client, { is_private: true, level: "warning", mode: "circle", name: "Col" }),
  ).resolves.toBeNull();
  expect(requests(spy)).toEqual(["POST https://api.test/v1/zones"]);
  vi.unstubAllGlobals();
});

test("createZone answers null where the zone a made create names cannot be read", async () => {
  answering(
    () => madeAnswer({ location: "/v1/zones/zone-9", status: 201 }),
    () => jsonResponse({ errors: [{ message: "Gone." }] }, 404),
  );

  await expect(
    createZone(client, { is_private: true, level: "warning", mode: "circle", name: "Col" }),
  ).resolves.toBeNull();
  vi.unstubAllGlobals();
});

test.each([
  ["updateZone", () => updateZone(client, "zone-9", { name: "Renamed" }), "PATCH"],
  ["publishZone", () => publishZone(client, "zone-9"), "POST"],
  ["unpublishZone", () => unpublishZone(client, "zone-9"), "DELETE"],
])("%s answers the zone read again for a write the API made", async (_name, write, method) => {
  const spy = answering(
    () => madeAnswer({ status: 504 }),
    () => jsonResponse({ data: savedZone }),
  );

  await expect(write()).resolves.toMatchObject(savedZone);
  expect(requests(spy).map((request) => request.split(" ")[0])).toEqual([method, "GET"]);
  expect(requests(spy)[1]).toBe("GET https://api.test/v1/zones/zone-9");
  vi.unstubAllGlobals();
});

test.each([
  ["deleteZone", () => deleteZone(client, "zone-9")],
  ["addZoneToCollection", () => addZoneToCollection(client, "col-1", ["zone-9"])],
  ["removeZoneFromCollection", () => removeZoneFromCollection(client, "col-1", "zone-9")],
])("%s resolves as answered for a write the API made, and sends it once", async (_name, write) => {
  const spy = answering(() => madeAnswer());

  await expect(write()).resolves.toBeUndefined();
  expect(spy).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

// The refusals the API answers a zone whose outline it cannot store, as it writes them: the
// first two at the geometry a reader drew, the last at the source an area is computed from.
const OUTLINE_SENTENCE = "The zone's outline crosses itself or is invalid";
const INTRICATE_SENTENCE = "The zone's outline is too intricate to be stored: simplify it";
const SOURCE_SENTENCE =
  "The area computed from this source cannot be stored as a zone: change its location or range, or draw the zone";

/** refusalAt is the `400` the API answers a zone write with, one entry at `path`. */
const refusalAt = (path: string[], message: string): Response =>
  jsonResponse(
    {
      errors: [{ extensions: { code: "VALIDATION_FAILED" }, message, path: ["request", ...path] }],
    },
    400,
  );

const isochrones: ZoneSource = {
  activity: "hiking-and-trail",
  kind: "isochrones",
  location: [6.86, 45.83],
  range: 3600,
  range_type: "time",
};

test.each(
  (
    [
      ["an outline that crosses itself", OUTLINE_SENTENCE],
      ["an outline too intricate to store", INTRICATE_SENTENCE],
    ] as const
  ).flatMap(
    ([what, sentence]) =>
      [
        [
          "createZone",
          what,
          sentence,
          () =>
            createZone(client, {
              geojson: polygonFeature,
              is_private: true,
              level: "info",
              mode: "polygon",
              name: "Couloir",
            }),
        ],
        [
          "updateZone",
          what,
          sentence,
          () => updateZone(client, "zone-9", { geojson: polygonFeature }),
        ],
      ] as const,
  ),
)(
  "%s throws the API's own 400 for %s, its sentence the first entry's",
  async (_name, _what, sentence, write) => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => refusalAt(["body", "geojson", "geometry"], sentence)),
    );

    const thrown = await write().catch((error: unknown) => error);

    // Each is the API's own error, with the sentence a failure carries as its detail, and
    // neither is the refusal of a source.
    expect(thrown).toBeInstanceOf(MountayaBadRequestError);
    expect(thrown).toMatchObject({ errors: [{ message: sentence }], status: 400 });
    expect(failureFromThrown(thrown)).toMatchObject({ code: "invalid-input", detail: sentence });
    expect(zoneSourceRefused(failureFromThrown(thrown))).toBe(false);
    vi.unstubAllGlobals();
  },
);

test.each([
  [
    "createZone",
    () =>
      createZone(client, {
        is_private: true,
        level: "info",
        mode: "polygon",
        name: "An hour on foot",
        source: isochrones,
      }),
  ],
  ["updateZone", () => updateZone(client, "zone-9", { source: isochrones })],
])(
  "%s throws the refusal of a source the API cannot store the area of, under the source's own name",
  async (_name, write) => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => refusalAt(["body", "source"], SOURCE_SENTENCE)),
    );

    const thrown = await write().catch((error: unknown) => error);

    // The API's sentence is the refusal's detail, and the API's own error its cause.
    expect(thrown).toBeInstanceOf(ZoneSourceRefusedError);
    expect(thrown).toMatchObject({ detail: SOURCE_SENTENCE, status: 400 });
    expect((thrown as Error).cause).toBeInstanceOf(MountayaBadRequestError);

    // Any bus reads it as an input the reader can change, with the sentence to show, and the form
    // reads from it that the source is what was refused.
    const failure = failureFromThrown(thrown);
    expect(failure).toMatchObject({ code: "invalid-input", detail: SOURCE_SENTENCE, ok: false });
    expect(zoneSourceRefused(failure)).toBe(true);
    vi.unstubAllGlobals();
  },
);

test("updateZone names the source for a refusal of one of its members, and no other field's", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => refusalAt(["body", "source", "range"], "Too far.")),
  );
  await expect(updateZone(client, "zone-9", { source: isochrones })).rejects.toThrow(
    ZoneSourceRefusedError,
  );

  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => refusalAt(["body", "name"], "Too short.")),
  );
  await expect(updateZone(client, "zone-9", { name: "x" })).rejects.toThrow(
    MountayaBadRequestError,
  );
  vi.unstubAllGlobals();
});
