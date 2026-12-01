// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Itinerary } from "@mountaya/client";
import { createStaticViewer } from "@mountaya/studio";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../headless/providers/organizations.js";
import { makeItinerary } from "../testing/itinerary.js";
import { unsettledViewer, type ViewerFixture, viewerWith, WithViewer } from "../testing/viewer.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

// The itinerary listing, driven from a holder so a test sets the rows without a query client.
// The CEILINGS are not stubbed: both hooks read them off the viewer seam, so the harness drives a
// real static viewer through the real adapter, which is what makes this suite cover the chain
// that actually runs rather than the arithmetic in isolation.
let rows: Itinerary[] | undefined = [];

// Whether the listing goes on past the rows held, as its next cursor says.
let hasNextPage = false;

// Whether the listing was asked to run, recorded per render. `useItineraryUsage` gates the query
// on there being a ceiling to check, and a mock that ignored `enabled` would report a hook that
// fires a request for every uncapped viewer as passing.
let enabledCalls: (boolean | undefined)[] = [];

// The query each render read the listing with, and every next page asked for.
let queries: ({ readonly limit?: number | undefined } | undefined)[] = [];
let nextPages = 0;

// The listing is published, so the override names the package that owns it. Partial rather than
// whole: a total mock of a published entry lists everything the module exports TODAY, so an
// export added later is simply absent and the failure names the missing key rather than the
// mock that stopped being complete.
vi.mock("@mountaya/client-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/client-react")>();

  return {
    ...actual,
    useItineraries: (
      query?: { readonly limit?: number | undefined },
      options?: { enabled?: boolean },
    ) => {
      enabledCalls.push(options?.enabled);
      queries.push(query);

      return {
        data: options?.enabled === false ? undefined : rows,
        fetchNextPage: async () => {
          nextPages += 1;
        },
        hasNextPage: options?.enabled !== false && hasNextPage,
        isError: false,
        isFetchingNextPage: false,
      };
    },
  };
});

const { useAgreementLimits, useItineraryEntryUsage, useItineraryUsage } =
  await import("./useAgreementLimits.js");

/** The ceiling these suites name when they want one to bite. */
const capped: ViewerFixture = { limits: { itineraries: 2 } };

/**
 * renderLimitsHook mounts a hook under a settled viewer built from the fixture, and the roster
 * a host states, where a case states one.
 *
 * A real viewer rather than a stub of the hook, because what these tests are about is WHERE the
 * ceiling comes from: it is the viewer seam's, and a harness stubbing that would leave the
 * translation untested and answer the inert viewer's null.
 */
const renderLimitsHook = <T,>(
  hook: () => T,
  fixture: ViewerFixture = {},
  organizations?: StudioOrganizations,
) => {
  const viewer = viewerWith(fixture);

  return renderHook(hook, {
    wrapper: ({ children }) =>
      organizations === undefined ? (
        <WithViewer viewer={viewer}>{children}</WithViewer>
      ) : (
        <StudioOrganizationsProvider organizations={organizations}>
          <WithViewer viewer={viewer}>{children}</WithViewer>
        </StudioOrganizationsProvider>
      ),
  });
};

/**
 * rosterWith is a host's roster whose personal space is the absent id and `ROOT`, and whose
 * writable targets are the ones named, the personal space first under `ROOT`.
 */
const ROOT = "root-org";
const rosterWith = (...organizationIds: string[]): StudioOrganizations => ({
  isPersonalScope: (organizationId) =>
    organizationId === null || organizationId === undefined || organizationId === ROOT,
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: ROOT,
    options: [
      { id: ROOT, label: "Personal", role: null },
      ...organizationIds.map((id) => ({ id, label: id, role: "owner" as const })),
    ],
    writableOrgIds: new Set(organizationIds),
  },
});

/** itinerariesOf builds `count` minimal itineraries with distinct ids. */
const itinerariesOf = (count: number): Itinerary[] =>
  Array.from({ length: count }, (_unused, index) =>
    makeItinerary({ id: `it-${index}`, name: `it-${index}` }),
  );

beforeEach(() => {
  rows = [];
  hasNextPage = false;
  enabledCalls = [];
  queries = [];
  nextPages = 0;
});

