// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { LineString, Polygon } from "geojson";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { emailLocalPart } from "@mountaya/elements/collab";
import type { ItinerarySegment } from "@mountaya/elements/data";
import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  type CollabResource,
  createUiStore,
  type UiStore,
  type UiStoreApi,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";
import { useStudioPeerDrafts } from "./useStudioPeerDrafts.js";

afterEach(cleanup);

/** wrap renders the hook under a provider bound to `store`, the one store the test mutates. */
const wrap = (store: UiStoreApi) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <StudioProvider data={{ store: store }}>{children}</StudioProvider>;
  };

// The itinerary fixture's id is "itin-1" and the zone fixture's "zone-a". A segment ghost reads
// from the itinerary resource and a zone ghost from the zone resource, so each test seeds its
// draft under the resource the draft belongs to.
const itineraryResource: CollabResource = { id: "itin-1", kind: "itineraries" };
const zoneResource: CollabResource = { id: "zone-a", kind: "zones" };

/** The record the store's open zone slot holds, taken from its setter. */
type OpenZone = NonNullable<Parameters<UiStore["setActiveZone"]>[0]>;

/** zoneFixture is the minimal saved zone: the hook reads its id, which keys the zone resource. */
const zoneFixture = (): OpenZone => ({
  created_at: new Date(0),
  created_by: { id: "user-1" },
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
  },
  has_unpublished_changes: false,
  id: "zone-a",
  is_private: true,
  level: "info",
  mode: "polygon",
  name: "Avalanche slope",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date(0),
});

/** The routed line a peer's segment draft carries, which its ghost paints. */
const peerLine: LineString = {
  coordinates: [
    [6, 45],
    [6.1, 45.1],
  ],
  type: "LineString",
};

/** The drawn polygon a peer's zone draft carries, painted as it comes. */
const peerZone: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/**
 * peerSegment builds the live segment a peer draft carries. With `withLine` false its geometry
 * is null, the stub a from-scratch edit projects before a route lands.
 */
const peerSegment = (id: string, withLine: boolean): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: new Date(0),
  created_by: { id: "" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: withLine ? { geometries: [peerLine], type: "GeometryCollection" } : null,
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "directions",
  name: id,
  position: 0,
  revision: 0,
  road_access_info: null,
  slope_info: [],
  speed: null,
  speed_info: [],
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
});

/** One member of the directory the resolver below reads names from. */
interface Member {
  email?: string;
  id: string;
  name?: string;
}

/**
 * resolverOver answers the name resolver a host hands the hook: a member's display name, else
 * the local part of their email, else null, which leaves the ghost its initials.
 */
const resolverOver =
  (members: readonly Member[]) =>
  (userId: string): string | null => {
    const member = members.find((candidate) => candidate.id === userId);
    if (!member) {
      return null;
    }

    return member.name ?? (member.email === undefined ? null : emailLocalPart(member.email));
  };

/** A resolver with nobody in its directory, so every ghost reads as initials. */
const resolveNobody = resolverOver([]);

/** storeWithItinerary answers a store whose open itinerary is the fixture one. */
const storeWithItinerary = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());

  return store;
};

/**
 * The palette entry each author of this suite is painted in, written out.
 *
 * Written out and not read back from `collabPeerColor`: a case that asks the rule what the rule
 * answered agrees with whatever it answers, another author's color included. The three differ
 * from each other and none is the palette's first entry, which is what a lookup that missed
 * falls back to.
 */
const authorColors = {
  "peer-1": "#15aabf",
  "peer-itin": "#fd7e14",
  "peer-zone": "#82c91e",
} as const;

/** seedSegmentDraft joins `userId` to the itinerary and gives them a draft of segment `seg-a`. */
const seedSegmentDraft = (store: UiStoreApi, userId: string, withLine = true): void => {
  store.getState().collabPeerJoin(itineraryResource, { connectedAt: 1, userId });
  store
    .getState()
    .collabSetPeerDraft(
      itineraryResource,
      "segment",
      "seg-a",
      userId,
      peerSegment("seg-a", withLine),
    );
};

test("paints a peer's segment draft as a ghost keyed to the segment", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    authorColors["peer-1"],
    expect.any(String),
  );
});

test("paints a peer's zone draft as a ghost keyed to the zone, its polygon as it comes", () => {
  const store = createUiStore();
  store.getState().setActiveZone(zoneFixture());
  store.getState().collabPeerJoin(zoneResource, { connectedAt: 1, userId: "peer-1" });
  store.getState().collabSetPeerZoneDraft(zoneResource, "zone-a", "peer-1", peerZone);
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  // The zone's id rides only in the draft key `zone/{id}`, so the ghost's entity is read back
  // out of the key.
  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "zone-a", kind: "zone" },
    peerZone,
    authorColors["peer-1"],
    expect.any(String),
  );
});

