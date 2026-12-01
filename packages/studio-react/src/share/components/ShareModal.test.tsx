// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";
import { MountayaProvider } from "@mountaya/client-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  type ShareLinkTarget,
  type StudioToolContext,
  shareLinkScope,
  type ToolBus,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import type { ShareLinkReadResult } from "@mountaya/studio/engines";

import { StudioOrganizationsProvider } from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia; happy-dom omits it.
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

/**
 * publication is the itinerary's publication state, which the modal reads off the DRAFT
 * (the only copy that can report it) while rendering the PUBLICATION. Published and
 * current by default: that is the state with no caveat to make, and it keeps the tests
 * about the link and its lifecycle from having to restate the publication story.
 */
const publication = vi.hoisted(() => ({
  current: { has_unpublished_changes: false, status: "published" as "draft" | "published" },
}));

/**
 * organizationId is the organization that owns the itinerary, read off the DRAFT like its
 * author. `null` is a PERSONAL itinerary, owned by no organization: the spelling the API
 * uses, and the one that decides there is no link to read or create.
 */
const organizationId = vi.hoisted(() => ({ current: "org-1" as string | null }));

/** draftLoading holds every read in flight, so a test sees the dialog before the draft lands. */
const draftLoading = vi.hoisted(() => ({ current: false }));

/** draftFailed fails every read, so a test sees the dialog over a record that never answered. */
const draftFailed = vi.hoisted(() => ({ current: false }));

/**
 * viewerId is the signed-in user the manage capability compares with the author. Nobody by
 * default, so the lifecycle tests reach the controls through the write role alone; the
 * personal-itinerary tests sign in as its author, the one caller its link answers to.
 */
const viewerId = vi.hoisted(() => ({ current: null as string | null }));

// The studio's rule for whether a resource can hold a link runs as it is, and is observed: the
// dialog reads its scope there, and a case asserts what it was asked.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const studio = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...studio, shareLinkScope: vi.fn(studio.shareLinkScope) };
});

vi.mock("../../headless/hooks/useStudioUserId.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioUserId.js")>()),
  useStudioUserId: () => viewerId.current,
}));

/**
 * The answers of the link-lifecycle tools, each in its own holder so a test can turn one into a
 * refusal without touching the others. They are ToolResults, not mutation callbacks: the dialog
 * dispatches through the bus, so what it reacts to is the result shape, including the codes only
 * the bus can produce (a cancelled confirm).
 */
const mintResult = vi.hoisted(() => ({
  current: { data: { shareToken: "share_minted" }, ok: true, summary: "" } as ToolResult,
}));
const rotateResult = vi.hoisted(() => ({
  current: { data: { shareToken: "share_rotated" }, ok: true, summary: "" } as ToolResult,
}));
const disableResult = vi.hoisted(() => ({ current: { ok: true, summary: "" } as ToolResult }));

/** readResult is what the read on open answers: the link set, `null` for none, or a refusal. */
const readResult = vi.hoisted(() => ({
  current: { ok: true, token: "share_minted" } as ShareLinkReadResult,
}));

/** pendingRead holds the read on open forever, so the dialog stays on its skeleton. */
const pendingRead = vi.hoisted(() => ({ current: false }));

/**
 * read stands in for the studio's read of a share link, the one the dialog hands its engine. A
 * read is no dispatch, so it is recorded apart from the bus: opening the dialog sends it and no
 * verb at all.
 */
const read = vi.hoisted(() =>
  vi.fn(
    async (_context: StudioToolContext, _target: ShareLinkTarget): Promise<ShareLinkReadResult> =>
      pendingRead.current ? await new Promise<ShareLinkReadResult>(() => {}) : readResult.current,
  ),
);

vi.mock("@mountaya/studio/handlers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/studio/handlers")>()),
  readShareLink: read,
}));

/**
 * confirmGate stands in for the studio's confirm surface, which the bus awaits INSIDE
 * dispatch and before the handler runs. A test swaps it to refuse, or to hold the
 * prompt open, so the dialog's behaviour around a decision the user has not made yet
 * is exercised rather than assumed.
 */
const confirmGate = vi.hoisted(() => ({ current: async (): Promise<boolean> => true }));

