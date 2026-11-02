import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The recording pipeline's one GL-touching seam, against a real GL back buffer.
 *
 * `videoFrames.ts` says of itself that it is "the single GL-touching seam in the recording
 * pipeline", injected "so the orchestration can be exercised without a real GL context", and
 * that is precisely what every test above it does. The recorder, the encoder, the progress
 * reporting and the cancellation are all driven against a fake `FrameCapture`, which answers
 * whatever the test decided. What the fake cannot answer is the two things the seam exists for,
 * and both of them are the browser's behaviour rather than this code's.
 *
 * The first is whether the back buffer still holds a frame when it is read. A map built without
 * `preserveDrawingBuffer` has its buffer cleared at the browser's present step, so a read taken
 * after it returns every byte zero: the read succeeds, the buffer is the right size, the
 * encoder is handed a perfectly valid sequence of frames, and the video is a black rectangle
 * with correct metadata. `recordPoses` refuses to start without the attribute for exactly this
 * reason, and the refusal is only worth anything if the failure it names is real.
 *
 * The second is which way up the rows arrived. `gl.readPixels` returns them bottom-up and a 2D
 * canvas expects them top-down, so the capture flips them in place, and a flip that did
 * nothing, or ran twice, produces a completely valid frame of the same scene upside down. No
 * uniform scene can tell those apart, so this one is split across the equator into two colours,
 * and no arithmetic over a fake can tell them apart either, because the fake decides the order.
 *
 * Two maps, built the same way apart from the flag, so the difference between the two readings
 * is the flag and not the moment the read happened.
 */

/** The scene's two halves: red over the northern hemisphere, blue everywhere else. */
const NORTH: [number, number, number, number] = [255, 0, 0, 255];
const SOUTH: [number, number, number, number] = [0, 0, 255, 255];

test.describe("frame capture: the recording pipeline's one GL-touching seam", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-video");
    await page.evaluate(() => window.studioVideoHarness.init());
  });

  test("a preserved back buffer reads the scene, the right way up", async ({ page }) => {
    const report = await page.evaluate(() => window.studioVideoHarness.provePreservedCapture());

    test.info().annotations.push({ description: JSON.stringify(report), type: "frame" });

    // The attribute the recorder refuses to start without, read the way the recorder reads it.
    expect(
      report.preserved,
      "the map reports no preserved drawing buffer, so the reading below is about a different map than the recorder would refuse",
    ).toBe(true);

    // It captured a frame at all. This is the diagnostic the recorder runs on its own first
    // frame, and it is the one failure that produces a complete, well-formed, entirely black
    // video with nothing raised anywhere.
    expect(report.frameRead, "no frame arrived to be captured").toBe(true);
    expect(report.allBlack, "the capture read a buffer with nothing in it").toBe(false);

    // And the rows arrived top-down. The scene's north is red and its south is blue, so a flip
    // that did nothing (or ran twice) swaps these two and is otherwise indistinguishable
    // from a correct frame.
    expect(report.firstRow, "the first captured row is not the top of the scene").toEqual(NORTH);
    expect(report.lastRow, "the last captured row is not the bottom of the scene").toEqual(SOUTH);
  });

  test("an unpreserved back buffer read after the frame is exactly the black the guard names", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioVideoHarness.proveUnpreservedCapture());

    test.info().annotations.push({ description: JSON.stringify(report), type: "frame" });

    // The same map minus the flag, so what follows is attributable to the flag alone.
    expect(
      report.preserved,
      "the map built without the flag reports it anyway, so this scene proves nothing about the guard",
    ).toBe(false);

    // The controls: a frame was read, and the same map held its scene inside the render window.
    // Without them a capture that read nothing answers the same black.
    expect(report.frameRead, "no frame arrived, so the buffer read is the one allocated").toBe(
      true,
    );
    expect(
      report.heldInWindow,
      "the map held nothing inside its render window either, so the black is no present step's",
    ).toBe(true);

    // Black, all the way through, which is what makes the recorder's refusal worth having.
    // Without this the guard is a branch nobody has seen taken, and the failure it describes
    // is a sentence in a docblock.
    expect(
      report.allBlack,
      `a buffer read after the present step held pixels: first row ${JSON.stringify(report.firstRow)}`,
    ).toBe(true);
  });

  test("a capture reads the frame the camera is on, not the one before it", async ({ page }) => {
    const report = await page.evaluate(() => window.studioVideoHarness.proveCaptureFollowsCamera());

    test.info().annotations.push({ description: JSON.stringify(report), type: "frame" });

    // Two poses over two halves of the scene. A capture that answered from a stale buffer
    // (the frame before the jump, or one cached copy reused) returns the same reading twice,
    // which is a recorder whose every output frame is its first.
    expect(report.before, "the first pose did not capture the northern half").toEqual(NORTH);
    expect(report.after, "the second pose captured the first pose's frame").toEqual(SOUTH);
  });
});
