// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createStaticViewer,
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type UiStoreApi,
} from "@mountaya/studio";
import { StudioPluginEngine } from "@mountaya/studio/plugins";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { elementTranslations } from "../../../test/studioLanguages.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioPluginsProvider, type StudioReactPlugin } from "../../headless/providers/plugins.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ZoneActionsMenu } from "./ZoneActionsMenu.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// The checking bus with every studio tool registered: the menu reads what each verb answers, so
// each answer is the handler's own and is held to its tool's stated output.
const bus = studioToolBus();
// The runner takes every spy off before each test, so the spy on the bus is set per test.
let dispatch = vi.spyOn(bus, "dispatch");
let store: UiStoreApi;
let ctx: StudioToolContext;

/** The reader every case mounts, who authored every zone a case shows. */
const READER_ID = "user-1";

/**
 * contextOf builds the menu's tool context over the case's store: an editor's grant, with the
 * grant the map alert is shown under, a reader who answers every confirmation as told, and the
 * viewer the write grant is read for.
 */
const contextOf = (approves: boolean): StudioToolContext =>
  fakeStudioToolContext({
    bus,
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    confirm: async () => approves,
    ui: store,
    viewer: createStaticViewer({ getUserId: () => READER_ID }),
  });

// Mantine's Menu opens a Popover that reads matchMedia + ResizeObserver; happy-dom
// omits both, so stub them so the dropdown renders.
beforeEach(() => {
  dispatch = vi.spyOn(bus, "dispatch");
  store = createUiStore();
  // The reader approves every confirmation, so a refusal a case reads is the tool's own.
  ctx = contextOf(true);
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
});

afterEach(() => vi.unstubAllGlobals());

const renderMenu = (
  sourced = false,
  scope?: {
    /** The zone's author, the reader by default. */
    createdById?: string;
    organizationId: string | null;
    organizations: StudioOrganizations;
  },
  published = false,
  plugins: readonly StudioReactPlugin[] = [],
) =>
  render(
    // env="test" disables Mantine transitions so the Menu dropdown mounts its items
    // synchronously in happy-dom (no requestAnimationFrame to advance). Without it the
    // dropdown animates open and every `findByRole` on an item races that transition,
    // which is a flake, not a failure, so it surfaces as a different test in this file
    // failing on each run.
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider env="test">
        <StudioProvider data={{ bus, context: ctx, store }}>
          <StudioPluginsProvider
            plugins={{
              engine: new StudioPluginEngine<ReactNode>({ install: plugins }),
              onError: () => {},
            }}
          >
            {scope === undefined ? (
              <ZoneActionsMenu
                level="info"
                mode="polygon"
                published={published}
                sourced={sourced}
                zoneId="zone-1"
              />
            ) : (
              <StudioOrganizationsProvider organizations={scope.organizations}>
                <ZoneActionsMenu
                  createdById={scope.createdById ?? READER_ID}
                  level="info"
                  mode="polygon"
                  organizationId={scope.organizationId}
                  published={published}
                  sourced={sourced}
                  zoneId="zone-1"
                />
              </StudioOrganizationsProvider>
            )}
          </StudioPluginsProvider>
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

/** dispatched are the verbs the menu sent, with what each was sent. */
const dispatched = () => dispatch.mock.calls.map(([, name, input]) => [name, input]);

/** peerHolds seeds a collaborator's lock on a zone, as the collaboration session mirrors one. */
const peerHolds = (zoneId: string): void => {
  store.getState().collabSetLock({ id: zoneId, kind: "zones" }, "zone", zoneId, "peer-1");
};

test("opens from the three-dots trigger and dispatches studio.zone.delete on the delete item", async () => {
  renderMenu();

  // The trigger carries the zone-actions accessible name; opening it reveals the one
  // destructive action.
  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));

  const deleteItem = await screen.findByRole("menuitem", { name: "Delete zone" });
  fireEvent.click(deleteItem);

  await waitFor(() =>
    expect(dispatched()).toContainEqual(["studio.zone.delete", { zoneId: "zone-1" }]),
  );
});

test("a draft zone offers no withdrawal", async () => {
  renderMenu();

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  await screen.findByRole("menuitem", { name: "Delete zone" });

  // A draft has nothing to withdraw, and an item that answered as much would be worse than none.
  expect(screen.queryByRole("menuitem", { name: "Unpublish zone" })).toBeNull();
});

