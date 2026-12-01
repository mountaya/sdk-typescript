import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeApiCtx, makeItinerary, openImportDraft } from "../../../test/itineraryTestHelpers.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The publish verb calls the hookless REST fn at module load, so stub just that one.
const restSpies = vi.hoisted(() => ({ publishItinerary: vi.fn() }));

vi.mock("./restItineraries.js", async () => {
  const actual =
    await vi.importActual<typeof import("./restItineraries.js")>("./restItineraries.js");

  return { ...actual, publishItinerary: restSpies.publishItinerary };
});

/** published is the itinerary the stubbed endpoint answers with. */
const published = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  has_unpublished_changes: false,
  published_at: new Date("2026-08-01T10:00:00Z"),
  status: "published",
});

/**
 * editorCtx builds a ctx wired for publish with the itinerary open, for a viewer who holds the
 * `publish` entitlement: an organization whose agreement includes Map Publishing.
 */
const editorCtx = (cache: StudioCache): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setEntitlements("publish");
  const ctx = makeApiCtx(["editor"], cache, { viewer });
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return ctx;
};

beforeEach(() => {
  restSpies.publishItinerary.mockReset();
});

test("studio.itinerary.publish over a cache whose set throws answers ok and mirrors the published itinerary", async () => {
  restSpies.publishItinerary.mockResolvedValue(published());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.set = () => {
    throw new Error("the host's cache is gone");
  };
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  expect(result).toEqual({ ok: true, summary: "Published itinerary itin-1." });
  expect(ctx.ui.getState().activeItinerary?.status).toBe("published");
});

test("studio.itinerary.publish freezes the draft and mirrors the published itinerary", async () => {
  restSpies.publishItinerary.mockResolvedValue(published());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
  expect(restSpies.publishItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
  expect(ctx.ui.getState().activeItinerary?.status).toBe("published");
  expect(cache.written).toEqual([
    {
      key: { id: "itin-1", kind: "itinerary" },
      value: expect.objectContaining({ status: "published" }),
    },
  ]);

  // The seeded write covers the DRAFT entry only, and publishing is precisely what
  // changes the PUBLISHED one the preview wizards read. Without this invalidation a
  // wizard open on the itinerary would keep rendering the pre-publish state: for a
  // first publish, the unpublished panel, right after the publisher pressed Publish.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary", surface: "published" }]);
});

test("studio.itinerary.publish leaves the draft entry it just seeded alone", async () => {
  restSpies.publishItinerary.mockResolvedValue(published());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  // The publish seeds the DRAFT itinerary with the authoritative payload and evicts the
  // PUBLISHED surface, the one the preview wizards read. Naming the draft instead would
  // discard the payload seeded moments earlier and refetch the itinerary the editor is
  // already showing, and the two spellings are one field apart at the call site.
  //
  // The exact list is asserted rather than the draft's absence alone, so this cannot pass
  // vacuously if the eviction is ever dropped altogether, which would leave the wizards
  // stale in a different way.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary", surface: "published" }]);
  expect(cache.invalidated).not.toContainEqual({ id: "itin-1", kind: "itinerary" });
});

test("studio.itinerary.publish is refused while a peer holds any of the itinerary's locks", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  expect(result).toMatchObject({ code: "collab-locked", ok: false });
  expect(restSpies.publishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.publish is refused for a group lock too, not just a segment one", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment-group", "grp-1", "peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  expect(result).toMatchObject({ code: "collab-locked", ok: false });
});

test("studio.itinerary.publish is refused while a local edit session is open", async () => {
  restSpies.publishItinerary.mockResolvedValue(published());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  // An open edit is exactly the half-finished state a publish must not freeze, so
  // the answer names the armed engine rather than failing generically.
  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(restSpies.publishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.publish refuses a viewer without the publish entitlement before any request", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  // An organization whose agreement does not include Map Publishing publishes nothing the
  // public is served, so the verb says so rather than letting the API refuse it.
  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(result.ok ? "" : result.error).toContain("publish entitlement");
  expect(restSpies.publishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.publish refuses a personal itinerary before the entitlement", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  // The API asks the personal-space question before Map Publishing, and so does the verb.
  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(restSpies.publishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.publish is withheld from the LLM manifest", () => {
  const bus = studioToolBus();

  // Publishing is an editorial act: deciding what the public should now see. The
  // model is never offered it, so a run can never publish half-finished work.
  const names = bus
    .manifest(new Set(["authenticated", "editor", "embedding", "share"]))
    .map((entry) => entry.name);

  expect(names).not.toContain("studio.itinerary.publish");
});

test("studio.itinerary.publish refuses while an import or suggestion draft is open", async () => {
  restSpies.publishItinerary.mockResolvedValue(published());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);
  // A draft owns the editor while its surface shows.
  ctx.ui.getState().setOpenContent("import");

  const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  // A proposal has never been saved, so there is nothing to freeze, and publishing
  // the itinerary sitting behind it is not what the click meant. The refusal is
  // typed, and no request is made.
  expect(result).toMatchObject({ code: "draft-open", ok: false });
  expect(restSpies.publishItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.publish leaves no rejection unhandled when the cache fails the eviction it does not await", async () => {
  restSpies.publishItinerary.mockResolvedValue(published());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  // A plain function and no spy: a spy reads the promise it returns to record how it settled,
  // which handles the very rejection this case is about.
  cache.invalidate = (): Promise<never> => Promise.reject(new Error("the cache is down"));
  const ctx = editorCtx(cache);
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);

  try {
    const result = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });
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
