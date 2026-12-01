// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import {
  StudioBillingGateProvider,
  type StudioBillingGateSeam,
} from "../../headless/providers/billingGate.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { FIXTURE_ORGANIZATION_ID, itineraryFixture } from "../../testing/itinerary.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true as const, summary: "" })));

// The org picker's options come from the member list. The suite defaults to none (the
// org-less user's path, which keeps it off the network), and a spec that cares about
// where a copy lands widens it through writableOrgs.
const writableOrgs = vi.hoisted(() => ({
  value: {
    defaultOrganizationId: null as string | null,
    // `role` is null for the personal space, which is how the roster marks it.
    options: [] as { id: string; label: string; role: string | null }[],
    writableOrgIds: new Set<string>(),
  },
}));

// The copy meets the itinerary ceiling a create does, and the hook behind it reads the
// itinerary listing over the network. The suite defaults to an uncapped viewer (so the
// selection specs below are about the chain rule alone), and the limit spec caps it. The scope
// the usage was asked about is recorded, since the ceiling is the scope's the copy lands in.
const agreementLimits = vi.hoisted(() => ({
  asked: [] as (string | null | undefined)[],
  usage: { atLimit: false, count: 0, limit: null as number | null },
}));

vi.mock("../../hooks/useAgreementLimits.js", () => ({
  useItineraryUsage: (organizationId?: string | null) => {
    agreementLimits.asked.push(organizationId);

    return agreementLimits.usage;
  },
}));

// The read the form falls back to when the source is NOT the open itinerary: the
// itinerary list's own duplicate path. It stays unresolved by default so the specs
// that seed the store exercise the store branch, and the foreign-source specs answer
// it explicitly. Only this one read is stubbed; the rest of the SDK is real.
const sourceRead = vi.hoisted(() => ({ data: undefined as unknown, error: null as unknown }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: () => ({ data: sourceRead.data, error: sourceRead.error }),
}));

// happy-dom runs no floating-ui, so a real Tooltip never mounts its label; a spy
// stands in, recording each label and rendering its target inline.
const tooltipSpy = vi.hoisted(() => vi.fn());

vi.mock("@mantine/core", async () => {
  const actual = await vi.importActual<typeof import("@mantine/core")>("@mantine/core");

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => {
      tooltipSpy({ label });

      return children;
    },
  };
});

// ONE override per specifier. Two `vi.mock` calls on the same module keep only the LAST, so
// a suite that grows a second silently loses whatever the first was standing in for.
//
// PARTIAL: each mock spreads the real module and replaces one hook, since the surfaces here
// read the module's other exports too and a full replacement would leave them undefined.
// The roster below is stood in WHOLE rather than as its writable half, because that is the
// shape the seam answers.
// The ceilings a NAMED list may hold, lowered so a case crosses them with a handful of rows: a
// thousand Mantine rows take seconds to render, and what is held here is that the form reads
// the published ceilings, whose values the contract suite pins to the API's. Three segments and
// one waypoint, the fixture's, sit at or under them whichever rows a case unticks.
const ceilings = vi.hoisted(() => ({ segments: 3, waypoints: 1 }));

vi.mock("@mountaya/studio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/studio")>()),
  DUPLICATE_SEGMENT_IDS_MAX: ceilings.segments,
  DUPLICATE_WAYPOINT_IDS_MAX: ceilings.waypoints,
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/organizations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/organizations.js")>()),
  useStudioOrganizations: () => ({
    isPersonalScope: (id: string | null | undefined) => id == null,
    readable: { isPending: false, options: [] },
    writable: writableOrgs.value,
  }),
  // The roster's writable half for an itinerary: this host refuses no scope, so it answers the
  // writable half as it stands.
  useStudioWritableOrganizations: () => ({
    available: true,
    defaultOrganizationId: writableOrgs.value.defaultOrganizationId,
    options: writableOrgs.value.options,
  }),
}));
const { DuplicateItineraryModal } = await import("./DuplicateItineraryModal.js");

beforeEach(() => {
  dispatch.mockClear();
  tooltipSpy.mockClear();
  writableOrgs.value = {
    defaultOrganizationId: null,
    options: [],
    writableOrgIds: new Set<string>(),
  };
  agreementLimits.asked = [];
  agreementLimits.usage = { atLimit: false, count: 0, limit: null };
  sourceRead.data = undefined;
  sourceRead.error = null;
});

