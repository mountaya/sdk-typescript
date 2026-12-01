// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  type ShareLinkTarget,
  type StudioToolContext,
  shareLinkScope,
  type ToolResult,
} from "@mountaya/studio";
import type { ShareLinkReadResult } from "@mountaya/studio/engines";

import { StudioProvider } from "../../headless/providers/studio.js";
import { ShareCollectionModal } from "./ShareCollectionModal.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia and the copyable link row reads ResizeObserver;
// happy-dom omits both, so stub them so the dialog renders.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  dispatch.mockClear();
  read.mockClear();
  shareSlot.current = { id: "col-1", kind: "collection" };
  pendingRead.current = false;
  readResult.current = { ok: true, token: token.current };
  mintResult.current = { data: { shareToken: token.current }, ok: true, summary: "" };
  collectionRecord.current = {
    created_by: { id: "user-2" },
    id: "col-1",
    is_private: false,
    name: "Weekend rides",
    organization_id: "org-1",
    role: "admin",
  };
  recordRead.current = "loaded";
});

const token = vi.hoisted(() => ({ current: "share_0123456789abcdef0123456789abcdef" }));

/**
 * readResult is what the dialog's read on open answers, and pendingRead holds that read open
 * forever so a test can inspect the pre-token state. The read is no dispatch, so it is
 * recorded apart from the bus.
 */
const readResult = vi.hoisted(() => ({
  current: {
    ok: true,
    token: "share_0123456789abcdef0123456789abcdef",
  } as ShareLinkReadResult,
}));
const pendingRead = vi.hoisted(() => ({ current: false }));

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
 * mintResult is what the bus answers the dialog's Create with. The link lifecycle rides the
 * tool bus, so a test drives it by shaping a ToolResult rather than by faking a mutation hook's
 * callbacks.
 */
const mintResult = vi.hoisted(() => ({
  current: {
    data: { shareToken: "share_0123456789abcdef0123456789abcdef" },
    ok: true,
    summary: "",
  } as ToolResult,
}));

// The modal reads the bus + tool context from useStudio; a recording bus answers the
// create and captures the close dispatch.
const dispatch = vi.hoisted(() =>
  vi.fn(async (name: string): Promise<ToolResult> => {
    if (name === "studio.shareLink.mint") {
      return mintResult.current;
    }

    return { ok: true, summary: "" };
  }),
);

// A PARTIAL mock: only the UI store is driven from a holder, so the dialog still
// renders through the package's real shell, tokens, and theme.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

/**
 * shareSlot is the target `studio.share.open` writes, the slot an itinerary's share sheet reads
 * too, held so a test can drive it open and closed. A collection opened through it is named by
 * id alone.
 */
const shareSlot = vi.hoisted(() => ({
  current: { id: "col-1", kind: "collection" } as ShareLinkTarget | null,
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: { share: ShareLinkTarget | null }) => unknown) =>
    selector({ share: shareSlot.current }),
}));

// The studio's rule for a link's scope, wrapped in a spy that answers as the rule does: the
// dialog reads its scope there, and a case asserts what it was asked.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const studio = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...studio, shareLinkScope: vi.fn(studio.shareLinkScope) };
});

/**
 * collectionRecord is the collection the dialog reads by id, carrying the caller's
 * role in the owning organization the way every collection read does. A COLLEAGUE's
 * collection in org-1 with a write role by default, which is what lets a test drop the
 * role and watch the link-lifecycle controls go dead.
 */
const collectionRecord = vi.hoisted(() => ({
  current: {
    created_by: { id: "user-2" },
    id: "col-1",
    is_private: false,
    name: "Weekend rides",
    // `null` is a PERSONAL collection, owned by no organization: the spelling the API uses.
    organization_id: "org-1" as string | null,
    role: "admin",
  },
}));

/**
 * recordRead is where the dialog's read of that record stands. Loaded by default; a test
 * holds it in flight, or fails it, to watch what the dialog does before the record can say
 * whether the collection may hold a link at all.
 */
const recordRead = vi.hoisted(() => ({ current: "loaded" as "failed" | "loaded" | "loading" }));

