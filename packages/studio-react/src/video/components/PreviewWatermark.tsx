import { Box } from "@mantine/core";
import type { CSSProperties, ReactElement } from "react";

import {
  WATERMARK_INSET_PX,
  WATERMARK_REFERENCE_SHORT_SIDE,
  WATERMARK_URL,
  WATERMARK_WIDTH_PX,
} from "@mountaya/elements/video";

import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";

/**
 * previewWatermarkAnchorStyle pins the brand mark to the preview frame's top-left at
 * the FINAL video's positive inset (not the embed's negative pull): the recorder insets
 * the composited watermark by WATERMARK_INSET_PX at the reference short side, so the
 * preview matches by insetting the same fraction of the frame's short side. The inset is
 * expressed in `cqmin` (1% of the frame container's short side), so it tracks the aspect
 * with no JS measurement, resolving against the PreviewSurface frame's `containerType:
 * "size"`. zIndex 2 sits it above the map canvas, matching the final's watermark-last
 * paint order. Hoisted so the object is a stable reference across renders.
 */
const previewWatermarkAnchorStyle = {
  left: `calc(100cqmin * ${WATERMARK_INSET_PX} / ${WATERMARK_REFERENCE_SHORT_SIDE})`,
  pointerEvents: "none",
  position: "absolute",
  top: `calc(100cqmin * ${WATERMARK_INSET_PX} / ${WATERMARK_REFERENCE_SHORT_SIDE})`,
  zIndex: 2,
} satisfies CSSProperties;

/**
 * previewWatermarkImageStyle sizes the mark to the same fraction of the frame's short
 * side the recorder scales the composited watermark to (WATERMARK_WIDTH_PX at the
 * reference short side), again in `cqmin` so it scales with the frame at every aspect
 * with no JS. Sizing off the frame's short side (rather than the `watermarkScale` the
 * recorder floors at 0.5) avoids over-sizing the mark on a small preview frame. The
 * height follows the SVG's aspect; `display: block` drops the inline baseline gap.
 */
const previewWatermarkImageStyle = {
  display: "block",
  height: "auto",
  width: `calc(100cqmin * ${WATERMARK_WIDTH_PX} / ${WATERMARK_REFERENCE_SHORT_SIDE})`,
} satisfies CSSProperties;

/**
 * PreviewWatermark composites the brand mark onto the WYSIWYG preview's top-left so the
 * preview carries the same corner branding the recorder bakes into every exported frame.
 * It is a decorative overlay: a single brand SVG sized and inset off the frame's short
 * side through container-query units, matching the final video's positive inset and
 * proportional width without any measurement. Decorative, so it is hidden from assistive
 * tech and carries no locale; it holds no state and dispatches nothing.
 *
 * It answers null for a viewer holding `white-label`, the entitlement that removes the mark.
 * The gate lives HERE rather than at the one surface
 * that mounts this today, because the promise being kept is "a white-label export carries
 * no Mountaya mark" and a second mount that forgot to ask would break it silently. The
 * recorder is gated on the same seam in `studio.video.record`, so the preview and the file
 * cannot disagree about one recording.
 *
 * It is the MARK that goes. Tile attribution (MapTiler, OpenStreetMap, meteoblue) is a
 * licence obligation of the sources the map draws, the renderer composites it, and no
 * entitlement removes it. Nothing here touches `collectAttributions`.
 */
export const PreviewWatermark = (): ReactElement | null => {
  const whiteLabel = useStudioEntitlement("white-label");
  if (whiteLabel) {
    return null;
  }

  return (
    // mantine:exempt (see previewWatermarkAnchorStyle): a top-left anchor inset in
    // container-query units so the mark tracks the frame's short side, above the map canvas.
    <Box aria-hidden style={previewWatermarkAnchorStyle}>
      <img alt="" aria-hidden src={WATERMARK_URL} style={previewWatermarkImageStyle} />
    </Box>
  );
};
