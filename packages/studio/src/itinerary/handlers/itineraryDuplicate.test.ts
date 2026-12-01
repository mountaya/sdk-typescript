import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { hostWriteScope, LAPSED_ORGANIZATION_ID } from "../../../test/editorTestHelpers.js";
import {
  makeApiCtx,
  makeItinerary,
  makeSegment,
  openImportDraft,
} from "../../../test/itineraryTestHelpers.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The duplicate verb calls the hookless REST fn at module load, so stub just that one.
const restSpies = vi.hoisted(() => ({ duplicateItinerary: vi.fn() }));

vi.mock("./restItineraries.js", async () => {
  const actual =
    await vi.importActual<typeof import("./restItineraries.js")>("./restItineraries.js");

  return { ...actual, duplicateItinerary: restSpies.duplicateItinerary };
});

/** copied is the new itinerary the stubbed endpoint answers with. */
const copied = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  id: "itin-2",
  name: "Test itinerary (copy)",
});

/** editorCtx builds a ctx wired for the duplicate verb with the source open. */
const editorCtx = (cache: StudioCache): StudioToolContext => {
  const ctx = makeApiCtx(["editor"], cache);
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [makeSegment("seg-a"), makeSegment("seg-b"), makeSegment("seg-c")],
  });

  return ctx;
};

beforeEach(() => {
  restSpies.duplicateItinerary.mockReset();
});

test("studio.itinerary.duplicate copies the chosen run into a new itinerary", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    organizationId: "org-2",
    segmentIds: ["seg-a", "seg-b"],
    waypointIds: ["wp-a"],
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-2" }, ok: true });
  expect(restSpies.duplicateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", {
    name: "Test itinerary (copy)",
    organization_id: "org-2",
    segment_ids: ["seg-a", "seg-b"],
    waypoint_ids: ["wp-a"],
  });
});

test("studio.itinerary.duplicate leaves both lists out of the body when it names none, copying the whole source", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-2" }, ok: true });
  const [, , params] = restSpies.duplicateItinerary.mock.calls[0] ?? [];
  expect(params).toEqual({
    name: "Test itinerary (copy)",
    organization_id: undefined,
    segment_ids: undefined,
    waypoint_ids: undefined,
  });
});

test("studio.itinerary.duplicate sends an empty waypoint list as it is, which copies no waypoint", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    waypointIds: [],
  });

  expect(restSpies.duplicateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", {
    name: "Test itinerary (copy)",
    organization_id: undefined,
    segment_ids: undefined,
    waypoint_ids: [],
  });
});

test("studio.itinerary.duplicate refuses a named run with a hole in the open itinerary, before any request", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a", "seg-c"],
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(restSpies.duplicateItinerary).not.toHaveBeenCalled();
});

test.each([
  ["1,001 segments", { segmentIds: Array.from({ length: 1_001 }, (_, i) => `seg-${i}`) }],
  ["5,001 waypoints", { waypointIds: Array.from({ length: 5_001 }, (_, i) => `wp-${i}`) }],
  ["an empty segment list", { segmentIds: [] }],
])("studio.itinerary.duplicate refuses %s at the boundary", async (_case, lists) => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    ...lists,
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(restSpies.duplicateItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.duplicate refuses an organization whose agreement does not include Map Studio, and writes nothing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = { ...editorCtx(cache), scope: hostWriteScope };
  ctx.ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    organizationId: LAPSED_ORGANIZATION_ID,
    segmentIds: ["seg-a"],
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(restSpies.duplicateItinerary).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
  expect(cache.written).toEqual([]);
});

