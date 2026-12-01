// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DetachedWindowAPI } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWaypoint, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type ToolBus,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The colour picker is code-split and pulls in Mantine's colour-field widgets. Nothing here is
// about the wheel, and mounting it would put a lazy boundary in the middle of every case.
vi.mock("../../segments/components/SegmentColorPicker.js", () => ({
  SegmentColorPicker: () => null,
}));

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

const { WaypointWorkbench } = await import("./WaypointWorkbench.js");

afterEach(cleanup);

// The identity section's autosize Textarea reads document.fonts.addEventListener at mount and
// happy-dom omits the FontFaceSet API. Installed at module scope rather than in a hook, because
// the unmount cleanup reads it too: a delete-in-afterEach runs before testing-library's cleanup
// and re-throws.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

/**
 * The window the workbench is designed for.
 *
 * Three columns need the room for three: the rail stands beside the stage from `md` and the
 * summary from `lg`, and happy-dom opens at 1024 (between the two). Widening here is the honest
 * fix: this is a desktop surface.
 */
const DESKTOP_WIDTH = 1600;

/**
 * The viewport control happy-dom hangs off the window, typed.
 *
 * `window` is the DOM lib's, which knows nothing about the environment implementing it, and the
 * alternative to naming the type is a cast to `any`, which this tree does not write.
 */
const viewport = (): DetachedWindowAPI =>
  (window as unknown as { readonly happyDOM: DetachedWindowAPI }).happyDOM;

/** The autosize textarea and the pickers read ResizeObserver at mount, which happy-dom omits. */
class ResizeObserverStub {
  disconnect() {}
  observe() {}
  unobserve() {}
}

const dispatch = vi.fn(
  async (...args: [StudioToolContext, string, unknown] | [string, unknown]) => ({
    ok: true as const,
    summary: `${args.length}`,
  }),
);

beforeEach(() => {
  dispatch.mockReset();
  dispatch.mockImplementation(async (...args) => ({
    ok: true as const,
    summary: `${args.length}`,
  }));
  viewport().setViewport({ width: DESKTOP_WIDTH });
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

/** The verbs a case dispatched, in order, whichever door they went through. */
/**
 * The verbs dispatched, in order, leaving out the form's reports of what it holds unsaved, which
 * every keystroke may send and no case here is about.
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

const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBus<StudioToolContext>;

const editorCtx = {
  capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding", "share"]),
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

/**
 * The itinerary this file is about: three places, and only the middle one describes itself.
 *
 * That is the shape the workbench exists for. An itinerary arrives from the map with many
 * points on it, most of them carrying nothing but an icon, and the job is filling them in one
 * sitting, so a fixture where every place is complete would exercise none of it.
 */
const PLACES: readonly ItineraryWaypoint[] = [
  waypoint({ id: "wp-a", name: "Trailhead", position: 0 }),
  waypoint({
    amenities: ["water", "toilets"],
    id: "wp-b",
    name: "Refuge",
    position: 1,
    timing: { stop_duration: 900 } as ItineraryWaypoint["timing"],
  }),
  waypoint({ id: "wp-c", name: "Summit", position: 2 }),
];

const itinerary = (waypoints: readonly ItineraryWaypoint[]): ItineraryWithDetails =>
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
    waypoints: [...waypoints],
  }) as ItineraryWithDetails;

/** What a case hands the mount: the name an emptied field reads, and what closing calls. */
interface OpenOptions {
  readonly autoName?: string | undefined;
  readonly onClose?: (() => void) | undefined;
}

/**
 * Mounts the workbench over an itinerary, open on one of its places. `autoName` is the name the
 * place reads with its name field empty, and the place's own where a case states none.
 */
const open = (
  index: number,
  places: readonly ItineraryWaypoint[] = PLACES,
  { autoName, onClose = () => undefined }: OpenOptions = {},
) => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary(places));
  studio.value = { ctx: editorCtx };

  const place = places[index] as ItineraryWaypoint;

  render(
    <StudioProvider data={{ bus: bus, context: editorCtx, store: ui }}>
      <MantineProvider>
        <WaypointWorkbench
          autoNameOf={() => autoName ?? place.name ?? ""}
          itineraryId={ITINERARY_ID}
          onClose={onClose}
          waypoint={place}
        />
      </MantineProvider>
    </StudioProvider>,
  );
};