// TWO reads: the draft answers the publication state, the publication answers the
// header subject and the caption. A cached read resolves both synchronously here so
// they render alongside the link. Only the draft carries the state fields, and that
// asymmetry IS the reason the modal keeps reading it.
//
// The published read is GATED on that state: the hook passes an undefined id when
// nothing is live, so this fake honours the gate rather than answering every call. A
// never-published itinerary therefore has no publication to name or to caption,
// which is the whole point of that branch.
// The publish act the publication surfaces offer is the `publish` entitlement's, which this
// harness's context carries no viewer to answer: a member who holds it is the case here.
vi.mock("../../headless/hooks/useStudioEntitlement.js", () => ({
  useStudioEntitlement: (entitlement: string) => entitlement === "publish",
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (id: string | undefined, surface?: string) => ({
    data:
      id === undefined || draftLoading.current || draftFailed.current
        ? undefined
        : {
            ascent: 3680,
            // The author and owning organization are what the dialog derives the share grant
            // from: reading, creating, resetting and revoking a link all take a write role in the
            // organization that owns it.
            created_by: { id: "user-1" },
            description: "A scenic ridge loop",
            distance: 42900,
            name: "Rugged Loop",
            organization_id: organizationId.current,
            ...(surface === "published" ? {} : publication.current),
          },
    isError: id !== undefined && draftFailed.current,
  }),
}));

/**
 * writableOrgIds is the set the manage capability reads, which decides whether the
 * reset/revoke controls are live. An owner of the itinerary's organization by default (the
 * capability every lifecycle test below assumes), with one test dropping to a viewer to prove
 * the controls are disabled rather than withheld.
 *
 * The SET rather than a membership list, because that is the seam's shape: which
 * memberships are active and which roles write are the host's rules, and the
 * studio receives the answer. A test driving the raw memberships would drive a
 * derivation that does not run on this side.
 */
const writableOrgIds = vi.hoisted(() => ({ current: new Set<string>(["org-1"]) }));

// notifySuccess writes through Mantine notifications (a portal + provider the test
// does not mount); spy it so the lifecycle flows can assert the toast fired.
const notifySuccess = vi.hoisted(() => vi.fn());
const notifyError = vi.hoisted(() => vi.fn());
const notifyWarning = vi.hoisted(() => vi.fn());

/**
 * dispatch is the recording bus every action in this dialog runs through: the create, the
 * reset, the revoke, and the close. It answers each share-link tool from its
 * own holder, so a test drives one verb's outcome by setting a ToolResult rather than
 * by faking a mutation's callbacks. The confirm gate lives on the real bus, which is
 * why cancelling shows up here as a `confirmation-denied` result.
 */
const dispatch = vi.hoisted(() =>
  vi.fn(async (dispatchCtx: StudioToolContext, name: string): Promise<ToolResult> => {
    // Both management verbs declare requiresConfirmation, and the real bus awaits the
    // context's confirm HERE, before the handler runs, which is the whole reason the
    // dialog layers a context of its own over the dispatch. Running the gate in the
    // stub keeps that ordering real: without it the spinner timing and the cancelled
    // path would both be asserted against a bus that never asks anything.
    if (name === "studio.shareLink.rotate" || name === "studio.shareLink.disable") {
      const approved = await dispatchCtx.confirm?.({
        description: "",
        input: {},
        name,
      });
      if (!approved) {
        return {
          code: "confirmation-denied",
          error: `confirmation required, not granted: ${name}`,
          ok: false,
        };
      }
    }

    if (name === "studio.shareLink.mint") {
      return mintResult.current;
    }

    if (name === "studio.shareLink.rotate") {
      return rotateResult.current;
    }

    if (name === "studio.shareLink.disable") {
      return disableResult.current;
    }

    return { ok: true, summary: "" };
  }),
);
/**
 * APP_ORIGIN is the published origin the link is built from: a seam the host declares rather
 * than a build-time constant, so this harness states it instead of inheriting an env mock.
 */
const APP_ORIGIN = "https://app.test";

const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx = { confirm: async () => await confirmGate.current() } as unknown as StudioToolContext;

/**
 * confirmingCtx matches the context the dialog layers over the studio's for a confirmed
 * verb: the base, with a confirm of its own on top. That layer is what moves the
 * button's spinner from "a prompt is open" to "the request is running", so a dispatch
 * arriving with the BARE context would be the bug, not a detail.
 */
const confirmingCtx = expect.objectContaining({ confirm: expect.any(Function) });

// The view variant is controlled: the share nav owns its open state and close handler,
// so this spy stands in for that handler to assert the view path closes without the bus.
const onClose = vi.fn();

const { ShareModal } = await import("./ShareModal.js");
const { ShareViewModal } = await import("./ShareViewModal.js");

/**
 * renderModal seeds a UI store with an open share target and mounts the modal inside
 * the Mantine + locale scaffolding. env="test" disables Mantine transitions so the
 * modal mounts synchronously in happy-dom.
 */
