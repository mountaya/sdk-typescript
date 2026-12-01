// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vite-plus/test";

import type { ItineraryWaypoint, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { viewerWith } from "../../testing/viewer.js";

// The grant each case renders under, reachable from the capability override below.
// A hoisted holder rather than a closure over the render, because a module mock is
// evaluated before any test body runs and can only read a binding that already exists.
const studio = vi.hoisted(() => ({
  value: undefined as { ctx: StudioToolContext } | undefined,
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what this tree's own controls reach for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // Which list renders comes off the capability seam rather than off a context object, so the
  // holder's own grant drives the published hook.
  useCapability: (capability: string) =>
    studio.value?.ctx.capabilities.has(capability as StudioCapability) ?? false,
}));
const { ItineraryWaypointList } = await import("./ItineraryWaypointList.js");
const { WaypointDetailsModal } = await import("../../itinerary/components/WaypointDetailsModal.js");

afterEach(cleanup);

// The place editor's identity section carries an autosize Textarea, which reads
// document.fonts.addEventListener at mount; happy-dom omits the FontFaceSet API. Installed at
// module scope rather than in a hook, because the unmount cleanup reads it too.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

// The editor's full-screen header draws a SegmentedControl, whose FloatingIndicator reads
// ResizeObserver at mount. happy-dom provides none.
class ResizeObserverStub {
  disconnect() {}
  observe() {}
  unobserve() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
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

/**
 * The store the current render is driving, so the fake bus below can apply the two verbs whose
 * whole effect is a store slot. Held beside the spy rather than passed to it because a mock is
 * evaluated once and the store is built per test.
 */
const activeStore: { value: UiStoreApi | undefined } = { value: undefined };

/**
 * The fake bus. It records every dispatch and, for the two DIALOG verbs, does what the real
 * handlers do: write the slot. Without that the dialog is unreachable from this harness: it is
 * mounted at the root and opened through the store, so a click on "Edit details" that only
 * recorded a dispatch would assert that the item exists and nothing about what it opens.
 *
 * Both call shapes land here. The published rows dispatch through
 * `@mountaya/studio-react/headless`, which passes the context first; this tree's own controls
 * call the studio's own dispatch, which does not.
 */
const dispatch = vi.fn(
  async (...args: [StudioToolContext, string, unknown] | [string, unknown]) => {
    const [name, input] =
      typeof args[0] === "string" ? [args[0], args[1]] : [args[1] as string, args[2]];

    if (name === "studio.itinerary.waypoint.detailsOpen") {
      activeStore.value?.getState().setWaypointDetailsDialog(input as { waypointId: string });
    }
    if (name === "studio.itinerary.waypoint.detailsClose") {
      activeStore.value?.getState().setWaypointDetailsDialog(null);
    }

    return { ok: true as const, summary: "" };
  },
);
// Both doors answer to one spy. The published rows dispatch through
// `@mountaya/studio-react/headless`, which reaches `dispatchUnsafe` (the name-untyped door a
// package cannot avoid, since the registry augmentation that types tool names lives in this
// tree), while this list's own add control calls `dispatch`. A fake implementing one and not
// the other reports half the list's mutations as never having happened.
const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBus<StudioToolContext>;

// The granted capabilities decide which list the component renders: the editor's own
// surface grants "editor" and gets the editable list, while a read-only surface (the
// public share view) grants only the display verbs and gets the read-only one.
const ctx = {
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  viewer: viewerWith({ entitlements: ["map-overlays"] }),
} as unknown as StudioToolContext;
const readOnlyCtx = {
  capabilities: new Set<StudioCapability>(["embedding", "share"]),
} as unknown as StudioToolContext;

const ITINERARY_ID = "itin-1";
const DRAFT_ID = "wp-draft";

const persistedWaypoint = (id: string, position: number, name: string): ItineraryWaypoint => ({
  amenities: [],
  color: "#2196f3",
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "droplet",
  id,
  itinerary_id: ITINERARY_ID,
  media: null,
  mode: "point",
  name,
  position,
  properties: null,
  revision: 1,
  timing: null,
});

const makeItinerary = (waypoints: ItineraryWaypoint[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 420,
  count: { groups: 0, segments: 0, waypoints: waypoints.length },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 0,
  groups: [],
  has_unpublished_changes: false,
  id: ITINERARY_ID,
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints,
});

const seed = (
  options: {
    waypoints?: ItineraryWaypoint[];
    session?: {
      intent: "create" | "update";
      waypointId: string;
      initialColor?: string;
      initialIcon?: "map-pin" | "camping" | "droplet";
      initialName?: string;
      initialLngLat?: [number, number] | null;
    };
  } = {},
): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(makeItinerary(options.waypoints ?? []));

  if (options.session) {
    ui.getState().beginWaypointEdit({
      initialColor: options.session.initialColor ?? "#3b82f6",
      initialIcon: options.session.initialIcon ?? "map-pin",
      initialLngLat: options.session.initialLngLat ?? null,
      initialName: options.session.initialName ?? "",
      intent: options.session.intent,
      mode: "point",
      waypointId: options.session.waypointId,
    });
  }

  return ui;
};

const renderWith = (ui: UiStoreApi, toolContext: StudioToolContext = ctx) => {
  studio.value = { ctx: toolContext };
  activeStore.value = ui;

  // The bus, the context and the store, mounted the way a consumer mounts them: the published rows
  // take their bus and their context from here, so a harness supplying only the store leaves every
  // one of their verbs inert.
  //
  // The dialog is mounted BESIDE the list rather than inside it, which is the studio's own
  // arrangement: the list opens a store slot and the root renders whatever is in it, so the map and
  // the elevation profile can open the same dialog. A harness rendering the list alone would assert
  // on a list whose "Edit details" opens nothing.
  return render(
    <StudioProvider data={{ bus: bus, context: toolContext, store: ui }}>
      <MantineProvider>
        <ItineraryWaypointList />
        <WaypointDetailsModal />
      </MantineProvider>
    </StudioProvider>,
  );
};

beforeEach(() => {
  dispatch.mockClear();
});

test("an empty itinerary with no session shows the empty state, no rows, and the AddWaypointButton", () => {
  renderWith(seed());

  // With no waypoints and no create draft, the explainer empty state shows in place
  // of any row, and the add control still sits below it.
  expect(screen.getByText("No waypoints yet")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Waypoint actions" })).toBeNull();
  expect(screen.getByRole("button", { name: /add waypoint/i })).toBeTruthy();
});

test("the empty-state explainer opts out of the row hover affordance", () => {
  renderWith(seed());

  // The explainer is static copy, not a selectable row, so it sits in the section's
  // emptyRow wrapper that drops the row hover background and pointer cursor. The CSS
  // module hashes the class name, so it is matched by substring on the explainer's
  // wrapping element rather than on a row.
  const wrapper = screen.getByText("No waypoints yet").closest(".mtya-editor-list-empty");
  expect(wrapper).toBeTruthy();
});

test("an empty itinerary with an open create session shows one draft row and hides the add button", () => {
  renderWith(
    seed({
      session: { intent: "create", waypointId: DRAFT_ID },
    }),
  );

  // The create session synthesizes a draft row, so the empty-state explainer is
  // gone and the live draft row shows instead.
  expect(screen.queryByText("No waypoints yet")).toBeNull();
  // One row's 3-dot menu is present (the draft).
  expect(screen.getAllByRole("button", { name: "Waypoint actions" })).toHaveLength(1);
  // The AddWaypointButton hides while a session is armed; the session's Save/Cancel
  // is the panel footer mounted by ItineraryNavDetail, not rendered inside this list.
  expect(screen.queryByRole("button", { name: /add waypoint/i })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save waypoint" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

test("one persisted waypoint + open create session for a new id shows two rows (persisted first, draft last)", () => {
  renderWith(
    seed({
      session: { initialName: "Camp", intent: "create", waypointId: DRAFT_ID },
      waypoints: [persistedWaypoint("wp-a", 0, "Spring")],
    }),
  );

  // Two rows: the persisted "Spring" and the draft "Camp".
  expect(screen.getAllByRole("button", { name: "Waypoint actions" })).toHaveLength(2);
  expect(screen.getByText("Spring")).toBeTruthy();
  expect(screen.getByText("Camp")).toBeTruthy();
});

test("an update session keyed on the persisted waypoint shows ONE row (no draft duplicate)", () => {
  // An edit of a saved waypoint opens with its saved name, as the edit's begin seeds it.
  renderWith(
    seed({
      session: {
        initialLngLat: [6, 45],
        initialName: "Spring",
        intent: "update",
        waypointId: "wp-a",
      },
      waypoints: [persistedWaypoint("wp-a", 0, "Spring")],
    }),
  );

  expect(screen.getAllByRole("button", { name: "Waypoint actions" })).toHaveLength(1);
  expect(screen.getByText("Spring")).toBeTruthy();
});

test("an update session's row shows the draft as it stands, a rename and its undo included", () => {
  const ui = seed({
    session: {
      initialLngLat: [6, 45],
      initialName: "Spring",
      intent: "update",
      waypointId: "wp-a",
    },
    waypoints: [persistedWaypoint("wp-a", 0, "Spring")],
  });
  renderWith(ui);

  act(() => {
    const draft = ui.getState().waypointEditSession?.draft;
    if (draft) {
      ui.getState().pushWaypointDraft({ ...draft, name: "Source" });
    }
  });
  expect(screen.getByText("Source")).toBeTruthy();

  act(() => {
    ui.getState().undoWaypointDraft();
  });
  expect(screen.getByText("Spring")).toBeTruthy();
});

test("renaming a draft row dispatches editSetName (NOT rename)", () => {
  renderWith(
    seed({
      session: { intent: "create", waypointId: DRAFT_ID },
    }),
  );

  // The draft surfaces the icon-derived default until named (the default map-pin
  // glyph and no same-icon siblings → "Point #1").
  fireEvent.doubleClick(screen.getByText("Point #1"));
  const input = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Camp" } });
  fireEvent.keyDown(input, { key: "Enter" });

  // Through the studio's own dispatch, which the row's hooks send the studio's verbs through,
  // so the spy records the verb and its payload.
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.waypoint.editSetName", {
    name: "Camp",
    waypointId: DRAFT_ID,
  });

  expect(dispatch).not.toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.waypoint.rename",
    expect.anything(),
  );
});

test("an unnamed persisted waypoint reads the occurrence-aware icon default, never its id", () => {
  // Two droplet waypoints with no names: the rows read "Water #1" and "Water #2"
  // in display order, and neither row surfaces its raw id.
  renderWith(
    seed({
      waypoints: [persistedWaypoint("wp-a", 0, ""), persistedWaypoint("wp-b", 1, "")],
    }),
  );

  expect(screen.getByText("Water #1")).toBeTruthy();
  expect(screen.getByText("Water #2")).toBeTruthy();
  expect(screen.queryByText("wp-a")).toBeNull();
  expect(screen.queryByText("wp-b")).toBeNull();
});

test("a named persisted waypoint keeps its name; an unnamed sibling reads the icon default", () => {
  // The named waypoint shows its label; the unnamed droplet sibling still reads
  // its own occurrence ("Water #2") because the numbering counts every droplet in
  // display order, named or not.
  renderWith(
    seed({
      waypoints: [
        persistedWaypoint("wp-a", 0, "Mountain Spring"),
        persistedWaypoint("wp-b", 1, ""),
      ],
    }),
  );

  expect(screen.getByText("Mountain Spring")).toBeTruthy();
  expect(screen.getByText("Water #2")).toBeTruthy();
});

test("a surface with no editor capability renders the read-only list: rows, no menus, no add", () => {
  renderWith(
    seed({
      waypoints: [
        persistedWaypoint("wp-a", 0, "Mountain Spring"),
        persistedWaypoint("wp-b", 1, ""),
      ],
    }),
    readOnlyCtx,
  );

  // The same rows the editor renders, including the occurrence-aware default name on
  // the unnamed sibling, computed over exactly the rows shown...
  expect(screen.getByText("Mountain Spring")).toBeTruthy();
  expect(screen.getByText("Water #2")).toBeTruthy();

  // ...but with every mutating affordance absent: no per-row actions menu and no add
  // control. The UI offers no verb the bus would deny this surface.
  expect(screen.queryByRole("button", { name: "Waypoint actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: /add waypoint/i })).toBeNull();
});

test("a read-only waypoint row opens the place rather than moving it", async () => {
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }), readOnlyCtx);
  dispatch.mockClear();

  fireEvent.click(screen.getByText("Mountain Spring"));

  // What a click on a place means here is "show me what is there", and that is the ONE verb this
  // surface grants on a row: the details dialog opens, and the move session the editor's row
  // arms is never begun, since a read-only row has no geometry it may touch.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.waypoint.detailsOpen", {
      waypointId: "wp-a",
    }),
  );
  expect(dispatch).not.toHaveBeenCalledWith(
    readOnlyCtx,
    "studio.itinerary.waypoint.editBegin",
    expect.anything(),
  );

  // And what opens is the READ-ONLY half: what the place records, with no form and no Save, in
  // a dialog named by the place. This one records nothing, and the dialog says so.
  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });
  expect(within(dialog).getByText("No details yet")).toBeTruthy();
  expect(dialog.querySelector(".mtya-fullscreen-shell")).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
});

