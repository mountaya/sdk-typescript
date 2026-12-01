import { expect, test } from "vite-plus/test";

import type { CategoryActivities, ItineraryWithDetails, ResourceRef } from "@mountaya/client";

import { holds, refuted, type Same } from "../../../test/typeProbes.js";
import { fakeStudioCache } from "../../testing/studio.js";
import { evictResources, invalidateLanded, type StudioCache } from "./cache.js";

/** A cache that states no eviction: the three verbs alone. */
type ThreeVerbCache = Pick<StudioCache, "get" | "invalidate" | "set">;

/**
 * staleKeepingCache is a cache whose `invalidate` marks an entry stale and goes on answering it,
 * as a cache over a query client does, with the three verbs alone.
 */
const staleKeepingCache = (): ThreeVerbCache & {
  seed: (key: ResourceRef, value: unknown) => void;
} => {
  const fake = fakeStudioCache();

  return { get: fake.get, invalidate: fake.invalidate, seed: fake.seed, set: fake.set };
};

const draft: ResourceRef = { id: "itin-1", kind: "itinerary" };
const published: ResourceRef = { id: "itin-1", kind: "itinerary", surface: "published" };

test("the eviction is an optional member, so a cache of the three verbs is still a studio cache", () => {
  expect(holds<ThreeVerbCache extends StudioCache ? true : false>(true)).toBe(true);
  expect(holds<Same<StudioCache["evict"], ((key: ResourceRef) => void) | undefined>>(true)).toBe(
    true,
  );
});

test("an invalidated entry still answers, which is what an eviction is for", async () => {
  // The control: the exposure the eviction closes.
  const cache = staleKeepingCache();
  cache.seed(draft, { id: "itin-1" });

  await cache.invalidate(draft);

  expect(cache.get(draft)).toEqual({ id: "itin-1" });
});

test("evictResources removes each entry through the cache's own evict, and says it did", () => {
  const base = staleKeepingCache();
  const evicted: ResourceRef[] = [];
  const cache: StudioCache = {
    ...base,
    evict: (key) => {
      evicted.push(key);
      base.seed(key, undefined);
    },
  };
  base.seed(draft, { id: "itin-1" });
  base.seed(published, { id: "itin-1" });

  expect(evictResources(cache, draft, published)).toBe(true);

  expect(evicted).toEqual([draft, published]);
  expect(cache.get(draft)).toBeUndefined();
  expect(cache.get(published)).toBeUndefined();
});

test("evictResources calls the eviction as the cache's own method", () => {
  // A cache written as a class reads its entries off `this`.
  class EntryCache implements StudioCache {
    readonly entries = new Map<string, unknown>([["itin-1", { id: "itin-1" }]]);

    evict(key: ResourceRef): void {
      this.entries.delete(("id" in key ? key.id : undefined) ?? key.kind);
    }

    get<T>(): T | undefined {
      return undefined;
    }

    async invalidate(): Promise<void> {}

    set(): void {}
  }
  const cache = new EntryCache();

  expect(evictResources(cache, draft)).toBe(true);
  expect(cache.entries.size).toBe(0);
});

test("a cache that states no eviction is left as it is, and the answer says nothing was removed", () => {
  const cache = staleKeepingCache();
  cache.seed(draft, { id: "itin-1" });

  expect(evictResources(cache, draft)).toBe(false);
  expect(evictResources({ ...cache, evict: undefined }, draft)).toBe(false);

  expect(cache.get(draft)).toEqual({ id: "itin-1" });
});

test("evictResources holds what a cache's eviction throws, removes the other entries and says one may stand", () => {
  const evicted: ResourceRef[] = [];
  const cache: StudioCache = {
    ...staleKeepingCache(),
    evict: (key) => {
      if (key === draft) {
        throw new Error("the cache is down");
      }

      evicted.push(key);
    },
  };

  // A delete runs it once the server has confirmed: thrown from here, the fault would be
  // reported as the failure of a delete that landed.
  expect(evictResources(cache, draft, published)).toBe(false);
  expect(evicted).toEqual([published]);
});

test("invalidateLanded marks every resource stale in one round, on the cache itself, and says it did", async () => {
  /** A cache written as a class, whose verbs read their own `this`. */
  class RoundsCache {
    readonly rounds: (readonly ResourceRef[])[] = [];

    get<T>(_key: ResourceRef): T | undefined {
      return undefined;
    }

    async invalidate(...keys: readonly ResourceRef[]): Promise<void> {
      this.rounds.push(keys);
    }

    set<T>(_key: ResourceRef, _value: T): void {}
  }
  const cache = new RoundsCache();

  await expect(invalidateLanded(cache, draft, published)).resolves.toBe(true);

  expect(cache.rounds).toEqual([[draft, published]]);
});

test("invalidateLanded never rejects: a cache that fails, by a rejection or by a throw, is answered as false", async () => {
  const rejecting: StudioCache = {
    ...staleKeepingCache(),
    invalidate: async () => {
      throw new Error("the read that follows the eviction failed");
    },
  };
  const throwing: StudioCache = {
    ...staleKeepingCache(),
    invalidate: () => {
      throw new Error("the cache is torn down");
    },
  };

  // The write has landed by the time the cache is told, so its fault is no fault of the write.
  await expect(invalidateLanded(rejecting, draft)).resolves.toBe(false);
  await expect(invalidateLanded(throwing, draft)).resolves.toBe(false);
});

test("get and set are typed by the kind of resource the key names", () => {
  const cache: StudioCache = fakeStudioCache();
  cache.set({ kind: "activities" }, []);

  const activities = cache.get({ kind: "activities" });
  const itinerary = cache.get({ id: "itin-1", kind: "itinerary", surface: "published" });

  // A read names no type of its own: the key's kind says what the entry holds.
  holds<Same<typeof activities, CategoryActivities[] | undefined>>(true);
  holds<Same<typeof itinerary, ItineraryWithDetails | undefined>>(true);
  // A seed under a kind is the kind's own value, so one of another shape is refused where it is
  // written.
  holds<Same<Parameters<typeof cache.set<"itinerary">>[1], ItineraryWithDetails>>(true);
  refuted<{ name: string } extends Parameters<typeof cache.set<"itinerary">>[1] ? true : false>(
    false,
  );
  expect(activities).toEqual([]);
});