/** seed opens the duplicate form over the three-segment fixture. */
const seed = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itineraryFixture);
  ui.getState().setItineraryDuplicate({ itineraryId: itineraryFixture.id });

  return ui;
};

/**
 * seedForeign opens the duplicate form over an itinerary the studio does NOT have
 * open: the itinerary-list row's path, where the source has to be read rather than
 * taken from the store.
 */
const seedForeign = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setItineraryDuplicate({ itineraryId: itineraryFixture.id });

  return ui;
};

/** The client every tree of a case shares, so rendering the dialog again keeps its queries. */
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

const modalTree = (ui: UiStoreApi) => (
  <QueryClientProvider client={queryClient}>
    <StudioProvider data={{ store: ui }}>
      <StudioBillingGateProvider seam={billingGate}>
        <MantineProvider>
          <MountayaElementsProvider>
            <DuplicateItineraryModal />
          </MountayaElementsProvider>
        </MantineProvider>
      </StudioBillingGateProvider>
    </StudioProvider>
  </QueryClientProvider>
);

/**
 * renderModal mounts the form under a QueryClientProvider: the source is the
 * itinerary the form was OPENED for, so it falls back to a read whenever that is not
 * the open one. Retries are off so a stubbed rejection settles on the first attempt.
 */
const renderModal = (ui: UiStoreApi) => render(modalTree(ui));

/** The form-error family's sentence for a failure that names no cause. */
const GENERIC_FAILURE = "Something went wrong. Please try again.";

/** checkbox finds a segment or waypoint row's checkbox by its label. */
const checkbox = (name: string): HTMLInputElement =>
  screen.getByRole("checkbox", { name }) as HTMLInputElement;

test("the copy is named after the source and starts with the whole itinerary kept", () => {
  renderModal(seed());

  expect((screen.getByRole("textbox", { name: /Name/ }) as HTMLInputElement).value).toBe(
    "Mont Blanc Sampler (copy)",
  );
  for (const name of ["The Climb", "The Descent", "The Traverse"]) {
    expect(checkbox(name).checked).toBe(true);
  }
  expect(checkbox("Mountain Refuge").checked).toBe(true);
});

test("only the run's two ends may be unchecked, so a hole is never expressible", () => {
  renderModal(seed());

  // Dropping an interior segment would leave a gap, so it is disabled rather than
  // refused after the fact, by the same predicate the server enforces.
  expect(checkbox("The Climb").disabled).toBe(false);
  expect(checkbox("The Descent").disabled).toBe(true);
  expect(checkbox("The Traverse").disabled).toBe(false);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label:
      "Only the first or last remaining segment can be removed, so the route stays continuous.",
  });
});

test("unchecking an end re-gates the remaining run around the new ends", () => {
  renderModal(seed());

  fireEvent.click(checkbox("The Climb"));

  // With the head dropped, the run is [Descent, Traverse]: both are now ends, and the
  // head becomes re-checkable because adding it back re-extends the run.
  expect(checkbox("The Descent").disabled).toBe(false);
  expect(checkbox("The Traverse").disabled).toBe(false);
  expect(checkbox("The Climb").disabled).toBe(false);
});

test("the last remaining segment cannot be unchecked", () => {
  renderModal(seed());

  fireEvent.click(checkbox("The Climb"));
  fireEvent.click(checkbox("The Descent"));

  // One segment is left; dropping it would leave nothing to copy, so the toggle is
  // locked rather than the confirm failing later.
  expect(checkbox("The Traverse").checked).toBe(true);
  expect(checkbox("The Traverse").disabled).toBe(true);
});

test("a detached segment cannot be re-checked, only one that re-extends an end", () => {
  renderModal(seed());

  fireEvent.click(checkbox("The Climb"));
  fireEvent.click(checkbox("The Descent"));

  // Only "The Traverse" is kept, so the head is two rows away: re-checking it would
  // leave a hole, and it stays locked until its neighbour comes back.
  expect(checkbox("The Descent").disabled).toBe(false);
  expect(checkbox("The Climb").disabled).toBe(true);
});

test("any subset of waypoints is valid, and one off the kept run is flagged not blocked", () => {
  renderModal(seed());

  // The refuge sits on the segment boundary the first two share, so dropping them
  // leaves it outside the copied stretch: carried over, but flagged.
  fireEvent.click(checkbox("The Climb"));
  fireEvent.click(checkbox("The Descent"));

  expect(checkbox("Mountain Refuge").disabled).toBe(false);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: "This waypoint sits outside the segments you kept.",
  });
});

