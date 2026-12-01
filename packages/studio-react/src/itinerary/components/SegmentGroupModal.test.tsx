// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createStaticViewer,
  createUiStore,
  type ItinerarySegmentGroup,
  type StudioToolContext,
  type ToolBus,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { StudioProvider } from "../../headless/providers/studio.js";
import { itineraryFixture } from "../../testing/itinerary.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Typed with the bus's own call shape so a test can both read back which tool a save drove and
// hand a specific one a refusal. The spy sits on the BUS rather than on the studio's dispatcher,
// deliberately: the form's own verbs and the failure reporter's alert both reach it that way, and
// the reporter reads its dispatcher through the package's own module graph, which a stand-in hung
// on the barrel would not intercept.
const dispatch = vi.hoisted(() =>
  vi.fn<(ctx: unknown, name: string, input?: unknown) => Promise<ToolResult>>(async () => ({
    ok: true,
    summary: "",
  })),
);

const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;

// The save path re-reads the chain off the studio's store at dispatch time, so the context
// exposes whichever store the test seeded, through a getter, because the store is created
// per test while the context is built once.
const studio = { ui: null as UiStoreApi | null };
const ctx: StudioToolContext = {
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  get ui() {
    // Non-null by the time anything reads it: every render path seeds a store first.
    return studio.ui as UiStoreApi;
  },
  viewer: createStaticViewer(),
};

const { SegmentGroupModal } = await import("./SegmentGroupModal.js");

/** seed opens the group form on a fresh run of the fixture's first two segments. */
const seed = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itineraryFixture);
  ui.getState().setSegmentGroupEdit({
    groupId: null,
    itineraryId: itineraryFixture.id,
    seedSegmentIds: ["seg-a", "seg-b"],
  });
  studio.ui = ui;

  return ui;
};

/** dayOne is the persisted group the edit-mode tests open on. */
const dayOne: ItinerarySegmentGroup = {
  color: "#e8590c",
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "00000000-0000-0000-0000-000000000001" },
  id: "grp-1",
  itinerary_id: "itin-1",
  name: "Day 1",
  revision: 1,
  speed: null,
};

/**
 * seedExisting opens the form on `dayOne`, covering the segments named. The chain is
 * rewritten so exactly those carry the group id, which is what the form reads its
 * opening membership from.
 */
const seedExisting = (members: readonly string[]): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary({
    ...itineraryFixture,
    groups: [dayOne],
    segments: itineraryFixture.segments.map((segment) => ({
      ...segment,
      group_id: members.includes(segment.id) ? dayOne.id : null,
    })),
  });
  ui.getState().setSegmentGroupEdit({
    groupId: dayOne.id,
    itineraryId: itineraryFixture.id,
    seedSegmentIds: [],
  });
  studio.ui = ui;

  return ui;
};

/** save clicks the form's confirm and lets the dispatch chain settle. */
const save = async (label: string): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: label }));
  });
};

/** alerts is every studio.alert.show message the form raised, in order. */
const alerts = (): string[] =>
  dispatch.mock.calls
    .filter((call) => call[1] === "studio.alert.show")
    .map((call) => (call[2] as { message: string }).message);

beforeEach(() => {
  dispatch.mockReset();
  dispatch.mockResolvedValue({ ok: true, summary: "" });
});

const renderModal = (ui: UiStoreApi) =>
  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>
      <MantineProvider>
        <MountayaElementsProvider>
          <SegmentGroupModal />
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );

test("the dialog's own subtitle separates grouping from merging", () => {
  renderModal(seed());

  // Group and merge are the two verbs that act on a run of neighbours, and without
  // this the fields alone leave them reading as interchangeable. It rides the dialog's
  // subtitle (where every other dialog frames its decision) rather than a standing
  // alert above the fields, which would say the same thing at full volume on every open.
  const body = screen.getByText(/Grouping gives a run of neighboring segments/);
  expect(body.textContent).toContain("one name and one color");
  expect(body.textContent).toContain("not merging");
});

test("the create dialog is titled by its act, which its primary repeats", () => {
  renderModal(seed());

  // The menu item, the title and the primary say one verb: "Group segments" opens a dialog
  // named "Group segments" whose confirm groups them.
  const dialog = screen.getByRole("dialog", { name: "Group segments" });
  expect(within(dialog).getByRole("button", { name: "Group segments" })).toBeTruthy();
});

test("the form renders nothing while the group slot is empty", () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itineraryFixture);

  const { container } = renderModal(ui);

  expect(container.querySelector("button")).toBeNull();
});

