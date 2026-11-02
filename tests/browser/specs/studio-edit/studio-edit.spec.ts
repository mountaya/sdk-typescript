import type { EngineMode } from "../../fixtures/studio-edit/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Real-WebGL segment-edit specs. These mount the production MapLibreClient over an
 * offline scene (served by the studio-edit harness fixture) and drive its
 * segment-edit surface against a true GL context, the real terra-draw runtime, and
 * the real directions SDK, asserting the behaviours a Node fake cannot reach:
 *
 *   1. a directions edit mounts and tears down cleanly (the SDK renders the
 *      editable feature while editing and leaves no layer/source behind on end),
 *      AND a linestring edit does the same (parity);
 *   2. a seeded directions segment renders its routed line and draggable waypoints
 *      and recolours live;
 *   3. "add segment" places a first waypoint on a map click (the SDK's
 *      click-to-add);
 *   4. the dual-render exclusion filter drops the edited segment from a real
 *      itinerary line layer while editing and restores it on end, for both engines;
 *   5. an active edit survives a base-map switch (the engine attaches and seeds
 *      again) for both engines;
 *   6. the edit lock leaves map drag-pan enabled while editing (the engine owns
 *      pan, disabling it only while dragging a handle), for both engines.
 *
 * The harness publishes window.studioEditHarness; each spec awaits init() once through
 * the shared beforeEach, then drives one behaviour and asserts its readout. The
 * drag-reroute and click-route-insert are the SDK's own native interactions (a
 * headless synthetic drag/route-click cannot reliably hit the SDK's layer-scoped
 * handlers), so they are exercised at the engine unit level (directions.test.ts)
 * rather than asserted again here; this spec proves the SDK attaches and renders.
 */

// The two engines every parity behavior runs against.
const ENGINES: EngineMode[] = ["directions", "linestring"];