const renderModal = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().setShare({ id: "itin-1", kind: "itinerary" });

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MountayaProvider
        client={
          new Mountaya({ baseUrls: { rest: "http://test.local" }, credential: { cookie: true } })
        }
      >
        <StudioOrganizationsProvider
          organizations={{
            isPersonalScope: (id) => id === null || id === undefined,
            readable: { isPending: false, options: [] },
            writable: {
              defaultOrganizationId: null,
              options: [],
              writableOrgIds: writableOrgIds.current,
            },
          }}
        >
          <StudioProvider
            behavior={{ appOrigin: APP_ORIGIN }}
            data={{ bus: bus, context: ctx, store: store }}
          >
            <MantineProvider env="test">
              <ShareModal />
            </MantineProvider>
          </StudioProvider>
        </StudioOrganizationsProvider>
      </MountayaProvider>
    </QueryClientProvider>,
  );

  return store;
};

/**
 * makeItinerary builds the active itinerary the view modal reads its social caption
 * from: a distinctive name and description so the tests can assert neither renders as
 * standalone text once the preview card is gone.
 */
const makeItinerary = (): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 3680,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "A scenic ridge loop",
  distance: 42900,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Rugged Loop",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

vi.mock("../../headless/providers/notify.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/notify.js")>()),
  // The toasts arrive on the studio's own seam, so the override names the module
  // that owns the seam rather than the application's notification helpers: on those it
  // would intercept nothing and the silent default would swallow every report.
  useStudioNotify: () => ({ error: notifyError, success: notifySuccess, warning: notifyWarning }),
}));

/**
 * renderViewModal seeds the store's active itinerary and mounts the visitor-facing
 * dialog, controlled open with a spy close handler, inside the same scaffolding as the
 * owner render. The target and share token arrive as props off the followed link, so
 * nothing is read or created.
 */
const renderViewModal = () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MountayaProvider
        client={
          new Mountaya({ baseUrls: { rest: "http://test.local" }, credential: { cookie: true } })
        }
      >
        <StudioProvider
          behavior={{ appOrigin: APP_ORIGIN }}
          data={{ bus: bus, context: ctx, store: store }}
        >
          <MantineProvider env="test">
            <ShareViewModal
              name="Rugged Loop"
              onClose={onClose}
              opened
              shareToken="share_view"
              target={{ id: "itin-1", kind: "itinerary" }}
            />
          </MantineProvider>
        </StudioProvider>
      </MountayaProvider>
    </QueryClientProvider>,
  );

  return store;
};

/**
 * renderCollectionViewModal mounts the SAME visitor dialog for a collection link. The
 * store's active-itinerary slot is left empty on purpose: a collection link activates
 * no single itinerary (the map IS the collection), which is what withholds the social
 * caption, since a collection has no one distance or ascent to boast.
 */
const renderCollectionViewModal = () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MountayaProvider
        client={
          new Mountaya({ baseUrls: { rest: "http://test.local" }, credential: { cookie: true } })
        }
      >
        <StudioProvider
          behavior={{ appOrigin: APP_ORIGIN }}
          data={{ bus: bus, context: ctx, store: createUiStore() }}
        >
          <MantineProvider env="test">
            <ShareViewModal
              name="Weekend rides"
              onClose={onClose}
              opened
              shareToken="share_view"
              target={{ id: "col-1", kind: "collection" }}
            />
          </MantineProvider>
        </StudioProvider>
      </MountayaProvider>
    </QueryClientProvider>,
  );
};

/** target is the kind-typed handle every share-link dispatch carries. */
const target = { id: "itin-1", kind: "itinerary" };

beforeEach(() => {
  notifySuccess.mockReset();
  notifyError.mockReset();
  dispatch.mockClear();
  read.mockClear();
  onClose.mockClear();
  pendingRead.current = false;
  // Approved by default: the confirm is the bus's gate, not the behaviour under test in
  // most of these, so only the cancel and the spinner-timing tests replace it.
  confirmGate.current = async () => true;
  readResult.current = { ok: true, token: "share_minted" };
  mintResult.current = { data: { shareToken: "share_minted" }, ok: true, summary: "" };
  rotateResult.current = { data: { shareToken: "share_rotated" }, ok: true, summary: "" };
  disableResult.current = { ok: true, summary: "" };
  writableOrgIds.current = new Set<string>(["org-1"]);
  publication.current = { has_unpublished_changes: false, status: "published" };
  organizationId.current = "org-1";
  draftLoading.current = false;
  draftFailed.current = false;
  viewerId.current = null;
});

test("reads the link once on open, writes nothing, and shows the copyable link", async () => {
  renderModal();

  // The read fires exactly once on open (latched), kind-typed, and the token it finds drives
  // the link. Opening creates no link: no verb is dispatched.
  const link = await screen.findByDisplayValue(
    "https://app.test/studio/share?itinerary_id=itin-1&share_token=share_minted",
  );
  expect(read.mock.calls).toEqual([[ctx, target]]);
  expect(dispatch).not.toHaveBeenCalled();
  expect((link as HTMLInputElement).readOnly).toBe(true);
  // The copy affordance sits beside the link.
  expect(screen.getByRole("button", { name: "Copy share link" })).toBeTruthy();
  // The header names the publication the link hands over, not a sentence restating
  // the title: the caveat about what a visitor sees rides above the link itself.
  expect(screen.getByText("Rugged Loop")).toBeTruthy();
  expect(
    screen.queryByText(
      "A read-only link to this itinerary, the same one every time you open this.",
    ),
  ).toBeNull();
});

