// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Collection, OrganizationRole } from "@mountaya/studio";

import { makeCollection } from "../../testing/collections.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

// The control reads its bus + ctx from useStudio; a recording bus captures the
// tools it dispatches and the ctx carries the REST config seam the query reads.
// Live-zone creates resolve the new id off the create result so the addZone chain
// can fire, so the bus returns an id for a create dispatch.
const dispatch = vi.hoisted(() =>
  vi.fn(async (tool: string, _input?: unknown) =>
    tool === "studio.collection.create"
      ? { data: { collectionId: "col-created" }, ok: true }
      : { ok: true },
  ),
);

// This surface has no inline alert slot (it is a combobox row, not a form), so every
// refusal it surfaces goes to a notification. Stubbing the module is what makes those
// assertable without mounting Mantine's notification system.
const notifyError = vi.hoisted(() => vi.fn());
const notifySuccess = vi.hoisted(() => vi.fn());
const notifyWarning = vi.hoisted(() => vi.fn());

/** A collection a live picker lists, with whether it holds the entity the picker files. */
interface LiveRow {
  readonly collection: Collection;
  readonly has: boolean;
}

// Each source resolves from its own holder so a test arranges the live itinerary, the live zone,
// the credential's own listing or an organization's listing independently. A live picker reads
// every collection and, apart, those holding its entity: the holders of the two live families
// answer both, the second as the rows that hold it.
const itineraryResult = vi.hoisted(() => ({ current: [] as LiveRow[] }));
const zoneResult = vi.hoisted(() => ({ current: [] as LiveRow[] }));
const userListResult = vi.hoisted(() => ({ current: [] as Collection[] }));
const organizationListResult = vi.hoisted(() => ({ current: [] as Collection[] }));

// The query each collections listing was read with, so a test proves which listing the chosen
// scope asked for rather than merely what rendered.
const listingQueries = vi.hoisted(() => ({
  current: [] as (Readonly<Record<string, unknown>> | undefined)[],
}));

// The live mode resolves the entity's own organization off its record; both reads
// are stubbed so a test can put a live entity in an organization. `undefined` stands
// for a record that has not resolved yet, which is the state the Create row is
// withheld in.
const itineraryRecord = vi.hoisted(
  () =>
    ({ current: { organization_id: "org-root" } }) as {
      current: { organization_id: string | null } | undefined;
    },
);
const zoneRecord = vi.hoisted(
  () =>
    ({ current: { organization_id: "org-root" } }) as {
      current: { organization_id: string | null } | undefined;
    },
);

// The LIVE membership listing's own request state. Both modes refuse to render an
// empty list as "no collections yet" while the answer is unknown, so a test drives
// the loading and failed states from here.
const liveListingState = vi.hoisted(() => ({ isError: false, isPending: false }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useCollections: (query?: Readonly<Record<string, unknown>>) => {
    listingQueries.current.push(query);
    const holding = (rows: readonly LiveRow[]) =>
      rows.filter((row) => row.has).map((row) => row.collection);
    const rows =
      query?.itinerary_id !== undefined
        ? holding(itineraryResult.current)
        : query?.zone_id !== undefined
          ? holding(zoneResult.current)
          : query?.organization_id !== undefined
            ? organizationListResult.current
            : [
                ...[...itineraryResult.current, ...zoneResult.current].map((row) => row.collection),
                ...userListResult.current,
              ];
    const settled = !liveListingState.isError && !liveListingState.isPending;

    return {
      data: settled ? rows : undefined,
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isError: liveListingState.isError,
      isFetchingNextPage: false,
      isPending: liveListingState.isPending,
      refetch: vi.fn(),
    };
  },
  useItinerary: () => ({ data: itineraryRecord.current }),
  useZone: () => ({ data: zoneRecord.current }),
}));

// The studio's reader of a bare result's created id, recorded and answering nothing. The picker
// holds the typed answer of a dispatch by name, so it reads the member and asks no reader.
const bareResultReader = vi.hoisted(() => vi.fn(() => null));

// The studio's rule for the scope a create carries, replaced by one case so that the case reads
// who answered the scope: the rule, or a spelling the surface keeps of its own.
const createScopeRule = vi.hoisted(() => ({
  current: null as ((organizationId: string | null | undefined) => string | undefined) | null,
}));

vi.mock("@mountaya/studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio")>();

  return {
    ...actual,
    collectionCreateScope: (...asked: Parameters<typeof actual.collectionCreateScope>) =>
      createScopeRule.current?.(asked[0]) ?? actual.collectionCreateScope(...asked),
    createdCollectionId: bareResultReader,
  };
});

