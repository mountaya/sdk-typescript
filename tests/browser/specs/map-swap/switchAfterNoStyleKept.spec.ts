import type { Page } from "@playwright/test";

import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A base-map switch around a WebGL context lost on a map that holds no loaded style, on a real
 * canvas.
 *
 * MapLibre keeps a style aside at the loss only where the style on the map has loaded, and sets
 * a style again as the context returns only where it kept one. A map whose first style failed to
 * load gets none back, and no `style.load` follows the return. `MountayaMap` is held here to
 * ending its lost state on the return all the same: a switch asked for while the context is
 * lost, or once it is back, is made and settles, the document asked for is on the map, and the
 * work queued behind the call runs once, on that document's style.
 */

/** How long a call is given to settle before the page reports it as pending. */
const SETTLE_TIMEOUT_MS = 5000;

/** Builds a map whose first style fails to load, and waits for the failure to be reported. */
const buildOnAStyleThatFails = async (page: Page): Promise<void> => {
  await serveAndOpen(page);
  await page.evaluate(() => window.swapProbe.buildNow("/styles/missing.json"));
  await page.waitForFunction(() =>
    window.swapProbe.heard.some((entry) => entry.startsWith("error")),
  );
};

for (const asked of ["while the context is lost", "once the context is back"] as const) {
  for (const hooked of [false, true]) {
    test(`after a first style that failed, a switch ${hooked ? "under a hook " : ""}asked for ${asked} is made`, async ({
      page,
    }) => {
      await buildOnAStyleThatFails(page);

      const outcome = await page.evaluate(
        async ([timeout, when, underHook]) => {
          const map = window.swapProbe.map;
          if (map === undefined) {
            return null;
          }

          const canvas = map.raw.getCanvas();
          const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
            "WEBGL_lose_context",
          );
          if (lose === null || lose === undefined) {
            return null;
          }

          const layersNow = (): string[] =>
            map.raw.getStyle()?.layers.map((layer) => layer.id) ?? [];
          const heardOf = (event: "webglcontextlost" | "webglcontextrestored"): Promise<void> =>
            new Promise((resolve) => {
              map.raw.once(event, () => resolve());
            });
          const wait = (ms: number): Promise<void> =>
            new Promise((resolve) => {
              setTimeout(resolve, ms);
            });
          // What the style held each time the work queued behind the switch ran.
          const ranOver: string[][] = [];
          const ask = (): Promise<string> => {
            const switching = map
              .setStyle(
                "/styles/b.json",
                underHook ? { transformStyle: (_before, next) => next } : {},
              )
              .then(
                () => "fulfilled",
                (error: unknown) => `rejected: ${String(error)}`,
              );
            map.events.afterStyleLoad(() => {
              ranOver.push(layersNow());
            });

            return switching;
          };

          const lost = heardOf("webglcontextlost");
          lose.loseContext();
          await lost;
          await wait(0);

          let switching: Promise<string> | undefined;
          if (when === "while the context is lost") {
            switching = ask();
            await wait(300);
          }

          const restored = heardOf("webglcontextrestored");
          lose.restoreContext();
          await restored;
          await wait(300);
          switching ??= ask();

          const settled = await Promise.race([
            switching,
            new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
          ]);

          return {
            layers: layersNow(),
            ranOver,
            reloading: map.events.isStyleReloading(),
            settled,
          };
        },
        [SETTLE_TIMEOUT_MS, asked, hooked] as const,
      );

      expect(outcome).toEqual({
        layers: ["background-b"],
        ranOver: [["background-b"]],
        reloading: false,
        settled: "fulfilled",
      });
    });
  }
}

test("after a first style that failed, a switch asked for as the context returns to a document that fails ends its reload", async ({
  page,
}) => {
  await buildOnAStyleThatFails(page);
  const errorsBefore = await page.evaluate(
    () => window.swapProbe.heard.filter((entry) => entry.startsWith("error")).length,
  );

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heardOf = (event: "webglcontextlost" | "webglcontextrestored"): Promise<string> =>
      Promise.race([
        new Promise<string>((resolve) => {
          map.raw.once(event, () => resolve("heard"));
        }),
        new Promise<string>((resolve) => setTimeout(() => resolve("unheard"), timeout)),
      ]);

    const lost = heardOf("webglcontextlost");
    lose.loseContext();
    if ((await lost) !== "heard") {
      return { stage: "lost" };
    }
    // The browser hands the context back no sooner than the task after the loss is reported.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    // Asked for in the turn the map hears the context come back.
    const restored = heardOf("webglcontextrestored");
    lose.restoreContext();
    if ((await restored) !== "heard") {
      return { stage: "restored" };
    }

    const switching = map.setStyle("/styles/missing.json").then(
      () => "fulfilled",
      () => "rejected",
    );
    const settled = await Promise.race([
      switching,
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);

    return { reloading: map.events.isStyleReloading(), settled };
  }, SETTLE_TIMEOUT_MS);

  // A document that cannot be fetched is reported on `error` and the call settles, as a
  // switch to one does on a map with a style, and the reload it opened is closed: work queued
  // behind the next switch is not held for a style that never loads.
  expect(outcome).toEqual({ reloading: false, settled: "fulfilled" });
  await expect
    .poll(() =>
      page.evaluate(
        () => window.swapProbe.heard.filter((entry) => entry.startsWith("error")).length,
      ),
    )
    .toBeGreaterThan(errorsBefore);
});
