// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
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

import { StudioBillingGateProvider } from "../../headless/providers/billingGate.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { UnpublishedPanel } from "./UnpublishedPanel.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

/** The id the host's roster below reads as the personal scope, which publishes nothing. */
const PERSONAL_ORG_ID = "personal";

/**
 * The host's roster: the predicate this panel reads, and a reader who holds a write role in
 * `org-1` unless a case names other organizations.
 */
const rosterOf = (writableOrgIds: readonly string[] = ["org-1"]) =>
  ({
    isPersonalScope: (id: string | null | undefined) =>
      id === null || id === undefined || id === PERSONAL_ORG_ID,
    readable: { isPending: false, options: [] },
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
  }) as StudioOrganizations;

const mount = (
  options: {
    organizationId?: string | null;
    /** Mount a viewer whose organization's agreement does not include Map Publishing. */
    withoutPublish?: boolean;
    writableOrgIds?: readonly string[];
  } = {},
) => {
  const organizations = rosterOf(options.writableOrgIds);
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  registerStudioTools(bus, createStudioHandlers());
  const ctx: StudioToolContext = {
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: createStaticViewer({
      hasEntitlement: (entitlement) => entitlement === "publish" && !options.withoutPublish,
    }),
  };

  const real = bus.dispatch.bind(bus);
  const dispatch = vi
    .spyOn(bus, "dispatch")
    .mockImplementation((dispatchCtx, name, input) =>
      name === "studio.itinerary.publish"
        ? Promise.resolve({ ok: true, summary: "Published." })
        : real(dispatchCtx, name as never, input as never),
    );

  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider>
      <StudioProvider data={{ bus: bus, context: ctx, store: ctx.ui }}>
        <StudioOrganizationsProvider organizations={organizations}>
          <StudioBillingGateProvider
            seam={() => ({
              handleRefusal: () => false,
              publicationPrompt: <p>Create an organization</p>,
            })}
          >
            {children}
          </StudioBillingGateProvider>
        </StudioOrganizationsProvider>
      </StudioProvider>
    </MantineProvider>
  );

  render(<UnpublishedPanel itineraryId="itin-1" organizationId={options.organizationId} />, {
    wrapper,
  });

  return { ctx, dispatch };
};

test("the panel names the cause and offers the one act that fixes it", () => {
  mount({ organizationId: "org-1" });

  // It stands in for a preview the wizard cannot render. A publisher meeting a blank
  // panel here would ship a snippet that serves an empty map, so the dead end has to
  // state why it is one.
  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(
    screen.getByText(
      "This itinerary has never been published, so there is nothing for visitors to see. Publish it to continue.",
    ),
  ).not.toBeNull();
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
});

test("it leads with the same badge the editor sidenav shows", () => {
  mount({ organizationId: "org-1" });

  // A publisher who has just read "Draft" in the sidenav must meet the same word here
  // rather than having to work out that the two describe one state.
  expect(screen.getByText("Draft")).not.toBeNull();
});

test("the action publishes the itinerary the panel was given", async () => {
  const { ctx, dispatch } = mount({ organizationId: "org-1" });

  await act(async () => {
    screen.getByRole("button", { name: "Publish" }).click();
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.publish", {
    itineraryId: "itin-1",
  });
});

// A PERSONAL itinerary keeps the panel's shape and drops its act. Publishing is not merely
// unavailable now, it is unavailable at all, so offering the button would make this a dead
// end one click deeper rather than none.

test("a personal itinerary is told the rule instead of offered the act", () => {
  mount({ organizationId: PERSONAL_ORG_ID });

  expect(screen.getByText("This itinerary is personal")).not.toBeNull();
  expect(
    screen.getByText(
      "Only an organization's itineraries can be published, and this one is personal.",
    ),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("the host's own prompt takes the button's place", () => {
  mount({ organizationId: PERSONAL_ORG_ID });

  // What a host offers a personal itinerary's publisher is the host's to say, so the studio
  // places the host's node and writes none of it.
  expect(screen.getByText("Create an organization")).not.toBeNull();
});

test("a loaded draft that names no organization is personal: the rule, the host's prompt, no act", () => {
  // Null is an answer, not the lack of one: a personal resource names no organization on the
  // wire, and the studio refuses `studio.itinerary.publish` for it. A button offered here would
  // be a dead end one click deeper.
  const { dispatch } = mount({ organizationId: null });

  expect(screen.getByText("This itinerary is personal")).not.toBeNull();
  expect(screen.getByText("Create an organization")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

test.each([[undefined], [""]])(
  "an unanswered owner (%s) still offers publishing",
  (organizationId) => {
    // An id left out, or the empty string a surface yields mid-read, means the question has
    // not been answered. Reading that as a refusal would put this in front of every reader for
    // the length of their own fetch, and would withhold publishing outright from a host that
    // states no owner at all.
    mount({ organizationId });

    expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
    expect(screen.queryByText("This itinerary is personal")).toBeNull();
  },
);

test("a viewer without the publish entitlement is told why and offered no act", () => {
  mount({ organizationId: "org-1", withoutPublish: true });

  // An organization whose agreement does not include Map Publishing publishes nothing the
  // public is served, so the panel states the cause and offers nothing to press.
  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("a member whose role reads only is told why and offered no act", () => {
  // Publishing writes the itinerary, which a viewer of its organization may not do.
  mount({ organizationId: "org-1", writableOrgIds: [] });

  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});