test.describe("studio segment edit: editing engines against real WebGL", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  for (const mode of ENGINES) {
    test(`a ${mode} segment edit mounts and tears down leaving the map clean`, async ({ page }) => {
      const report = await page.evaluate(
        (engineMode) => window.studioEditHarness.proveMountAndTeardown(engineMode),
        mode,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "mount-report" });

      // The engine rendered the editable feature while editing.
      expect(
        report.layersWhileEditing,
        "the engine rendered no layers while editing",
      ).toBeGreaterThan(0);
      expect(
        report.sourcesWhileEditing,
        "the engine rendered no sources while editing",
      ).toBeGreaterThan(0);

      // After endSegmentEdit, nothing the engine added is left behind.
      expect(report.layersAfterEnd, "engine layers leaked after the edit ended").toBe(0);
      expect(report.sourcesAfterEnd, "engine sources leaked after the edit ended").toBe(0);

      // The map's total shape returns to its pre-edit counts across the cycle.
      expect(report.netLayerDelta, "map layer count did not return to baseline").toBe(0);
      expect(report.netSourceDelta, "map source count did not return to baseline").toBe(0);
    });
  }

  test("a seeded directions segment renders its route + waypoints and recolors live", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveDirectionsRender());

    test.info().annotations.push({ description: JSON.stringify(report), type: "render-report" });

    // The SDK rendered the routed line (from the injected routeFn) and the
    // draggable waypoints: a segment edit shows its points and route.
    expect(report.routeLinePresent, "the directions routed line did not render").toBe(true);
    expect(report.waypointLayerPresent, "the directions waypoints did not render").toBe(true);

    // The routeline LAYER existing is not enough: the SDK creates it in init()
    // before any route resolves, so a routeFn returning null leaves the layer
    // empty and the user sees waypoints with no line between them. Asserting on
    // the feature count catches that: a routed segment must paint at least one
    // SELECTED routeline feature for the line to be visible.
    expect(
      report.routeLineFeatureCount,
      "the routed line layer is present but holds no features (the route never reached the SDK)",
    ).toBeGreaterThan(0);

    // setEditColor recolors the routed line live (the tile copy is hidden, so the
    // recolor must land on the SDK's own layer directly).
    expect(report.lineColorAfterRecolor, "the routed line did not recolor live").toBe("#e8590c");
  });

  test("add segment places a first waypoint on a map click", async ({ page }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveAddWaypointOnClick());

    test.info().annotations.push({ description: JSON.stringify(report), type: "add-report" });

    // A click on an empty directions edit adds the first waypoint and the draft
    // flows out.
    expect(report.viaCountAfterClick, "a map click did not add a waypoint").toBeGreaterThan(0);

    // And the teardown emits no draft of its own. `endSegmentEdit` destroys the directions
    // instance, which clears its waypoints, and a draft with none would read, to a host that
    // persists on every draft change, as the user clearing the segment. So the last draft a
    // subscriber holds is the last one the edit produced.
    expect(
      report.viaCountAfterEnd,
      "ending the edit emitted a draft of its own: a host reading the last draft sees the vias gone",
    ).toBe(report.viaCountAfterClick);
  });

  for (const mode of ENGINES) {
    test(`a ${mode} edit de-emphasises the segment's tile copy and restores it on end`, async ({
      page,
    }) => {
      const report = await page.evaluate(
        (engineMode) => window.studioEditHarness.proveEditEmphasis(engineMode),
        mode,
      );

      test.info().annotations.push({
        description: JSON.stringify(report),
        type: "edit-emphasis-report",
      });

      // While editing, a layer of its own draws the edited segment, singled out by id: the saved
      // copy stays visible, dashed, under the editable overlay drawn on top of it.
      expect(report.ghostWhileEditing, "the segment's tile copy was not de-emphasised").toBe(
        JSON.stringify({
          dasharray: [2, 2],
          filter: ["==", ["get", "segment_id"], "seg-1"],
          opacity: 0.75,
        }),
      );
      // The line's own dash is never written: a drawn line whose dash turns into a data
      // expression throws from the renderer's frames until its tiles are parsed again.
      expect(report.lineDasharrayWhileEditing).toBe("null");

      // Ending the edit takes that layer off.
      expect(report.ghostAfterEnd, "the tile copy was not restored after the edit").toBe(false);
    });

    test(`a ${mode} edit survives a base-map switch`, async ({ page }) => {
      // Neither engine draws its own scene (one delegates to terra-draw, the other to
      // `@maplibre/maplibre-gl-directions`), so survival is a PAIR: the client stops the
      // library before `setStyle` and starts it again after `style.load`. Both halves are
      // needed: `TerraDraw.start()` returns early once started (its `_enabled` flag is lowered
      // only by `stop()`), so without the stop the adapter that owns the sources and layers is
      // never registered again and the directions instance is rebuilt over layers the swap has
      // already taken. What comes back then is only what the client draws itself (the edit
      // direction arrows, whose own replay works), so the count settles at zero and the editable
      // feature is gone from a map that is otherwise fine.
      //
      // The probe waits for the swap to finish. `map.getStyle()` keeps answering with the
      // document being replaced until the new one is installed, so a count taken earlier is a
      // count of the layers the switch has not removed yet, and passes over a broken replay.
      const report = await page.evaluate(
        (engineMode) => window.studioEditHarness.proveStyleReplay(engineMode),
        mode,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "replay-report" });

      // After the style reload wiped every layer, the engine attached and seeded its feature
      // again onto the fresh style rather than vanishing.
      expect(
        report.layersAfterReload,
        "the engine did not re-render after a base-map switch",
      ).toBeGreaterThan(0);

      // Asserted rather than merely reported: with a scene on the map there is a positive
      // difference to read. A teardown reaching sources the switch removed is the same defect
      // arriving one call later, so a regression in the detach fails HERE rather than in a field
      // nobody reads.
      expect(
        report.teardownError,
        "ending the edit after the switch threw, so the replay left the library pointing at removed sources",
      ).toBeNull();
    });

    test(`a ${mode} edit leaves map drag-pan enabled while editing`, async ({ page }) => {
      const report = await page.evaluate(
        (engineMode) => window.studioEditHarness.proveEditLockLeavesPanEnabled(engineMode),
        mode,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "lock-report" });

      // The edit lock holds only the base-map-switch block, so drag-pan stays
      // enabled throughout: a drag over empty map pans while editing, and each
      // engine disables pan itself only while dragging a handle.
      expect(report.panWhileEditing, "drag-pan should stay enabled during the edit").toBe(true);
      expect(report.panAfterEnd, "drag-pan should stay enabled after the edit").toBe(true);
    });
  }

  test("an armed split pick locks the editing cross, hands the click over, and leaves nothing behind", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveSplitPick());

    test
      .info()
      .annotations.push({ description: JSON.stringify(report), type: "split-pick-report" });

    // A pick paints nothing of its own, so the cursor lock is the only thing on
    // screen that says the map is waiting for a click. Without it the studio looks
    // idle while it silently swallows the next press.
    expect(report.cursorWhileArmed, "the split pick did not lock the editing cross").not.toBeNull();
    expect(report.cursorWhileArmed).toContain("crosshair");

    // The pick's whole job: hand the clicked coordinate up, where it is projected
    // onto the segment and turned into a fraction. A null here is a gesture that
    // cannot resolve at all.
    expect(report.pickedLngLat, "the click was not captured by the pick").toEqual([6, 4]);

    // Torn down: the cursor is released and no layer or source was stranded. An
    // engine left attached keeps eating clicks the map should have handled.
    expect(report.cursorAfterEnd, "the cursor lock outlived the pick").toBeNull();
    expect(report.netLayerDelta, "the pick stranded a layer").toBe(0);
    expect(report.netSourceDelta, "the pick stranded a source").toBe(0);
  });

  for (const mode of ENGINES) {
    for (const side of ["start", "end"] as const) {
      test(`a ${mode} seam insert draws with only its ${side} pinned`, async ({ page }) => {
        const report = await page.evaluate(
          ([engineMode, pinnedSide]) =>
            window.studioEditHarness.provePinnedDraw(engineMode, pinnedSide),
          [mode, side] as const,
        );

        test
          .info()
          .annotations.push({ description: JSON.stringify(report), type: "pinned-report" });

        expect(report.layersWhileEditing, "the engine did not render the draw").toBeGreaterThan(0);

        // The chain fixes exactly one end of an inserted segment (the neighbour's
        // boundary), and the far end is the user's to place. Pinning both would
        // collapse the draw onto a single point with nothing to aim at, so the two
        // ends differing IS the posture under test.
        const pin = side === "start" ? report.firstVia : report.lastVia;
        const free = side === "start" ? report.lastVia : report.firstVia;

        expect(pin, "the pinned end is missing from the draft").toEqual(
          side === "start" ? [0, 0] : [10, 10],
        );
        expect(free, "the free end collapsed onto the pin").not.toEqual(pin);
      });

      test(`a ${mode} edit pinned at its ${side} opens on the pin over a seed that leaves it out`, async ({
        page,
      }) => {
        const report = await page.evaluate(
          ([engineMode, pinnedSide]) =>
            window.studioEditHarness.provePinnedOpening(engineMode, pinnedSide),
          [mode, side] as const,
        );

        expect(report.layersWhileEditing, "the engine did not render the edit").toBeGreaterThan(0);

        // The seed holds no via at the pin, so the drawn end is the pin only where the engine
        // reads `pinnedStart` or `pinnedEnd`.
        const pinned = side === "start" ? report.firstVia : report.lastVia;
        const free = side === "start" ? report.lastVia : report.firstVia;

        expect(pinned, "the drawn end is not the pin").toEqual(
          side === "start" ? [0, 0] : [10, 10],
        );

        // The directions engine moves the pinned via onto the pin and keeps the rest of the seed;
        // the freehand engine opens on the pin alone, as a chained append does.
        expect(free).toEqual(mode === "directions" ? [5, 5] : pinned);
      });
    }
  }
});
