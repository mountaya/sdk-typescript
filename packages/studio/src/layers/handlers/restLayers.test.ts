import { expect, test, vi } from "vite-plus/test";

import { Mountaya, MountayaForbiddenError } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { fakeStudioCache } from "../../testing/studio.js";
import { fetchLayers, loadedLayers } from "./restLayers.js";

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

/**
 * manifest is a minimal /v1/tile-layers envelope body. The query-fn returns the typed
 * Layers without re-parsing, so the test only needs the zones/itineraries
 * source slice it asserts on.
 */
const manifest = {
  itineraries: { id: "itineraries", sources: [{ id: "itineraries-src" }] },
  overlays: [],
  terrains: [],
  zones: { id: "zones", sources: [{ id: "zones-src" }] },
};

test("fetchLayers GETs the Tile API's v1/tile-layers path, never the Map Studio API's v1/layers", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: manifest }));
  vi.stubGlobal("fetch", fetchSpy);

  await fetchLayers(client);

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const call = fetchSpy.mock.calls[0];
  // The Tile API's own catalog, read under `tiles`: the Map Studio API's answers to `publishing`.
  expect(call?.[0]).toBe(`${client.transport.tilesBaseUrl}/v1/tile-layers`);

  vi.unstubAllGlobals();
});

test("fetchLayers sends the session cookie via credentials include", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => jsonResponse({ data: manifest }));
  vi.stubGlobal("fetch", fetchSpy);

  await fetchLayers(client);

  // No auth strategy on the config falls back to the session path, which the
  // map's tile requests also rely on (the studio reads the manifest as the
  // signed-in user).
  expect(fetchSpy.mock.calls[0]?.[1]?.credentials).toBe("include");

  vi.unstubAllGlobals();
});

test("fetchLayers returns the envelope data", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: manifest })),
  );

  const result = await fetchLayers(client);

  expect(result.zones.sources[0]?.id).toBe("zones-src");
  expect(result.itineraries.sources[0]?.id).toBe("itineraries-src");

  vi.unstubAllGlobals();
});

test("fetchLayers throws on a non-ok response", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ error: "forbidden" }, 403)),
  );

  await expect(fetchLayers(client)).rejects.toThrow(MountayaForbiddenError);

  vi.unstubAllGlobals();
});

/** freshClient builds a client of its own, where `fakeStudioClient` hands every caller one. */
const freshClient = (): Mountaya =>
  new Mountaya({ baseUrls: { rest: "https://api.test" }, credential: { cookie: true } });

test("loadedLayers answers the manifest a client last read, and none before it read one", async () => {
  const reader = freshClient();
  const other = freshClient();
  expect(loadedLayers(reader)).toBeUndefined();

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: manifest })),
  );
  const fetched = await fetchLayers(reader);
  vi.unstubAllGlobals();

  expect(loadedLayers(reader)).toBe(fetched);
  // A manifest is narrowed to its credential, so one client's is not another's.
  expect(loadedLayers(other)).toBeUndefined();
});

test("a read that fails leaves the manifest a client already holds", async () => {
  const reader = freshClient();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: manifest })),
  );
  const fetched = await fetchLayers(reader);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ error: "forbidden" }, 403)),
  );

  await expect(fetchLayers(reader)).rejects.toThrow(MountayaForbiddenError);
  vi.unstubAllGlobals();

  expect(loadedLayers(reader)).toBe(fetched);
});

test("fetchLayers names the studio scope it reads for, and remembers each scope's manifest apart", async () => {
  // A scope's manifest lists the overlays that scope draws, so one scope's answer is no other's.
  const reader = freshClient();
  const scoped = { ...manifest, overlays: [{ children: [], id: "scoped", slug: "scoped" }] };
  const fetchSpy = vi.fn<typeof fetch>(async (input) =>
    jsonResponse({ data: String(input).includes("organization_id=org-1") ? scoped : manifest }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const personal = await fetchLayers(reader);
  const organization = await fetchLayers(reader, undefined, "org-1");
  vi.unstubAllGlobals();

  expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
    `${reader.transport.tilesBaseUrl}/v1/tile-layers`,
    `${reader.transport.tilesBaseUrl}/v1/tile-layers?organization_id=org-1`,
  ]);
  expect(loadedLayers(reader)).toBe(personal);
  expect(loadedLayers(reader, undefined, null)).toBe(personal);
  expect(loadedLayers(reader, undefined, "org-1")).toBe(organization);
  expect(loadedLayers(reader, undefined, "org-2")).toBeUndefined();
});

test("fetchLayers writes each scope's manifest at that scope's address in the host's cache", async () => {
  const reader = freshClient();
  const cache = fakeStudioCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: manifest })),
  );

  await fetchLayers(reader, cache);
  await fetchLayers(reader, cache, "org-1");
  vi.unstubAllGlobals();

  // The read that names no scope writes the family's own address, with no scope key on it.
  expect(cache.written.map((entry) => entry.key)).toEqual([
    { kind: "layers" },
    { kind: "layers", organizationId: "org-1" },
  ]);
  expect(loadedLayers(freshClient(), cache, "org-1")).toEqual(manifest);
});
