import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaConflictError } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { hostWriteScope, LAPSED_ORGANIZATION_ID } from "../../../test/editorTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import {
  catalogFixture,
  createdItineraryFixture,
  directionsResult,
  makeApi,
  makeCtx,
  primeStartFrom,
  seedCommitSession,
  suggestDataSpies,
  suggestionsResult,
} from "../../../test/suggestTestHelpers.js";
import type { ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import { studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { leaveDraftSurface } from "./surfaceOpen.js";

// commit binds confirmItineraryImport + addItineraryToCollection at module load, so stub
// just those fns while keeping the real resources the commit handler
// invalidates/seeds against. vi.hoisted lifts the spies above the hoisted mock factory.
// The two Data-API operations clearDraft's startFrom arrange calls are not here: they are
// spied on the client itself, through suggestDataSpies.
const suggestSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(async () => undefined),
  confirmItineraryImport: vi.fn(),
}));

vi.mock("../../collections/handlers/restCollections.js", async () => {
  const actual = await vi.importActual<typeof import("../../collections/handlers/collections.js")>(
    "../../collections/handlers/restCollections.js",
  );

  return { ...actual, addItineraryToCollection: suggestSpies.addItineraryToCollection };
});

vi.mock("./restItineraryImport.js", async () => {
  const actual = await vi.importActual<typeof import("./itineraryImport.js")>(
    "./restItineraryImport.js",
  );

  return { ...actual, confirmItineraryImport: suggestSpies.confirmItineraryImport };
});

beforeEach(() => {
  suggestDataSpies.suggestions.mockReset();
  suggestDataSpies.directions.mockReset();
  suggestSpies.confirmItineraryImport.mockReset();
  suggestSpies.addItineraryToCollection.mockReset();
  suggestSpies.addItineraryToCollection.mockResolvedValue(undefined);
});

/**
 * leaveToHeadlessSession discards the staged suggestion with its surface, and has the co-pilot
 * seed a session of its own, which takes no surface: the one session that stands with none.
 */
const leaveToHeadlessSession = async (
  bus: ReturnType<typeof studioToolBus>,
  ctx: StudioToolContext,
): Promise<void> => {
  await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});
  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});
};

test("studio.itinerary.suggest.discard tears down the session, the content slot and the map, and writes nothing to the url", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ map, url });
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});

  expect(result.ok).toBe(true);
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  // The detail keys stand as the open left them, so what was behind the surface shows again.
  expect(url.written).toEqual([]);
});

test("studio.itinerary.suggest.discard with an armed edit and a wired confirm prompts and only clears on approval", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ map, url });
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  // Arm a segment geometry edit (a seeded suggest draft's "Edit on map") so discard
  // must guard it, exactly like the import discard. The surface takes a begin once a draft is
  // staged on it.
  ctx.ui.getState().stageSuggestDraft({ activityId: null, segments: [], waypoints: [] });
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  // A declined confirm keeps the edit + suggest session fully intact and raises the
  // shared unsaved-changes confirm (the same keys every leave-an-edit path renders).
  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});
  expect(declined.ok).toBe(false);
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().suggestSession).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  // An approved confirm tears the edit down and clears the suggest surface.
  ctx.confirm = vi.fn(async () => true);
  const approved = await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});
  expect(approved.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.itinerary.suggest.clearDraft is view-level: an authenticated viewer runs it", async () => {
  const bus = studioToolBus();
  // clearDraft only steps back to the candidate list (no persist), so an
  // authenticated-only viewer can run it, unlike startFrom + commit.
  const ctx = makeCtx({ capabilities: ["authenticated"] });
  const entry = bus
    .manifest(ctx.capabilities)
    .find((manifest) => manifest.name === "studio.itinerary.suggest.clearDraft");

  expect(entry?.capability).toBe("authenticated");
});