/**
 * renderUnder mounts the list and the dialog under a roster the host states, in which the reader
 * holds a write role (an owner, an admin or a contributor) in the organizations `writableOrgIds`
 * names: `org-1` owns the itinerary `seed` opens.
 */
const renderUnder = (writableOrgIds: readonly string[], ui: UiStoreApi) => {
  studio.value = { ctx };
  activeStore.value = ui;
  const roster: StudioOrganizations = {
    isPersonalScope: (organizationId) => organizationId == null,
    readable: { isPending: false, options: [] },
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
  };

  return render(
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>
      <StudioOrganizationsProvider organizations={roster}>
        <MantineProvider>
          <ItineraryWaypointList />
          <WaypointDetailsModal />
        </MantineProvider>
      </StudioOrganizationsProvider>
    </StudioProvider>,
  );
};

test("a member whose role reads only gets the read-only rows and the place's read-only dialog", async () => {
  renderUnder([], seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }));
  dispatch.mockClear();

  expect(screen.queryByRole("button", { name: "Waypoint actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: /add waypoint/i })).toBeNull();

  // Reading the place stays: the click opens what it records, with no form and no Save.
  fireEvent.click(screen.getByText("Mountain Spring"));
  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });
  expect(within(dialog).getByText("No details yet")).toBeTruthy();
  expect(dialog.querySelector(".mtya-fullscreen-shell")).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
});

