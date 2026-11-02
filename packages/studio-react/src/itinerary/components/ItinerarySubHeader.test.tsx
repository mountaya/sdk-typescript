// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import {
  collabResourceKey,
  createStaticViewer,
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  ToolBus,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioHostRegistryProvider } from "../../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";
import { ItinerarySubHeader } from "./ItinerarySubHeader.js";

// No peer-name seam is supplied, which is the studio's own unnamed-peer answer: the band's
// contested branch is the one that matters here, and it reads the same whether the name
// resolves or not; only the wording of the reason changes.

// The band states how old the live version is, which is a reading of the clock, so the
// clock is pinned three days past the fixture's publication. Only Date is faked: the
// timers React and Mantine schedule stay real, which keeps rendering ordinary.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-04T10:00:00Z"));
});

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

/**
 * itinerary builds the slice of the open itinerary the band reads: its id, and the two
 * publication fields publicationStateOf folds into a state.
 */
const itinerary = (fields: Partial<ItineraryWithDetails>): ItineraryWithDetails =>
  ({
    created_by: { id: "user-1" },
    has_unpublished_changes: false,
    id: "itin-1",
    organization_id: "org-1",
    published_at: new Date("2026-02-01T10:00:00Z"),
    segments: [],
    status: "published",
    ...fields,
  }) as ItineraryWithDetails;

/**
 * mount renders the band over a real bus and a real ui store, so the publish it offers
 * is dispatched through the same seam every other studio action uses and the blockers
 * are read from the same store the editor writes. The publish name is intercepted and
 * every other dispatch falls through, so nothing else in the studio is stubbed out.
 */
const mount = (options: {
  agentDriving?: boolean;
  itinerary: ItineraryWithDetails;
  peerLock?: boolean;
  /**
   * Mount a roster that calls the fixture's organization PERSONAL.
   *
   * Without it the band reads the inert roster, where only an ABSENT id is personal: the
   * right default for a consumer with no shared root, and why every other case here
   * reaches the publish action with a plain `org-1`.
   */
  personalScope?: boolean;
  /**
   * The organizations the reader holds a write role in, as a roster the host states. Left out,
   * the host states no roster and no role is asked.
   */
  writableOrgIds?: readonly string[];
  /**
   * Mount a viewer who does not hold `publish`: an organization whose agreement does not include
   * Map Publishing. Left out, the viewer holds it, as every case reaching the act needs.
   */
  withoutPublish?: boolean;
}) => {
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  registerStudioTools(bus, createStudioHandlers());

  const ui = createUiStore();
  ui.setState((state) => ({
    ...state,
    activeItinerary: options.itinerary,
    agentDriving: options.agentDriving ?? false,
    collabByResource: options.peerLock
      ? {
          [collabResourceKey({ id: options.itinerary.id, kind: "itineraries" })]: {
            locks: { "segment:seg-1": "peer-9" },
            peerDrafts: {},
            peers: {},
          },
        }
      : {},
  }));

  const ctx: StudioToolContext = {
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui,
    viewer: createStaticViewer({
      hasEntitlement: (entitlement) => entitlement === "publish" && !options.withoutPublish,
    }),
  };

  const registry = fakeStudioHostRegistry({ bus });

  // The two publication verbs are intercepted and everything else falls through. Both need a
  // persistence seam this harness does not wire, so the real handlers would answer `no-api`
  // and the band would report a failure the test never asked about.
  const real = bus.dispatch.bind(bus);
  const dispatch = vi
    .spyOn(bus, "dispatch")
    .mockImplementation((dispatchCtx, name, input) =>
      name === "studio.itinerary.publish" || name === "studio.itinerary.unpublish"
        ? Promise.resolve({ ok: true, summary: "Done." })
        : real(dispatchCtx, name as never, input as never),
    );

  const organizations = {
    isPersonalScope: (id: string | null | undefined) =>
      id === null ||
      id === undefined ||
      (options.personalScope === true && id === options.itinerary.organization_id),
    readable: { isPending: false, options: [] },
    writable: {
      defaultOrganizationId: null,
      options: [],
      writableOrgIds: new Set<string>(options.writableOrgIds ?? []),
    },
  } as StudioOrganizations;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>
      <MantineProvider>
        <StudioHostRegistryProvider registry={registry}>
          {options.personalScope || options.writableOrgIds !== undefined ? (
            <StudioOrganizationsProvider organizations={organizations}>
              {children}
            </StudioOrganizationsProvider>
          ) : (
            children
          )}
        </StudioHostRegistryProvider>
      </MantineProvider>
    </StudioProvider>
  );

  render(<ItinerarySubHeader />, { wrapper });

  return { ctx, dispatch };
};

