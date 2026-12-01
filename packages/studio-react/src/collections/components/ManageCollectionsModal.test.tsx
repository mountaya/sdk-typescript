// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Collection, CollectionsTarget, OrganizationRole } from "@mountaya/studio";

import { makeCollection } from "../../testing/collections.js";
import { ManageCollectionsModal } from "./ManageCollectionsModal.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia, the inline create form's privacy
// SegmentedControl reads ResizeObserver (its FloatingIndicator), and its autosize
// description Textarea subscribes to document.fonts; happy-dom omits all three, so
// stub them so the dialog and the form render.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
  if (!document.fonts) {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
  }

  // A RESOLVED record is the default, because that is the state the dialog spends
  // its life in. The create action is gated on it (the scope a new collection is
  // filed into is read off this record), so leaving it null would disable the button
  // in every test that is not about the unresolved case. The scope-specific tests
  // override the organization; the unresolved case sets it back to null explicitly.
  itineraryRecord.current = itineraryIn("org-alps");
});

afterEach(() => {
  vi.unstubAllGlobals();
  // Reset the open target to the default itinerary case between tests.
  target.current = { entity: "itinerary", entityId: "itin-1" };
  zoneCollectionsResult.current = [];
  itineraryRecord.current = null;
  zoneRecord.current = null;
  createScopeRule.current = null;
  notifyError.mockClear();
});

// The modal reads the bus + tool context from useStudio and the open target from
// the UI store. Both are stubbed so the modal renders in isolation: a recording
// bus captures the tools it dispatches, the context carries a REST config seam,
// and the UI store reports a fixed open itinerary.
//
// A create answers the id of what it created, as the verb's output states: the zone's create
// reads it off the answer for the add that follows.
const dispatch = vi.hoisted(() =>
  vi.fn(async (tool: string, _input?: unknown) =>
    tool === "studio.collection.create"
      ? { data: { collectionId: "col-created" }, ok: true }
      : { ok: true },
  ),
);

// A membership checkbox is a row, not a form: it has no field to pin a message to, so
// a refused toggle surfaces as a notification. Stubbing the module makes that assertable
// without mounting Mantine's notification system.
const notifyError = vi.hoisted(() => vi.fn());
const notifySuccess = vi.hoisted(() => vi.fn());
const notifyWarning = vi.hoisted(() => vi.fn());

// The open target is a hoisted holder so a test can flip the modal between an
// itinerary and a zone target: the one shared modal serves both families.
const target = vi.hoisted(() => ({
  current: { entity: "itinerary", entityId: "itin-1" } as CollectionsTarget,
}));

// A PARTIAL mock: only the studio's state read is driven from the holder, so the dialog
// still renders through the real shell, tokens and theme, and every other published hook
// beside it stays the real one.
// ONE partial override for this specifier. Two `vi.mock` calls on the same module keep
// only the LAST, which is a stand-in that silently stops standing in.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: { collectionsTarget: CollectionsTarget | null }) => unknown) =>
    selector({ collectionsTarget: target.current }),
}));

vi.mock("../../headless/providers/notify.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/notify.js")>()),
  // The toasts arrive on the studio's own seam, so the override names the module that owns
  // the seam rather than a host's own notification helpers: on those it would intercept
  // nothing and the silent default would swallow every report.
  useStudioNotify: () => ({ error: notifyError, success: notifySuccess, warning: notifyWarning }),
}));

// The studio's reader of a bare result's created id, recorded and answering nothing. The create
// form holds the typed answer of a dispatch by name, so it reads the member and asks no reader.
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

/** A collection the dialog lists, with whether it holds the entity the dialog files. */
interface ListedRow {
  readonly collection: Collection;
  readonly has: boolean;
}

// The dialog reads every collection and, apart, those holding its target: each family's holder
// answers both, the second as the rows that hold it. An undefined holder is a read in flight.
const collectionsResult = vi.hoisted(() => ({ current: [] as ListedRow[] }));
const zoneCollectionsResult = vi.hoisted(
  () => ({ current: [] }) as { current: ListedRow[] | undefined },
);

