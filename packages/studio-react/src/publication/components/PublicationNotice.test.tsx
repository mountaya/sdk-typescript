// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { StudioToolContext, ToolBus } from "@mountaya/studio";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";

const ITINERARY_ID = "itin-1";

const studio = vi.hoisted(() => ({
  value: undefined as { bus: ToolBus<StudioToolContext>; ctx: StudioToolContext } | undefined,
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
// What the viewer holds, read by the notice's act. A case that withholds Map Publishing empties it.
const held = vi.hoisted(() => ({ entitlements: new Set<string>(["publish"]) }));
vi.mock("../../headless/hooks/useStudioEntitlement.js", () => ({
  useStudioEntitlement: (entitlement: string) => held.entitlements.has(entitlement),
}));
const { PublicationNotice } = await import("./PublicationNotice.js");

afterEach(cleanup);

const dispatch = vi.fn(async (_ctx: StudioToolContext, _name: string, _input: unknown) => ({
  ok: true as const,
  summary: "",
}));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx = {} as StudioToolContext;
studio.value = { bus, ctx };

beforeEach(() => {
  dispatch.mockClear();
  held.entitlements = new Set(["publish"]);
});

/**
 * The host's roster: a reader who holds a write role in the organizations it names, and reads
 * every other one.
 */
const rosterOf = (writableOrgIds: readonly string[]) =>
  ({
    isPersonalScope: (id: string | null | undefined) => id === null || id === undefined,
    readable: { isPending: false, options: [] },
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
  }) as StudioOrganizations;

const renderNotice = (
  state: "dirty" | "unpublished" = "dirty",
  options: { organizationId?: string | null | undefined; writableOrgIds?: readonly string[] } = {},
) => {
  const notice = (
    <PublicationNotice
      itineraryId={ITINERARY_ID}
      organizationId={options.organizationId}
      state={state}
    />
  );

  return render(
    <MantineProvider>
      {options.writableOrgIds === undefined ? (
        notice
      ) : (
        <StudioOrganizationsProvider organizations={rosterOf(options.writableOrgIds)}>
          {notice}
        </StudioOrganizationsProvider>
      )}
    </MantineProvider>,
  );
};

test("it says what sits beside it is the published itinerary, not the draft", () => {
  renderNotice();

  // The divergence is invisible otherwise: every surface this rides on acts on the
  // publication, so one that stopped matching the editor reads as a bug rather than a
  // caveat. The sentence names no particular surface, because the point is that a
  // publisher meets the same words on the link, the file, the print and the preview.
  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).toBeTruthy();
});

test("the never-published state names its own reason and its own verb", () => {
  renderNotice("unpublished");

  // The surfaces that produce an artifact from nothing block instead; a share link is
  // still worth handing out, so it carries this line and stays usable.
  expect(
    screen.getByText(
      "This itinerary has never been published. Visitors will see nothing until you publish it.",
    ),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Publish$/ })).toBeTruthy();
});

test("its action publishes the itinerary through the bus", () => {
  renderNotice();

  fireEvent.click(screen.getByRole("button", { name: /Publish changes/ }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.publish", {
    itineraryId: ITINERARY_ID,
  });
});

test("it stays one line: a caveat, not an alarm", () => {
  renderNotice();

  // Nothing here is broken and the wizard is still usable, so the notice carries no
  // heading of its own: a title would give it the weight of an error and take the
  // room the preview needs.
  const alert = document.querySelector("[class*=mantine-Alert-title]");

  expect(alert).toBeNull();
});

test("a viewer without the publish entitlement reads the line and is offered no act", () => {
  held.entitlements = new Set();
  renderNotice();

  // An organization whose agreement does not include Map Publishing publishes nothing the
  // public is served: the caveat stays true, and there is nothing to press.
  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

test("a member whose role only reads is offered no act, though the organization holds publish", () => {
  // The entitlement authorizes nothing by itself: publishing writes the itinerary, and the
  // server refuses a viewer of its organization. A button here would be a 403 one click deep.
  renderNotice("dirty", { organizationId: "org-1", writableOrgIds: [] });

  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

test("a member who may edit the itinerary is offered the act", () => {
  renderNotice("dirty", { organizationId: "org-1", writableOrgIds: ["org-1"] });

  fireEvent.click(screen.getByRole("button", { name: /Publish changes/ }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.publish", {
    itineraryId: ITINERARY_ID,
  });
});

test("a writer of another organization is offered no act on this one", () => {
  renderNotice("unpublished", { organizationId: "org-1", writableOrgIds: ["org-2"] });

  expect(screen.queryByRole("button")).toBeNull();
});

test.each([
  ["omitted", undefined],
  ["mid-read", ""],
] as const)("an owner not known yet (%s) is no refusal, and the act is offered", (_label, id) => {
  // The owner arrives with the itinerary's own read: refusing until then would hide the act
  // from every editor for the length of that fetch.
  renderNotice("dirty", { organizationId: id, writableOrgIds: [] });

  expect(screen.getByRole("button", { name: /Publish changes/ })).toBeTruthy();
});

test("a reader who may edit but lacks the publish entitlement is still offered no act", () => {
  held.entitlements = new Set();
  renderNotice("dirty", { organizationId: "org-1", writableOrgIds: ["org-1"] });

  expect(screen.queryByRole("button")).toBeNull();
});
