import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaBadRequestError, MountayaRateLimitError } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import {
  createdItinerary,
  makeApi,
  makeCtx,
  previewFixture,
  trackFile,
} from "../../../test/importTestHelpers.js";
import { makeItinerary, makeSegment } from "../../../test/itineraryTestHelpers.js";
import { catalogFixture } from "../../../test/suggestTestHelpers.js";
import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResultOf } from "../../bus/rules/types.js";
import { manualClock } from "../../seams/rules/clock.js";
import { studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { leaveDraftSurface } from "./surfaceOpen.js";

// submitPreview binds the import adapter at module load, so stub just
// those fns while keeping the real resources the confirm handler
// invalidates/seeds against. vi.hoisted lifts the spies above the hoisted mock
// factory.
const importSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(async () => undefined),
  confirmItineraryImport: vi.fn(),
  previewItineraryImport: vi.fn(),
}));

vi.mock("../../collections/handlers/restCollections.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../collections/handlers/restCollections.js")
  >("../../collections/handlers/restCollections.js");

  return { ...actual, addItineraryToCollection: importSpies.addItineraryToCollection };
});

vi.mock("./restItineraryImport.js", async () => {
  const actual = await vi.importActual<typeof import("./restItineraryImport.js")>(
    "./restItineraryImport.js",
  );

  return {
    ...actual,
    confirmItineraryImport: importSpies.confirmItineraryImport,
    previewItineraryImport: importSpies.previewItineraryImport,
  };
});

beforeEach(() => {
  importSpies.previewItineraryImport.mockReset();
  importSpies.confirmItineraryImport.mockReset();
  importSpies.addItineraryToCollection.mockReset();
  importSpies.addItineraryToCollection.mockResolvedValue(undefined);
});

test("studio.itinerary.import.open seeds a session on the requested provider and writes nothing to the url", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ url });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "fit" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.provider).toBe("fit");
  expect(ctx.ui.getState().openContent).toBe("import");
  // The import surface mounts off the store slot, and the detail keys stand behind it: there
  // is no ?importing param and nothing is cleared.
  expect(url.written).toEqual([]);
});

test("studio.itinerary.import.open defaults to gpx when no provider is given", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  expect(ctx.ui.getState().importSession?.provider).toBe("gpx");
});

test("studio.itinerary.import.setProvider switches the provider and clears the stale preview/draft + map", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ map });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  // Seed a stale preview + draft so the clear is observable.
  ctx.ui.getState().setImportPreview(previewFixture());
  ctx.ui.getState().setImportStatus({ kind: "ready" });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setProvider", {
    provider: "geojson",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.provider).toBe("geojson");
  expect(ctx.ui.getState().importSession?.preview).toBeNull();
  expect(ctx.ui.getState().importSession?.draft).toBeNull();
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "idle" });
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
});

/**
 * stagedImport opens an import on gpx, previews it into a draft and arms an edit of the draft's
 * first segment: the state a change of provider drops.
 */
const stagedImport = async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ api, map });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  return { bus, ctx, map };
};

test("studio.itinerary.import.setProvider asks before it drops a staged draft, and a refusal keeps the draft, its edit and the provider", async () => {
  const { bus, ctx, map } = await stagedImport();
  const draft = ctx.ui.getState().importSession?.draft;
  const confirm = vi.fn(async () => false);
  ctx.confirm = confirm;

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setProvider", {
    provider: "fit",
  });

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  // The shared unsaved-changes prompt, the one clearDraft raises before it drops the same draft.
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      name: "studio.itinerary.import.setProvider",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().importSession?.provider).toBe("gpx");
  expect(ctx.ui.getState().importSession?.draft).toBe(draft);
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
});

test("studio.itinerary.import.setProvider ends an edit of the draft it drops once the reader agrees", async () => {
  const { bus, ctx, map } = await stagedImport();
  ctx.confirm = vi.fn(async () => true);

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setProvider", {
    provider: "fit",
  });

  expect(result).toEqual({ ok: true, summary: "Set the import provider to fit." });
  expect(ctx.ui.getState().importSession?.provider).toBe("fit");
  expect(ctx.ui.getState().importSession?.draft).toBeNull();
  // No edit stays armed on a segment of a draft that is gone.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(map.endSegmentEdit).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.import.setProvider with no confirm seam drops the draft and ends its edit", async () => {
  const { bus, ctx, map } = await stagedImport();

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setProvider", {
    provider: "fit",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.draft).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(map.endSegmentEdit).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.import.setProvider to the provider the session holds keeps the draft and asks nothing", async () => {
  const { bus, ctx } = await stagedImport();
  const draft = ctx.ui.getState().importSession?.draft;
  const confirm = vi.fn(async () => false);
  ctx.confirm = confirm;

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setProvider", {
    provider: "gpx",
  });

  expect(result).toEqual({ ok: true, summary: "The import provider is already gpx." });
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession?.draft).toBe(draft);
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
});

test("studio.itinerary.import.submitPreview forwards the session's organization_id, omitting it when unset", async () => {
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });

  // No owner set yet → the preview omits it (the api layer drops a null owner).
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  expect(importSpies.previewItineraryImport).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ organizationId: null }),
  );

  // Once an owner is chosen, a re-preview carries it off the session.
  await bus.dispatch(ctx, "studio.itinerary.import.setOrganization", { organizationId: "org-7" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  expect(importSpies.previewItineraryImport).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ organizationId: "org-7" }),
  );
});

