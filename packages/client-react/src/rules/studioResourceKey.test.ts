import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vite-plus/test";

import type { ResourceRef } from "@mountaya/client";
import { Mountaya } from "@mountaya/client";

import { activitiesQueryKey, layersQueryKey } from "./catalogKeys.js";
import { mountayaKeys } from "./mountayaKeys.js";
import { mountayaInfiniteQueryOptions } from "./operationQueryOptions.js";
import {
  collectionsInfiniteQueryOptions,
  itinerariesInfiniteQueryOptions,
  zonesInfiniteQueryOptions,
} from "./studioQueryOptions.js";
import { studioResourceKey } from "./studioResourceKey.js";

const PUBLISHABLE_KEY = "pk_test_0123456789abcdef";
const ITINERARY_ID = "11111111-1111-1111-1111-111111111111";
const COLLECTION_ID = "22222222-2222-2222-2222-222222222222";
const ORGANIZATION_ID = "44444444-4444-4444-4444-444444444444";

const mountaya = (publishableKey: string): Mountaya =>
  new Mountaya({ credential: { publishableKey } });

describe("an itinerary's two surfaces", () => {
  it("keeps the publication in an entry of its own, so a preview cannot overwrite the draft", async () => {
    // The editor holds the draft under the bare key. A wizard reading the publication to show
    // what the public is served would, on one shared entry, replace what is being edited, and
    // the editor would repaint someone else's shape with no error anywhere.
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;

    expect(studioResourceKey(scope, { id: ITINERARY_ID, kind: "itinerary" })).not.toEqual(
      studioResourceKey(scope, {
        id: ITINERARY_ID,
        kind: "itinerary",
        surface: "published",
      }),
    );
  });

  it("spells the draft by absence, so an explicit draft is the same entry as none", async () => {
    // `surface` is optional on the resource and omitted on the wire. If the two spellings
    // disagreed, a tool invalidating `{ kind: "itinerary", id }` after a write would leave a
    // reader that asked for `"draft"` holding the stale copy.
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;

    expect(
      studioResourceKey(scope, { id: ITINERARY_ID, kind: "itinerary", surface: "draft" }),
    ).toEqual(studioResourceKey(scope, { id: ITINERARY_ID, kind: "itinerary" }));
  });
});

describe("a zone's two surfaces", () => {
  it("keeps the publication in an entry of its own, and spells the draft by absence", () => {
    // A zone is published as an itinerary is, so its two reads are held apart as an
    // itinerary's are.
    const scope = mountaya(PUBLISHABLE_KEY).transport.credentialScope;
    const zoneId = "55555555-5555-5555-5555-555555555555";

    expect(studioResourceKey(scope, { id: zoneId, kind: "zone" })).not.toEqual(
      studioResourceKey(scope, { id: zoneId, kind: "zone", surface: "published" }),
    );
    expect(studioResourceKey(scope, { id: zoneId, kind: "zone", surface: "draft" })).toEqual(
      studioResourceKey(scope, { id: zoneId, kind: "zone" }),
    );
  });
});

describe("a collection's specification", () => {
  it("is reached by its collection's key and the family's, whatever layers it was read with", async () => {
    // A zone's publication changes what every collection holding it draws, and the studio does
    // not know which collections those are: the family has to reach each read, a read that
    // named its layers included.
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;
    const queryClient = new QueryClient();
    const key = studioResourceKey(scope, {
      id: COLLECTION_ID,
      kind: "collectionSpecification",
      query: { with_zones: true },
    });
    queryClient.setQueryData(key, { held: true });

    await queryClient.invalidateQueries({
      queryKey: studioResourceKey(scope, { id: COLLECTION_ID, kind: "collectionSpecification" }),
    });
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);

    queryClient.setQueryData(key, { held: true });
    await queryClient.invalidateQueries({
      queryKey: studioResourceKey(scope, { kind: "collectionSpecification" }),
    });
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });
});