// The target's own record, which is where the dialog reads the organization it files
// a new collection into (and, for an itinerary, the header's subject line). A null
// holder stands for a read still in flight: the header's loading state.
const itineraryRecord = vi.hoisted(
  () =>
    ({ current: null }) as {
      current: {
        activity_id: string;
        ascent: number;
        distance: number;
        name: string;
        // `null` is a personal itinerary, owned by no organization: the spelling the wire uses.
        organization_id: string | null;
      } | null;
    },
);
const zoneRecord = vi.hoisted(
  () => ({ current: null }) as { current: { organization_id: string | null } | null },
);

// Each family hook is called unconditionally by the shared modal; only the active
// target's data is read. The itinerary hooks back the itinerary tests, the zone hooks the
// zone-path tests.
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: () => ({
    data: itineraryRecord.current ?? undefined,
    isLoading: itineraryRecord.current === null,
  }),
  useCollections: (query?: Readonly<Record<string, unknown>>) => {
    const rows =
      query?.zone_id !== undefined
        ? zoneCollectionsResult.current
        : query?.itinerary_id !== undefined
          ? collectionsResult.current
          : zoneCollectionsResult.current === undefined
            ? undefined
            : [...collectionsResult.current, ...zoneCollectionsResult.current];
    const holding = query?.zone_id !== undefined || query?.itinerary_id !== undefined;

    return {
      data: rows?.filter((row) => !holding || row.has).map((row) => row.collection),
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
      isPending: rows === undefined,
      refetch: vi.fn(),
    };
  },
  useZone: () => ({ data: zoneRecord.current ?? undefined }),
}));

const collection = (
  id: string,
  name: string,
  role: OrganizationRole,
  hasItinerary: boolean,
): ListedRow => ({ collection: makeCollection({ id, name, role }), has: hasItinerary });

// Every read this dialog makes is stubbed above, so the tree it needs is the design system
// and nothing else: a client provider here would supply a transport no hook reaches for.
const renderModal = () =>
  render(
    <MantineProvider>
      <ManageCollectionsModal />
    </MantineProvider>,
  );

test("lists only the editable collections, pre-checked by current membership", () => {
  collectionsResult.current = [
    collection("col-owned", "Owned weekend rides", "owner", true),
    collection("col-shared", "Shared club routes", "contributor", false),
    collection("col-readonly", "Read-only feed", "viewer", true),
  ];

  renderModal();

  // The two editable collections render as checkboxes; the read-only (viewer)
  // collection is filtered out because membership cannot change there.
  const owned = screen.getByRole("checkbox", { name: "Owned weekend rides" }) as HTMLInputElement;
  const shared = screen.getByRole("checkbox", { name: "Shared club routes" }) as HTMLInputElement;
  expect(screen.queryByRole("checkbox", { name: "Read-only feed" })).toBeNull();

  // Membership pre-checks the boxes: the owned collection already contains the
  // itinerary, the shared one does not.
  expect(owned.checked).toBe(true);
  expect(shared.checked).toBe(false);
});

test("the itinerary dialog names the itinerary rather than describing the task", () => {
  collectionsResult.current = [];
  // Explicitly unresolved, overriding the resolved default: this test is about the
  // in-flight state, which is the one the default exists to keep out of every OTHER
  // test.
  itineraryRecord.current = null;

  renderModal();

  // An itinerary is a named resource, so the header states WHICH one is being filed.
  // With the read in flight the header holds the slot with its loading line, which
  // is the point: the row is present in every state rather than appearing late.
  expect(screen.getByText("Loading the itinerary…")).toBeTruthy();
  expect(screen.queryByText("Choose the collections this itinerary belongs to.")).toBeNull();
});

test("the zone dialog describes choosing collections for a zone", () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];

  renderModal();

  // The same header reads the zone copy when the modal is opened for a zone target.
  // Matched on the opening sentence rather than the whole string: the copy also
  // explains WHY the list is narrow (a collection holds one organization's resources),
  // and that explanation is free to be reworded without this test having to move.
  expect(screen.getByText(/^Choose the collections this zone belongs to\./)).toBeTruthy();
});

test("dismissing the dialog routes the close through the bus", () => {
  collectionsResult.current = [];
  dispatch.mockClear();

  renderModal();

  // The membership toggles take effect on click, so the footer carries only the create
  // action; dismissing the dialog (here via Escape, the same onClose path the header
  // close button and a click outside take) routes through the single mutation surface.
  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(dispatch).toHaveBeenCalledWith("studio.collection.manage.close", {});
});