test("names the draft state and offers the act that changes it", () => {
  mount({ itinerary: itinerary({ published_at: null, status: "draft" }) });

  expect(screen.getByText("Draft")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
});

test("a never-published itinerary states no age", () => {
  mount({ itinerary: itinerary({ published_at: null, status: "draft" }) });

  // There is no live version to be old, so the line is the state word alone rather than
  // the word followed by a dangling separator.
  expect(screen.queryByText(/ago/)).toBeNull();
});

test("names unpublished edits beside how old the live version is", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  // The state in a word, then the age of what the public sees: the same value · value
  // idiom the itinerary and segment rows read in, rather than a filled badge over a
  // sentence that repeats the badge's own word back at the reader.
  expect(screen.getByText("Modified")).not.toBeNull();
  expect(screen.getByText(/3 days ago/)).not.toBeNull();
});

test("the verb is the whole label: the line beside it already says what changed", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  // "Publish changes" beside a line reading "Modified" would say the same thing twice, in
  // the widest ink on the panel.
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish changes" })).toBeNull();
});

test("stays mounted with the action stood down once there is nothing left to publish", () => {
  mount({ itinerary: itinerary({}) });

  // A band that unmounted here would make the segment list jump up the panel the moment a
  // publish lands and jump back down on the next edit. A row that moves under the user is
  // worse than a row saying "everything is live".
  expect(screen.getByText("Published")).not.toBeNull();
  expect(screen.getByText("Up to date")).not.toBeNull();
});

test("a settled itinerary swaps the verb for a positive status", () => {
  mount({ itinerary: itinerary({}) });

  // An upload arrow over "Publish" on a control that cannot be pressed reads as a
  // primary action the panel has broken. With nothing left to push, the control becomes
  // the lime checked pill the studio draws for a settled, locked state. It NAMES no
  // publish, which is the part that matters; what it does answer is the withdrawal below.
  expect(screen.getByText("Up to date")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
});

test("the settled pill is status, not a control", async () => {
  const { dispatch } = mount({ itinerary: itinerary({}) });

  // Withdrawal belongs to the itinerary action menu, one row above in the header. A dropdown
  // here holding that one act would put the same verb on screen twice, one row apart, so the
  // pill answers no press at all: a div, out of the tab order, with nothing behind it.
  expect(screen.getByText("Up to date")).not.toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(document.querySelector("[aria-haspopup]")).toBeNull();

  await act(async () => {
    fireEvent.click(screen.getByText("Up to date"));
  });

  expect(dispatch).not.toHaveBeenCalled();
});

test("the settled pill reads the same while the co-pilot is driving", () => {
  mount({ agentDriving: true, itinerary: itinerary({}) });

  // It answers no press, so a run in progress changes nothing here. The stand-down
  // that IS conditional is the publish verb's, asserted below.
  expect(screen.getByText("Up to date")).not.toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

test("the band offers no withdrawal in any state", async () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  // The band names the state and offers the one act that settles it. Taking an itinerary back
  // off the public web is the itinerary action menu's, so nothing here reaches it.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  });

  expect(screen.queryByRole("menuitem", { name: "Unpublish itinerary" })).toBeNull();
});

test("an itinerary with work outstanding keeps the verb", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  // The swap is settled-only: as soon as an edit lands there IS something to push, so
  // the control goes back to naming the act.
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Up to date" })).toBeNull();
});

test("publishes the open itinerary", async () => {
  const { ctx, dispatch } = mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  await act(async () => {
    screen.getByRole("button", { name: "Publish" }).click();
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.publish", {
    itineraryId: "itin-1",
  });
});

test("stands the action down while the co-pilot is driving", () => {
  mount({ agentDriving: true, itinerary: itinerary({ has_unpublished_changes: true }) });

  // The same precondition the tool re-checks and the server enforces; refusing here
  // saves a doomed round-trip.
  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("stands the action down while a collaborator holds part of the itinerary", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }), peerLock: true });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("renders nothing when no itinerary is open", () => {
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  registerStudioTools(bus, createStudioHandlers());
  const ctx: StudioToolContext = {
    bus,
    capabilities: new Set(["authenticated", "editor"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: createStaticViewer(),
  };

  const { container } = render(<ItinerarySubHeader />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ context: ctx, store: ctx.ui }}>
        <MantineProvider>
          <StudioHostRegistryProvider registry={fakeStudioHostRegistry({ bus })}>
            {children}
          </StudioHostRegistryProvider>
        </MantineProvider>
      </StudioProvider>
    ),
  });

  // MantineProvider emits a <style> element, so the band's absence is asserted by the
  // copy it would have rendered rather than by an empty container.
  expect(container.querySelector("button")).toBeNull();
  expect(screen.queryByText("Draft")).toBeNull();
});