// Every seam this surface reads arrives from the published headless entry, so ONE partial
// override names them all: three `vi.mock` calls on the same specifier keep only the last, which
// is a stand-in that silently stops standing in.
//
// Partial rather than whole, because a total mock of a published module lists everything it
// exports TODAY: an export added later is simply absent, and the surface that reaches for it
// meets undefined rather than the real thing.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/notify.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/notify.js")>()),
  // The toasts arrive on the studio's own seam, so the override names the module that owns
  // it rather than a host's own notification helpers: on those it would intercept nothing
  // and the silent default would swallow every report.
  useStudioNotify: () => ({ error: notifyError, success: notifySuccess, warning: notifyWarning }),
}));

vi.mock("../../headless/providers/organizations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/organizations.js")>()),
  // A host WITH a shared root organization. The seam's inert default knows only the two
  // absent spellings of "personal"; the third is the root organization's own UUID, and a
  // harness exercising it has to say what such a host would.
  useStudioOrganizations: () => ({
    isPersonalScope: (id: string | null | undefined) =>
      id === null || id === undefined || id === "org-root",
    readable: { isPending: false, options: [] },
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set<string>() },
  }),
}));

const { CollectionMultiSelect } = await import("./CollectionMultiSelect.js");

const itineraryCollection = (
  id: string,
  name: string,
  role: OrganizationRole,
  hasItinerary: boolean,
): LiveRow => ({ collection: makeCollection({ id, name, role }), has: hasItinerary });

const zoneCollection = (
  id: string,
  name: string,
  role: OrganizationRole,
  hasZone: boolean,
): LiveRow => ({ collection: makeCollection({ id, name, role }), has: hasZone });

const summary = (id: string, name: string, role: OrganizationRole): Collection =>
  makeCollection({ id, name, role });

const renderControl = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

beforeEach(() => {
  dispatch.mockClear();
  notifyError.mockClear();
  itineraryResult.current = [];
  zoneResult.current = [];
  userListResult.current = [];
  organizationListResult.current = [];
  listingQueries.current = [];
  itineraryRecord.current = { organization_id: "org-root" };
  zoneRecord.current = { organization_id: "org-root" };
  liveListingState.isError = false;
  liveListingState.isPending = false;
  createScopeRule.current = null;
});

test("live itinerary: lists only writable collections and marks members selected", async () => {
  itineraryResult.current = [
    itineraryCollection("col-owned", "Owned weekend rides", "owner", true),
    itineraryCollection("col-shared", "Shared club routes", "contributor", false),
    itineraryCollection("col-readonly", "Read-only feed", "viewer", false),
  ];

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));

  const options = await screen.findAllByRole("option");
  const labels = options.map((option) => option.textContent);
  expect(labels).toContain("Owned weekend rides");
  expect(labels).toContain("Shared club routes");
  expect(labels).not.toContain("Read-only feed");

  // Membership renders through Mantine's `selected` state, not a hand-rolled glyph.
  const memberOption = options.find((option) => option.textContent === "Owned weekend rides");
  expect(memberOption?.hasAttribute("data-combobox-selected")).toBe(true);
});

test("live itinerary: selecting an unselected option dispatches addItinerary", async () => {
  itineraryResult.current = [
    itineraryCollection("col-shared", "Shared club routes", "contributor", false),
  ];

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByText("Shared club routes"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.addItinerary", {
      collectionId: "col-shared",
      itineraryId: "itin-1",
    }),
  );
});

test("live itinerary: typing a new name and submitting Create dispatches the atomic itinerary create", async () => {
  itineraryResult.current = [
    itineraryCollection("col-owned", "Owned weekend rides", "owner", false),
  ];
  itineraryRecord.current = { organization_id: "org-alps" };

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  // The itinerary path is atomic: the create carries the itineraryId so the API
  // creates and adds in one action, with the itinerary's OWN organization, without
  // which that add would be a cross-organization one the API refuses.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      description: "",
      isPrivate: true,
      itineraryId: "itin-1",
      name: "Summer trips",
      organizationId: "org-alps",
    }),
  );
});

test("live itinerary: the Create row is withheld until the target's own organization resolves", async () => {
  itineraryResult.current = [
    itineraryCollection("col-owned", "Owned weekend rides", "owner", false),
  ];
  // The record has not landed, so the scope a new collection would be filed into is
  // unknown. Offering Create here dispatches with organization_id omitted, the API
  // falls back to the caller's auth organization (the personal scope for a viewer signed
  // in as themselves), and an organization-owned itinerary gets a personal collection the
  // atomic add then refuses to put it in. The manage dialog gates its own Create on exactly
  // this.
  itineraryRecord.current = undefined;

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });

  // The existing options still filter and render: only the create affordance is gone.
  await waitFor(() => expect(screen.queryByText('Create "Summer trips"')).toBeNull());
  expect(dispatch).not.toHaveBeenCalled();
});

