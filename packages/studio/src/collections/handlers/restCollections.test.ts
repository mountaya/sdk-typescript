import { expect, test, vi } from "vite-plus/test";

import {
  type CollectionCreateParams,
  type CollectionUpdateParams,
  MountayaConflictError,
  MountayaForbiddenError,
  MountayaNotFoundError,
} from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  addItineraryToCollection,
  createCollection,
  deleteCollection,
  removeItineraryFromCollection,
  setItineraryPositionInCollection,
  updateCollection,
} from "./restCollections.js";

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
  // and the client sends a plain object. Reading only the Headers case would report a missing
  // header that is in fact present: a false negative in the test, not a defect under it.
  return new Headers(headers).get(name);
};

test("addItineraryToCollection POSTs the itinerary batch as a JSON body", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await addItineraryToCollection(client, "col-1", ["it-1", "it-2"]);

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-1/itineraries");
  expect((init as RequestInit | undefined)?.method).toBe("POST");
  expect(headerValue(init as RequestInit, "Content-Type")).toBe("application/json");
  expect((init as RequestInit | undefined)?.credentials).toBe("include");
  expect(JSON.parse((init as RequestInit).body as string)).toEqual({
    itinerary_ids: ["it-1", "it-2"],
  });

  vi.unstubAllGlobals();
});

test("addItineraryToCollection throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "forbidden" }, 403)),
  );

  await expect(addItineraryToCollection(client, "col-1", ["it-1"])).rejects.toThrow(
    MountayaForbiddenError,
  );

  vi.unstubAllGlobals();
});

test("removeItineraryFromCollection DELETEs the one itinerary's own path, with no body", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await removeItineraryFromCollection(client, "col-7", "it-9");

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-7/itineraries/it-9");
  expect((init as RequestInit | undefined)?.method).toBe("DELETE");
  expect((init as RequestInit | undefined)?.body).toBeUndefined();

  vi.unstubAllGlobals();
});

test("removeItineraryFromCollection throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({}, 404)),
  );

  await expect(removeItineraryFromCollection(client, "col-7", "it-9")).rejects.toThrow(
    MountayaNotFoundError,
  );

  vi.unstubAllGlobals();
});

test("setItineraryPositionInCollection PATCHes the itinerary's new position", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await setItineraryPositionInCollection(client, "col-1", "it-1", 2);

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-1/itineraries/it-1");
  expect((init as RequestInit | undefined)?.method).toBe("PATCH");
  expect(headerValue(init as RequestInit, "Content-Type")).toBe("application/json");
  expect((init as RequestInit | undefined)?.credentials).toBe("include");
  expect(JSON.parse((init as RequestInit).body as string)).toEqual({ position: 2 });

  vi.unstubAllGlobals();
});

test("setItineraryPositionInCollection throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "forbidden" }, 403)),
  );

  await expect(setItineraryPositionInCollection(client, "col-1", "it-1", 2)).rejects.toThrow(
    MountayaForbiddenError,
  );

  vi.unstubAllGlobals();
});

test("createCollection POSTs the params and returns the echoed collection", async () => {
  // The echo is parsed down to the two fields a caller consumes: the id it chains
  // further writes against, and the organization whose listing it evicts. Extra
  // wire fields are dropped by the non-strict parse, like every read path.
  const created = { id: "col-new", name: "Winter Tours", organization_id: "org-1" };
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: created }));
  vi.stubGlobal("fetch", fetchSpy);

  const params: CollectionCreateParams = {
    description: "Ski mountaineering routes",
    is_private: true,
    name: "Winter Tours",
  };
  const result = await createCollection(client, params);

  expect(result).toEqual({ id: "col-new", organization_id: "org-1" });
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections");
  expect((init as RequestInit | undefined)?.method).toBe("POST");
  expect(JSON.parse((init as RequestInit).body as string)).toEqual(params);

  vi.unstubAllGlobals();
});

test("createCollection accepts the echo of a PERSONAL collection, which names no organization", async () => {
  // A personal collection belongs to no organization, so its echo carries a null
  // organization. That is a value rather than a malformed echo: refusing it would
  // report a persisted create as a failure.
  const created = { id: "col-mine", name: "My tours", organization_id: null };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ data: created })),
  );

  const result = await createCollection(client, { is_private: true, name: "My tours" });

  expect(result).toEqual({ id: "col-mine", organization_id: null });

  vi.unstubAllGlobals();
});

test("createCollection surfaces the 409 a duplicate name produces", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "name taken" }, 409)),
  );

  await expect(
    createCollection(client, { description: "", is_private: false, name: "Dup" }),
  ).rejects.toThrow(MountayaConflictError);

  vi.unstubAllGlobals();
});

test("updateCollection PATCHes the params and returns the echoed collection", async () => {
  const updated = { id: "col-1", name: "Renamed", organization_id: "org-1" };
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: updated }));
  vi.stubGlobal("fetch", fetchSpy);

  const params: CollectionUpdateParams = {
    description: "Updated description",
    is_private: false,
    name: "Renamed",
  };
  const result = await updateCollection(client, "col-1", params);

  expect(result).toEqual({ id: "col-1", organization_id: "org-1" });
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-1");
  expect((init as RequestInit | undefined)?.method).toBe("PATCH");
  expect(headerValue(init as RequestInit, "Content-Type")).toBe("application/json");
  expect(JSON.parse((init as RequestInit).body as string)).toEqual(params);

  vi.unstubAllGlobals();
});