test("the state and the act on it share one row", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  // What the public sees and the button that changes it are one thought, so they are
  // one row rather than three (a badge, a button, and a sentence beneath) on a
  // decision that is a glance.
  // The status is a Group of its own (mark + word + age), so the band is the nearest
  // ancestor that pushes its two ends apart rather than the nearest Group.
  const publish = screen.getByRole("button", { name: "Publish" });
  const row = screen.getByText("Modified").closest("[style*='space-between']");

  expect(row?.contains(publish)).toBe(true);
  expect((row as HTMLElement).style.getPropertyValue("--group-justify")).toBe("space-between");
});

test("the explanation is the status line's tooltip, not a line of its own", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }) });

  // The sentence is what a reader consults, not what they read every time: the state is
  // already legible from the mark and the word, so restating it in prose under them would
  // be the band saying "modified" for the third time in one strip.
  expect(screen.queryByText("Edited since you last published.")).toBeNull();
});

// A PERSONAL itinerary can never be published, so the band shows a state rather than an act.
// The three assertions below are one claim each, and the third is the one that matters: a
// control that looks disabled but still dispatches is worse than no control.

test("a personal itinerary shows a state pill where the publish action would be", () => {
  mount({
    itinerary: itinerary({ published_at: null, status: "draft" }),
    personalScope: true,
  });

  // The status beside it still reads Draft, which is true and stays true: the itinerary has no
  // publication, and the reason it has none is what the pill adds.
  expect(screen.getByText("Draft")).not.toBeNull();
  expect(screen.getByText("Personal")).not.toBeNull();
});

test("a personal itinerary offers no publish button at all", () => {
  mount({
    itinerary: itinerary({ published_at: null, status: "draft" }),
    personalScope: true,
  });

  // Not a DISABLED Publish: gray and dimmed reads as a primary action the panel has broken,
  // which is the same reason the settled state rejects one. There is nothing here to fix.
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("nothing is dispatched from a personal itinerary's band", () => {
  const { dispatch } = mount({
    itinerary: itinerary({ published_at: null, status: "draft" }),
    personalScope: true,
  });

  // The pill is `component="div"`, so it is not in the tab order and answers no click. Clicking
  // it must reach the bus with nothing, which is what makes it a state rather than a control.
  fireEvent.click(screen.getByText("Personal"));

  expect(dispatch).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.itinerary.publish",
    expect.anything(),
  );
});

test("an organization's itinerary still reaches the publish action", () => {
  // The control that proves the pill above is per-RESOURCE rather than a band that offers no
  // publishing at all: same mount, same fixture, one roster different.
  mount({ itinerary: itinerary({ published_at: null, status: "draft" }) });

  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
  expect(screen.queryByText("Personal")).toBeNull();
});

test("a member whose role reads only is told what the public sees and offered no act", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }), writableOrgIds: [] });

  // Publishing writes the itinerary, which a viewer of its organization may not do: the state
  // stays, in its band, and nothing is offered to change it.
  expect(screen.getByText("Modified")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("a viewer without the publish entitlement is told what the public sees and offered no act", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }), withoutPublish: true });

  // An organization whose agreement does not include Map Publishing publishes nothing the public
  // is served: the state stays, at the band's height, and nothing is offered to change it.
  expect(screen.getByText("Modified")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("a member who holds a write role in the owning organization is offered the act", () => {
  mount({ itinerary: itinerary({ has_unpublished_changes: true }), writableOrgIds: ["org-1"] });

  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
});