test("paints a segment ghost and a zone ghost when an itinerary and a zone are open at once", () => {
  // Two peers, one present in the itinerary's roster alone and one in the zone's alone: a draft
  // paints on the strength of its own resource's presence.
  const store = storeWithItinerary();
  store.getState().setActiveZone(zoneFixture());
  seedSegmentDraft(store, "peer-itin");
  store.getState().collabPeerJoin(zoneResource, { connectedAt: 1, userId: "peer-zone" });
  store.getState().collabSetPeerZoneDraft(zoneResource, "zone-a", "peer-zone", peerZone);
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  // Each ghost in its own author's color: the two authors sit at two places of the palette, so
  // a ghost painted in the other's, or both in one, is a wrong one here.
  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    authorColors["peer-itin"],
    expect.any(String),
  );
  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "zone-a", kind: "zone" },
    peerZone,
    authorColors["peer-zone"],
    expect.any(String),
  );
  expect(client.setPeerDraft).toHaveBeenCalledTimes(2);
});

test("folds the drafts of open resources alone", () => {
  // The itinerary is open and the zone is not. Both carry a present peer and a live draft, so
  // only the open set keeps the zone's draft off the map.
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-itin");
  store.getState().collabPeerJoin(zoneResource, { connectedAt: 1, userId: "peer-zone" });
  store.getState().collabSetPeerZoneDraft(zoneResource, "zone-a", "peer-zone", peerZone);
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);
  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    authorColors["peer-itin"],
    expect.any(String),
  );
});

test("paints no ghost for a segment the local user is editing", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  // The local edit owns the map for that segment, so the peer's ghost steps aside.
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  expect(client.setPeerDraft).not.toHaveBeenCalled();
});

test("paints no ghost for a zone the local user is reshaping", () => {
  const store = createUiStore();
  store.getState().setActiveZone(zoneFixture());
  store.getState().collabPeerJoin(zoneResource, { connectedAt: 1, userId: "peer-1" });
  store.getState().collabSetPeerZoneDraft(zoneResource, "zone-a", "peer-1", peerZone);
  store.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    zoneId: "zone-a",
  });
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  expect(client.setPeerDraft).not.toHaveBeenCalled();
});

test("clears the ghost when the local user starts editing its segment", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });
  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);

  act(() => {
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  });

  expect(client.clearPeerDraft).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);
});

test("clears the ghost when the peer's draft is removed", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });
  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);

  act(() => {
    store.getState().collabClearPeerDraft(itineraryResource, "segment", "seg-a");
  });

  expect(client.clearPeerDraft).toHaveBeenCalledTimes(1);
  expect(client.clearPeerDraft).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("leaves the map alone when only a peer's selection moves", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });
  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);

  // A selection frame replaces the resource's peers object and keeps its key set, so neither the
  // drafts nor the present ids change and no ghost is painted again.
  act(() => {
    store.getState().collabSetPeerSelection(itineraryResource, "peer-1", {
      id: "seg-b",
      kind: "segment",
    });
  });

  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);
  expect(client.clearPeerDraft).not.toHaveBeenCalled();
});

test("skips a segment draft with no line, the stub an edit carries before a route lands", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1", false);
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  expect(client.setPeerDraft).not.toHaveBeenCalled();
});

test("skips a draft whose author is not present yet, and paints it once they join", () => {
  const store = storeWithItinerary();
  // The draft frame arrives before the peer's presence.
  store
    .getState()
    .collabSetPeerDraft(
      itineraryResource,
      "segment",
      "seg-a",
      "peer-1",
      peerSegment("seg-a", true),
    );
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });
  expect(client.setPeerDraft).not.toHaveBeenCalled();

  act(() => {
    store.getState().collabPeerJoin(itineraryResource, { connectedAt: 1, userId: "peer-1" });
  });

  expect(client.setPeerDraft).toHaveBeenCalledTimes(1);
});

test("labels the ghost with initials of the peer's id when no name resolves", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "ada-lovelace");
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client, resolveNobody), { wrapper: wrap(store) });

  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    expect.any(String),
    "AL",
  );
});

test("labels the ghost with initials when the host hands no resolver at all", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "ada-lovelace");
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useStudioPeerDrafts(client), { wrapper: wrap(store) });

  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    expect.any(String),
    "AL",
  );
});

