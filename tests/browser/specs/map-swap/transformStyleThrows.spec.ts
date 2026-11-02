import type { Page } from "@playwright/test";

import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A `transformStyle` that throws, on a real canvas, where MapLibre decides what becomes of it.
 *
 * MapLibre calls the hook inside the diff it applies a switch as. A throw there is caught by
 * MapLibre, which then rebuilds the style from scratch and calls the hook again on a frame of
 * its own, where a second throw is dropped: the style before is gone, the one asked for never
 * loads, and nothing is fired. `MountayaMap.setStyle` is held here to what it does about it:
 * the call rejects with what the hook threw, the style on the map stays with everything drawn
 * on it, and the map goes on taking what is asked of it.
 */

/** How long a call may take to settle before it is read as pending, in milliseconds. */
const SETTLE_TIMEOUT_MS = 4_000;

/** The green document a case hands over as an object, as the terrain `b` of the page reads. */
const greenDocument = {
  layers: [
    { id: "background-b", paint: { "background-color": "rgb(0, 160, 0)" }, type: "background" },
  ],
  sources: {},
  version: 8,
};

/** What the page reports once a switch under a throwing hook has settled. */
interface ThrowingHookOutcome {
  /** Whether a highlight asked for after the switch is on the style. */
  readonly highlightDrawn: boolean;
  /** The layers of the style on the map, the map's own included. */
  readonly layers: string[];
  /** Whether the source the map marks a switch with is still on the style. */
  readonly marker: boolean;
  /** Whether the preview drawn before the switch is still on the style. */
  readonly previewDrawn: boolean;
  /** How the call settled: `fulfilled`, `rejected: <message>` or `pending`. */
  readonly settled: string;
  /** Whether the style on the map reports that it can take a source. */
  readonly styleTakesSources: boolean;
}

/**
 * Builds the map on the blue document, draws a preview, switches under a hook that throws and
 * reports what is left.
 */
const switchUnderThrowingHook = (page: Page, style: unknown): Promise<ThrowingHookOutcome | null> =>
  page.evaluate(
    async ({ document, timeout }) => {
      window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
      const map = window.swapProbe.map;
      if (map === undefined) {
        return null;
      }

      await map.whenReady();
      map.setPreview({
        coordinates: [
          [6.86, 45.83],
          [6.91, 45.9],
        ],
        type: "LineString",
      });

      const settles = (promise: Promise<unknown>): Promise<string> =>
        Promise.race([
          promise.then(
            () => "fulfilled",
            (error: unknown) =>
              `rejected: ${error instanceof Error ? error.message : String(error)}`,
          ),
          new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
        ]);

      const settled = await settles(
        map.setStyle(document as never, {
          transformStyle: () => {
            throw new Error("the hook broke");
          },
        }),
      );

      map.setHighlight({
        geometry: { coordinates: [6.86, 45.83], type: "Point" },
        properties: {},
        type: "Feature",
      });
      await new Promise((resolve) => setTimeout(resolve, 300));

      // A style that never loaded has no document to read, and MapLibre throws on the read.
      let layers: string[] = [];
      let styleTakesSources = true;
      try {
        layers = map.raw.getStyle().layers.map((layer) => layer.id);
      } catch {
        styleTakesSources = false;
      }

      return {
        highlightDrawn: styleTakesSources && map.raw.getSource("mountaya-highlight") !== undefined,
        layers,
        marker: styleTakesSources && map.raw.getSource("mountaya-swap") !== undefined,
        previewDrawn: styleTakesSources && map.raw.getSource("mountaya-preview") !== undefined,
        settled,
        styleTakesSources,
      };
    },
    { document: style, timeout: SETTLE_TIMEOUT_MS },
  );

for (const [form, style] of [
  ["a style object", greenDocument],
  ["a style address", "/styles/b.json"],
] as const) {
  test(`a transformStyle that throws, handed over with ${form}, rejects the call and leaves the style shown with what was drawn on it`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await serveAndOpen(page);

    const outcome = await switchUnderThrowingHook(page, style);

    expect(outcome?.settled).toBe("rejected: the hook broke");
    expect(outcome?.styleTakesSources).toBe(true);
    expect(outcome?.layers).toContain("background-a");
    expect(outcome?.layers).not.toContain("background-b");
    expect(outcome?.previewDrawn).toBe(true);
    expect(outcome?.highlightDrawn).toBe(true);
    expect(outcome?.marker).toBe(false);
    // The base map named is the one still shown, and the failure is the call's own: nothing is
    // reported on `error`, and nothing is left uncaught.
    expect(await page.evaluate(() => window.swapProbe.map?.getTerrain() ?? null)).toBeNull();
    expect(await page.evaluate(() => window.swapProbe.failures)).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}

test("a switch asked for after a transformStyle threw lands on the document it asks for", async ({
  page,
}) => {
  await serveAndOpen(page);
  await switchUnderThrowingHook(page, greenDocument);

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const settled = await Promise.race([
      map.setStyle("/styles/b.json").then(
        () => "fulfilled",
        (error: unknown) => `rejected: ${String(error)}`,
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);

    return {
      layers: map.raw.getStyle().layers.map((layer) => layer.id),
      previewDrawn: map.raw.getSource("mountaya-preview") !== undefined,
      settled,
    };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome?.settled).toBe("fulfilled");
  expect(outcome?.layers).toContain("background-b");
  expect(outcome?.layers).not.toContain("background-a");
  expect(outcome?.previewDrawn).toBe(true);
});