describe("credential scope", () => {
  it("separates the same resource read under two credentials", async () => {
    // One query cache serves the whole application. A page holding both an embed preview and the
    // signed-in studio reads the same collection under two credentials, and an unscoped key
    // would let the preview's answer satisfy the studio's read, which is how a rotated or
    // foreign token resolves out of cache without ever reaching the API.
    const first = mountaya(PUBLISHABLE_KEY);
    const second = mountaya("pk_live_fedcba9876543210");
    const resource: ResourceRef = { id: COLLECTION_ID, kind: "collection" };

    expect(studioResourceKey(first.transport.credentialScope, resource)).not.toEqual(
      studioResourceKey(second.transport.credentialScope, resource),
    );
  });

  it("keys a specification on the tile surface, so a REST sweep spares the style a map is drawing", async () => {
    // A sign-out drops `surface("rest")`. A specification read over that prefix would be dropped
    // with it and the map would lose its style mid-session, which is a blank canvas rather than
    // an error.
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;

    expect(
      studioResourceKey(scope, { id: ITINERARY_ID, kind: "itinerarySpecification" }),
    ).toContain("tiles");
    expect(studioResourceKey(scope, { id: ITINERARY_ID, kind: "itinerary" })).toContain("rest");
  });
});

describe("the activity catalog", () => {
  it("is read under the catalog's own key, whatever the credential", () => {
    // The taxonomy is one list for every credential, so the resource resolves to the key
    // `useActivities` writes under and takes no scope: a key built per credential here would
    // name an entry nothing reads, and the invalidation aimed at it would drop nothing.
    const first = mountaya(PUBLISHABLE_KEY).transport.credentialScope;
    const second = mountaya("pk_live_fedcba9876543210").transport.credentialScope;

    expect(studioResourceKey(first, { kind: "activities" })).toEqual(activitiesQueryKey());
    expect(studioResourceKey(second, { kind: "activities" })).toEqual(activitiesQueryKey());
  });
});

describe("the layers manifest", () => {
  it("is read under the key useLayers writes, one entry per credential", () => {
    // The manifest is narrowed to the credential that reads it, so the resource resolves to the
    // key the hook writes under, scope and all: a key built here a second way would name an
    // entry nothing reads, and a handler that read the manifest out of the cache would miss it.
    const first = mountaya(PUBLISHABLE_KEY).transport.credentialScope;
    const second = mountaya("pk_live_fedcba9876543210").transport.credentialScope;

    expect(studioResourceKey(first, { kind: "layers" })).toEqual(layersQueryKey(first));
    expect(studioResourceKey(second, { kind: "layers" })).toEqual(layersQueryKey(second));
    expect(studioResourceKey(first, { kind: "layers" })).not.toEqual(layersQueryKey(second));
  });

  it("is read under the key useLayers writes for the studio scope it names", () => {
    const scope = mountaya(PUBLISHABLE_KEY).transport.credentialScope;

    expect(studioResourceKey(scope, { kind: "layers", organizationId: "org-1" })).toEqual(
      layersQueryKey(scope, "org-1"),
    );
  });
});

