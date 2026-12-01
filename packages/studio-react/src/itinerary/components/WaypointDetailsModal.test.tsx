// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWaypoint, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The colour picker is code-split and pulls in Mantine's colour-field widgets. Stubbed so the
// appearance section mounts without driving those internals: what is asserted here is which
// verb a chosen colour dispatches, not how the wheel works.
vi.mock("../../segments/components/SegmentColorPicker.js", () => ({
  SegmentColorPicker: ({ onChangeEnd }: { onChangeEnd: (color: string) => void }) => (
    <button onClick={() => onChangeEnd("#228be6")} type="button">
      pick blue
    </button>
  ),
}));

// The grant each case renders under. A hoisted holder rather than a closure over the render,
// because a module mock is evaluated before any test body runs.
const studio = vi.hoisted(() => ({
  value: undefined as { ctx: StudioToolContext } | undefined,
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  useCapability: (capability: string) =>
    studio.value?.ctx.capabilities.has(capability as StudioCapability) ?? false,
}));

const { WaypointDetailsModal } = await import("./WaypointDetailsModal.js");

afterEach(cleanup);

// The identity section's autosize Textarea reads document.fonts.addEventListener at mount and
// happy-dom omits the FontFaceSet API. Installed at module scope rather than in a hook, because
// the unmount cleanup reads it too: a delete-in-afterEach runs before testing-library's cleanup
// and re-throws.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

// The full-screen header's SegmentedControl draws a FloatingIndicator, which reads
// ResizeObserver at mount. happy-dom provides none.
class ResizeObserverStub {
  disconnect() {}
  observe() {}
  unobserve() {}
}

beforeEach(() => {
  dispatch.mockClear();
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
 * The verbs each case dispatched, in order, whichever door they went through, leaving out the
 * dialog's reports of what it holds unsaved, which a keystroke may send and no case here is about.
 */
const verbs = (): string[] =>
  dispatch.mock.calls
    .map((call) => (typeof call[0] === "string" ? call[0] : (call[1] as string)))
    .filter((name) => name !== "studio.edit.formUnsaved.set");

/** The payload of the one call to `name`, for a case asserting what a verb carried. */
const payloadOf = (name: string): unknown =>
  dispatch.mock.calls
    .filter((call) => (typeof call[0] === "string" ? call[0] : call[1]) === name)
    .map((call) => (typeof call[0] === "string" ? call[1] : call[2]))[0];

const dispatch = vi.fn(
  async (...args: [StudioToolContext, string, unknown] | [string, unknown]) => ({
    ok: true as const,
    summary: `${args.length}`,
  }),
);

const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBus<StudioToolContext>;

const editorCtx = {
  capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding", "share"]),
} as unknown as StudioToolContext;
const viewerCtx = {
  capabilities: new Set<StudioCapability>(["embedding"]),
} as unknown as StudioToolContext;

const ITINERARY_ID = "itin-1";

const waypoint = (over: Partial<ItineraryWaypoint> = {}): ItineraryWaypoint => ({
  amenities: [],
  color: "#2196f3",
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "droplet",
  id: "wp-a",
  itinerary_id: ITINERARY_ID,
  media: null,
  mode: "point",
  name: "Mountain Spring",
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
  ...over,
});

const itinerary = (waypoints: ItineraryWaypoint[]): ItineraryWithDetails =>
  ({
    activity_id: "activity-1",
    ascent: 0,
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
  }) as ItineraryWithDetails;

/**
 * Mounts the dialog the way the studio root does: open on a place, over the store. `ahead` are
 * the places the itinerary lists before it.
 */
const open = (
  place: ItineraryWaypoint,
  ctx: StudioToolContext = editorCtx,
  ahead: ItineraryWaypoint[] = [],
): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary([...ahead, place]));
  ui.getState().setWaypointDetailsDialog({ waypointId: place.id });
  studio.value = { ctx };

  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>
      <MantineProvider>
        <WaypointDetailsModal />
      </MantineProvider>
    </StudioProvider>,
  );

  return ui;
};

