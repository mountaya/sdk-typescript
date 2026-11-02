import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The viewer's ready event, counted against a real map.
 *
 * A host page hears `ready` once the view it asked for has painted: on the cold load, and again
 * after each `mountaya:setItinerary`. It sizes its iframe and lifts its own placeholder from
 * that event, so two for one switch is a placeholder lifted on the wrong view, and none is a
 * placeholder that never lifts.
 *
 * What decides the count is when the map's renders land. A switch clears the active itinerary
 * before the next one's detail arrives, so the framing engine sees the base map alone for a
 * moment, and every wait it holds is settled by the same idle map. `embedFraming.test.ts` holds
 * the engine's rules over a client whose renders the test fires by hand; here the renders are
 * MapLibre's own, under the published `MountayaStudioViewer`, and the switch goes through
 * `studio.embed.setContent`, the tool a host's message is mapped to.
 */

/** The canvas every case here mounts at. The count does not depend on it. */
const canvas = { height: 480, width: 800 };

/** Each route's `[west, south, east, north]` extent, which a ready event reports as `bounds`. */
const extents = {
  compact: [6.8, 45.8, 6.95, 45.95],
  "east-west": [6.7, 45.9, 7.1, 45.92],
  "north-south": [6.86, 45.7, 6.88, 46.05],
  short: [6.865, 45.832, 6.869, 45.8335],
} as const;

/** The switches a case walks: every other route, then back to the one it opened on. */
const SWITCHES = ["north-south", "compact", "short", "east-west"] as const;

/** readyFor is the one event a settled view of an itinerary posts. */
const readyFor = (itineraryId: keyof typeof extents) => ({
  bounds: [...extents[itineraryId]],
  error: null,
  itineraryId,
  terrain: "topo",
});

/**
 * walkSwitches switches the mounted viewer through {@link SWITCHES} and returns the events each
 * switch added, once the map has gone quiet after it.
 */
const walkSwitches = async (
  page: Page,
  posted: number,
): Promise<Array<Awaited<ReturnType<Window["studioViewerHarness"]["readyEvents"]>>>> => {
  const added = [];
  let count = posted;

  for (const itineraryId of SWITCHES) {
    await page.evaluate((id) => window.studioViewerHarness.setItinerary(id), itineraryId);
    const events = await page.evaluate(
      (expected) => window.studioViewerHarness.settled(expected),
      count + 1,
    );

    added.push(events.slice(count));
    count = events.length;
  }

  return added;
};

test.describe("the viewer's ready event: one per settled view", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-viewer");
  });

  test("a fitted embed posts one ready event for the cold load and one per itinerary switch", async ({
    page,
  }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas,
      itineraryId: "east-west" as const,
    });
    const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));

    expect(cold).toEqual([readyFor("east-west")]);

    expect(await walkSwitches(page, cold.length)).toEqual(
      SWITCHES.map((itineraryId) => [readyFor(itineraryId)]),
    );
    expect(await page.evaluate(() => window.studioViewerHarness.refusedRequests())).toEqual([]);
  });

  test("an embed under an organization's zoom range posts one ready event per itinerary switch", async ({
    page,
  }) => {
    // A banner frames each route below the organization's zoom floor, so every framing lowers
    // the floor and every switch replaces it. The constraints move, and the count must not.
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: { height: 300, width: 1200 },
      itineraryId: "east-west" as const,
      zoomRange: { zoomMax: 14, zoomMin: 9 },
    });
    const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));

    expect(cold).toEqual([readyFor("east-west")]);
    expect(await walkSwitches(page, cold.length)).toEqual(
      SWITCHES.map((itineraryId) => [readyFor(itineraryId)]),
    );
  });

  test("an embed under a publisher's own view posts one ready event per itinerary switch", async ({
    page,
  }) => {
    // No fit runs under a publisher's `#view`, so nothing separates the base map's settle from
    // the itinerary's but the engine's own rule: after the first settle on a map, a switch
    // waits for its itinerary.
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas,
      itineraryId: "east-west" as const,
      publisherView: "10/45.91/6.9",
    });
    const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));

    // The cold load may settle on the base map before the itinerary's detail is active, and
    // then again on the itinerary, so it is held to its last event and not to a count.
    expect(cold.at(-1)).toEqual(readyFor("east-west"));
    expect(cold.length).toBeLessThanOrEqual(2);

    expect(await walkSwitches(page, cold.length)).toEqual(
      SWITCHES.map((itineraryId) => [readyFor(itineraryId)]),
    );
    expect(await page.evaluate(() => window.studioViewerHarness.refusedRequests())).toEqual([]);
  });

  test("a base-map embed switched to an itinerary that fails to load posts not_found", async ({
    page,
  }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas,
      itineraryId: null,
    });
    const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));

    expect(cold).toEqual([{ bounds: null, error: null, itineraryId: null, terrain: "topo" }]);

    // The host asks for an itinerary the API does not hold. The view was already settled on the
    // base map, and it is the base map again once the detail has failed: the host is owed that
    // second settle, since it is the only one that says the content never resolved.
    await page.evaluate(() => window.studioViewerHarness.setItinerary("missing"));
    const events = await page.evaluate(() => window.studioViewerHarness.settled(2));

    expect(events.slice(1)).toEqual([
      { bounds: null, error: "not_found", itineraryId: null, terrain: "topo" },
    ]);
    expect(await page.evaluate(() => window.studioViewerHarness.refusedRequests())).toEqual([]);
  });

  test("a base-map embed posts not_found for each failed switch, a switch back to a failure it has met included", async ({
    page,
  }) => {
    // The view is the base map before and after every one of these switches, and no itinerary
    // is ever active: nothing moves on the map to tell one switch from the next. The host is
    // owed an answer for each switch, the last of them for an itinerary whose failure the
    // viewer's cache already holds.
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas,
      itineraryId: null,
    });
    let posted = (await page.evaluate(() => window.studioViewerHarness.settled(1))).length;

    expect(posted).toBe(1);

    for (const itineraryId of ["missing", "missing-too", "missing"] as const) {
      await page.evaluate((id) => window.studioViewerHarness.setItinerary(id), itineraryId);
      const events = await page.evaluate(
        (expected) => window.studioViewerHarness.settled(expected),
        posted + 1,
      );

      expect(events.slice(posted), `switched to ${itineraryId}`).toEqual([
        { bounds: null, error: "not_found", itineraryId: null, terrain: "topo" },
      ]);
      posted = events.length;
    }

    expect(await page.evaluate(() => window.studioViewerHarness.refusedRequests())).toEqual([]);
  });
});