test("confirming dispatches the copy with the kept selection", () => {
  renderModal(seed());

  fireEvent.click(checkbox("The Traverse"));
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  // With no writable organization there is nothing to name, so the org is omitted and
  // the server falls back to the source's: the same landing place, chosen by the one
  // party that can actually check the caller's role there.
  // The waypoints are kept whole, so their list is left out: the API copies them all.
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.duplicate", {
    itineraryId: itineraryFixture.id,
    name: "Mont Blanc Sampler (copy)",
    organizationId: undefined,
    segmentIds: ["seg-a", "seg-b"],
    waypointIds: undefined,
  });
});

test("confirming a copy of the whole itinerary names neither list", () => {
  renderModal(seed());

  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  // Every row ticked is the whole source, which the API copies however long it is: naming
  // the lists would only hold the copy to the ceiling a named list carries.
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.duplicate", {
    itineraryId: itineraryFixture.id,
    name: "Mont Blanc Sampler (copy)",
    organizationId: undefined,
    segmentIds: undefined,
    waypointIds: undefined,
  });
});

test("confirming a copy that keeps no waypoint names an empty list, never none", () => {
  renderModal(seed());

  fireEvent.click(checkbox("Mountain Refuge"));
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  // Leaving the list out would copy every waypoint, the opposite of what the reader chose.
  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.duplicate",
    expect.objectContaining({ segmentIds: undefined, waypointIds: [] }),
  );
});

/** seedLong opens the form over a source holding `segments` segments and `waypoints` waypoints. */
const seedLong = (segments: number, waypoints: number): UiStoreApi => {
  const [segment] = itineraryFixture.segments;
  const [waypoint] = itineraryFixture.waypoints;
  if (segment === undefined || waypoint === undefined) {
    throw new Error("the fixture holds a segment and a waypoint");
  }

  const ui = createUiStore();
  ui.getState().setActiveItinerary({
    ...itineraryFixture,
    segments: Array.from({ length: segments }, (_, index) => ({
      ...segment,
      id: `seg-${index}`,
      name: `Segment ${index}`,
      position: index,
    })),
    waypoints: Array.from({ length: waypoints }, (_, index) => ({
      ...waypoint,
      id: `wp-${index}`,
      name: `Waypoint ${index}`,
    })),
  });
  ui.getState().setItineraryDuplicate({ itineraryId: itineraryFixture.id });

  return ui;
};

test("a whole chain past what a named list may hold still confirms, and a partial one says why it cannot", () => {
  renderModal(seedLong(ceilings.segments + 2, 1));
  const confirm = () => screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement;

  // Every segment kept: no list is sent, so no ceiling applies, however long the chain.
  expect(confirm().disabled).toBe(false);

  // Dropping one end names one segment more than a named list may hold.
  fireEvent.click(checkbox("Segment 0"));
  expect(confirm().disabled).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: "Keep every segment, or at most 1,000 of them.",
  });
  expect(dispatch).not.toHaveBeenCalled();

  // Dropping the next end names exactly as many as it may hold, which confirms.
  fireEvent.click(checkbox("Segment 1"));
  expect(confirm().disabled).toBe(false);
});

test("whole waypoints past what a named list may hold still confirm, and a partial selection says why it cannot", () => {
  renderModal(seedLong(1, ceilings.waypoints + 2));
  const confirm = () => screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement;

  expect(confirm().disabled).toBe(false);

  fireEvent.click(checkbox("Waypoint 0"));
  expect(confirm().disabled).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: "Keep every waypoint, or at most 5,000 of them.",
  });

  fireEvent.click(checkbox("Waypoint 1"));
  expect(confirm().disabled).toBe(false);
  fireEvent.click(confirm());
  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.duplicate",
    expect.objectContaining({ segmentIds: undefined, waypointIds: ["wp-2"] }),
  );
});

/**
 * The host's limit prompt, as a marker rather than as the host's own banner.
 *
 * What the studio owes here is the PLACEMENT: a reader at the ceiling is shown whatever
 * the host has to say about it, and a reader under it is not. What the prompt says is
 * the host's business, and a harness rendering a real one would be asserting an
 * application's copy from inside the studio.
 */
const LIMIT_PROMPT = "the host's limit prompt";
const billingGate: StudioBillingGateSeam = () => ({
  handleRefusal: () => false,
  limitPrompt: <span>{LIMIT_PROMPT}</span>,
});