test("live itinerary: a resolved organization brings the Create row back", async () => {
  // The guard above is about the UNRESOLVED scope, not about the search term or the
  // listing, so the same keystrokes with a resolved record must offer the row. Without
  // this, a gate that withheld Create permanently would pass the test above.
  itineraryResult.current = [
    itineraryCollection("col-owned", "Owned weekend rides", "owner", false),
  ];
  itineraryRecord.current = { organization_id: "org-alps" };

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });

  expect(await screen.findByText('Create "Summer trips"')).not.toBeNull();
});

test("live itinerary: a personal itinerary's resolved record offers the Create row, filed with no organization", async () => {
  // A personal itinerary belongs to no organization and its record says so with `null`: an
  // answer, where a record that has not resolved gives none. The create names no organization,
  // the one spelling the personal scope has on the wire.
  itineraryRecord.current = { organization_id: null };

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      description: "",
      isPrivate: true,
      itineraryId: "itin-1",
      name: "Summer trips",
      organizationId: undefined,
    }),
  );
});

test("live itinerary: a record the host reads as its personal scope is filed with no organization", async () => {
  // This host shares a root organization, whose id is one more spelling of personal scope.
  itineraryRecord.current = { organization_id: "org-root" };

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() => expect(dispatch).toHaveBeenCalled());
  expect(dispatch.mock.calls[0]?.[1]).toHaveProperty("organizationId", undefined);
});

test("live itinerary: a membership listing still loading disables the field instead of reading as empty", () => {
  // An empty list under a pending read is indistinguishable from "you have no
  // collections", and the second invites the user to create a duplicate of a collection
  // that exists but has not arrived. The controlled mode guards this, and the live mode
  // is the same picker and owes the same answer.
  itineraryResult.current = [];
  liveListingState.isPending = true;

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);

  expect((screen.getByPlaceholderText("Add to a collection") as HTMLInputElement).disabled).toBe(
    true,
  );
});

test("live itinerary: a failed membership listing disables the field too", () => {
  itineraryResult.current = [];
  liveListingState.isError = true;

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);

  expect((screen.getByPlaceholderText("Add to a collection") as HTMLInputElement).disabled).toBe(
    true,
  );
});

test("live itinerary: a refused membership toggle says so instead of bouncing the checkbox", async () => {
  itineraryResult.current = [
    itineraryCollection("col-shared", "Shared club routes", "contributor", false),
  ];
  dispatch.mockImplementationOnce(async () => ({ code: "forbidden", error: "nope", ok: false }));

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByText("Shared club routes"));

  // Selection here is the server's membership flag, so a refusal leaves the pill and
  // the check exactly where they were: a 403, a conflict and a limit of the agreement are
  // one indistinguishable flicker unless the reason is said out loud.
  await waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith("You don't have permission to do that."),
  );
});

test("live zone: selecting an unselected option dispatches addZone with the zone id", async () => {
  zoneResult.current = [zoneCollection("col-shared", "Shared club routes", "contributor", false)];

  renderControl(<CollectionMultiSelect entity="zone" entityId="zone-1" />);
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByText("Shared club routes"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.addZone", {
      collectionId: "col-shared",
      zoneId: "zone-1",
    }),
  );
});

test("live zone: selecting a member option dispatches removeZone", async () => {
  zoneResult.current = [zoneCollection("col-in", "In this zone", "owner", true)];

  renderControl(<CollectionMultiSelect entity="zone" entityId="zone-1" />);
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByRole("option", { name: "In this zone" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.removeZone", {
      collectionId: "col-in",
      zoneId: "zone-1",
    }),
  );
});

test("live zone: the Create row creates a bare collection then chains addZone", async () => {
  zoneResult.current = [zoneCollection("col-owned", "Owned", "owner", false)];
  zoneRecord.current = { organization_id: "org-alps" };

  renderControl(<CollectionMultiSelect entity="zone" entityId="zone-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  // A zone cannot use the atomic itinerary path: the create carries NO entity id but
  // does carry the zone's own organization, then the returned id chains an addZone.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      description: "",
      isPrivate: true,
      name: "Summer trips",
      organizationId: "org-alps",
    }),
  );
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.addZone", {
      collectionId: "col-created",
      zoneId: "zone-1",
    }),
  );
});

