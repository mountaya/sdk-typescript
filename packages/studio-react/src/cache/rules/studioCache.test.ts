import { QueryClient } from "@tanstack/react-query";
import { expect, test, vi } from "vite-plus/test";

import {
  type Collection,
  type ItineraryWithDetails,
  Mountaya,
  type ResourceKind,
  type ResourceRef,
  type Zone,
} from "@mountaya/client";
import {
  activitiesQueryKey,
  itinerariesInfiniteQueryOptions,
  studioResourceKey,
} from "@mountaya/client-react";
import { createUiStore, type StudioToolContext } from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { makeItineraryFixture } from "../../testing/itinerary.js";
import { createStudioCache } from "./studioCache.js";

/**
 * The resources the studio names, by kind, with every spelling of a kind whose key differs.
 *
 * A record over the client's union of kinds, each holding at least one resource of its kind: a
 * `kind` added to `ResourceRef` and left out of here fails to compile at this declaration, by
 * the member it names as missing. A list typed as resources is satisfied by a missing kind.
 */
const resourcesByKind = {
  activities: [{ kind: "activities" }],
  collection: [{ id: "c1", kind: "collection" }],
  collectionItineraries: [
    { kind: "collectionItineraries" },
    { id: "c1", kind: "collectionItineraries" },
  ],
  collectionSpecification: [{ id: "c1", kind: "collectionSpecification" }],
  collectionZones: [{ kind: "collectionZones" }, { id: "c1", kind: "collectionZones" }],
  collections: [{ kind: "collections" }, { filters: { itinerary_id: "i1" }, kind: "collections" }],
  itineraries: [
    { kind: "itineraries" },
    { filters: { organization_id: "o1" }, kind: "itineraries" },
  ],
  itinerary: [
    { id: "i1", kind: "itinerary" },
    { id: "i1", kind: "itinerary", surface: "published" },
  ],
  itinerarySpecification: [{ id: "i1", kind: "itinerarySpecification" }],
  layers: [{ kind: "layers" }],
  zone: [{ id: "z1", kind: "zone" }],
  zones: [{ kind: "zones" }, { filters: { level: "danger" }, kind: "zones" }],
} as const satisfies {
  readonly [Kind in ResourceKind]: readonly [
    Extract<ResourceRef, { kind: Kind }>,
    ...Extract<ResourceRef, { kind: Kind }>[],
  ];
};

/** Every resource of {@link resourcesByKind}, so each case below walks the whole vocabulary. */
const EVERY_RESOURCE: readonly ResourceRef[] = Object.values(resourcesByKind).flat();

/**
 * The key a resource resolves to: the client's own `studioResourceKey`, which the binding reads,
 * writes, invalidates and evicts under. A kind the studio only marks stale has no record to seed,
 * so the key is read off the function rather than out of an entry the binding wrote.
 */
const keyOf = (key: ResourceRef, scope = "session"): readonly unknown[] =>
  studioResourceKey(scope, key);

/** An itinerary record named `name`, as the editor holds one. */
const itineraryNamed = (name: string): ItineraryWithDetails => ({
  ...makeItineraryFixture(),
  name,
});

/** A zone record with the id `id`, as the zone form holds one. */
const zoneWithId = (id: string): Zone => ({
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 46],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id,
  is_private: true,
  level: "warning",
  mode: "polygon",
  name: `Zone ${id}`,
  organization_id: null,
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00Z"),
});

test("every resource resolves to a distinct key", () => {
  // Two resources sharing a key is the failure that has no symptom: a write invalidates the
  // wrong read, the right one goes on serving what the server no longer holds, and both
  // surfaces type-check.
  const keys = EVERY_RESOURCE.map((resource) => JSON.stringify(keyOf(resource)));

  expect(new Set(keys).size).toBe(EVERY_RESOURCE.length);
});

test("every key is scoped to the credential, and the catalog deliberately is not", () => {
  for (const resource of EVERY_RESOURCE) {
    const key = keyOf(resource);

    expect(key[0], `${resource.kind} does not start at the package prefix`).toBe("mountaya");

    if (resource.kind === "activities") {
      // The one exception, and it is the catalog's own decision rather than this file's: the
      // activity list is the same for every reader, so it is keyed by the catalog.
      expect(key).toEqual(activitiesQueryKey());
      continue;
    }

    expect(key[1], `${resource.kind} is not scoped to the credential`).toBe("session");
  }
});