test("the header close button closes the dialog through the bus", () => {
  collectionsResult.current = [];
  dispatch.mockClear();

  renderModal();

  // The corner X is the dialog's one explicit close affordance (the footer carries no
  // "Done"), and it routes the same manage.close tool Escape dispatches.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(dispatch).toHaveBeenCalledWith("studio.collection.manage.close", {});
});

test("toggling an unchecked collection dispatches the add tool for this itinerary", async () => {
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];

  renderModal();
  fireEvent.click(screen.getByRole("checkbox", { name: "Shared club routes" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.addItinerary", {
      collectionId: "col-shared",
      itineraryId: "itin-1",
    }),
  );
});

test("toggling a checked collection dispatches the remove tool", async () => {
  collectionsResult.current = [collection("col-owned", "Owned weekend rides", "owner", true)];

  renderModal();
  fireEvent.click(screen.getByRole("checkbox", { name: "Owned weekend rides" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.removeItinerary", {
      collectionId: "col-owned",
      itineraryId: "itin-1",
    }),
  );
});

test("a toggle in flight keeps the box focusable and marks it busy", async () => {
  // The round trip awaits three cache evictions INCLUDING their active refetches, so
  // it is long enough to notice. Disabling the box for it drops the box from the tab
  // order, which sends a keyboard user's focus to the document body on every file;
  // aria-busy says the row is working without moving anything.
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];
  dispatch.mockClear();
  dispatch.mockImplementationOnce(() => new Promise(() => ({ ok: true })));

  renderModal();

  const box = screen.getByRole("checkbox", { name: "Shared club routes" }) as HTMLInputElement;
  fireEvent.click(box);

  await waitFor(() => expect(box.getAttribute("aria-busy")).toBe("true"));
  // The load-bearing half: `disabled` is what would take the box out of the tab order,
  // and focus is what would then fall to the document body.
  expect(box.disabled).toBe(false);

  box.focus();
  expect(document.activeElement).toBe(box);
});

test("a second toggle while the first is in flight is refused rather than raced", async () => {
  // The guard lives in the handler rather than in `disabled`, so a double press is
  // answered by refusing the second dispatch instead of by taking the control away from
  // the person pressing it.
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];
  dispatch.mockClear();
  dispatch.mockImplementationOnce(() => new Promise(() => ({ ok: true })));

  renderModal();

  const box = screen.getByRole("checkbox", { name: "Shared club routes" });
  fireEvent.click(box);
  fireEvent.click(box);

  await waitFor(() => expect(box.getAttribute("aria-busy")).toBe("true"));
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test("the default view shows the create action as the footer's only control", () => {
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];

  renderModal();

  // The dialog opens on the membership list: the editable collection is a checkbox and
  // the footer carries "Create a new collection" and nothing else. No "Done" stands
  // beside it, since the corner X already closes the dialog.
  // The create form is tucked away, so its Name field is absent.
  expect(screen.getByRole("checkbox", { name: "Shared club routes" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  expect(screen.getByRole("button", { name: "Create a new collection" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
});

test("activating create hides the checkboxes, leaving only Cancel and Create", async () => {
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));
  await screen.findByRole("textbox", { name: "Name" });

  // Entering create swaps the body for the form and drops the footer: the membership
  // checkbox is gone and the footer's create action with it, leaving the form's own
  // Cancel + Create as the only actions.
  expect(screen.queryByRole("checkbox", { name: "Shared club routes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Create a new collection" })).toBeNull();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Create collection and add itinerary" })).toBeTruthy();
});

test("cancelling the create form returns to the list with the create action", async () => {
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));
  await screen.findByRole("textbox", { name: "Name" });

  // The form's Cancel returns to the membership list: the checkbox is back, the create
  // action is in the footer again, and the form's Name field is gone.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(screen.getByRole("checkbox", { name: "Shared club routes" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Create a new collection" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
});

test("the create form dispatches create with the open itinerary id once expanded", async () => {
  collectionsResult.current = [];
  dispatch.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "New collection" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add itinerary" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.create",
      expect.objectContaining({ itineraryId: "itin-1", name: "New collection" }),
    ),
  );
});

/**
 * itineraryIn is the loaded itinerary record for one organization: only the fields the
 * dialog reads (the subject line's three, plus the organization the create is filed
 * into).
 */