test("studio.itinerary.import.setGranularity reshapes the preview from the retained source, keeping the upload", async () => {
  // Toggling granularity re-runs the preview against the retained file rather than
  // erasing it, so the upload + form state survive and only the segment list is
  // replaced. The re-preview rides ctx.bus, so wire it.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const clock = manualClock();
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  ctx.clock = clock;
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  // Land a first preview from a file, then edit the name so the test can prove the
  // name survives the toggle.
  const file = trackFile();
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", { file, provider: "gpx" });
  ctx.ui.getState().setImportName("Annecy loop");
  importSpies.previewItineraryImport.mockClear();

  const answer = bus.dispatch(ctx, "studio.itinerary.import.setGranularity", {
    granularity: "single",
  });
  // The change is on the session at once; its preview is sent once the options have settled.
  await vi.waitFor(() => expect(ctx.ui.getState().importSession?.granularity).toBe("single"));
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
  clock.advance(PAST_THE_SETTLE_MS);
  const result = await answer;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.granularity).toBe("single");
  // The preview re-ran against the retained file with the new granularity.
  expect(importSpies.previewItineraryImport).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ file, granularity: "single", provider: "gpx" }),
  );
  // The draft is reshaped, not erased; the name + file survive.
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
  expect(ctx.ui.getState().importSession?.name).toBe("Annecy loop");
  expect(ctx.ui.getState().importSession?.file).toBe(file);
});

test("studio.itinerary.import.setGranularity records the granularity without previewing when nothing was submitted yet", async () => {
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setGranularity", {
    granularity: "single",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.granularity).toBe("single");
  // No source was submitted, so there is nothing to re-preview.
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
});

test("studio.itinerary.import.submitPreview stores the preview + draft and reports the summary on success", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ api, map });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });

  const file = trackFile();
  const result = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file,
    provider: "gpx",
  });

  expect(result.ok).toBe(true);
  expect(result.ok ? result.data : null).toEqual({ fallbackCount: 1, segmentCount: 2 });
  expect(ctx.ui.getState().importSession?.file).toBe(file);
  expect(ctx.ui.getState().importSession?.preview).not.toBeNull();
  expect(ctx.ui.getState().importSession?.draft?.segments).toHaveLength(2);
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "ready" });
  // The map paint is the sync hook's job, not the handler's: it must not paint here.
  expect(map.setItineraryPreview).not.toHaveBeenCalled();
});

test("studio.itinerary.import.submitPreview marks the session error and fails when the request throws", async () => {
  importSpies.previewItineraryImport.mockRejectedValueOnce(new Error("import preview: 422"));
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().importSession?.status).toEqual({
    kind: "error",
    message: "import preview: 422",
  });
});

/**
 * deferred hands back a promise and what settles it, so a test decides which answer lands first.
 */
const deferred = <T>() => {
  const settle: { reject: (reason: unknown) => void; resolve: (value: T) => void } = {
    reject: () => {},
    resolve: () => {},
  };
  const promise = new Promise<T>((resolve, reject) => {
    settle.reject = reject;
    settle.resolve = resolve;
  });

  return { promise, ...settle };
};

/** PAST_THE_SETTLE_MS is longer than a change of option waits before its preview is sent. */
const PAST_THE_SETTLE_MS = 1_000;

/**
 * untilAborted stands in for a preview the transport is still sending: it never answers, and it
 * rejects with the signal's own reason once the request is told to stop, as the client does.
 */
const untilAborted = (_client: unknown, input: { signal?: AbortSignal | undefined }) =>
  new Promise<never>((_resolve, reject) => {
    input.signal?.addEventListener("abort", () => reject(input.signal?.reason), { once: true });
  });

/** signalOf reads the signal the preview at `index` was sent under, and refuses one sent with none. */
const signalOf = (index: number): AbortSignal => {
  const input: unknown = importSpies.previewItineraryImport.mock.calls[index]?.[1];
  if (
    typeof input !== "object" ||
    input === null ||
    !("signal" in input) ||
    !(input.signal instanceof AbortSignal)
  ) {
    throw new Error(`preview ${index} was sent under no signal`);
  }

  return input.signal;
};

test("option changes each made within the settle of the one before send one preview, for where they stop, and the preview they made stale is aborted", async () => {
  // A preview is the costliest request the API takes, and a counted one. A caller stepping
  // through the options is sent one preview for where it stops, never one a step, and the
  // preview its first step made stale is told to stop. The steps are 500 ms apart, inside the
  // settle: a step taken after a longer pause sends a preview of its own, which the next step
  // stops while it is out.
  importSpies.previewItineraryImport
    .mockImplementationOnce(untilAborted)
    .mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const clock = manualClock();
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  ctx.clock = clock;
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  const file = trackFile();
  const opening = bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file,
    provider: "gpx",
  });
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));

  // Each step changes a value: the session opens on `auto` and no activity.
  const changes = [
    () => bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "single" }),
    () => bus.dispatch(ctx, "studio.itinerary.import.setActivity", { activityId: "act-hike" }),
    () => bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "auto" }),
    () => bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "single" }),
    () => bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "auto" }),
  ];
  const answers: ReturnType<(typeof changes)[number]>[] = [];
  for (const change of changes) {
    // Each change replaces the status the one before it wrote, which is how it is seen to land.
    const standing = ctx.ui.getState().importSession?.status;
    answers.push(change());
    await vi.waitFor(() => expect(ctx.ui.getState().importSession?.status).not.toBe(standing));
    clock.advance(500);
  }
  clock.advance(PAST_THE_SETTLE_MS);
  const results = await Promise.all(answers);

  // The preview the file opened with, and one for where the options stopped.
  expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(2);
  expect(signalOf(0).aborted).toBe(true);
  await expect(opening).resolves.toMatchObject({ code: "no-session", ok: false });
  expect(importSpies.previewItineraryImport).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ activityId: "act-hike", file, granularity: "auto" }),
  );
  expect(signalOf(1).aborted).toBe(false);
  // Every change but the last was replaced before it sent anything, and says so.
  for (const replaced of results.slice(0, 4)) {
    expect(replaced).toMatchObject({ code: "no-session", ok: false });
  }
  expect(results[4]).toMatchObject({ data: { segmentCount: 2 }, ok: true });
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "ready" });
});