test("a viewer at the itinerary limit cannot confirm, and is shown the host's prompt", () => {
  agreementLimits.usage = { atLimit: true, count: 2, limit: 2 };

  renderModal(seed());

  // A copy is a NEW itinerary, so it meets the create path's own limit, which the server
  // enforces here as well. Nothing on this form can clear it, so the host's prompt says what
  // the host offers and the confirm names the rule.
  expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(screen.getByText(LIMIT_PROMPT)).toBeTruthy();
  expect(dispatch).not.toHaveBeenCalled();
  // The ceiling asked about is the one of the scope the copy lands in.
  expect(agreementLimits.asked).toContain(null);

  // A reader who cannot confirm still has to see WHAT they cannot copy: that is the
  // whole content of the decision the prompt is about. The header's source
  // line does not read the ceiling at all, so it is present here as it is anywhere else.
  expect(screen.getByText("Mont Blanc Sampler")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "The Climb" })).toBeTruthy();
});

test("the source is named in the studio's own itinerary-identity treatment", () => {
  renderModal(seed());

  // The name field below holds the COPY's name and the user may rewrite it to anything;
  // this block is the only thing on the dialog that keeps saying which itinerary the copy
  // is being made FROM. It renders as the list row and the editor header do (the name
  // over a dimmed distance · ↗ascent line), so the source is recognisable here as the
  // same object the user picked it from.
  expect(screen.getByText("Mont Blanc Sampler")).toBeTruthy();
  expect(screen.getByText(/28[.,]4\s?km/)).toBeTruthy();
  expect(screen.getByText(/1[,.\s]?240\s?m/)).toBeTruthy();

  // It reads the SOURCE, so unticking a row leaves it untouched: the sections below are
  // where the selection is reported.
  fireEvent.click(checkbox("The Climb"));

  expect(screen.getByText("Mont Blanc Sampler")).toBeTruthy();
  expect(screen.getByText(/28[.,]4\s?km/)).toBeTruthy();
});

test("a source that is not the open itinerary is read, not left blank", async () => {
  // The itinerary list's kebab opens this form for any row, so the source is routinely
  // NOT the itinerary in the store. Reading the store alone would leave the name empty and
  // both lists with nothing in them, and the user could not see what they are about to copy.
  sourceRead.data = itineraryFixture;

  renderModal(seedForeign());

  await waitFor(() => expect(screen.getByText("Mont Blanc Sampler")).toBeTruthy());

  expect((screen.getByRole("textbox", { name: /Name/ }) as HTMLInputElement).value).toBe(
    "Mont Blanc Sampler (copy)",
  );
  expect(checkbox("The Climb").checked).toBe(true);
  expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a source with no waypoints shows no waypoint section to choose from", () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary({ ...itineraryFixture, waypoints: [] });
  ui.getState().setItineraryDuplicate({ itineraryId: itineraryFixture.id });

  renderModal(ui);

  // A "Waypoints 0" heading over an empty list is a control stating an absence. The
  // segments section stays: it is the one the copy cannot do without.
  expect(screen.queryByText("Waypoints")).toBeNull();
  expect(screen.getByText("Segments")).toBeTruthy();
  expect(screen.getByText("Mont Blanc Sampler")).toBeTruthy();
});

test("segments are marked required and waypoints are not", () => {
  renderModal(seed());

  // The two sections differ in exactly one way, and the labels say so: a copy of no
  // segments is refused, while any subset of waypoints (none included) is valid.
  // Marking it is what states the rule before the confirm has to refuse it. The dialog
  // renders through a portal, so the query runs on the document rather than the
  // render root.
  const required = [...document.querySelectorAll("label[data-required]")].map(
    (label) => label.textContent,
  );

  expect(required).toEqual(["Name *", "Segments *"]);
  expect(screen.getByText("Waypoints").closest("label")?.hasAttribute("data-required")).toBe(false);
});

test("a section the user has emptied by unticking every row stays put", () => {
  renderModal(seed());

  fireEvent.click(checkbox("Mountain Refuge"));

  // The gate reads the SOURCE, not the selection: dropping the last waypoint must not
  // take the section (and with it the only way back) off the dialog.
  expect(checkbox("Mountain Refuge").checked).toBe(false);
  expect(screen.getByText("Waypoints")).toBeTruthy();
});

