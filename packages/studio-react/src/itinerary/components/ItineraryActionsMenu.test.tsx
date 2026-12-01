// @vitest-environment happy-dom

import { type FloatingPosition, MantineProvider, Menu } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  registerStudioTools,
  type StudioEntitlement,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { emptyStudioToolBus } from "@mountaya/studio/testing";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { viewerWith } from "../../testing/viewer.js";
import { ItineraryActionsMenu, type ItineraryActionsMenuStrings } from "./ItineraryActionsMenu.js";

/**
 * itemNamed matches a menu item by the verb it offers, ignoring the reason a disabled
 * one appends. A disabled item carries its explanation inside itself so a screen reader
 * meets the two together (see DisabledReason), which puts the sentence in textContent,
 * so an exact-string lookup would find the live item and miss the disabled one.
 */
const itemNamed = (item: Element, label: string): boolean => {
  const text = item.textContent ?? "";

  // The label, then nothing or the reason's own punctuation: a longer word is another item.
  return text.startsWith(label) && !/^[\p{L}\p{N}]/u.test(text.slice(label.length));
};
// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Menu reads matchMedia; happy-dom omits it.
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

// A spy bus captures the tool the menu dispatches. It is handed to the STUDIO PROVIDER the
// harness already mounts rather than stubbed onto a hook: the menu reaches its dispatcher
// through the published context, so a stand-in hung on a module here would intercept nothing
// and the real (inert) dispatcher would answer every click with a refusal nobody asserts on.
const dispatch = vi.fn(async () => ({ ok: true as const, summary: "" }));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
/**
 * The tool context, carrying the VIEWER, which is where an entitlement lives.
 *
 * The export-as-video, the download and the embed gates read entitlements rather than an
 * account, so a case states what its viewer holds and never seeds an identity. `viewerWith` is
 * the package's own fixture for exactly that. Every viewer but the one a case withholds Map
 * Publishing from holds `embed` and `publish`, as a member of an organization holding Map
 * Studio and Map Publishing does.
 */
const contextFor = (entitlements: readonly StudioEntitlement[]) =>
  ({ viewer: viewerWith({ entitlements }) }) as unknown as StudioToolContext;

/**
 * The context every case without the video entitlement mounts, hoisted so a dispatch assertion
 * can compare against the SAME object the provider carried: a fresh one per render would differ
 * by identity while describing the same viewer.
 */
const baseContext = contextFor(["embed", "publish"]);
const videoContext = contextFor(["embed", "publish", "video-export"]);
/** A viewer whose organization's agreement does not include Map Publishing. */
const unpublishingContext = contextFor(["embed", "video-export"]);

/**
 * The organization the roster calls PERSONAL, which is what hides the embed action.
 *
 * Embedding mints a publishable key against an organization, so personal content, however a
 * host spells personal scope, is link-shareable and never embeddable. The seam answers the
 * question and the menu never learns how the host decides it.
 */
const PERSONAL_ORG_ID = "personal";

/**
 * The host's roster, stating the predicate and the writable set this menu reads: the reader
 * writes in `org-real`, the organization every case keeps its itinerary in by default, unless a
 * case names the organizations it writes in.
 */
const rosterWriting = (
  writableOrgIds: readonly string[] = ["org-real"],
  lapsedOrgIds: readonly string[] = [],
) =>
  ({
    isPersonalScope: (id: string | null | undefined) => id === undefined || id === PERSONAL_ORG_ID,
    readable: { organizations: [], pending: false },
    // An organization whose agreement does not include Map Studio takes no itinerary write.
    writeRefusal: (_resource: string, id: string | null | undefined) =>
      id !== null && id !== undefined && lapsedOrgIds.includes(id) ? "agreement" : null,
    writable: {
      defaultOrganizationId: null,
      organizations: [],
      pending: false,
      writableOrgIds: new Set(writableOrgIds),
    },
  }) as unknown as StudioOrganizations;

/** An editor item standing in for the host's own router link. */
const hostEditItem = <Menu.Item>Edit</Menu.Item>;

/** The reader every case mounts, `viewerWith`'s, who authored every itinerary a case shows. */
const READER_ID = "00000000-0000-0000-0000-000000000001";