/** The line that heads the rail: the waypoint the editor is open on, and the way to another. */
const switcher = () => screen.getByRole("button", { name: "Switch waypoint" });

/** What an element is described by: the text of every node its `aria-describedby` names. */
const descriptionOf = (element: HTMLElement): string =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

/**
 * Presses Escape where the focus is, as a keyboard does. A dialog reads the key off the window
 * as it passes, and asks its target whether another surface has claimed it.
 */
const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

/** A section's row of the rail, by the section's name. */
const row = (name: string) => screen.getByRole("tab", { name });

/** Opens a section and returns nothing: every case that needs one starts this way. */
const tab = (name: string) => fireEvent.click(row(name));

/** The open section: the panel its row names. */
const panel = (name: string) => screen.getByRole("tabpanel", { name });

test("the rail opens on the waypoint being edited, and says where it stands among the itinerary's", () => {
  // The line that heads the rail is the organization switcher of the account pages, for a
  // waypoint: named for what it does, and described by what it is open on.
  open(1);

  expect(within(switcher()).getByText("Refuge")).toBeTruthy();
  expect(descriptionOf(switcher())).toBe("Refuge Waypoint 2 of 3");
});

test("the switcher lists every waypoint on the itinerary, not only the one being edited", async () => {
  // The batch half of the layout, and the reason it exists: the work is many places, so the
  // editor says which one you are on and lists the rest rather than making the author close the
  // dialog to find out.
  open(0);

  fireEvent.click(switcher());

  const rows = await screen.findAllByRole("menuitem");

  expect(rows.map((entry) => entry.querySelector("p")?.textContent)).toEqual([
    "Trailhead",
    "Refuge",
    "Summit",
  ]);
  // The open one is marked as the current one, and no other is.
  expect(rows.map((entry) => entry.getAttribute("aria-current"))).toEqual(["true", null, null]);
});

test("a row of the list states what its waypoint RECORDS, so the work left is legible without opening one", async () => {
  // The same sentence `<WaypointCard>` states in its header, through the same published rule, which
  // is what makes the list a reading of the work rather than a second opinion about it. The
  // service CATEGORY rather than the service names: the card repeats those as badges, and a row
  // has the room for the question a reader is asking (is this one equipped, and when can I use
  // it) rather than for the answer's inventory.
  open(0);

  fireEvent.click(switcher());

  const rows = await screen.findAllByRole("menuitem");
  const lines = rows.map((entry) => entry.querySelectorAll("p")[1]?.textContent);

  // A place that records nothing says so, rather than leaving a blank line under its name.
  expect(lines).toEqual(["Nothing recorded yet", "Services · 15m stop", "Nothing recorded yet"]);
});

test("moving between waypoints is the rail's job, and the footer offers no second way", () => {
  // One gesture, one control. A "save and next" beside Save would put two ways to leave a place
  // on screen at once and make the primary ambiguous.
  open(0);

  expect(screen.getAllByRole("button").map((button) => button.textContent)).not.toContain(
    "Next place",
  );
});

test("choosing another waypoint opens it rather than editing two at once", async () => {
  open(0);

  fireEvent.click(switcher());
  fireEvent.click(await screen.findByRole("menuitem", { name: /Summit/ }));

  expect(verbs()).toEqual(["studio.itinerary.waypoint.detailsOpen"]);
  expect(payloadOf("studio.itinerary.waypoint.detailsOpen")).toEqual({ waypointId: "wp-c" });
});

test("choosing the waypoint already open opens nothing", async () => {
  open(0);

  fireEvent.click(switcher());
  fireEvent.click(await screen.findByRole("menuitem", { name: /Trailhead/ }));

  expect(verbs()).toEqual([]);
});

test("an unsaved edit holds the switcher, and says why where the refused control is", () => {
  // The alternatives are all worse: silently discarding the edit, silently saving it, or holding
  // many drafts in memory and reconciling them against a collaborator's writes.
  open(0);

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });

  expect((switcher() as HTMLButtonElement).disabled).toBe(true);
  expect(descriptionOf(switcher())).toBe("Trailhead Save or cancel to move to another waypoint.");
});