test("two credentials never share an entry", () => {
  // The failure this prevents is not a stale render. A share link uses its first read as the
  // token's authorization probe, so an entry seeded under a session lets a rotated or foreign
  // token resolve out of cache without the platform ever seeing it.
  for (const resource of EVERY_RESOURCE) {
    if (resource.kind === "activities") {
      continue;
    }

    expect(keyOf(resource, "session")).not.toEqual(keyOf(resource, "share-abc"));
  }
});

test("a family key is a prefix of every key it should drop", () => {
  // TanStack matches by prefix, so this IS the invalidation semantics: naming the family has to
  // reach the narrowed entries, or a create leaves one organization's listing stale.
  const families = [
    [{ kind: "itineraries" }, { filters: { organization_id: "o1" }, kind: "itineraries" }],
    [{ kind: "collections" }, { filters: { zone_id: "z1" }, kind: "collections" }],
    [{ kind: "collectionItineraries" }, { id: "c1", kind: "collectionItineraries" }],
  ] as const satisfies readonly (readonly [ResourceRef, ResourceRef])[];

  for (const [family, narrowed] of families) {
    const familyKey = keyOf(family);
    const narrowedKey = keyOf(narrowed);

    expect(narrowedKey.length).toBeGreaterThan(familyKey.length);
    expect(narrowedKey.slice(0, familyKey.length)).toEqual(familyKey);
  }
});

test("the draft and the published record are separate entries", () => {
  // The editor holds the draft. A wizard reading the publication under the same key would
  // overwrite what the editor is showing, with no error anywhere.
  expect(keyOf({ id: "i1", kind: "itinerary" })).not.toEqual(
    keyOf({ id: "i1", kind: "itinerary", surface: "published" }),
  );
});

test("a specification is keyed on the tiles surface, not on rest", () => {
  // `surface("rest")` is what a sign-out or a mutation sweep invalidates. A style the map is
  // drawing from is not a REST read and must survive it.
  expect(keyOf({ id: "i1", kind: "itinerarySpecification" })[2]).toBe("tiles");
  expect(keyOf({ id: "c1", kind: "collectionSpecification" })[2]).toBe("tiles");
});

test("get answers what set wrote, and undefined for a resource nobody read", () => {
  const queryClient = new QueryClient();
  const cache = createStudioCache(queryClient, "session");

  expect(cache.get({ id: "i1", kind: "itinerary" })).toBeUndefined();

  const ridge = itineraryNamed("Ridge");
  cache.set({ id: "i1", kind: "itinerary" }, ridge);

  expect(cache.get({ id: "i1", kind: "itinerary" })).toBe(ridge);
  // A different id is a different entry, which is the whole reason the id is in the key.
  expect(cache.get({ id: "i2", kind: "itinerary" })).toBeUndefined();
});

test("get and set speak the record while the entry holds the body a hook reads", () => {
  // Every read of @mountaya/client-react caches the operation's body under the key and projects
  // the record with its select, so a record written bare would be read by the hook as a body
  // with no data.
  const queryClient = new QueryClient();
  const cache = createStudioCache(queryClient, "session");
  const resource = { id: "i1", kind: "itinerary" } as const;
  const entryKey = keyOf(resource);
  const ridge = itineraryNamed("Ridge");
  const valley = itineraryNamed("Valley");
  queryClient.setQueryData(entryKey, { data: ridge, total: 1 });

  expect(cache.get(resource)).toBe(ridge);

  cache.set(resource, valley);

  expect(queryClient.getQueryData(entryKey)).toEqual({ data: valley, total: 1 });
});

/**
 * activationOver dispatches `studio.itinerary.activate` of `itineraryId` on the real bus, over a
 * tool context whose cache is `cache`, and answers what the store holds afterwards.
 */
const activationOver = async (
  cache: ReturnType<typeof createStudioCache>,
  itineraryId: string,
): Promise<{ activated: boolean; held: string | null }> => {
  const ui = createUiStore();
  const context = fakeStudioToolContext({
    // The activation reads the cache alone; the client and the persistence are never reached.
    api: { cache } as StudioToolContext["api"],
    capabilities: new Set(["embedding"]),
    ui,
  });
  const result = await studioToolBus().dispatch(context, "studio.itinerary.activate", {
    itineraryId,
  });

  return {
    activated: result.ok && result.data.activated,
    held: ui.getState().activeItinerary?.id ?? null,
  };
};

