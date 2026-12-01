// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { ImportRoutingGuideModal } from "../providers/ImportRoutingGuideProvider.js";
import type { ImportRoutingGuidePictures } from "../rules/routingGuidePictures.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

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

afterEach(() => vi.unstubAllGlobals());

const onClose = vi.fn();

/** The pictures a host serves, each under a URL of its own. */
const hostPictures: ImportRoutingGuidePictures = {
  fewPoints: "https://cdn.host.test/guide/points-few.webp",
  manyPoints: "https://cdn.host.test/guide/points-many.webp",
  matched: "https://cdn.host.test/guide/snap-on.webp",
  recorded: "https://cdn.host.test/guide/snap-off.webp",
};

/**
 * renderGuide mounts the dialog with the reader's own counts, or with none at all:
 * the dropzone-step shape, where no file has been parsed yet. The counts arrive as
 * one optional object rather than two optional numbers so "no file" cannot be
 * spelled as `undefined` arguments, which a default parameter would quietly refill.
 */
const renderGuide = (
  counts: { matched: number; total: number } | null = { matched: 9, total: 11 },
  // Null is a host that supplied none, spelled so that the default cannot refill it.
  pictures: ImportRoutingGuidePictures | null = hostPictures,
) =>
  render(
    // env="test" disables Mantine transitions so the dialog mounts synchronously.
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <ImportRoutingGuideModal
          matchedCount={counts?.matched}
          onClose={onClose}
          opened
          pictures={pictures ?? undefined}
          totalCount={counts?.total}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

beforeEach(() => onClose.mockClear());

test("answers what trail matching buys, not how activities differ", () => {
  renderGuide();

  // The confusion this closes: the ACTIVITY guide's subject is "every activity plans routes
  // its own way", which is a different question from the one the reader clicked.
  expect(screen.getByText("A more precise line")).toBeTruthy();
  expect(screen.getByText("An itinerary you can actually edit")).toBeTruthy();
});

test("makes the case for keeping the recording rather than only for snapping", () => {
  renderGuide();

  // Neither answer is a correction of the other, so the guide that explains the choice
  // has to state when the other one wins.
  expect(screen.getByText("When to keep your recording")).toBeTruthy();
});

test("argues twice in pictures: the line, then the points", () => {
  renderGuide();

  // Both differences are visual ones no paragraph lands in the time a reader gives a
  // dialog, and each pair is a before/after of the SAME ground so the only variable
  // is what matching did to it.
  const images = screen.getAllByRole("img");
  expect(images.map((image) => image.getAttribute("src"))).toEqual([
    hostPictures.recorded,
    hostPictures.matched,
    hostPictures.manyPoints,
    hostPictures.fewPoints,
  ]);

  // Every image carries real alt text: the pairs ARE the argument, so a reader on a
  // screen reader gets the same comparison rather than a row of decorative frames.
  for (const image of images) {
    expect((image.getAttribute("alt") ?? "").length).toBeGreaterThan(40);
  }

  expect(screen.getByText("Your recording")).toBeTruthy();
  expect(screen.getByText("Matched to the trails")).toBeTruthy();
  expect(screen.getByText("Recorded: thousands of points")).toBeTruthy();
  expect(screen.getByText("Matched: a few points to drag")).toBeTruthy();
});

test("makes the editing argument in counts, not adjectives", () => {
  renderGuide();

  // The point that decides whether an import is usable at all: a matched segment is a
  // handful of draggable points over tens of kilometers, and the same stretch as
  // recorded is thousands. One is an itinerary someone edits; the other is a line
  // they only look at.
  expect(screen.getByText("An itinerary you can actually edit")).toBeTruthy();
  expect(screen.getByText(/reshaped in a couple of minutes/)).toBeTruthy();
  // Stated twice on purpose: once as the caption under the picture that shows it,
  // once in the prose that draws the conclusion.
  expect(screen.getAllByText(/thousands of points/)).toHaveLength(2);
});

test("closes on the reader's own file with their counts", () => {
  renderGuide({ matched: 9, total: 11 });

  // General prose does not settle the choice; "9 of 11 could be matched" does.
  expect(screen.getByText(/9 of 11 segments could be matched/)).toBeTruthy();
});

test("drops the your-file section when there is no file yet", () => {
  // The guide also introduces itself at the dropzone step, before anything has been
  // parsed. Quoting "0 of 0 segments" there would be a statement about nothing.
  renderGuide(null);

  expect(screen.queryByText("On your file")).toBeNull();
  expect(screen.queryByText(/segments could be matched/)).toBeNull();
  // The argument itself still stands: the pictures and the sections are what the
  // reader came for, and they do not depend on a file.
  expect(screen.getAllByRole("img")).toHaveLength(4);
  expect(screen.getByText("A more precise line")).toBeTruthy();
});

test("is an info dialog: no action row at all, just the corner close", () => {
  renderGuide();

  // Nothing is submitted and nothing could have been, so the dialog carries NO footer.
  // A filled Close is the corner ✕ spelled a second time as the primary button, which leaves a
  // reader two controls for one outcome. Asserted on VISIBLE
  // text, because the ✕ carries "Close" as an aria-label and would mask the difference.
  const labelled = screen.getAllByRole("button").filter((button) => button.textContent === "Close");
  expect(labelled).toHaveLength(0);
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();

  // And the way out is still there. Without this the test above would also pass on a
  // dialog that had lost its dismiss cross along with its footer.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalled();
});

test("with no picture from the host the guide asks for none, and keeps both arguments in words", () => {
  // The package ships no picture, so a source of its own would be a path on the host's origin
  // with no file behind it: broken images in a dialog that opens by itself.
  renderGuide(null, null);

  expect(screen.queryAllByRole("img")).toEqual([]);
  expect(screen.queryByText("Your recording")).toBeNull();
  expect(screen.getByText("A more precise line")).toBeTruthy();
  expect(screen.getByText(/A GPS trace drifts and cuts corners/)).toBeTruthy();
  expect(screen.getByText(/A matched segment carries only a few points/)).toBeTruthy();
});

test("a comparison is shown whole or not at all", () => {
  // Each pair is a before and an after of the same ground, so one side alone compares nothing.
  renderGuide(null, { manyPoints: hostPictures.manyPoints, matched: hostPictures.matched });

  expect(screen.queryAllByRole("img")).toEqual([]);
});

test("a host that supplies one comparison is shown that one", () => {
  renderGuide(null, { matched: hostPictures.matched, recorded: hostPictures.recorded });

  expect(screen.getAllByRole("img").map((image) => image.getAttribute("src"))).toEqual([
    hostPictures.recorded,
    hostPictures.matched,
  ]);
  expect(screen.getByText("Your recording")).toBeTruthy();
  expect(screen.queryByText("Recorded: thousands of points")).toBeNull();
});