test("the dialog renders nothing when the slot is empty", () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary([waypoint()]));
  studio.value = { ctx: editorCtx };

  render(
    <StudioProvider data={{ bus: bus, context: editorCtx, store: ui }}>
      <MantineProvider>
        <WaypointDetailsModal />
      </MantineProvider>
    </StudioProvider>,
  );

  expect(screen.queryByText("Edit waypoint details")).toBeNull();
});

test("a place deleted underneath the open dialog closes it rather than showing a stale copy", async () => {
  const ui = open(waypoint());
  expect(await screen.findByText("Edit waypoint details")).toBeTruthy();

  // The dialog resolves its subject out of the itinerary on every render, so a place that is no
  // longer there resolves to nothing. A dialog that had captured the record at the click would
  // go on offering a Save against a waypoint the server does not have.
  ui.getState().setActiveItinerary(itinerary([]));

  await waitFor(() => expect(screen.queryByText("Edit waypoint details")).toBeNull());
});

test("a place gone from under the dialog closes the slot that names it", async () => {
  const ui = open(waypoint());
  expect(await screen.findByText("Edit waypoint details")).toBeTruthy();

  // Left naming a place that resolves to nothing, the slot would open the dialog again, with
  // no click, the moment an itinerary that holds the id is opened.
  ui.getState().setActiveItinerary(itinerary([]));

  await waitFor(() => expect(verbs()).toEqual(["studio.itinerary.waypoint.detailsClose"]));
});

test("renaming from the dialog dispatches the rename alone", async () => {
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "The spring" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  // Only the verbs whose value actually MOVED: the icon, the colour and the details were not
  // touched here, so none is written. A dialog that fired all four every time would cost four
  // requests to change a phone number.
  await waitFor(() =>
    expect(verbs()).toEqual([
      "studio.itinerary.waypoint.rename",
      "studio.itinerary.waypoint.detailsClose",
    ]),
  );
  expect(payloadOf("studio.itinerary.waypoint.rename")).toEqual({
    itineraryId: ITINERARY_ID,
    name: "The spring",
    waypointId: "wp-a",
  });
});

test("an untouched place cannot be saved at all, so opening and closing writes nothing", async () => {
  // The same rule every settings card in the application keeps: Save is live only once something
  // has MOVED. The details tool replaces each named field wholesale, so a save with nothing
  // changed writes the place's own values back over themselves: a request whose best outcome is
  // that nothing happened.
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  const save = screen.getByRole("button", { name: "Save changes" });

  expect(save.hasAttribute("disabled")).toBe(true);

  fireEvent.click(save);

  expect(verbs()).toEqual([]);
});

test("a change anywhere makes Save live, and only the details go out", async () => {
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Piped spring." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  // The identity verbs stay behind: the name, icon and colour did not move, so the only write is
  // the details patch.
  await waitFor(() =>
    expect(verbs()).toEqual([
      "studio.itinerary.waypoint.setDetails",
      "studio.itinerary.waypoint.detailsClose",
    ]),
  );
});

test("a one-character name withholds Save with the reason rather than letting the bus refuse it", async () => {
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  // The bus re-applies the same two-character floor, and its refusal reads to the author as a
  // failed save of everything else in the form.
  expect(verbs()).toEqual([]);
  expect(screen.getAllByText("A name needs at least two characters.").length).toBeGreaterThan(0);
});

test("the dialog clears a saved point's name: the emptied field is a change, and its save sends the clear", async () => {
  // A point saved under a name goes back to its automatic one. The placeholder shows the name
  // the list will read, and the rename carries null, which is how the verb clears a name.
  open(waypoint({ name: "Mountain Spring" }));
  await screen.findByText("Edit waypoint details");

  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(field, { target: { value: "" } });

  expect(field.getAttribute("placeholder")).toBe("Water #1");
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save.hasAttribute("disabled")).toBe(false);

  fireEvent.click(save);

  await waitFor(() =>
    expect(verbs()).toEqual([
      "studio.itinerary.waypoint.rename",
      "studio.itinerary.waypoint.detailsClose",
    ]),
  );
  expect(payloadOf("studio.itinerary.waypoint.rename")).toEqual({
    itineraryId: ITINERARY_ID,
    name: null,
    waypointId: "wp-a",
  });
});