// The collection's own record. The dialog reads the caller's role off it to decide
// whether the reset/revoke controls are live, so it comes from the resource rather than from
// the seed whichever menu opened the dialog dispatched. It reads the owning organization off it
// too, which is what decides whether there is a link to read.
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useCollection: () => ({
    data: recordRead.current === "loaded" ? collectionRecord.current : undefined,
    isError: recordRead.current === "failed",
  }),
}));

/**
 * APP_ORIGIN is the published origin the link is built from: a seam the host declares
 * rather than a build-time constant, so this harness states it instead of inheriting
 * whichever `.env` the runner happened to load. That is the point of the seam: the origin a
 * snippet carries is a deployment fact, and a test that reads it from the environment is a
 * test that passes for a different reason on a different machine.
 */
const APP_ORIGIN = "https://app.test";

/**
 * The tool context the link-management shell layers its own confirmation over. It has to be
 * present rather than stubbed away: the shell spreads it and hands the result back on the
 * dispatch, so a tree without one is a tree the shell refuses to render in.
 */
const toolContext = { confirm: async () => true } as unknown as StudioToolContext;

const renderModal = () =>
  render(
    <MantineProvider>
      <StudioProvider behavior={{ appOrigin: APP_ORIGIN }} data={{ context: toolContext }}>
        <ShareCollectionModal />
      </StudioProvider>
    </MantineProvider>,
  );

/** shareLink is the copyable URL the dialog builds from the token it read. */
const shareLink = `${APP_ORIGIN}/studio/share?collection_id=col-1&share_token=share_0123456789abcdef0123456789abcdef`;

test("reads the collection's link on open, writes nothing, and shows it read-only", async () => {
  renderModal();

  expect(await screen.findByDisplayValue(shareLink)).toBeTruthy();
  // Kind-typed: the collection id lands on the collection endpoints, never the
  // itinerary ones. Opening creates nothing: no verb is dispatched.
  expect(read).toHaveBeenCalledWith(toolContext, { id: "col-1", kind: "collection" });
  expect(dispatch).not.toHaveBeenCalled();
});

test("StrictMode's double-invoke does not read twice", async () => {
  // StrictMode deliberately mounts, unmounts and remounts every effect to surface exactly this
  // class of bug. The engine parks and resumes around the read in flight and joins it, so a
  // second request for the same link never goes out.
  render(
    <StrictMode>
      <MantineProvider>
        <StudioProvider behavior={{ appOrigin: APP_ORIGIN }} data={{ context: toolContext }}>
          <ShareCollectionModal />
        </StudioProvider>
      </MantineProvider>
    </StrictMode>,
  );

  await screen.findByDisplayValue(shareLink);

  expect(read).toHaveBeenCalledTimes(1);
  expect(dispatch).not.toHaveBeenCalled();
});

test("a write role may reset or revoke the collection's link", async () => {
  renderModal();
  await screen.findByDisplayValue(shareLink);

  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect((screen.getByRole("button", { name: "Disable link" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a viewer is sent no read, and the dialog states the rule in place of the link", async () => {
  // Reading, creating, resetting and revoking all take the edit grant: the server answers a
  // viewer's read 403. The dialog asks for no link and says why, and keeps both controls in the footer,
  // disabled, so the row's geometry never depends on who is looking.
  collectionRecord.current = { ...collectionRecord.current, role: "viewer" };

  renderModal();

  const rule =
    "Sharing, resetting or disabling this link needs a write role in the organization that owns it.";
  expect(await screen.findAllByText(rule)).not.toHaveLength(0);
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([name]) => name)).not.toContain("studio.shareLink.mint");
  expect(screen.queryByRole("textbox")).toBeNull();

  const reset = screen.getByRole("button", { name: /Reset link/ });
  const disable = screen.getByRole("button", { name: /Disable link/ });
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  expect((disable as HTMLButtonElement).disabled).toBe(true);
  // And no dismissal beside them. The corner X is this dialog's one way out, so the
  // action row holds the things that DO something and nothing that merely closes.
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();

  // And each says why. The tooltip over the pair only exists under a pointer, and a
  // disabled button is out of the tab order, so without the reason inside the control
  // a keyboard or screen-reader viewer meets two dead buttons and no explanation.
  expect(reset.textContent).toContain(rule);
  expect(disable.textContent).toContain(rule);
});

/**
 * personalCollection is a collection in its author's personal space, read by that author:
 * owned by no organization, so `organization_id` is null, and `owner` because the by-id read
 * reports that role to the one caller who can reach a personal collection at all.
 */
const personalCollection = {
  created_by: { id: "user-1" },
  id: "col-1",
  is_private: true,
  name: "Weekend rides",
  organization_id: null,
  role: "owner",
};

/** personalNote is the sentence a personal collection shows where its link would be. */
const personalNote =
  "Share links belong to organizations, so a personal itinerary or collection cannot have one. Any link created for it before no longer opens.";

test("a personal collection reads and creates nothing, offers no reset and says why", async () => {
  // A share link belongs to an organization, so the API refuses a personal collection a
  // link and a reset alike. The dialog asks for neither and states the rule instead.
  collectionRecord.current = personalCollection;

  renderModal();

  expect(await screen.findByText(personalNote)).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([name]) => name)).not.toContain("studio.shareLink.mint");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /Reset link/ })).toBeNull();
});

