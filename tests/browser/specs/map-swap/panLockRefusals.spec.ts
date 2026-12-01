import type { Page } from "@playwright/test";

import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * The pan locks a map refuses, held against the transform that would have been handed them.
 *
 * `MountayaMap.setConstraints` and the editor client's `setConstraints` refuse a lock with no
 * width, with no height or with an edge at no finite coordinate, and write a lock a turn or more
 * wide a hair under a turn. Each rule states what MapLibre does with the lock it keeps from the
 * renderer. The first cases read that off the renderer itself, a renderer for each lock since
 * one that threw holds no camera afterwards, so a MapLibre release that takes one of these
 * locks, or stops taking one, fails here by the lock's name. The others hold the refusals: the
 * words, and a map left as it was.
 *
 * The renderer installed here holds a lock with no width and one exactly a turn wide. Releases the
 * peer range admits throw on both, so the map keeps refusing the one and narrowing the other: what a
 * caller is told does not depend on the renderer beside the map.
 *
 * A renderer handed one of those locks can throw from a frame as well as from the call: its
 * camera holds no finite zoom, so its view is never projected, and a frame
 * drawn afterwards reads them while it places its labels. That error is the renderer's answer
 * to the lock the first cases hand it on purpose, past the map that refuses it, and it is held
 * to be exactly that; any other error a page of this file throws fails the case it was thrown
 * in.
 */

/** The locks a map refuses, each with the defect its refusal names. */
const REFUSED_LOCKS = [
  { defect: "has no height", lock: [5, 45, 7, 45], name: "a lock with no height" },
  { defect: "has no width", lock: [5, 45, 5, 46], name: "a lock with no width" },
  {
    defect: "has an edge at no finite coordinate",
    lock: [Number.NaN, 45, 6, 46],
    name: "a lock with an edge that is no number",
  },
] as const;

/** Builds the map over the blue style, centred on the valley, and waits for it to draw. */
const build = async (page: Page): Promise<void> => {
  await serveAndOpen(page);
  await page.evaluate(async () => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    await window.swapProbe.map?.whenReady();
  });
};

/** What the map holds the camera to: the lock's corners and the zoom window. */
const limits = (page: Page) =>
  page.evaluate(() => {
    const raw = window.swapProbe.map?.raw;
    const bounds = raw?.getMaxBounds() ?? null;

    return {
      lock: bounds === null ? null : bounds.toArray().flat(),
      zoom: [raw?.getMinZoom(), raw?.getMaxZoom()],
    };
  });

/** The locks the renderer cannot hold, each handed to a renderer of its own. */
const UNHELD_LOCKS = [{ lock: [5, 45, 7, 45], name: "a lock with no height" }] as const;

/** The locks the renderer holds, each handed to a renderer of its own. */
const HELD_LOCKS = [
  { lock: [5, 45, 7, 46], name: "a lock with an area" },
  { lock: [5, 45, 5, 46], name: "a lock with no width" },
  { lock: [-180, -60, 180, 60], name: "a lock exactly a turn wide" },
] as const;

/**
 * Whether a page error is the one a renderer holding a lock it cannot hold throws from a frame:
 * a TypeError raised while it projects a camera with no zoom.
 */
const thrownByUnheldLock = (error: Error): boolean =>
  error.name === "TypeError" && (error.stack ?? "").includes("_projectState");

/** Hands the renderer a lock, moves the camera, and reads what each call threw. */
const handRenderer = (page: Page, lock: readonly [number, number, number, number]) =>
  page.evaluate(([west, south, east, north]) => {
    const raw = window.swapProbe.map?.raw;
    const thrownBy = (call: () => void): string | null => {
      try {
        call();

        return null;
      } catch (error) {
        return error instanceof Error ? error.name : typeof error;
      }
    };

    return {
      lockThrew: thrownBy(() =>
        raw?.setMaxBounds([
          [west, south],
          [east, north],
        ]),
      ),
      moveThrew: thrownBy(() => raw?.jumpTo({ center: [6.2, 45.5], zoom: 9 })),
      zoomIsFinite: thrownBy(() => raw?.getZoom()) === null && Number.isFinite(raw?.getZoom()),
    };
  }, lock);