test("shows a social share row carrying the link and no itinerary preview card", async () => {
  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  // The sheet leads with the link itself and draws no itinerary-name preview card, so the
  // description is not rendered as standalone text and the name appears only on the header's
  // subject line.
  expect(screen.queryByText("A scenic ridge loop")).toBeNull();

  // Each social destination is a plain anchor to its web share intent carrying the
  // encoded link (the itinerary name rides in the caption href), so posting mutates
  // nothing and needs no bus dispatch: the render ran no tool at all.
  const link = "https://app.test/studio/share?itinerary_id=itin-1&share_token=share_minted";
  const x = screen.getByRole("link", { name: "Share on X" });
  expect(x.getAttribute("href")).toContain(encodeURIComponent(link));
  expect(x.getAttribute("href")).toContain(encodeURIComponent("Rugged Loop"));
  expect(screen.getByRole("link", { name: "Share on WhatsApp" })).toBeTruthy();
  expect(dispatch).not.toHaveBeenCalled();
});

test("resetting the link rotates the token through the bus and swaps the copyable link", async () => {
  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  // The confirm is the bus's, raised from the tool's own policy: the dialog
  // renders none of its own, so the click goes straight to the dispatch.
  fireEvent.click(screen.getByRole("button", { name: "Reset link" }));

  expect(
    await screen.findByDisplayValue(
      "https://app.test/studio/share?itinerary_id=itin-1&share_token=share_rotated",
    ),
  ).toBeTruthy();
  expect(dispatch).toHaveBeenCalledWith(confirmingCtx, "studio.shareLink.rotate", target);
  expect(notifySuccess).toHaveBeenCalledWith("Share link reset.");
});

test("disabling the link revokes it through the bus and closes the modal", async () => {
  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  fireEvent.click(screen.getByRole("button", { name: "Disable link" }));
  await vi.waitFor(() => expect(notifySuccess).toHaveBeenCalledWith("Share link disabled."));

  expect(dispatch).toHaveBeenCalledWith(confirmingCtx, "studio.shareLink.disable", target);
  // Disabling clears the share slot through the bus, the one mutation surface. The close
  // carries no confirmation, so it rides the studio's own context unlayered.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.share.close", {});
});

test("a viewer is sent no read, reads the rule, and keeps two disabled controls", async () => {
  // A viewer of the itinerary's organization: the server refuses them every request of a link
  // (reading, creating, resetting and revoking all take the edit grant), so the dialog asks for no link and
  // states the rule in its place. The controls stay in the footer so the dialog keeps the shape
  // of its full-capability form, and a tooltip over the pair says why they are refused.
  writableOrgIds.current = new Set<string>();

  renderModal();

  const rule =
    "Sharing, resetting or disabling this link needs a write role in the organization that owns it.";
  expect(await screen.findAllByText(rule)).not.toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.shareLink.mint");
  expect(screen.queryByRole("textbox")).toBeNull();

  const reset = screen.getByRole("button", { name: /Reset link/ });
  const disable = screen.getByRole("button", { name: /Disable link/ });
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  expect((disable as HTMLButtonElement).disabled).toBe(true);
  // And no dismissal beside them. The corner X is this dialog's one way out, so the
  // action row holds the things that DO something and nothing that merely closes.
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();

  // The tooltip only exists under a pointer and a disabled button is out of the tab
  // order, so the rule rides inside EACH control's accessible name, so a keyboard or
  // screen-reader viewer meets the verb and its reason together rather than two dead
  // buttons.
  expect(reset.textContent).toContain(rule);
  expect(disable.textContent).toContain(rule);

  // A disabled control is not a dispatch: clicking one must reach nothing.
  fireEvent.click(reset);
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.shareLink.rotate");
});

test("the author of an organization's itinerary without a write role there is sent no read", async () => {
  // The organization keeps the itinerary and its link, so the author who left it, or whose role
  // there reads only, is refused every verb of the link as any other reader is.
  viewerId.current = "user-1";
  writableOrgIds.current = new Set<string>();

  renderModal();

  const rule =
    "Sharing, resetting or disabling this link needs a write role in the organization that owns it.";
  expect(await screen.findAllByText(rule)).not.toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.shareLink.mint");
  const disable = screen.getByRole("button", { name: /Disable link/ });
  expect((disable as HTMLButtonElement).disabled).toBe(true);
});

