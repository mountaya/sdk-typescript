import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { CollabResource, UiStore } from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import {
  useActiveCollabResources,
  useActiveItineraryResource,
  usePeerLockHolderId,
  usePeerLockHolderIds,
} from "./useCollabResources.js";

afterEach(cleanup);

const now = new Date("2026-01-01T00:00:00.000Z");
const createdBy = { id: "00000000-0000-0000-0000-000000000001" };

const wrap = (store: UiStoreApi) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <StudioProvider data={{ store: store }}>{children}</StudioProvider>;
  };

/**
 * The two records the store's open slots hold, taken from the SETTERS rather than from
 * `@mountaya/client`. The wire contract is the client's and this package does not republish
 * it, so a fixture here names the shape the store itself asks for, which is also the shape
 * that has to keep compiling if the slot narrows.
 */
type OpenItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type OpenZone = NonNullable<Parameters<UiStore["setActiveZone"]>[0]>;

/** itineraryFixture is the minimal open itinerary: only its id is read to derive a resource. */
const itineraryFixture = (): OpenItinerary => ({
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: now,
  created_by: createdBy,
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Traverse",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: now,
  waypoints: [],
});

/** zoneFixture is the minimal open zone, the same way: the id is the whole of what is read. */
const zoneFixture = (): OpenZone => ({
  created_at: now,
  created_by: createdBy,
  description: "Zone",
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  } as OpenZone["geojson"],
  has_unpublished_changes: false,
  id: "zone-a",
  is_private: true,
  level: "info",
  mode: "polygon",
  name: "Zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: now,
});

test("is empty when neither an itinerary nor a zone is open", () => {
  const store = createUiStore();

  const { result } = renderHook(() => useActiveCollabResources(), { wrapper: wrap(store) });

  expect(result.current).toEqual([]);
});

test("holds only the itinerary resource when just an itinerary is open", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture());

  const { result } = renderHook(() => useActiveCollabResources(), { wrapper: wrap(store) });

  expect(result.current).toEqual([{ id: "itin-1", kind: "itineraries" }]);
});

test("holds only the zone resource when just a zone is open", () => {
  const store = createUiStore();
  store.getState().setActiveZone(zoneFixture());

  const { result } = renderHook(() => useActiveCollabResources(), { wrapper: wrap(store) });

  expect(result.current).toEqual([{ id: "zone-a", kind: "zones" }]);
});

test("holds the itinerary before the zone when both are open", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture());
  store.getState().setActiveZone(zoneFixture());

  const { result } = renderHook(() => useActiveCollabResources(), { wrapper: wrap(store) });

  // The open set is ordered itinerary-then-zone, the order the surfaces fold it in.
  expect(result.current).toEqual([
    { id: "itin-1", kind: "itineraries" },
    { id: "zone-a", kind: "zones" },
  ]);
});

test("keeps one array reference while the same resources stay open", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture());
  store.getState().setActiveZone(zoneFixture());

  const { rerender, result } = renderHook(() => useActiveCollabResources(), {
    wrapper: wrap(store),
  });
  const first = result.current;

  // A mutation that leaves both open ids untouched (a peer joining the itinerary's collab
  // slice) must not perturb the open set: the array is memoised on the two resource handles,
  // so it stays one reference while the same resources stay open, even across a re-render.
  act(() => {
    store
      .getState()
      .collabPeerJoin({ id: "itin-1", kind: "itineraries" }, { connectedAt: 1, userId: "peer-1" });
  });
  rerender();

  expect(result.current).toBe(first);
});

test("the itinerary handle keeps its identity while the same itinerary stays open", () => {
  // Every collaboration surface keys a selector or an effect on this handle. A fresh object
  // per render would re-subscribe the roster, the badges and the draft fold on every frame.
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture());

  const { rerender, result } = renderHook(() => useActiveItineraryResource(), {
    wrapper: wrap(store),
  });
  const first = result.current;

  rerender();

  expect(result.current).toBe(first);
});

const itineraryResource: CollabResource = { id: "it-1", kind: "itineraries" };
const zoneResource: CollabResource = { id: "zone-1", kind: "zones" };

test("names the peer holding an entity, and nobody when it is free", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itineraryResource, "segment", "seg-1", "u2");

  const held = renderHook(() => usePeerLockHolderId(itineraryResource, "segment", "seg-1"), {
    wrapper: wrap(store),
  });
  expect(held.result.current).toBe("u2");

  const free = renderHook(() => usePeerLockHolderId(itineraryResource, "segment", "seg-free"), {
    wrapper: wrap(store),
  });
  expect(free.result.current).toBeNull();

  // A null id (a draft or create row with no server identity a peer could hold) is never
  // locked, rather than resolving to whatever the store happens to have under `null`.
  const draft = renderHook(() => usePeerLockHolderId(itineraryResource, "segment", null), {
    wrapper: wrap(store),
  });
  expect(draft.result.current).toBeNull();
});

