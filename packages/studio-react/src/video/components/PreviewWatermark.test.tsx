// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import {
  WATERMARK_INSET_PX,
  WATERMARK_REFERENCE_SHORT_SIDE,
  WATERMARK_URL,
  WATERMARK_WIDTH_PX,
} from "@mountaya/elements/video";

import { type ViewerFixture, viewerWith, WithViewer } from "../../testing/viewer.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const { PreviewWatermark } = await import("./PreviewWatermark.js");

/** The expected cqmin sizes, derived from the same constants the recorder scales by. */
const WIDTH_CALC = `calc(100cqmin * ${WATERMARK_WIDTH_PX} / ${WATERMARK_REFERENCE_SHORT_SIDE})`;
const INSET_CALC = `calc(100cqmin * ${WATERMARK_INSET_PX} / ${WATERMARK_REFERENCE_SHORT_SIDE})`;

/**
 * The mark reads the viewer seam, so every render needs one. The default fixture holds
 * nothing, which is the ordinary viewer: the mark is on.
 */
const renderWatermark = (fixture: ViewerFixture = {}) =>
  render(
    <MantineProvider>
      <WithViewer viewer={viewerWith(fixture)}>
        <PreviewWatermark />
      </WithViewer>
    </MantineProvider>,
  );

test("renders the brand watermark image, hidden from assistive tech", () => {
  const { container } = renderWatermark();

  const img = container.querySelector("img");
  expect(img).not.toBeNull();
  // The real brand asset: the same SVG the recorder composites into every frame.
  expect(img?.getAttribute("src")).toBe(WATERMARK_URL);
  // Decorative: an empty alt and aria-hidden keep it out of the accessibility tree.
  expect(img?.getAttribute("alt")).toBe("");
  expect(img?.getAttribute("aria-hidden")).toBe("true");
});

test("sizes the mark in cqmin off the frame's short side, matching the recorder's scale", () => {
  const { container } = renderWatermark();

  // The width tracks the frame's short side (cqmin) at the same 480/1080 fraction the
  // recorder scales the composited mark by, with no JS measurement, no watermarkScale floor.
  const img = container.querySelector("img");
  expect(img?.style.width).toBe(WIDTH_CALC);
  expect(img?.style.height).toBe("auto");
});

test("insets the mark from the top-left in cqmin (the final video's positive inset)", () => {
  const { container } = renderWatermark();

  // The anchor box (the image's parent) is absolutely positioned and inset by the same
  // fraction of the short side the recorder insets by (positive, unlike the embed's
  // negative pull).
  const box = container.querySelector("img")?.parentElement as HTMLElement;
  expect(box.getAttribute("aria-hidden")).toBe("true");
  expect(box.style.position).toBe("absolute");
  expect(box.style.left).toBe(INSET_CALC);
  expect(box.style.top).toBe(INSET_CALC);
});

test("renders nothing for a viewer holding white-label", () => {
  // The whole point of the entitlement, asserted on this component rather than on the surface
  // that mounts it: the promise is "a white-label preview carries no Mountaya mark", and a
  // second mount that forgot to ask would break it with nothing failing.
  const { container } = renderWatermark({ entitlements: ["white-label"] });

  expect(container.querySelector("img")).toBeNull();
});

test("suppresses the MARK only: no other entitlement removes it", () => {
  // The licence boundary, stated as a test. Tile attribution is drawn by the renderer and is
  // not this component's to remove, so the one thing that can be wrong here is the mark coming
  // off for the wrong reason. Every other entitlement leaves it exactly where it was.
  const { container } = renderWatermark({
    entitlements: ["embed", "video-export", "video-organization-modes"],
  });

  expect(container.querySelector("img")?.getAttribute("src")).toBe(WATERMARK_URL);
});