/**
 * stagedWithClock stages the preview fixture's draft on an open import whose waits run on a
 * clock the test advances, and clears the preview spy, so a case counts only what a change sends.
 */
const stagedWithClock = async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const clock = manualClock();
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  ctx.clock = clock;
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  const file = trackFile();
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", { file, provider: "gpx" });
  importSpies.previewItineraryImport.mockClear();

  return { bus, clock, ctx, file };
};

test("two changes inside the settle send one preview with both options, and the session reads settling until it is sent", async () => {
  // The settle is what lets a reader make a second change: the session says a preview is
  // pending without reading as one already out, and the two changes are one request.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const { bus, clock, ctx, file } = await stagedWithClock();

  const granularity = bus.dispatch(ctx, "studio.itinerary.import.setGranularity", {
    granularity: "single",
  });
  await vi.waitFor(() => expect(ctx.ui.getState().importSession?.granularity).toBe("single"));
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "settling" });
  clock.advance(300);

  const activity = bus.dispatch(ctx, "studio.itinerary.import.setActivity", {
    activityId: "act-hike",
  });
  await vi.waitFor(() => expect(ctx.ui.getState().importSession?.activityId).toBe("act-hike"));
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "settling" });
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();

  clock.advance(PAST_THE_SETTLE_MS);

  await expect(granularity).resolves.toMatchObject({ code: "no-session", ok: false });
  await expect(activity).resolves.toMatchObject({ ok: true });
  expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1);
  expect(importSpies.previewItineraryImport).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ activityId: "act-hike", file, granularity: "single" }),
  );
});

test("a change while the preview of the one before is out stops that preview and settles again", async () => {
  // The preview was sent for options the reader has since changed: it is told to stop, and the
  // new options settle before their own preview is sent.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const { bus, clock, ctx, file } = await stagedWithClock();
  importSpies.previewItineraryImport.mockImplementationOnce(untilAborted);

  const granularity = bus.dispatch(ctx, "studio.itinerary.import.setGranularity", {
    granularity: "single",
  });
  await vi.waitFor(() => expect(ctx.ui.getState().importSession?.granularity).toBe("single"));
  clock.advance(PAST_THE_SETTLE_MS);
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "previewing" });

  const activity = bus.dispatch(ctx, "studio.itinerary.import.setActivity", {
    activityId: "act-hike",
  });
  await vi.waitFor(() => expect(signalOf(0).aborted).toBe(true));
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "settling" });
  await expect(granularity).resolves.toMatchObject({ code: "no-session", ok: false });
  expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1);

  clock.advance(PAST_THE_SETTLE_MS);

  await expect(activity).resolves.toMatchObject({ ok: true });
  expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(2);
  expect(importSpies.previewItineraryImport).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ activityId: "act-hike", file, granularity: "single" }),
  );
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "ready" });
});

/**
 * throwingHostBus is a host's own bus over the studio's: it throws on the preview, before any
 * handler is reached, and passes every other verb on.
 */
const throwingHostBus = (
  bus: ReturnType<typeof studioToolBus>,
): NonNullable<StudioToolContext["bus"]> => ({
  dispatch<TName extends keyof StudioToolInputs & string>(
    ctx: StudioToolContext,
    name: TName,
    input: StudioToolInputs[TName],
  ): Promise<ToolResultOf<StudioToolOutputs, TName>> {
    if (name === "studio.itinerary.import.submitPreview") {
      return Promise.reject(new Error("the host's bus is not taking previews"));
    }

    return bus.dispatch(ctx, name, input);
  },
  dispatchUnsafe: (ctx, name, input) => bus.dispatchUnsafe(ctx, name, input),
});

test.each([
  {
    refusal: "for a capability the context lacks",
    setUp: (ctx: StudioToolContext): StudioToolContext => ({
      ...ctx,
      capabilities: new Set(["authenticated"]),
    }),
  },
  {
    refusal: "by a host's bus that throws",
    setUp: (ctx: StudioToolContext): StudioToolContext => ({
      ...ctx,
      bus: throwingHostBus(studioToolBus()),
    }),
  },
])(
  "a change whose preview is refused $refusal before its handler runs leaves no pending status, and frees the confirm",
  async ({ setUp }) => {
    // Nothing past the bus writes a status for a preview no handler took, so the change's own
    // `settling` would stand for good, and with it the confirm's refusal.
    importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
    importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
    const { bus, clock, ctx } = await stagedWithClock();
    ctx.ui.getState().setImportName("Imported loop");

    const answer = bus.dispatch(setUp(ctx), "studio.itinerary.import.setGranularity", {
      granularity: "single",
    });
    await vi.waitFor(() => expect(ctx.ui.getState().importSession?.granularity).toBe("single"));
    clock.advance(PAST_THE_SETTLE_MS);

    await expect(answer).resolves.toMatchObject({ ok: false });
    expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
    // Said as a refused preview is, on the line that says it, over the draft that stands.
    expect(ctx.ui.getState().importSession?.status).toMatchObject({
      kind: "error",
      message: expect.stringMatching(/\S/),
    });
    expect(ctx.ui.getState().importSession?.draft?.activityId).toBe("act-1");

    await expect(bus.dispatch(ctx, "studio.itinerary.import.confirm", {})).resolves.toMatchObject({
      ok: true,
    });
    expect(importSpies.confirmItineraryImport).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ activity_id: "act-1" }),
    );
  },
);