const itineraryIn = (organizationId: string | null) => ({
  activity_id: "act-1",
  ascent: 1200,
  distance: 24000,
  name: "Tour du Mont Blanc",
  organization_id: organizationId,
});

test("the inline create files the new collection in the ORGANIZATION itinerary's organization", async () => {
  collectionsResult.current = [];
  itineraryRecord.current = itineraryIn("org-alps");
  dispatch.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Summer trips" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add itinerary" }));

  // The scope comes off the itinerary being filed, not off the caller's auth organization: a
  // collection only ever holds resources from its own organization, so a create that
  // landed in the personal scope would make the atomic add a refused foreign one.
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

test("the inline create files a PERSONAL itinerary's new collection in the personal scope", async () => {
  collectionsResult.current = [];
  // A personal itinerary belongs to no organization, and its record says so with `null`. That
  // is a resolved answer: the create is offered, and it names no organization, the one
  // spelling the personal scope has on the wire.
  itineraryRecord.current = itineraryIn(null);
  dispatch.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Summer trips" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add itinerary" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.create",
      expect.objectContaining({ itineraryId: "itin-1", name: "Summer trips" }),
    ),
  );
  const created = dispatch.mock.calls.find(([tool]) => tool === "studio.collection.create");
  expect(created?.[1]).toHaveProperty("organizationId", undefined);
});

test("the inline create carries the scope the studio's rule answers for the record", async () => {
  // The personal scope's spelling on a create is `collectionCreateScope`'s to state, once, for
  // every surface that creates a collection beside a resource.
  collectionsResult.current = [];
  itineraryRecord.current = itineraryIn("org-alps");
  createScopeRule.current = (organizationId) => `ruled:${organizationId}`;
  dispatch.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Summer trips" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add itinerary" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.create",
      expect.objectContaining({ organizationId: "ruled:org-alps" }),
    ),
  );
});

test("a personal zone's record resolves the scope too, so its create is offered", () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];
  zoneRecord.current = { organization_id: null };

  renderModal();

  const create = screen.getByRole("button", { name: "Create a new collection" });
  expect((create as HTMLButtonElement).disabled).toBe(false);
});

test("the create form renders the shared privacy control, defaulting to private", async () => {
  collectionsResult.current = [];

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  // Wait for the toggle to expand the form, then read its privacy choice through the
  // shared PrivacyControl (a SegmentedControl of radio inputs), not a checkbox.
  await screen.findByRole("textbox", { name: "Name" });
  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const privateRadio = radios.find((radio) => radio.value === "private");
  expect(privateRadio?.checked).toBe(true);
});

test("the create form blocks submission of a too-short name", async () => {
  collectionsResult.current = [];
  dispatch.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add itinerary" }));

  // The validation error shows and no create is dispatched.
  await waitFor(() =>
    expect(screen.getByText("Name must be between 2 and 30 characters.")).toBeTruthy(),
  );
  expect(dispatch).not.toHaveBeenCalledWith("studio.collection.create", expect.anything());
});

const zoneCollection = (
  id: string,
  name: string,
  role: OrganizationRole,
  hasZone: boolean,
): ListedRow => ({ collection: makeCollection({ id, name, role }), has: hasZone });

test("a zone target renders zone collections and toggling dispatches the zone membership tools", async () => {
  // The same shared modal, now opened for a zone: it reads the zone collections
  // and the checkboxes dispatch the zone add/remove tools (keyed on zoneId).
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [
    zoneCollection("col-owned", "Hazard areas", "owner", true),
    zoneCollection("col-readonly", "Public feed", "viewer", false),
  ];
  dispatch.mockClear();

  renderModal();

  // The editable zone collection renders pre-checked by has_zone; the viewer one
  // is filtered out.
  const owned = screen.getByRole("checkbox", { name: "Hazard areas" }) as HTMLInputElement;
  expect(owned.checked).toBe(true);
  expect(screen.queryByRole("checkbox", { name: "Public feed" })).toBeNull();

  // Unchecking it dispatches the ZONE remove tool (not the itinerary one).
  fireEvent.click(owned);
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.removeZone", {
      collectionId: "col-owned",
      zoneId: "zone-1",
    }),
  );
});