test("studio.itinerary.suggest.clearDraft drops the draft + ownership but keeps the candidates and inputs", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ api, map });
  await primeStartFrom(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });
  // Set ownership on the draft so the clear is shown to reset it too.
  await bus.dispatch(ctx, "studio.itinerary.suggest.setOrganization", { organizationId: "org-7" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setCollections", { collectionIds: ["col-a"] });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setPrivate", { isPrivate: false });
  expect(ctx.ui.getState().suggestSession?.draft).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {});

  expect(result.ok).toBe(true);
  // The draft + the editable name + the ownership choices are cleared back to the
  // generation view; the non-persisted overlay is dropped so the candidate preview
  // hook re-paints reactively.
  const session = ctx.ui.getState().suggestSession;
  expect(session?.draft).toBeNull();
  expect(session?.name).toBe("");
  expect(session?.organizationId).toBeNull();
  expect(session?.collectionIds).toEqual([]);
  // The visibility chosen for the discarded draft does not carry to the next candidate staged.
  expect(session?.isPrivate).toBe(true);
  expect(session?.draftId).toBeNull();
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  // The candidates + the generation inputs survive so the user can pick another.
  expect(session?.candidates).toHaveLength(5);
  expect(session?.activityId).toBe("act-hike");
  expect(session?.distanceMeters).toBe(20000);
  expect(session?.start).toEqual([6.86, 45.83]);
});

test("studio.itinerary.suggest.clearDraft prompts when a draft exists with no edit armed and only clears on approval", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  // A staging draft with NO geometry edit armed: stepping back would lose the whole
  // draft (name, route, metadata), so clearDraft must still prompt.
  seedCommitSession(ctx, { name: "Wild Trail" });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();

  // A declined confirm keeps the draft intact and the surface in draft mode.
  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {});
  expect(declined.ok).toBe(false);
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ titleLabel: "editor.unsavedEdits.title" }),
  );
  expect(ctx.ui.getState().suggestSession?.draft).not.toBeNull();

  // An approved confirm clears the draft.
  ctx.confirm = vi.fn(async () => true);
  const approved = await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {});
  expect(approved.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.draft ?? null).toBeNull();
});

test("studio.itinerary.suggest.clearDraft guards an armed draft edit behind the shared confirm", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  // Seed a draft on a showing surface, then arm a segment geometry edit on its existing
  // segment "0" so clearDraft must guard both the draft AND the in-flight edit.
  seedCommitSession(ctx, { name: "Wild Trail" });
  ctx.ui.getState().setOpenContent("suggest");
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });

  // A declined confirm keeps the edit intact and the surface in draft mode.
  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {});
  expect(declined.ok).toBe(false);
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ titleLabel: "editor.unsavedEdits.title" }),
  );
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  // An approved confirm tears the edit down and clears the draft.
  ctx.confirm = vi.fn(async () => true);
  const approved = await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {});
  expect(approved.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().suggestSession?.draft ?? null).toBeNull();
});

test("studio.itinerary.suggest.commit is editor-gated: an authenticated-only viewer cannot run it", () => {
  const bus = studioToolBus();
  // The commit persists, so like startFrom it is editor-gated and absent from an
  // authenticated-only viewer's manifest.
  const ctx = makeCtx({ capabilities: ["authenticated"] });
  const entry = bus
    .manifest(ctx.capabilities)
    .find((manifest) => manifest.name === "studio.itinerary.suggest.commit");

  expect(entry).toBeUndefined();
});