test("an itinerary that holds one waypoint has nowhere to move to, so the line is no button", () => {
  open(0, [waypoint({ id: "wp-a", name: "Trailhead", position: 0 })]);

  expect(screen.queryByRole("button", { name: "Switch waypoint" })).toBeNull();
  expect(screen.getAllByText("Trailhead").length).toBeGreaterThan(0);
  expect(screen.getByText("Waypoint 1 of 1")).toBeTruthy();
});

test("the sections stand in a list down the rail, one stop in the tab order, and only the open one is mounted", () => {
  // The navigation of the account and organization pages, for one waypoint. A list rather than
  // an accordion: collapsed sections go unopened by most authors, and a list down the side costs
  // the stage no height at all.
  open(0);

  const list = screen.getByRole("tablist", { name: "Waypoint sections" });

  expect(list.getAttribute("aria-orientation")).toBe("vertical");
  expect(
    within(list)
      .getAllByRole("tab")
      .map((entry) => entry.querySelector(".mtya-section-nav-label")?.textContent),
  ).toEqual(["General", "Services", "Timing", "Contact", "Photos and links", "Custom fields"]);
  // One stop: the open row takes the Tab key, and the arrow keys reach the others from it.
  expect(
    within(list)
      .getAllByRole("tab")
      .map((entry) => entry.getAttribute("tabindex")),
  ).toEqual(["0", "-1", "-1", "-1", "-1", "-1"]);

  // The opening section is what the place IS (its name, its line and its mark), which is one
  // section rather than two, because renaming a place and recolouring it is one pass.
  expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Description" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Campsite" })).toBeTruthy();

  tab("Contact");

  expect(row("Contact").getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("textbox", { name: "Website" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
});

test("the arrow keys move through the sections, down the rail and across it", () => {
  // The list stands in a column beside the stage, and lies across the rail in a narrow studio.
  // The keys that move through it are the ones that match how it lies, so both pairs answer.
  open(0);

  row("General").focus();
  fireEvent.keyDown(row("General"), { key: "ArrowDown" });
  expect(row("Services").getAttribute("aria-selected")).toBe("true");

  fireEvent.keyDown(row("Services"), { key: "ArrowRight" });
  expect(row("Timing").getAttribute("aria-selected")).toBe("true");

  fireEvent.keyDown(row("Timing"), { key: "ArrowLeft" });
  fireEvent.keyDown(row("Services"), { key: "ArrowUp" });
  expect(row("General").getAttribute("aria-selected")).toBe("true");
});

test("a section opens on its own name and one sentence, and is named by the row that opens it", () => {
  // The heading of a settings page: the row names the section, and the section opens by saying
  // the same name and what it holds.
  open(0);
  tab("Timing");

  const timing = panel("Timing");

  expect(within(timing).getByRole("heading", { level: 3, name: "Timing" })).toBeTruthy();
  expect(
    within(timing).getByText("When the place can be used, and how long to allow there."),
  ).toBeTruthy();
});

test("a card is headed only where its section holds two", () => {
  // Two cards under one heading are two questions, and each says which it is. The one card of a
  // section says nothing the section's own heading has not said.
  open(0);

  expect(
    within(panel("General"))
      .getAllByRole("heading", { level: 4 })
      .map((heading) => heading.textContent),
  ).toEqual(["Identity", "Marker"]);

  tab("Contact");

  expect(within(panel("Contact")).queryAllByRole("heading", { level: 4 })).toEqual([]);
});

test("a row counts what its section records, as its description and not its name", () => {
  // The figure says which sections are still empty. It is read after the row's name and is no
  // part of it, so a reader moving by name still meets "Services".
  open(1);

  expect(descriptionOf(row("Services"))).toBe("2 items");
  expect(descriptionOf(row("Timing"))).toBe("1 item");
  expect(descriptionOf(row("Contact"))).toBe("");
  expect(descriptionOf(row("General"))).toBe("");
});

test("a row wears a warning while a field of its section is to correct, and the bar says why Save is withheld", () => {
  // Save is withheld by a field the author may not be looking at. The sentence in the bar says
  // why and names no section; the row says where.
  open(0);
  tab("Contact");

  fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), {
    target: { value: "call the hut" },
  });
  tab("General");

  expect(descriptionOf(row("Contact"))).toBe("A field needs attention");
  expect(descriptionOf(row("General"))).toBe("");
  // Said in the bar as well as under the pointer, for a reader on a touch screen.
  expect(screen.getAllByText("Use digits, spaces and + - . ( ) /").length).toBeGreaterThan(0);
  expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  tab("Contact");
  fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), {
    target: { value: "+33 4 50 12 34 56" },
  });

  expect(descriptionOf(row("Contact"))).toBe("1 item");
});