test("a lock in one open document never reaches a row in the other", () => {
  // The scoping is the whole reason the resource is a parameter: an itinerary row and a zone
  // panel read the same store while a user has both open, and a lock held in one must not make
  // an unrelated row in the other inert.
  const store = createUiStore();
  store.getState().collabSetLock(zoneResource, "zone", "zone-1", "u2");

  const zone = renderHook(() => usePeerLockHolderId(zoneResource, "zone", "zone-1"), {
    wrapper: wrap(store),
  });
  expect(zone.result.current).toBe("u2");

  const itinerary = renderHook(() => usePeerLockHolderId(itineraryResource, "zone", "zone-1"), {
    wrapper: wrap(store),
  });
  expect(itinerary.result.current).toBeNull();
});

test("names the peer holding each entity of a list, and hands back one map until a holder changes", () => {
  // A chain's rows read their holders in one subscription, through the same lookup the per-row
  // hook reads, so a lock on another entity, in another document, or any other write to the
  // store leaves the map a row list memoizes on untouched.
  const store = createUiStore();
  const segments = [{ id: "seg-1" }, { id: "seg-2" }, { id: "seg-3" }];
  store.getState().collabSetLock(itineraryResource, "segment", "seg-2", "u2");

  const held = renderHook(() => usePeerLockHolderIds(itineraryResource, "segment", segments), {
    wrapper: wrap(store),
  });
  const first = held.result.current;
  expect([...first]).toEqual([["seg-2", "u2"]]);

  act(() => {
    store.getState().collabSetLock(zoneResource, "zone", "zone-1", "u3");
    store.getState().collabSetLock(itineraryResource, "waypoint", "seg-1", "u3");
  });
  expect(held.result.current).toBe(first);

  act(() => {
    store.getState().collabSetLock(itineraryResource, "segment", "seg-3", "u4");
  });
  expect([...held.result.current]).toEqual([
    ["seg-2", "u2"],
    ["seg-3", "u4"],
  ]);
});

test("holds no lock for a list when no document is open", () => {
  const store = createUiStore();
  store.getState().collabSetLock(itineraryResource, "segment", "seg-1", "u2");

  const held = renderHook(() => usePeerLockHolderIds(null, "segment", [{ id: "seg-1" }]), {
    wrapper: wrap(store),
  });

  expect(held.result.current.size).toBe(0);
});

/**
 * A store whose reads of the collaboration slice are counted, over the store it wraps.
 *
 * Each state object is handed out behind one proxy, kept for as long as the state stands, so a
 * selector reads the same object from one call to the next and the count is the selector's own.
 */
const lockReadsOf = (store: UiStoreApi): { readonly api: UiStoreApi; reads: number } => {
  const proxies = new WeakMap<UiStore, UiStore>();
  const counted: { readonly api: UiStoreApi; reads: number } = {
    api: {
      ...store,
      getState: () => {
        const state = store.getState();
        const known = proxies.get(state);
        if (known !== undefined) {
          return known;
        }

        const proxy = new Proxy(state, {
          get: (target, key, receiver) => {
            if (key === "collabByResource") {
              counted.reads += 1;
            }

            return Reflect.get(target, key, receiver);
          },
        });
        proxies.set(state, proxy);

        return proxy;
      },
    },
    reads: 0,
  };

  return counted;
};

/**
 * The reads of the collaboration slice one store notification may cost a list of lock holders.
 *
 * One, whatever the chain's length: the studio's list selector answers the whole kind in one
 * read, where one lookup per entity would cost the chain's length on every notification.
 */
const LOCK_HOLDERS_BUDGET = 1;

test("hot-path budget lock-holders: a store notification reads the lock holders of a chain at most LOCK_HOLDERS_BUDGET times, whatever its length", () => {
  // One lookup per entity makes every store notification cost the chain's length. The studio's
  // list selector answers the whole kind in one read, so a chain of two hundred rows reads the
  // collaboration slice as often as a chain of one.
  const readsPerNotification = (length: number): number => {
    const store = createUiStore();
    const chain = Array.from({ length }, (_, index) => ({ id: `seg-${index}` }));
    store.getState().collabSetLock(itineraryResource, "segment", "seg-0", "u2");
    const counted = lockReadsOf(store);
    const held = renderHook(() => usePeerLockHolderIds(itineraryResource, "segment", chain), {
      wrapper: wrap(counted.api),
    });

    counted.reads = 0;
    // A write the list does not follow: the hook's selector runs, and nothing renders.
    act(() => store.setState({ locating: true }));
    const reads = counted.reads;
    held.unmount();

    return reads;
  };

  const forOne = readsPerNotification(1);

  // The selector ran: a count of zero would budget a notification the hook never heard.
  expect(forOne).toBeGreaterThan(0);
  expect(forOne).toBeLessThanOrEqual(LOCK_HOLDERS_BUDGET);
  expect(readsPerNotification(200)).toBe(forOne);
});

test("a lock on an entity the list does not hold hands back the same map", () => {
  const store = createUiStore();
  const segments = [{ id: "seg-1" }, { id: "seg-2" }];
  store.getState().collabSetLock(itineraryResource, "segment", "seg-2", "u2");

  const held = renderHook(() => usePeerLockHolderIds(itineraryResource, "segment", segments), {
    wrapper: wrap(store),
  });
  const first = held.result.current;

  // A segment of the same resource and kind that this list does not render.
  act(() => {
    store.getState().collabSetLock(itineraryResource, "segment", "seg-elsewhere", "u5");
  });

  expect(held.result.current).toBe(first);
  expect([...held.result.current]).toEqual([["seg-2", "u2"]]);
});