test("studio.itinerary.suggest.commit persists the draft via the shared commit and opens the itinerary", async () => {
  suggestSpies.confirmItineraryImport.mockResolvedValueOnce(createdItineraryFixture());
  const bus = studioToolBus();
  const { api, cache } = makeApi(catalogFixture());
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, map, url });
  seedCommitSession(ctx, { name: "Wild Trail" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setOrganization", { organizationId: "org-7" });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(result.ok).toBe(true);
  expect(result.ok ? result.data : null).toEqual({
    failedCollectionIds: [],
    itineraryId: "itin-new",
  });
  // The shared commit posted the draft (projected to the wire confirm params) under
  // the session's name + chosen owner.
  expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledWith(
    api.client,
    expect.objectContaining({ name: "Wild Trail", organization_id: "org-7" }),
  );
  // It mirrors the create-flow activation: active itinerary set, selection cleared,
  // every itinerary listing invalidated, detail cache seeded.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(ctx.ui.getState().selection).toBeNull();
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  expect(cache.written).toEqual([
    {
      key: { id: "itin-new", kind: "itinerary" },
      value: expect.objectContaining({ id: "itin-new" }),
    },
  ]);
  // It tears the suggest surface down and navigates to the new itinerary.
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.written).toContainEqual({ creating: undefined, itinerary_id: "itin-new" });
  // The commit arms no geometry edit: the new itinerary opens in view mode, a suggestion
  // becoming an itinerary in one click.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.suggest.setOrganization refuses an organization whose agreement does not include Map Studio, and keeps the owner the session names", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx: StudioToolContext = { ...makeCtx({ api }), scope: hostWriteScope };
  seedCommitSession(ctx, { name: "Wild Trail" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setOrganization", { organizationId: "org-7" });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.setOrganization", {
    organizationId: LAPSED_ORGANIZATION_ID,
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(ctx.ui.getState().suggestSession?.organizationId).toBe("org-7");
});

test("studio.itinerary.suggest.commit refuses an owner whose agreement does not include Map Studio before the session is marked", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx, { name: "Wild Trail" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setOrganization", {
    organizationId: LAPSED_ORGANIZATION_ID,
  });
  // The owner stopped taking an itinerary after the session named it.
  const scoped: StudioToolContext = { ...ctx, scope: hostWriteScope };
  const before = scoped.ui.getState();

  const result = await bus.dispatch(scoped, "studio.itinerary.suggest.commit", {});

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(suggestSpies.confirmItineraryImport).not.toHaveBeenCalled();
  expect(scoped.ui.getState()).toBe(before);
});

test("studio.itinerary.suggest.commit refuses with no api seam, no draft, or an invalid name", async () => {
  const bus = studioToolBus();

  // No api seam: a seeded session but no persistence wired.
  const noApi = makeCtx();
  seedCommitSession(noApi);
  expect((await bus.dispatch(noApi, "studio.itinerary.suggest.commit", {})).ok).toBe(false);

  // No draft: an open session that was never shaped into a draft.
  const { api } = makeApi(catalogFixture());
  const noDraft = makeCtx({ api });
  await bus.dispatch(noDraft, "studio.itinerary.suggestOpen", {});
  noDraft.ui.getState().setSuggestName("Wild Trail");
  expect((await bus.dispatch(noDraft, "studio.itinerary.suggest.commit", {})).ok).toBe(false);

  // A draft but a too-short name (the 2–30 gate, mirroring import.confirm).
  const { api: api2 } = makeApi(catalogFixture());
  const badName = makeCtx({ api: api2 });
  seedCommitSession(badName, { name: "x" });
  const result = await bus.dispatch(badName, "studio.itinerary.suggest.commit", {});
  expect(result.ok).toBe(false);
  expect(suggestSpies.confirmItineraryImport).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.commit marks the session error when the request throws", async () => {
  suggestSpies.confirmItineraryImport.mockRejectedValueOnce(new Error("suggest commit: 409"));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(result.ok).toBe(false);
  // The session stays open carrying the error so the form's banner surfaces it.
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "suggest commit: 409",
  });
});

test("studio.itinerary.suggest.commit shows the API's own sentence for a refused create and keeps the technical line on the result", async () => {
  suggestSpies.confirmItineraryImport.mockRejectedValueOnce(
    new MountayaConflictError("postItineraryImport: 409", 409, [
      { message: "an itinerary with this name already exists" },
    ]),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(result).toMatchObject({
    code: "conflict",
    detail: "an itinerary with this name already exists",
    error: "postItineraryImport: 409",
    ok: false,
  });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "an itinerary with this name already exists",
  });
});