test("a member who holds a write role in the owning organization gets the editor's rows", () => {
  renderUnder(["org-1"], seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }));

  expect(screen.getByRole("button", { name: "Waypoint actions" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /add waypoint/i })).toBeTruthy();
});

test("hovering a read-only waypoint row still emphasizes it on the map (a granted view verb)", () => {
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }), readOnlyCtx);
  dispatch.mockClear();

  // emphasis.set is a VIEW verb the read-only surface DOES grant, so the row keeps the
  // editor's hover seam: hovering focuses just this waypoint on the map...
  // The row is not `data-readonly`: a read-only row still opens the place's card, so it is a
  // click target and carries the pointer cursor. The hover seam is read off the row element
  // itself, which is the list item the name sits in.
  const row = screen.getByText("Mountain Spring").closest("div[data-map-hovered], div");
  expect(row).toBeTruthy();

  fireEvent.mouseEnter(row as HTMLElement);
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.emphasis.set", {
    id: "wp-a",
    mode: "waypoint",
  });

  // ...and leaving returns emphasis to the parent itinerary.
  fireEvent.mouseLeave(row as HTMLElement);
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.emphasis.set", {
    id: ITINERARY_ID,
    mode: "itinerary",
  });
});

test("a saved row's menu offers Edit details, above Move on map", async () => {
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));

  const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  expect(items).toEqual(["Rename", "Edit details", "Move on map", "Delete"]);
});

