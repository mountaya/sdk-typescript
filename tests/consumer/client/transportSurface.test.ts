/**
 * What `MountayaTransport` publishes to the things that are not operations.
 *
 * Some of its members exist for a caller the operation table cannot serve: a renderer that
 * fetches tiles on MapLibre's schedule, a stream that owns its own `fetch`, a query cache that
 * has to keep one credential's answers away from another's, and an export that arrives as
 * bytes with a filename. Each is a projection, and a projection's failures are quiet by
 * construction: it hands back something plausible rather than refusing.
 *
 * The one that is a security property is `mapCredential`. A transport built with a secret key
 * must project nothing, so the mistake yields an unauthenticated map rather than a key in a
 * bundle; a getter over the credential would leak it, which is why it is a projection at all.
 * `credentialScope` is the second: a share link uses its first read as the token's
 * authorization probe, so an entry seeded under a different credential would let a rotated or
 * foreign token resolve out of cache without ever reaching the platform.
 *
 * `requestBinary` is here for the opposite reason: nothing about it is a security property
 * and everything about it is easy to get subtly wrong once per integration. The two
 * `Content-Disposition` forms have to be tried in one order, and the wrong order is a file
 * whose accents survive the platform and die in the SDK.
 */

import { expect, test } from "vite-plus/test";

import {
  type DateMask,
  Mountaya,
  MountayaConfigurationError,
  MountayaTransport,
} from "@mountaya/client";

import { always, startScriptedServer } from "./server.js";

test("MountayaTransport.mapCredential projects nothing at all from a secret key", () => {
  const transport = new MountayaTransport({ credential: { secretKey: "sk_test_secret" } });

  // The whole point of a projection rather than a getter. A renderer handed this builds an
  // unauthenticated map (a visible failure) where a getter would put a session-minting key
  // into whatever bundle the renderer ships in.
  expect(transport.mapCredential).toEqual({});
});

test("MountayaTransport.mapCredential carries a session token alongside its key rather than instead of it", () => {
  const transport = new MountayaTransport({
    credential: { publishableKey: "pk_test_map", sessionToken: "sess_live" },
  });

  expect(transport.mapCredential).toEqual({
    publishableKey: "pk_test_map",
    sessionToken: "sess_live",
  });
});

test("MountayaTransport.mapCredential sends a share link's cookie flag on, because a separate host attaches none unasked", () => {
  const shared = new MountayaTransport({
    credential: { cookie: true, shareToken: "share_abc" },
  });
  const scoped = new MountayaTransport({
    credential: { publishableKey: "pk_test_map" },
  });

  // The flag is what becomes `credentials: "include"` on the far side, and the Tile API is a
  // different origin from the page. Dropping it costs a signed-in share-link visitor the
  // richer projection their own agreement includes, with nothing failing to say so.
  expect(shared.mapCredential).toEqual({ cookie: true, shareToken: "share_abc" });
  // And a publishable key deliberately never carries one: a cookie's broader session would
  // outrank the scoped key, so an embed would silently see more than the key permits.
  expect(scoped.mapCredential).toEqual({ publishableKey: "pk_test_map" });
});

test("MountayaTransport.applyAuth merges into the caller's own RequestInit rather than replacing it", () => {
  const transport = new MountayaTransport({
    credential: { publishableKey: "pk_test_stream", sessionToken: "sess_live" },
  });
  const controller = new AbortController();

  const init = transport.applyAuth(
    { headers: { Accept: "text/event-stream", "Last-Event-ID": "42" }, signal: controller.signal },
    "GET",
  );
  const headers = new Headers(init.headers);

  // A stream is a fetch the caller owns: its Accept is the thing that makes it a stream and
  // its Last-Event-ID is the resume position. An `applyAuth` that built fresh headers would
  // take both, and what a consumer would see is a resumed stream silently starting over.
  expect(headers.get("Accept")).toBe("text/event-stream");
  expect(headers.get("Last-Event-ID")).toBe("42");
  expect(headers.get("X-API-Key")).toBe("pk_test_stream");
  expect(headers.get("X-Session-Token")).toBe("sess_live");
  expect(init.signal).toBe(controller.signal);
});

test("MountayaTransport.request decodes the instants a hand-written request names in dates, and no other string", async () => {
  // A consumer writing an operation this client does not wrap names its instants: the transport
  // cannot tell a `created_at` from a `name` that holds a timestamp, and decodes neither unasked.
  const body = { data: { created_at: "2026-03-14T09:26:53Z", name: "2026-03-14T09:26:53Z" } };
  const transport = new MountayaTransport({
    credential: { publishableKey: "pk_test_dates" },
    fetch: async () =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }),
  });
  const call = {
    idempotent: true,
    method: "GET",
    operationId: "getThing",
    path: "/v1/thing",
    surface: "rest",
  } as const;
  const dates: DateMask = { data: { created_at: true } };

  expect(await transport.request(call)).toEqual(body);
  expect(await transport.request({ ...call, dates })).toEqual({
    data: { created_at: new Date("2026-03-14T09:26:53Z"), name: "2026-03-14T09:26:53Z" },
  });
});