test("a refused create is reported instead of leaving the form looking unclicked", async () => {
  dispatch.mockResolvedValue({ code: "invalid-input", error: "nope", ok: false });
  renderModal(seed());

  await save("Group segments");

  // The modal has no error slot and closes on success, so a refusal that is only
  // returned is a refusal nobody sees. It lands on the shared alert, and the form
  // stays open on what the user typed.
  expect(alerts()).toEqual([
    "This group could not be created. Some details are invalid. Check the fields and try again.",
  ]);
  expect(dispatch).not.toHaveBeenCalledWith(ctx, "studio.itinerary.group.modal.close", {});
});

test("a refused membership write leaves nothing written", async () => {
  // Three members, because the shrink control honours the two-member floor: dropping
  // the second-to-last would leave a group of one, so it stands down at two.
  renderModal(seedExisting(["seg-a", "seg-b", "seg-c"]));

  // The user shrinks the run, so the save has both a membership edit and a display
  // edit to make. The membership edit is refused: the routine failure, raised when a
  // peer grouped one of these segments first.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove the last segment" }));
  });
  dispatch.mockImplementation(async (_ctx, name) =>
    name === "studio.itinerary.group.setRange"
      ? { code: "conflict", error: "stale", ok: false }
      : { ok: true, summary: "" },
  );

  await save("Save changes");

  // Membership is dispatched FIRST precisely so its refusal aborts before anything is
  // written. The display edit must never have been attempted: reaching it would leave
  // the group carrying a new name over its old members, with nothing to undo it.
  expect(dispatch).not.toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.group.update",
    expect.anything(),
  );

  expect(alerts()).toEqual([
    "The segments in this group could not be changed, so nothing was saved. This changed since you opened it. Reload and try again.",
  ]);

  // The dialog stays open holding what the user typed, so saving again against a
  // reloaded chain is one click rather than a re-entry.
  expect(dispatch).not.toHaveBeenCalledWith(ctx, "studio.itinerary.group.modal.close", {});
});

test("the membership is compared against the chain as it stands at save time", async () => {
  const ui = seedExisting(["seg-a", "seg-b"]);
  renderModal(ui);

  // The form opens on the group's two members and the user changes nothing about the
  // run, so against the OPENING snapshot there is nothing to write. Then a peer's edit
  // lands while the dialog sits open and the group now covers one segment.
  act(() => {
    ui.getState().setActiveItinerary({
      ...itineraryFixture,
      groups: [dayOne],
      segments: itineraryFixture.segments.map((segment) => ({
        ...segment,
        group_id: segment.id === "seg-a" ? dayOne.id : null,
      })),
    });
  });

  await save("Save changes");

  // Deciding against the stale snapshot would skip the range write and silently drop
  // the membership the user was looking at; read fresh, the difference is seen and the
  // run the user had on screen is restored.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.group.setRange", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    segmentIds: ["seg-a", "seg-b"],
  });
});

/** The inputs of every display write the form sent, in order. */
const displayWrites = (): unknown[] =>
  dispatch.mock.calls
    .filter((call) => call[1] === "studio.itinerary.group.update")
    .map((call) => call[2]);

test("a look and a Save of an existing group writes nothing", async () => {
  // Neither verb has anything to say, so neither is sent: a display write of the values the
  // form opened on would cost a revision to change nothing.
  renderModal(seedExisting(["seg-a", "seg-b"]));

  await save("Save changes");

  expect(displayWrites()).toEqual([]);
  expect(dispatch).not.toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.group.setRange",
    expect.anything(),
  );
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.group.modal.close", {});
});

test("a save of the run alone leaves a collaborator's rename as it is", async () => {
  const ui = seedExisting(["seg-a", "seg-b"]);
  renderModal(ui);

  // A collaborator renames the group while the dialog sits open. The reader never touched the
  // name, so their save has no name to write, and writing the one the form opened on would put
  // the collaborator's back.
  act(() => {
    const open = ui.getState().activeItinerary;
    if (open) {
      ui.getState().setActiveItinerary({
        ...open,
        groups: [{ ...dayOne, name: "Renamed by a peer" }],
      });
    }
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add the segment below" }));
  });

  await save("Save changes");

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.group.setRange", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    segmentIds: ["seg-a", "seg-b", "seg-c"],
  });
  expect(displayWrites()).toEqual([]);
});

test("a rename writes the name and no field the reader left alone", async () => {
  renderModal(seedExisting(["seg-a", "seg-b"]));

  fireEvent.change(screen.getByRole("textbox", { name: /Group name/ }), {
    target: { value: "Day one" },
  });
  await save("Save changes");

  expect(displayWrites()).toEqual([{ groupId: "grp-1", itineraryId: "itin-1", name: "Day one" }]);
});

test("a refused ungroup is reported rather than silently leaving the group in place", async () => {
  renderModal(seedExisting(["seg-a", "seg-b"]));
  dispatch.mockResolvedValue({ code: "collab-locked", error: "held", ok: false });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ungroup" }));
  });

  expect(alerts()).toEqual([
    "This group could not be dissolved. Someone else is editing this right now.",
  ]);
});