/**
 * renderMenu mounts the action menu inside the same identity/Mantine/locale
 * scaffolding the sidenav row uses. `segmentCount` defaults to a route with
 * geometry (export enabled); `onRename` is optional so a test can assert the
 * Rename item appears only when the host owns a rename action.
 *
 * `organizationId` defaults to a REAL organization, mirroring the hosts: the sidenav row, the
 * elevation panel and the detail panel all pass the itinerary's own `organization_id`. A
 * fixture that left it undefined would put every case in the personal scope, where the
 * menu's outputs are withheld, so every test about ordering or dispatch would be describing
 * a menu no real host renders.
 *
 * `unowned` is how a case states the opposite: a host that cannot answer the owning org at
 * all. It is a separate flag rather than `organizationId: undefined` because a default
 * parameter is applied to an explicit `undefined` too, so the prop could not otherwise be
 * un-set.
 */
const renderMenu = ({
  createdById = READER_ID,
  editItem,
  lapsed,
  onToggle,
  onRename,
  organizationId = "org-real",
  position,
  exportsVideo = false,
  publishes = true,
  published = false,
  segmentCount = 3,
  strings,
  uiStore = createUiStore(),
  unowned = false,
  writes,
}: {
  createdById?: string;
  editItem?: ReactNode;
  /** The organizations whose agreement does not include Map Studio. */
  lapsed?: readonly string[];
  onToggle?: (opened: boolean) => void;
  onRename?: () => void;
  organizationId?: string;
  position?: FloatingPosition;
  exportsVideo?: boolean;
  /** Whether the viewer holds `publish`; withheld, it holds `video-export` as well. */
  publishes?: boolean;
  published?: boolean;
  segmentCount?: number;
  strings?: ItineraryActionsMenuStrings;
  uiStore?: UiStoreApi;
  unowned?: boolean;
  /** The organizations the reader holds a write role in, `org-real` alone by default. */
  writes?: readonly string[];
} = {}) =>
  render(
    // env="test" disables Mantine transitions so the Menu dropdown mounts its items
    // synchronously in happy-dom (no requestAnimationFrame to advance).
    <MantineProvider env="test">
      <StudioOrganizationsProvider organizations={rosterWriting(writes, lapsed)}>
        {/* The menu reads the shared agentDriving flag off the UI store to lock while the
            co-pilot drives; a fresh store leaves it live (agentDriving false). The VIEWER is
            what the export-as-video gate reads (an entitlement, not an identity), so a case
            that exports video states it rather than seeding an account. */}
        <StudioProvider
          data={{
            bus: bus,
            context: !publishes ? unpublishingContext : exportsVideo ? videoContext : baseContext,
            store: uiStore,
          }}
        >
          <ItineraryActionsMenu
            createdById={createdById}
            editItem={editItem}
            itineraryId="itin-1"
            onRename={onRename}
            onToggle={onToggle}
            organizationId={unowned ? undefined : organizationId}
            position={position}
            published={published}
            segmentCount={segmentCount}
            strings={strings}
          />
        </StudioProvider>
      </StudioOrganizationsProvider>
    </MantineProvider>,
  );

/**
 * openMenu clicks the trigger and returns every menu item in one query. Mantine's
 * Menu in happy-dom closes after the first async query resolves, so the suite
 * reads all items in a single findAllByRole call rather than querying item by item.
 */
const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Itinerary actions" }));

  return screen.findAllByRole("menuitem");
};

beforeEach(() => {
  dispatch.mockClear();
});

test("opening the menu shows the itinerary actions in canonical order", async () => {
  renderMenu({ editItem: hostEditItem });

  const labels = (await openMenu()).map((item) => item.textContent);

  // Every action the menu owns is present in one open, in the canonical order
  // (Rename is host-owned and omitted here since no onRename was passed; the
  // remaining items keep edit -> other -> delete-last, the divider being a
  // separator the menuitem query skips).
  expect(labels).toEqual([
    "Edit",
    "Download",
    "Share",
    "Print directions",
    "Embed in my website",
    "Manage collections",
    "Duplicate",
    "Delete",
  ]);
});