test("the author of a personal collection may still disable a link made before the rule", async () => {
  // Disabling creates nothing, so the API leaves it open to clear a link stored before the
  // rule. The dialog reads no link for a personal collection, so the control is live for its
  // author.
  collectionRecord.current = personalCollection;

  renderModal();

  const disable = await screen.findByRole("button", { name: "Disable link" });
  expect((disable as HTMLButtonElement).disabled).toBe(false);

  fireEvent.click(disable);

  await vi.waitFor(() => expect(dispatch).toHaveBeenCalledWith("studio.share.close", {}));
  expect(dispatch).toHaveBeenCalledWith(
    "studio.shareLink.disable",
    { id: "col-1", kind: "collection" },
    expect.anything(),
  );
});

test("an organization's collection keeps its link and both controls, with no personal note", async () => {
  renderModal();
  await screen.findByDisplayValue(shareLink);

  expect(screen.getByRole("button", { name: "Reset link" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Disable link" })).toBeTruthy();
  expect(screen.queryByText(personalNote)).toBeNull();
});

test("the read waits for the record that says whether the collection can hold a link", async () => {
  recordRead.current = "loading";

  renderModal();

  // A personal collection is never asked about a link it cannot hold, so nothing goes out
  // until the record answers, and the placeholder holds the body meanwhile.
  expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
  expect(document.querySelector(".mantine-Skeleton-root")).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([name]) => name)).not.toContain("studio.shareLink.mint");
});

test("a record that failed to load answers no grant, so no read goes out and the dialog says why", async () => {
  // The role the record carries is what grants the link, so a read that failed grants none.
  // The dialog states what happened rather than the write-role rule, which may not be why.
  recordRead.current = "failed";

  renderModal();

  expect(await screen.findByText(/We couldn't load what you're sharing/)).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  expect(dispatch.mock.calls.map(([name]) => name)).not.toContain("studio.shareLink.mint");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText(personalNote)).toBeNull();
});

test("the dialog reads its scope from the studio's rule, with the host's own word for personal", async () => {
  // One rule answers for an itinerary and for a collection, so the dialog hands it the record
  // it holds and the roster's predicate, and restates neither.
  vi.mocked(shareLinkScope).mockClear();
  collectionRecord.current = personalCollection;

  renderModal();
  await screen.findByText(personalNote);

  const asked = vi.mocked(shareLinkScope).mock.calls.at(-1)?.[0];
  expect(asked?.record).toMatchObject({ id: "col-1", organization_id: null });
  expect(asked?.failed).toBe(false);
  expect(asked?.isPersonalScope(null)).toBe(true);
  expect(asked?.isPersonalScope("org-1")).toBe(false);
  expect(vi.mocked(shareLinkScope).mock.results.at(-1)?.value).toBe("personal");
});

test("a record still loading and a record that failed are asked of the same rule", async () => {
  vi.mocked(shareLinkScope).mockClear();
  recordRead.current = "loading";

  const loading = renderModal();
  await screen.findByRole("button", { name: "Close" });

  expect(vi.mocked(shareLinkScope).mock.calls.at(-1)?.[0].record).toBeUndefined();
  expect(vi.mocked(shareLinkScope).mock.results.at(-1)?.value).toBe("pending");

  loading.unmount();
  vi.mocked(shareLinkScope).mockClear();
  recordRead.current = "failed";

  renderModal();
  await screen.findByText(/We couldn't load what you're sharing/);

  expect(vi.mocked(shareLinkScope).mock.calls.at(-1)?.[0]).toMatchObject({
    failed: true,
    record: undefined,
  });
  expect(vi.mocked(shareLinkScope).mock.results.at(-1)?.value).toBe("organization");
});

