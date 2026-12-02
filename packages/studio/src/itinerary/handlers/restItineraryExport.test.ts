import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaNotFoundError } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import type { StudioFile } from "../../seams/rules/saveFile.js";
import { fakeStudioToolContext } from "../../testing/plugins.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import { EXPORT_FORMATS, exportExtension } from "../rules/export.js";
import { downloadItineraryExport } from "./restItineraryExport.js";

/**
 * The export adapter, in the environment a headless host runs it in: Node, with no document.
 *
 * The file reaches the person who asked for it through the `saveFile` seam and nothing else, so
 * each case hands the adapter a recording seam and reads what arrived there. No case needs a DOM
 * to stand in for a download, which is the property the adapter promises a server-side render,
 * a worker and an agent host.
 */

const client = fakeStudioClient();

/** A save seam that records every file handed to it, in order. */
const recordingSaveFile = () => {
  const saved: { file: StudioFile; filename: string }[] = [];

  return {
    saveFile: (file: StudioFile, filename: string): void => {
      saved.push({ file, filename });
    },
    saved,
  };
};

let seam = recordingSaveFile();

/**
 * blobResponse builds an export Response: a body, the given status, and an optional
 * Content-Disposition header driving the download filename.
 */
const blobResponse = (contentDisposition: string | null, status = 200): Response => {
  const headers = new Headers();
  if (contentDisposition) {
    headers.set("Content-Disposition", contentDisposition);
  }

  return new Response("<gpx/>", { headers, status });
};

/**
 * trapDocument stands a document in for the test and records every member read off it, so a
 * reach into the page is an entry in a list rather than whatever the runtime happens to throw.
 */
const trapDocument = (): PropertyKey[] => {
  const touched: PropertyKey[] = [];
  vi.stubGlobal(
    "document",
    new Proxy(
      {},
      {
        get: (_target, key) => {
          touched.push(key);

          return undefined;
        },
      },
    ),
  );

  return touched;
};

beforeEach(() => {
  seam = recordingSaveFile();
});

test("downloadItineraryExport hits the v1 export path with the format in the query string", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => blobResponse(null));
  vi.stubGlobal("fetch", fetchSpy);

  await downloadItineraryExport(client, "it-1", { format: "gpx" }, seam.saveFile);

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const [url, init] = fetchSpy.mock.calls[0] ?? [];
  expect(url).toBe("https://api.test/v1/itineraries/it-1/export?format=gpx");
  // The default session strategy authenticates via the cookie, never a URL param.
  expect((init as RequestInit | undefined)?.credentials).toBe("include");
});

test("downloadItineraryExport adds segment_id when a single segment is requested", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => blobResponse(null));
  vi.stubGlobal("fetch", fetchSpy);

  await downloadItineraryExport(
    client,
    "it-1",
    { format: "geojson", segmentId: "seg-9" },
    seam.saveFile,
  );

  expect(fetchSpy.mock.calls[0]?.[0]).toBe(
    "https://api.test/v1/itineraries/it-1/export?format=geojson&segment_id=seg-9",
  );
});

test("downloadItineraryExport adds variant when a time-series flavour is requested", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => blobResponse(null));
  vi.stubGlobal("fetch", fetchSpy);

  await downloadItineraryExport(
    client,
    "it-1",
    { format: "fit", variant: "activity" },
    seam.saveFile,
  );

  expect(fetchSpy.mock.calls[0]?.[0]).toBe(
    "https://api.test/v1/itineraries/it-1/export?format=fit&variant=activity",
  );
});

test("downloadItineraryExport omits variant when none is requested, so the server default applies", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => blobResponse(null));
  vi.stubGlobal("fetch", fetchSpy);

  await downloadItineraryExport(client, "it-1", { format: "fit" }, seam.saveFile);

  expect(fetchSpy.mock.calls[0]?.[0]).toBe(
    "https://api.test/v1/itineraries/it-1/export?format=fit",
  );
});

test("downloadItineraryExport carries variant alongside segment_id", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async () => blobResponse(null));
  vi.stubGlobal("fetch", fetchSpy);

  await downloadItineraryExport(
    client,
    "it-1",
    { format: "tcx", segmentId: "seg-9", variant: "course" },
    seam.saveFile,
  );

  expect(fetchSpy.mock.calls[0]?.[0]).toBe(
    "https://api.test/v1/itineraries/it-1/export?format=tcx&segment_id=seg-9&variant=course",
  );
});

test("downloadItineraryExport hands the seam the bytes and the type the platform sent", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response("<gpx/>", { headers: { "Content-Type": "application/gpx+xml" }, status: 200 }),
    ),
  );

  await downloadItineraryExport(client, "it-1", { format: "gpx" }, seam.saveFile, "Mont Blanc");

  expect(seam.saved).toHaveLength(1);
  expect(seam.saved[0]?.file.contentType).toBe("application/gpx+xml");
  expect(new TextDecoder().decode(seam.saved[0]?.file.bytes)).toBe("<gpx/>");
});

