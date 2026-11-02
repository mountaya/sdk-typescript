import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The viewer's pan lock, against the renderer that enforces it.
 *
 * An embed frames its itinerary and then locks the camera to the route's surroundings, and
 * MapLibre enforces a lock its own way: it keeps the whole canvas inside it, and zooms IN while
 * the lock is narrower than the canvas. So a lock sized from the route and the fit's padding,
 * which covers the canvas only along the axis the fit ran out of room on, makes the renderer
 * zoom the framed route in past its framing along the other. The viewer sizes the lock from the
 * view the embed opens on, and nothing short of a real map can say that the size is enough: every
 * suite beside the viewer replaces the map, and a double applies no lock at all.
 *
 * Each case mounts the published `MountayaStudioViewer` cold, at a canvas size, and compares the
 * camera the map settled on with the camera it is owed: the one the fit lands on when nothing
 * constrains it, the one a publisher's own `#view` states, or the one it held before its frame
 * was resized.
 */

/**
 * How far a settled zoom may sit from the zoom its fit lands on and still be the same camera.
 * The two are computed from one extent by one renderer, so they differ by rounding alone; a
 * lock that clamps the framing moves the zoom by tenths.
 */
const ZOOM_TOLERANCE = 1e-6;

/** How far a settled centre may sit from the fit's, in degrees, for the same reason. */
const CENTER_TOLERANCE = 1e-6;

/** The canvases an embed is given: a landscape frame, a portrait one, a banner and a phone. */
const CANVASES = [
  { height: 480, width: 800 },
  { height: 800, width: 480 },
  { height: 300, width: 1200 },
  { height: 640, width: 360 },
];

/** The routes, by the shape of their extent. `short` fits at the fit's zoom ceiling. */
const ROUTES = ["east-west", "north-south", "compact", "short"] as const;

/** The frame a resize case opens in, small enough that the grown one outruns its lock's margin. */
const smallCanvas = { height: 300, width: 480 };

/** The frame a resize case grows to. */
const grownCanvas = { height: 900, width: 1400 };

/**
 * The embeds a resize case runs for, as what each mounts beside its canvas: one a fit frames,
 * and one a publisher's own `#view` frames, which no fit ever puts right.
 */
const FRAMINGS = [
  { mount: { itineraryId: "compact" }, name: "a fitted embed", publisherZoom: null },
  {
    mount: { itineraryId: "east-west", publisherView: "10/45.91/6.9" },
    name: "a publisher's view",
    publisherZoom: 10,
  },
] as const;

/**
 * How long into a cold load a frame is resized, in milliseconds: while the map's first frame is
 * pending, and at later moments of the load.
 */
const COLD_LOAD_WAITS_MS = [0, 30, 120, 400];

/** How long the API holds the itinerary's detail in a cold load that outlasts every resize. */
const COLD_LOAD_HOLD_MS = 700;

/**
 * How long the API holds the itinerary's detail in the case that resizes under a fit on its way.
 * A map that has been idle that long takes a few hundred milliseconds to paint the itinerary it
 * is then handed, which is the window the resizes need.
 */
const PENDING_FIT_HOLD_MS = 400;

/**
 * How long after its framing fit is asked for a frame starts to resize, in milliseconds: while
 * the fit is on its way, as it paints, and once the view has settled.
 */
const RESIZE_INTO_FIT_WAITS_MS = [0, 50, 100, 150, 200, 250, 300, 350, 400];

/**
 * How many steps an animated resize takes, a frame apart: one, and a burst long enough for the
 * fit to paint between two of its steps.
 */
const RESIZE_STEPS = [1, 12];

/** The frames an animated resize ends on, by what it does to the frame's shape. */
const RESIZE_TARGETS = [
  { name: "grown in proportion", to: grownCanvas },
  { name: "turned on its side", to: { height: 900, width: 300 } },
] as const;

/**
 * How far a view's edge may sit past its pan lock's and still be inside it, in degrees: the two
 * are computed by one renderer, so only rounding separates an edge on the lock from one inside.
 */
const LOCK_TOLERANCE = 1e-6;

/** stepsTo is the sizes a frame passes through from {@link smallCanvas} to `to`, in `count` steps. */
const stepsTo = (
  to: { height: number; width: number },
  count: number,
): Array<{ height: number; width: number }> =>
  Array.from({ length: count }, (_, index) => ({
    height: Math.round(
      smallCanvas.height + ((to.height - smallCanvas.height) * (index + 1)) / count,
    ),
    width: Math.round(smallCanvas.width + ((to.width - smallCanvas.width) * (index + 1)) / count),
  }));