test("a draft row offers no Edit details, since the verb has no saved id to write against", async () => {
  // Absent rather than disabled, the same answer the row's own "Move on map" gives to the same
  // question: an in-flight create has nothing on the server to attach a place's details to.
  renderWith(seed({ session: { intent: "create", waypointId: DRAFT_ID } }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));

  const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  expect(items).not.toContain("Edit details");
});

test("a read-only surface offers no Edit details at all", () => {
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }), readOnlyCtx);

  expect(screen.queryByText("Edit details")).toBeNull();
});

test("Edit details opens the dialog on that place, naming it in the subject line", async () => {
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Edit details"));

  expect(await screen.findByText("Edit waypoint details")).toBeTruthy();
  // The subject line names the row it was opened from, so a form whose fields say nothing about
  // where they came from still says which place they belong to. More than once on screen: the
  // row behind the editor, the subject beside its title, and the live preview of what a visitor
  // will read.
  expect(screen.getAllByText("Mountain Spring").length).toBeGreaterThan(1);
});

test("an unnamed place carries its row's resolved fallback into the dialog", async () => {
  // The fallback counts an icon's occurrence among the rows SHOWN, which only the list knows:
  // a dialog that re-derived it from the waypoint alone would name a different place.
  renderWith(
    seed({ waypoints: [persistedWaypoint("wp-a", 0, ""), persistedWaypoint("wp-b", 1, "")] }),
  );

  fireEvent.click(screen.getAllByRole("button", { name: /^Waypoint actions/ })[1] as HTMLElement);
  fireEvent.click(await screen.findByText("Edit details"));

  expect(await screen.findByText("Edit waypoint details")).toBeTruthy();
  expect(screen.getAllByText("Water #2").length).toBeGreaterThan(1);
});