test("the bar says there is something to save once something has moved", () => {
  open(0);

  expect(screen.queryByText("Unsaved changes")).toBeNull();

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });

  expect(screen.getByText("Unsaved changes")).toBeTruthy();
});

test("an untouched form closes at once, whichever way the reader leaves", () => {
  const onClose = vi.fn();
  open(0, PLACES, { onClose });

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(onClose).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Discard & leave")).toBeNull();
});

test("leaving a changed form asks first, and staying keeps what was typed", async () => {
  // Cancel, the close button and Escape are one dismissal. Over a changed form each raises the
  // question the studio asks wherever unsaved work would be dropped, in the same words.
  const onClose = vi.fn();
  open(0, PLACES, { onClose });

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  const question = await screen.findByRole("dialog", { name: "Unsaved changes" });

  expect(onClose).not.toHaveBeenCalled();
  expect(
    within(question).getByText(
      "Discarding clears the changes you were making. Continue editing to keep your work.",
    ),
  ).toBeTruthy();

  fireEvent.click(within(question).getByRole("button", { name: "Continue editing" }));

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "Description" })).toHaveProperty(
    "value",
    "Parking and the start of the path.",
  );
});

test("discarding a changed form leaves the editor, from the close button as from Cancel", async () => {
  const onClose = vi.fn();
  open(0, PLACES, { onClose });

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });
  // The first Close is the editor's own: the question's dialog is not mounted yet.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  const question = await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(within(question).getByRole("button", { name: "Discard & leave" }));

  expect(onClose).toHaveBeenCalledTimes(1);
  // Nothing was written: leaving is not saving.
  expect(verbs()).toEqual([]);
});

test("Escape over a changed form asks, and Escape over the question keeps editing", async () => {
  // The editor hears every Escape, the one that answers the question included, and asks once.
  const onClose = vi.fn();
  open(0, PLACES, { onClose });

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });
  pressEscape();

  expect(await screen.findByRole("dialog", { name: "Unsaved changes" })).toBeTruthy();

  pressEscape();

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
});

test("staying puts the focus back where the reader left it", async () => {
  open(0);

  const field = screen.getByRole("textbox", { name: "Description" });
  fireEvent.change(field, { target: { value: "Parking and the start of the path." } });
  field.focus();
  pressEscape();

  const question = await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(within(question).getByRole("button", { name: "Continue editing" }));

  await waitFor(() => expect(document.activeElement).toBe(field));
});

test("a dismissal while a save is out is not taken", async () => {
  // The save closes the surface itself when it lands. Left then, the place would be unmounted
  // under its own save.
  const onClose = vi.fn();
  open(0, PLACES, { onClose });

  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });
  dispatch.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  });

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  pressEscape();

  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull();
});

test("the media rows put the address first and the word about it second, both lists", () => {
  // Opposite ways round (a photo asking for the address first and a link for the label), an
  // author filling both lists would type into the left-hand box twice and mean two different
  // things. The reading order is the assertion: a row is its DOM order.
  open(0);
  tab("Photos and links");

  fireEvent.click(screen.getByRole("button", { name: "Add photo" }));
  fireEvent.click(screen.getByRole("button", { name: "Add link" }));

  const names = (root: HTMLElement) =>
    [...root.querySelectorAll("input")].map((input) => input.getAttribute("aria-label"));

  expect(names(section("Photos"))).toEqual(["Address of photo 1", "Caption of photo 1"]);
  expect(names(section("Links"))).toEqual(["Address of link 1", "Label of link 1"]);
});