test("studio.itinerary.duplicate over a cache whose set throws answers ok with the copy's id and closes the form", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.set = () => {
    throw new Error("the host's cache is gone");
  };
  const ctx = editorCtx(cache);
  ctx.ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  // The copy exists: a failure here would leave the form open, and a retry would copy twice.
  expect(result).toMatchObject({ data: { itineraryId: "itin-2" }, ok: true });
  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
  expect(restSpies.duplicateItinerary).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.duplicate seeds the copy's cache and refreshes the listing", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  expect(cache.written).toEqual([
    { key: { id: "itin-2", kind: "itinerary" }, value: expect.objectContaining({ id: "itin-2" }) },
  ]);
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
});

test("studio.itinerary.duplicate leaves the source itinerary open and untouched", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  // Copying must never yank the user out of the itinerary they are working on.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.duplicate refuses a selection with a hole in it", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a", "seg-c"],
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("unbroken run"),
    ok: false,
  });
  expect(restSpies.duplicateItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.duplicate closes the form once the copy lands", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.duplicate.open", { itineraryId: "itin-1" });
  await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
});

test("studio.itinerary.duplicate raises no confirm prompt", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx: StudioToolContext = { ...editorCtx(fakeStudioCache()), confirm };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  // Nothing is destroyed, and the form is already the deliberate step.
  expect(confirm).not.toHaveBeenCalled();
});

test("the duplicate form opens for an itinerary and closes back to nothing", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.duplicate.open", { itineraryId: "itin-1" });

  expect(ctx.ui.getState().itineraryDuplicate).toEqual({ itineraryId: "itin-1" });

  await bus.dispatch(ctx, "studio.itinerary.duplicate.close", {});

  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
});

test("studio.itinerary.duplicate refuses while an import or suggestion draft is open", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);
  // A draft owns the editor while its surface shows.
  ctx.ui.getState().setOpenContent("import");

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  // The copy would be made from the persisted rows while the form lists the
  // proposal's, so the verb refuses rather than silently copying the wrong thing.
  expect(result).toMatchObject({ code: "draft-open", ok: false });
  expect(restSpies.duplicateItinerary).not.toHaveBeenCalled();
});

test("the duplicate form refuses to open while a draft is open", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);
  // A draft owns the editor while its surface shows.
  ctx.ui.getState().setOpenContent("import");

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate.open", {
    itineraryId: "itin-1",
  });

  // Refused at the click rather than at Save, and nothing is written: a form that can
  // only dispatch a persisted-itinerary verb must not open over a proposal.
  expect(result).toMatchObject({ code: "draft-open", ok: false });
  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
});

test("studio.itinerary.duplicate leaves no rejection unhandled when the cache fails the eviction it does not await", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(copied());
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
    const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
      itineraryId: "itin-1",
      name: "Test itinerary (copy)",
      segmentIds: ["seg-a", "seg-b"],
      waypointIds: [],
    });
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

test("studio.itinerary.duplicate the API made and nothing names is saved: ok, the form closed, read again", async () => {
  // The copy committed and its answer could not be given again, with no Location naming it.
  restSpies.duplicateItinerary.mockResolvedValue(null);
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);
  ctx.ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });
  const source = ctx.ui.getState().activeItinerary;

  const result = await bus.dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
    segmentIds: ["seg-a"],
  });

  expect(result).toMatchObject({
    data: { itineraryId: "" },
    ok: true,
    summary: expect.stringContaining("Duplicated the itinerary."),
  });
  // Sent once, and the form is closed, so its confirm cannot copy it a second time.
  expect(restSpies.duplicateItinerary).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
  // The listings and the tiles are read again, so the copy shows once they answer.
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalledOnce();
  // Nothing names the copy, so no entry is seeded, and the source stays open as it was.
  expect(cache.written).toEqual([]);
  expect(ctx.ui.getState().activeItinerary).toBe(source);
});

test("studio.itinerary.duplicate the API made and nothing names answers ok when the listing's eviction fails", async () => {
  restSpies.duplicateItinerary.mockResolvedValue(null);
  const cache = fakeStudioCache();
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };
  const ctx = editorCtx(cache);
  ctx.ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Test itinerary (copy)",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
});