/**
 * settledPastTheWait sends a verb, waits until it has answered or has moved the session's status,
 * then runs the clock past the settle a change would have started, and answers the verb's result.
 */
const settledPastTheWait = async <T>(
  ctx: StudioToolContext,
  send: () => Promise<T>,
  clock: ReturnType<typeof manualClock>,
): Promise<T> => {
  const standing = ctx.ui.getState().importSession?.status;
  const answer = send();
  let answered = false;
  void answer.then(() => {
    answered = true;
  });
  await vi.waitFor(() =>
    expect(answered || ctx.ui.getState().importSession?.status !== standing).toBe(true),
  );
  clock.advance(PAST_THE_SETTLE_MS);

  return answer;
};

test("setting the granularity the session holds sends no preview and writes no status", async () => {
  // Nothing changes, so there is nothing to preview: a status written here would also stop a
  // preview the session already waits on.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const { bus, clock, ctx } = await stagedWithClock();
  const standing = ctx.ui.getState().importSession?.status;
  expect(ctx.ui.getState().importSession?.granularity).toBe("auto");

  const result = await settledPastTheWait(
    ctx,
    () => bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "auto" }),
    clock,
  );

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().importSession?.status).toBe(standing);
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
});

test("setting the granularity a pending preview was asked for leaves that preview running", async () => {
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const { bus, clock, ctx } = await stagedWithClock();
  importSpies.previewItineraryImport.mockImplementationOnce(untilAborted);
  void bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "single" });
  await vi.waitFor(() => expect(ctx.ui.getState().importSession?.granularity).toBe("single"));
  clock.advance(PAST_THE_SETTLE_MS);
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));

  const result = await settledPastTheWait(
    ctx,
    () => bus.dispatch(ctx, "studio.itinerary.import.setGranularity", { granularity: "single" }),
    clock,
  );

  expect(result).toMatchObject({ ok: true });
  expect(signalOf(0).aborted).toBe(false);
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "previewing" });
});

test("the granularity a refused preview was asked for, set again, asks for it again", async () => {
  // After a refusal the draft that stands was not previewed under the session's options: the
  // same value is a retry.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const { bus, clock, ctx } = await stagedWithClock();
  importSpies.previewItineraryImport.mockRejectedValueOnce(new Error("import preview: 503"));
  const refused = bus.dispatch(ctx, "studio.itinerary.import.setGranularity", {
    granularity: "single",
  });
  await vi.waitFor(() => expect(ctx.ui.getState().importSession?.granularity).toBe("single"));
  clock.advance(PAST_THE_SETTLE_MS);
  await expect(refused).resolves.toMatchObject({ ok: false });
  expect(ctx.ui.getState().importSession?.status).toMatchObject({ kind: "error" });

  const retried = bus.dispatch(ctx, "studio.itinerary.import.setGranularity", {
    granularity: "single",
  });
  await vi.waitFor(() =>
    expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "settling" }),
  );
  clock.advance(PAST_THE_SETTLE_MS);

  await expect(retried).resolves.toMatchObject({ ok: true });
  expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(2);
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "ready" });
});

test("the late answer of an aborted preview changes nothing", async () => {
  // The request is told to stop as the reader steps back. A transport that had the answer in
  // hand already may still deliver it: it lands nowhere.
  const late = deferred<ReturnType<typeof previewFixture>>();
  importSpies.previewItineraryImport.mockReturnValueOnce(late.promise);
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  const inFlight = bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));

  await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {});

  expect(signalOf(0).aborted).toBe(true);
  const standing = ctx.ui.getState().importSession;
  late.resolve(previewFixture());
  await expect(inFlight).resolves.toMatchObject({ code: "no-session", ok: false });
  // Not one write: the session is the object the step back left.
  expect(ctx.ui.getState().importSession).toBe(standing);
  expect(standing?.status).toEqual({ kind: "idle" });
});

test.each([
  ["studio.itinerary.import.clearDraft", {}, { kind: "idle" }],
  ["studio.itinerary.import.discard", {}, undefined],
] as const)(
  "a preview %s told to stop is no failure of the import",
  async (name, input, status) => {
    // The client rejects an aborted request with the signal's reason. That is the import's own
    // doing, so it reads as a preview replaced, never as an error on the surface.
    importSpies.previewItineraryImport.mockImplementationOnce(untilAborted);
    const bus = studioToolBus();
    const { api } = makeApi();
    const ctx = makeCtx({ api });
    await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
    const inFlight = bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
      file: trackFile(),
      provider: "gpx",
    });
    await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));

    await expect(bus.dispatch(ctx, name, input)).resolves.toMatchObject({ ok: true });

    expect(signalOf(0).aborted).toBe(true);
    await expect(inFlight).resolves.toMatchObject({ code: "no-session", ok: false });
    expect(ctx.ui.getState().importSession?.status).toEqual(status);
  },
);

test("a preview refused for a spent rate says so on the import's failure line", async () => {
  // The request is not waited on while the client sits out the wait the API named: the refusal
  // comes back, and the surface shows the API's sentence where it shows every refusal.
  importSpies.previewItineraryImport.mockRejectedValueOnce(
    new MountayaRateLimitError(
      "postItineraryPreview: 429",
      429,
      [
        {
          extensions: { code: "RATE_LIMITED" },
          message: "Rate limit exceeded. Please try again later.",
        },
      ],
      { retryAfter: 30 },
    ),
  );
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  expect(result).toMatchObject({ code: "rate-limited", ok: false });
  expect(ctx.ui.getState().importSession?.status).toEqual({
    kind: "error",
    message: "Rate limit exceeded. Please try again later.",
  });
});

