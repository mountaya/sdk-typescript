import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A base-map switch under a `transformStyle`, asked for after the style the map was built with
 * failed to load, on a real canvas.
 *
 * MapLibre calls the hook with the style it holds, serialized, and waits for that style to load
 * before it does. A style whose document could not be fetched never loads, so MapLibre alone
 * would wait for good. `MountayaMap` is held here to the switch being made all the same: the
 * call settles, the document asked for is on the map, and the hook reads no style before it.
 */

/** How long a call is given to settle before the page reports it as pending. */
const SETTLE_TIMEOUT_MS = 5000;

test("a switch under a transformStyle, from a style that never loaded, resolves on the style asked for", async ({
  page,
}) => {
  await serveAndOpen(page);
  await page.evaluate(() => window.swapProbe.buildNow("/styles/missing.json"));
  await page.waitForFunction(() =>
    window.swapProbe.heard.some((entry) => entry.startsWith("error")),
  );

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const previous: (string[] | null)[] = [];
    const settled = await Promise.race([
      map
        .setStyle("/styles/b.json", {
          transformStyle: (before, next) => {
            previous.push(before === undefined ? null : before.layers.map((layer) => layer.id));

            return next;
          },
        })
        .then(
          () => "fulfilled",
          (error: unknown) => `rejected: ${String(error)}`,
        ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);

    return {
      layers: map.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
      previous,
      settled,
    };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome).toEqual({ layers: ["background-b"], previous: [null], settled: "fulfilled" });
});

test("a switch under a transformStyle, asked for after one whose own document failed to load, resolves on the style asked for", async ({
  page,
}) => {
  await serveAndOpen(page);
  await page.evaluate(() => window.swapProbe.buildNow("/styles/missing.json"));
  await page.waitForFunction(() =>
    window.swapProbe.heard.some((entry) => entry.startsWith("error")),
  );

  // The first switch is made from the document alone, and its document is a 404: the style
  // MapLibre builds for it never loads either, and is the one the map holds from then on.
  await page.evaluate(() => {
    void window.swapProbe.map?.setStyle("/styles/gone.json", {
      transformStyle: (_before, next) => next,
    });
  });
  await page.waitForFunction(
    () => window.swapProbe.heard.filter((entry) => entry.startsWith("error")).length > 1,
  );

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const previous: (string[] | null)[] = [];
    const settled = await Promise.race([
      map
        .setStyle("/styles/b.json", {
          transformStyle: (before, next) => {
            previous.push(before === undefined ? null : before.layers.map((layer) => layer.id));

            return next;
          },
        })
        .then(
          () => "fulfilled",
          (error: unknown) => `rejected: ${String(error)}`,
        ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);

    return {
      layers: map.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
      previous,
      settled,
    };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome).toEqual({ layers: ["background-b"], previous: [null], settled: "fulfilled" });
});
