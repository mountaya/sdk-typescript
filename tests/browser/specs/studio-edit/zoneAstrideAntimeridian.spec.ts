import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A zone astride the antimeridian, on a real canvas and under a real pointer.
 *
 * The ring is one continuous ring from 179.4 to 180.6, as the studio's builders answer a disc
 * centred by the line. TerraDraw holds a longitude from -180 to 180 alone, so the zone engine
 * writes the ring into it measured from a frame and the adapter adds the frame back on the way
 * to the map. `zoneEngine.test.ts` and `framedAdapter.test.ts` hold each half against the
 * library and a recording map. What only a renderer can say is that the two agree where a
 * person looks: the fill is on both sides of the line and nowhere else, and the corner east of
 * it is under the pointer that reaches for it.
 *
 * The camera sits east of the line for the gesture. The renderer keeps its centre within one
 * turn, so it reads that centre near -180 and the corner at 180.6 as -179.4: the pointer and
 * the ring are a whole turn apart as numbers, and the same place on the screen.
 */

test.describe("a zone astride the antimeridian", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("the seeded ring is drawn on both sides of the line, and a corner dragged east of it reads back past 180", async ({
    page,
  }) => {
    const armed = await page.evaluate(() => window.studioEditHarness.armZoneAstride());

    test.info().annotations.push({
      description: `background=${JSON.stringify(armed.backgroundPixel)} east=${JSON.stringify(armed.eastPixel)} west=${JSON.stringify(armed.westPixel)} share=${String(armed.paintedShare)}`,
      type: "zone-astride-paint",
    });

    // The fill is under the camera east of the line and west of it. A ring wrapped position by
    // position runs the long way round the planet and leaves both readings at the background.
    expect(armed.eastPixel, "east of the line the canvas shows no zone").not.toEqual(
      armed.backgroundPixel,
    );
    expect(armed.westPixel, "west of the line the canvas shows no zone").not.toEqual(
      armed.backgroundPixel,
    );
    // The drag is made back east of the line, on a frame that shows the ring again.
    expect(armed.eastAgainPixel, "back east of the line the canvas shows no zone").not.toEqual(
      armed.backgroundPixel,
    );
    // And it is the ring, not the rest of the world: it covers a small part of the frame.
    expect(armed.paintedShare).toBeGreaterThan(0);
    expect(armed.paintedShare, "the fill covers the frame beyond the ring").toBeLessThan(0.25);

    await page.mouse.move(armed.dragFrom[0], armed.dragFrom[1]);
    await page.mouse.down();
    await page.mouse.move(armed.dragTo[0], armed.dragTo[1], { steps: 8 });
    await page.mouse.up();

    const result = await page.evaluate(() => window.studioEditHarness.readZoneAstride());

    test.info().annotations.push({
      description: `ring=${JSON.stringify(result.ring)} settled=${String(result.settledByPointer)} target=${JSON.stringify(armed.dragToLngLat)}`,
      type: "zone-astride-drag",
    });

    // The pointer reached the corner the library holds, and the gesture closed as one step.
    expect(result.settledByPointer, "the drag settled no draft").toBeGreaterThan(0);
    expect(result.ring).toHaveLength(5);

    // The corner followed the pointer, to a longitude past 180.
    const [cornerLng = Number.NaN, cornerLat = Number.NaN] = result.ring[1] ?? [];
    expect(cornerLng).toBeGreaterThan(180.6);
    expect(cornerLng).toBeCloseTo(armed.dragToLngLat[0], 1);
    expect(cornerLat).toBeCloseTo(armed.dragToLngLat[1], 1);

    // The other corners stand where they were written, and the ring is continuous: every
    // longitude is the world longitude, none wrapped to the far side of the range.
    expect(result.ring[0]).toEqual([179.4, -17]);
    expect(result.ring[2]).toEqual([180.6, -16]);
    expect(result.ring[3]).toEqual([179.4, -16]);
    expect(result.ring[4]).toEqual([179.4, -17]);
    for (const [lng] of result.ring) {
      expect(lng).toBeGreaterThan(179);
      expect(lng).toBeLessThan(182);
    }

    expect(result.netLayerDelta, "layers leaked after the zone edit ended").toBe(0);
    expect(result.netSourceDelta, "sources leaked after the zone edit ended").toBe(0);
  });
});
