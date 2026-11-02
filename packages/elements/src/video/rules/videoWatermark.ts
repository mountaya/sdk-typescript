import {
  VIDEO_FOCUS_MARKER_GLYPH_COLOR,
  WATERMARK_INSET_PX,
  WATERMARK_WIDTH_PX,
  watermarkScale,
} from "./videoConstants.js";
import { WATERMARK_URL } from "./watermarkMark.js";

/**
 * The watermark's intrinsic pixel size, the values the brand SVG declares on its
 * root element. Used as the fallback aspect when an image reports a zero natural
 * size (an older engine quirk with filtered SVGs), so the rasterized canvas keeps
 * the mark's proportions.
 */
const WATERMARK_INTRINSIC_WIDTH = 138;
const WATERMARK_INTRINSIC_HEIGHT = 58;

/**
 * loadWatermarkCanvas fetches the brand watermark SVG once and rasterizes it into
 * a canvas sized for an output whose short side is `shortSidePx`. Scaling at load
 * time (rather than inside every per-frame drawImage) keeps the per-frame
 * composite a one-to-one blit. It tolerates a missing or unloadable asset by
 * resolving to null (the recorder then skips the composite rather than failing
 * the whole run), and returns null if a 2D context cannot be obtained. It never
 * throws.
 *
 * @param shortSidePx The short side of the output frame, in pixels.
 * @param url The file the mark is read from. Defaults to {@link WATERMARK_URL}, the mark this
 * package holds. It is requested with `crossOrigin` set to `anonymous`, so a file on another
 * origin has to allow the page's origin or it does not load.
 */
export const loadWatermarkCanvas = async (
  shortSidePx: number,
  url: string = WATERMARK_URL,
): Promise<HTMLCanvasElement | null> => {
  try {
    const image = new Image();
    image.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("watermark load failed"));
      image.src = url;
    });

    const intrinsicWidth = image.naturalWidth > 0 ? image.naturalWidth : WATERMARK_INTRINSIC_WIDTH;
    const intrinsicHeight =
      image.naturalHeight > 0 ? image.naturalHeight : WATERMARK_INTRINSIC_HEIGHT;

    // The display width scales with the output short side so the mark reads at a
    // proportional size across resolutions; the height follows the intrinsic
    // aspect.
    const displayWidth = WATERMARK_WIDTH_PX * watermarkScale(shortSidePx, shortSidePx);
    const scale = displayWidth / intrinsicWidth;
    const width = Math.max(1, Math.round(intrinsicWidth * scale));
    const height = Math.max(1, Math.round(intrinsicHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) {
      return null;
    }

    context.drawImage(image, 0, 0, width, height);

    return canvas;
  } catch {
    return null;
  }
};

/**
 * loadFocusGlyphCanvas fetches the activity silhouette at `url` once and rasterizes it,
 * tinted VIDEO_FOCUS_MARKER_GLYPH_COLOR, into a square canvas of side `sizePx` that the
 * recorder blits centered on the moving dot each frame. Loading and tinting once (rather
 * than inside every per-frame drawImage) keeps the per-frame composite a one-to-one
 * blit, mirroring loadWatermarkCanvas. The silhouette is drawn "contain"-fit (the same
 * fit ActivityIcon's CSS mask uses) so a non-square glyph keeps its proportions, then a
 * `source-in` fill recolors the flat-black artwork to the glyph color: the canvas twin
 * of the live DOM marker's CSS mask and backgroundColor. It tolerates a missing or
 * unloadable asset by resolving to null (the recorder then draws the plain disc), and
 * returns null when a 2D context is unavailable. It never throws.
 */
export const loadFocusGlyphCanvas = async (
  url: string,
  sizePx: number,
): Promise<HTMLCanvasElement | null> => {
  try {
    const image = new Image();
    image.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("focus glyph load failed"));
      image.src = url;
    });

    const side = Math.max(1, Math.round(sizePx));
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) {
      return null;
    }

    // Contain-fit the silhouette in the square so a non-square glyph keeps its aspect,
    // matching the live DOM marker's maskSize: "contain". A zero natural size (an older
    // engine's SVG quirk) falls back to filling the square.
    const intrinsicWidth = image.naturalWidth > 0 ? image.naturalWidth : side;
    const intrinsicHeight = image.naturalHeight > 0 ? image.naturalHeight : side;
    const scale = Math.min(side / intrinsicWidth, side / intrinsicHeight);
    const drawWidth = intrinsicWidth * scale;
    const drawHeight = intrinsicHeight * scale;
    context.drawImage(
      image,
      (side - drawWidth) / 2,
      (side - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );

    // Tint the flat-black artwork to the glyph color: source-in keeps only the drawn
    // silhouette's alpha and paints it in the fill, the canvas twin of the badge's
    // mask and backgroundColor.
    context.globalCompositeOperation = "source-in";
    context.fillStyle = VIDEO_FOCUS_MARKER_GLYPH_COLOR;
    context.fillRect(0, 0, side, side);

    return canvas;
  } catch {
    return null;
  }
};

/**
 * compositeWatermark blits the pre-rasterized watermark onto a frame's 2D context
 * at a top-left inset scaled to the frame's short side, so the mark sits on a
 * proportional square margin across resolutions. A null watermark (a missing or
 * unloadable asset) is a no-op, so the recorder calls this unconditionally and
 * the composite simply skips when no mark loaded.
 */
export const compositeWatermark = (
  context: CanvasRenderingContext2D,
  watermark: HTMLCanvasElement | null,
  frameWidth: number,
  frameHeight: number,
): void => {
  if (!watermark) {
    return;
  }

  const inset = WATERMARK_INSET_PX * watermarkScale(frameWidth, frameHeight);
  context.drawImage(watermark, inset, inset);
};