test("live zone: the add names the id of the create's typed answer, with no parsing reader", async () => {
  zoneResult.current = [];
  zoneRecord.current = { organization_id: "org-alps" };
  bareResultReader.mockClear();

  renderControl(<CollectionMultiSelect entity="zone" entityId="zone-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.addZone", {
      collectionId: "col-created",
      zoneId: "zone-1",
    }),
  );
  expect(bareResultReader).not.toHaveBeenCalled();
  expect(notifyError).not.toHaveBeenCalled();
});

test("controlled: the new id is the create's typed answer, with no parsing reader", async () => {
  const onChange = vi.fn();
  bareResultReader.mockClear();

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={onChange}
      organizationId="org-alps"
      value={[]}
    />,
  );
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() => expect(onChange).toHaveBeenCalledWith(["col-created"]));
  expect(bareResultReader).not.toHaveBeenCalled();
});

test("controlled: toggling calls onChange only and dispatches no membership tool", async () => {
  userListResult.current = [
    summary("col-a", "Weekend rides", "owner"),
    summary("col-readonly", "Read-only feed", "viewer"),
  ];
  const onChange = vi.fn();

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={onChange}
      organizationId="org-root"
      value={[]}
    />,
  );
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));

  // Read-only collections are filtered out of the options, just like live mode.
  const options = await screen.findAllByRole("option");
  expect(options.map((option) => option.textContent)).not.toContain("Read-only feed");

  fireEvent.click(await screen.findByText("Weekend rides"));

  // The entity does not exist yet: onChange receives the new selection and NO
  // membership tool is dispatched.
  expect(onChange).toHaveBeenCalledWith(["col-a"]);
  expect(dispatch).not.toHaveBeenCalledWith("studio.collection.addItinerary", expect.anything());
});

test("controlled: a selected value renders the option selected and toggling it deselects", async () => {
  userListResult.current = [summary("col-a", "Weekend rides", "owner")];
  const onChange = vi.fn();

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={onChange}
      organizationId="org-root"
      value={["col-a"]}
    />,
  );
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));

  const option = await screen.findByRole("option", { name: "Weekend rides" });
  expect(option.hasAttribute("data-combobox-selected")).toBe(true);

  fireEvent.click(option);
  // Toggling a selected id removes it from the value.
  expect(onChange).toHaveBeenCalledWith([]);
});

test("controlled: the Create row dispatches a bare create then appends the new id via onChange", async () => {
  userListResult.current = [summary("col-a", "Weekend rides", "owner")];
  const onChange = vi.fn();

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={onChange}
      organizationId="org-root"
      value={["col-a"]}
    />,
  );
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  // The create carries NO entity id (there is none yet); the returned id is appended
  // to the existing value through onChange so it shows selected immediately. The form's
  // organization is this host's personal scope, which a create spells as the absent key: the
  // spelling the manage dialog and the live picker give the same scope.
  await waitFor(() => expect(dispatch).toHaveBeenCalled());
  expect(dispatch.mock.calls[0]).toEqual([
    "studio.collection.create",
    { description: "", isPrivate: true, name: "Summer trips", organizationId: undefined },
  ]);
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(["col-a", "col-created"]));
});

test("controlled: a form with no organization chosen creates in the personal scope, the absent key", async () => {
  const onChange = vi.fn();

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={onChange}
      organizationId={null}
      value={[]}
    />,
  );
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() => expect(dispatch).toHaveBeenCalled());
  expect(dispatch.mock.calls[0]?.[1]).toHaveProperty("organizationId", undefined);
});

test("controlled: a real organization lists THAT organization's collections, not the credential's own", async () => {
  userListResult.current = [summary("col-personal", "My weekend rides", "owner")];
  organizationListResult.current = [summary("col-org", "Alps guiding", "owner")];

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={vi.fn()}
      organizationId="org-alps"
      value={[]}
    />,
  );
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));

  // The form is creating INTO org-alps, so the picker offers that organization's
  // collections (a colleague's included), which the itinerary can be filed into.
  const options = await screen.findAllByRole("option");
  const labels = options.map((option) => option.textContent);
  expect(labels).toContain("Alps guiding");
  expect(labels).not.toContain("My weekend rides");

  // The listing names the organization it lists for.
  expect(listingQueries.current).toContainEqual({ organization_id: "org-alps" });
  expect(listingQueries.current).not.toContainEqual(undefined);
});