test("a zone target's inline create files the new collection in the ZONE's organization", async () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];
  zoneRecord.current = { organization_id: "org-alps" };
  dispatch.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Hazard areas" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add zone" }));

  // A zone cannot use the atomic itinerary path, so it creates the bare collection (in
  // the zone's own organization), then chains the addZone into it, which the API
  // accepts only because the two agree on the scope.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.create", {
      description: "",
      isPrivate: true,
      itineraryId: undefined,
      name: "Hazard areas",
      organizationId: "org-alps",
    }),
  );
});

test("create is withheld until the target's own record resolves, and says why", () => {
  // organizationId is read off the target's record and decides the scope the new
  // collection is filed into. Dispatching before it resolves omits the field, the
  // API falls back to the caller's auth organization (the personal scope for a
  // viewer signed in as themselves), and an organization-owned entity gets a personal
  // collection it can never be added to. The button waits rather than filing into a
  // guessed scope.
  collectionsResult.current = [];
  itineraryRecord.current = null;

  renderModal();

  const create = screen.getByRole("button", { name: /Create a new collection/ });

  expect(create.hasAttribute("disabled")).toBe(true);
  // A disabled button is dropped from the tab order but stays in the accessibility
  // tree, so the reason rides INSIDE it: a dimmed control that never says why reads
  // as a broken feature to anyone who cannot hover it.
  expect(create.textContent).toContain("Still loading which organization this belongs to.");
});

test("a refused membership toggle says why instead of letting the checkbox bounce back", async () => {
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];
  dispatch.mockClear();
  dispatch.mockImplementationOnce(async () => ({ code: "forbidden", error: "nope", ok: false }));

  renderModal();
  fireEvent.click(screen.getByRole("checkbox", { name: "Shared club routes" }));

  // The box is controlled by the membership query, so a rejected write leaves it
  // snapping back to where it was: a 403, a conflict and a limit of the agreement are
  // one indistinguishable flicker unless the reason is said out loud.
  await waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith("You don't have permission to do that."),
  );
});

test("the submit stays pending until the chained addZone settles", async () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];
  zoneRecord.current = { organization_id: "org-alps" };

  // The create resolves immediately; the addZone that follows is held open. Clearing
  // the pending flag at the create's boundary would re-arm the button while the second
  // write was still in flight, so a double-press would create a duplicate collection with
  // the same name, which the API would then reject as a conflict, on top of the
  // collection that had already landed.
  let releaseAdd: () => void = () => {};
  const addSettled = new Promise<void>((resolve) => {
    releaseAdd = resolve;
  });

  dispatch.mockReset();
  dispatch
    .mockImplementationOnce(async () => ({ data: { collectionId: "col-new" }, ok: true }))
    .mockImplementationOnce(async () => {
      await addSettled;

      return { ok: true };
    });

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Hazard areas" } });

  const submit = screen.getByRole("button", { name: "Create collection and add zone" });
  fireEvent.click(submit);

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.addZone",
      expect.objectContaining({ collectionId: "col-new" }),
    ),
  );

  // Still spinning while the second write is open: Mantine marks a loading Button with
  // data-loading and disables it, so a second press cannot reach the handler.
  expect(submit.hasAttribute("data-loading")).toBe(true);
  expect(dispatch).toHaveBeenCalledTimes(2);

  releaseAdd();

  // Only once BOTH writes settle does the form collapse back to the membership list.
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull());
});

test("a zone is filed into the collection the create's typed answer names", async () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];
  zoneRecord.current = { organization_id: "org-alps" };

  dispatch.mockReset();
  dispatch
    .mockImplementationOnce(async () => ({ data: { collectionId: "col-new" }, ok: true }))
    .mockImplementation(async () => ({ ok: true }));
  bareResultReader.mockClear();

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Hazard areas" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add zone" }));

  // The id is the answer's own member: the add names it, and no reader parses the answer.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.collection.addZone", {
      collectionId: "col-new",
      zoneId: "zone-1",
    }),
  );
  expect(bareResultReader).not.toHaveBeenCalled();
});