test("studio.itinerary.suggest.commit narrates a thrown value that is no Error", async () => {
  // A value with no prototype: `String` of it throws, and so does a template literal.
  suggestSpies.confirmItineraryImport.mockRejectedValueOnce(Object.create(null));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(result).toMatchObject({
    code: "internal",
    error: "a value that cannot be printed",
    ok: false,
  });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({
    kind: "error",
    message: "a value that cannot be printed",
  });
});

test("studio.itinerary.suggest.commit attaches the session's collections best-effort", async () => {
  suggestSpies.confirmItineraryImport.mockResolvedValueOnce(createdItineraryFixture());
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.setCollections", {
    collectionIds: ["col-a", "col-b"],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  // The created itinerary is attached to each chosen collection; the result stays
  // ok:true and reports no failed attachments, with the same semantics as import.confirm.
  expect(result).toMatchObject({ data: { failedCollectionIds: [] }, ok: true });
  expect(suggestSpies.addItineraryToCollection).toHaveBeenCalledWith(api.client, "col-a", [
    "itin-new",
  ]);
  expect(suggestSpies.addItineraryToCollection).toHaveBeenCalledWith(api.client, "col-b", [
    "itin-new",
  ]);
});

test("studio.itinerary.suggest.commit lands in the editor on the created itinerary", async () => {
  // What "opened in the editor" concretely means: the created itinerary is the
  // active one and the url points at it, so the user carries straight on
  // shaping it. The summary has to SAY so: the model reads the summary, and a
  // caller that cannot tell it already landed there will try to get there, or
  // will report a state it never confirmed.
  suggestSpies.confirmItineraryImport.mockResolvedValueOnce(createdItineraryFixture());
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, map, url });
  seedCommitSession(ctx, { name: "Wild Trail" });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(result.ok).toBe(true);
  expect(result.ok ? result.summary : "").toContain("opened it in the editor");
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(url.written.at(-1)).toEqual({ creating: undefined, itinerary_id: "itin-new" });
});

test("an agent-origin discard keeps the open itinerary in the editor", async () => {
  // The co-pilot abandoning the suggest surface must not take the user's open route out
  // of the editor, any more than its suggestOpen may: the same user-visible symptom one
  // tool later, activeItineraryId going null on the discard with every tool result
  // reporting ok.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ url });
  ctx.origin = "agent";
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  url.written.length = 0;

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(url.written).toEqual([]);
});

test("the suggest staging verbs answer no-session with no suggest surface open, and touch nothing", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ map, url });
  // An edit of the open itinerary's own segment, which no suggest verb has any claim on.
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  ctx.ui.getState().setOpenContent("create");
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  // Each refusal names what was asked and the verb to call first, and says nothing about
  // parameters to a verb that sets none.
  for (const [name, input, verb] of [
    ["studio.itinerary.suggest.setName", { name: "Tour" }, "set suggestion name"],
    [
      "studio.itinerary.suggest.setOrganization",
      { organizationId: null },
      "set suggestion organization",
    ],
    ["studio.itinerary.suggest.setPrivate", { isPrivate: false }, "set suggestion privacy"],
    [
      "studio.itinerary.suggest.setCollections",
      { collectionIds: [] },
      "set suggestion collections",
    ],
    ["studio.itinerary.suggest.clearDraft", {}, "clear suggestion draft"],
    ["studio.itinerary.suggest.discard", {}, "discard suggestion"],
  ] as const) {
    expect(await bus.dispatchUnsafe(ctx, name, input), name).toEqual({
      code: "no-session",
      error: `${verb}: the suggest surface is not open; open it with studio.itinerary.suggestOpen first`,
      ok: false,
    });
  }

  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(confirm).not.toHaveBeenCalled();
  expect(map.setItineraryPreview).not.toHaveBeenCalled();
  expect(url.written).toEqual([]);
});

