// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vite-plus/test";

import { createUiStore, type StudioUrlSeam } from "@mountaya/studio";
import { fakeStudioUrlSeam } from "@mountaya/studio/testing";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
  useStudioOrganizations,
  useStudioWritableOrganizations,
} from "./organizations.js";
import { StudioProvider } from "./studio.js";

/**
 * The roster is DATA the host hands down rather than a read of its own, so what these hold is
 * the two things a consumer can get wrong: the shape of the absence, and the predicate that
 * collapses the three spellings of "personal".
 */
test("a studio with no host binding gets an empty, SETTLED roster", () => {
  const { result } = renderHook(() => useStudioOrganizations());

  // Settled rather than pending, which is the difference between "this product has no
  // organizations" and "the roster has not loaded": a pending default would leave every
  // scope switcher spinning forever in a consumer who will never have one.
  expect(result.current.readable).toEqual({ isPending: false, options: [] });
  expect(result.current.writable.options).toEqual([]);
  expect(result.current.writable.defaultOrganizationId).toBeNull();
  expect([...result.current.writable.writableOrgIds]).toEqual([]);
});

test("with no shared root, only an ABSENT id is personal", () => {
  const { result } = renderHook(() => useStudioOrganizations());

  // The reading a personal-content model already has: a studio mounted this way scopes every
  // write to the organization it was handed. A host WITH a shared root folds its own id in
  // too, which is the third spelling and the one that compiles wherever the other two do.
  expect(result.current.isPersonalScope(undefined)).toBe(true);
  expect(result.current.isPersonalScope(null)).toBe(true);
  expect(result.current.isPersonalScope("org-1")).toBe(false);
});

test("the host's roster reaches every surface beneath it", () => {
  const organizations: StudioOrganizations = {
    isPersonalScope: (id) => id === null || id === undefined || id === "org-root",
    readable: {
      isPending: false,
      options: [
        { id: null, label: "Personal", role: null },
        { id: "org-1", label: "Alps", role: "viewer" },
      ],
    },
    writable: {
      defaultOrganizationId: "org-1",
      options: [{ id: "org-1", label: "Alps", role: "contributor" }],
      writableOrgIds: new Set(["org-1"]),
    },
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioOrganizationsProvider organizations={organizations}>
      {children}
    </StudioOrganizationsProvider>
  );

  const { result } = renderHook(() => useStudioOrganizations(), { wrapper });

  // The two halves answer different questions and a viewer-role member belongs in exactly one
  // of them: "whose folders may I look at" includes them, "where may I create things" does not.
  expect(result.current.readable.options).toHaveLength(2);
  expect(result.current.writable.options).toHaveLength(1);
  expect(result.current.isPersonalScope("org-root")).toBe(true);
});

/**
 * A host's roster: the personal space under the shared root, an organization whose agreement
 * includes Map Studio, and the host's write refusal, where a case states one.
 */
const hostRoster = (writeRefusal?: StudioOrganizations["writeRefusal"]): StudioOrganizations => ({
  isPersonalScope: (organizationId) =>
    organizationId === null || organizationId === undefined || organizationId === "root",
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: "root",
    options: [
      { id: "root", label: "Personal space", role: null },
      { id: "org-1", label: "Trail Team", role: "owner" },
    ],
    writableOrgIds: new Set(["org-1"]),
  },
  writeRefusal,
});

/** zoneRefused is a host's refusal for a personal zone, the one scope that holds none. */
const zoneRefused: StudioOrganizations["writeRefusal"] = (resource, organizationId) =>
  resource === "zone" && (organizationId == null || organizationId === "root") ? "personal" : null;

const withRoster = (organizations: StudioOrganizations) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <StudioOrganizationsProvider organizations={organizations}>
      {children}
    </StudioOrganizationsProvider>
  );

  return Wrapper;
};

test("the writable roster for a resource offers only the scopes the host takes it in", () => {
  const { result } = renderHook(() => useStudioWritableOrganizations("zone"), {
    wrapper: withRoster(hostRoster(zoneRefused)),
  });

  // The personal space holds no zone, so a zone create preselects the organization instead.
  expect(result.current).toEqual({
    available: true,
    defaultOrganizationId: "org-1",
    options: [{ id: "org-1", label: "Trail Team", role: "owner" }],
  });
});

test("the roster's own default stands for a resource the host takes there", () => {
  const { result } = renderHook(() => useStudioWritableOrganizations("itinerary"), {
    wrapper: withRoster(hostRoster(zoneRefused)),
  });

  expect(result.current.defaultOrganizationId).toBe("root");
  expect(result.current.options.map((option) => option.id)).toEqual(["root", "org-1"]);
});

test("a personal default stands for a resource the personal space keeps", () => {
  // A roster whose default is the viewer's own space spelled null, as a host with no shared
  // root organization states it. The personal space keeps itineraries, so the default is not
  // traded for the first organization the picker offers.
  const personalDefault: StudioOrganizations = {
    ...hostRoster(zoneRefused),
    writable: {
      defaultOrganizationId: null,
      options: [{ id: "org-1", label: "Trail Team", role: "owner" }],
      writableOrgIds: new Set(["org-1"]),
    },
  };

  const itinerary = renderHook(() => useStudioWritableOrganizations("itinerary"), {
    wrapper: withRoster(personalDefault),
  });
  expect(itinerary.result.current.defaultOrganizationId).toBeNull();

  // The control: the same null default for a zone, which the personal space does not keep,
  // falls to the first organization that takes it.
  const zone = renderHook(() => useStudioWritableOrganizations("zone"), {
    wrapper: withRoster(personalDefault),
  });
  expect(zone.result.current.defaultOrganizationId).toBe("org-1");
});

