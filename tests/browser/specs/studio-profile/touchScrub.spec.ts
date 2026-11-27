import type { CDPSession, Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The profile under a finger.
 *
 * A touch pointer is captured by the element it goes down on, so every move of the drag is
 * delivered to that element whatever lies under the finger. The chart reads the column under
 * the pointer off the event's target, and the navigator drags a handle through the columns
 * beside it, so both give the capture up on the press. Only a browser with a touch screen
 * captures a pointer that way: the cases press, drag and lift a real touch point.
 */

test.use({ hasTouch: true });

/** A finger on the page: a touch point the browser turns into touch pointer events. */
interface Finger {
  readonly lift: () => Promise<void>;
  readonly moveTo: (x: number, y: number) => Promise<void>;
  readonly press: (x: number, y: number) => Promise<void>;
}

const fingerOn = async (page: Page): Promise<Finger> => {
  const session: CDPSession = await page.context().newCDPSession(page);
  const touch = (
    type: "touchEnd" | "touchMove" | "touchStart",
    points: { x: number; y: number }[],
  ) =>
    session.send("Input.dispatchTouchEvent", {
      touchPoints: points.map((point) => ({ ...point, id: 1 })),
      type,
    });

  return {
    lift: async () => {
      await touch("touchEnd", []);
    },
    moveTo: async (x, y) => {
      await touch("touchMove", [{ x, y }]);
    },
    press: async (x, y) => {
      await touch("touchStart", [{ x, y }]);
    },
  };
};

/** The box of an element of the mounted scene, which a case fails without. */
const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox();
  if (box === null) {
    throw new Error(`${selector} is laid out nowhere`);
  }

  return box;
};

/**
 * Parks the page's mouse in the viewport's far corner, off the scene.
 *
 * The mouse rests at the page's top-left corner, where the scene is mounted, and a browser that
 * hovers what is laid out under a resting cursor (Chromium on Linux) would have it enter the chart
 * there and scrub to the first column before the finger presses.
 */
const parkMouse = async (page: Page) => {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error("the page has no viewport to park the mouse in");
  }

  await page.mouse.move(viewport.width - 1, viewport.height - 1);
};

test.describe("the profile under a touch pointer", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-profile");
    await parkMouse(page);
    await page.evaluate(() => window.studioProfileHarness.init());
  });

  test("a finger dragged across the chart scrubs to the sample under it, at the press and at each move", async ({
    page,
  }) => {
    await page.evaluate(() => window.studioProfileHarness.mountChart({ width: 600 }));
    const box = await boxOf(page, "#profile-host .mtya-profile-canvas");
    const finger = await fingerOn(page);
    const y = box.y + box.height / 2;

    await finger.press(box.x + box.width * 0.1, y);
    for (const fraction of [0.35, 0.6, 0.85]) {
      await finger.moveTo(box.x + box.width * fraction, y);
    }
    await finger.lift();

    // The flat itinerary holds a sample per hundredth of its length, so a sample's index is the
    // percentage of the plot's width the finger stands at.
    const scrubs = await page.evaluate(() => window.studioProfileHarness.scrubs());
    const landed = scrubs.filter((index): index is number => index !== null);

    expect(landed[0]).toBeGreaterThanOrEqual(9);
    expect(landed[0]).toBeLessThanOrEqual(11);
    expect(landed.at(-1)).toBeGreaterThanOrEqual(84);
    expect(landed.at(-1)).toBeLessThanOrEqual(86);
    expect([...landed].sort((a, b) => a - b)).toEqual(landed);
    expect(new Set(landed).size).toBeGreaterThanOrEqual(4);
  });

  test("a finger drags a handle of the navigator to the column it moves over", async ({ page }) => {
    await page.evaluate(() => window.studioProfileHarness.mountNavigator({ width: 600 }));
    const strip = await boxOf(page, "#profile-host .mtya-profile-navigator");
    const handle = await boxOf(page, "#profile-host .mtya-profile-navigator-handle >> nth=1");
    const finger = await fingerOn(page);
    const y = strip.y + strip.height / 2;

    await finger.press(handle.x + handle.width / 2, handle.y + handle.height / 2);
    for (const fraction of [0.9, 0.7, 0.5]) {
      await finger.moveTo(strip.x + strip.width * fraction, y);
    }
    await finger.lift();

    const ranges = await page.evaluate(() => window.studioProfileHarness.ranges());
    const last = ranges.at(-1);

    expect(ranges.length).toBeGreaterThanOrEqual(3);
    expect(last?.from).toBe(0);
    // Half of the ten kilometres, to within the column the finger stands in.
    expect(last?.to).toBeGreaterThanOrEqual(4_900);
    expect(last?.to).toBeLessThanOrEqual(5_100);
  });
});