test("the preview is the published card, and it follows the draft rather than the record", () => {
  // `<WaypointCard>` from `@mountaya/elements-react` (the same component an embed visitor and a
  // share-link recipient meet), so what the author approves here is literally what ships. It is
  // handed the DRAFT, which is what makes it a preview rather than a second copy of the row.
  open(0);

  const preview = screen.getByRole("region", { name: "Waypoint summary" });

  // Headed like the places column opposite it, and holding the published element itself, so
  // what the author approves is what a reader receives rather than a drawing of it.
  expect(preview.querySelector(".mtya-waypoint-card")).toBeTruthy();
  expect(within(preview).getByText("Waypoint summary")).toBeTruthy();
  expect(within(preview).getByText("Trailhead")).toBeTruthy();

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Col de Bertol" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: "Parking and the start of the path." },
  });

  expect(within(preview).getByText("Col de Bertol")).toBeTruthy();
  expect(within(preview).getByText("Parking and the start of the path.")).toBeTruthy();
});

test("the summary names a section as the rail does", () => {
  // The card is an element and words itself in the elements' words, which are written apart from
  // the editor's. Beside the form it is handed the editor's, so the list the rail calls "Custom
  // fields" is not headed "Custom" a column away.
  open(0, [
    waypoint({
      id: "wp-a",
      properties: [
        { format: "text", key: "bib-check", label: "Bib check", value: "Mandatory" },
      ] as ItineraryWaypoint["properties"],
    }),
  ]);

  const preview = screen.getByRole("region", { name: "Waypoint summary" });

  expect(within(preview).getByText("Custom fields")).toBeTruthy();
  expect(within(preview).queryByText("Custom")).toBeNull();
});

test("the line of an unnamed place reads the automatic name of the glyph the form holds", async () => {
  // The line draws the form's glyph, so the name beside it is the one that glyph gives an
  // unnamed place, as the summary states it, and not the saved glyph's. Its row of the list
  // reads the same.
  const places = [
    waypoint({ icon: "droplet", id: "wp-a", name: null, position: 0 }),
    waypoint({ id: "wp-b", name: "Refuge", position: 1 }),
  ];
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary(places));
  studio.value = { ctx: editorCtx };
  render(
    <StudioProvider data={{ bus: bus, context: editorCtx, store: ui }}>
      <MantineProvider>
        <WaypointWorkbench
          autoNameOf={(icon) => (icon === "camping" ? "Campsite #1" : "Water #1")}
          itineraryId={ITINERARY_ID}
          onClose={() => undefined}
          waypoint={places[0] as ItineraryWaypoint}
        />
      </MantineProvider>
    </StudioProvider>,
  );
  expect(within(switcher()).getByText("Water #1")).toBeTruthy();

  fireEvent.click(switcher());
  expect((await screen.findAllByRole("menuitem"))[0]?.querySelector("p")?.textContent).toBe(
    "Water #1",
  );
  fireEvent.click(switcher());

  fireEvent.click(screen.getByRole("button", { name: "Campsite" }));

  // The glyph moved, so the form holds an edit: the line reads the new name, and is held.
  expect(within(switcher()).getByText("Campsite #1")).toBeTruthy();
  expect(within(switcher()).queryByText("Water #1")).toBeNull();
});

test("the switcher is held while a save is out, with nothing left unsaved", async () => {
  // A rename that has landed leaves the form with nothing unsaved while the details are still
  // out. A move made then would unmount this place under its own save.
  const places = [...PLACES];
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary(places));
  studio.value = { ctx: editorCtx };
  const first = places[0] as ItineraryWaypoint;
  const tree = (place: ItineraryWaypoint) => (
    <StudioProvider data={{ bus: bus, context: editorCtx, store: ui }}>
      <MantineProvider>
        <WaypointWorkbench
          autoNameOf={() => "Parking #1"}
          itineraryId={ITINERARY_ID}
          onClose={() => undefined}
          waypoint={place}
        />
      </MantineProvider>
    </StudioProvider>
  );
  const view = render(tree(first));

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Col de Bertol" },
  });
  // The rename, the one step this save sends, stays out.
  dispatch.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  });
  view.rerender(tree({ ...first, name: "Col de Bertol" }));

  expect(verbs()).toEqual(["studio.itinerary.waypoint.rename"]);
  expect((switcher() as HTMLButtonElement).disabled).toBe(true);
});