test("the suggest staging verbs name the category of each refusal", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx, { name: "x" });

  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {})).toMatchObject({
    code: "invalid-input",
    ok: false,
  });

  ctx.confirm = async () => false;
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {})).toMatchObject({
    code: "confirmation-denied",
    ok: false,
  });
  // An edit armed while the suggest surface shows is an edit of its draft, which the discard
  // asks about.
  ctx.ui.getState().setOpenContent("suggest");
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "0" });
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {})).toMatchObject({
    code: "confirmation-denied",
    ok: false,
  });
  expect(suggestSpies.confirmItineraryImport).not.toHaveBeenCalled();
});

test("a second studio.itinerary.suggest.commit while the first is out is refused and sends nothing", async () => {
  let settle: (itinerary: ReturnType<typeof createdItineraryFixture>) => void = () => undefined;
  suggestSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);

  const first = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
  await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));

  const second = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(second).toMatchObject({ code: "conflict", ok: false });
  expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1);

  settle(createdItineraryFixture());
  expect((await first).ok).toBe(true);
});

test("studio.itinerary.suggest.commit refuses a second commit of the same draft while the first is out, whatever a parameter setter wrote meanwhile", async () => {
  let settle: (itinerary: ReturnType<typeof createdItineraryFixture>) => void = () => undefined;
  suggestSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);

  const first = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
  await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
  // A co-pilot run sets a parameter while the reader's commit is out, which writes the session's
  // status back to idle.
  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 15000 });

  const second = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(second.ok).toBe(false);
  expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1);

  settle(createdItineraryFixture());
  expect((await first).ok).toBe(true);
});

/**
 * stagedSuggestion opens the suggest surface over `itin-1`, generates a batch and stages a draft
 * from its third candidate. The reader's confirm seam answers yes.
 */
const stagedSuggestion = async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  suggestDataSpies.directions.mockResolvedValueOnce(directionsResult(15000, 9000));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const confirm = vi.fn(async () => true);
  const ctx = {
    ...makeCtx({ api, capabilities: ["authenticated", "editor", "embedding"] }),
    confirm,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await primeStartFrom(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "First Leg",
  });
  confirm.mockClear();

  return { bus, confirm, ctx };
};

test("studio.itinerary.suggest.discard over a staged draft with no armed edit asks first, and a decline keeps the draft and the surface", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => false);
  const ctx = { ...makeCtx(), confirm };
  seedCommitSession(ctx, { name: "Wild Trail" });
  ctx.ui.getState().setOpenContent("suggest");
  const draft = ctx.ui.getState().suggestSession?.draft;
  expect(draft).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();

  const declined = await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});

  expect(declined).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "studio.itinerary.suggest.discard",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().suggestSession?.draft).toBe(draft);
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

test("leaveDraftSurface over a staged suggestion asks with the shared discard prompt, and a decline keeps the surface, the session and the draft", async () => {
  const { confirm, ctx } = await stagedSuggestion();
  const session = ctx.ui.getState().suggestSession;
  confirm.mockResolvedValueOnce(false);

  const result = await leaveDraftSurface(ctx, "suggest");

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "studio.sidenav.back",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().openContent).toBe("suggest");
  expect(ctx.ui.getState().suggestSession).toBe(session);
});