test("a host's words reach the trigger and every item, the endings included", async () => {
  // A host places this menu itself, so its words are the host's to override at the call site,
  // as on every surface a host mounts: the override reaches the items the menu draws through
  // its own parts too.
  renderMenu({
    published: true,
    strings: {
      itineraryActions: { delete: "Remove", menu: "More" },
      publish: { unpublish: "Withdraw" },
    },
  });

  fireEvent.click(screen.getByRole("button", { name: "More" }));
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  expect(labels).toContain("Withdraw");
  expect(labels.at(-1)).toBe("Remove");
  expect(labels).toContain("Duplicate");
});

test("a verb the host left out of its handlers takes its item out of the menu", async () => {
  // The host built its studio without the collections dialog and the duplicate: the studio does
  // not have either, so the menu offers neither rather than two items that refuse.
  const held = emptyStudioToolBus();
  registerStudioTools(held, {
    ...createStudioHandlers(),
    "studio.collection.manage.open": undefined,
    "studio.itinerary.duplicate.open": undefined,
  });
  render(
    <MantineProvider env="test">
      <StudioOrganizationsProvider organizations={rosterWriting(undefined, undefined)}>
        <StudioProvider data={{ bus: held, context: baseContext, store: createUiStore() }}>
          <ItineraryActionsMenu itineraryId="itin-1" organizationId="org-real" segmentCount={3} />
        </StudioProvider>
      </StudioOrganizationsProvider>
    </MantineProvider>,
  );

  const labels = (await openMenu()).map((item) => item.textContent);

  expect(labels).not.toContain("Manage collections");
  expect(labels).not.toContain("Duplicate");
  expect(labels).toContain("Download");
  expect(labels).toContain("Delete");
});

test("with a rename handler Rename leads and Delete stays last", async () => {
  renderMenu({ editItem: hostEditItem, onRename: vi.fn() });

  const labels = (await openMenu()).map((item) => item.textContent);

  // The full canonical order when the host owns a rename: rename first, edit next,
  // the other actions (download, share, manage collections), then the destructive
  // delete last below the divider.
  expect(labels).toEqual([
    "Rename",
    "Edit",
    "Download",
    "Share",
    "Print directions",
    "Embed in my website",
    "Manage collections",
    "Duplicate",
    "Delete",
  ]);
});

test("choosing Export opens the export dialog for the whole itinerary", async () => {
  renderMenu();

  const items = await openMenu();
  const exportItem = items.find((item) => itemNamed(item, "Download"));
  fireEvent.click(exportItem as HTMLElement);

  // Export opens the dialog for the whole itinerary (segmentId null) through the
  // bus, the one mutation surface.
  expect(dispatch).toHaveBeenCalledWith(baseContext, "studio.itinerary.export.open", {
    itineraryId: "itin-1",
    segmentId: null,
  });
});

test("choosing Manage collections opens the collections dialog for the itinerary", async () => {
  renderMenu();

  const items = await openMenu();
  const manageItem = items.find((item) => itemNamed(item, "Manage collections"));
  fireEvent.click(manageItem as HTMLElement);

  expect(dispatch).toHaveBeenCalledWith(baseContext, "studio.collection.manage.open", {
    entity: "itinerary",
    entityId: "itin-1",
  });
});

test("choosing Delete dispatches studio.itinerary.delete", async () => {
  renderMenu();

  const items = await openMenu();
  const deleteItem = items.find((item) => itemNamed(item, "Delete"));
  fireEvent.click(deleteItem as HTMLElement);

  expect(dispatch).toHaveBeenCalledWith(baseContext, "studio.itinerary.delete", {
    itineraryId: "itin-1",
  });
});

test("the Edit item is the host's, placed through the slot", async () => {
  renderMenu({ editItem: hostEditItem });

  const labels = (await openMenu()).map((item) => item.textContent);

  // It is a LINK to the host's editor route rather than an action, so the host builds it and
  // this menu only decides where it sits: first, beside Rename, in the band about what the
  // itinerary IS.
  expect(labels).toContain("Edit");
});