test("a contributor of the owning organization is sent the read and manages the link", async () => {
  // The write role is the grant, whoever created the itinerary.
  viewerId.current = "user-2";
  writableOrgIds.current = new Set<string>(["org-1"]);

  renderModal();

  expect(await screen.findByDisplayValue(/share_minted/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a draft that failed to load answers no grant, and the dialog says the record could not be read", async () => {
  draftFailed.current = true;

  renderModal();

  expect(await screen.findByText(/We couldn't load what you're sharing/)).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.shareLink.mint");
});

test("the footer's geometry is settled before the link lands", async () => {
  // The secondary slot decides whether the row justifies flex-end or space-between, and BOTH
  // inputs that would fill it resolve asynchronously, so an empty slot would move the whole action
  // row a beat after the dialog opens. The pair is always there, disabled until it is usable.
  pendingRead.current = true;

  renderModal();

  const reset = await screen.findByRole("button", { name: "Reset link" });
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Disable link" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  // The row is in its two-slot layout mode while no link is read yet.
  expect(reset.closest("[style*='--group-justify: space-between']")).toBeTruthy();
});

test("a refused reset surfaces the server's own sentence instead of failing silently", async () => {
  // The capability can go stale between the render and the click (a role change lands
  // server-side first), so the refusal is reachable even with the controls correctly
  // gated. The API's already-localized sentence rides the result's `detail` and
  // wins over any per-code copy, because only it names the actual refusal.
  rotateResult.current = {
    code: "forbidden",
    detail: "You cannot manage this itinerary's link.",
    error: "rotate share link itin-1: 403",
    ok: false,
  };

  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  fireEvent.click(screen.getByRole("button", { name: "Reset link" }));
  await vi.waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith("You cannot manage this itinerary's link."),
  );

  expect(notifySuccess).not.toHaveBeenCalled();
  // The link is untouched: a refused rotate retires nothing.
  expect(screen.getByDisplayValue(/share_minted/)).toBeTruthy();
});

test("a refusal with no server sentence falls back to the code's shared copy", async () => {
  rotateResult.current = {
    code: "forbidden",
    error: "rotate share link itin-1: 403",
    ok: false,
  };

  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  fireEvent.click(screen.getByRole("button", { name: "Reset link" }));
  await vi.waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith("You don't have permission to do that."),
  );
});

test("a failure with no code at all falls back to the action's own line", async () => {
  // The seam-missing refusal a handler returns before it classifies anything. It is the
  // one tier where naming the action is all the copy can do, so this is what keeps
  // share.rotateError live rather than orphaned.
  rotateResult.current = { error: "rotate share link: no persistence seam", ok: false };

  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  fireEvent.click(screen.getByRole("button", { name: "Reset link" }));
  await vi.waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith(
      "We couldn't reset this share link. Please try again.",
    ),
  );
});

test("cancelling the bus confirm says nothing at all", async () => {
  // The trap this dialog has to handle itself: a cancelled confirm comes back as a
  // FAILURE, and nothing in the mapping chain drops it. Reporting it would blame the
  // user for their own decision. The refusal is produced by the gate here rather than
  // stubbed onto the result, so it travels the path a real cancel takes.
  confirmGate.current = async () => false;
  // The timeout is the other half of the same trap, and only the bus can produce it, so
  // that one is still driven from the result holder.
  disableResult.current = {
    code: "confirmation-timeout",
    error: "confirmation timed out: studio.shareLink.disable",
    ok: false,
  };

  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  // The two are pressed in turn: a write on the link holds the next one until it has settled.
  fireEvent.click(screen.getByRole("button", { name: "Reset link" }));
  await vi.waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(confirmingCtx, "studio.shareLink.rotate", target),
  );
  await Promise.all(dispatch.mock.results.map((result) => result.value));
  // Disable waits while the reset is asked, and is offered again once the reader has answered.
  const disable = screen.getByRole("button", { name: "Disable link" }) as HTMLButtonElement;
  await vi.waitFor(() => expect(disable.disabled).toBe(false));
  fireEvent.click(disable);
  await vi.waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(confirmingCtx, "studio.shareLink.disable", target),
  );

  expect(notifyError).not.toHaveBeenCalled();
  expect(notifySuccess).not.toHaveBeenCalled();
  // A cancelled revoke leaves the dialog open on the link it did not revoke.
  expect(dispatch).not.toHaveBeenCalledWith(ctx, "studio.share.close", {});
  expect(screen.getByDisplayValue(/share_minted/)).toBeTruthy();
});