test("leaveDraftSurface over a staged suggestion ends the session as the suggestion's discard does once the reader agrees", async () => {
  const { confirm, ctx } = await stagedSuggestion();
  const map = createMapClientSpy(vi.fn);

  const result = await leaveDraftSurface({ ...ctx, map }, "suggest");

  expect(result).toEqual({
    ok: true,
    summary: "Discarded the suggest-itineraries surface and its draft.",
  });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.suggest.discard over the co-pilot's session, which takes no surface, ends no edit of the reader's itinerary and asks nothing", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx = { ...makeCtx(), confirm };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});
  // The reader goes on editing their own itinerary beside the conversation.
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" },
    "studio.itinerary.suggest.discard",
    {},
  );

  expect(result).toEqual({ ok: true, summary: "Discarded the suggest surface." });
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.suggest.discard over a session that took no surface drops the map's preview of its candidates", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});
  expect(ctx.ui.getState().openContent).toBeNull();

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" },
    "studio.itinerary.suggest.discard",
    {},
  );

  // The co-pilot's candidates are painted over the reader's itinerary with no surface on
  // screen, and leave the map with the session.
  expect(result.ok).toBe(true);
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
});

test("studio.itinerary.suggest.discard leaves the map's preview alone while the import surface shows", async () => {
  const { bus, ctx } = await stagedSuggestion();
  // The co-pilot holds a session of its own, and the reader opens an import.
  await leaveToHeadlessSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  expect(ctx.ui.getState().openContent).toBe("import");
  const map = createMapClientSpy(vi.fn);

  const result = await bus.dispatch({ ...ctx, map }, "studio.itinerary.suggest.discard", {});

  // The map previews the import's own draft there, which is not the suggestion's to drop.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(map.setItineraryPreview).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.discard of the co-pilot's session, which takes no surface, closes the session and leaves what shows", async () => {
  const { bus, confirm, ctx } = await stagedSuggestion();
  await leaveToHeadlessSession(bus, ctx);
  confirm.mockClear();
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  // The zone surface is not the suggestion's to close, and the selection names a segment of
  // the itinerary behind it.
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
  expect(confirm).not.toHaveBeenCalled();
});

test.each([["studio.itinerary.suggest.discard"], ["studio.itinerary.suggest.clearDraft"]] as const)(
  "%s drops the selection that names an entity of the draft it drops",
  async (name) => {
    const { bus, ctx } = await stagedSuggestion();
    const segmentId = ctx.ui.getState().suggestSession?.draft?.segments[0]?.id ?? "";
    // The staging armed the draft's segment, whose selection the same segment may take.
    await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId });
    expect(ctx.ui.getState().selection).toEqual({ id: segmentId, kind: "segment" });

    const result = await bus.dispatch(ctx, name, {});

    // The map's emphasis follows the selection: one that names no line of what is shown dims
    // every line of it.
    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().selection).toBeNull();
  },
);

test("studio.itinerary.suggest.clearDraft over the co-pilot's session ends no edit of the itinerary the reader works on", async () => {
  const { bus, ctx } = await stagedSuggestion();
  await leaveToHeadlessSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.suggest.clearDraft over the co-pilot's session leaves the map's preview to what shows", async () => {
  const { bus, ctx } = await stagedSuggestion();
  await leaveToHeadlessSession(bus, ctx);
  // The map is read from here on: what it previews now is no draft of this suggestion.
  const map = createMapClientSpy(vi.fn);

  const result = await bus.dispatch({ ...ctx, map }, "studio.itinerary.suggest.clearDraft", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.draft).toBeNull();
  expect(map.setItineraryPreview).not.toHaveBeenCalled();
});

test("studio.itinerary.suggest.commit ends the edit armed on the draft's own segment with the draft it closes", async () => {
  const { bus, ctx } = await stagedSuggestion();
  suggestSpies.confirmItineraryImport.mockResolvedValueOnce(createdItineraryFixture());
  // The reader creates with an edit of the draft's segment still armed.
  const begin = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(begin.ok).toBe(true);

  const committed = await bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});

  expect(committed.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).toBeNull();
  // Left armed, the engine would stand on a segment of a draft that is closed.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("a begin while studio.itinerary.suggest.commit is out is refused with edit-in-progress, and the created itinerary takes the editor", async () => {
  const { bus, ctx } = await stagedSuggestion();
  let land: (itinerary: ReturnType<typeof createdItineraryFixture>) => void = () => undefined;
  suggestSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = resolve;
      }),
  );
  // The staging armed the draft's segment: the reader cancels that edit, then creates.
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  const committing = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
  await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));

  // The create is out: the editor is held for the itinerary it makes.
  const segmentId = ctx.ui.getState().suggestSession?.draft?.segments[0]?.id ?? "";
  const begin = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId,
  });
  expect(begin).toEqual({ code: "edit-in-progress", error: "edit-in-progress: create", ok: false });

  land(createdItineraryFixture());
  const committed = await committing;

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(committed).toEqual({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created itinerary itin-new from the suggestion and opened it in the editor.",
  });
});