test("labels the ghost with the peer's display name when the resolver knows them", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "ada-lovelace");
  const client = createMapClientSpy(vi.fn);
  const resolveName = resolverOver([
    { email: "ada@mountaya.com", id: "ada-lovelace", name: "Ada Lovelace" },
  ]);

  renderHook(() => useStudioPeerDrafts(client, resolveName), { wrapper: wrap(store) });

  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    expect.any(String),
    "Ada Lovelace",
  );
});

test("labels the ghost with the local part of a peer's email when they have no display name", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "grace-hopper");
  const client = createMapClientSpy(vi.fn);
  const resolveName = resolverOver([{ email: "grace@mountaya.com", id: "grace-hopper" }]);

  renderHook(() => useStudioPeerDrafts(client, resolveName), { wrapper: wrap(store) });

  expect(client.setPeerDraft).toHaveBeenCalledWith(
    { id: "seg-a", kind: "segment" },
    peerLine,
    expect.any(String),
    "grace",
  );
});

test("paints the ghost in its author's palette color, and another author's ghost in another", () => {
  // The same segment, drafted by one author and then by another: the color follows the author,
  // and the two are told apart by a value written here, since the rule read back would agree
  // with any answer it gave.
  const paintedFor = (userId: string): unknown => {
    const store = storeWithItinerary();
    seedSegmentDraft(store, userId);
    const client = createMapClientSpy(vi.fn);

    const hook = renderHook(() => useStudioPeerDrafts(client, resolveNobody), {
      wrapper: wrap(store),
    });
    const [, , color] = vi.mocked(client.setPeerDraft).mock.calls[0] ?? [];
    hook.unmount();

    return color;
  };

  expect(paintedFor("peer-itin")).toBe("#fd7e14");
  expect(paintedFor("peer-zone")).toBe("#82c91e");
});

test("paints nothing without a client, and paints every ghost again on a client that arrives", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  const first = createMapClientSpy(vi.fn);
  const second = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(
    ({ client }: { client: MapClient | null }) => useStudioPeerDrafts(client, resolveNobody),
    { initialProps: { client: first as MapClient | null }, wrapper: wrap(store) },
  );
  expect(first.setPeerDraft).toHaveBeenCalledTimes(1);

  // The map goes away: what was painted is forgotten with it, and nothing is cleared on a map
  // that is no longer there.
  rerender({ client: null });
  expect(first.clearPeerDraft).not.toHaveBeenCalled();

  rerender({ client: second });
  expect(second.setPeerDraft).toHaveBeenCalledTimes(1);
  expect(second.clearPeerDraft).not.toHaveBeenCalled();
});

test("a ghost painted on a map that went away is not cleared on the one that arrives", () => {
  const store = storeWithItinerary();
  seedSegmentDraft(store, "peer-1");
  const first = createMapClientSpy(vi.fn);
  const second = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(
    ({ client }: { client: MapClient | null }) => useStudioPeerDrafts(client, resolveNobody),
    { initialProps: { client: first as MapClient | null }, wrapper: wrap(store) },
  );
  expect(first.setPeerDraft).toHaveBeenCalledTimes(1);

  // The peer's edit ends while no map is mounted.
  rerender({ client: null });
  act(() => {
    store.getState().collabClearPeerDraft(itineraryResource, "segment", "seg-a");
  });
  rerender({ client: second });

  // The second map never held the ghost: a record kept from the first would clear it there.
  expect(second.clearPeerDraft).not.toHaveBeenCalled();
  expect(second.setPeerDraft).not.toHaveBeenCalled();
});

test("unmounting clears every ghost it painted from a map that outlives it", () => {
  const store = storeWithItinerary();
  store.getState().setActiveZone(zoneFixture());
  seedSegmentDraft(store, "peer-1");
  store.getState().collabPeerJoin(zoneResource, { connectedAt: 1, userId: "peer-2" });
  store.getState().collabSetPeerZoneDraft(zoneResource, "zone-a", "peer-2", peerZone);
  const client = createMapClientSpy(vi.fn);

  const { unmount } = renderHook(() => useStudioPeerDrafts(client, resolveNobody), {
    wrapper: wrap(store),
  });
  expect(client.setPeerDraft).toHaveBeenCalledTimes(2);
  expect(client.clearPeerDraft).not.toHaveBeenCalled();

  unmount();

  expect(vi.mocked(client.clearPeerDraft).mock.calls.map(([entity]) => entity)).toEqual([
    { id: "seg-a", kind: "segment" },
    { id: "zone-a", kind: "zone" },
  ]);
});
