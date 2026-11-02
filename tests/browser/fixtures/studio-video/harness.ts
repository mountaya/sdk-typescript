import type { StyleSpecification } from "maplibre-gl";

import { createCanvasFrameCapture, profileOverlayDesigns } from "@mountaya/elements/video";

import "@mountaya/elements/styles.css";

import { createTestMap, type TestMap } from "../testMap";
import type {
  FrameReadingReport,
  MovedFrameReport,
  PillReport,
  Rgba,
  StudioVideoHarness,
} from "./window";

/**
 * The harness mounts a map the way the video recorder needs one and drives the published frame
 * capture against a real WebGL back buffer.
 *
 * `videoFrames.ts` calls itself "the single GL-touching seam in the recording pipeline", and it
 * is the one part of that pipeline a unit test substitutes rather than exercises: everything
 * above it takes a `FrameCapture` and a fake satisfies it. What the fake cannot answer is the
 * two things the seam exists for: whether the back buffer still holds a frame when it is read,
 * and which way up `gl.readPixels` handed the rows over. Both are the browser's behaviour, and
 * both fail silently: a black video with correct metadata, or a correct video upside down.
 *
 * Two maps, not one. The preserved-buffer flag is the subject of half the suite, so a scene
 * where every map carries it can never produce the reading that proves the recorder's guard is
 * load-bearing.
 *
 * The scene is split across the equator into two colours (blue everywhere, red over the north)
 * because a uniform one cannot tell a correct frame from the same frame upside down. The spec
 * names the two colours; the style below is where they come from.
 */

/** The canvas the harness mounts into, sized so a capture has rows to compare. */
const CAPTURE_WIDTH = 320;
const CAPTURE_HEIGHT = 240;

/** How long to wait for a frame before a capture gives up and reports what it found. */
const FRAME_TIMEOUT_MS = 5_000;

/** How many pixels beside a chip its antialiased edge may reach. */
const CHIP_EDGE_PX = 3;

/** How much more opaque than the panel a pixel of the pill's text is, at least. */
const TEXT_ALPHA_MARGIN = 12;

/** The alpha of a pixel nothing shows through. */
const OPAQUE = 255;

/** The frame the minimal pill is drawn in: landscape, at one and a half times the reference. */
const pillFrame = { height: 1080, width: 1920 };

/**
 * A sample on a categorised climb, so the pill draws all it can hold: the slope chip at its
 * head, the distance left with its tracked label, and the climb badge at its tail.
 */
const climbingSample = {
  ascentM: 420,
  climbAvgGradePercent: 7.2,
  climbCategory: "2" as const,
  climbEndKm: 18,
  distanceKm: 12.3,
  elevation: 1_840,
  progress: 0.3,
  segmentName: null,
  slopeDeg: 6,
  speed: null,
  surface: null,
  waytype: null,
};

/** A curve that states the itinerary's length, so the pill reads the distance left. */
const pillCurve = {
  hasMultipleSegments: false,
  highPointX: null,
  maxElevation: 2_400,
  minElevation: 1_200,
  points: [],
  totalAscentM: 1_200,
  totalKm: 42,
};

/**
 * A scene split across the equator: a blue background with a red polygon over the north.
 *
 * Inline rather than tiled, for the reason every harness here gives (no tile network), and
 * split rather than uniform because a uniform scene cannot tell a flipped frame from a correct
 * one, which is half of what this harness is for.
 */
const splitStyle = (): StyleSpecification => ({
  layers: [
    { id: "bg", paint: { "background-color": "rgb(0, 0, 255)" }, type: "background" },
    { id: "north", paint: { "fill-color": "rgb(255, 0, 0)" }, source: "north", type: "fill" },
  ],
  sources: {
    north: {
      data: {
        geometry: {
          coordinates: [
            [
              [-179, 1],
              [179, 1],
              [179, 85],
              [-179, 85],
              [-179, 1],
            ],
          ],
          type: "Polygon",
        },
        properties: {},
        type: "Feature",
      },
      type: "geojson",
    },
  },
  version: 8,
});

/** nextFrame resolves on the next animation frame. */
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

/** settle lets a few frames pass so a scene change has reached the back buffer. */
const settle = async (): Promise<void> => {
  await nextFrame();
  await nextFrame();
  await nextFrame();
};

/** The RGBA at one pixel of a top-down row-major buffer. */
const pixelAt = (buffer: Uint8Array, offset: number): Rgba => [
  buffer[offset] ?? 0,
  buffer[offset + 1] ?? 0,
  buffer[offset + 2] ?? 0,
  buffer[offset + 3] ?? 0,
];

/** What one capture answers: the buffer, and whether a frame arrived to be read into it. */
interface FrameRead {
  readonly buffer: Uint8Array;
  readonly read: boolean;
}