test("the control does not spin while the confirm is still open", async () => {
  // The gate runs inside dispatch, so a spinner raised before the call would sit behind
  // the confirm scrim for as long as the user takes to decide: an action that has not
  // started, reading as one already running. The dialog layers a context whose confirm
  // flips the spinner on approval instead, which is what this pins.
  let approve: (() => void) | undefined;
  confirmGate.current = () =>
    new Promise<boolean>((resolve) => {
      approve = () => resolve(true);
    });

  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  const reset = screen.getByRole("button", { name: "Reset link" });
  fireEvent.click(reset);

  // The prompt is open and nothing has run: Mantine marks a loading Button with
  // data-loading, and the control must not carry it yet.
  await vi.waitFor(() => expect(approve).toBeTypeOf("function"));
  expect(reset.hasAttribute("data-loading")).toBe(false);

  approve?.();

  // Approved, so the request is genuinely in flight and the spinner is now honest. It
  // clears when the rotate settles, which is what the swapped link proves.
  expect(
    await screen.findByDisplayValue(
      "https://app.test/studio/share?itinerary_id=itin-1&share_token=share_rotated",
    ),
  ).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).hasAttribute(
      "data-loading",
    ),
  ).toBe(false);
});

test("a refused disable says so and leaves the dialog open", async () => {
  disableResult.current = {
    code: "forbidden",
    detail: "You cannot manage this itinerary's link.",
    error: "disable share link itin-1: 403",
    ok: false,
  };

  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  fireEvent.click(screen.getByRole("button", { name: "Disable link" }));
  await vi.waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith("You cannot manage this itinerary's link."),
  );

  // The modal does NOT close on a refusal: closing would imply the revoke landed.
  expect(dispatch).not.toHaveBeenCalledWith(ctx, "studio.share.close", {});
});

test("closing through the corner X clears the share slot via the bus", async () => {
  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  // The header's cross is the dialog's only dismissal: the footer carries the link's
  // Reset/Disable pair and no "Done" twin beside them.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.share.close", {});
});

test("a failed read shows the error and Retry reads again", async () => {
  readResult.current = { code: "internal", error: "read share link itin-1: 500", ok: false };

  renderModal();

  // A fault, not a refusal: the code's shared copy states it and the retry stands,
  // because a second attempt is a different attempt.
  await screen.findByText("Something went wrong. Please try again.");
  expect(read).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(dispatch).not.toHaveBeenCalled();
});

test("a create refused as a conflict names no taken name, since a link has none", async () => {
  readResult.current = { ok: true, token: null };
  mintResult.current = { code: "conflict", error: "mint share link itin-1: 409", ok: false };

  renderModal();
  fireEvent.click(await screen.findByRole("button", { name: "Create link" }));

  await screen.findByText("This changed since you opened it. Reload and try again.");
  expect(screen.queryByText(/Another itinerary already has this name/)).toBeNull();
});