test("a record a host seeds through set is the record the activation opens", async () => {
  // A host holding a record already (a baked fixture, a read of its own) opens it through the
  // seam the tool context reads, so the entry has the shape every read writes.
  const queryClient = new QueryClient();
  const cache = createStudioCache(queryClient, "session");
  const ridge = itineraryNamed("Ridge");
  cache.set({ id: ridge.id, kind: "itinerary" }, ridge);

  await expect(activationOver(cache, ridge.id)).resolves.toEqual({
    activated: true,
    held: ridge.id,
  });
});

test("a bare record written under the key is an entry the activation reads as not loaded", async () => {
  // The defect a host meets by seeding with `setQueryData` and the resource key: the key is
  // right and the shape is not, since `get` reads the body's `data`. Nothing throws, and the
  // editor opens nothing.
  const queryClient = new QueryClient();
  const cache = createStudioCache(queryClient, "session");
  const ridge = itineraryNamed("Ridge");
  queryClient.setQueryData(keyOf({ id: ridge.id, kind: "itinerary" }), ridge);

  expect(cache.get({ id: ridge.id, kind: "itinerary" })).toBeUndefined();
  await expect(activationOver(cache, ridge.id)).resolves.toEqual({
    activated: false,
    held: null,
  });
});

test("invalidate marks every resource it is given, in one round", () => {
  const queryClient = new QueryClient();
  const cache = createStudioCache(queryClient, "session");

  const ridge = itineraryNamed("Ridge");
  cache.set({ id: "i1", kind: "itinerary" }, ridge);
  cache.set({ id: "i2", kind: "itinerary" }, itineraryNamed("Valley"));
  cache.set({ id: "z1", kind: "zone" }, zoneWithId("z1"));

  const stale = () =>
    queryClient
      .getQueryCache()
      .getAll()
      .filter((entry) => entry.isStaleByTime(Number.POSITIVE_INFINITY)).length;

  expect(stale()).toBe(0);

  return cache.invalidate({ id: "i1", kind: "itinerary" }, { id: "z1", kind: "zone" }).then(() => {
    // Two named, two stale, and the itinerary nobody named still fresh, which is what makes
    // this an invalidation rather than a cache clear.
    expect(stale()).toBe(2);
    expect(cache.get({ id: "i1", kind: "itinerary" })).toBe(ridge);
  });
});

test("evict removes an entry, where invalidate leaves a stale one answering", async () => {
  const queryClient = new QueryClient();
  const cache = createStudioCache(queryClient, "session");

  const ridge = itineraryNamed("Ridge");
  const valley = itineraryNamed("Valley");
  cache.set({ id: "i1", kind: "itinerary" }, ridge);
  cache.set({ id: "i2", kind: "itinerary" }, valley);

  // The control: a stale entry is still an answer, which is why a delete needs another verb.
  await cache.invalidate({ id: "i1", kind: "itinerary" });
  expect(cache.get({ id: "i1", kind: "itinerary" })).toBe(ridge);

  cache.evict?.({ id: "i1", kind: "itinerary" });

  expect(cache.evict).toBeTypeOf("function");
  expect(cache.get({ id: "i1", kind: "itinerary" })).toBeUndefined();
  // The entry nobody named stands.
  expect(cache.get({ id: "i2", kind: "itinerary" })).toBe(valley);
});

test("evict reaches what invalidate reaches: every credential's entry and every narrowed one", () => {
  const queryClient = new QueryClient();
  const session = createStudioCache(queryClient, "session");
  const shared = createStudioCache(queryClient, "share-abc");

  const anotherZone = zoneWithId("z2");
  session.set({ id: "z1", kind: "zone" }, zoneWithId("z1"));
  shared.set({ id: "z1", kind: "zone" }, zoneWithId("z1"));
  // A walk of a narrowed listing, as `useItineraries({ organization_id })` caches one, read
  // under a key's credential: a family reaches it under every credential.
  const walk = itinerariesInfiniteQueryOptions(
    new Mountaya({ credential: { publishableKey: "pk_test_0123456789abcdef" } }),
    { organization_id: "o1" },
  ).queryKey;
  queryClient.setQueryData(walk, { pageParams: [null], pages: [] });
  session.set({ id: "z2", kind: "zone" }, anotherZone);

  session.evict?.({ id: "z1", kind: "zone" });
  session.evict?.({ kind: "itineraries" });

  // A deleted resource is gone whoever asks, so the other credential's copy goes with it.
  expect(session.get({ id: "z1", kind: "zone" })).toBeUndefined();
  expect(shared.get({ id: "z1", kind: "zone" })).toBeUndefined();
  // A family key removes the entries narrowed under it, as it marks them stale.
  expect(queryClient.getQueryData(walk)).toBeUndefined();
  expect(session.get({ id: "z2", kind: "zone" })).toBe(anotherZone);
});