/** stepsFrom is the sizes a frame passes through from `from` back to {@link smallCanvas}. */
const stepsFrom = (
  from: { height: number; width: number },
  count: number,
): Array<{ height: number; width: number }> => [
  ...stepsTo(from, count).reverse().slice(1),
  smallCanvas,
];

/**
 * The sizes a frame passes through, a frame apart, when it leaves the size it opened in and
 * returns to it: out and straight back, out and back as an animation, and eased back.
 */
const OUT_AND_BACK = [
  { name: "grown for one frame", steps: [grownCanvas, smallCanvas] },
  {
    name: "animated out and back",
    steps: [...stepsTo(grownCanvas, 6), ...stepsFrom(grownCanvas, 6)],
  },
  {
    name: "grown, then eased back",
    steps: [
      grownCanvas,
      { height: 600, width: 940 },
      { height: 400, width: 630 },
      { height: 320, width: 510 },
      { height: 304, width: 486 },
      smallCanvas,
    ],
  },
] as const;

/**
 * How long after its framing fit is asked for a frame leaves its size, in milliseconds: each one
 * lands while the fit is on its way.
 */
const OUT_AND_BACK_WAITS_MS = [0, 50, 100, 150];

/** How long the API holds the next itinerary's detail in a case that resizes during a switch. */
const DETAIL_HOLD_MS = 1500;

/** How long into that hold the frame is resized. */
const RESIZE_INTO_HOLD_MS = 300;

