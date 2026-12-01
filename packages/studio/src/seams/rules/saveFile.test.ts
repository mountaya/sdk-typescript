import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { browserSaveFile, inertStudioSaveFile } from "./saveFile.js";

/**
 * The save seam, and the document protocol only one of its implementations performs.
 *
 * `browserSaveFile` is the one module in this package that reaches a page's document, and it
 * does so as the seam's host-reading implementation, chosen by a host and never by a handler.
 * The suite runs it in Node against a stand-in document that records every step, which states
 * the protocol as the steps themselves: build the Blob, mint an object URL, click an anchor that
 * is in the document, take the anchor out, and revoke the URL once the download has had the
 * time to start.
 *
 * What crosses the seam is bytes, so the `Blob` is built by the browser implementation rather
 * than handed to it. The caller holds an `ArrayBuffer` and a MIME string, which is what a Dart or
 * Swift host has too.
 */

/** One anchor the stand-in document made, and what happened to it. */
interface FakeAnchor {
  click: () => void;
  download: string;
  href: string;
  remove: () => void;
}

/** What the stand-in document and the object-URL stubs saw, in order. */
interface Recorded {
  anchors: FakeAnchor[];
  attached: Set<FakeAnchor>;
  blobs: Blob[];
  clicked: { attached: boolean; download: string; href: string }[];
  revoked: string[];
}

let recorded: Recorded;

/** How long the object URL stands after the click, as the implementation states it. */
const REVOKE_DELAY_MS = 40_000;

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  // The timers alone: the Blob's own read below runs on the real event loop.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  recorded = { anchors: [], attached: new Set(), blobs: [], clicked: [], revoked: [] };

  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    recorded.blobs.push(blob as Blob);

    return `blob:${recorded.blobs.length}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    recorded.revoked.push(url);
  });

  vi.stubGlobal("document", {
    body: {
      append: (anchor: FakeAnchor) => {
        recorded.attached.add(anchor);
      },
    },
    createElement: (tag: string) => {
      expect(tag).toBe("a");
      const anchor: FakeAnchor = {
        click: () => {
          // Read AT the click, so the case sees the attribute the browser acts on rather than
          // the state after the cleanup.
          recorded.clicked.push({
            attached: recorded.attached.has(anchor),
            download: anchor.download,
            href: anchor.href,
          });
        },
        download: "",
        href: "",
        remove: () => {
          recorded.attached.delete(anchor);
        },
      };
      recorded.anchors.push(anchor);

      return anchor;
    },
  });
});

test("the browser implementation names the file, clicks once, and leaves nothing behind", async () => {
  const bytes = new TextEncoder().encode("<gpx/>").buffer as ArrayBuffer;

  browserSaveFile({ bytes, contentType: "application/gpx+xml" }, "mont-blanc.gpx");

  // One click, on an anchor that was in the document when it was clicked (Firefox ignores a
  // click on a detached one), naming the file and pointing at the URL minted for these bytes.
  expect(recorded.clicked).toEqual([
    { attached: true, download: "mont-blanc.gpx", href: "blob:1" },
  ]);

  // The Blob is built here from the bytes and the type the caller handed in.
  expect(recorded.blobs).toHaveLength(1);
  expect(recorded.blobs[0]?.type).toBe("application/gpx+xml");
  expect(await recorded.blobs[0]?.text()).toBe("<gpx/>");

  // The anchor is gone, or a studio that exports twenty times carries twenty dead nodes.
  expect(recorded.anchors).toHaveLength(1);
  expect(recorded.attached.size).toBe(0);

  // The URL is revoked, which is the half a long session notices: a blob URL that is not
  // revoked pins its bytes for the life of the tab.
  vi.advanceTimersByTime(REVOKE_DELAY_MS);
  expect(recorded.revoked).toEqual(["blob:1"]);
});

test("the object URL stands while the download starts, and is revoked once it has", () => {
  // The click only asks for the download: the browser fetches the URL in a later task, and a
  // URL revoked in the click's own task is one Safari finds gone when it comes to read it.
  browserSaveFile({ bytes: new ArrayBuffer(1) }, "recording.mp4");

  expect(recorded.clicked).toHaveLength(1);
  expect(recorded.revoked).toEqual([]);

  vi.advanceTimersByTime(REVOKE_DELAY_MS - 1);
  expect(recorded.revoked).toEqual([]);

  vi.advanceTimersByTime(1);
  expect(recorded.revoked).toEqual(["blob:1"]);
});

test("the browser implementation does nothing where there is no document", () => {
  // The seam is total. A host that assembles the browser's seams and runs a tool in a worker
  // or on a server has no page to click in: no file is saved, and nothing throws.
  vi.stubGlobal("document", undefined);

  expect(() => {
    browserSaveFile({ bytes: new ArrayBuffer(1) }, "x.gpx");
  }).not.toThrow();

  // No object URL is minted for a download nothing will start, so none is left to revoke.
  vi.advanceTimersByTime(REVOKE_DELAY_MS);
  expect(recorded.blobs).toHaveLength(0);
  expect(recorded.revoked).toHaveLength(0);
});

test("the browser implementation builds an untyped Blob when the platform sent no type", () => {
  browserSaveFile({ bytes: new ArrayBuffer(1) }, "x.fit");

  expect(recorded.blobs[0]?.type).toBe("");
  expect(recorded.clicked.map(({ download }) => download)).toEqual(["x.fit"]);
});

test("the defined absence writes nothing and touches no document", () => {
  // Not a test double. It is the honest answer for a render with no document (a server-side
  // frame render, a print export, a deployment that must not write to a reader's disk), and
  // "nothing happens" is a state every calling surface already renders.
  vi.stubGlobal("document", undefined);

  inertStudioSaveFile({ bytes: new ArrayBuffer(1) }, "x.gpx");

  expect(recorded.anchors).toHaveLength(0);
  expect(recorded.blobs).toHaveLength(0);
  expect(recorded.revoked).toHaveLength(0);
});