test("useAgreementLimits reports the ceiling in force", () => {
  const { result } = renderLimitsHook(() => useAgreementLimits(), capped);

  expect(result.current).toEqual({ itineraries: 2 });
});

test("useAgreementLimits reports no ceiling for a viewer whose host caps nothing", () => {
  const { result } = renderLimitsHook(() => useAgreementLimits());

  expect(result.current).toEqual({ itineraries: null });
});

test("useAgreementLimits asks the viewer for the ceiling of the scope it names", () => {
  // The personal space keeps three itineraries and an organization keeps as many as it likes,
  // so the ceiling is a question about the scope a create lands in.
  const asked: (string | null | undefined)[] = [];
  const viewer = {
    ...viewerWith(),
    getItineraryLimit: (organizationId?: string | null | undefined) => {
      asked.push(organizationId);

      return organizationId === "org-1" ? null : 3;
    },
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WithViewer viewer={viewer}>{children}</WithViewer>
  );

  expect(renderHook(() => useAgreementLimits(null), { wrapper }).result.current).toEqual({
    itineraries: 3,
  });
  expect(renderHook(() => useAgreementLimits("org-1"), { wrapper }).result.current).toEqual({
    itineraries: null,
  });
  expect(asked).toContain(null);
  expect(asked).toContain("org-1");
});

test("useAgreementLimits reads an itinerary ceiling that is no finite number as no ceiling", () => {
  // `itineraryCeiling` reads Infinity, the commonest spelling of "unlimited", as no ceiling, and
  // the answer is that rule's rather than a comparison of its own.
  for (const itineraries of [Number.POSITIVE_INFINITY, Number.NaN]) {
    const { result } = renderLimitsHook(() => useAgreementLimits(), { limits: { itineraries } });

    expect(result.current.itineraries, `${itineraries}`).toBeNull();
  }
});

test("useAgreementLimits renders again with a ceiling that lands after it mounted", () => {
  // The personal space's ceiling is read after the studio mounts. A surface that read the seam
  // once would offer a create at three of three and leave the reader to meet the refusal.
  let limit: number | null = null;
  const listeners = new Set<() => void>();
  const viewer = createStaticViewer({
    getItineraryLimit: () => limit,
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => {
        listeners.delete(onChange);
      };
    },
  });
  const { result } = renderHook(() => useAgreementLimits(null), {
    wrapper: ({ children }) => <WithViewer viewer={viewer}>{children}</WithViewer>,
  });

  expect(result.current).toEqual({ itineraries: null });

  act(() => {
    limit = 3;
    for (const listener of listeners) {
      listener();
    }
  });

  expect(result.current).toEqual({ itineraries: 3 });
});

test("useAgreementLimits reads an unsettled session as no ceiling", () => {
  // The seam answers null until a session hydrates, and a PROACTIVE gate has to read that as
  // "no ceiling": refusing work the viewer may be entitled to for the length of a bootstrap is
  // the wrong direction to be wrong in, and the platform's own limit-reached is the enforcement
  // behind it. That is the opposite call from `hasEntitlement`, which answers false while
  // unsettled.
  const { result } = renderHook(() => useAgreementLimits(), {
    wrapper: ({ children }) => <WithViewer viewer={unsettledViewer()}>{children}</WithViewer>,
  });

  expect(result.current).toEqual({ itineraries: null });
});

test("useItineraryUsage counts the personal space alone, and only for a personal target", () => {
  // An organization's listing holds its colleagues' itineraries, so it is no count of the
  // reader's own: a ceiling a host sets on an organization is the API's to answer.
  rows = itinerariesOf(2);

  const personal = renderLimitsHook(() => useItineraryUsage(ROOT), capped, rosterWith("org-1"));
  expect(personal.result.current).toEqual({ atLimit: true, count: 2, limit: 2 });

  enabledCalls = [];
  const organization = renderLimitsHook(
    () => useItineraryUsage("org-1"),
    capped,
    rosterWith("org-1"),
  );
  expect(organization.result.current).toEqual({ atLimit: false, count: 0, limit: null });
  expect(enabledCalls.every((enabled) => enabled === false)).toBe(true);
});