test("an emptied name beside a changed glyph shows the name the save leaves", async () => {
  // The save sends the glyph and the clear, so the list then reads the new glyph's automatic
  // name. A placeholder read off the saved glyph would show a name the place never takes.
  open(waypoint({ name: "Mountain Spring" }));
  await screen.findByText("Edit waypoint details");

  fireEvent.click(screen.getByRole("tab", { name: "General" }));
  fireEvent.click(await screen.findByRole("button", { name: "Campsite" }));

  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(field, { target: { value: "" } });

  expect(field.getAttribute("placeholder")).toBe("Campsite #1");

  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(verbs()).toContain("studio.itinerary.waypoint.detailsClose"));
  expect(payloadOf("studio.itinerary.waypoint.setIcon")).toMatchObject({ icon: "camping" });
  expect(payloadOf("studio.itinerary.waypoint.rename")).toMatchObject({ name: null });
});

test("an unnamed place whose glyph changes is numbered among the places that carry the new glyph", async () => {
  // A campsite stands ahead of the open place, so the open place is the second one once its
  // glyph is the campsite's. Under its saved glyph it is the first water point.
  open(waypoint({ name: null }), editorCtx, [
    waypoint({ icon: "camping", id: "wp-ahead", name: null }),
  ]);
  await screen.findByText("Edit waypoint details");

  const field = screen.getByRole("textbox", { name: "Name" });
  expect(field.getAttribute("placeholder")).toBe("Water #1");

  fireEvent.click(screen.getByRole("tab", { name: "General" }));
  fireEvent.click(await screen.findByRole("button", { name: "Campsite" }));

  expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("placeholder")).toBe(
    "Campsite #2",
  );
});

test("a point of interest keeps its own name under an emptied field, whatever glyph the form holds", async () => {
  open(waypoint({ mode: "poi", name: "Mountain Spring" }));
  await screen.findByText("Edit waypoint details");

  fireEvent.click(screen.getByRole("tab", { name: "General" }));
  fireEvent.click(await screen.findByRole("button", { name: "Campsite" }));

  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(field, { target: { value: "" } });

  expect(field.getAttribute("placeholder")).toBe("Mountain Spring");
});

test("an emptied name on a point of interest is no change, so it is not offered as one", async () => {
  // A point of interest is never unnamed, so an emptied field keeps its name: the placeholder is
  // the name the list goes on showing. Offered as a change, the save would run, close and write
  // nothing of it.
  open(waypoint({ mode: "poi", name: "Mountain Spring" }));
  await screen.findByText("Edit waypoint details");

  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(field, { target: { value: "" } });

  expect(field.getAttribute("placeholder")).toBe("Mountain Spring");
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save.hasAttribute("disabled")).toBe(true);

  fireEvent.click(save);

  expect(verbs()).toEqual([]);
});

test("an emptied name on a point of interest beside a real change sends the change and no rename", async () => {
  open(waypoint({ mode: "poi", name: "Mountain Spring" }));
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Piped spring." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(verbs()).toEqual([
      "studio.itinerary.waypoint.setDetails",
      "studio.itinerary.waypoint.detailsClose",
    ]),
  );
});

test("a place with no name shows the name the list gives it in an empty field", async () => {
  open(waypoint({ name: null }));
  await screen.findByText("Edit waypoint details");

  expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("placeholder")).toBe(
    "Water #1",
  );
});