test("with no edit item nothing is drawn in its place", async () => {
  renderMenu();

  const labels = (await openMenu()).map((item) => item.textContent);

  // The absence is a host already INSIDE the editor, where there is nowhere to navigate.
  expect(labels).not.toContain("Edit");
});

test("the Rename item is absent when no rename handler is given", async () => {
  renderMenu();

  const labels = (await openMenu()).map((item) => item.textContent);

  // With no onRename the host owns no rename action, so the menu shows none.
  expect(labels).not.toContain("Rename");
});

test("the Rename item shows and calls back when a rename handler is given", async () => {
  const onRename = vi.fn();
  renderMenu({ onRename });

  const items = await openMenu();
  const renameItem = items.find((item) => itemNamed(item, "Rename"));

  // The host's rename action surfaces as a Rename item that calls straight back.
  expect(renameItem).toBeTruthy();

  fireEvent.click(renameItem as HTMLElement);
  expect(onRename).toHaveBeenCalledTimes(1);
});

test("a viewer without the video entitlement never sees the export-as-video item", async () => {
  renderMenu();

  const labels = (await openMenu()).map((item) => item.textContent);

  // Export-as-video is gated on `video-export`: a viewer without it never sees the entry.
  expect(labels).not.toContain("Export as video");
});

test("a viewer with the video entitlement sees the export-as-video item and choosing it opens the wizard", async () => {
  renderMenu({ exportsVideo: true });

  const items = await openMenu();
  const videoItem = items.find((item) => itemNamed(item, "Export as video"));

  expect(videoItem).toBeTruthy();

  fireEvent.click(videoItem as HTMLElement);
  expect(dispatch).toHaveBeenCalledWith(videoContext, "studio.video.open", {
    itineraryId: "itin-1",
    segmentId: null,
  });
});