test("names the collection in the header's subject slot", async () => {
  renderModal();
  await screen.findByDisplayValue(shareLink);

  expect(screen.getByText("Weekend rides")).toBeTruthy();
});

test("replaces the itinerary link note with what a collection link hands over", async () => {
  // The one thing a sender has to know before pasting the URL somewhere: a
  // collection link is wider than an itinerary link.
  renderModal();
  await screen.findByDisplayValue(shareLink);

  expect(screen.getByText(/every itinerary and zone in the collection/i)).toBeTruthy();
  expect(screen.queryByText(/published version of the itinerary/i)).toBeNull();
});

test("shows a skeleton until the first read resolves", async () => {
  pendingRead.current = true;

  renderModal();

  // The dialog portals to the body, so the skeleton is queried off the document
  // rather than the render container. The corner X is what proves the dialog is up:
  // the footer holds the link controls and no dismissal of its own.
  expect(await screen.findByRole("button", { name: "Close" })).toBeTruthy();
  expect(document.querySelector(".mantine-Skeleton-root")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("offers a retry when the read fails, and the retry reads again", async () => {
  readResult.current = { code: "internal", error: "read share link col-1: 500", ok: false };

  renderModal();

  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(dispatch).not.toHaveBeenCalled();
});

test("a create refused as a conflict names no taken name, since a link has none", async () => {
  readResult.current = { ok: true, token: null };
  mintResult.current = { code: "conflict", error: "mint share link col-1: 409", ok: false };

  renderModal();
  fireEvent.click(await screen.findByRole("button", { name: "Create link" }));

  await screen.findByText("This changed since you opened it. Reload and try again.");
  expect(screen.queryByText(/Another collection already has this name/)).toBeNull();
});

test("a refused read states the refusal and offers no retry", async () => {
  // A collection token reaches the collection AND everything inside it, so its link takes the
  // edit grant, a write role in its organization. A grant the dialog was told of and the API
  // does not see (a role that moved since the record was read) is answered 403. The transport
  // throws a structured MountayaForbiddenError so the read can classify that; a Try again under
  // it would re-send the identical request forever.
  readResult.current = { code: "forbidden", error: "read share link col-1: 403", ok: false };

  renderModal();

  await screen.findByText("You don't have permission to do that.");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a read for a collection that no longer exists says so, once", async () => {
  readResult.current = { code: "not-found", error: "read share link col-1: 404", ok: false };

  renderModal();

  await screen.findByText("That item no longer exists.");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("the header close button closes the dialog through the bus", async () => {
  renderModal();
  await screen.findByDisplayValue(shareLink);

  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(dispatch).toHaveBeenCalledWith("studio.share.close", {});
});

test("renders nothing while the share slot is empty", () => {
  shareSlot.current = null;

  renderModal();

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

test("a collection the share verb opens shows its sheet, named from its record", async () => {
  renderModal();

  expect(await screen.findByDisplayValue(shareLink)).toBeTruthy();
  expect(screen.getByText("Share collection")).toBeTruthy();
  expect(screen.getByText("Weekend rides")).toBeTruthy();
});

test("names no subject while the record has not been read", async () => {
  recordRead.current = "failed";

  renderModal();
  await screen.findByRole("button", { name: "Close" });

  expect(screen.queryByText("Weekend rides")).toBeNull();
});

test("an itinerary the share verb opens leaves the collection's sheet closed", () => {
  shareSlot.current = { id: "itin-1", kind: "itinerary" };

  renderModal();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a collection with no link offers Create, and pressing it mints the link through the bus", async () => {
  readResult.current = { ok: true, token: null };

  renderModal();

  const create = await screen.findByRole("button", { name: "Create link" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.click(create);

  expect(await screen.findByDisplayValue(shareLink)).toBeTruthy();
  expect(dispatch).toHaveBeenCalledWith("studio.shareLink.mint", {
    id: "col-1",
    kind: "collection",
  });
  // The create's answer is the link, so nothing is read again.
  expect(read).toHaveBeenCalledTimes(1);
});