test("a published zone offers its withdrawal directly above Delete, in a band of its own", async () => {
  renderMenu(true, undefined, true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const items = await screen.findAllByRole("menuitem");

  // The two endings of a zone, the reversible one first, each below a divider: withdrawal is
  // not destructive, so it carries no red and sits apart from Delete.
  expect(items.map((item) => item.textContent)).toEqual([
    "Reshape by hand",
    "Unpublish zone",
    "Delete zone",
  ]);
  const unpublish = screen.getByRole("menuitem", { name: "Unpublish zone" });
  expect(unpublish.previousElementSibling?.getAttribute("class")).toContain("divider");
  expect(unpublish.nextElementSibling?.getAttribute("class")).toContain("divider");
});

test("withdrawing dispatches studio.zone.unpublish through the bus", async () => {
  renderMenu(false, undefined, true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Unpublish zone" }));

  // The prompt is the bus's: the verb declares its confirmation, so the menu builds no dialog.
  await waitFor(() =>
    expect(dispatched()).toContainEqual(["studio.zone.unpublish", { zoneId: "zone-1" }]),
  );
});

test("a delete refused with collab-locked shows its sentence on the map alert", async () => {
  // A collaborator is reshaping the zone, so the delete is refused before the reader is asked.
  // The menu has closed by then and holds no message, so the reason lands on the map alert.
  peerHolds("zone-1");
  renderMenu();

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete zone" }));

  await waitFor(() =>
    expect(store.getState().mapAlert).toEqual({
      level: "error",
      message: "Someone else is editing this right now.",
    }),
  );
});

test("a delete the reader does not confirm says nothing", async () => {
  // A withheld confirmation is the reader's own answer, and no failure to report.
  ctx = contextOf(false);
  renderMenu();

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete zone" }));

  await waitFor(() =>
    expect(dispatched()).toContainEqual(["studio.zone.delete", { zoneId: "zone-1" }]),
  );
  await Promise.all(dispatch.mock.results.map((result) => result.value));
  expect(store.getState().mapAlert).toBeNull();
  expect(dispatched().map(([name]) => name)).not.toContain("studio.alert.show");
});

test("Reshape by hand asks first, and its confirmation arms the edit in the zone's shape and severity", async () => {
  renderMenu(true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Reshape by hand" }));

  // Nothing is armed while the warning is read.
  await screen.findByText(/replaces that query with the shape you draw/);
  expect(dispatched().map(([name]) => name)).not.toContain("studio.zone.editBegin");

  fireEvent.click(screen.getByRole("button", { name: "Reshape by hand" }));

  await waitFor(() =>
    expect(dispatched()).toContainEqual([
      "studio.zone.editBegin",
      { intent: "edit", level: "info", mode: "polygon", zoneId: "zone-1" },
    ]),
  );
});

test("a cancelled Reshape by hand arms nothing", async () => {
  renderMenu(true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Reshape by hand" }));
  await screen.findByText(/replaces that query with the shape you draw/);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await waitFor(() =>
    expect(screen.queryByText(/replaces that query with the shape you draw/)).toBeNull(),
  );
  expect(dispatched().map(([name]) => name)).not.toContain("studio.zone.editBegin");
});

test("a reshape refused while a collaborator holds the zone shows its sentence", async () => {
  peerHolds("zone-1");
  renderMenu(true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Reshape by hand" }));
  await screen.findByText(/replaces that query with the shape you draw/);
  fireEvent.click(screen.getByRole("button", { name: "Reshape by hand" }));

  await waitFor(() =>
    expect(store.getState().mapAlert).toEqual({
      level: "error",
      message: "Someone else is editing this right now.",
    }),
  );
  expect(store.getState().zoneEditSession).toBeNull();
});

test("a reshape refused by an edit already armed states the editor's rule, as a note", async () => {
  // Another edit owns the map. That is a rule of the editor and no fault, so the alert is the
  // rule alone, at the level a rule takes.
  store.getState().beginZoneEdit({
    intent: "create",
    level: "danger",
    mode: "circle",
    zoneId: "zone-draft",
  });
  renderMenu(true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Reshape by hand" }));
  await screen.findByText(/replaces that query with the shape you draw/);
  fireEvent.click(screen.getByRole("button", { name: "Reshape by hand" }));

  await waitFor(() =>
    expect(store.getState().mapAlert).toEqual({
      level: "info",
      message: "Finish or cancel your current edit first.",
    }),
  );
});

test("a hand-drawn zone offers only the destructive verb", async () => {
  renderMenu(false);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));

  // Delete confirms the dropdown opened; a zone with no reachability query has nothing
  // to reshape away from, so it is the only item.
  await screen.findByRole("menuitem", { name: "Delete zone" });
  expect(screen.queryByRole("menuitem", { name: "Reshape by hand" })).toBeNull();
});

test("no menu re-runs the stored query: the panel's own fields are the live one", async () => {
  renderMenu(true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  await screen.findByRole("menuitem", { name: "Delete zone" });

  // Editing a reachability field and saving already regenerates the polygon, which
  // leaves a Recompute item recomputing parameters the user just approved. The verb
  // still exists on the bus for the co-pilot, which has no form to edit.
  expect(screen.queryByRole("menuitem", { name: "Recompute" })).toBeNull();
  expect(dispatched().map(([name]) => name)).not.toContain("studio.zone.recompute");
});

test("the destructive Delete is set off below a divider, like every other menu", async () => {
  renderMenu(true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  await screen.findByRole("menuitem", { name: "Delete zone" });

  // The zone menu is short, which is exactly why the separator matters: two items with
  // nothing between them read as a pair, and one of them deletes the zone.
  const dropdown = document.querySelector(".mantine-Menu-dropdown");
  expect(dropdown?.querySelectorAll(".mantine-Menu-divider")).toHaveLength(1);
});

test("a hand-drawn zone renders no divider, having nothing to separate", async () => {
  renderMenu(false);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  await screen.findByRole("menuitem", { name: "Delete zone" });

  // With Reshape absent, Delete is the only item: a divider above it would be a
  // line under nothing.
  const dropdown = document.querySelector(".mantine-Menu-dropdown");
  expect(dropdown?.querySelectorAll(".mantine-Menu-divider")).toHaveLength(0);
});

/**
 * lapsedRoster is a host's roster whose personal space holds no zone and whose `org-lapsed`
 * organization's agreement does not include Map Studio. Its reader holds a write role in both
 * `org-lapsed` and `org-1`, so what refuses an edit here is the scope alone.
 */
const lapsedRoster: StudioOrganizations = {
  isPersonalScope: (organizationId) => organizationId == null,
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: null,
    options: [],
    writableOrgIds: new Set(["org-1", "org-lapsed"]),
  },
  writeRefusal: (resource, organizationId) => {
    if (resource !== "zone") {
      return null;
    }
    if (organizationId == null) {
      return "personal";
    }

    return organizationId === "org-lapsed" ? "agreement" : null;
  },
};

test.each([
  [
    "org-lapsed",
    "This organization's agreement doesn't include Map Studio, so its zones can be viewed and deleted but not created or edited.",
  ],
  [
    null,
    "Zones are kept in an organization whose agreement includes Map Studio. Your personal space holds none: a zone kept there can be viewed and deleted, not created or edited.",
  ],
] as const)(
  "a computed zone whose scope (%s) takes no edit offers Reshape by hand disabled, with why",
  async (organizationId, reason) => {
    renderMenu(true, { organizationId, organizations: lapsedRoster });

    fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
    const reshape = await screen.findByRole("menuitem", { name: /^Reshape by hand/ });

    expect(reshape.hasAttribute("disabled")).toBe(true);
    expect(reshape.textContent).toBe(`Reshape by hand (${reason})`);
    fireEvent.click(reshape);
    expect(dispatched().map(([name]) => name)).not.toContain("studio.zone.editBegin");

    // Delete stays open: what a lapsed scope keeps can always be taken down.
    const deleteItem = screen.getByRole("menuitem", { name: "Delete zone" });
    expect(deleteItem.hasAttribute("disabled")).toBe(false);
  },
);

test("a computed zone in a scope that takes the edit keeps Reshape by hand live", async () => {
  renderMenu(true, { organizationId: "org-1", organizations: lapsedRoster });

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const reshape = await screen.findByRole("menuitem", { name: "Reshape by hand" });

  expect(reshape.hasAttribute("disabled")).toBe(false);
});

/**
 * rosterWriting is a host's roster whose reader holds a write role in the organizations named
 * and reads only in any other, and whose scopes all take a zone write.
 */
const rosterWriting = (writableOrgIds: readonly string[]): StudioOrganizations => ({
  isPersonalScope: (organizationId) => organizationId == null,
  readable: { isPending: false, options: [] },
  writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
  writeRefusal: () => null,
});

test("a member whose role reads only is offered no menu on a computed zone", () => {
  // Reshape by hand, Unpublish and Delete all write the zone, and the API answers a viewer's
  // attempt 403: the menu offers no item that would open on it, so there is nothing to open.
  renderMenu(true, { organizationId: "org-1", organizations: rosterWriting([]) }, true);

  expect(screen.queryByRole("button", { name: "Zone actions" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /Reshape by hand/ })).toBeNull();
});

test("a member whose role reads only is offered no menu on a hand-drawn zone", () => {
  // Delete is a hand-drawn zone's one item, so there is nothing to open.
  renderMenu(false, { organizationId: "org-1", organizations: rosterWriting([]) }, true);

  expect(screen.queryByRole("button", { name: "Zone actions" })).toBeNull();
});

test("a member whose role reads only is offered no Reshape by hand in a scope that takes no edit", () => {
  // The scope's reason explains a refusal of the scope. A reader whose role only reads meets
  // another one, so they are shown neither the item nor a reason that is not theirs.
  renderMenu(true, {
    createdById: "someone-else",
    organizationId: "org-lapsed",
    organizations: { ...lapsedRoster, writable: rosterWriting([]).writable },
  });

  expect(screen.queryByRole("button", { name: "Zone actions" })).toBeNull();
});

test("a member whose role reads only is offered a host's plugin items alone", async () => {
  // A plugin item is the host's own verb and answers for itself: the menu still opens on it, and
  // offers none of its own beside it.
  const exporter: StudioReactPlugin = {
    contributions: [{ id: "export", label: "Export zone", run: () => {}, slot: "zone.menu" }],
    id: "acme.export",
  };
  renderMenu(true, { organizationId: "org-1", organizations: rosterWriting([]) }, true, [exporter]);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const items = await screen.findAllByRole("menuitem");

  expect(items.map((item) => item.textContent)).toEqual(["Export zone"]);
  const dropdown = document.querySelector(".mantine-Menu-dropdown");
  expect(dropdown?.querySelectorAll(".mantine-Menu-divider")).toHaveLength(0);
});

test("a member who holds a write role is offered Reshape by hand on a computed zone they did not create", async () => {
  renderMenu(true, {
    createdById: "someone-else",
    organizationId: "org-1",
    organizations: rosterWriting(["org-1"]),
  });

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const items = await screen.findAllByRole("menuitem");

  expect(items.map((item) => item.textContent)).toEqual(["Reshape by hand", "Delete zone"]);
});

test("a member who holds a write role in the zone's organization is offered both, whoever created it", async () => {
  renderMenu(
    false,
    {
      createdById: "someone-else",
      organizationId: "org-1",
      organizations: rosterWriting(["org-1"]),
    },
    true,
  );

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const items = await screen.findAllByRole("menuitem");

  expect(items.map((item) => item.textContent)).toEqual(["Unpublish zone", "Delete zone"]);
});

test("an organization whose agreement lapsed still withdraws and deletes", async () => {
  // The endings ask the write grant alone, never the scope's `writeRefusal`.
  renderMenu(false, { organizationId: "org-lapsed", organizations: lapsedRoster }, true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const items = await screen.findAllByRole("menuitem");

  expect(items.map((item) => item.textContent)).toEqual(["Unpublish zone", "Delete zone"]);
});

test("a personal zone offers its verbs to its author alone", () => {
  // Reshape by hand writes the zone as the endings do, so a reader who did not author a personal
  // zone is offered none of the three, and no menu.
  renderMenu(true, {
    createdById: "someone-else",
    organizationId: null,
    organizations: rosterWriting(["org-1"]),
  });

  expect(screen.queryByRole("button", { name: "Zone actions" })).toBeNull();
});

test("a personal computed zone offers its author every verb", async () => {
  renderMenu(true, { organizationId: null, organizations: rosterWriting([]) }, true);

  fireEvent.click(screen.getByRole("button", { name: "Zone actions" }));
  const items = await screen.findAllByRole("menuitem");

  expect(items.map((item) => item.textContent)).toEqual([
    "Reshape by hand",
    "Unpublish zone",
    "Delete zone",
  ]);
});