test("the preview draws an emptied name field as the name the place reads once it is saved", () => {
  // An emptied field clears a point's name, so the card previews the automatic name the save
  // leaves it with, which is the field's placeholder, in place of the name it is saved under.
  open(0, PLACES, { autoName: "Parking #1" });

  const preview = screen.getByRole("region", { name: "Waypoint summary" });
  expect(within(preview).getByText("Trailhead")).toBeTruthy();

  const field = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(field, { target: { value: " " } });

  expect(field.getAttribute("placeholder")).toBe("Parking #1");
  expect(within(preview).getByText("Parking #1")).toBeTruthy();
  expect(within(preview).queryByText("Trailhead")).toBeNull();
});

/**
 * The card a list renders in, found by the heading it states.
 *
 * "Photos" and "Links" are two cards in one section with the same controls in each, so a case
 * about one of them reads its own card.
 */
const section = (title: string): HTMLElement => {
  const card = screen.getByRole("heading", { level: 4, name: title }).closest(".mantine-Card-root");

  expect(card).toBeTruthy();

  return card as HTMLElement;
};

/**
 * A field's error, read in the open section. The bar along the bottom repeats the sentence that
 * withholds Save, so a case about a field looks where the field is.
 */
const fieldError = (section: string, message: string): HTMLElement | null =>
  within(panel(section)).queryByText(message);

/**
 * Every field below is checked the moment it holds something, and never while it is empty.
 *
 * The rules themselves are `@mountaya/studio`'s and are tested there; what these cases hold is
 * that the FORM asks them. A value that reaches a save unchecked is one the API refuses with a
 * message that names no field, and the difference between that and a message under the input
 * is whether the author knows which line to fix.
 */
test("contact refuses what a renderer cannot act on, while the author is still typing", () => {
  open(0);
  tab("Contact");

  const phone = screen.getByRole("textbox", { name: "Phone" });

  // A phone becomes a `tel:` link, so free text there is a control that looks actionable and
  // silently does nothing when a reader taps it.
  fireEvent.change(phone, { target: { value: "call the hut" } });
  expect(fieldError("Contact", "Use digits, spaces and + - . ( ) /")).toBeTruthy();

  fireEvent.change(phone, { target: { value: "+33 4 50 12 34 56" } });
  expect(fieldError("Contact", "Use digits, spaces and + - . ( ) /")).toBeNull();

  // And an empty field is not an error: emptiness is how a place says it has no phone.
  fireEvent.change(phone, { target: { value: "" } });
  expect(fieldError("Contact", "Use digits, spaces and + - . ( ) /")).toBeNull();
});

test("an address has to carry a scheme a browser will follow", () => {
  open(0);
  tab("Contact");

  const website = screen.getByRole("textbox", { name: "Website" });

  fireEvent.change(website, { target: { value: "refuge.test" } });
  expect(fieldError("Contact", "Must be a full http:// or https:// address.")).toBeTruthy();

  // The case the whole rule exists for: this value reaches an anchor's href on an anonymous
  // embed, and a bare "is it a URL" check passes it.
  fireEvent.change(website, { target: { value: "javascript:alert(1)" } });
  expect(fieldError("Contact", "Must be a full http:// or https:// address.")).toBeTruthy();

  fireEvent.change(website, { target: { value: "https://refuge.test" } });
  expect(fieldError("Contact", "Must be a full http:// or https:// address.")).toBeNull();

  // Email is the same shape of promise: it becomes a `mailto:`.
  fireEvent.change(screen.getByRole("textbox", { name: "Email" }), { target: { value: "marie" } });
  expect(fieldError("Contact", "Not a valid email address.")).toBeTruthy();
});