/**
 * collectionServer answers one collection's read and its update over `fetch`, as the API does: an
 * update conditional on another version than the collection's is a 412, and every update moves
 * the version. It records the `If-Match` each update carried.
 */
const collectionServer = () => {
  let version = 7;
  let name = "Alps";
  const ifMatches: Array<string | null> = [];
  const record = () => ({
    count: { itineraries: 0, zones: 0 },
    created_at: "2026-10-01T08:00:00Z",
    created_by: { id: "user-1" },
    description: null,
    etag: `"d${version}"`,
    id: "col-1",
    is_private: false,
    name,
    organization_id: "org-1",
    role: "owner",
    sources: [],
  });
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
      status,
    });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return answer(200, { data: record() });
    }

    const ifMatch = request.headers.get("if-match");
    ifMatches.push(ifMatch);
    if (ifMatch !== null && ifMatch !== `"d${version}"`) {
      return answer(412, {
        errors: [
          { extensions: { code: "PRECONDITION_FAILED" }, message: "The collection changed." },
        ],
      });
    }

    name = ((await request.json()) as { name?: string }).name ?? name;
    version += 1;

    return answer(200, { data: record() });
  });

  return {
    fetch,
    ifMatches,
    /** A change somebody else makes, which moves the version under the studio. */
    moveElsewhere: () => {
      version += 1;
    },
  };
};

/**
 * renameOver dispatches `studio.collection.update` on the real bus, through a real client and the
 * cache binding over `queryClient`, where nothing observes the collection's entry.
 */
const renameOver = async (
  server: ReturnType<typeof collectionServer>,
  queryClient: QueryClient,
  name: string,
) => {
  const client = new Mountaya({
    credential: {
      publishableKey: "pk_test_0123456789abcdef",
      sessionToken: "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIiwidXNlcl9pZCI6InVzZXItMSJ9.c2ln",
    },
    fetch: server.fetch,
  });
  const cache = createStudioCache(queryClient, "session");
  const context = fakeStudioToolContext({
    api: { cache, client } as StudioToolContext["api"],
    capabilities: new Set(["authenticated", "editor"]),
  });

  return {
    cache,
    result: await studioToolBus().dispatch(context, "studio.collection.update", {
      collectionId: "col-1",
      name,
    }),
  };
};

test("a second rename of a collection nothing observes is conditional on the version the first left", async () => {
  // The record a share dialog read and closed: held, stale once written, and observed by nothing,
  // so marking it stale refetches nothing.
  const server = collectionServer();
  const queryClient = new QueryClient();
  const seeded = createStudioCache(queryClient, "session");
  seeded.set({ id: "col-1", kind: "collection" }, {
    etag: '"d7"',
    id: "col-1",
    name: "Alps",
  } as Collection);

  const first = await renameOver(server, queryClient, "Alpine");
  const second = await renameOver(server, queryClient, "Alpes");

  expect(first.result.ok).toBe(true);
  expect(second.result.ok).toBe(true);
  expect(server.ifMatches).toEqual(['"d7"', '"d8"']);
  expect(second.cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d9"');
});

test("a rename refused for a change somebody else made reads as that change, and the retry lands", async () => {
  const server = collectionServer();
  const queryClient = new QueryClient();
  createStudioCache(queryClient, "session").set({ id: "col-1", kind: "collection" }, {
    etag: '"d7"',
    id: "col-1",
    name: "Alps",
  } as Collection);
  server.moveElsewhere();

  const refused = await renameOver(server, queryClient, "Alpine");
  const retried = await renameOver(server, queryClient, "Alpine");

  expect(refused.result).toMatchObject({ code: "conflict", ok: false });
  expect(refused.result.ok ? "" : refused.result.error).toMatch(/^version moved: /);
  // The refusal read the collection again, so the retry names the version the API holds.
  expect(retried.result.ok).toBe(true);
  expect(server.ifMatches).toEqual(['"d7"', '"d8"']);
});