test("a resource every scope refuses has no target, and says so", () => {
  // A reader whose only scope is the personal space, which holds no zone.
  const personalOnly: StudioOrganizations = {
    ...hostRoster(zoneRefused),
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set<string>() },
  };
  const { result } = renderHook(() => useStudioWritableOrganizations("zone"), {
    wrapper: withRoster(personalOnly),
  });

  expect(result.current).toEqual({ available: false, defaultOrganizationId: null, options: [] });
});

test("a roster that states no write refusal answers its writable half as it stands", () => {
  // The defined absence: every scope takes every write, the viewer's own space included.
  for (const roster of [hostRoster(), undefined]) {
    const { result } = renderHook(() => useStudioWritableOrganizations("zone"), {
      wrapper: roster === undefined ? undefined : withRoster(roster),
    });

    expect(result.current.available).toBe(true);
    expect(result.current.options).toEqual(roster?.writable.options ?? []);
    expect(result.current.defaultOrganizationId).toBe(
      roster?.writable.defaultOrganizationId ?? null,
    );
  }
});

/** A roster with two organizations beside the personal space, defaulting to the personal space. */
const twoTeams = (writeRefusal?: StudioOrganizations["writeRefusal"]): StudioOrganizations => ({
  ...hostRoster(writeRefusal),
  writable: {
    defaultOrganizationId: "root",
    options: [
      { id: "root", label: "Personal space", role: null },
      { id: "org-1", label: "Trail Team", role: "owner" },
      { id: "org-2", label: "Ski Club", role: "contributor" },
    ],
    writableOrgIds: new Set(["org-1", "org-2"]),
  },
});

/** withScope renders under `organizations` and a studio whose URL is `url`. */
const withScope = (organizations: StudioOrganizations, url: StudioUrlSeam) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <StudioOrganizationsProvider organizations={organizations}>
      <StudioProvider
        data={{ context: { capabilities: new Set<string>(), url }, store: createUiStore() }}
      >
        {children}
      </StudioProvider>
    </StudioOrganizationsProvider>
  );

  return Wrapper;
};

test("a create preselects the organization the reader is browsing", () => {
  // The reader picked the Ski Club in the sidenav: the itinerary they create, import or have
  // suggested from there lands in the Ski Club unless they pick another, as a collection does.
  const { result } = renderHook(() => useStudioWritableOrganizations("itinerary"), {
    wrapper: withScope(twoTeams(), fakeStudioUrlSeam({ organization_id: "org-2" })),
  });

  expect(result.current.defaultOrganizationId).toBe("org-2");
});

test("a create preselects the personal space the reader is browsing", () => {
  // A roster whose own default is the one organization the reader belongs to, as a host
  // preselects for a member of a single team: browsing the personal space still wins.
  const oneTeam: StudioOrganizations = {
    ...hostRoster(),
    writable: { ...hostRoster().writable, defaultOrganizationId: "org-1" },
  };

  for (const url of [fakeStudioUrlSeam(), fakeStudioUrlSeam({ organization_id: "root" })]) {
    const { result } = renderHook(() => useStudioWritableOrganizations("itinerary"), {
      wrapper: withScope(oneTeam, url),
    });

    expect(result.current.defaultOrganizationId).toBe("root");
  }
});

test("the preselection follows the reader to another scope", () => {
  const url = fakeStudioUrlSeam({ organization_id: "org-1" });
  const { result } = renderHook(() => useStudioWritableOrganizations("itinerary"), {
    wrapper: withScope(twoTeams(), url),
  });

  act(() => {
    url.write({ organization_id: "org-2" });
  });

  expect(result.current.defaultOrganizationId).toBe("org-2");
});

test("a scope the resource cannot be created in leaves the roster's own default", () => {
  // The personal space holds no zone, and a scope the reader only reads in is no target: a
  // create from either preselects as the roster says rather than an option the picker lacks.
  const zone = renderHook(() => useStudioWritableOrganizations("zone"), {
    wrapper: withScope(twoTeams(zoneRefused), fakeStudioUrlSeam()),
  });
  expect(zone.result.current.defaultOrganizationId).toBe("org-1");

  const readOnly = renderHook(() => useStudioWritableOrganizations("itinerary"), {
    wrapper: withScope(twoTeams(), fakeStudioUrlSeam({ organization_id: "org-viewer" })),
  });
  expect(readOnly.result.current.defaultOrganizationId).toBe("root");
});

test("a studio whose host mirrors no URL keeps the roster's own default", () => {
  // No URL is no scope being browsed, rather than the personal space chosen: the host's
  // preselection is the only answer there is.
  const oneTeam: StudioOrganizations = {
    ...hostRoster(),
    writable: { ...hostRoster().writable, defaultOrganizationId: "org-1" },
  };
  const { result } = renderHook(() => useStudioWritableOrganizations("itinerary"), {
    wrapper: withRoster(oneTeam),
  });

  expect(result.current.defaultOrganizationId).toBe("org-1");
});