test("downloadItineraryExport names the file with the format's own extension", async () => {
  for (const format of EXPORT_FORMATS) {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => blobResponse(null)),
    );

    await downloadItineraryExport(client, "it-1", { format }, seam.saveFile, "Mont Blanc");

    expect(seam.saved.at(-1)?.filename).toBe(`Mont Blanc.${exportExtension[format]}`);
  }
});

test("downloadItineraryExport names the file from a bare filename Content-Disposition", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse("attachment; filename=Mont Blanc.gpx")),
  );

  await downloadItineraryExport(client, "it-1", { format: "gpx" }, seam.saveFile);

  expect(seam.saved.map(({ filename }) => filename)).toEqual(["Mont Blanc.gpx"]);
});

test("downloadItineraryExport prefers the RFC 5987 filename* form and url-decodes it", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      blobResponse(
        "attachment; filename=\"fallback.gpx\"; filename*=UTF-8''Mont%20Blanc%20Tour.gpx",
      ),
    ),
  );

  await downloadItineraryExport(client, "it-1", { format: "gpx" }, seam.saveFile);

  // filename* wins over the quoted filename, and %20 decodes to a space.
  expect(seam.saved[0]?.filename).toBe("Mont Blanc Tour.gpx");
});

test("downloadItineraryExport strips surrounding quotes from a quoted filename", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse('attachment; filename="Evening Stroll.geojson"')),
  );

  await downloadItineraryExport(client, "it-1", { format: "geojson" }, seam.saveFile);

  expect(seam.saved[0]?.filename).toBe("Evening Stroll.geojson");
});

test("downloadItineraryExport falls back to {id}.{ext} when no Content-Disposition is present", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse(null)),
  );

  await downloadItineraryExport(client, "it-42", { format: "geojson" }, seam.saveFile);

  expect(seam.saved[0]?.filename).toBe("it-42.geojson");
});

test("downloadItineraryExport uses the gpx extension in the fallback name for a gpx export", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse(null)),
  );

  await downloadItineraryExport(client, "it-7", { format: "gpx" }, seam.saveFile);

  expect(seam.saved[0]?.filename).toBe("it-7.gpx");
});

test("downloadItineraryExport names the file from the supplied itinerary name, overriding Content-Disposition", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse("attachment; filename=server-name.gpx")),
  );

  await downloadItineraryExport(
    client,
    "it-1",
    { format: "gpx" },
    seam.saveFile,
    "Ensoleillé Gorge",
  );

  // The supplied name wins over the server's Content-Disposition so every studio export
  // shares the "<name>.<ext>" shape.
  expect(seam.saved[0]?.filename).toBe("Ensoleillé Gorge.gpx");
});

test("downloadItineraryExport sanitizes reserved characters in the supplied itinerary name", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse(null)),
  );

  await downloadItineraryExport(
    client,
    "it-1",
    { format: "geojson" },
    seam.saveFile,
    "North/South: Loop",
  );

  expect(seam.saved[0]?.filename).toBe("North-South- Loop.geojson");
});

test("downloadItineraryExport throws a typed not-found and saves nothing", async () => {
  // The throw has to stay typed: the tool bus classifies a 404 into "not-found" and the
  // export dialog says the itinerary is gone. A bare Error collapses into "internal",
  // which tells the user the app is broken rather than what happened.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse(null, 404)),
  );

  const failed = downloadItineraryExport(client, "missing", { format: "gpx" }, seam.saveFile);
  await expect(failed).rejects.toBeInstanceOf(MountayaNotFoundError);
  await expect(failed).rejects.toMatchObject({ status: 404 });
  expect(seam.saved).toEqual([]);
});

test("the export tool, on fakeStudioToolContext's default save, writes through the inert seam and reaches no document", async () => {
  // `fakeStudioToolContext` names the inert seam as its save, so a suite built on it writes
  // nothing and reaches no document, and a reach into the page would be recorded here. The fake
  // always names a save, so the handler's own side (no fallback of its own for a context that
  // names none) is held by `scripts/check/source/seam-defaults.test.mjs`, not by this test.
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => blobResponse(null)),
  );
  const touched = trapDocument();
  const ctx = fakeStudioToolContext({
    api: { cache: fakeStudioCache(), client, persistence: restStudioPersistence(client) },
    capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  });

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.export", {
    format: "gpx",
    itineraryId: "it-1",
  });

  expect(touched).toEqual([]);
  expect(result).toMatchObject({ ok: true });
});