test.describe("the viewer's pan lock: an embed never zooms past the view it opens on", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-viewer");
  });

  for (const canvas of CANVASES) {
    test(`a ${canvas.width} by ${canvas.height} embed shows every route at the zoom its fit lands on`, async ({
      page,
    }) => {
      for (const itineraryId of ROUTES) {
        await page.evaluate((options) => window.studioViewerHarness.mount(options), {
          canvas,
          itineraryId,
        });
        const events = await page.evaluate(() => window.studioViewerHarness.settled(1));
        const report = await page.evaluate(
          (id) => window.studioViewerHarness.readCamera(id),
          itineraryId,
        );
        const where = `${itineraryId} in ${canvas.width} by ${canvas.height}`;

        // The controls. The view settled on this itinerary, the canvas is the size the case
        // names, and the map is under a lock: with any of these false, a camera that matches
        // its framing would say nothing about the lock.
        expect(
          events.map((event) => event.itineraryId),
          where,
        ).toEqual([itineraryId]);
        expect(report.canvas, where).toEqual(canvas);
        expect(report.maxBounds, where).not.toBeNull();
        expect(report.framing, where).not.toBeNull();

        const framing = report.framing ?? report.camera;

        // Never past the framing: a lock narrower than the canvas shows as a zoom above it.
        expect(report.camera.zoom, where).toBeLessThanOrEqual(framing.zoom + ZOOM_TOLERANCE);
        // And never short of it, with no zoom range to hold the camera back: the fit itself.
        expect(report.camera.zoom, where).toBeGreaterThanOrEqual(framing.zoom - ZOOM_TOLERANCE);
        expect(Math.abs(report.camera.center[0] - framing.center[0]), where).toBeLessThan(
          CENTER_TOLERANCE,
        );
        expect(Math.abs(report.camera.center[1] - framing.center[1]), where).toBeLessThan(
          CENTER_TOLERANCE,
        );
      }

      // The scene modelled every request the viewer made, so nothing above ran on a fallback.
      expect(await page.evaluate(() => window.studioViewerHarness.refusedRequests())).toEqual([]);
    });
  }

  test("an organization's zoom floor above the framing does not zoom the fit in", async ({
    page,
  }) => {
    // A banner frames the north-south route near zoom 8, under a floor of 9. The floor is
    // lowered to the framing, so the whole route is on screen where the organization's own
    // floor would cut its ends off.
    const canvas = { height: 300, width: 1200 };
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas,
      itineraryId: "north-south" as const,
      zoomRange: { zoomMax: 14, zoomMin: 9 },
    });
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const report = await page.evaluate(() => window.studioViewerHarness.readCamera("north-south"));

    expect(report.framing).not.toBeNull();
    const framing = report.framing ?? report.camera;

    // The control: the framing really is below the floor, or the case proves nothing.
    expect(framing.zoom).toBeLessThan(9);
    expect(Math.abs(report.camera.zoom - framing.zoom)).toBeLessThan(ZOOM_TOLERANCE);
  });

  test("a publisher's own view opens at the zoom the publisher set", async ({ page }) => {
    // Under a publisher's own `#view` the viewer runs no fit. A lock grown from the bare route
    // is narrower than a view framed from further out, and the renderer zooms that view in until
    // the canvas fits: a publisher who frames the east-west route at zoom 10 gets it near 10.9.
    // The lock holds the route and the view the map shows together.
    for (const canvas of [
      { height: 480, width: 800 },
      { height: 800, width: 480 },
    ]) {
      await page.evaluate((options) => window.studioViewerHarness.mount(options), {
        canvas,
        itineraryId: "east-west" as const,
        publisherView: "10/45.91/6.9",
      });
      await page.evaluate(() => window.studioViewerHarness.settled(1));
      const report = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));
      const where = `${canvas.width} by ${canvas.height}`;

      // The controls: the map is under a lock, and the lock holds the whole route.
      expect(report.canvas, where).toEqual(canvas);
      expect(report.maxBounds, where).not.toBeNull();
      const [west, , east] = report.maxBounds ?? [0, 0, 0, 0];
      expect(west, where).toBeLessThanOrEqual(6.7);
      expect(east, where).toBeGreaterThanOrEqual(7.1);

      expect(Math.abs(report.camera.zoom - 10), where).toBeLessThan(ZOOM_TOLERANCE);
      expect(Math.abs(report.camera.center[0] - 6.9), where).toBeLessThan(CENTER_TOLERANCE);
      expect(Math.abs(report.camera.center[1] - 45.91), where).toBeLessThan(CENTER_TOLERANCE);
    }
  });

  test("a publisher's own view keeps its zoom when the itinerary is switched", async ({ page }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: { height: 480, width: 800 },
      itineraryId: "east-west" as const,
      publisherView: "10/45.91/6.9",
    });
    // The cold load may settle on the base map before the itinerary is active, and then on the
    // itinerary, so the switch is waited for as one event more than the cold load posted.
    const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));

    await page.evaluate(() => window.studioViewerHarness.setItinerary("north-south"));
    const events = await page.evaluate(
      (expected) => window.studioViewerHarness.settled(expected),
      cold.length + 1,
    );
    const report = await page.evaluate(() => window.studioViewerHarness.readCamera("north-south"));

    // The control: the switch settled, on the itinerary asked for.
    expect(events.at(-1)?.itineraryId).toBe("north-south");
    expect(Math.abs(report.camera.zoom - 10)).toBeLessThan(ZOOM_TOLERANCE);
  });

  test("a canvas that grows after the framing keeps its zoom", async ({ page }) => {
    // The lock holds the view the framing shows on the canvas it was sized for. A frame that
    // grows past the lock's margin shows more ground than the lock holds, and the renderer zooms
    // in to fit the canvas back inside it: the lock is widened for the grown canvas before the
    // renderer resizes.
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: smallCanvas,
      itineraryId: "compact" as const,
    });
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const framed = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    await page.evaluate((canvas) => window.studioViewerHarness.resize(canvas), grownCanvas);
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const grown = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    // The control: the canvas did grow, so an unchanged zoom is a lock that let it.
    expect(grown.canvas).toEqual(grownCanvas);
    expect(Math.abs(grown.camera.zoom - framed.camera.zoom)).toBeLessThan(ZOOM_TOLERANCE);
    expect(Math.abs(grown.camera.center[0] - framed.camera.center[0])).toBeLessThan(
      CENTER_TOLERANCE,
    );
    expect(Math.abs(grown.camera.center[1] - framed.camera.center[1])).toBeLessThan(
      CENTER_TOLERANCE,
    );
  });

  for (const framing of FRAMINGS) {
    test(`${framing.name} that grows in two steps a frame apart keeps its zoom`, async ({
      page,
    }) => {
      // MapLibre's own resize observer is the one thing that resizes the map, and it holds back a
      // resize that lands within a moment of an earlier one until that moment ends. The viewer
      // widens its lock as each step lands and frames again only once the renderer reports the
      // resize it held back, measuring its canvas again then.
      const { itineraryId } = framing.mount;
      await page.evaluate((options) => window.studioViewerHarness.mount(options), {
        canvas: smallCanvas,
        ...framing.mount,
      });
      await page.evaluate(() => window.studioViewerHarness.settled(1));
      const framed = await page.evaluate(
        (id) => window.studioViewerHarness.readCamera(id),
        itineraryId,
      );

      await page.evaluate(
        (steps) => window.studioViewerHarness.resizeEachFrame(steps),
        [{ height: 310, width: 500 }, grownCanvas],
      );
      await page.evaluate(() => window.studioViewerHarness.settled(1));
      const grown = await page.evaluate(
        (id) => window.studioViewerHarness.readCamera(id),
        itineraryId,
      );

      // The control: the canvas did grow, so an unchanged zoom is a lock that let it.
      expect(grown.canvas).toEqual(grownCanvas);
      expect(Math.abs(grown.camera.zoom - framed.camera.zoom)).toBeLessThan(ZOOM_TOLERANCE);
    });

    test(`${framing.name} that grows while the next itinerary loads keeps its zoom through the load`, async ({
      page,
    }) => {
      // The outgoing framing's lock stands while the next itinerary loads, and it follows the
      // canvas for as long: under a publisher's view no fit comes after the load to put a
      // zoomed-in camera right.
      const { itineraryId } = framing.mount;
      await page.evaluate((options) => window.studioViewerHarness.mount(options), {
        canvas: smallCanvas,
        ...framing.mount,
      });
      const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));
      const framed = await page.evaluate(
        (id) => window.studioViewerHarness.readCamera(id),
        itineraryId,
      );

      const loading = await page.evaluate(
        async ({ canvas, hold, id, wait }) => {
          await window.studioViewerHarness.holdItineraryDetails(hold);
          await window.studioViewerHarness.setItinerary("north-south");
          await new Promise((resolve) => setTimeout(resolve, wait));
          await window.studioViewerHarness.resize(canvas);
          // A frame more, so the map's own resize has run, whichever path it took.
          await window.studioViewerHarness.resize(canvas);

          return {
            events: await window.studioViewerHarness.readyEvents(),
            report: await window.studioViewerHarness.readCamera(id),
          };
        },
        { canvas: grownCanvas, hold: DETAIL_HOLD_MS, id: itineraryId, wait: RESIZE_INTO_HOLD_MS },
      );

      // The controls: the canvas grew while the switch was still loading, under the lock the
      // outgoing framing left.
      expect(loading.events).toHaveLength(cold.length);
      expect(loading.report.canvas).toEqual(grownCanvas);
      expect(loading.report.maxBounds).not.toBeNull();
      expect(Math.abs(loading.report.camera.zoom - framed.camera.zoom)).toBeLessThan(
        ZOOM_TOLERANCE,
      );

      const events = await page.evaluate(
        (expected) => window.studioViewerHarness.settled(expected),
        cold.length + 1,
      );
      const switched = await page.evaluate(() =>
        window.studioViewerHarness.readCamera("north-south"),
      );

      // The switch settled, on the itinerary asked for: at the publisher's zoom, or on the fit
      // of the grown canvas.
      expect(events.at(-1)?.itineraryId).toBe("north-south");
      const owed = framing.publisherZoom ?? switched.framing?.zoom ?? Number.NaN;
      expect(Math.abs(switched.camera.zoom - owed)).toBeLessThan(ZOOM_TOLERANCE);
    });
  }

  test("a publisher's own view keeps its zoom when its frame grows during the cold load", async ({
    page,
  }) => {
    // The lock is applied as soon as the itinerary is active, before the view has painted, and
    // the map's first observation has a frame pending by then: a frame that grows in between is
    // read by the renderer first. With the detail held, the frame grows before there is a lock.
    for (const hold of [0, COLD_LOAD_HOLD_MS]) {
      for (const wait of COLD_LOAD_WAITS_MS) {
        await page.evaluate(
          async ({ canvas, grown, held, ms }) => {
            await window.studioViewerHarness.holdItineraryDetails(held);
            await window.studioViewerHarness.mount({
              canvas,
              itineraryId: "east-west",
              publisherView: "10/45.91/6.9",
            });
            await new Promise((resolve) => setTimeout(resolve, ms));
            await window.studioViewerHarness.resize(grown);
          },
          { canvas: smallCanvas, grown: grownCanvas, held: hold, ms: wait },
        );
        // A publisher's view settles on the base map while its itinerary loads, and on the
        // itinerary in its turn: two events when the detail is held, and at least one otherwise.
        const events = await page.evaluate(
          (expected) => window.studioViewerHarness.settled(expected),
          hold > 0 ? 2 : 1,
        );
        const report = await page.evaluate(() =>
          window.studioViewerHarness.readCamera("east-west"),
        );
        const where = `resized ${wait} ms into a cold load whose detail takes ${hold} ms`;

        // The controls: the view settled on the itinerary, on the grown canvas, under a lock.
        expect(events.at(-1)?.itineraryId, where).toBe("east-west");
        expect(report.canvas, where).toEqual(grownCanvas);
        expect(report.maxBounds, where).not.toBeNull();
        expect(Math.abs(report.camera.zoom - 10), where).toBeLessThan(ZOOM_TOLERANCE);
      }
    }
  });

  test("a fitted embed whose frame grows while its itinerary loads lands on the fit of the grown canvas", async ({
    page,
  }) => {
    // The fit reads the renderer's canvas, so it is asked for once the renderer has resized: a
    // fit asked for ahead of it frames the canvas as it was, two zoom levels out here. The
    // detail is held past every resize, so each one lands before the fit and none after the
    // settle, where the camera is the reader's to keep.
    await page.evaluate(
      (hold) => window.studioViewerHarness.holdItineraryDetails(hold),
      COLD_LOAD_HOLD_MS,
    );

    for (const wait of COLD_LOAD_WAITS_MS) {
      const posted = await page.evaluate(
        async ({ canvas, grown, ms }) => {
          await window.studioViewerHarness.mount({ canvas, itineraryId: "compact" });
          await new Promise((resolve) => setTimeout(resolve, ms));
          await window.studioViewerHarness.resize(grown);

          return (await window.studioViewerHarness.readyEvents()).length;
        },
        { canvas: smallCanvas, grown: grownCanvas, ms: wait },
      );
      await page.evaluate(() => window.studioViewerHarness.settled(1));
      const report = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));
      const where = `resized ${wait} ms into the cold load`;

      // The control: nothing had settled when the frame grew.
      expect(posted, where).toBe(0);
      expect(report.canvas, where).toEqual(grownCanvas);
      expect(report.framing, where).not.toBeNull();
      expect(
        Math.abs(report.camera.zoom - (report.framing?.zoom ?? Number.NaN)),
        where,
      ).toBeLessThan(ZOOM_TOLERANCE);
    }
  });

  test("a fitted embed resized twice before its view settles lands on the fit of the last canvas", async ({
    page,
  }) => {
    // MapLibre's own observer resizes the map at once, except within a moment of an earlier
    // resize, which it holds back until that moment ends. A fit asked for ahead of the held
    // resize frames the canvas the first step left, over a zoom level out here, and nothing asks
    // for it again. The detail is held so the fit is still on its way to its paint when the steps
    // land, and a frame passes between the steps so the second finds MapLibre still holding back.
    await page.evaluate(
      (hold) => window.studioViewerHarness.holdItineraryDetails(hold),
      PENDING_FIT_HOLD_MS,
    );
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: smallCanvas,
      itineraryId: "compact" as const,
    });

    const pending = await page.evaluate(
      async ({ grown }) => {
        const locked = await window.studioViewerHarness.panLocked();
        await window.studioViewerHarness.resizeEachFrame([
          { height: 310, width: 500 },
          null,
          grown,
        ]);

        return { locked, posted: (await window.studioViewerHarness.readyEvents()).length };
      },
      { grown: grownCanvas },
    );
    const events = await page.evaluate(() => window.studioViewerHarness.settled(1));
    const report = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    // The controls: the fit is asked for, and still unpainted, when the last step lands.
    expect(pending).toEqual({ locked: true, posted: 0 });
    // The fits the resizes replaced report nothing: the cold load is one ready event.
    expect(events.map((event) => event.itineraryId)).toEqual(["compact"]);
    expect(report.canvas).toEqual(grownCanvas);
    expect(report.framing).not.toBeNull();
    expect(Math.abs(report.camera.zoom - (report.framing?.zoom ?? Number.NaN))).toBeLessThan(
      ZOOM_TOLERANCE,
    );
  });

  for (const target of RESIZE_TARGETS) {
    for (const count of RESIZE_STEPS) {
      test(`a fitted embed ${target.name} in ${count} step(s) around its fit's paint settles on the fit of the last canvas`, async ({
        page,
      }) => {
        // A fit frames the canvas the renderer holds when it is asked for, and its paint is the
        // settle. A frame resized while that fit is on its way leaves the paint showing a canvas
        // that is gone: the lock is widened ahead of the renderer so the camera is not zoomed in
        // meanwhile, the paint settles nothing, and the fit is asked for again as the renderer
        // resizes. MapLibre holds a resize back by a moment after an earlier one and draws as it
        // resizes, between two animation frames, so a burst one animation frame apart reaches it as
        // several resizes: the paint of each is read in the animation frame after it, which the
        // next step has resized, and only the fit of the last canvas settles. The waits walk the
        // resize across the paint, so some land before it, some span it, and some come after the
        // view has settled, where the camera is the reader's to keep.
        await page.evaluate(
          (hold) => window.studioViewerHarness.holdItineraryDetails(hold),
          PENDING_FIT_HOLD_MS,
        );

        for (const wait of RESIZE_INTO_FIT_WAITS_MS) {
          await page.evaluate((options) => window.studioViewerHarness.mount(options), {
            canvas: smallCanvas,
            itineraryId: "compact" as const,
          });
          const resized = await page.evaluate(
            async ({ ms, sizes }) => {
              const locked = await window.studioViewerHarness.panLocked();
              // The fit of the canvas the embed opened in, read before the frame moves.
              const first = (await window.studioViewerHarness.readCamera("compact")).framing;
              await new Promise((resolve) => setTimeout(resolve, ms));
              const posted = await window.studioViewerHarness.resizeEachFrame(sizes);

              return { first, locked, settledFirst: posted > 0 };
            },
            { ms: wait, sizes: stepsTo(target.to, count) },
          );
          const events = await page.evaluate(() => window.studioViewerHarness.settled(1));
          const report = await page.evaluate(() =>
            window.studioViewerHarness.readCamera("compact"),
          );
          const where = `resized ${wait} ms after the fit was asked for (${
            resized.settledFirst ? "the view settled first" : "the fit was on its way"
          })`;

          // The controls: the fit was asked for before the frame moved, the canvas ended on the
          // size the case names, and the cold load is one ready event however it was resized.
          expect(resized.locked, where).toBe(true);
          expect(resized.first, where).not.toBeNull();
          expect(report.canvas, where).toEqual(target.to);
          expect(report.framing, where).not.toBeNull();
          expect(
            events.map((event) => event.itineraryId),
            where,
          ).toEqual(["compact"]);

          // The lock covers the last canvas: the ground the canvas shows lies inside it.
          expect(report.maxBounds, where).not.toBeNull();
          const [west, south, east, north] = report.maxBounds ?? [0, 0, 0, 0];
          expect(report.view[0], where).toBeGreaterThanOrEqual(west - LOCK_TOLERANCE);
          expect(report.view[1], where).toBeGreaterThanOrEqual(south - LOCK_TOLERANCE);
          expect(report.view[2], where).toBeLessThanOrEqual(east + LOCK_TOLERANCE);
          expect(report.view[3], where).toBeLessThanOrEqual(north + LOCK_TOLERANCE);

          // A view that settled before the viewer heard of the resize keeps its camera. Any
          // other settles on the fit of the last canvas, never on an earlier one.
          const owed = (resized.settledFirst ? resized.first : report.framing)?.zoom ?? Number.NaN;
          expect(Math.abs(report.camera.zoom - owed), where).toBeLessThan(ZOOM_TOLERANCE);
        }
      });
    }
  }

  for (const shape of OUT_AND_BACK) {
    test(`a fitted embed ${shape.name} while its fit is on its way settles on the fit of the canvas it ends on`, async ({
      page,
    }) => {
      // The frame ends on the size it opened in, which is the size the renderer last caught up
      // with, while the renderer may still hold a size in between. A fit asked for the moment
      // the canvas reads that size again frames the canvas in between, and nothing asks again.
      await page.evaluate(
        (hold) => window.studioViewerHarness.holdItineraryDetails(hold),
        PENDING_FIT_HOLD_MS,
      );

      let fitsOnTheirWay = 0;
      for (const wait of OUT_AND_BACK_WAITS_MS) {
        await page.evaluate((options) => window.studioViewerHarness.mount(options), {
          canvas: smallCanvas,
          itineraryId: "compact" as const,
        });
        const resized = await page.evaluate(
          async ({ ms, sizes }) => {
            const locked = await window.studioViewerHarness.panLocked();
            await new Promise((resolve) => setTimeout(resolve, ms));
            const posted = await window.studioViewerHarness.resizeEachFrame(sizes);

            return { locked, settledFirst: posted > 0 };
          },
          { ms: wait, sizes: shape.steps.map((step) => ({ ...step })) },
        );
        const events = await page.evaluate(() => window.studioViewerHarness.settled(1));
        const report = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));
        const where = `left its size ${wait} ms after the fit was asked for`;

        // The controls: the fit was asked for before the frame moved, the canvas ended on the
        // size it opened in, and the cold load is one ready event.
        expect(resized.locked, where).toBe(true);
        fitsOnTheirWay += resized.settledFirst ? 0 : 1;
        expect(report.canvas, where).toEqual(smallCanvas);
        expect(report.framing, where).not.toBeNull();
        expect(
          events.map((event) => event.itineraryId),
          where,
        ).toEqual(["compact"]);

        const owed = report.framing?.zoom ?? Number.NaN;
        expect(Math.abs(report.camera.zoom - owed), where).toBeLessThan(ZOOM_TOLERANCE);
      }

      // A view that settled before the frame moved keeps a camera that is right already, so the
      // case holds nothing unless a wait landed under a fit on its way.
      expect(fitsOnTheirWay).toBeGreaterThan(0);
    });
  }

  test("a publisher's own view shrunk, then grown past its first size, keeps its camera", async ({
    page,
  }) => {
    // The lock only grows: tightened for the smaller frame it would be narrower than the canvas
    // the renderer still held, and the camera would not come back when the frame grew again.
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: { height: 480, width: 800 },
      itineraryId: "east-west" as const,
      publisherView: "10/45.91/6.9",
    });
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const framed = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));

    for (const canvas of [{ height: 240, width: 400 }, grownCanvas]) {
      await page.evaluate((size) => window.studioViewerHarness.resize(size), canvas);
      await page.evaluate(() => window.studioViewerHarness.settled(1));
    }
    const after = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));

    expect(after.canvas).toEqual(grownCanvas);
    expect(Math.abs(after.camera.zoom - framed.camera.zoom)).toBeLessThan(ZOOM_TOLERANCE);
    expect(Math.abs(after.camera.center[0] - framed.camera.center[0])).toBeLessThan(
      CENTER_TOLERANCE,
    );
    expect(Math.abs(after.camera.center[1] - framed.camera.center[1])).toBeLessThan(
      CENTER_TOLERANCE,
    );
  });

  test("a fitted embed turned on its side after the settle keeps its camera", async ({ page }) => {
    // Wider one way and shorter the other: the lock has to cover both shapes at once, since the
    // renderer holds the first while the lock is sized for the second.
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: { height: 480, width: 800 },
      itineraryId: "compact" as const,
    });
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const framed = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    const turned = { height: 800, width: 480 };
    await page.evaluate((size) => window.studioViewerHarness.resize(size), turned);
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const after = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    expect(after.canvas).toEqual(turned);
    expect(Math.abs(after.camera.zoom - framed.camera.zoom)).toBeLessThan(ZOOM_TOLERANCE);
    expect(Math.abs(after.camera.center[0] - framed.camera.center[0])).toBeLessThan(
      CENTER_TOLERANCE,
    );
    expect(Math.abs(after.camera.center[1] - framed.camera.center[1])).toBeLessThan(
      CENTER_TOLERANCE,
    );
  });

  for (const framing of [
    ...FRAMINGS,
    {
      mount: { itineraryId: "east-west", zoomRange: { zoomMax: 14, zoomMin: 11 } },
      name: "a fitted embed under a zoom range",
    },
  ] as const) {
    test(`${framing.name} animated to a larger frame after the settle keeps its camera`, async ({
      page,
    }) => {
      // Every step of the animation reaches the lock ahead of the renderer, so none of them
      // zooms the camera in, and a settled view is neither fitted nor reported again.
      const { itineraryId } = framing.mount;
      await page.evaluate((options) => window.studioViewerHarness.mount(options), {
        canvas: smallCanvas,
        ...framing.mount,
      });
      await page.evaluate(() => window.studioViewerHarness.settled(1));
      const framed = await page.evaluate(
        (id) => window.studioViewerHarness.readCamera(id),
        itineraryId,
      );

      await page.evaluate(
        (steps) => window.studioViewerHarness.resizeEachFrame(steps),
        stepsTo(grownCanvas, 15),
      );
      const events = await page.evaluate(() => window.studioViewerHarness.settled(1));
      const after = await page.evaluate(
        (id) => window.studioViewerHarness.readCamera(id),
        itineraryId,
      );

      expect(after.canvas).toEqual(grownCanvas);
      expect(events.filter((event) => event.itineraryId === itineraryId)).toHaveLength(1);
      expect(Math.abs(after.camera.zoom - framed.camera.zoom)).toBeLessThan(ZOOM_TOLERANCE);
      expect(Math.abs(after.camera.center[0] - framed.camera.center[0])).toBeLessThan(
        CENTER_TOLERANCE,
      );
      expect(Math.abs(after.camera.center[1] - framed.camera.center[1])).toBeLessThan(
        CENTER_TOLERANCE,
      );
    });
  }

  test("a publisher's own view animated to a larger frame from the mount keeps its zoom", async ({
    page,
  }) => {
    // No fit reads the canvas under a publisher's view, so the lock is sized for the frame as
    // the page lays it out and nothing waits for the renderer: with the detail held the frame
    // is still growing when the itinerary is locked to.
    for (const hold of [0, 300]) {
      await page.evaluate(
        async ({ canvas, held, steps }) => {
          await window.studioViewerHarness.holdItineraryDetails(held);
          await window.studioViewerHarness.mount({
            canvas,
            itineraryId: "east-west",
            publisherView: "10/45.91/6.9",
          });
          await window.studioViewerHarness.resizeEachFrame(steps);
        },
        { canvas: smallCanvas, held: hold, steps: stepsTo(grownCanvas, 30) },
      );
      const events = await page.evaluate(
        (expected) => window.studioViewerHarness.settled(expected),
        hold > 0 ? 2 : 1,
      );
      const after = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));
      const where = `a detail that takes ${hold} ms`;

      expect(events.at(-1)?.itineraryId, where).toBe("east-west");
      expect(after.canvas, where).toEqual(grownCanvas);
      expect(Math.abs(after.camera.zoom - 10), where).toBeLessThan(ZOOM_TOLERANCE);
    }
  });

  test("a publisher's own view whose next itinerary fails to load, resized meanwhile, is the base map under no pan lock", async ({
    page,
  }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: smallCanvas,
      itineraryId: "east-west" as const,
      publisherView: "10/45.91/6.9",
    });
    const cold = await page.evaluate(() => window.studioViewerHarness.settled(1));

    await page.evaluate(async (canvas) => {
      await window.studioViewerHarness.setItinerary("missing");
      await window.studioViewerHarness.resize(canvas);
    }, grownCanvas);
    const events = await page.evaluate(
      (expected) => window.studioViewerHarness.settled(expected),
      cold.length + 1,
    );
    const after = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));

    // The switch is reported once, as a failure, and the lock the route left is released under
    // a camera the resize did not move.
    expect(events.slice(cold.length)).toEqual([
      { bounds: null, error: "not_found", itineraryId: null, terrain: "topo" },
    ]);
    expect(after.canvas).toEqual(grownCanvas);
    expect(after.maxBounds).toBeNull();
    expect(Math.abs(after.camera.zoom - 10)).toBeLessThan(ZOOM_TOLERANCE);
  });

  test("an embed whose next itinerary fails to load is the base map alone, under no pan lock", async ({
    page,
  }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: { height: 480, width: 800 },
      itineraryId: "east-west" as const,
    });
    await page.evaluate(() => window.studioViewerHarness.settled(1));
    const locked = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));

    // The control: the route's lock is on the map, or its absence below says nothing.
    expect(locked.maxBounds).not.toBeNull();

    await page.evaluate(() => window.studioViewerHarness.setItinerary("missing"));
    const events = await page.evaluate(() => window.studioViewerHarness.settled(2));
    const released = await page.evaluate(() => window.studioViewerHarness.readCamera("east-west"));

    // No route is left to hold the camera to, so a reader is not kept beside the one before.
    expect(events.at(-1)).toMatchObject({ error: "not_found", itineraryId: null });
    expect(released.maxBounds).toBeNull();
  });
});