test("a refused read states the refusal and offers no retry", async () => {
  // Reading the link takes the edit grant, so a caller the API does not see holding it is
  // answered 403, and the transport throws a structured MountayaForbiddenError precisely
  // so the read can classify it. A generic "we couldn't load this share link" over a Try
  // again that re-sends the identical request is a loop with no exit; the reason has to
  // stand on its own.
  readResult.current = { code: "forbidden", error: "read share link itin-1: 403", ok: false };

  renderModal();

  await screen.findByText("You don't have permission to do that.");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a refused read prefers the server's own sentence to the code's shared copy", async () => {
  readResult.current = {
    code: "forbidden",
    detail: "Only a member of the owning organization can share this itinerary.",
    error: "read share link itin-1: 403",
    ok: false,
  };

  renderModal();

  await screen.findByText("Only a member of the owning organization can share this itinerary.");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("view mode reads and creates nothing and shows the read-only link off the followed URL", async () => {
  renderViewModal();

  // The visitor already holds the link, so the view surface reads and creates nothing.
  expect(dispatch).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();

  // The link carries the itinerary id and share token exactly as they arrived, read-only.
  const link = await screen.findByDisplayValue(
    "https://app.test/studio/share?itinerary_id=itin-1&share_token=share_view",
  );
  expect((link as HTMLInputElement).readOnly).toBe(true);
});

test("view mode states what the VISITOR is looking at, not what handing the link out would do", async () => {
  renderViewModal();
  await screen.findByDisplayValue(/share_view/);

  // The note under the link is the visitor's own, never ShareSheet's default (the SENDER's
  // sentence about what handing this link out exposes), since the dialog is opened by someone who
  // already followed it.
  expect(screen.getByText(/You are viewing a shared itinerary/)).toBeTruthy();
  expect(screen.queryByText(/Anyone with this link can view the published version/)).toBeNull();
});

test("a collection link titles itself as a collection and names the folder", async () => {
  renderCollectionViewModal();

  expect(await screen.findByText("Share collection")).toBeTruthy();
  expect(screen.getByText("Weekend rides")).toBeTruthy();
  expect(screen.queryByText("Share itinerary")).toBeNull();
});

test("a collection link is rebuilt from the collection id that rode the URL", async () => {
  renderCollectionViewModal();

  // collection_id, not itinerary_id: the two kinds are different links, and the visitor
  // copies back exactly the one they followed.
  const link = await screen.findByDisplayValue(
    "https://app.test/studio/share?collection_id=col-1&share_token=share_view",
  );
  expect((link as HTMLInputElement).readOnly).toBe(true);
  expect(dispatch).not.toHaveBeenCalled();
});

test("a collection link says what the whole folder opens, and offers no social row", async () => {
  renderCollectionViewModal();
  await screen.findByDisplayValue(/share_view/);

  expect(screen.getByText(/You are viewing a shared collection/)).toBeTruthy();
  // A collection of routes has no single distance or ascent a caption could boast, so the
  // destinations row is withheld rather than posting an empty one.
  expect(screen.queryByText("Share to")).toBeNull();
  expect(screen.queryByRole("link", { name: "Share on X" })).toBeNull();
});

test("view mode carries no call to action and none of the owner's link controls", async () => {
  renderViewModal();
  await screen.findByDisplayValue(/share_view/);

  // The visitor is shown what they followed and where to pass it on, and nothing else: every
  // link is a social destination.
  for (const link of screen.queryAllByRole("link")) {
    expect(link.getAttribute("aria-label") ?? "").toMatch(/^Share (on|by|via) /);
  }
  expect(screen.queryByText(/Create your own/)).toBeNull();

  // The owner's rotate/disable controls are authenticated-only and never appear here.
  expect(screen.queryByRole("button", { name: "Reset link" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Disable link" })).toBeNull();
});

test("view mode renders no itinerary preview card", async () => {
  renderViewModal();
  await screen.findByDisplayValue(/share_view/);

  // Neither surface draws a preview card, so the description is not standalone text; the name
  // appears once, on the header's subject line.
  expect(screen.queryByText("A scenic ridge loop")).toBeNull();
  expect(screen.getAllByText("Rugged Loop")).toHaveLength(1);
});

test("view mode closes through the caller's handler, not the bus", async () => {
  renderViewModal();

  fireEvent.click(await screen.findByRole("button", { name: "Close" }));

  // The controlled view surface closes through its onClose prop; it holds no capability
  // and dispatches no tool. The cross is the only control that closes it.
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(dispatch).not.toHaveBeenCalled();
});

test("view mode names the same itinerary the owner's header does", async () => {
  renderViewModal();

  // A visitor is told WHICH itinerary the link they followed opens, from the record
  // the share token already served them.
  expect(await screen.findByText("Rugged Loop")).toBeTruthy();
});

test("an itinerary edited since its last publish warns above the link it hands out", async () => {
  publication.current = { has_unpublished_changes: true, status: "published" };

  renderModal();
  await screen.findByDisplayValue(/share_token=share_minted/);

  // The link resolves to the publication, so the recipient opens a route the editor has
  // already moved past. A caveat, not a refusal: the link is real and worth copying.
  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).not.toBeNull();
});

test("a never-published itinerary still gets its link, with the reason above it", async () => {
  publication.current = { has_unpublished_changes: false, status: "draft" };

  renderModal();
  await screen.findByDisplayValue(/share_token=share_minted/);

  // Unlike the file, the print, the embed frame and the recording, a link is worth
  // handing out before there is anything behind it: the URL stays valid across a later
  // publish, and the visitor who follows it early meets the same explanation.
  expect(
    screen.getByText(
      "This itinerary has never been published. Visitors will see nothing until you publish it.",
    ),
  ).not.toBeNull();

  // There are no published figures to boast, and the draft's would describe a route
  // nobody can open.
  expect(screen.queryByText("Rugged Loop")).toBeNull();
});

test("a published, current itinerary says nothing at all", async () => {
  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  expect(
    screen.queryByText(
      "This is the published itinerary. Your changes since then are not live yet.",
    ),
  ).toBeNull();
});

/** personalNote is the sentence a personal itinerary shows where its link would be. */
const personalNote =
  "Share links belong to organizations, so a personal itinerary or collection cannot have one. Any link created for it before no longer opens.";

/**
 * openPersonal opens the dialog on a PERSONAL itinerary: owned by no organization, and never
 * published because it cannot be. Its author reads it by default, the one caller who may
 * clear its link.
 */
const openPersonal = (viewer = "user-1") => {
  organizationId.current = null;
  publication.current = { has_unpublished_changes: false, status: "draft" };
  viewerId.current = viewer;

  renderModal();
};

test("a personal itinerary reads and creates nothing, offers no reset and says why", async () => {
  // A share link belongs to an organization, so the API refuses a personal itinerary a link
  // and a reset alike. The dialog asks for neither and states the rule where the link was.
  openPersonal();

  expect(await screen.findByText(personalNote)).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.shareLink.mint");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /Reset link/ })).toBeNull();

  // The header names the draft. There is no publication to name, and the fallback sentence
  // would promise a live link.
  expect(screen.getByText("Rugged Loop")).toBeTruthy();
  expect(
    screen.queryByText(
      "A read-only link to this itinerary, the same one every time you open this.",
    ),
  ).toBeNull();

  // Neither the publish prompt nor the social row: both hang off a link there cannot be.
  expect(screen.queryByText(/never been published/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Share on X" })).toBeNull();
});

test("the author of a personal itinerary may still disable a link made before the rule", async () => {
  // Disabling creates nothing, so the API leaves it open to clear a link stored before the
  // rule. The dialog reads no link for a personal itinerary, so the control is live for the
  // author.
  openPersonal();

  const disable = await screen.findByRole("button", { name: "Disable link" });
  expect((disable as HTMLButtonElement).disabled).toBe(false);

  fireEvent.click(disable);
  await vi.waitFor(() => expect(notifySuccess).toHaveBeenCalledWith("Share link disabled."));

  expect(dispatch).toHaveBeenCalledWith(confirmingCtx, "studio.shareLink.disable", target);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.share.close", {});
});

test("a personal itinerary with no link to clear says so, not that the itinerary is gone", async () => {
  disableResult.current = {
    code: "not-found",
    error: "disable share link itin-1: 404",
    ok: false,
  };
  openPersonal();

  fireEvent.click(await screen.findByRole("button", { name: "Disable link" }));

  await vi.waitFor(() =>
    expect(notifySuccess).toHaveBeenCalledWith(
      "No share link was active, so there was nothing to disable.",
    ),
  );
  expect(notifyError).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.share.close", {});
});

test("a write role elsewhere does not reach a personal itinerary's link", async () => {
  // No organization owns it, so the author is the only caller its link answers to, whatever
  // roles the viewer holds in organizations of their own: this one writes in `org-1`.
  openPersonal("user-2");

  const disable = await screen.findByRole("button", { name: /Disable link/ });
  expect((disable as HTMLButtonElement).disabled).toBe(true);
  expect(disable.textContent).toContain("Only the person who created this can disable its link.");
});

test("an organization's itinerary keeps its link and both controls, with no personal note", async () => {
  renderModal();
  await screen.findByDisplayValue(/share_minted/);

  expect(screen.getByRole("button", { name: "Reset link" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Disable link" })).toBeTruthy();
  expect(screen.queryByText(personalNote)).toBeNull();
});

test("the read waits for the draft that says whether the itinerary can hold a link", async () => {
  draftLoading.current = true;

  renderModal();

  expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
  expect(document.querySelector(".mantine-Skeleton-root")).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.shareLink.mint");
});

test("the dialog reads its scope from the studio's rule, with the host's own word for personal", async () => {
  // One rule answers for an itinerary and for a collection, so the dialog hands it the draft it
  // holds and the roster's predicate, and restates neither.
  vi.mocked(shareLinkScope).mockClear();
  openPersonal();
  await screen.findByText(personalNote);

  const asked = vi.mocked(shareLinkScope).mock.calls.at(-1)?.[0];
  expect(asked?.record).toMatchObject({ organization_id: null });
  expect(asked?.isPersonalScope(null)).toBe(true);
  expect(asked?.isPersonalScope("org-1")).toBe(false);
  expect(vi.mocked(shareLinkScope).mock.results.at(-1)?.value).toBe("personal");
});

test("a draft still loading is asked of the same rule, which holds the read", async () => {
  vi.mocked(shareLinkScope).mockClear();
  draftLoading.current = true;

  renderModal();
  await screen.findByRole("button", { name: "Close" });

  expect(vi.mocked(shareLinkScope).mock.calls.at(-1)?.[0].record).toBeUndefined();
  expect(vi.mocked(shareLinkScope).mock.results.at(-1)?.value).toBe("pending");
});

test("an itinerary with no link offers Create, and pressing it mints the link through the bus", async () => {
  readResult.current = { ok: true, token: null };

  renderModal();

  const create = await screen.findByRole("button", { name: "Create link" });
  expect(screen.queryByRole("textbox")).toBeNull();
  // Nothing hangs off a link there is not yet: no caption to post.
  expect(screen.queryByRole("link", { name: "Share on X" })).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.click(create);

  expect(
    await screen.findByDisplayValue(
      "https://app.test/studio/share?itinerary_id=itin-1&share_token=share_minted",
    ),
  ).toBeTruthy();
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.shareLink.mint", target);
  // The create's answer is the link, so nothing is read again.
  expect(read).toHaveBeenCalledTimes(1);
});