test("a source still being read says so and holds the confirm", () => {
  // Nothing to copy yet: every other disabled reason is derived from a selection this
  // form does not have, so the wait leads the chain and the dialog says what it is doing
  // rather than showing two empty lists.
  renderModal(seedForeign());

  // Twice over: the source line stands in for the summary it cannot draw yet, and the
  // same sentence is the confirm's disabled reason (the Tooltip spy renders it inline).
  expect(screen.getAllByText("Loading the itinerary…")).toHaveLength(2);
  expect(tooltipSpy).toHaveBeenCalledWith({ label: "Loading the itinerary…" });
  expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
});

test("a viewer with no limit meets neither gate", () => {
  renderModal(seed());

  // No itinerary limit and no segment limit, so the whole three-segment selection confirms
  // and no prompt is mounted.
  expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(screen.queryByText(LIMIT_PROMPT)).toBeNull();
});

test("the copy defaults to the source's organization when the user can write to it", () => {
  writableOrgs.value = {
    defaultOrganizationId: "00000000-0000-0000-0000-0000000000bb",
    options: [
      { id: "00000000-0000-0000-0000-0000000000bb", label: "Personal", role: null },
      { id: FIXTURE_ORGANIZATION_ID, label: "Alpine Club", role: "admin" },
    ],
    writableOrgIds: new Set([FIXTURE_ORGANIZATION_ID]),
  };

  renderModal(seed());
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  // Staying where the original lives is the unsurprising answer, and the picker is
  // what moves it elsewhere.
  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.duplicate",
    expect.objectContaining({ organizationId: FIXTURE_ORGANIZATION_ID }),
  );
});

test("the copy of a personal itinerary defaults to the personal space", () => {
  // A personal itinerary belongs to no organization, which the read reports as null. Copying
  // in place means copying into the personal space, the roster's option with no role, rather
  // than into whichever organization the default happens to name.
  writableOrgs.value = {
    defaultOrganizationId: FIXTURE_ORGANIZATION_ID,
    options: [
      { id: "00000000-0000-0000-0000-0000000000bb", label: "Personal", role: null },
      { id: FIXTURE_ORGANIZATION_ID, label: "Alpine Club", role: "admin" },
    ],
    writableOrgIds: new Set([FIXTURE_ORGANIZATION_ID]),
  };
  const ui = createUiStore();
  ui.getState().setActiveItinerary({ ...itineraryFixture, organization_id: null });
  ui.getState().setItineraryDuplicate({ itineraryId: itineraryFixture.id });

  renderModal(ui);
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.duplicate",
    expect.objectContaining({ organizationId: "00000000-0000-0000-0000-0000000000bb" }),
  );
});

test("the copy falls back to the default organization when the source's is not writable", () => {
  // A public itinerary is readable across organizations, so the source org is easily
  // one the user has no role in. Defaulting to it there opens the select on a value
  // absent from its own options and sends a copy the server answers with a 403.
  writableOrgs.value = {
    defaultOrganizationId: "00000000-0000-0000-0000-0000000000bb",
    options: [{ id: "00000000-0000-0000-0000-0000000000bb", label: "Personal", role: null }],
    writableOrgIds: new Set(["00000000-0000-0000-0000-0000000000bb"]),
  };

  renderModal(seed());
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.duplicate",
    expect.objectContaining({ organizationId: "00000000-0000-0000-0000-0000000000bb" }),
  );
});

test("the form renders nothing while it is closed", () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itineraryFixture);

  renderModal(ui);

  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a waypoint with no name reads the name the list gives it, not its id", () => {
  // A place created from the add control has no name until one is typed, and every other
  // surface shows its icon's word with its occurrence.
  const ui = createUiStore();
  ui.getState().setActiveItinerary({
    ...itineraryFixture,
    waypoints: itineraryFixture.waypoints.map((waypoint) => ({
      ...waypoint,
      icon: "droplet" as const,
      name: null,
    })),
  });
  ui.getState().setItineraryDuplicate({ itineraryId: itineraryFixture.id });

  renderModal(ui);

  expect(checkbox("Water #1").checked).toBe(true);
  expect(screen.queryByRole("checkbox", { name: "wp-a" })).toBeNull();
});

test("a name typed while the source is still being read is kept when the read lands", () => {
  const ui = seedForeign();
  const view = renderModal(ui);

  // The name field is live during the read, and only the confirm is held.
  fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
    target: { value: "My own copy" },
  });

  sourceRead.data = itineraryFixture;
  view.rerender(modalTree(ui));

  expect((screen.getByRole("textbox", { name: /Name/ }) as HTMLInputElement).value).toBe(
    "My own copy",
  );
  // What the reader did not touch is still seeded from the source.
  expect(checkbox("The Climb").checked).toBe(true);
});

