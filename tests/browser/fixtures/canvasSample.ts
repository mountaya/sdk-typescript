/**
 * Reading one pixel off a real GL canvas, once, for every harness that needs to.
 *
 * It is the single assertion no other gate in this repository can make. A layer present in the
 * style, a source holding features, a filter that accepted an expression: every one of those
 * is true of a map that draws nothing, which is the defect class these harnesses exist for.
 * MapLibre logs and continues rather than throwing, so "it rendered" is only ever provable by
 * something appearing on the canvas.
 *
 * It lives beside `testMap.ts` rather than inside a harness because the timing rule below is
 * the hard part, and a second copy is a second chance to get it wrong in a way that reports the
 * opposite of the truth.
 */

import type { TestMap } from "./testMap";

/** The map handle, taken from the construction seam so no harness names the renderer. */
type HarnessMap = TestMap["map"];

/**
 * PaintSample is one sampled canvas pixel: its RGBA tuple and whether it is non-blank (a set
 * colour channel with non-zero alpha). It crosses to a spec as plain data, so every harness's
 * own report type is structurally this.
 */
export interface PaintSample {
  painted: boolean;
  pixel: [number, number, number, number];
}

/**
 * centerPoint is the canvas centre in CSS pixels, the coordinate space queryRenderedFeatures
 * reads. A pixel sample reads the same point in DEVICE pixels, since `canvas.width` carries the
 * device pixel ratio, so the two coordinates are not interchangeable.
 */
export const centerPoint = (map: HarnessMap): [number, number] => {
  const glCanvas = map.getCanvas();

  return [glCanvas.clientWidth / 2, glCanvas.clientHeight / 2];
};

/**
 * samplePixel reads one pixel at the given device coordinate through a 2D snapshot of the GL
 * canvas.
 *
 * Only ever call this from inside a render window: the map is built without
 * preserveDrawingBuffer, exactly as the studio ships it, so the read is valid only between the
 * frame's draw and the browser's present step. {@link onNextRender} opens that window, and
 * every caller goes through it.
 */
const samplePixel = (map: HarnessMap, x: number, y: number): PaintSample => {
  const glCanvas = map.getCanvas();
  const snapshot = document.createElement("canvas");
  snapshot.width = glCanvas.width;
  snapshot.height = glCanvas.height;

  const context = snapshot.getContext("2d");
  if (!context) {
    return { painted: false, pixel: [0, 0, 0, 0] };
  }

  context.drawImage(glCanvas, 0, 0);
  const { data } = context.getImageData(x, y, 1, 1);
  // The 1x1 read is always in bounds, so these defaults satisfy the strict index check and
  // never run.
  const pixel: [number, number, number, number] = [
    data[0] ?? 0,
    data[1] ?? 0,
    data[2] ?? 0,
    data[3] ?? 0,
  ];

  return { painted: pixel[3] > 0 && (pixel[0] > 0 || pixel[1] > 0 || pixel[2] > 0), pixel };
};

/** How long to wait for the map to draw a frame before a sample gives up. */
const RENDER_SAMPLE_TIMEOUT_MS = 5_000;

/**
 * onNextRender asks for a frame and runs `read` from INSIDE that frame's render event, which is
 * how {@link sampleCenterOnRender} and {@link sampleCoverageOnRender} read the canvas.
 *
 * The GL back buffer holds a frame only between the draw and the browser's present step, and a
 * read taken outside that window returns whatever the buffer happens to hold. Both failure
 * modes show on these harnesses: blank (all zeroes) once the map goes quiet, and a STALE
 * earlier frame while it is still drawing. The stale read is the expensive one: a survival
 * check reads "the fixture did not paint" over a map that paints it correctly a quarter of a
 * second later.
 *
 * `render` fires synchronously after the frame's painter run, the same window the SDK's own
 * video recorder reads its frames in. This is that rule applied to a pixel read.
 *
 * Resolves `blank` rather than rejecting if no frame arrives, so a map that stopped rendering is
 * reported by the caller's assertion, with its sample, instead of by a spec timeout that names
 * nothing.
 */
const onNextRender = <T>(map: HarnessMap, read: () => T, blank: T): Promise<T> =>
  new Promise((resolve) => {
    const onRender = (): void => {
      clearTimeout(timer);
      map.off("render", onRender);
      resolve(read());
    };

    const timer = setTimeout(() => {
      map.off("render", onRender);
      resolve(blank);
    }, RENDER_SAMPLE_TIMEOUT_MS);

    map.on("render", onRender);
    map.triggerRepaint();
  });

export const sampleCenterOnRender = (map: HarnessMap): Promise<PaintSample> =>
  onNextRender(
    map,
    () => {
      const glCanvas = map.getCanvas();

      return samplePixel(map, Math.floor(glCanvas.width / 2), Math.floor(glCanvas.height / 2));
    },
    { painted: false, pixel: [0, 0, 0, 0] },
  );

/**
 * CoverageSample is how much of a frame is NOT one given colour.
 *
 * A count rather than a coordinate, because the primitive it exists for has no fixed one. A
 * rectangle outline never crosses the centre of its own bounding box, and a dashed one is
 * present-or-absent at any single point along it, so a centre read reports "nothing drew" for
 * a rectangle that drew perfectly, and a read moved onto the edge reports it at the mercy of
 * which dash the sample landed between.
 */
interface CoverageSample {
  differing: number;
}

/**
 * sampleCoverageOnRender counts the pixels in one frame that are not the given colour.
 *
 * The render-window rule {@link onNextRender} states applies in full: the read is valid only
 * between the frame's draw and the browser's present step, so it happens inside the `render`
 * event and nowhere else.
 *
 * Use it where WHETHER something drew is the question and WHERE is not answerable (a dashed
 * outline, a scatter of markers). Where a primitive has a position the scene puts under the
 * centre, prefer the centre read: it says the thing drew AND that it drew in the right place,
 * and this one cannot tell a rectangle from a smear.
 */
export const sampleCoverageOnRender = (
  map: HarnessMap,
  unlike: readonly [number, number, number, number],
): Promise<CoverageSample> =>
  onNextRender(
    map,
    () => {
      const glCanvas = map.getCanvas();
      const snapshot = document.createElement("canvas");
      snapshot.width = glCanvas.width;
      snapshot.height = glCanvas.height;

      const context = snapshot.getContext("2d");
      if (!context) {
        return { differing: 0 };
      }

      context.drawImage(glCanvas, 0, 0);
      const { data } = context.getImageData(0, 0, snapshot.width, snapshot.height);

      let differing = 0;
      for (let offset = 0; offset < data.length; offset += 4) {
        if (
          data[offset] !== unlike[0] ||
          data[offset + 1] !== unlike[1] ||
          data[offset + 2] !== unlike[2] ||
          data[offset + 3] !== unlike[3]
        ) {
          differing += 1;
        }
      }

      return { differing };
    },
    { differing: 0 },
  );