test("useItineraryEntryUsage holds a full personal space shut only where no organization lifts it", () => {
  // The import dropzone and the suggest form open before their staging form picks the scope: an
  // organization the reader may pick later is somewhere the create can still land.
  rows = itinerariesOf(2);

  const alone = renderLimitsHook(() => useItineraryEntryUsage(null), capped, rosterWith());
  expect(alone.result.current.atLimit).toBe(true);

  const withOrganization = renderLimitsHook(
    () => useItineraryEntryUsage(null),
    capped,
    rosterWith("org-1"),
  );
  expect(withOrganization.result.current.atLimit).toBe(false);
  expect(withOrganization.result.current.limit).toBe(2);
});

test("useItineraryUsage counts the itineraries the listing holds", () => {
  // Each itinerary is listed once, whatever collections file it, so the rows are the count.
  rows = itinerariesOf(1);

  const { result } = renderLimitsHook(() => useItineraryUsage(), capped);

  expect(result.current.count).toBe(1);
  expect(result.current.atLimit).toBe(false);
});

test("useItineraryUsage reads the listing in pages the size of the ceiling, and no larger than a page", () => {
  renderLimitsHook(() => useItineraryUsage(), capped);
  expect(queries.at(-1)).toEqual({ limit: 2 });

  queries = [];
  renderLimitsHook(() => useItineraryUsage(), { limits: { itineraries: 250 } });
  expect(queries.at(-1)).toEqual({ limit: 100 });
});

test("useItineraryUsage reads the next page while the listing holds fewer than the ceiling", () => {
  rows = itinerariesOf(1);
  hasNextPage = true;

  renderLimitsHook(() => useItineraryUsage(), capped);

  expect(nextPages).toBeGreaterThan(0);
});

test("useItineraryUsage stops reading once the listing holds as many as the ceiling", () => {
  // Past the ceiling the answer cannot change, so no further page is asked for.
  rows = itinerariesOf(2);
  hasNextPage = true;

  const { result } = renderLimitsHook(() => useItineraryUsage(), capped);

  expect(result.current.atLimit).toBe(true);
  expect(nextPages).toBe(0);
});

test("useItineraryUsage stays under the limit below the ceiling", () => {
  rows = itinerariesOf(1);

  const { result } = renderLimitsHook(() => useItineraryUsage(), capped);

  expect(result.current.atLimit).toBe(false);
});

test("useItineraryUsage flags atLimit once the count reaches the ceiling", () => {
  rows = itinerariesOf(2);

  const { result } = renderLimitsHook(() => useItineraryUsage(), capped);

  expect(result.current.atLimit).toBe(true);
  expect(result.current.limit).toBe(2);
});

test("useItineraryUsage never blocks an uncapped viewer, whatever they own", () => {
  rows = itinerariesOf(12);

  const { result } = renderLimitsHook(() => useItineraryUsage());

  expect(result.current.atLimit).toBe(false);
  expect(result.current.limit).toBeNull();
});

test("useItineraryUsage never fires the listing for an uncapped viewer", () => {
  // The gate this hook exists for cannot turn on a count that has no ceiling to meet, so the
  // request that resolves the count is withheld. It is mounted by the create, import and
  // suggest surfaces, which is most of the studio: one listing each, for an answer that was
  // false before it arrived.
  renderLimitsHook(() => useItineraryUsage());

  expect(enabledCalls.every((enabled) => enabled === false)).toBe(true);
});

test("useItineraryUsage never fires the listing for a viewer whose ceiling is Infinity", () => {
  // No count can reach a ceiling that is not a number, so the listing that resolves the count is
  // withheld exactly as it is for a viewer with no ceiling at all.
  rows = itinerariesOf(12);

  const { result } = renderLimitsHook(() => useItineraryUsage(), {
    limits: { itineraries: Number.POSITIVE_INFINITY },
  });

  expect(enabledCalls.every((enabled) => enabled === false)).toBe(true);
  expect(result.current).toEqual({ atLimit: false, count: 0, limit: null });
});

test("useItineraryUsage fires the listing for a capped viewer", () => {
  renderLimitsHook(() => useItineraryUsage(), capped);

  expect(enabledCalls.every((enabled) => enabled === true)).toBe(true);
});

test("useItineraryUsage treats loading (undefined) data as zero and does not block", () => {
  rows = undefined;

  const { result } = renderLimitsHook(() => useItineraryUsage(), capped);

  expect(result.current.count).toBe(0);
  expect(result.current.atLimit).toBe(false);
});