describe("a listing family", () => {
  it("names every itinerary listing by the key each walk of it extends", async () => {
    // TanStack matches by prefix, and a listing's ref with no filters is the handle that drops
    // every walk of it at once: a write that changes an itinerary invalidates every listing a
    // reader may have open, whatever it was filtered or sorted by.
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;
    const queries = new QueryClient();
    const walk = itinerariesInfiniteQueryOptions(client, {
      organization_id: ORGANIZATION_ID,
      sort: "name",
    });
    queries.setQueryData(walk.queryKey, { pageParams: [null], pages: [] });

    expect(studioResourceKey(scope, { kind: "itineraries" })).toEqual(
      mountayaKeys.operation(scope, "rest", "getItineraries"),
    );

    await queries.invalidateQueries({
      queryKey: studioResourceKey(scope, { kind: "itineraries" }),
    });

    expect(queries.getQueryState(walk.queryKey)?.isInvalidated).toBe(true);
  });

  it("names the walks read with at least the filters it narrows to, and no other", async () => {
    // A narrowed ref reaches every walk whose query holds its filters, whatever else the walk
    // was filtered, sorted or paged by, and leaves the walks of another filter alone.
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;
    const queries = new QueryClient();
    const holding = collectionsInfiniteQueryOptions(client, {
      itinerary_id: ITINERARY_ID,
      limit: 100,
      sort: "name",
    });
    const other = collectionsInfiniteQueryOptions(client, { zone_id: COLLECTION_ID });
    queries.setQueryData(holding.queryKey, { pageParams: [null], pages: [] });
    queries.setQueryData(other.queryKey, { pageParams: [null], pages: [] });

    await queries.invalidateQueries({
      queryKey: studioResourceKey(scope, {
        filters: { itinerary_id: ITINERARY_ID },
        kind: "collections",
      }),
    });

    expect(queries.getQueryState(holding.queryKey)?.isInvalidated).toBe(true);
    expect(queries.getQueryState(other.queryKey)?.isInvalidated).toBe(false);
  });

  it("names every walk of one collection's contents, and no other collection's", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;
    const queries = new QueryClient();
    const held = mountayaInfiniteQueryOptions(client, "getCollectionItineraries", {
      collection_id: COLLECTION_ID,
      query: { sort: "name" },
    });
    const other = mountayaInfiniteQueryOptions(client, "getCollectionItineraries", {
      collection_id: ITINERARY_ID,
    });
    queries.setQueryData(held.queryKey, { pageParams: [null], pages: [] });
    queries.setQueryData(other.queryKey, { pageParams: [null], pages: [] });

    await queries.invalidateQueries({
      queryKey: studioResourceKey(scope, { id: COLLECTION_ID, kind: "collectionItineraries" }),
    });

    expect(queries.getQueryState(held.queryKey)?.isInvalidated).toBe(true);
    expect(queries.getQueryState(other.queryKey)?.isInvalidated).toBe(false);
  });

  it("names every zone listing by the key each walk of it extends", () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const scope = client.transport.credentialScope;
    const family = studioResourceKey(scope, { kind: "zones" });
    const walk = zonesInfiniteQueryOptions(client, { level: "danger" }).queryKey;

    expect(family).toEqual(mountayaKeys.operation(scope, "rest", "getZones"));
    expect(walk.slice(0, family.length)).toEqual(family);
  });
});