/**
 * Two previews in flight on one open import session, the first answering whenever the test says.
 */
const twoPreviewsInFlight = async () => {
  const first = deferred<ReturnType<typeof previewFixture>>();
  const second = deferred<ReturnType<typeof previewFixture>>();
  importSpies.previewItineraryImport
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });

  const submit = (file: File) =>
    bus.dispatch(ctx, "studio.itinerary.import.submitPreview", { file, provider: "gpx" });
  const earlier = submit(trackFile("first.gpx"));
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));
  const later = submit(trackFile("second.gpx"));
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(2));

  return { ctx, earlier, first, later, second };
};

test("a slow earlier preview does not overwrite a later one", async () => {
  // The reader picked a second route while the first was still previewing. Its answer arriving
  // last must not put the first route's segments beside the second route's source.
  const { ctx, earlier, first, later, second } = await twoPreviewsInFlight();

  // The second route is one segment long and the first two, so the draft says which one landed.
  const fixture = previewFixture();
  second.resolve({ ...fixture, name: "Second route", segments: fixture.segments.slice(0, 1) });
  await expect(later).resolves.toMatchObject({ ok: true });
  first.resolve({ ...fixture, name: "First route" });
  const stale = await earlier;

  const session = ctx.ui.getState().importSession;
  expect(session?.preview?.name).toBe("Second route");
  expect(session?.draft?.segments).toHaveLength(1);
  expect(session?.file?.name).toBe("second.gpx");
  expect(session?.status).toEqual({ kind: "ready" });
  expect(stale).toMatchObject({ code: "no-session", ok: false });
});

test("a late failure does not overwrite a later preview's success", async () => {
  const { ctx, earlier, first, later, second } = await twoPreviewsInFlight();

  second.resolve(previewFixture());
  await later;
  first.reject(new Error("import preview: 502"));
  const stale = await earlier;

  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "ready" });
  expect(ctx.ui.getState().importSession?.preview).not.toBeNull();
  expect(stale).toMatchObject({ code: "no-session", ok: false });
});

test.each([
  ["studio.itinerary.import.clearDraft", {}],
  ["studio.itinerary.import.setProvider", { provider: "gpx" }],
] as const)("%s while a preview is in flight is not undone by its answer", async (name, input) => {
  const pending = deferred<ReturnType<typeof previewFixture>>();
  importSpies.previewItineraryImport.mockReturnValueOnce(pending.promise);
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  // Opened on another format than the one the provider case switches to, so the switch drops.
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "kml" });

  const inFlight = bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile("track.kml"),
    provider: "kml",
  });
  await vi.waitFor(() => expect(importSpies.previewItineraryImport).toHaveBeenCalledTimes(1));
  await expect(bus.dispatch(ctx, name, input)).resolves.toMatchObject({ ok: true });
  pending.resolve(previewFixture());
  const stale = await inFlight;

  const session = ctx.ui.getState().importSession;
  expect(session?.preview).toBeNull();
  expect(session?.draft).toBeNull();
  expect(session?.status).toEqual({ kind: "idle" });
  expect(stale).toMatchObject({ code: "no-session", ok: false });
});

test("studio.itinerary.import.submitPreview with no import open asks for one and sends nothing", async () => {
  // A dispatch can reach the preview without opening the import surface first. Its preview
  // has no session to land in, so a request would buy nothing but the wait.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  expect(result).toEqual({
    code: "no-session",
    error: "import preview: no import is open; open one with studio.itinerary.import.open first",
    ok: false,
  });
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession).toBeNull();
});

test("studio.itinerary.import.submitPreview returns a failure when no api seam is wired", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  const result = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  expect(result.ok).toBe(false);
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
});

test("studio.itinerary.import.toggleMode flips a segment that carries both candidates", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  // Segment "0" opens in directions mode and carries both candidates.
  const result = await bus.dispatch(ctx, "studio.itinerary.import.toggleMode", { segmentId: "0" });

  expect(result.ok).toBe(true);
  const segment = ctx.ui
    .getState()
    .importSession?.draft?.segments.find((entry) => entry.id === "0");
  expect(segment?.mode).toBe("linestring");
});

test("a preview read again stages another working copy, and a write of every segment keeps the one it edits", async () => {
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  const preview = { file: trackFile(), provider: "gpx" } as const;

  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", preview);
  const staged = ctx.ui.getState().importSession?.draftId;
  expect(typeof staged).toBe("number");

  // Two writers outside the mutation sink, the second over every segment the draft holds.
  await bus.dispatch(ctx, "studio.itinerary.import.toggleMode", { segmentId: "0" });
  await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
    modes: (ctx.ui.getState().importSession?.draft?.segments ?? []).map((segment) => ({
      mode: "linestring",
      segmentId: segment.id,
    })),
  });
  expect(ctx.ui.getState().importSession?.draftId).toBe(staged);

  // The same source previewed again: the same positional ids, another draft.
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", preview);
  const restaged = ctx.ui.getState().importSession?.draftId;
  expect(typeof restaged).toBe("number");
  expect(restaged).not.toBe(staged);
});

test("studio.itinerary.import.toggleMode refuses a segment with no routed candidate", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  // Segment "1" carries only a linestring: there is nothing to toggle to.
  const result = await bus.dispatch(ctx, "studio.itinerary.import.toggleMode", { segmentId: "1" });

  expect(result.ok).toBe(false);
  const segment = ctx.ui
    .getState()
    .importSession?.draft?.segments.find((entry) => entry.id === "1");
  expect(segment?.mode).toBe("linestring");
});