test("with no segment the Export item is disabled and a click dispatches nothing", async () => {
  renderMenu({ segmentCount: 0 });

  const items = await openMenu();
  const exportItem = items.find((item) => itemNamed(item, "Download"));

  // With no segment there is nothing to export, so Export is present but disabled
  // and a click leads nowhere.
  expect((exportItem as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(exportItem as HTMLElement);
  expect(dispatch).not.toHaveBeenCalled();
});

test("a viewer with the video entitlement and no segment sees Export as video disabled", async () => {
  renderMenu({ exportsVideo: true, segmentCount: 0 });

  const items = await openMenu();
  const videoItem = items.find((item) => itemNamed(item, "Export as video"));

  // The entitled viewer still sees the export-as-video item, but with no segment it is
  // disabled rather than opening an empty wizard.
  expect((videoItem as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(videoItem as HTMLElement);
  expect(dispatch).not.toHaveBeenCalled();
});

test("with no segment the Share item is disabled and a click dispatches nothing", async () => {
  renderMenu({ segmentCount: 0 });

  const items = await openMenu();
  const shareItem = items.find((item) => itemNamed(item, "Share"));

  // Share shares the export segment gate: with nothing to link to, the item is present
  // but disabled (wrapped in the same "add a segment" hover hint as Download), so a
  // click leads nowhere.
  expect((shareItem as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(shareItem as HTMLElement);
  expect(dispatch).not.toHaveBeenCalled();
});

test("with no segment the Print directions item is disabled and a click dispatches nothing", async () => {
  renderMenu({ segmentCount: 0 });

  const items = await openMenu();
  const directionsItem = items.find((item) => itemNamed(item, "Print directions"));

  // Print directions shares the same segment gate: with no segment there is nothing to
  // print, so the item is present but disabled (carrying the same "add a segment"
  // hover hint as Download), and a click leads nowhere.
  expect((directionsItem as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(directionsItem as HTMLElement);
  expect(dispatch).not.toHaveBeenCalled();
});

test("opening the menu upward keeps the original order with Delete last", async () => {
  // The elevation panel passes a top-* position so the menu opens upward; the item
  // order is unchanged regardless of direction, so the destructive Delete stays the
  // final item rather than landing next to the trigger.
  renderMenu({ position: "top-end" });

  const labels = (await openMenu()).map((item) => item.textContent);

  expect(labels).toEqual([
    "Download",
    "Share",
    "Print directions",
    "Embed in my website",
    "Manage collections",
    "Duplicate",
    "Delete",
  ]);
  expect(labels.at(-1)).toBe("Delete");
});

test("opening the menu mirrors the open state through onToggle", () => {
  const onToggle = vi.fn();
  renderMenu({ onToggle });

  fireEvent.click(screen.getByRole("button", { name: "Itinerary actions" }));

  // The host mirrors the popover's open state so it can pin its own surface
  // visible while the menu is open.
  expect(onToggle).toHaveBeenCalledWith(true);
});

test("the embed item shows for an itinerary an organization owns", async () => {
  renderMenu({ organizationId: "org-real" });

  const labels = (await openMenu()).map((item) => item.textContent);

  // The itinerary is an organization's, as `usePublishableScope` reads it, so the embed
  // action shows.
  expect(labels).toContain("Embed in my website");
});

test("the embed item is hidden for an itinerary in the viewer's personal scope", async () => {
  renderMenu({ organizationId: PERSONAL_ORG_ID });

  const labels = (await openMenu()).map((item) => item.textContent);

  // Personal scope mints no publishable key, so an itinerary there never shows the embed
  // action.
  expect(labels).not.toContain("Embed in my website");
});

test("the embed item is hidden when the menu is passed no owning org", async () => {
  renderMenu({ unowned: true });

  const labels = (await openMenu()).map((item) => item.textContent);

  // No owning org reaches the gate, so the embed action stays hidden rather than gating
  // against the active workspace.
  expect(labels).not.toContain("Embed in my website");
});

test("the Share item shows for an org-owned itinerary to a reader with a write role there", async () => {
  renderMenu({ writes: ["org-real"] });

  const items = await openMenu();
  const shareItem = items.find((item) => itemNamed(item, "Share"));

  // Minting a link takes the edit grant, which a contributor, an admin and an owner of the
  // owning organization hold whoever created the itinerary. It is also gated on SCOPE, below.
  expect(shareItem).toBeTruthy();
  expect((shareItem as HTMLButtonElement).disabled).toBe(false);
});

test("the Share item is not offered to a reader whose role in the owning organization reads only", async () => {
  // The API answers a viewer's mint 403, so the menu offers no item that would open on it. A
  // write role in another organization changes nothing.
  renderMenu({ writes: ["org-other"] });

  const labels = (await openMenu()).map((item) => item.textContent);

  expect(labels.some((label) => label?.startsWith("Share"))).toBe(false);
  // The reads stay: a viewer downloads and prints what they may see.
  expect(labels).toContain("Download");
  expect(labels).toContain("Print directions");
});

test("a personal itinerary keeps its Share item, disabled for the scope, whoever reads it", async () => {
  // Ownership is asked first: a personal itinerary holds no link, which is the reason the item
  // states, whatever roles the reader holds in organizations of their own.
  renderMenu({ organizationId: PERSONAL_ORG_ID, writes: [] });

  const items = await openMenu();
  const shareItem = items.find((item) => itemNamed(item, "Share"));

  expect(shareItem).toBeTruthy();
  expect((shareItem as HTMLButtonElement).disabled).toBe(true);
});

test("Share and Print directions sit between Download and Embed for an org-owned itinerary", async () => {
  renderMenu({ organizationId: "org-real" });

  const labels = (await openMenu()).map((item) => item.textContent);

  // The canonical order for an organization's itinerary runs Download, Share, Print
  // directions, then Embed.
  const download = labels.indexOf("Download");
  const share = labels.indexOf("Share");
  const directions = labels.indexOf("Print directions");
  const embed = labels.indexOf("Embed in my website");
  expect(download).toBeGreaterThanOrEqual(0);
  expect(share).toBe(download + 1);
  expect(directions).toBe(share + 1);
  expect(embed).toBe(directions + 1);
});

test("choosing Share opens the share modal for the itinerary through the bus", async () => {
  renderMenu();

  const items = await openMenu();
  const shareItem = items.find((item) => itemNamed(item, "Share"));
  fireEvent.click(shareItem as HTMLElement);

  // Share opens the share-link modal for the itinerary through the bus, the one
  // mutation surface, naming the itinerary as its target.
  expect(dispatch).toHaveBeenCalledWith(baseContext, "studio.share.open", {
    id: "itin-1",
    kind: "itinerary",
  });
});

test("choosing Print directions opens the directions modal for the itinerary through the bus", async () => {
  renderMenu();

  const items = await openMenu();
  const directionsItem = items.find((item) => itemNamed(item, "Print directions"));
  fireEvent.click(directionsItem as HTMLElement);

  // With a segment Print directions is enabled and opens the turn-by-turn modal for
  // the itinerary through the bus, the one mutation surface.
  expect(dispatch).toHaveBeenCalledWith(baseContext, "studio.itinerary.directions.open", {
    itineraryId: "itin-1",
  });
});

test("while the co-pilot drives, the trigger is the disabled kebab and opens no menu", () => {
  const uiStore = createUiStore();
  uiStore.getState().setAgentDriving(true);
  renderMenu({ uiStore });

  // The live trigger gives way to the shared disabled kebab: a single disabled button whose
  // accessible name carries the "working on this" reason, and no menu behind it.
  const trigger = screen.getByRole("button");
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: /The co-pilot is working on this itinerary\./ })).toBe(
    trigger,
  );

  fireEvent.click(trigger);
  expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
});

test("a menu open as the co-pilot starts driving closes, tells its host, and stays closed after the run", async () => {
  // The disabled trigger replaces the menu for the run. A menu left open in state would leave
  // the host's mirror of it open for the run and open by itself as the run ends.
  const onToggle = vi.fn();
  const uiStore = createUiStore();
  renderMenu({ onToggle, uiStore });
  await openMenu();

  act(() => uiStore.getState().setAgentDriving(true));

  expect(onToggle).toHaveBeenLastCalledWith(false);

  act(() => uiStore.getState().setAgentDriving(false));

  expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
  expect(onToggle).toHaveBeenLastCalledWith(false);
});

test("the actions read as bands rather than one ten-item list", async () => {
  renderMenu({ onRename: vi.fn() });
  await openMenu();

  // Naming the itinerary and opening its editor, taking it out of the studio, where it
  // sits in the library, and deleting it are different intents; a divider between
  // each is what lets the eye find one without reading the others.
  const dropdown = document.querySelector(".mantine-Menu-dropdown");
  expect(dropdown?.querySelectorAll(".mantine-Menu-divider")).toHaveLength(3);
});

test("a menu with no rename and no editor drops the divider that band would have carried", async () => {
  renderMenu();
  await openMenu();

  // A divider means "a band ended here", so a band that renders nothing renders none.
  const dropdown = document.querySelector(".mantine-Menu-dropdown");
  expect(dropdown?.querySelectorAll(".mantine-Menu-divider")).toHaveLength(2);
});

test("a draft itinerary offers no withdrawal", async () => {
  renderMenu({ editItem: hostEditItem });

  const labels = (await openMenu()).map((item) => item.textContent);

  // Nothing is live, so there is nothing to withdraw. An item that answered 404 would be
  // worse than no item, and the host is the one holding the record, so the default is the
  // safe answer for a surface that cannot say.
  expect(labels).not.toContain("Unpublish");
});

test("a published itinerary offers the withdrawal alone, directly above Delete", async () => {
  renderMenu({ editItem: hostEditItem, published: true });

  const labels = (await openMenu()).map((item) => item.textContent);

  // Withdrawing and deleting are the menu's two endings, and a reader looks for both at the
  // bottom. The position is asserted rather than mere presence: under Share it would sit well
  // above where anyone is looking, among the verbs that PRODUCE something.
  expect(labels).toEqual([
    "Edit",
    "Download",
    "Share",
    "Print directions",
    "Embed in my website",
    "Manage collections",
    "Duplicate",
    "Unpublish",
    "Delete",
  ]);
});

test("the withdrawal is a band of its own, not the one Delete is in", async () => {
  renderMenu({ editItem: hostEditItem, published: true });
  await openMenu();

  // A divider on each side, one more than the menu carries without it. Both verbs end the
  // itinerary's availability, and only one of them is permanent; pairing them under one rule
  // would say they are the same kind of ending, which is what the missing red already denies.
  const dropdown = document.querySelector(".mantine-Menu-dropdown");
  expect(dropdown?.querySelectorAll(".mantine-Menu-divider")).toHaveLength(4);
});

test("the withdrawal needs no segment, unlike every export beside it", async () => {
  renderMenu({ editItem: hostEditItem, published: true, segmentCount: 0 });

  const items = await openMenu();
  const unpublish = items.find((item) => itemNamed(item, "Unpublish"));

  // A publication with no geometry is still a publication. The segment gate belongs to the
  // things that CONSUME the route, and withdrawing is not one of them.
  expect(unpublish?.hasAttribute("disabled")).toBe(false);
});

test("withdrawing dispatches the unpublish tool through the bus", async () => {
  renderMenu({ editItem: hostEditItem, published: true });

  const items = await openMenu();
  const unpublish = items.find((item) => itemNamed(item, "Unpublish"));
  fireEvent.click(unpublish as HTMLElement);

  // No dialog is built here: the tool declares `requiresConfirmation`, so the host's confirm
  // gate stands between this click and the handler.
  expect(dispatch).toHaveBeenCalledWith(baseContext, "studio.itinerary.unpublish", {
    itineraryId: "itin-1",
  });
});

// A personal itinerary produces no output, and the menu's outputs answer that one fact:
// Download, Share and Print directions by standing down with the reason, Embed and Export as
// video by not appearing at all. The split follows this menu's own convention:
// DISABLED-WITH-REASON where the item is offered to everyone and vanishing would read as a
// broken menu, HIDDEN where it is already conditional and no state the reader can change
// would make it apply.

const PERSONAL_SCOPE_HINT =
  "This itinerary is personal. Only an organization's itineraries can be published, downloaded, or shared.";

test.each([["Download"], ["Share"], ["Print directions"]])(
  "a personal itinerary disables %s and says why",
  async (label) => {
    renderMenu({ organizationId: PERSONAL_ORG_ID });

    const items = await openMenu();
    const item = items.find((entry) => itemNamed(entry, label));

    expect(item).toBeTruthy();
    expect((item as HTMLButtonElement).disabled).toBe(true);
    // The reason travels INSIDE the item (DisabledMenuItem renders it there so a pointer can
    // reach it past a disabled control), so the label alone would match a live item too.
    expect(item?.textContent).toContain(PERSONAL_SCOPE_HINT);

    fireEvent.click(item as HTMLElement);
    expect(dispatch).not.toHaveBeenCalled();
  },
);

test("a personal itinerary shows Export as video disabled, with its own sentence", async () => {
  renderMenu({ organizationId: PERSONAL_ORG_ID, exportsVideo: true });

  const items = await openMenu();
  const videoItem = items.find((item) => itemNamed(item, "Export as video"));

  // The entitlement is the reader's and it is held; the refusal is the RESOURCE's, and the entry
  // says so rather than vanishing.
  expect((videoItem as HTMLButtonElement).disabled).toBe(true);
  expect(videoItem?.textContent).toContain(
    "This itinerary is personal. Only an organization's itineraries can be exported as a video.",
  );

  fireEvent.click(videoItem as HTMLElement);
  expect(dispatch).not.toHaveBeenCalled();
});

test("a viewer without the publish entitlement is offered neither the download nor the embed", async () => {
  renderMenu({ publishes: false });

  // Both are Map Publishing's: no state the reader can change would make them apply, so they are
  // hidden rather than disabled, as Export as video is from a viewer without its entitlement.
  const labels = (await openMenu()).map((item) => item.textContent);
  expect(labels).not.toContain("Download");
  expect(labels).not.toContain("Embed in my website");
  expect(labels).toContain("Share");
  expect(labels).toContain("Export as video");
});

test("a personal itinerary hides Embed in my website", async () => {
  renderMenu({ organizationId: PERSONAL_ORG_ID });

  const items = await openMenu();

  expect(items.some((item) => itemNamed(item, "Embed in my website"))).toBe(false);
});

test("ownership outranks the segment gate, so a personal itinerary is never told to add one", async () => {
  renderMenu({ organizationId: PERSONAL_ORG_ID, segmentCount: 0 });

  const items = await openMenu();
  const download = items.find((entry) => itemNamed(entry, "Download"));

  // Both gates apply. "Add a segment to export" would send the reader off to do work that was
  // never the obstacle (adding one changes nothing here), so the durable reason wins.
  expect(download?.textContent).toContain(PERSONAL_SCOPE_HINT);
  expect(download?.textContent).not.toContain("Add a segment to export.");
});

test("a personal itinerary keeps every action that is not an output", async () => {
  renderMenu({ editItem: hostEditItem, organizationId: PERSONAL_ORG_ID });

  const labels = (await openMenu()).map((item) => item.textContent);

  // The control that proves the refusal is per-CAPABILITY rather than a blanket lockdown: a
  // personal itinerary is still edited, collected, duplicated and deleted like any other.
  expect(labels).toContain("Edit");
  expect(labels).toContain("Manage collections");
  expect(labels).toContain("Duplicate");
  expect(labels).toContain("Delete");
});

/** The items that change the itinerary, which a reader who may not change it is never offered. */
const WRITING_ITEMS = ["Rename", "Edit", "Unpublish", "Delete"];

test("a member whose role reads only is offered nothing that changes the itinerary", async () => {
  renderMenu({ editItem: hostEditItem, onRename: vi.fn(), published: true, writes: [] });

  const labels = (await openMenu()).map((item) => item.textContent);

  for (const label of WRITING_ITEMS) {
    expect(labels).not.toContain(label);
  }
  // The reads stay: a viewer downloads, prints, collects and copies what they may see.
  expect(labels).toContain("Download");
  expect(labels).toContain("Print directions");
  expect(labels).toContain("Duplicate");
});

test("a member who holds a write role in the owning organization is offered every change", async () => {
  renderMenu({ editItem: hostEditItem, onRename: vi.fn(), published: true });

  const labels = (await openMenu()).map((item) => item.textContent);

  for (const label of WRITING_ITEMS) {
    expect(labels).toContain(label);
  }
});

test("an organization whose agreement lapsed still deletes and withdraws, and renames nothing", async () => {
  // Deleting and withdrawing ask the write grant alone; renaming and opening the editor ask a
  // scope that takes an itinerary write too.
  renderMenu({
    editItem: hostEditItem,
    lapsed: ["org-real"],
    onRename: vi.fn(),
    published: true,
  });

  const labels = (await openMenu()).map((item) => item.textContent);

  expect(labels).toContain("Unpublish");
  expect(labels).toContain("Delete");
  expect(labels).not.toContain("Rename");
  expect(labels).not.toContain("Edit");
});

test("a personal itinerary offers its changes to its author alone", async () => {
  renderMenu({
    createdById: "someone-else",
    editItem: hostEditItem,
    onRename: vi.fn(),
    organizationId: PERSONAL_ORG_ID,
  });

  const labels = (await openMenu()).map((item) => item.textContent);

  for (const label of WRITING_ITEMS) {
    expect(labels).not.toContain(label);
  }
});

test("a role that changes shows or hides the changes at the next render", async () => {
  const tree = (writes: readonly string[]) => (
    <MantineProvider env="test">
      <StudioOrganizationsProvider organizations={rosterWriting(writes)}>
        <StudioProvider data={{ bus: bus, context: baseContext, store: createUiStore() }}>
          <ItineraryActionsMenu
            createdById={READER_ID}
            editItem={hostEditItem}
            itineraryId="itin-1"
            onRename={vi.fn()}
            organizationId="org-real"
            segmentCount={3}
          />
        </StudioProvider>
      </StudioOrganizationsProvider>
    </MantineProvider>
  );
  const view = render(tree([]));

  expect((await openMenu()).map((item) => item.textContent)).not.toContain("Delete");

  // Promoted to contributor: the memberships are read again, and the roster with them.
  view.rerender(tree(["org-real"]));

  expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
});