test("updateCollection surfaces the 409 a duplicate name produces", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "name taken" }, 409)),
  );

  await expect(
    updateCollection(client, "col-1", { description: "", is_private: false, name: "Dup" }),
  ).rejects.toThrow(MountayaConflictError);

  vi.unstubAllGlobals();
});

test("deleteCollection DELETEs the collection by id", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: {} }));
  vi.stubGlobal("fetch", fetchSpy);

  await deleteCollection(client, "col-9");

  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/collections/col-9");
  expect((init as RequestInit | undefined)?.method).toBe("DELETE");
  expect((init as RequestInit | undefined)?.credentials).toBe("include");

  vi.unstubAllGlobals();
});

test("deleteCollection throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ error: "forbidden" }, 403)),
  );

  await expect(deleteCollection(client, "col-9")).rejects.toThrow(MountayaForbiddenError);

  vi.unstubAllGlobals();
});

test("a write whose echo cannot be read rejects with an error of the package's family that says the write landed", async () => {
  // The request was accepted, so the collection exists or holds its new name. What failed is
  // reading the answer, and the error says so: a schema error here would read as the caller's
  // input being refused, for a change that was persisted. The organization is a number, which its
  // type cannot hold: left out, it would read null, which its type can.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse({ data: { id: "col-new", organization_id: 42 } })),
  );

  const created = await createCollection(client, { is_private: true, name: "Alps" }).then(
    () => null,
    (error: unknown) => error,
  );
  const updated = await updateCollection(client, "col-1", { name: "Alps" }).then(
    () => null,
    (error: unknown) => error,
  );

  expect(created).toBeInstanceOf(MountayaElementsError);
  expect(created).toMatchObject({
    message:
      "create collection: the write landed, and its answer could not be read " +
      "(data.organization_id). Read the collections again before retrying.",
  });
  expect(updated).toBeInstanceOf(MountayaElementsError);
  expect(updated).toMatchObject({
    message:
      "update collection: the write landed, and its answer could not be read " +
      "(data.organization_id). Read the collections again before retrying.",
  });
});

test("a write answered by no envelope at all names the whole answer as what it could not read", async () => {
  // The schema's issue for an answer that is not an object has an empty path, and an empty path
  // names nothing: the message says the answer as a whole is what went unread.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => jsonResponse("nothing", 201)),
  );

  const created = await createCollection(client, { is_private: true, name: "Alps" }).then(
    () => null,
    (error: unknown) => error,
  );

  expect(created).toBeInstanceOf(MountayaElementsError);
  expect(created).toMatchObject({
    message:
      "create collection: the write landed, and its answer could not be read " +
      "(the whole answer). Read the collections again before retrying.",
  });
});

/** The 409 a repeat of a write's key answers once the write was made, with `metadata` about it. */
const madeAnswer = (metadata?: Readonly<Record<string, unknown>>): Response =>
  jsonResponse(
    {
      errors: [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "Made." }],
      ...(metadata === undefined ? {} : { extensions: { metadata } }),
    },
    409,
  );

/** A fetch answering each call with the next of `answers`. */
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

test("createCollection answers the collection a made create's Location names, in the organization asked for", async () => {
  const spy = answering(() => madeAnswer({ location: "/v1/collections/col-9", status: 201 }));

  await expect(
    createCollection(client, { is_private: false, name: "Rides", organization_id: "org-2" }),
  ).resolves.toEqual({ id: "col-9", organization_id: "org-2" });
  await expect(
    (async () => {
      answering(() => madeAnswer({ location: "/v1/collections/col-8", status: 201 }));

      return createCollection(client, { is_private: true, name: "Mine" });
    })(),
  ).resolves.toEqual({ id: "col-8", organization_id: null });
  expect(spy).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

test("createCollection answers null for a made create whose answer names nothing", async () => {
  const spy = answering(() => madeAnswer({ status: 504 }));

  await expect(createCollection(client, { is_private: false, name: "Rides" })).resolves.toBeNull();
  expect(spy).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

test("updateCollection answers the collection read again for an update the API made", async () => {
  const spy = answering(
    () => madeAnswer({ status: 504 }),
    () => jsonResponse({ data: { id: "col-1", name: "Renamed", organization_id: "org-1" } }),
  );

  await expect(updateCollection(client, "col-1", { name: "Renamed" })).resolves.toEqual({
    id: "col-1",
    organization_id: "org-1",
  });
  expect(spy.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`)).toEqual([
    "PATCH https://api.test/v1/collections/col-1",
    "GET https://api.test/v1/collections/col-1",
  ]);
  vi.unstubAllGlobals();
});

test.each([
  ["deleteCollection", () => deleteCollection(client, "col-1")],
  ["addItineraryToCollection", () => addItineraryToCollection(client, "col-1", ["itin-1"])],
  ["removeItineraryFromCollection", () => removeItineraryFromCollection(client, "col-1", "itin-1")],
  [
    "setItineraryPositionInCollection",
    () => setItineraryPositionInCollection(client, "col-1", "itin-1", 2),
  ],
])("%s resolves as answered for a write the API made, sent once", async (_name, write) => {
  const spy = answering(() => madeAnswer());

  await expect(write()).resolves.toBeUndefined();
  expect(spy).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