test("studio.itinerary.import.setSegmentModes arranges several segments in one write", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const before = (ctx.ui.getState().importSession?.draft?.segments ?? []).map((segment) => ({
    mode: segment.mode,
    segmentId: segment.id,
  }));

  // Put every segment on its recording, then put the whole arrangement back: the
  // batch expresses a target state, so it can state either one without a flip
  // sequence and without one dispatch (and one preview repaint) per segment.
  const allExact = before.map((entry) => ({
    mode: "linestring" as const,
    segmentId: entry.segmentId,
  }));
  expect(
    (await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", { modes: allExact })).ok,
  ).toBe(true);
  expect(
    (ctx.ui.getState().importSession?.draft?.segments ?? []).every(
      (segment) => segment.mode === "linestring",
    ),
  ).toBe(true);

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
    modes: before,
  });

  expect(result.ok).toBe(true);
  expect(
    (ctx.ui.getState().importSession?.draft?.segments ?? []).map((segment) => ({
      mode: segment.mode,
      segmentId: segment.id,
    })),
  ).toEqual(before);
});

test("studio.itinerary.import.setSegmentModes lands nothing when one assignment is impossible", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const before = ctx.ui.getState().importSession?.draft;

  // Segment "1" carries no routed candidate, so the batch cannot land, and the
  // routable segment "0" named alongside it must not move either, or an undo would
  // leave the draft in a third state that was never chosen.
  const result = await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
    modes: [
      { mode: "linestring", segmentId: "0" },
      { mode: "directions", segmentId: "1" },
    ],
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().importSession?.draft).toBe(before);
});

test("studio.itinerary.import.setSegmentModes fails on an unknown segment", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
    modes: [{ mode: "linestring", segmentId: "nope" }],
  });

  expect(result.ok).toBe(false);
});

test("studio.itinerary.import.discard tears down the session, the content slot and the map, and writes nothing to the url", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ map, url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  const result = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});

  expect(result.ok).toBe(true);
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  // The detail keys stand as the open left them, so what was behind the surface shows again.
  expect(url.written).toEqual([]);
});

test("studio.itinerary.import.discard with an open edit and a wired confirm prompts and only clears on approval", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, map, url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  // Arm a draft segment geometry edit so discard must guard it.
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  // A declined confirm keeps the edit + import fully intact.
  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});
  expect(declined.ok).toBe(false);
  // The discard raises the shared unsaved-changes confirm: the same keys every
  // leave-an-edit path renders.
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().importSession).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  // An approved confirm tears the edit down and clears the import.
  ctx.confirm = vi.fn(async () => true);
  const approved = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});
  expect(approved.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.itinerary.import.discard over a staged draft with no armed edit asks first, and a decline keeps the draft and the surface", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const draft = ctx.ui.getState().importSession?.draft;
  expect(draft).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();

  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});

  expect(declined).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "studio.itinerary.import.discard",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().importSession?.draft).toBe(draft);
  expect(ctx.ui.getState().openContent).toBe("import");
});

test("studio.itinerary.import.discard over a confirm gate that throws keeps the draft", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.confirm = vi.fn(async () => {
    throw new Error("the dialog host is gone");
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});

  // A question nobody answered is not consent, so the draft stands.
  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
});

test("studio.itinerary.import.discard over a confirm gate that throws as it is called keeps the draft", async () => {
  const { bus, ctx } = await importOver({ behind: false, staged: true });
  ctx.confirm = vi.fn(() => {
    throw new Error("the dialog host is gone");
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
});

test("leaveDraftSurface over a staged import asks with the shared discard prompt, and a decline keeps the surface, the session and the draft", async () => {
  const { confirm, ctx } = await importOver({ behind: true, staged: true });
  const session = ctx.ui.getState().importSession;
  confirm.mockResolvedValueOnce(false);

  const result = await leaveDraftSurface(ctx, "import");

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      name: "studio.sidenav.back",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().importSession).toBe(session);
});

test("leaveDraftSurface over a staged import ends the session as the import's discard does once the reader agrees", async () => {
  const { bus, confirm, ctx } = await importOver({ behind: true, staged: true });
  const segmentId = ctx.ui.getState().importSession?.draft?.segments[0]?.id ?? "";
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId,
  });
  const map = createMapClientSpy(vi.fn);

  const result = await leaveDraftSurface({ ...ctx, map }, "import");

  expect(result).toEqual({ ok: true, summary: "Discarded the import surface and its draft." });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().openContent).toBeNull();
  // What stood behind the surface shows again.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("leaveDraftSurface over an import that stages nothing ends the session and asks nothing", async () => {
  const { confirm, ctx } = await importOver({ behind: true, staged: false });

  const result = await leaveDraftSurface(ctx, "import");

  expect(result).toEqual({ ok: true, summary: "Closed the import surface." });
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().importSession).toBeNull();
});

test("studio.itinerary.import.clearDraft drops the preview + draft back to the file step, keeping the session + provider + activity + file", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  // The catalog is seeded because setActivity resolves against it: an activity
  // it cannot resolve is refused at the write rather than stored as a value the
  // preview and the confirm cannot route with.
  const { api } = makeApi(catalogFixture());
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, map, url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.setActivity", { activityId: "act-hike" });
  // Submit a file so the session holds a draft, a preview, and the held file.
  const file = new File(["<gpx/>"], "track.gpx", { type: "application/gpx+xml" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", { file, provider: "gpx" });
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
  url.written.length = 0;

  const result = await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {});

  expect(result.ok).toBe(true);
  // The non-persisted overlay is cleared and the preview + draft drop back to the
  // file step (status idle), so the input shell re-shows.
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().importSession?.draft ?? null).toBeNull();
  expect(ctx.ui.getState().importSession?.preview ?? null).toBeNull();
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "idle" });
  // The session, the provider, the chosen activity, and the held file all survive so
  // the user re-previews without re-picking the source.
  expect(ctx.ui.getState().importSession).not.toBeNull();
  expect(ctx.ui.getState().importSession?.provider).toBe("gpx");
  expect(ctx.ui.getState().importSession?.activityId).toBe("act-hike");
  expect(ctx.ui.getState().importSession?.file).toBe(file);
  // The content slot stays "import" so the input shell re-shows (not the list), and
  // it never navigates.
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(url.written).toEqual([]);
});

