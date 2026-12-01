// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { Collection, CollectionsTarget } from "@mountaya/studio";

import { makeCollection } from "../../testing/collections.js";
import type { EntityCollections } from "./useEntityCollections.js";

/**
 * useEntityCollections is the shared loader behind both collection pickers. These
 * tests pin the half a wrong answer would be silent about: the organization the target
 * belongs to, which decides where a new collection is created and therefore whether
 * the add that follows is legal. It is read off the RESOURCE record (the itinerary's
 * or the zone's own organization_id), so the two families are covered separately.
 */

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Hoisted holders for the reads the hook makes: every collection the reader can see, the
// collections holding the target, and the query each listing was read with.
const listed = vi.hoisted(() => ({ current: [] as Collection[] }));
const holding = vi.hoisted(() => ({ current: [] as Collection[] }));
const listingQueries = vi.hoisted(() => ({
  current: [] as (Readonly<Record<string, unknown>> | undefined)[],
}));
// A record names its organization, or `null` where it is a personal resource owned by none: the
// spelling the wire uses. A null holder is a record that has not resolved.
const itineraryRecord = vi.hoisted(() => ({
  current: null as { organization_id: string | null } | null,
}));
const zoneRecord = vi.hoisted(() => ({
  current: null as { organization_id: string | null } | null,
}));
// Whether the read of the target's record failed.
const recordFailed = vi.hoisted(() => ({ current: false }));
const recordIds = vi.hoisted(() => ({
  itinerary: undefined as string | undefined,
  zone: undefined as string | undefined,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/client-react")>();

  return {
    ...actual,
    useItinerary: (itineraryId: string | undefined) => {
      recordIds.itinerary = itineraryId;

      return { data: itineraryRecord.current ?? undefined, isError: recordFailed.current };
    },
    useCollections: (query?: Readonly<Record<string, unknown>>) => {
      listingQueries.current.push(query);
      const holds = query !== undefined && ("itinerary_id" in query || "zone_id" in query);

      return {
        data: holds ? holding.current : listed.current,
        fetchNextPage: async () => undefined,
        hasNextPage: false,
        isError: false,
        isFetchingNextPage: false,
        isPending: false,
        refetch: async () => undefined,
      };
    },
    useZone: (zoneId: string | undefined) => {
      recordIds.zone = zoneId;

      return { data: zoneRecord.current ?? undefined, isError: recordFailed.current };
    },
  };
});

const { useEntityCollections } = await import("./useEntityCollections.js");

/** Requires `true`, so a type probe that stopped holding fails to compile. */
const holds = <T extends true>(_probe: T): void => {};

/** The spelling the probe gives an organization the record has not answered yet. */
const UNRESOLVED = "(unresolved)";

/** Probe renders the hook's result as readable text so a test can assert on it. */
const Probe = ({ target }: { target: CollectionsTarget }) => {
  const { data, organizationError, organizationId, organizationPending } =
    useEntityCollections(target);

  return (
    <output>
      {JSON.stringify({
        has: (data ?? []).map((row) => row.has),
        names: (data ?? []).map((row) => row.name),
        organizationError,
        organizationId: organizationId === undefined ? UNRESOLVED : organizationId,
        organizationPending,
      })}
    </output>
  );
};

const readProbe = (): {
  has: boolean[];
  names: string[];
  organizationError: boolean;
  organizationId: string | null;
  organizationPending: boolean;
} => JSON.parse(screen.getByRole("status").textContent ?? "{}");

afterEach(() => {
  listed.current = [];
  holding.current = [];
  listingQueries.current = [];
  itineraryRecord.current = null;
  zoneRecord.current = null;
  recordIds.itinerary = undefined;
  recordIds.zone = undefined;
  recordFailed.current = false;
});

test("an itinerary target reports the itinerary's own organization", () => {
  const alps = makeCollection({ id: "col-1", is_private: true, name: "Alps guiding" });
  listed.current = [alps, makeCollection({ id: "col-3", name: "Lakes" })];
  holding.current = [alps];
  itineraryRecord.current = { organization_id: "org-alps" };
  zoneRecord.current = { organization_id: "org-other" };

  render(<Probe target={{ entity: "itinerary", entityId: "itin-1" }} />);

  // The rows project onto the shared shape, and the scope comes off the itinerary record, never
  // off the zone read, which stays disabled.
  expect(readProbe()).toMatchObject({
    has: [true, false],
    names: ["Alps guiding", "Lakes"],
    organizationId: "org-alps",
  });
  expect(recordIds.itinerary).toBe("itin-1");
  expect(recordIds.zone).toBeUndefined();
});

test("an itinerary target reads every collection, and those holding the itinerary", () => {
  render(<Probe target={{ entity: "itinerary", entityId: "itin-1" }} />);

  expect(listingQueries.current).toContainEqual(undefined);
  expect(listingQueries.current).toContainEqual({ itinerary_id: "itin-1" });
});

test("a zone target reports the zone's own organization, from the collections holding the zone", () => {
  const hazards = makeCollection({ id: "col-2", is_private: true, name: "Hazard areas" });
  listed.current = [hazards];
  holding.current = [hazards];
  zoneRecord.current = { organization_id: "org-alps" };
  itineraryRecord.current = { organization_id: "org-other" };

  render(<Probe target={{ entity: "zone", entityId: "zone-1" }} />);

  expect(readProbe()).toMatchObject({
    has: [true],
    names: ["Hazard areas"],
    organizationId: "org-alps",
  });
  expect(listingQueries.current).toContainEqual({ zone_id: "zone-1" });
  expect(recordIds.zone).toBe("zone-1");
  expect(recordIds.itinerary).toBeUndefined();
});

test("the organization is unresolved and pending until the target's record resolves", () => {
  listed.current = [makeCollection({ id: "col-1", is_private: true, name: "Alps guiding" })];

  render(<Probe target={{ entity: "itinerary", entityId: "itin-1" }} />);

  // The membership list can render before the record lands, so the scope reports no answer
  // rather than a guess a create would file the collection under.
  expect(readProbe()).toMatchObject({
    organizationError: false,
    organizationId: UNRESOLVED,
    organizationPending: true,
  });
});

test.each([
  { entity: "itinerary", entityId: "itin-1" },
  { entity: "zone", entityId: "zone-1" },
] as const)(
  "a personal $entity's record is a resolved one: its organization is null and nothing is pending",
  (target) => {
    // A personal resource belongs to no organization, and the wire says so with `null`. That is
    // an answer, so the scope is neither pending nor failed and a create may be offered.
    itineraryRecord.current = { organization_id: null };
    zoneRecord.current = { organization_id: null };

    render(<Probe target={target} />);

    expect(readProbe()).toMatchObject({
      organizationError: false,
      organizationId: null,
      organizationPending: false,
    });
  },
);

test("a record whose read failed reports the failure, with the organization unresolved", () => {
  recordFailed.current = true;

  render(<Probe target={{ entity: "zone", entityId: "zone-1" }} />);

  expect(readProbe()).toMatchObject({
    organizationError: true,
    organizationId: UNRESOLVED,
    organizationPending: false,
  });
});

test("the hook's answer is the published interface, which tells a personal scope from no answer", () => {
  holds<ReturnType<typeof useEntityCollections> extends EntityCollections ? true : false>(true);
  holds<EntityCollections extends ReturnType<typeof useEntityCollections> ? true : false>(true);
  holds<null extends EntityCollections["organizationId"] ? true : false>(true);
  holds<undefined extends EntityCollections["organizationId"] ? true : false>(true);

  render(<Probe target={{ entity: "itinerary", entityId: "itin-1" }} />);

  expect(readProbe().names).toEqual([]);
});