test.describe("a lock the renderer cannot hold", () => {
  test.use({
    expectedPageErrors: [
      {
        matches: thrownByUnheldLock,
        reason:
          "A renderer handed a lock it cannot hold computes a camera with no zoom on every " +
          "frame from then on, and MapLibre throws from each one. The case hands " +
          "the renderer such a lock to show that the map refuses one before it is handed over.",
      },
    ],
  });

  for (const { lock, name } of UNHELD_LOCKS) {
    test(`the renderer handed ${name} throws an error of its own and holds no camera from then on`, async ({
      page,
    }) => {
      await build(page);

      expect(await handRenderer(page, lock)).toEqual({
        lockThrew: "TypeError",
        moveThrew: "TypeError",
        zoomIsFinite: false,
      });
    });
  }
});

for (const { lock, name } of HELD_LOCKS) {
  test(`the renderer takes ${name}`, async ({ page }) => {
    await build(page);

    expect(await handRenderer(page, lock)).toEqual({
      lockThrew: null,
      moveThrew: null,
      zoomIsFinite: true,
    });
  });
}

for (const { defect, lock, name } of REFUSED_LOCKS) {
  test(`${name} is refused by the map and by the editor's client in one sentence, with nothing of the call applied`, async ({
    page,
  }) => {
    await build(page);
    const before = await limits(page);

    const refusals = await page.evaluate((written) => {
      const probe = window.swapProbe;
      const [west, south, east, north] = written;
      const maxBounds: [number, number, number, number] = [west, south, east, north];

      return {
        editor: probe.editorThrownBy((client) =>
          client.setConstraints({ maxBounds, maxZoom: 9, minZoom: 3 }),
        ),
        map: probe.thrownBy((map) => map.setConstraints({ maxBounds, zoom: { max: 9, min: 3 } })),
      };
    }, lock);

    expect(refusals.map?.family).toBe(true);
    expect(refusals.map?.message).toContain(`The maxBounds [${lock.join(",")}] ${defect}`);
    expect(refusals.map?.message).toContain("or pass null to lift the lock.");
    expect(refusals.editor).toEqual(refusals.map);
    expect(await limits(page)).toEqual(before);
  });
}

test("a lock with no area is refused as the map is built, and no canvas is left in its container", async ({
  page,
}) => {
  await serveAndOpen(page);

  const refused = await page.evaluate(() => {
    const failure = window.swapProbe.buildWith({
      constraints: { maxBounds: [5, 45, 7, 45] },
      style: "/styles/a.json",
    });

    return {
      canvases: document.querySelectorAll("#map canvas").length,
      family: failure?.family ?? null,
      message: failure?.message ?? null,
    };
  });

  expect(refused).toEqual({
    canvases: 0,
    family: true,
    message: expect.stringContaining("The maxBounds [5,45,7,45] has no height"),
  });
});

test("a lock a turn wide is held a hair under a turn, and a lock with an area holds the camera inside it", async ({
  page,
}) => {
  await build(page);

  const world = await page.evaluate(() => {
    const probe = window.swapProbe;
    const threw = probe.thrownBy((map) => map.setConstraints({ maxBounds: [-180, -60, 180, 60] }));
    const bounds = probe.map?.raw.getMaxBounds() ?? null;

    return { lock: bounds === null ? null : bounds.toArray().flat(), threw };
  });

  expect(world.threw).toBeNull();
  expect(world.lock?.[0]).toBeGreaterThan(-180);
  expect(world.lock?.[0]).toBeLessThan(-179.999);
  expect(world.lock?.[2]).toBeLessThan(180);
  expect(world.lock?.[2]).toBeGreaterThan(179.999);

  const held = await page.evaluate(() => {
    const probe = window.swapProbe;
    const threw = probe.thrownBy((map) => {
      map.setConstraints({ maxBounds: [6.5, 45.5, 7.5, 46.5] });
      // Far outside the lock, on the other side of the Alps.
      map.jumpTo({ center: [12, 47.5] });
    });

    return { center: probe.map?.getCamera().center ?? null, threw };
  });

  expect(held.threw).toBeNull();
  expect(held.center?.[0]).toBeLessThanOrEqual(7.5);
  expect(held.center?.[0]).toBeGreaterThanOrEqual(6.5);
  expect(held.center?.[1]).toBeLessThanOrEqual(46.5);
  expect(held.center?.[1]).toBeGreaterThanOrEqual(45.5);
});
