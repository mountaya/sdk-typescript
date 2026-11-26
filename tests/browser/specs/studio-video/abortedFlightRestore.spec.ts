import { join } from "node:path";

import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Where the camera rests once a preview flight is aborted, on a real map.
 *
 * `VideoRunEngine.previewPoses` takes the camera the reader left, flies the poses, and restores
 * that camera when the flight settles. An abort settles the flight a turn later than the call
 * that aborts it: the loop resolves inside `abort()`, and the engine's restore runs once that
 * promise's continuation does. So a caller that aborts a flight and moves the camera in the
 * same turn has its move overwritten by the restore, and one that waits for the flight to
 * settle first keeps it.
 *
 * `VideoFlightEngine.seek`, which the studio's `studio.video.preview.seek` goes through, waits
 * for the settle before it parks, which the first case holds. The second case is the other order,
 * which no shipped caller takes, held to what the run engine documents: the camera rests on the
 * pose from before the preview, not on the pose a caller moved it to in the aborting turn.
 *
 * Every unit suite above this drives a fake map, whose `previewPoses` settles when the test
 * says. The order of an abort, a microtask and a `jumpTo` is the runtime's, so it is read here,
 * off a MapLibre map in a browser.
 *
 * The harness page publishes frame captures only, so the two cases build their own map in the
 * page, from the modules the page already serves.
 */

/** The repository's root, which the harness's Vite server serves under `/@fs`. */
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..");

/**
 * The two modules a case imports in the page, by the URL the harness's own imports resolve to:
 * the packages' sources, under the `@mountaya/source` condition every harness is served with.
 */
const moduleUrls = {
  testMap: `/@fs${join(REPOSITORY_ROOT, "tests", "browser", "fixtures", "testMap.ts")}`,
  video: `/@fs${join(REPOSITORY_ROOT, "packages", "elements", "src", "video", "index.ts")}`,
};

/** A camera as the page reports it, rounded so a float's last digits decide nothing. */
interface RestedCamera {
  readonly center: readonly [number, number];
  readonly zoom: number;
}

/** What one run of the scene measured. */
interface AbortedFlightReport {
  /** Whether the flight had moved the camera off the reader's own pose when it was aborted. */
  readonly flew: boolean;
  /** The pose the caller jumped to. */
  readonly parked: RestedCamera;
  /** The pose the reader left before the preview. */
  readonly left: RestedCamera;
  /** Where the camera rests once the flight has settled and two frames have passed. */
  readonly rested: RestedCamera;
}

/**
 * runScene flies a preview on a fresh map, aborts it mid-flight, and jumps the camera in the
 * order the case names: in the turn of the abort, or once the flight has settled.
 */
const runScene = (page: Page, order: "same-turn" | "after-settle"): Promise<AbortedFlightReport> =>
  page.evaluate(
    async ({ jumpOrder, urls }) => {
      const video: typeof import("@mountaya/elements/video") = await import(urls.video);
      const fixtures: typeof import("../../fixtures/testMap") = await import(urls.testMap);

      const container = document.createElement("div");
      container.style.height = "240px";
      container.style.width = "320px";
      document.body.append(container);

      // A background and nothing else: the scene is the camera, and nothing here is fetched.
      const scene = await fixtures.createTestMap(container, {
        layers: [{ id: "bg", paint: { "background-color": "rgb(0, 0, 255)" }, type: "background" }],
        sources: {},
        version: 8,
      });
      // The scene records nothing, so the organization it reads is one without white label.
      const engine = new video.VideoRunEngine(scene.map, scene.facade.events, () =>
        Promise.resolve({ white_label: false }),
      );

      const nextFrame = (): Promise<void> =>
        new Promise((resolve) => {
          requestAnimationFrame(() => resolve());
        });
      const read = () => {
        const pose = scene.client.getCameraPose();

        return {
          center: [Math.round(pose.center[0] * 100) / 100, Math.round(pose.center[1] * 100) / 100],
          zoom: Math.round(pose.zoom * 100) / 100,
        } as const;
      };

      // The camera the reader left, which the engine restores to.
      scene.client.jumpToPose({ bearing: 0, center: [0, 0], pitch: 0, zoom: 2 });
      const left = read();

      // A flight far from that camera, long enough to still be flying when it is aborted.
      const poses = Array.from({ length: 600 }, (_, index) => ({
        bearing: 0,
        center: [20 + index / 100, 20] as [number, number],
        pitch: 0,
        zoom: 5,
      }));
      const parkedPose = { bearing: 0, center: [-40, -30] as [number, number], pitch: 0, zoom: 4 };

      const controller = new AbortController();
      const flight = engine.previewPoses(poses, {
        planDurationMs: 60_000,
        signal: controller.signal,
      });
      await nextFrame();
      await nextFrame();
      await nextFrame();
      const flew = read().zoom === 5;

      if (jumpOrder === "same-turn") {
        controller.abort();
        scene.client.jumpToPose(parkedPose);
        await flight;
      } else {
        controller.abort();
        await flight;
        scene.client.jumpToPose(parkedPose);
      }
      await nextFrame();
      await nextFrame();

      const rested = read();
      scene.client.jumpToPose(parkedPose);
      const parked = read();

      engine.dispose();
      scene.facade.destroy();
      container.remove();

      return { flew, left, parked, rested };
    },
    { jumpOrder: order, urls: moduleUrls },
  );

test.describe("an aborted preview flight, and where the camera rests after it", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-video");
  });

  test("a jump made once the aborted flight has settled stays where it landed", async ({
    page,
  }) => {
    const report = await runScene(page, "after-settle");

    test.info().annotations.push({ description: JSON.stringify(report), type: "camera" });

    expect(report.flew, "the flight never moved the camera, so nothing was aborted").toBe(true);
    // The restore ran first, so the caller's jump is the last word.
    expect(report.rested).toEqual(report.parked);
  });

  test("a jump made in the turn that aborts the flight is overwritten by the restore", async ({
    page,
  }) => {
    const report = await runScene(page, "same-turn");

    test.info().annotations.push({ description: JSON.stringify(report), type: "camera" });

    expect(report.flew, "the flight never moved the camera, so nothing was aborted").toBe(true);
    // The engine restores the camera the reader left as the flight settles, which is after the
    // turn that aborted it. A seek that parks in that turn therefore rests here, and not on
    // the pose it parked on.
    expect(report.rested).toEqual(report.left);
    expect(report.rested).not.toEqual(report.parked);
  });
});