test("MountayaTransport.applyAuth refuses a share-token write locally, naming the rule instead of leaving a 401", () => {
  const transport = new MountayaTransport({ credential: { shareToken: "share_abc" } });

  expect(() => transport.applyAuth({}, "POST")).toThrow(MountayaConfigurationError);
  // A read is refused the same way unless it declares a share token: the method is no answer.
  expect(() => transport.applyAuth({}, "GET")).toThrow(MountayaConfigurationError);
  // And the read it IS for still goes through, carrying the header a share token rides in.
  expect(
    new Headers(transport.applyAuth({}, "GET", { acceptsShareToken: true }).headers).get(
      "X-Share-Token",
    ),
  ).toBe("share_abc");
});

test("MountayaTransport.credentialScope separates two share tokens and folds a rotating session token together", () => {
  const scopeOf = (credential: ConstructorParameters<typeof MountayaTransport>[0]["credential"]) =>
    new MountayaTransport({ credential }).credentialScope;

  // Two successive tokens for one resource are exactly what the probe exists to separate:
  // keying on the kind alone would let a rotated or foreign token resolve out of cache.
  expect(scopeOf({ shareToken: "share_a" })).not.toBe(scopeOf({ shareToken: "share_b" }));

  // A session token held as a function rotates on a timer, so folding its value in would evict
  // the whole cache every refresh to distinguish a credential from itself. One held as a string
  // never rotates, and names a user the client is not told, so it keys a scope of its own.
  expect(scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_a" })).toBe(
    scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_b" }),
  );
  expect(scopeOf({ publishableKey: "pk_1", sessionToken: "sess_a" })).not.toBe(
    scopeOf({ publishableKey: "pk_1", sessionToken: "sess_b" }),
  );
  expect(scopeOf({ publishableKey: "pk_1" })).not.toBe(scopeOf({ publishableKey: "pk_2" }));

  // And a secret key is named by its kind and never by its value, because a cache key is a
  // string an application is free to log.
  expect(scopeOf({ secretKey: "sk_test_secret" })).toBe("secret");
});

test("MountayaTransport.requestBinary reads the RFC 5987 filename over the plain one beside it", async () => {
  const server = await startScriptedServer(
    always({
      headers: {
        "Content-Disposition":
          "attachment; filename=\"Traversee des Ecrins.gpx\"; filename*=UTF-8''Travers%C3%A9e%20des%20%C3%89crins.gpx",
        "Content-Type": "application/gpx+xml",
      },
      status: 200,
      text: '<?xml version="1.0"?><gpx/>',
    }),
  );

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: { publishableKey: "pk_test_export" },
    });
    const exported = await client.studio.itineraries.getItineraryExport({ itinerary_id: "it_1" });

    // The extended form first, because it is the one that survives a non-ASCII name. The plain
    // fallback beside it is the same itinerary with its accents stripped, which is what a
    // reader would get from an SDK that tried the two in the other order, and the file still
    // downloads, so nothing anywhere reports a problem.
    expect(exported.filename).toBe("Traversée des Écrins.gpx");
    expect(exported.contentType).toBe("application/gpx+xml");
    expect(new TextDecoder().decode(exported.bytes)).toBe('<?xml version="1.0"?><gpx/>');
    // And the operation stated what it would accept, which is how the platform picks a format.
    expect(server.requests[0]?.headers.accept).toContain("application/gpx+xml");
  } finally {
    await server.close();
  }
});

test("MountayaTransport.requestBinary reads a filename* whose value names its language", async () => {
  // The language tag is the middle part of the extended value. Read as part of the name, a
  // French export would download as "UTF-8'fr'Traversée.gpx".
  const server = await startScriptedServer(
    always({
      headers: {
        "Content-Disposition": "attachment; filename*=UTF-8'fr'Travers%C3%A9e.gpx",
        "Content-Type": "application/gpx+xml",
      },
      status: 200,
      text: "<gpx/>",
    }),
  );

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: { publishableKey: "pk_test_export" },
    });
    const exported = await client.studio.itineraries.getItineraryExport({ itinerary_id: "it_1" });

    expect(exported.filename).toBe("Traversée.gpx");
  } finally {
    await server.close();
  }
});

test("Mountaya refuses an option that cannot work at construction, naming it and its value", () => {
  // Accepted, each of these fails at the first call instead, naming nothing the caller set: a
  // bare host is joined as a path on the page's own origin, and a NaN retry count repeats a 429
  // without end.
  const credential = { publishableKey: "pk_test_options" } as const;

  expect(() => new Mountaya({ baseUrls: { rest: "api.example.com" }, credential })).toThrow(
    MountayaConfigurationError,
  );
  expect(() => new Mountaya({ baseUrls: { rest: "api.example.com" }, credential })).toThrow(
    'baseUrls.rest is "api.example.com"',
  );
  expect(() => new Mountaya({ credential, retry: { maxRetries: Number.NaN } })).toThrow(
    "retry.maxRetries is NaN",
  );
  expect(() => new Mountaya({ credential, timeoutMs: 0 })).toThrow("timeoutMs is 0");
});

test("MountayaTransport.requestBinary falls back to the plain filename when the platform sends only that", async () => {
  const server = await startScriptedServer(
    always({
      headers: { "Content-Disposition": 'attachment; filename="route.geojson"' },
      status: 200,
      text: "{}",
    }),
  );

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: { publishableKey: "pk_test_export" },
    });
    const exported = await client.studio.itineraries.getItineraryExport({ itinerary_id: "it_1" });

    expect(exported.filename).toBe("route.geojson");
  } finally {
    await server.close();
  }
});