test("an organization picked while the source is still being read is kept when the read lands", () => {
  const personal = "00000000-0000-0000-0000-0000000000bb";
  const trailCrew = "00000000-0000-0000-0000-0000000000cc";
  writableOrgs.value = {
    defaultOrganizationId: personal,
    options: [
      { id: personal, label: "Personal", role: null },
      { id: FIXTURE_ORGANIZATION_ID, label: "Alpine Club", role: "admin" },
      { id: trailCrew, label: "Trail Crew", role: "admin" },
    ],
    writableOrgIds: new Set([FIXTURE_ORGANIZATION_ID, trailCrew]),
  };
  const ui = seedForeign();
  const view = renderModal(ui);

  // The picker is live during the read and opens on the default. The source's own organization
  // is the one the late seed proposes, and the reader chose a third: it decides where the copy
  // is created, so it is theirs to keep.
  const picker = screen.getByRole("combobox", { name: /Organization/ });
  expect((picker as HTMLInputElement).value).toBe("Personal");
  fireEvent.click(picker);
  fireEvent.click(screen.getByRole("option", { name: /Trail Crew/ }));

  sourceRead.data = itineraryFixture;
  view.rerender(modalTree(ui));

  expect((screen.getByRole("combobox", { name: /Organization/ }) as HTMLInputElement).value).toBe(
    "Trail Crew",
  );
  // The read landed: the selection is seeded from the source, and the confirm is live.
  expect(checkbox("The Climb").checked).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.duplicate",
    expect.objectContaining({ organizationId: trailCrew }),
  );
});

test("an organization left alone while the source is being read follows the source's own", () => {
  const personal = "00000000-0000-0000-0000-0000000000bb";
  writableOrgs.value = {
    defaultOrganizationId: personal,
    options: [
      { id: personal, label: "Personal", role: null },
      { id: FIXTURE_ORGANIZATION_ID, label: "Alpine Club", role: "admin" },
    ],
    writableOrgIds: new Set([FIXTURE_ORGANIZATION_ID]),
  };
  const ui = seedForeign();
  const view = renderModal(ui);

  sourceRead.data = itineraryFixture;
  view.rerender(modalTree(ui));

  // Copying in place is the default once the source says where it lives.
  expect((screen.getByRole("combobox", { name: /Organization/ }) as HTMLInputElement).value).toBe(
    "Alpine Club",
  );
});

test("a source that could not be read says so, and stops saying it is loading", () => {
  sourceRead.error = new Error("the read was refused");

  renderModal(seedForeign());

  expect(screen.queryAllByText("Loading the itinerary…")).toHaveLength(0);
  expect(screen.getAllByText(GENERIC_FAILURE).length).toBeGreaterThan(0);
  expect(tooltipSpy).toHaveBeenCalledWith({ label: GENERIC_FAILURE });
  expect((screen.getByRole("button", { name: "Duplicate" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  // The way out stands.
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
});

/** closes counts the dispatches that close the form. */
const closes = (): number =>
  dispatch.mock.calls.filter(
    (call) => (call as unknown[])[0] === "studio.itinerary.duplicate.close",
  ).length;

test("the form opens on its first field, the copy's name", () => {
  renderModal(seed());

  // The focus trap takes the field so marked: without the mark a form opens on its close button.
  expect(screen.getByRole("textbox", { name: /Name/ }).hasAttribute("data-autofocus")).toBe(true);
});

test("a copy left as it was offered closes at once", () => {
  renderModal(seed());

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(closes()).toBe(1);
  expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull();
});

test.each([
  [
    "a rewritten name",
    () =>
      fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
        target: { value: "Winter variant" },
      }),
  ],
  ["a narrowed selection", () => fireEvent.click(checkbox("Mountain Refuge"))],
] as const)("leaving %s asks first, whichever way out is taken", async (_name, change) => {
  renderModal(seed());
  change();

  // Cancel, the close button and Escape are one dismissal.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const question = await screen.findByRole("dialog", { name: "Unsaved changes" });
  expect(closes()).toBe(0);

  fireEvent.click(screen.getByRole("button", { name: "Continue editing" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Unsaved changes" })).toBeNull());
  expect(question.isConnected).toBe(false);

  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("dialog", { name: "Unsaved changes" });
  fireEvent.click(screen.getByRole("button", { name: "Discard & leave" }));

  expect(closes()).toBe(1);
});