test("saving writes the details that moved, and only those, and closes", async () => {
  renderWith(
    seed({
      waypoints: [
        {
          ...persistedWaypoint("wp-a", 0, "Mountain Spring"),
          amenities: ["water"],
          timing: { stop_duration: 900 },
        },
      ],
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Edit details"));
  await screen.findByText("Edit waypoint details");

  dispatch.mockClear();

  // Save is live only once something has moved, and the patch names only what moved: each member
  // it names replaces its stored value whole, so one sent back unchanged would undo a
  // collaborator's change made since the dialog opened.
  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "x" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.waypoint.setDetails", {
      description: "x",
      itineraryId: ITINERARY_ID,
      waypointId: "wp-a",
    }),
  );

  await waitFor(() => expect(screen.queryByText("Edit waypoint details")).toBeNull());
});

test("cancelling throws the edits away without dispatching", async () => {
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Edit details"));
  await screen.findByText("Edit waypoint details");

  dispatch.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByText("Edit waypoint details")).toBeNull());

  // Closing is itself a verb: the dialog's open state is a store slot, so dismissing it crosses
  // the bus like everything else. What Cancel must not do is WRITE: no details, no rename, no
  // recolour, no icon.
  expect(
    dispatch.mock.calls.map((call) => (typeof call[0] === "string" ? call[0] : call[1])),
  ).toEqual(["studio.itinerary.waypoint.detailsClose"]);
});

test("a one-character name withholds Save with the reason, rather than letting it refuse", async () => {
  // An empty name means "leave it auto-named" and is allowed; a one-character one is neither
  // that nor a name, and the bus refuses it. Saying so on the footer beats letting the whole
  // save fail on it.
  renderWith(seed({ waypoints: [persistedWaypoint("wp-a", 0, "Mountain Spring")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Edit details"));
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "M" } });

  dispatch.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  expect(dispatch).not.toHaveBeenCalled();
});

/**
 * Has the fake bus refuse one verb with the given code, and answer every other as before, until
 * the case ends.
 */
const refuseVerb = (verb: string, code: "collab-locked" | "edit-in-progress"): void => {
  const answer = dispatch.getMockImplementation();
  dispatch.mockImplementation(async (...args) =>
    args[0] === verb || args[1] === verb
      ? ({ code, error: "refused", ok: false } as never)
      : ((await answer?.(...args)) as never),
  );
  onTestFinished(() => {
    if (answer !== undefined) {
      dispatch.mockImplementation(answer);
    }
  });
};

test("a rename a peer's lock refuses raises the save's sentence and the reason on the shared alert", async () => {
  // Every refusal of a row's verb is said, worded by the verb: a rename the bus refuses is not
  // dropped because it is not the one-edit refusal.
  refuseVerb("studio.itinerary.waypoint.rename", "collab-locked");
  renderWith(seed({ waypoints: [persistedWaypoint("wp-1", 0, "Col")] }));

  fireEvent.doubleClick(screen.getByText("Col"));
  const input = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Col du Mont" } });
  fireEvent.keyDown(input, { key: "Enter" });

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
      level: "error",
      message: "This waypoint could not be saved. Someone else is editing this right now.",
    }),
  );
});

test("a move a peer's lock refuses raises the move's sentence and the reason on the shared alert", async () => {
  refuseVerb("studio.itinerary.waypoint.editBegin", "collab-locked");
  renderWith(seed({ waypoints: [persistedWaypoint("wp-1", 0, "Col")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Move on map"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
      level: "error",
      message: "This waypoint could not be moved. Someone else is editing this right now.",
    }),
  );
});

test("a move the one-edit rule refuses says so as information, with no verb sentence", async () => {
  refuseVerb("studio.itinerary.waypoint.editBegin", "edit-in-progress");
  renderWith(seed({ waypoints: [persistedWaypoint("wp-1", 0, "Col")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Move on map"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
      level: "info",
      message: "Finish or cancel your current edit first.",
    }),
  );
});

test("a delete a peer's lock refuses raises the delete's sentence and the reason on the shared alert", async () => {
  refuseVerb("studio.itinerary.waypoint.remove", "collab-locked");
  renderWith(seed({ waypoints: [persistedWaypoint("wp-1", 0, "Col")] }));

  fireEvent.click(screen.getByRole("button", { name: /^Waypoint actions/ }));
  fireEvent.click(await screen.findByText("Delete"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
      level: "error",
      message: "This waypoint could not be deleted. Someone else is editing this right now.",
    }),
  );
});
