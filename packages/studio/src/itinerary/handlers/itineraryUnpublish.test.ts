import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeApiCtx, makeItinerary, openImportDraft } from "../../../test/itineraryTestHelpers.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The unpublish verb calls the hookless REST fn at module load, so stub just that one.
const restSpies = vi.hoisted(() => ({ unpublishItinerary: vi.fn() }));

vi.mock("./restItineraries.js", async () => {
  const actual =
    await vi.importActual<typeof import("./restItineraries.js")>("./restItineraries.js");

  return { ...actual, unpublishItinerary: restSpies.unpublishItinerary };
});

/** withdrawn is the itinerary the stubbed endpoint answers with: back on draft. */
const withdrawn = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  has_unpublished_changes: false,
  published_at: null,
  status: "draft",
});

/**
 * editorCtx builds a ctx wired for the withdrawal with the itinerary open and the confirm
 * gate APPROVING.
 *
 * Stating the approval is not boilerplate: the bus refuses a `requiresConfirmation` tool
 * outright when no gate is supplied, so a harness that omitted it would test the refusal on
 * every case below and report it as the handler working.
 */
const editorCtx = (cache: StudioCache): StudioToolContext => {
  const ctx = makeApiCtx(["editor"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    published_at: new Date("2026-08-01T10:00:00Z"),
    status: "published",
  });

  return ctx;
};

beforeEach(() => {
  restSpies.unpublishItinerary.mockReset();
});

test("studio.itinerary.unpublish withdraws the publication and mirrors the draft back", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
  expect(restSpies.unpublishItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
  expect(ctx.ui.getState().activeItinerary?.status).toBe("draft");
  expect(cache.written).toEqual([
    {
      key: { id: "itin-1", kind: "itinerary" },
      value: expect.objectContaining({ status: "draft" }),
    },
  ]);

  // The PUBLISHED entry is what the withdrawal changed, and it is the one named, for the
  // same prefix reason the publish twin spells out: the draft key is a PREFIX of the
  // published one, so naming it would evict both and throw away the payload seeded above.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary", surface: "published" }]);
  expect(cache.invalidated).not.toContainEqual({ id: "itin-1", kind: "itinerary" });
});

test("studio.itinerary.unpublish over a cache whose set throws answers ok and mirrors the draft back", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.set = () => {
    throw new Error("the host's cache is gone");
  };
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  expect(result).toEqual({ ok: true, summary: "Unpublished itinerary itin-1." });
  expect(ctx.ui.getState().activeItinerary?.status).toBe("draft");
});

test("studio.itinerary.unpublish leaves a different open itinerary's active slot alone", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // Withdrawing from a LIST, with another itinerary open in the editor. The response is
  // about itin-2 and must not land in the slot showing itin-1.
  await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-2" });

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  expect(ctx.ui.getState().activeItinerary?.status).toBe("published");
});

test("studio.itinerary.unpublish with a staged draft showing refuses draft-open without asking", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;
  openImportDraft(ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  expect(result).toMatchObject({ code: "draft-open", ok: false });
  expect(confirm).not.toHaveBeenCalled();
  expect(restSpies.unpublishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.unpublish with no persistence seam refuses no-api without asking", async () => {
  const bus = studioToolBus();
  const ctx = { ...editorCtx(fakeStudioCache()), api: undefined };
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(confirm).not.toHaveBeenCalled();
});

test("studio.itinerary.unpublish asks first, and a refused prompt makes no request", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  const confirm = vi.fn(async () => false);
  ctx.confirm = confirm;

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  // Withdrawal breaks every share link and every embed pointing at the itinerary, and none
  // of that is visible from the studio, so the prompt is the point, and a dismissal has to
  // stop the request rather than merely report afterwards.
  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(restSpies.unpublishItinerary).not.toHaveBeenCalled();

  // The prompt names the withdrawal's own copy rather than falling back to the generic one,
  // and it carries the acknowledge prompt on the nested `acknowledge`: the same shape
  // `studio.itinerary.delete` sends, so the tick box gates this confirm exactly as it gates
  // a delete's. Asserted here rather than on the tool definition, because what matters is
  // that the policy survives the bus's trip to ctx.confirm; reading it off the definition
  // would pass on a bus that dropped it.
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      acknowledge: expect.objectContaining({
        acknowledgeLabel: "confirm.unpublishItineraryAcknowledge",
      }),
      confirmLabel: "confirm.unpublish",
      descriptionLabel: "confirm.unpublishItinerary.body",
      name: "studio.itinerary.unpublish",
      titleLabel: "confirm.unpublishItinerary.title",
    }),
  );
});

test("studio.itinerary.unpublish is allowed while a peer holds a lock", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  // The asymmetry with publish, pinned so it cannot be "fixed" into symmetry. Publishing
  // FREEZES the current content, so a held lock is an edit that would be frozen unfinished.
  // Withdrawal freezes nothing (it removes the copy the public sees and leaves every draft
  // entity where it was), so refusing here would block a legitimate act for a state it
  // cannot corrupt.
  expect(result.ok).toBe(true);
  expect(restSpies.unpublishItinerary).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.unpublish is allowed while a local edit session is open", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  // The other half of the same asymmetry: the user's own unfinished edit is not a reason to
  // keep a publication live.
  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
});

test("studio.itinerary.unpublish refuses while an import or suggestion draft is open", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);
  // A draft owns the editor while its surface shows.
  ctx.ui.getState().setOpenContent("import");

  const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });

  // A proposal has never been saved, so it has no publication, and withdrawing the one
  // belonging to the itinerary sitting behind it is not what the click meant. The refusal is
  // typed, and no request is made.
  expect(result).toMatchObject({ code: "draft-open", ok: false });
  expect(restSpies.unpublishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.unpublish is withheld from the LLM manifest", () => {
  const bus = studioToolBus();

  // The twin of the publish rule: deciding what the public may no longer see is an editorial
  // act, so the model is never offered it.
  const names = bus
    .manifest(new Set(["authenticated", "editor", "embedding", "share"]))
    .map((entry) => entry.name);

  expect(names).not.toContain("studio.itinerary.unpublish");
});

test("studio.itinerary.unpublish leaves no rejection unhandled when the cache fails the eviction it does not await", async () => {
  restSpies.unpublishItinerary.mockResolvedValue(withdrawn());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  // A plain function and no spy: a spy reads the promise it returns to record how it settled,
  // which handles the very rejection this case is about.
  cache.invalidate = (): Promise<never> => Promise.reject(new Error("the cache is down"));
  const ctx = editorCtx(cache);
  ctx.confirm = async () => true;
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);

  try {
    const result = await bus.dispatch(ctx, "studio.itinerary.unpublish", { itineraryId: "itin-1" });
    // The runtime reports a rejection after the turn that left it unhandled.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    // The write landed. The eviction is not awaited, and a cache that fails it fails nothing.
    expect(result.ok).toBe(true);
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", record);
  }
});
