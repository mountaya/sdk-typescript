import type { Page } from "@playwright/test";

import type { TileSpecification } from "@mountaya/elements";

import { harnessUrl, openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A call given its slot back before the first style has loaded, on a real canvas.
 *
 * `setItinerary` with a signal can give the slot back to the call it superseded. When the two
 * happen in one step, the earlier call resumes with the slot its own and the style still to
 * load. MapLibre refuses a source on a style that has not parsed ("Style is not done loading"),
 * which a stand-in only models, so the call is held here to what the real renderer allows: it
 * waits for the style again, and draws once the style loads.
 */

// The harness page Vite serves; the webServer in the config boots it.
const HARNESS_URL = harnessUrl("map-swap");

const styleA = {
  layers: [
    { id: "background-a", paint: { "background-color": "rgb(0, 0, 255)" }, type: "background" },
  ],
  sources: {},
  version: 8,
};

/** A tile specification in hand, of one line layer over a source the spec answers. */
const specification: TileSpecification = {
  sources: [
    {
      id: "probe-source",
      layers: [
        {
          id: "probe-line",
          key: "lines",
          layout: null,
          paint: null,
          source: "probe-source",
          source_layer: "itinerary_lines",
          type: "line",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
      tiles: [`${HARNESS_URL}tiles/probe/{z}/{x}/{y}`],
      type: "vector",
      zoom_max: 14,
      zoom_min: 0,
    },
  ],
};

/** What the page records of the two calls, which the spec reads back in a later step. */
interface Outcome {
  first: string;
  second: string;
}

declare global {
  interface Window {
    slotOutcome: Outcome;
  }
}

/**
 * serve answers every request of the page. The style document is held until `release` is
 * called, and the read of the second itinerary's specification is never answered: that call is
 * withdrawn while its read is out.
 */
const serve = async (page: Page): Promise<{ release: () => void }> => {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route("**/styles/a.json", async (route) => {
    await held;
    await route.fulfill({ json: styleA });
  });
  await page.route("**/tiles/v1/tile-layers**", (route) =>
    route.fulfill({
      json: { data: { itineraries: null, overlays: [], terrains: [], zones: null } },
    }),
  );
  await page.route("**/tiles/probe/**", (route) => route.fulfill({ body: "", status: 204 }));
  await page.route("**/tiles/v1/itineraries/*/specification**", () => {});

  return { release };
};

test("a call superseded and given its slot back in one step, before the first style has loaded, draws once that style loads", async ({
  page,
}) => {
  const { release } = await serve(page);
  await openHarness(page, "map-swap");

  const during = await page.evaluate(async (held) => {
    const probe = window.swapProbe;
    probe.buildNow("/styles/a.json");
    const map = probe.map;
    if (map === undefined) {
      return null;
    }

    const outcome: Outcome = { first: "pending", second: "pending" };
    window.slotOutcome = outcome;
    void map.setItinerary(held).then(
      (value) => {
        outcome.first = `fulfilled ${JSON.stringify(value)}`;
      },
      (error: unknown) => {
        outcome.first = `rejected ${String(error)}`;
      },
    );
    // The first call reaches its wait on the style.
    for (let turn = 0; turn < 20; turn += 1) {
      await Promise.resolve();
    }

    const controller = new AbortController();
    void map.setItinerary("itin", { signal: controller.signal }).then(
      (value) => {
        outcome.second = `fulfilled ${JSON.stringify(value)}`;
      },
      (error: unknown) => {
        outcome.second = `rejected ${String(error)}`;
      },
    );
    // Withdrawn in the step it was made.
    controller.abort(new Error("the reader went back"));

    await new Promise((resolve) => setTimeout(resolve, 300));

    return { ...outcome, loaded: map.raw.isStyleLoaded() === true };
  }, specification);

  expect(during).toEqual({
    first: "pending",
    loaded: false,
    second: "rejected Error: the reader went back",
  });

  release();
  await page.waitForFunction(() => window.swapProbe.heard.includes("styleload"));
  await page.waitForFunction(() => window.slotOutcome.first !== "pending");

  const after = await page.evaluate(() => ({
    first: window.slotOutcome.first,
    heard: window.swapProbe.heard,
    layers: window.swapProbe.map?.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
  }));

  expect(after.first).toBe('fulfilled {"drawn":true}');
  expect(after.layers).toContain("probe-line");
  expect(after.heard.filter((entry) => entry.startsWith("error"))).toEqual([]);
});