test("a create whose answer names no collection does not report success", async () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];
  zoneRecord.current = { organization_id: "org-alps" };

  // An answer whose id is the empty string, the one answer the verb's output admits that
  // names no collection. The collection exists and the zone is not in it, the same outcome as
  // a failed add, and no id is left to retry the add with.
  dispatch.mockReset();
  dispatch.mockImplementation(async () => ({ data: { collectionId: "" }, ok: true }));

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Hazard areas" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add zone" }));

  // The alert says what actually happened, and the form stays open to carry it.
  expect(
    await screen.findByText(
      "The collection was created, but nothing was filed into it. Open it from the sidebar and add this there.",
    ),
  ).not.toBeNull();
  expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeNull();
  // No add was attempted: there was no id to attempt it with.
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test("a zone's add failing after a successful create is reported, not swallowed", async () => {
  target.current = { entity: "zone", entityId: "zone-1" };
  zoneCollectionsResult.current = [];
  zoneRecord.current = { organization_id: "org-alps" };

  // The create succeeds and the addZone that follows does not. The collection now
  // exists, so this is not "the create failed": it is a real, empty collection the
  // zone is not in, and closing the form on it would report success for a job half
  // done.
  dispatch.mockReset();
  dispatch
    .mockImplementationOnce(async () => ({ data: { collectionId: "col-new" }, ok: true }))
    .mockImplementationOnce(async () => ({ code: "forbidden", error: "nope", ok: false }));

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  const nameInput = await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(nameInput, { target: { value: "Hazard areas" } });
  fireEvent.click(screen.getByRole("button", { name: "Create collection and add zone" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.collection.addZone",
      expect.objectContaining({ collectionId: "col-new", zoneId: "zone-1" }),
    ),
  );

  // The form stays open (the Name field is still mounted), so the alert has
  // somewhere to render instead of the dialog collapsing back to the list.
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeNull());
});

/** openCreateForm opens the inline create and answers its name field. */
const openCreateForm = async (): Promise<HTMLInputElement> => {
  fireEvent.click(screen.getByRole("button", { name: "Create a new collection" }));

  return (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
};

/** manageCloses counts the dispatches that close the dialog. */
const manageCloses = (): number =>
  dispatch.mock.calls.filter((call) => (call as unknown[])[0] === "studio.collection.manage.close")
    .length;

test("the inline create opens on its name, where the button that opened it stood", async () => {
  collectionsResult.current = [];
  renderModal();
  // The dialog places its opening focus a moment after it mounts: the form opens after that,
  // as it does under a reader's hand.
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" })),
  );

  const name = await openCreateForm();

  // The button is gone with the list, and the focus it held would fall to the page's body.
  expect(document.activeElement).toBe(name);
});

test("a name typed into the inline create is asked about before the dialog drops it", async () => {
  collectionsResult.current = [];
  dispatch.mockClear();
  renderModal();
  fireEvent.change(await openCreateForm(), { target: { value: "Weekend loops" } });

  // The dialog's own dismissal: Escape, the close button and the overlay are one.
  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  expect(manageCloses()).toBe(0);

  fireEvent.click(screen.getByRole("button", { name: "Discard & leave" }));

  expect(manageCloses()).toBe(1);
});

test("the inline create's Cancel asks too, and discarding goes back to the list with the draft cleared", async () => {
  collectionsResult.current = [
    collection("col-shared", "Shared club routes", "contributor", false),
  ];
  dispatch.mockClear();
  renderModal();
  fireEvent.change(await openCreateForm(), { target: { value: "Weekend loops" } });

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  // Staying keeps the form and what it holds.
  fireEvent.click(screen.getByRole("button", { name: "Continue editing" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe(
    "Weekend loops",
  );

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(screen.getByRole("button", { name: "Discard & leave" }));

  // The exit that was asked for is the one taken: the list, with the dialog still open.
  await waitFor(() =>
    expect(screen.getByRole("checkbox", { name: "Shared club routes" })).toBeTruthy(),
  );
  expect(manageCloses()).toBe(0);
  expect((await openCreateForm()).value).toBe("");
});

test("Escape over the inline create's question answers it, and never asks a second one", async () => {
  collectionsResult.current = [];
  dispatch.mockClear();
  renderModal();
  fireEvent.change(await openCreateForm(), { target: { value: "Weekend loops" } });

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  // The dialog under the question hears this key too: it must not be taken as a second ask,
  // nor turn the answer that follows into a close of the whole dialog.
  fireEvent.keyDown(document.body, { key: "Escape" });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  expect(manageCloses()).toBe(0);
  expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe(
    "Weekend loops",
  );
});
