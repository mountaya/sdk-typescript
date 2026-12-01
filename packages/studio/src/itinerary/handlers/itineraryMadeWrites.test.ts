import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { makeApiCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { mapToolError } from "../../strings/rules/formError.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * The itinerary verbs over a write the API made and could not answer again: its first request
 * committed, its answer was lost (a 504 past the request's budget), and the client's repeat under
 * the same key met the 409 coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. The REST adapter is real and
 * the wire is stubbed, so what is proved is the whole path: the verb answers `ok`, the write is
 * never sent a second time, and the studio reads again what the write left.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A response shaped the way the API answers, so the transport decodes it as a real one. */
const answered = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status });

/**
 * madeAnswer is the 409 a repeat of a write's key is answered with once the write was made and
 * its answer cannot be given again, its first answer described by `metadata`.
 */
const madeAnswer = (metadata: Readonly<Record<string, unknown>>): Response =>
  answered(
    {
      errors: [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "Made." }],
      extensions: { metadata },
    },
    409,
  );

/** A fetch that answers each call with the next of `answers`, recording what was asked. */
const answering = (...answers: (() => Response)[]) => {
  const spy = vi.fn<typeof fetch>(async () => {
    const next = answers.shift();
    if (next === undefined) {
      throw new Error("no answer left for this call");
    }

    return next();
  });
  vi.stubGlobal("fetch", spy);

  return spy;
};

/** The method and path each call of a fetch spy asked for. */
const requests = (spy: ReturnType<typeof answering>) =>
  spy.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);

/** An itinerary as a read answers it once a made write is read again. */
const readAgain = (overrides: Partial<ItineraryWithDetails>) => ({
  data: { ...makeItinerary(), ...overrides },
});

/**
 * editorCtx builds a ctx over the real REST adapter, with the itinerary open, for a viewer whose
 * organization's agreement includes Map Publishing, who confirms every prompt.
 */
const editorCtx = () => {
  const cache = fakeStudioCache();
  const viewer = fakeViewer();
  viewer.setEntitlements("publish");
  const ctx: StudioToolContext = makeApiCtx(["authenticated", "editor"], cache, { viewer });
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return { cache, ctx };
};

test("a made publication is read again: ok, mirrored, sent once", async () => {
  const spy = answering(
    () => madeAnswer({ status: 504 }),
    () => answered(readAgain({ has_unpublished_changes: false, status: "published" })),
  );
  const { ctx } = editorCtx();

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.publish", {
    itineraryId: "itin-1",
  });

  expect(result).toEqual({ ok: true, summary: "Published itinerary itin-1." });
  expect(ctx.ui.getState().activeItinerary?.status).toBe("published");
  expect(requests(spy)).toEqual([
    "POST https://api.test/v1/itineraries/itin-1/publication",
    "GET https://api.test/v1/itineraries/itin-1",
  ]);
});

test("a made withdrawal is read again: ok, mirrored back on draft, sent once", async () => {
  const spy = answering(
    () => madeAnswer({ status: 504 }),
    () => answered(readAgain({ published_at: null, status: "draft" })),
  );
  const { ctx } = editorCtx();
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), status: "published" });

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.unpublish", {
    itineraryId: "itin-1",
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().activeItinerary?.status).toBe("draft");
  expect(requests(spy)).toEqual([
    "DELETE https://api.test/v1/itineraries/itin-1/publication",
    "GET https://api.test/v1/itineraries/itin-1",
  ]);
});

test("a made copy whose Location names it answers the copy's id and seeds its entry", async () => {
  const spy = answering(
    () => madeAnswer({ location: "/v1/itineraries/itin-9", status: 201 }),
    () => answered(readAgain({ id: "itin-9", name: "Copy" })),
  );
  const { cache, ctx } = editorCtx();
  ctx.ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Copy",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-9" }, ok: true });
  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
  expect(cache.written.map(({ key }) => key)).toEqual([{ id: "itin-9", kind: "itinerary" }]);
  expect(requests(spy)).toEqual([
    "POST https://api.test/v1/itineraries/itin-1/duplicate",
    "GET https://api.test/v1/itineraries/itin-9",
  ]);
});

test("a made copy that nothing names is saved: ok, the form closed, listings and tiles read again", async () => {
  const spy = answering(() => madeAnswer({ status: 504 }));
  const { cache, ctx } = editorCtx();
  ctx.ui.getState().setItineraryDuplicate({ itineraryId: "itin-1" });

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.duplicate", {
    itineraryId: "itin-1",
    name: "Copy",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
  expect(ctx.ui.getState().itineraryDuplicate).toBeNull();
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalled();
  expect(requests(spy)).toEqual(["POST https://api.test/v1/itineraries/itin-1/duplicate"]);
  expect(mapToolError(result, { copy: studioStrings.en.formError, resource: "itinerary" })).toBe(
    "",
  );
});

test("a made create whose Location names it opens the itinerary it made", async () => {
  const spy = answering(
    () => madeAnswer({ location: "/v1/itineraries/itin-9", status: 201 }),
    () => answered(readAgain({ id: "itin-9", name: "Chamonix loop", segments: [] })),
  );
  const { ctx } = editorCtx();

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-9" }, ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-9");
  expect(requests(spy)).toEqual([
    "POST https://api.test/v1/itineraries",
    "GET https://api.test/v1/itineraries/itin-9",
  ]);
});

test("a made create that nothing names is saved: ok, nothing opened, listings and tiles read again", async () => {
  const spy = answering(() => madeAnswer({ status: 504 }));
  const { cache, ctx } = editorCtx();
  const open = ctx.ui.getState().activeItinerary;

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
  expect(ctx.ui.getState().activeItinerary).toBe(open);
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalled();
  expect(requests(spy)).toEqual(["POST https://api.test/v1/itineraries"]);
});

test("a made create that nothing names closes its create form with nothing left unsaved", async () => {
  // The itinerary is saved, so what the form held is too: the form closes, and nothing it
  // reported is left to hold the reader's next move behind the "Unsaved changes" prompt.
  answering(() => madeAnswer({ status: 504 }));
  const { ctx } = editorCtx();
  ctx.ui.getState().setOpenContent("create");
  ctx.ui.getState().setFormUnsaved("itinerary", true);

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().itineraryFormUnsaved).toBe(false);
});