/**
 * captureOnRender reads the back buffer from INSIDE a frame's render event.
 *
 * The same window rule the pixel harnesses state: a read taken outside it returns whatever the
 * buffer happens to hold, which on a map without `preserveDrawingBuffer` is nothing. Reading
 * here is what makes the preserved and unpreserved cases differ by the flag alone rather than
 * by when the read happened.
 */
const captureOnRender = (map: TestMap["map"], inRenderWindow: boolean): Promise<FrameRead> => {
  const canvas = map.getCanvas();
  const capture = createCanvasFrameCapture(canvas);
  const out = new Uint8Array(canvas.width * canvas.height * 4);

  return new Promise((resolve) => {
    const read = (): void => {
      capture.capture(out, canvas.width, canvas.height);
      resolve({ buffer: out, read: true });
    };

    const onRender = (): void => {
      clearTimeout(timer);
      map.off("render", onRender);

      if (inRenderWindow) {
        read();

        return;
      }

      // Deliberately outside the window: a task after the frame's render, which is where the
      // browser's present step has already cleared a buffer that was not preserved.
      setTimeout(read, 0);
    };

    // A frame that never arrives answers the buffer as it was allocated, every byte zero, which
    // is also what a read after the present step holds: `read` is what tells the two apart.
    const timer = setTimeout(() => {
      map.off("render", onRender);
      resolve({ buffer: out, read: false });
    }, FRAME_TIMEOUT_MS);

    map.on("render", onRender);
    map.triggerRepaint();
  });
};

/**
 * Whether every pixel of an RGBA buffer is black, alpha aside: the signature of a back buffer
 * that captured nothing, which a map built without `preserveDrawingBuffer` hands the capture.
 */
const isBufferAllBlack = (buffer: Uint8Array): boolean => {
  for (let index = 0; index < buffer.length; index += 4) {
    if (buffer[index] !== 0 || buffer[index + 1] !== 0 || buffer[index + 2] !== 0) {
      return false;
    }
  }

  return true;
};

/** readingOf turns a captured buffer into the handful of numbers a spec compares. */
const readingOf = (
  map: TestMap["map"],
  { buffer, read }: FrameRead,
  heldInWindow: boolean,
): FrameReadingReport => {
  const canvas = map.getCanvas();
  const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");

  return {
    allBlack: isBufferAllBlack(buffer),
    frameRead: read,
    heldInWindow,
    // The middle of the first row and the middle of the last, so neither reading lands on a
    // corner where a projection edge or an antimeridian seam could explain the colour.
    firstRow: pixelAt(buffer, Math.floor(canvas.width / 2) * 4),
    lastRow: pixelAt(
      buffer,
      (canvas.height - 1) * canvas.width * 4 + Math.floor(canvas.width / 2) * 4,
    ),
    preserved: context?.getContextAttributes()?.preserveDrawingBuffer === true,
  };
};

class StudioVideoHarnessImpl implements StudioVideoHarness {
  private preserved: TestMap | null = null;
  private unpreserved: TestMap | null = null;

  async init(): Promise<void> {
    if (this.preserved && this.unpreserved) {
      return;
    }

    this.preserved = await createTestMap(this.container("preserved"), splitStyle(), {
      preserveDrawingBuffer: true,
    });
    this.unpreserved = await createTestMap(this.container("unpreserved"), splitStyle());

    for (const scene of [this.preserved, this.unpreserved]) {
      scene.map.jumpTo({ bearing: 0, center: [0, 0], pitch: 0, zoom: 0 });
      // Idle, not a frame count. The split scene's northern half is a GeoJSON source, and a
      // source that has not finished tiling paints nothing, which is a uniformly blue frame
      // that reads exactly like a correct capture of the wrong half. This scene is fully
      // offline, so idle is a moment it genuinely reaches.
      await scene.client.waitForRender();
    }

    await settle();
  }

  async provePreservedCapture(): Promise<FrameReadingReport> {
    const { map } = this.require("preserved");
    const frame = await captureOnRender(map, true);

    return readingOf(map, frame, frame.read && !isBufferAllBlack(frame.buffer));
  }

  async proveUnpreservedCapture(): Promise<FrameReadingReport> {
    const { map } = this.require("unpreserved");
    // The control, on the same map: inside the render window its buffer holds the scene, so a
    // black read after the frame is the present step's doing and no capture that read nothing.
    const control = await captureOnRender(map, true);

    return readingOf(
      map,
      await captureOnRender(map, false),
      control.read && !isBufferAllBlack(control.buffer),
    );
  }

