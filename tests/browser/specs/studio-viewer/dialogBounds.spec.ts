import type { Locator, Page } from "@playwright/test";

import type { DialogMountOptions } from "../../fixtures/studio-viewer/dialogWindow";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The box a studio dialog fills, measured in a browser that lays the page out.
 *
 * A dialog of the studio fills the studio's root, not the window: a studio embedded in one
 * region of a page opens its dialogs in that region. Where the root is taller than the window,
 * as it is for an application that mounts its whole page inside one host, the dialog keeps to
 * the part of the root on screen, so a dialog opened halfway down a long page is still in view.
 * Both halves are the stylesheet's, which no DOM environment applies, so they are held here.
 */

const dialogPage = { global: "dialogHarness", path: "dialog.html" };

/** How far apart two edges may be and still be the same edge, in CSS pixels. */
const EDGE_TOLERANCE = 1;

/** How far down the long page is scrolled before its dialog opens. */
const SCROLLED = 1500;

interface Box {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** The locator's box, relative to the window, or a failure naming what has none. */
const boxOf = async (locator: Locator, what: string): Promise<Box> => {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${what} has no box`);
  }

  return box;
};

/** Whether two boxes share every edge. */
const sameBox = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) <= EDGE_TOLERANCE &&
  Math.abs(a.y - b.y) <= EDGE_TOLERANCE &&
  Math.abs(a.x + a.width - (b.x + b.width)) <= EDGE_TOLERANCE &&
  Math.abs(a.y + a.height - (b.y + b.height)) <= EDGE_TOLERANCE;

/** Whether `inner` lies inside `outer`. */
const inside = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x - EDGE_TOLERANCE &&
  inner.y >= outer.y - EDGE_TOLERANCE &&
  inner.x + inner.width <= outer.x + outer.width + EDGE_TOLERANCE &&
  inner.y + inner.height <= outer.y + outer.height + EDGE_TOLERANCE;

/** The window's box, in the same frame of reference as an element's. */
const windowBox = (page: Page): Box => {
  const size = page.viewportSize();
  if (size === null) {
    throw new Error("the page has no viewport size");
  }

  return { height: size.height, width: size.width, x: 0, y: 0 };
};

const mount = (page: Page, options: DialogMountOptions): Promise<void> =>
  page.evaluate((asked) => window.dialogHarness.mount(asked), options);

const hostRoot = (page: Page): Locator => page.locator("#root > .mtya-studio");
const dialog = (page: Page): Locator => page.getByRole("dialog");
const overlay = (page: Page): Locator => page.locator(".mtya-modal-overlay");

test.describe("a studio dialog fills the studio, not the window", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-viewer", dialogPage);
  });

  test("a full-screen surface in an embedded studio covers the studio's root and nothing beside it", async ({
    page,
  }) => {
    await mount(page, { dialog: "fullscreen", layout: "embedded", scrollY: 0 });

    const host = await boxOf(hostRoot(page), "the host's root");
    // The frame is a region of the page, so a dialog bounded by the window could not match it.
    expect(sameBox(host, windowBox(page))).toBe(false);

    // Polled: the dialog arrives through Mantine's transition, which moves it while it plays.
    await expect
      .poll(async () => sameBox(await boxOf(dialog(page), "the dialog"), host))
      .toBe(true);
    expect(sameBox(await boxOf(overlay(page), "the overlay"), host)).toBe(true);
  });

  test("a surface inside it lays out for the studio's width, not the window's", async ({
    page,
  }) => {
    await mount(page, { dialog: "fullscreen", layout: "embedded", scrollY: 0 });

    // The window is wider than the medium breakpoint (62em) and the frame narrower, so a media
    // query and the studio's container query give opposite answers here.
    const host = await boxOf(hostRoot(page), "the host's root");
    expect(windowBox(page).width).toBeGreaterThan(62 * 16);
    expect(host.width).toBeLessThan(62 * 16);

    // The narrow layout: the stage on top, the rail under it, then the open section. A studio
    // of the breakpoint's width lays the three side by side, on one row.
    await expect(page.locator('[data-probe="layout"]')).toHaveCSS(
      "grid-template-areas",
      '"stage" "rail" "panel"',
    );
    await expect(page.locator('[data-probe="wide-only"]')).toBeHidden();
  });

  test("a centred dialog in an embedded studio dims the studio and sits inside it", async ({
    page,
  }) => {
    await mount(page, { dialog: "centered", layout: "embedded", scrollY: 0 });

    const host = await boxOf(hostRoot(page), "the host's root");

    await expect.poll(async () => inside(await boxOf(dialog(page), "the dialog"), host)).toBe(true);
    expect(sameBox(await boxOf(overlay(page), "the overlay"), host)).toBe(true);

    const opened = await boxOf(dialog(page), "the dialog");
    expect(Math.abs(opened.x + opened.width / 2 - (host.x + host.width / 2))).toBeLessThanOrEqual(
      EDGE_TOLERANCE,
    );
  });

  test("a centred dialog opened halfway down a root taller than the window is in view", async ({
    page,
  }) => {
    await mount(page, { dialog: "centered", layout: "page", scrollY: SCROLLED });

    const host = await boxOf(hostRoot(page), "the host's root");
    // The root runs past both edges of the window: centring on the root would put the dialog
    // far below the fold.
    expect(host.y).toBeLessThan(0);
    expect(host.y + host.height).toBeGreaterThan(windowBox(page).height);

    await expect
      .poll(async () => inside(await boxOf(dialog(page), "the dialog"), windowBox(page)))
      .toBe(true);
  });

  test("a full-screen surface opened halfway down a root taller than the window fills the window", async ({
    page,
  }) => {
    await mount(page, { dialog: "fullscreen", layout: "page", scrollY: SCROLLED });

    const host = await boxOf(hostRoot(page), "the host's root");
    const onScreen = { ...windowBox(page), width: host.width, x: host.x };

    await expect
      .poll(async () => sameBox(await boxOf(dialog(page), "the dialog"), onScreen))
      .toBe(true);
  });
});