test("a photo's address is checked as it is typed, and every field states its ceiling", () => {
  open(0);
  tab("Photos and links");

  fireEvent.click(within(section("Photos")).getByRole("button", { name: "Add photo" }));

  const url = screen.getByRole("textbox", { name: "Address of photo 1" });

  fireEvent.change(url, { target: { value: "refuge.test/hut.jpg" } });
  expect(
    fieldError("Photos and links", "Must be a full http:// or https:// address."),
  ).toBeTruthy();

  fireEvent.change(url, { target: { value: "https://refuge.test/hut.jpg" } });
  expect(fieldError("Photos and links", "Must be a full http:// or https:// address.")).toBeNull();

  // The ceilings are the contract's, restated by `waypointDetailLimits`: a field that stops
  // at the limit is the difference between a truncated value and a refused save.
  expect(url.getAttribute("maxlength")).toBe("500");
  expect(
    screen.getByRole("textbox", { name: "Caption of photo 1" }).getAttribute("maxlength"),
  ).toBe("200");
});

test("a link carries both halves, and the label has its own ceiling", () => {
  open(0);
  tab("Photos and links");

  fireEvent.click(within(section("Links")).getByRole("button", { name: "Add link" }));

  expect(screen.getByRole("textbox", { name: "Label of link 1" }).getAttribute("maxlength")).toBe(
    "60",
  );

  fireEvent.change(screen.getByRole("textbox", { name: "Address of link 1" }), {
    target: { value: "data:text/html,<script>alert(1)</script>" },
  });

  expect(
    fieldError("Photos and links", "Must be a full http:// or https:// address."),
  ).toBeTruthy();
});

test("a custom field's key is a slug, because it is read by machines as well as people", () => {
  open(0);
  tab("Custom fields");

  fireEvent.click(screen.getByRole("button", { name: "Add field" }));

  const key = screen.getByRole("textbox", { name: "Key of field 1" });

  // The key is what lines this field up as a column across every place on the itinerary; the
  // label beside it is the human half and has no shape at all.
  fireEvent.change(key, { target: { value: "Water Source" } });
  expect(fieldError("Custom fields", "Lowercase letters, digits and hyphens.")).toBeTruthy();

  fireEvent.change(key, { target: { value: "water-source" } });
  expect(fieldError("Custom fields", "Lowercase letters, digits and hyphens.")).toBeNull();
});

/**
 * Opens the custom fields on a fresh mount with one empty field, and sets its format.
 *
 * A fresh mount per format, and that is a HARNESS constraint rather than a preference: Mantine's
 * Select closes its dropdown on pick and does not re-render the options when it is reopened
 * under happy-dom, so a case that changes the format twice finds nothing the second time.
 */
const fieldWithFormat = async (format?: string) => {
  open(0);
  tab("Custom fields");

  fireEvent.click(screen.getByRole("button", { name: "Add field" }));

  if (format !== undefined) {
    fireEvent.click(screen.getByRole("combobox", { name: "Format of field 1" }));
    fireEvent.click(await screen.findByRole("option", { name: format }));
  }
};

test("a custom field's value is a plain box while it is text, which is the open arm", async () => {
  // One text box for every format, with a message underneath when what is typed does not
  // match, makes the format a rule the author is told about afterwards rather than a control:
  // a field declared `date` takes a typed string while every other date in this editor opens a
  // calendar.
  await fieldWithFormat();

  const text = screen.getByRole("textbox", { name: "Value of field 1" });

  expect(text.getAttribute("inputmode")).toBeNull();
  expect(text.getAttribute("maxlength")).toBe("500");
});

test("a distance is a number field stating the unit the contract stores", async () => {
  // `distance` is METERS on the wire, so an author typing 12000 is typing twelve kilometers.
  // The suffix is what makes that visible rather than something they have to know.
  await fieldWithFormat("Distance");

  const distance = screen.getByRole("textbox", { name: "Value of field 1" });

  expect(distance.getAttribute("inputmode")).toBe("decimal");

  fireEvent.change(distance, { target: { value: "12000" } });

  expect(screen.getByRole("textbox", { name: "Value of field 1" })).toHaveProperty(
    "value",
    "12000 m",
  );
});

test("a date is the date-AND-time picker a cut-off is set in", async () => {
  await fieldWithFormat("Date");

  // A picker, not a text box: the control is a button that opens the calendar.
  expect(screen.queryByRole("textbox", { name: "Value of field 1" })).toBeNull();
  expect(screen.getByRole("button", { name: "Value of field 1" })).toBeTruthy();
});