  async proveCaptureFollowsCamera(): Promise<MovedFrameReport> {
    const { map } = this.require("preserved");

    // Over the red half, then over the blue one. The centre pixel is the whole reading: a
    // capture that returned a stale buffer answers with the first view twice.
    const { client } = this.require("preserved");

    map.jumpTo({ bearing: 0, center: [0, 40], pitch: 0, zoom: 3 });
    await client.waitForRender();
    const before = this.centrePixel(map, (await captureOnRender(map, true)).buffer);

    map.jumpTo({ bearing: 0, center: [0, -40], pitch: 0, zoom: 3 });
    await client.waitForRender();
    const after = this.centrePixel(map, (await captureOnRender(map, true)).buffer);

    return { after, before };
  }

  proveMinimalPill(language: string): Promise<PillReport> {
    const canvas = document.createElement("canvas");
    canvas.width = pillFrame.width;
    canvas.height = pillFrame.height;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("studioVideoHarness: the page gives a canvas no 2D context");
    }

    profileOverlayDesigns.minimal(context, climbingSample, pillCurve, pillFrame, {
      language,
      length: "metric",
      pace: "per-distance",
      slope: "percentage",
      temperature: "celsius",
    });

    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const alphaAt = (x: number, y: number): number => data[(y * canvas.width + x) * 4 + 3] ?? 0;

    // The pill is the one thing drawn, so the rows that hold a pixel are its height.
    const painted: number[] = [];
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        if (alphaAt(x, y) > 0) {
          painted.push(y);
          break;
        }
      }
    }
    const row = Math.round(((painted[0] ?? 0) + (painted.at(-1) ?? 0)) / 2);

    // On the pill's middle row: its two edges, and the two chips, the one thing on that row a
    // pill paints opaque over its translucent panel.
    const columns = Array.from({ length: canvas.width }, (_, x) => alphaAt(x, row));
    const left = columns.findIndex((alpha) => alpha > 0);
    const right = columns.findLastIndex((alpha) => alpha > 0);
    const firstChip = columns.indexOf(OPAQUE);
    const lastChip = columns.lastIndexOf(OPAQUE);

    // Each chip is one opaque run on that row, its own text included.
    let chipEnd = firstChip;
    while (columns[chipEnd + 1] === OPAQUE) {
      chipEnd += 1;
    }
    let badgeStart = lastChip;
    while (columns[badgeStart - 1] === OPAQUE) {
      badgeStart -= 1;
    }

    // Between the chips stand the distance and its label, over the panel alone. A column holds
    // text when a pixel of the rows the text is drawn in is more opaque than the panel, read
    // halfway through the leading padding, where the pill draws nothing else.
    const panelAlpha = columns[Math.round((left + firstChip) / 2)] ?? 0;
    const top = painted[0] ?? 0;
    const height = (painted.at(-1) ?? 0) - top;
    const holdsText = (x: number): boolean => {
      for (let y = Math.round(top + height * 0.2); y < top + height * 0.85; y += 1) {
        if (alphaAt(x, y) > panelAlpha + TEXT_ALPHA_MARGIN) {
          return true;
        }
      }

      return false;
    };
    // From past each chip's antialiased edge, which is more opaque than the panel too.
    let textStart = chipEnd + CHIP_EDGE_PX;
    while (textStart < badgeStart && !holdsText(textStart)) {
      textStart += 1;
    }
    let textEnd = badgeStart - CHIP_EDGE_PX;
    while (textEnd > chipEnd && !holdsText(textEnd)) {
      textEnd -= 1;
    }

    return Promise.resolve({
      gapAfterChip: textStart - chipEnd,
      gapBeforeBadge: badgeStart - textEnd,
      leadingPad: firstChip - left,
      trailingPad: right - lastChip,
      width: right - left + 1,
    });
  }

  /** centrePixel reads the middle of a top-down capture buffer. */
  private centrePixel(map: TestMap["map"], buffer: Uint8Array): Rgba {
    const canvas = map.getCanvas();
    const row = Math.floor(canvas.height / 2);

    return pixelAt(buffer, row * canvas.width * 4 + Math.floor(canvas.width / 2) * 4);
  }

  /** container mints a sized element for one of the two maps. */
  private container(name: string): HTMLElement {
    const element = document.createElement("div");
    element.id = `map-${name}`;
    element.style.height = `${CAPTURE_HEIGHT}px`;
    element.style.width = `${CAPTURE_WIDTH}px`;
    document.body.append(element);

    return element;
  }

  /** require hands back a mounted scene, or says which one was never built. */
  private require(which: "preserved" | "unpreserved"): TestMap {
    const scene = which === "preserved" ? this.preserved : this.unpreserved;
    if (!scene) {
      throw new Error(`studioVideoHarness: the ${which} map is not mounted; call init() first`);
    }

    return scene;
  }
}

window.studioVideoHarness = new StudioVideoHarnessImpl();
