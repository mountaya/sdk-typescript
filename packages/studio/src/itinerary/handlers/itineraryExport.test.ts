import { beforeEach, expect, test, vi } from "vite-plus/test";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeApiCtx, makeCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import { EXPORT_FORMATS } from "../rules/export.js";

// The export tool binds the adapter's download fn at module load, so stub just
// that one while keeping the rest of the module intact: that lets a
// test assert the download fired without a network call. vi.hoisted lifts the spy
// holder above the hoisted mock factory.
const restSpies = vi.hoisted(() => ({
  downloadItineraryExport: vi.fn(async () => undefined),
}));

vi.mock("./restItineraryExport.js", async () => {
  const actual = await vi.importActual<typeof import("./restItineraryExport.js")>(
    "./restItineraryExport.js",
  );

  return { ...actual, downloadItineraryExport: restSpies.downloadItineraryExport };
});

beforeEach(() => {
  restSpies.downloadItineraryExport.mockClear();
});

test("studio.itinerary.export.open and .close move the export target through the store", async () => {
  const bus = studioToolBus();
  // The export tools are embed-capable (view-only file generation); the signed-in
  // studio surface holds the embed grant, so the ctx carries it alongside authenticated.
  const ctx = makeCtx(["authenticated", "embedding"]);

  const opened = await bus.dispatch(ctx, "studio.itinerary.export.open", { itineraryId: "itin-1" });
  expect(opened.ok).toBe(true);
  // An omitted segment opens the dialog for the whole itinerary (segmentId null).
  expect(ctx.ui.getState().exportTarget).toEqual({ itineraryId: "itin-1", segmentId: null });

  const closed = await bus.dispatch(ctx, "studio.itinerary.export.close", {});
  expect(closed.ok).toBe(true);
  expect(ctx.ui.getState().exportTarget).toBeNull();
});

test("studio.itinerary.export.open refuses a personal itinerary before the target is written", async () => {
  // A personal itinerary produces no file, so a dialog that could only end in that refusal is
  // never opened.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.itinerary.export.open", { itineraryId: "itin-1" });

  expect(result).toEqual({
    code: "forbidden",
    error: "this itinerary is personal: only an organization's itineraries can be exported",
    ok: false,
  });
  expect(ctx.ui.getState()).toBe(before);
  expect(ctx.ui.getState().exportTarget).toBeNull();
});

test("studio.itinerary.export.open opens for an organization's itinerary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.export.open", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().exportTarget).toEqual({ itineraryId: "itin-1", segmentId: null });
});

test("studio.itinerary.export.open carries a segment id so a single segment can be exported", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);

  await bus.dispatch(ctx, "studio.itinerary.export.open", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(ctx.ui.getState().exportTarget).toEqual({ itineraryId: "itin-1", segmentId: "seg-a" });
});

test("studio.itinerary.export downloads the chosen format and clears the export target", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());
  ctx.ui.getState().setExportTarget({ itineraryId: "itin-1", segmentId: null });

  const result = await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: null,
  });
  expect(result.ok).toBe(true);

  // The download fired with the format and no segment (whole itinerary), and the
  // open target cleared so the dialog closes.
  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    {
      format: "gpx",
      segmentId: undefined,
      surface: "published",
    },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    // No active itinerary is set, so the name is unresolved and the download falls back to
    // the server's Content-Disposition name.
    undefined,
  );
  expect(ctx.ui.getState().exportTarget).toBeNull();
});

test("studio.itinerary.export forwards a segment id to limit the download to one segment", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "geojson",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    {
      format: "geojson",
      segmentId: "seg-a",
      surface: "published",
    },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    undefined,
  );
});

test("studio.itinerary.export forwards the variant for a time-series format", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "fit",
    itineraryId: "itin-1",
    segmentId: null,
    variant: "activity",
  });
  expect(result.ok).toBe(true);

  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    {
      format: "fit",
      segmentId: undefined,
      surface: "published",
      variant: "activity",
    },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    undefined,
  );
});

test("studio.itinerary.export rejects a variant on a format that has only one form", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());

  // CSV has no course/activity distinction, so an agent asking for one is refused at
  // the bus boundary rather than by a server 400.
  const result = await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "csv",
    itineraryId: "itin-1",
    variant: "course",
  });

  expect(result.ok).toBe(false);
  expect(restSpies.downloadItineraryExport).not.toHaveBeenCalled();
});

test("studio.itinerary.export rejects a format outside the offered list", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "shapefile",
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(false);
  expect(restSpies.downloadItineraryExport).not.toHaveBeenCalled();
});

test("studio.itinerary.export accepts every offered format", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());

  for (const format of EXPORT_FORMATS) {
    restSpies.downloadItineraryExport.mockClear();

    const result = await bus.dispatch(ctx, "studio.itinerary.export", {
      format,
      itineraryId: "itin-1",
    });

    expect(result.ok).toBe(true);
    expect(restSpies.downloadItineraryExport).toHaveBeenCalledTimes(1);
  }
});

test("studio.itinerary.export names the download from the PUBLISHED cache entry", async () => {
  const bus = studioToolBus();

  // The server renders the publication into the file, so the name must come from the
  // same copy. Reading the draft entry instead would save publication bytes under the
  // editor's latest name, and the dialog SHOWS this name, so the user would be promised
  // one they do not get.
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary", surface: "published" }, makeItinerary());

  const ctx = makeApiCtx(["authenticated", "embedding"], cache);

  await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: null,
  });

  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    { format: "gpx", segmentId: undefined, surface: "published" },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    "Test itinerary",
  );
});

test("studio.itinerary.export ignores the editor's draft, however the target was opened", async () => {
  const bus = studioToolBus();

  const cache = fakeStudioCache();
  cache.seed(
    { id: "itin-1", kind: "itinerary", surface: "published" },
    { ...makeItinerary(), name: "Published name" },
  );

  const ctx = makeApiCtx(["authenticated", "embedding"], cache);
  // The open itinerary carries a name the publication does not. Letting it win is how a
  // download of the publication ends up labelled with an unpublished rename.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), name: "Draft name" });

  await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: null,
  });

  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    { format: "gpx", segmentId: undefined, surface: "published" },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    "Published name",
  );
});

test("studio.itinerary.export composes '<itinerary> - <segment>' for a single-segment export", async () => {
  const bus = studioToolBus();

  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary", surface: "published" }, makeItinerary());

  const ctx = makeApiCtx(["authenticated", "embedding"], cache);

  await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "geojson",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // A single-segment export composes "<itinerary> - <segment>", mirroring the name the API
  // composes for an export.
  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    { format: "geojson", segmentId: "seg-a", surface: "published" },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    "Test itinerary - seg-a",
  );
});

test("studio.itinerary.export defers to the server when the publication is not cached", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-unknown",
    segmentId: null,
  });

  // No name to compose, so the download falls back to the response's Content-Disposition
  // rather than inventing one. That fallback is never wrong, only coarser.
  expect(restSpies.downloadItineraryExport).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-unknown",
    { format: "gpx", segmentId: undefined, surface: "published" },
    // The save seam, threaded from the context so a host that saves differently is asked.
    ctx.saveFile,
    undefined,
  );
});