test("while studio.itinerary.suggest.commit is out its session is held: a back, a discard, a step back, a start-from, a pick and an open of another surface answer conflict", async () => {
  const { bus, confirm, ctx } = await stagedSuggestion();
  let land: (itinerary: ReturnType<typeof createdItineraryFixture>) => void = () => undefined;
  suggestSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = resolve;
      }),
  );
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  const committing = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
  await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
  const conflict = { code: "conflict", ok: false };

  expect(await bus.dispatch(ctx, "studio.sidenav.back", {})).toMatchObject(conflict);
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.discard", {})).toMatchObject(conflict);
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.clearDraft", {})).toMatchObject(
    conflict,
  );
  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.startFrom", {
      itineraryName: "Second Trail",
      segmentName: "Second Leg",
    }),
  ).toMatchObject(conflict);
  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.applyCandidate", {
      seed: 3,
      segmentName: "Picked",
    }),
  ).toMatchObject(conflict);
  expect(await bus.dispatch(ctx, "studio.itinerary.import.open", {})).toMatchObject(conflict);
  expect(await bus.dispatch(ctx, "studio.itinerary.createOpen", {})).toMatchObject(conflict);
  expect(confirm).not.toHaveBeenCalled();

  land(createdItineraryFixture());
  const committed = await committing;

  expect(committed).toEqual({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created itinerary itin-new from the suggestion and opened it in the editor.",
  });
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("while studio.itinerary.suggest.commit is out a write to the draft or the session it sent answers conflict, and a pick is still cancelled", async () => {
  const { bus, ctx } = await stagedSuggestion();
  let land: (itinerary: ReturnType<typeof createdItineraryFixture>) => void = () => undefined;
  suggestSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = resolve;
      }),
  );
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  const committing = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
  await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
  const sent = ctx.ui.getState().suggestSession;
  const segmentId = sent?.draft?.segments[0]?.id ?? "";
  const conflict = { code: "conflict", ok: false };

  const writes = [
    bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
      color: "#2196f3",
      icon: "droplet",
      itineraryId: "itin-1",
      lngLat: [6.5, 45.5],
      mode: "point",
      name: "Lost",
    }),
    bus.dispatch(ctx, "studio.itinerary.segment.rename", {
      itineraryId: "itin-1",
      name: "Ridge",
      segmentId,
    }),
    bus.dispatch(ctx, "studio.itinerary.suggest.setName", { name: "Renamed trail" }),
    bus.dispatch(ctx, "studio.itinerary.suggest.beginPick", { target: "start" }),
  ];

  for (const write of await Promise.all(writes)) {
    expect(write).toMatchObject(conflict);
  }
  expect(ctx.ui.getState().suggestSession).toBe(sent);
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.cancelPick", {})).toMatchObject({
    ok: true,
  });

  land(createdItineraryFixture());

  expect(await committing).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test.each([
  { input: {}, name: "studio.itinerary.suggest.discard" },
  { input: {}, name: "studio.itinerary.suggest.clearDraft" },
  {
    input: { seed: 2, segmentName: "Second Leg" },
    name: "studio.itinerary.suggest.applyCandidate",
  },
] as const)(
  "$name answered yes once studio.itinerary.suggest.commit went out while it asked answers conflict, and the created itinerary takes the editor",
  async ({ input, name }) => {
    const { bus, confirm, ctx } = await stagedSuggestion();
    let land: (itinerary: ReturnType<typeof createdItineraryFixture>) => void = () => undefined;
    suggestSpies.confirmItineraryImport.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = resolve;
        }),
    );
    await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
    let answer: (approved: boolean) => void = () => undefined;
    confirm.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const chained: string[] = [];
    // Typed over no outputs map, where one `ok` answers every name: nothing reads what it chained.
    const recording: ToolBusDispatch<StudioToolContext> = {
      dispatch: async (_ctx, chainedName): Promise<ToolResult> => {
        chained.push(chainedName);

        return { ok: true, summary: "stubbed" };
      },
      dispatchUnsafe: async () => ({ ok: true, summary: "stubbed" }),
    };
    const dropping = bus.dispatch({ ...ctx, bus: recording }, name, input);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    // The reader creates from the draft while the question stands, then agrees to drop it.
    const committing = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
    await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
    answer(true);

    expect(await dropping).toMatchObject({ code: "conflict", ok: false });
    expect(chained).toEqual([]);
    expect(ctx.ui.getState().suggestSession?.draft).not.toBeNull();

    land(createdItineraryFixture());

    expect(await committing).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
    expect(ctx.ui.getState().suggestSession).toBeNull();
  },
);