test("the run states its own totals, live as it is extended", () => {
  renderModal(seed());

  // The picker below names rows; deciding where a group ends is a decision about
  // ground covered, so the one number that answers "is this the right run?" belongs
  // beside it. The fixture's segments carry no distance, and the summary then reads
  // as the count alone rather than as a count trailing two empty separators.
  expect(screen.getByText("2 segments")).toBeTruthy();
});

test("the membership picker is marked required, like the name above it", () => {
  renderModal(seed());

  // One segment is not a group, and Create stands down until the run holds two, so
  // the label carries the same asterisk the name does rather than leaving the picker
  // looking like something the form would accept empty.
  const label = screen.getByText("Segments in this group");
  expect(label.querySelector("[class*='required']")).not.toBeNull();
});

test("Create stands down below the two-member floor, naming the membership rule", async () => {
  // The seed is computed from the chain as it was RENDERED: a peer taking the one free
  // neighbour between that render and the click leaves the form holding a single id,
  // which the tool boundary refuses as a Zod failure. The footer answers the structural
  // rule FIRST: a run below the floor is a group that cannot exist, while a name is
  // one keystroke from valid.
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itineraryFixture);
  ui.getState().setSegmentGroupEdit({
    groupId: null,
    itineraryId: itineraryFixture.id,
    seedSegmentIds: ["seg-a"],
  });
  studio.ui = ui;

  renderModal(ui);

  const create = screen.getByRole("button", { name: "Group segments" }) as HTMLButtonElement;
  expect(create.disabled).toBe(true);

  await save("Group segments");

  // Nothing is dispatched at all: the refusal is read on the button, not met as a
  // failed save toast after a round trip through Zod.
  expect(dispatch).not.toHaveBeenCalled();
});

test("the membership rule outranks the name rule on the disabled confirm", () => {
  // Both are broken at once: one member, and the default name a one-segment run
  // produces. The structural reason is the one shown, because it is the one that does
  // not clear on its own.
  const ui = createUiStore();
  ui.getState().setActiveItinerary({
    ...itineraryFixture,
    segments: itineraryFixture.segments.map((segment) =>
      segment.id === "seg-a" ? { ...segment, name: "x" } : segment,
    ),
  });
  ui.getState().setSegmentGroupEdit({
    groupId: null,
    itineraryId: itineraryFixture.id,
    seedSegmentIds: ["seg-a"],
  });
  studio.ui = ui;

  renderModal(ui);

  expect(screen.getByText("A group needs at least two segments.")).toBeTruthy();
  expect(screen.queryByText("Name must be between 2 and 30 characters.")).toBeNull();
});

test("the speed field is the shared one, so a group's pace is asked for like every other", () => {
  renderModal(seed());

  // Not a NumberInput of its own: the shared control brings the unit suffix, the
  // activity-pace placeholder and a stepper that starts from that pace.
  const speed = screen.getByRole("textbox", { name: "Speed" }) as HTMLInputElement;
  expect(speed.placeholder).toBe("Each segment's own speed");
});

test("the color is the name field's own swatch, not a control of its own", () => {
  renderModal(seed());

  // A group's color is part of what the group IS. As a lone circle under its own
  // label it would read as a separate setting and cost a row saying so.
  const swatch = screen.getByRole("button", { name: "Color" });
  const name = screen.getByRole("textbox", { name: /Group name/ });
  expect(name.parentElement?.contains(swatch)).toBe(true);
});

/** closes counts the dispatches that close the form. */
const closes = (): number =>
  dispatch.mock.calls.filter((call) => call[1] === "studio.itinerary.group.modal.close").length;

test("the form opens on its first field, the group's name", () => {
  renderModal(seed());

  expect(screen.getByRole("textbox", { name: /Group name/ }).hasAttribute("data-autofocus")).toBe(
    true,
  );
});

test("a proposed group left as proposed closes at once", () => {
  renderModal(seed());

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(closes()).toBe(1);
  expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull();
});

test("leaving a changed group asks first, and discarding is what closes it", async () => {
  renderModal(seedExisting(["seg-a", "seg-b"]));

  fireEvent.change(screen.getByRole("textbox", { name: /Group name/ }), {
    target: { value: "Day one" },
  });
  // Escape, the close button and Cancel are one dismissal.
  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  expect(closes()).toBe(0);

  fireEvent.click(screen.getByRole("button", { name: "Continue editing" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  expect((screen.getByRole("textbox", { name: /Group name/ }) as HTMLInputElement).value).toBe(
    "Day one",
  );

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(screen.getByRole("button", { name: "Discard & leave" }));

  expect(closes()).toBe(1);
  // Leaving is not saving.
  expect(displayWrites()).toEqual([]);
});