test("controlled: the root organization is the personal scope, so the listing names no organization", async () => {
  userListResult.current = [summary("col-personal", "My weekend rides", "owner")];
  organizationListResult.current = [summary("col-org", "Alps guiding", "owner")];

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={vi.fn()}
      organizationId="org-root"
      value={[]}
    />,
  );
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));

  // The root organization IS the personal scope, so the listing is the credential's own and
  // never one that names the root organization.
  const options = await screen.findAllByRole("option");
  const labels = options.map((option) => option.textContent);
  expect(labels).toContain("My weekend rides");
  expect(labels).not.toContain("Alps guiding");

  expect(listingQueries.current).toContainEqual(undefined);
  expect(listingQueries.current).not.toContainEqual({ organization_id: "org-root" });
});

test("live itinerary: reads every collection, and apart, the collections holding the itinerary", () => {
  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);

  expect(listingQueries.current).toContainEqual(undefined);
  expect(listingQueries.current).toContainEqual({ itinerary_id: "itin-1" });
});

test("controlled: the Create row creates into the organization the form has chosen", async () => {
  organizationListResult.current = [summary("col-org", "Alps guiding", "owner")];
  const onChange = vi.fn();

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={onChange}
      organizationId="org-alps"
      value={[]}
    />,
  );
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  // The itinerary is about to be created in org-alps, so its new collection is too:
  // otherwise the create flow's attach would file an organization itinerary into a personal
  // collection.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      description: "",
      isPrivate: true,
      name: "Summer trips",
      organizationId: "org-alps",
    }),
  );
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(["col-created"]));
});

test("live itinerary: the create carries the scope the studio's rule answers for the record", async () => {
  // The personal scope's spelling on a create is `collectionCreateScope`'s to state, once, for
  // every surface that creates a collection beside a resource.
  itineraryRecord.current = { organization_id: "org-alps" };
  createScopeRule.current = (organizationId) => `ruled:${organizationId}`;

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.create",
      expect.objectContaining({ organizationId: "ruled:org-alps" }),
    ),
  );
});

test("controlled: the create carries the scope the studio's rule answers for the form's choice", async () => {
  organizationListResult.current = [summary("col-org", "Alps guiding", "owner")];
  createScopeRule.current = (organizationId) => `ruled:${organizationId}`;

  renderControl(
    <CollectionMultiSelect
      mode="controlled"
      onChange={vi.fn()}
      organizationId="org-alps"
      value={[]}
    />,
  );
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.create",
      expect.objectContaining({ organizationId: "ruled:org-alps" }),
    ),
  );
});

/** A dispatch the next call holds open until the case settles it. */
const holdNextDispatch = () => {
  type Answer = Awaited<ReturnType<typeof dispatch>>;
  let settle: (result: Answer) => void = () => undefined;
  dispatch.mockImplementationOnce(
    () =>
      new Promise<Answer>((resolve) => {
        settle = resolve;
      }),
  );

  return (result: Answer) => settle(result);
};

test("live itinerary: a second press on a row whose write is out sends nothing", async () => {
  itineraryResult.current = [
    itineraryCollection("col-shared", "Shared club routes", "contributor", false),
  ];
  const settle = holdNextDispatch();

  renderControl(<CollectionMultiSelect entity="itinerary" entityId="itin-1" />);
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByText("Shared club routes"));
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByText("Shared club routes"));

  const adds = () =>
    dispatch.mock.calls.filter(([tool]) => tool === "studio.collection.addItinerary");
  expect(adds()).toHaveLength(1);

  // Once the write has landed, the row takes a press again.
  await act(async () => {
    settle({ ok: true });
  });
  fireEvent.click(screen.getByPlaceholderText("Add to a collection"));
  fireEvent.click(await screen.findByText("Shared club routes"));
  await waitFor(() => expect(adds()).toHaveLength(2));
});

test("controlled: a collection ticked while a create is out stays ticked when the create lands", async () => {
  userListResult.current = [summary("col-a", "Weekend rides", "owner")];
  const changes: string[][] = [];
  const Form = () => {
    const [value, setValue] = useState<readonly string[]>([]);

    return (
      <CollectionMultiSelect
        mode="controlled"
        onChange={(ids) => {
          changes.push(ids);
          setValue(ids);
        }}
        organizationId="org-root"
        value={value}
      />
    );
  };
  const settle = holdNextDispatch();

  renderControl(<Form />);
  const field = screen.getByPlaceholderText("Add to a collection");
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "Summer trips" } });
  fireEvent.click(await screen.findByText('Create "Summer trips"'));
  fireEvent.change(field, { target: { value: "" } });
  fireEvent.click(field);
  fireEvent.click(await screen.findByText("Weekend rides"));

  await act(async () => {
    settle({ data: { collectionId: "col-created" }, ok: true });
  });

  expect(changes.at(-1)).toEqual(["col-a", "col-created"]);
});