test("studio.itinerary.suggest.commit that fails once a store write replaced its mark writes no error on the session", async () => {
  let fail: (error: Error) => void = () => undefined;
  suggestSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  seedCommitSession(ctx);
  ctx.ui.getState().setOpenContent("suggest");

  const committing = bus.dispatch(ctx, "studio.itinerary.suggest.commit", {});
  await vi.waitFor(() => expect(suggestSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
  // The create is out. The bus holds the session's setters meanwhile, and a write to the store
  // itself replaces the commit's mark.
  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 20000 }),
  ).toMatchObject({ code: "conflict", ok: false });
  ctx.ui.getState().setSuggestionStatus({ kind: "idle" });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });

  fail(new Error("the create failed"));
  const committed = await committing;

  // The failure is the commit's answer, and the status the store write set stands.
  expect(committed).toMatchObject({ error: "the create failed", ok: false });
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("studio.itinerary.suggest.applyCandidate over a staged draft ends the draft's own edit once the reader agrees, and no edit on a decline", async () => {
  const { bus, confirm, ctx } = await stagedSuggestion();
  // The reader edits the draft's segment, which is selected.
  const begin = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(begin.ok).toBe(true);
  ctx.ui.getState().select({ id: "0", kind: "segment" });
  const chained: string[] = [];
  // Typed over no outputs map, where one `ok` answers every name: the handler reads `ok` alone
  // of what it chained.
  const recording: ToolBusDispatch<StudioToolContext> = {
    dispatch: async (_ctx, name): Promise<ToolResult> => {
      chained.push(name);

      return { ok: true, summary: "stubbed" };
    },
    dispatchUnsafe: async () => ({ ok: true, summary: "stubbed" }),
  };
  const picking = { ...ctx, bus: recording };

  confirm.mockResolvedValueOnce(false);
  const declined = await bus.dispatch(picking, "studio.itinerary.suggest.applyCandidate", {
    seed: 2,
    segmentName: "Second Leg",
  });

  expect(declined).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("0");
  expect(ctx.ui.getState().suggestSession?.draft).not.toBeNull();
  expect(chained).toEqual([]);

  confirm.mockResolvedValueOnce(true);
  const applied = await bus.dispatch(picking, "studio.itinerary.suggest.applyCandidate", {
    seed: 2,
    segmentName: "Second Leg",
  });

  // Left armed, the engine would stand on a segment of a draft the pick closed, and the selection
  // would name an entity the open itinerary does not hold.
  expect(applied.ok).toBe(true);
  expect(chained).toEqual(["studio.itinerary.segment.create"]);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});