describe("each kind is keyed as the operation that reads it", () => {
  // An application that invalidates through `mountayaKeys.operation` and the studio that
  // invalidates through a resource name one entry, or one of the two drops nothing.
  const ZONE_ID = "55555555-5555-5555-5555-555555555555";

  interface KeyedResource {
    /** What the case is called: the kind, and how it is narrowed where a kind has two keys. */
    readonly label: string;
    /** The key past its two leading parts, the prefix and the credential's scope. */
    readonly operation: readonly unknown[];
    readonly resource: ResourceRef;
  }

  const keyed: readonly KeyedResource[] = [
    {
      label: "collection",
      operation: ["rest", "getCollection", { collection_id: COLLECTION_ID }],
      resource: { id: COLLECTION_ID, kind: "collection" },
    },
    {
      label: "collectionItineraries",
      operation: ["rest", "getCollectionItineraries", { collection_id: COLLECTION_ID }],
      resource: { id: COLLECTION_ID, kind: "collectionItineraries" },
    },
    {
      label: "collectionItineraries, of every collection",
      operation: ["rest", "getCollectionItineraries"],
      resource: { kind: "collectionItineraries" },
    },
    {
      label: "collectionZones",
      operation: ["rest", "getCollectionZones", { collection_id: COLLECTION_ID }],
      resource: { id: COLLECTION_ID, kind: "collectionZones" },
    },
    {
      label: "collectionSpecification",
      operation: ["tiles", "getCollectionSpecification", { collection_id: COLLECTION_ID }],
      resource: { id: COLLECTION_ID, kind: "collectionSpecification" },
    },
    {
      label: "collectionSpecification, with its zones asked for",
      operation: [
        "tiles",
        "getCollectionSpecification",
        { collection_id: COLLECTION_ID, query: { with_zones: true } },
      ],
      resource: { id: COLLECTION_ID, kind: "collectionSpecification", query: { with_zones: true } },
    },
    {
      label: "collectionSpecification, of every collection",
      operation: ["tiles", "getCollectionSpecification"],
      resource: { kind: "collectionSpecification" },
    },
    {
      label: "collections",
      operation: ["rest", "getCollections"],
      resource: { kind: "collections" },
    },
    {
      label: "collections, holding one itinerary",
      operation: ["rest", "getCollections", { query: { itinerary_id: ITINERARY_ID } }],
      resource: { filters: { itinerary_id: ITINERARY_ID }, kind: "collections" },
    },
    {
      label: "itineraries",
      operation: ["rest", "getItineraries"],
      resource: { kind: "itineraries" },
    },
    {
      label: "itineraries, of one organization",
      operation: ["rest", "getItineraries", { query: { organization_id: ORGANIZATION_ID } }],
      resource: { filters: { organization_id: ORGANIZATION_ID }, kind: "itineraries" },
    },
    {
      label: "itinerary",
      operation: ["rest", "getItinerary", { itinerary_id: ITINERARY_ID }],
      resource: { id: ITINERARY_ID, kind: "itinerary" },
    },
    {
      label: "itinerary, published",
      operation: [
        "rest",
        "getItinerary",
        { itinerary_id: ITINERARY_ID, query: { surface: "published" } },
      ],
      resource: { id: ITINERARY_ID, kind: "itinerary", surface: "published" },
    },
    {
      label: "itinerarySpecification",
      operation: ["tiles", "getItinerarySpecification", { itinerary_id: ITINERARY_ID }],
      resource: { id: ITINERARY_ID, kind: "itinerarySpecification" },
    },
    {
      label: "layers",
      operation: ["tiles", "getTileLayers"],
      resource: { kind: "layers" },
    },
    {
      label: "layers, of one studio scope",
      operation: ["tiles", "getTileLayers", { query: { organization_id: ORGANIZATION_ID } }],
      resource: { kind: "layers", organizationId: ORGANIZATION_ID },
    },
    {
      label: "zone",
      operation: ["rest", "getZone", { zone_id: ZONE_ID }],
      resource: { id: ZONE_ID, kind: "zone" },
    },
    {
      label: "zone, published",
      operation: ["rest", "getZone", { query: { surface: "published" }, zone_id: ZONE_ID }],
      resource: { id: ZONE_ID, kind: "zone", surface: "published" },
    },
    {
      label: "zones",
      operation: ["rest", "getZones"],
      resource: { kind: "zones" },
    },
    {
      label: "zones, of one level",
      operation: ["rest", "getZones", { query: { level: "danger" } }],
      resource: { filters: { level: "danger" }, kind: "zones" },
    },
  ];

  it.each(keyed.map((entry) => [entry.label, entry] as const))(
    "%s",
    (_label, { operation, resource }) => {
      const scope = mountaya(PUBLISHABLE_KEY).transport.credentialScope;

      expect(studioResourceKey(scope, resource)).toEqual(["mountaya", scope, ...operation]);
    },
  );

  it("covers every kind a resource names", () => {
    // Every member is required, so a kind added to `ResourceRef` fails to compile here until it
    // is listed, and fails below until it is keyed. The catalog is the one kind with no scope,
    // held by its own case above.
    const kinds: Readonly<Record<ResourceRef["kind"], true>> = {
      activities: true,
      collection: true,
      collectionItineraries: true,
      collectionSpecification: true,
      collectionZones: true,
      collections: true,
      itineraries: true,
      itinerary: true,
      itinerarySpecification: true,
      layers: true,
      zone: true,
      zones: true,
    };
    const keyedKinds = new Set<string>(keyed.map(({ resource }) => resource.kind));

    expect([...keyedKinds, "activities"].sort()).toEqual(Object.keys(kinds).sort());
  });

  it("gives no two resources one entry", () => {
    const scope = mountaya(PUBLISHABLE_KEY).transport.credentialScope;
    const entries = keyed.map(({ resource }) => JSON.stringify(studioResourceKey(scope, resource)));

    expect(new Set(entries).size).toBe(keyed.length);
  });
});
