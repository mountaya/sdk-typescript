import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaApiError, MountayaForbiddenError, MountayaServerError } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  disableItineraryShareLink,
  fetchItineraryShareLink,
  mintItineraryShareLink,
  rotateItineraryShareLink,
} from "./restItineraries.js";

const client = fakeStudioClient();

/** When the link a case answers was set, as the wire spells an instant. */
const CREATED_AT = "2026-05-12T09:14:07Z";

/** jsonResponse builds a JSON Response with the given body + status. */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

// `unstubGlobals` puts `fetch` back before each test; the clock is this file's to hand back.
afterEach(() => {
  vi.useRealTimers();
});

test("mintItineraryShareLink POSTs the share-link path with no body and resolves the link", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: { created_at: CREATED_AT, share_token: "share_0123456789abcdef0123456789abcdef" },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const result = await mintItineraryShareLink(client, "it-1");

  expect(result).toEqual({
    created_at: new Date(CREATED_AT),
    share_token: "share_0123456789abcdef0123456789abcdef",
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/itineraries/it-1/share-link");
  expect((init as RequestInit | undefined)?.method).toBe("POST");
  // A bodyless POST: the itinerary id in the path is the whole request.
  expect((init as RequestInit | undefined)?.body).toBeUndefined();
  // The default session strategy authenticates via the owner's cookie, never a header.
  expect((init as RequestInit | undefined)?.credentials).toBe("include");
});

test("rotateItineraryShareLink POSTs the rotate path and resolves the fresh token", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: { created_at: CREATED_AT, share_token: "share_ffffffffffffffffffffffffffffffff" },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const result = await rotateItineraryShareLink(client, "it-1");

  expect(result.share_token).toBe("share_ffffffffffffffffffffffffffffffff");
  expect(fetchSpy.mock.calls[0]?.[0]).toBe(
    "https://api.test/v1/itineraries/it-1/share-link/rotate",
  );
  expect((fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined)?.method).toBe("POST");
});

test("disableItineraryShareLink DELETEs the share-link path and resolves void on a 200 success envelope", async () => {
  // The success envelope carries no data; the fetcher resolves void without reading the body.
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: null }, 200));
  vi.stubGlobal("fetch", fetchSpy);

  await expect(disableItineraryShareLink(client, "it-1")).resolves.toBeUndefined();
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/it-1/share-link");
  expect((fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined)?.method).toBe("DELETE");
});

test("mint and rotate throw a typed API error carrying the refusal's status", async () => {
  // The refusal a viewer actually meets: minting is open to them, rotating is not. The
  // throw has to be the STRUCTURED one: the tool bus classifies a typed API error's
  // status into a code (403 → "forbidden") and lifts the server's own already-localized
  // sentence onto the result, and a plain Error would collapse both into "internal".
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse({ errors: [{ message: "You cannot manage this itinerary's link." }] }, 403),
    ),
  );

  await expect(mintItineraryShareLink(client, "it-x")).rejects.toThrow(MountayaForbiddenError);
  await expect(rotateItineraryShareLink(client, "it-x")).rejects.toMatchObject({
    errors: [{ message: "You cannot manage this itinerary's link." }],
    status: 403,
  });
  await expect(rotateItineraryShareLink(client, "it-x")).rejects.toBeInstanceOf(MountayaApiError);
});

test("disable throws a typed API error carrying the refusal's status", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse({ errors: [{ message: "This itinerary no longer exists." }] }, 404),
    ),
  );

  await expect(disableItineraryShareLink(client, "gone")).rejects.toBeInstanceOf(MountayaApiError);
  await expect(disableItineraryShareLink(client, "gone")).rejects.toMatchObject({
    status: 404,
  });
});

test("an empty token fails the boundary parse rather than resolving", async () => {
  // An empty string parses as a string, so without the non-empty bound a rotate would
  // resolve "" and the dialog would report a successful reset while still displaying the
  // URL that write had just retired. Refusing it here is what keeps the two apart.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      jsonResponse({ data: { created_at: CREATED_AT, share_token: "" } }),
    ),
  );

  await expect(rotateItineraryShareLink(client, "it-1")).rejects.toThrow();
  await expect(mintItineraryShareLink(client, "it-1")).rejects.toThrow();
});

test("a non-ok response with no envelope still throws the contextual error", async () => {
  // A body the envelope schema cannot parse (a proxy's bare 502, an empty response) has
  // no entries to lift, so the fetcher falls back to a plain Error. The message keeps
  // the `${context}: ${status}` convention either way, which is what analytics reads.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(null, { status: 502 })),
  );
  // A 502 is retried with backoff before it surfaces. The waits are the client's policy and
  // its own suite's subject, so the fake clock runs them out rather than the wall clock.
  vi.useFakeTimers();

  const typed = expect(disableItineraryShareLink(client, "gone")).rejects.toThrow(
    MountayaServerError,
  );
  const shaped = expect(disableItineraryShareLink(client, "gone")).rejects.toMatchObject({
    errors: [],
    status: 502,
  });
  await vi.runAllTimersAsync();

  await typed;
  await shaped;
});

test("fetchItineraryShareLink GETs the share-link path and resolves the link set", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () =>
    jsonResponse({
      data: { created_at: CREATED_AT, share_token: "share_0123456789abcdef0123456789abcdef" },
    }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  await expect(fetchItineraryShareLink(client, "it-1")).resolves.toEqual({
    created_at: new Date(CREATED_AT),
    share_token: "share_0123456789abcdef0123456789abcdef",
  });
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://api.test/v1/itineraries/it-1/share-link");
  expect((fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined)?.method).toBe("GET");
});

test("fetchItineraryShareLink resolves null for an itinerary with no link, and sets none", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: null }));
  vi.stubGlobal("fetch", fetchSpy);

  await expect(fetchItineraryShareLink(client, "it-1")).resolves.toBeNull();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});