test("studio.itinerary.import.clearDraft prompts when a draft exists with no edit armed and only clears on approval", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ api, map });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  // A staging draft with NO geometry edit armed: stepping back would lose the whole
  // draft (name, segments, metadata), so clearDraft must still prompt.
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();

  // A declined confirm keeps the draft fully intact.
  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {});
  expect(declined.ok).toBe(false);
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();

  // An approved confirm drops the draft, keeping the session.
  ctx.confirm = vi.fn(async () => true);
  const approved = await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {});
  expect(approved.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.draft ?? null).toBeNull();
  expect(ctx.ui.getState().importSession).not.toBeNull();
});

test("studio.itinerary.import.clearDraft with an armed draft edit and a wired confirm prompts and only clears on approval", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx({ api, map });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  // Arm a draft segment geometry edit so clearDraft must guard the draft AND the edit.
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });

  // A declined confirm keeps the edit + draft fully intact.
  ctx.confirm = vi.fn(async () => false);
  const declined = await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {});
  expect(declined.ok).toBe(false);
  expect(ctx.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();

  // An approved confirm tears the edit down and drops the draft, keeping the session.
  ctx.confirm = vi.fn(async () => true);
  const approved = await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {});
  expect(approved.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().importSession?.draft ?? null).toBeNull();
  expect(ctx.ui.getState().importSession).not.toBeNull();
});

test("the editor-gated import tools are denied without the editor capability", async () => {
  const bus = studioToolBus();
  const { api } = makeApi();
  // An authenticated viewer (no editor grant) opens the surface, then is refused
  // submitPreview + confirm at the capability gate.
  const ctx = makeCtx({ api, capabilities: ["authenticated"] });
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  const preview = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const confirm = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(preview.ok).toBe(false);
  expect(confirm.ok).toBe(false);
  expect(preview.ok ? null : preview.error).toMatch(/capability/);
  expect(confirm.ok ? null : confirm.error).toMatch(/capability/);
});

test("studio.itinerary.import.submitPreview surfaces the backend's own sentence, not the status line", async () => {
  // A REST envelope carries the refusal already resolved into the viewer's
  // language. A session holding `postItineraryPreview: 400` (the technical string
  // analytics wants) shows the user that for every refusal, including the ones they
  // could act on.
  importSpies.previewItineraryImport.mockRejectedValueOnce(
    new MountayaBadRequestError("postItineraryPreview: 400", 400, [
      { message: "Segment limit reached." },
    ]),
  );
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  // The technical string still rides on `error`, which analytics and the agent
  // read; the resolved sentence rides on `detail`, which the surfaces read.
  expect(result).toMatchObject({
    detail: "Segment limit reached.",
    error: "postItineraryPreview: 400",
    ok: false,
  });
  expect(ctx.ui.getState().importSession?.status).toEqual({
    kind: "error",
    message: "Segment limit reached.",
  });
});

test("the import verbs name the category of each refusal", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  // The fixture's second segment is the one the server could not route.
  const unroutable = ctx.ui
    .getState()
    .importSession?.draft?.segments.find((segment) => segment.directions === null);
  expect(unroutable).toBeDefined();

  expect(
    await bus.dispatch(ctx, "studio.itinerary.import.toggleMode", { segmentId: "nope" }),
  ).toMatchObject({ code: "not-found", ok: false });
  expect(
    await bus.dispatch(ctx, "studio.itinerary.import.toggleMode", {
      segmentId: unroutable?.id ?? "",
    }),
  ).toMatchObject({ code: "invalid-input", ok: false });
  expect(
    await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
      modes: [{ mode: "linestring", segmentId: "nope" }],
    }),
  ).toMatchObject({ code: "not-found", ok: false });
  expect(
    await bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
      modes: [{ mode: "directions", segmentId: unroutable?.id ?? "" }],
    }),
  ).toMatchObject({ code: "invalid-input", ok: false });

  // A declined prompt is a refusal by the reader, and says so.
  ctx.confirm = async () => false;
  expect(await bus.dispatch(ctx, "studio.itinerary.import.clearDraft", {})).toMatchObject({
    code: "confirmation-denied",
    ok: false,
  });
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(await bus.dispatch(ctx, "studio.itinerary.import.discard", {})).toMatchObject({
    code: "confirmation-denied",
    ok: false,
  });
});

test("the import verbs answer no-session with no import open, and touch nothing", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ map, url });
  // An edit of the open itinerary's own segment, which no import verb has any claim on.
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  ctx.ui.getState().setOpenContent("create");
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  for (const [name, input] of [
    ["studio.itinerary.import.setProvider", { provider: "fit" }],
    ["studio.itinerary.import.setGranularity", { granularity: "single" }],
    ["studio.itinerary.import.clearDraft", {}],
    ["studio.itinerary.import.discard", {}],
  ] as const) {
    expect(await bus.dispatchUnsafe(ctx, name, input), name).toMatchObject({
      code: "no-session",
      ok: false,
    });
  }

  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(confirm).not.toHaveBeenCalled();
  expect(map.setItineraryPreview).not.toHaveBeenCalled();
  expect(url.written).toEqual([]);
});