test("a stored date reads back into the picker as the instant it carries", async () => {
  // A `date` carries a TIME as well as a day, like every other instant on this API. The field
  // has to show both halves of a stored value, or an author opening a place to change the day
  // would silently drop the hour.
  open(0, [
    waypoint({
      id: "wp-a",
      properties: [
        { format: "date", key: "briefing", label: "Briefing", value: "2026-06-15T08:30:00Z" },
      ] as ItineraryWaypoint["properties"],
    }),
  ]);
  tab("Custom fields");

  const field = screen.getByRole("button", { name: "Value of field 1" });

  expect(field.textContent).toContain("2026");
  // The host's locale spells the time: `08:30` on a 24-hour clock, `8:30 AM` on a 12-hour one.
  expect(field.textContent).toMatch(/\d{1,2}:\d{2}/);
});

test("a duration is collected in minutes and stored in the seconds the contract takes", async () => {
  // Nobody plans a stop in seconds. The field is the same minutes-with-a-suffix control the
  // timing tab uses, and the conversion happens here rather than in the author's head.
  await fieldWithFormat("Duration");

  fireEvent.change(screen.getByRole("textbox", { name: "Value of field 1" }), {
    target: { value: "15" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Key of field 1" }), {
    target: { value: "aid-stop" },
  });
  // A row with no LABEL is dropped on save: the label is what a reader sees, so a field
  // without one is a field nobody could read.
  fireEvent.change(screen.getByRole("textbox", { name: "Label of field 1" }), {
    target: { value: "Aid stop" },
  });

  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  const patch = payloadOf("studio.itinerary.waypoint.setDetails") as {
    readonly properties: readonly { readonly format: string; readonly value: string }[];
  };

  expect(patch.properties[0]).toMatchObject({ format: "duration", value: "900" });
});

test("a url field is typed as a url and refuses a scheme a browser would execute", async () => {
  await fieldWithFormat("Link");

  const url = screen.getByRole("textbox", { name: "Value of field 1" });

  expect(url.getAttribute("type")).toBe("url");
  expect(url.getAttribute("maxlength")).toBe("500");

  fireEvent.change(url, { target: { value: "javascript:alert(1)" } });
  expect(fieldError("Custom fields", "Must be a full http:// or https:// address.")).toBeTruthy();

  fireEvent.change(url, { target: { value: "https://refuge.test" } });
  expect(fieldError("Custom fields", "Must be a full http:// or https:// address.")).toBeNull();
});

test("changing the format clears a value the new one cannot hold", async () => {
  // Otherwise the old text survives inside a control that cannot show it: a number field handed
  // "Mandatory" renders empty and would save the text the moment anything else on the row moved.
  open(0);
  tab("Custom fields");

  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Value of field 1" }), {
    target: { value: "Mandatory" },
  });

  fireEvent.click(screen.getByRole("combobox", { name: "Format of field 1" }));
  fireEvent.click(await screen.findByRole("option", { name: "Number" }));

  expect(screen.getByRole("textbox", { name: "Value of field 1" })).toHaveProperty("value", "");
});

test("changing the format KEEPS a value the new one can hold", async () => {
  // The other half, and the reason the rule is the published predicate rather than a blanket
  // reset: an author who typed a number as text and then said so has not lost it.
  open(0);
  tab("Custom fields");

  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Value of field 1" }), {
    target: { value: "2764" },
  });

  fireEvent.click(screen.getByRole("combobox", { name: "Format of field 1" }));
  fireEvent.click(await screen.findByRole("option", { name: "Distance" }));

  expect(screen.getByRole("textbox", { name: "Value of field 1" })).toHaveProperty(
    "value",
    "2764 m",
  );
});

test("a minus sign typed into the planned stop is no stop, and leaves nothing to save", () => {
  // The field takes whole minutes from zero. A sign on its own is no number, so the place's stop
  // stays as it was rather than becoming a value the contract refuses.
  open(0);
  tab("Timing");

  fireEvent.change(screen.getByRole("textbox", { name: "Planned stop" }), {
    target: { value: "-" },
  });

  expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