test("a phone number the contract refuses withholds Save with the field's reason, and nothing is written", async () => {
  // The bus refuses the details for it, and the name, the icon and the colour are written by
  // verbs of their own ahead of the details: a save let through would leave the place half saved.
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "The spring" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Contact" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "abc" } });

  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save.hasAttribute("disabled")).toBe(true);

  fireEvent.click(save);

  expect(verbs()).toEqual([]);
  expect(screen.getAllByText("Use digits, spaces and + - . ( ) /").length).toBeGreaterThan(0);
});

test("a corrected phone number gives Save back", async () => {
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  fireEvent.click(screen.getByRole("tab", { name: "Contact" }));
  const phone = screen.getByRole("textbox", { name: "Phone" });
  fireEvent.change(phone, { target: { value: "abc" } });
  fireEvent.change(phone, { target: { value: "+33 4 50 00 00 00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(verbs()).toContain("studio.itinerary.waypoint.setDetails"));
});

test("the appearance section writes the icon and the colour, and only on Save", async () => {
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  // The section the workbench opens on holds the mark, and pressing its row again leaves it
  // open: every section is reachable without scrolling and without closing anything.
  fireEvent.click(screen.getByRole("tab", { name: "General" }));

  // The icon grid sits on the page; the colour picker opens from the swatch that shows the
  // current value, which is what keeps a full colour wheel out of a settings card.
  fireEvent.click(await screen.findByRole("button", { name: "Campsite" }));
  fireEvent.click(screen.getByRole("button", { name: /#/ }));
  fireEvent.click(await screen.findByText("pick blue"));

  // Nothing has been written yet: the mark is part of the form's draft, which is what makes
  // Cancel mean the same thing for the icon as it does for the opening hours.
  expect(verbs()).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(verbs()).toEqual([
      "studio.itinerary.waypoint.setIcon",
      "studio.itinerary.waypoint.recolor",
      "studio.itinerary.waypoint.detailsClose",
    ]),
  );
  expect(payloadOf("studio.itinerary.waypoint.setIcon")).toEqual({
    icon: "camping",
    itineraryId: ITINERARY_ID,
    waypointId: "wp-a",
  });
});

test("the description reaches the details patch, the first surface ever to write it", async () => {
  open(waypoint());
  await screen.findByText("Edit waypoint details");

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Piped spring, runs all summer." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(payloadOf("studio.itinerary.waypoint.setDetails")).toMatchObject({
      description: "Piped spring, runs all summer.",
    }),
  );
});

/** What an element is described by: the text of every node its `aria-describedby` names. */
const descriptionOf = (element: HTMLElement): string =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

/** The sections the read-only dialog lists, by name, in the order it lists them. */
const listedSections = (): string[] =>
  screen
    .queryAllByRole("tab")
    .map((tab) => tab.querySelector(".mtya-section-nav-label")?.textContent ?? "");

test("a viewer gets the waypoint as its facts: no form, no Save, and no footer to choose from", async () => {
  open(
    waypoint({
      amenities: ["water", "toilets"],
      contact: { opening_hours: "Jun–Sep", phone: "+33123456789" },
      description: "Piped spring, runs all summer.",
      timing: { stop_duration: 900 },
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  // The dialog is named by the waypoint a reader clicked, and the line under the name is what
  // its author wrote about it.
  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });
  const inDialog = within(dialog);

  expect(inDialog.getByText("Piped spring, runs all summer.")).toBeTruthy();
  expect(inDialog.getByText("Water")).toBeTruthy();
  expect(inDialog.getByText("Toilets")).toBeTruthy();
  expect(inDialog.getByText("Jun–Sep")).toBeTruthy();
  // The stop is spelled as every duration of the family is.
  expect(inDialog.getByText("15m")).toBeTruthy();
  // A phone is an ACTION on a dialog read from a phone, and it opens no new tab.
  const phone = inDialog.getByRole("link", { name: "+33123456789" });
  expect(phone.getAttribute("href")).toBe("tel:+33123456789");
  expect(phone.getAttribute("target")).toBeNull();

  // And nothing that writes or decides: no form fields, no Save, and the close button as the
  // one dismissal, since a dialog with nothing to do ends on its content.
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  expect(
    inDialog.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Close"]);
});

test("a viewer's dialog lists the sections that hold something, in the editor's order and under its names", async () => {
  // A reader has nothing to fill in, so a section that opens on nothing is not listed. What
  // identifies the waypoint is the header's, so the editor's first section has no row here.
  open(
    waypoint({
      amenities: ["water", "toilets"],
      contact: { opening_hours: "Jun–Sep", phone: "+33123456789" },
      properties: [{ format: "text", key: "bib-check", label: "Bib check", value: "Mandatory" }],
      timing: { stop_duration: 900 },
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  await screen.findByRole("dialog", { name: "Mountain Spring" });

  const list = screen.getByRole("tablist", { name: "Waypoint sections" });

  expect(list.getAttribute("aria-orientation")).toBe("vertical");
  expect(listedSections()).toEqual(["Services", "Timing", "Contact", "Custom fields"]);
  // Each row counts what its section holds, after its name.
  expect(screen.getAllByRole("tab").map(descriptionOf)).toEqual([
    "2 items",
    "1 item",
    "2 items",
    "1 item",
  ]);
});

test("a viewer's dialog opens on its first section, and a row opens its own", async () => {
  open(
    waypoint({
      amenities: ["water"],
      contact: { phone: "+33123456789" },
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  await screen.findByRole("dialog", { name: "Mountain Spring" });

  const services = screen.getByRole("tabpanel", { name: "Services" });
  const contact = screen.getByRole("tabpanel", { name: "Contact" });

  expect(screen.getByRole("tab", { name: "Services" }).getAttribute("aria-selected")).toBe("true");
  expect(services.hasAttribute("data-active")).toBe(true);
  expect(contact.hasAttribute("data-active")).toBe(false);
  // A row names the panel it opens, which is drawn here and not by the tabs.
  expect(screen.getByRole("tab", { name: "Contact" }).getAttribute("aria-controls")).toBe(
    contact.id,
  );

  // The open panel is a stop of its own, since it scrolls and may hold nothing to focus.
  expect(services.getAttribute("tabindex")).toBe("0");
  expect(contact.hasAttribute("tabindex")).toBe(false);

  fireEvent.click(screen.getByRole("tab", { name: "Contact" }));

  expect(screen.getByRole("tab", { name: "Contact" }).getAttribute("aria-selected")).toBe("true");
  expect(contact.hasAttribute("data-active")).toBe(true);
  expect(services.hasAttribute("data-active")).toBe(false);
  expect(contact.getAttribute("tabindex")).toBe("0");
});

test("every section stays in the dialog under its own heading, for a dialog too narrow to list them", async () => {
  // In a narrow dialog the list is not drawn and the sections stand one under the other, which
  // is the stylesheet's to arrange. What it arranges is all there: each section, headed.
  open(
    waypoint({
      amenities: ["water"],
      contact: { phone: "+33123456789" },
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  expect(
    [...dialog.querySelectorAll(".mtya-wp-view-panel")].map(
      (section) => section.firstElementChild?.textContent,
    ),
  ).toEqual(["Services", "Contact"]);
  expect(within(dialog).getByText("Water")).toBeTruthy();
  expect(within(dialog).getByRole("link", { name: "+33123456789" })).toBeTruthy();
});

test("a waypoint with one section shows it with no list beside it", async () => {
  open(waypoint({ amenities: ["water", "toilets"] } as Partial<ItineraryWaypoint>), viewerCtx);

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  expect(screen.queryByRole("tablist")).toBeNull();
  expect(screen.queryByRole("tabpanel")).toBeNull();
  // The section is named by the heading it opens on.
  expect(within(dialog).getByRole("region", { name: "Services" })).toBeTruthy();
  expect(within(dialog).getByText("Toilets")).toBeTruthy();
});

test("a viewer's dialog on a waypoint that records nothing says so, in a reader's words", async () => {
  open(waypoint(), viewerCtx);

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  // Rather than a row of empty headings, which is what a disabled form would show, and rather
  // than the author's own prompt to fill the fields in.
  expect(within(dialog).getByText("No details yet")).toBeTruthy();
  expect(
    within(dialog).getByText(
      "This waypoint has no services, timing, contact details, photos or custom fields yet.",
    ),
  ).toBeTruthy();
  expect(screen.queryByRole("tablist")).toBeNull();
});

test("a described-nowhere waypoint gets a summary of what it records instead of a blank line", async () => {
  // The common case: a place captured from a POI carries services, hours and a stop, and no
  // author ever typed a sentence about it. The sentence is `waypointHeadline`'s, the rule the
  // published card states its headline with.
  open(
    waypoint({
      amenities: ["water", "toilets"],
      contact: { opening_hours: "Jun–Sep" },
      description: null,
      timing: { stop_duration: 900 },
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  expect(within(dialog).getByText("Services · Open Jun–Sep")).toBeTruthy();
});

test("the header keeps its second line on a waypoint that records nothing: what kind of point it is", async () => {
  // A header that dropped the line would move everything under it from one waypoint to the next.
  open(waypoint({ mode: "point" }), viewerCtx);

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  expect(within(dialog).getByText("Custom point")).toBeTruthy();
});

test("a point of interest that records nothing is called one", async () => {
  open(waypoint({ mode: "poi" }), viewerCtx);

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  expect(within(dialog).getByText("Point of interest")).toBeTruthy();
});

test("a viewer's dialog links no address a browser would EXECUTE", async () => {
  // The dialog is the surface an anonymous embed visitor meets, and every one of these values is
  // somebody else's free text. The server refuses these on write; this is the read side, for a
  // value another writer stored.
  open(
    waypoint({
      contact: { website: "javascript:alert(1)" },
      media: {
        links: [{ label: "Tracker", url: "javascript:alert(2)" }],
        photos: null,
      },
      properties: [
        { format: "url", key: "booking", label: "Booking", value: "javascript:alert(3)" },
      ],
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  expect(screen.queryByRole("link")).toBeNull();

  // The values are still shown: dropping one would hide that the author put something there.
  // They are simply not something to tap.
  expect(within(dialog).getByText("javascript:alert(1)")).toBeTruthy();
  expect(within(dialog).getByText("Tracker")).toBeTruthy();
  expect(within(dialog).getByText("javascript:alert(3)")).toBeTruthy();
});

test("a viewer's dialog anchors an ordinary web address, in a new tab, and says so", async () => {
  // The positive control for the case above: without it, a rule that refused EVERY address
  // would pass it.
  open(
    waypoint({
      contact: { website: "https://refuge.test/" },
      media: { links: [{ label: "Tracker", url: "https://tracker.test" }], photos: null },
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  await screen.findByRole("dialog", { name: "Mountain Spring" });

  const tracker = screen.getByRole("link", { name: "Tracker (opens in a new tab)" });
  expect(tracker.getAttribute("href")).toBe("https://tracker.test");
  expect(tracker.getAttribute("target")).toBe("_blank");
  expect(tracker.getAttribute("rel")).toBe("noopener noreferrer");

  // A web address is shown without its scheme and its closing slash, and led to whole.
  const website = screen.getByRole("link", { name: "refuge.test (opens in a new tab)" });
  expect(website.getAttribute("href")).toBe("https://refuge.test/");
});

test("the read-only dialog shows the waypoint's name once, as its own title", async () => {
  open(waypoint({ description: "Piped spring." }), viewerCtx);

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });
  const headings = within(dialog).getAllByRole("heading", { name: "Mountain Spring" });

  // The dialog's title is the name a reader sees, and nothing under it repeats it.
  expect(headings).toHaveLength(1);
  expect(headings[0]?.tagName).toBe("H2");
  expect(
    headings[0]?.closest('[class*="VisuallyHidden"], [class*="visuallyHidden"]') ?? null,
  ).toBeNull();
  expect(within(dialog).getAllByText("Mountain Spring")).toHaveLength(1);
});

test("the read-only dialog's header wears the waypoint's own mark, in the waypoint's own colour", async () => {
  open(waypoint({ color: "#e8590c", description: "Piped spring." }), viewerCtx);

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });

  const accent = dialog.querySelector(".mantine-ThemeIcon-root");
  expect(accent?.getAttribute("style")).toContain("#e8590c");
  expect(accent?.querySelector("svg")).not.toBeNull();
});

test("the editor opens full-screen, with Save pinned in reach rather than below six sections", async () => {
  open(waypoint());

  // The shell, not the centred dialog: `fullScreen` is what the Modal renders as a data
  // attribute, and it is the whole reason the footer can be pinned at all.
  const dialog = await screen.findByRole("dialog");

  expect(dialog.querySelector(".mtya-fullscreen-shell")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
});

test("the read-only dialog loads only a photo whose address an image source may take", () => {
  // An embed visitor meets this dialog. A photo's address reaches an image source, so it is held
  // to the rule a link's is, read past the white space around it.
  open(
    waypoint({
      media: {
        links: [],
        photos: [{ url: "javascript:alert(1)" }, { url: " https://x.example/a.jpg" }],
      } as ItineraryWaypoint["media"],
    }),
    viewerCtx,
  );

  const images = document.querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0]?.getAttribute("src")).toBe("https://x.example/a.jpg");
});

test("a photo opens whole in a new tab, named by its caption or by its place in the list", () => {
  open(
    waypoint({
      media: {
        links: [],
        photos: [
          { caption: "The terrace at sunrise.", url: "https://x.example/a.jpg" },
          { url: "https://x.example/b.jpg" },
        ],
      } as ItineraryWaypoint["media"],
    }),
    viewerCtx,
  );

  const first = screen.getByRole("link", { name: "The terrace at sunrise." });
  const second = screen.getByRole("link", { name: "Open photo 2" });

  expect(first.getAttribute("href")).toBe("https://x.example/a.jpg");
  expect(first.getAttribute("target")).toBe("_blank");
  expect(second.getAttribute("href")).toBe("https://x.example/b.jpg");
  // The caption is written under its picture, for a reader who sees it.
  expect(document.querySelector("figcaption")?.textContent).toBe("The terrace at sunrise.");
});

test("the read-only dialog links an address read past its white space, and keeps two alike apart", () => {
  open(
    waypoint({
      media: {
        links: [
          { label: "Topo", url: " https://refuge.example/topo " },
          { label: "Topo again", url: " https://refuge.example/topo " },
        ],
        photos: [],
      } as ItineraryWaypoint["media"],
    }),
    viewerCtx,
  );

  const anchors = screen.getAllByRole("link");
  expect(anchors.map((anchor) => anchor.getAttribute("href"))).toEqual([
    "https://refuge.example/topo",
    "https://refuge.example/topo",
  ]);
});

test("a custom field is read by its label, written by its format, and linked only as a web address", async () => {
  open(
    waypoint({
      properties: [
        { format: "text", key: "bib-check", label: "Bib check", value: "Mandatory" },
        { format: "distance", key: "detour", label: "Detour", value: "350" },
        { format: "url", key: "menu", label: "Menu", value: "https://refuge.test/menu" },
      ],
    } as Partial<ItineraryWaypoint>),
    viewerCtx,
  );

  const dialog = await screen.findByRole("dialog", { name: "Mountain Spring" });
  const terms = [...dialog.querySelectorAll("dt")].map((term) => term.textContent);

  expect(terms).toEqual(["Bib check", "Detour", "Menu"]);
  expect(within(dialog).getByText("Mandatory")).toBeTruthy();
  expect(within(dialog).getByText("0.4 km")).toBeTruthy();
  expect(
    within(dialog)
      .getByRole("link", { name: "refuge.test/menu (opens in a new tab)" })
      .getAttribute("href"),
  ).toBe("https://refuge.test/menu");
});