test("studio.itinerary.import.open over an open import keeps the session, its file and its draft", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const before = ctx.ui.getState().importSession;
  url.written.length = 0;

  const result = await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "fit" });

  expect(result).toEqual({
    data: { seeded: false, shown: false },
    ok: true,
    summary:
      "The import surface is already open on gpx: switch its source with studio.itinerary.import.setProvider.",
  });
  // The session is the one that was open: the same identity, source and reviewed draft.
  expect(ctx.ui.getState().importSession).toBe(before);
  expect(ctx.ui.getState().openContent).toBe("import");
  // The surface was showing: nothing was left a second time.
  expect(url.written).toEqual([]);
  expect(await bus.dispatch(ctx, "studio.itinerary.import.open", {})).toEqual({
    data: { seeded: false, shown: false },
    ok: true,
    summary: "The import surface is already open on gpx.",
  });
});

test("the co-pilot's studio.itinerary.import.open over an import whose surface was left keeps the reader's itinerary open", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "fit" });
  await bus.dispatch(ctx, "studio.sidenav.back", {});
  url.written.length = 0;

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" },
    "studio.itinerary.import.open",
    {},
  );

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(url.written).toEqual([]);
});

test.each([
  ["the itinerary that stands behind the import", "itin-1"],
  ["no itinerary, from an import opened over the list", null],
] as const)(
  "an activation of %s keeps the reader's selection in the staged draft",
  async (_which, behindId) => {
    importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
    const bus = studioToolBus();
    const { api, cache } = makeApi();
    const ctx = makeCtx({ api, capabilities: ["authenticated", "editor", "embedding"] });
    const behind = makeItinerary();
    cache.seed({ id: behind.id, kind: "itinerary" }, behind);
    await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: behindId });
    await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
    await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
      file: trackFile(),
      provider: "gpx",
    });

    // A draft's rows carry the draft's own ids, which the itinerary behind it does not hold.
    const segmentId = ctx.ui.getState().importSession?.draft?.segments[0]?.id ?? "";
    expect(behind.segments.map((segment) => segment.id)).not.toContain(segmentId);
    expect(await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId })).toEqual({
      data: { held: true },
      ok: true,
      summary: `Selected segment ${segmentId}.`,
    });

    // A host dispatches the activation again for every new reference of the itinerary's record
    // (a refetch, a collaborator's write) and whenever its context is rebuilt.
    await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: behindId });

    expect(ctx.ui.getState().selection).toEqual({ id: segmentId, kind: "segment" });
    expect(ctx.ui.getState().activeItinerary?.id ?? null).toBe(behindId);
  },
);

/**
 * importOver opens an import over `itin-1`, which the cache holds, and stages the preview
 * fixture's draft when `staged` is asked. The two persisted writes the cases below reach are
 * spies, so a write that reaches the open itinerary is seen and sends nothing.
 */
const importOver = async (options: { behind: boolean; staged: boolean }) => {
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api, cache } = makeApi();
  const itinerary = makeItinerary();
  const updateSegment = vi.fn(async () => makeSegment("seg-a"));
  const publishItinerary = vi.fn(async () => itinerary);
  const confirm = vi.fn(async () => true);
  const ctx = {
    ...makeCtx({
      api: { ...api, persistence: { ...api.persistence, publishItinerary, updateSegment } },
      capabilities: ["authenticated", "editor", "embedding"],
    }),
    confirm,
  };
  cache.seed({ id: itinerary.id, kind: "itinerary" }, itinerary);
  if (options.behind) {
    await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: itinerary.id });
  }

  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  if (options.staged) {
    await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
      file: trackFile(),
      provider: "gpx",
    });
  }

  return { bus, confirm, ctx, itinerary, publishItinerary, updateSegment };
};

test("a begin on the itinerary behind a showing import surface is refused before anything is armed, and asks nothing", async () => {
  const { bus, confirm, ctx } = await importOver({ behind: true, staged: false });

  // A click on a line of the itinerary behind dispatches this begin, and the surface shows no
  // draft yet.
  const behind = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });

  expect(behind).toEqual({
    code: "draft-open",
    error:
      "begin edit: the import surface is showing with no draft staged, so the itinerary behind it takes no edit; stage a draft or close the surface first",
    ok: false,
  });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(confirm).not.toHaveBeenCalled();

  // So a draft staged from that surface finds no edit armed behind it, and its own opens.
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const own = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });

  expect(own.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("0");
});

test.each([
  ["studio.itinerary.import.discard", {}],
  ["studio.itinerary.import.clearDraft", {}],
  ["studio.itinerary.import.setProvider", { provider: "fit" }],
] as const)(
  "%s drops the selection that names an entity of the draft it drops",
  async (name, input) => {
    const { bus, ctx } = await importOver({ behind: true, staged: true });
    const segmentId = ctx.ui.getState().importSession?.draft?.segments[0]?.id ?? "";
    await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId });
    expect(ctx.ui.getState().selection).toEqual({ id: segmentId, kind: "segment" });

    const result = await bus.dispatch(ctx, name, input);

    // The map's emphasis follows the selection: one that names no line of what is shown dims
    // every line of it.
    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().selection).toBeNull();
  },
);

test("a begin that names a segment of the itinerary behind a staged import is refused before anything is armed, and the draft's own opens", async () => {
  const { bus, confirm, ctx } = await importOver({ behind: true, staged: true });

  // A click on a line of the itinerary behind dispatches this begin while the draft shows.
  const behind = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "seg-a",
  });

  expect(behind).toEqual({
    code: "draft-open",
    error:
      "begin edit: the import surface is showing its draft, and the begin names an entity of the itinerary behind it, which takes no edit; close the surface first",
    ok: false,
  });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(confirm).not.toHaveBeenCalled();

  const own = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });

  expect(own.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("0");
});
