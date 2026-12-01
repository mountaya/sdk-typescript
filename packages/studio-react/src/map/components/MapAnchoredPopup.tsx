import { Box, Paper } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";

/**
 * MAP_POPUP_Z_INDEX floats an anchored popup above the map canvas and the custom
 * controls; the pegman ghost already sits at 1000, so a popup sits just above it
 * to win over an in-flight drag ghost. Exported so a sibling surface that has to
 * stack against a popup reads the same value.
 */
export const MAP_POPUP_Z_INDEX = 1001;

/**
 * MAP_POPUP_MAX_HEIGHT is the worst-case rendered height an anchored popup is
 * placed against, which decides whether it fits ABOVE the anchor pixel or must
 * flip BELOW. A constant estimate keeps the placement decision pure (no
 * measurement round-trip + reflow per open); the safety margin under the value
 * covers the arrow + the viewport edge.
 */
const MAP_POPUP_MAX_HEIGHT = 400;

/**
 * MAP_POPUP_OFFSET is the gap between the popup edge and the anchor pixel: when
 * the popup sits above, the arrow points down; when it flips below, it points up.
 */
const MAP_POPUP_OFFSET = 8;

/**
 * MAP_POPUP_EDGE_MARGIN is the gap, in pixels, a popup keeps from the left and right edges of the
 * root it is positioned in, so a popup anchored near an edge is moved inside and never cut.
 */
const MAP_POPUP_EDGE_MARGIN = 8;

/**
 * MAP_POPUP_ARROW_INSET is the least distance, in pixels, between the arrow and a side of the
 * popup. An arrow that followed an anchor right up to the popup's edge would be drawn on its
 * rounded corner, and past it for an anchor at the very edge of the root.
 */
const MAP_POPUP_ARROW_INSET = 12;

/**
 * popupCenterX answers the pixel a popup of `width` is centred on, for an anchor at `anchorX`:
 * the anchor itself where the popup fits around it, and otherwise the nearest centre that keeps
 * the popup {@link MAP_POPUP_EDGE_MARGIN} inside the root.
 *
 * `rootWidth` is the width of the root the popup is positioned in, or null before it is
 * measured, when the left edge alone is held. A root narrower than the popup holds the left edge:
 * the start of a line is what a reader needs first.
 */
const popupCenterX = (anchorX: number, width: number, rootWidth: number | null): number => {
  const least = width / 2 + MAP_POPUP_EDGE_MARGIN;
  const most = rootWidth === null ? Number.POSITIVE_INFINITY : rootWidth - least;

  return Math.max(least, Math.min(anchorX, most));
};

/**
 * MAP_POPUP_DATA_ATTRIBUTE marks the popup root so the capture-phase
 * outside-pointerdown dismissal can tell "inside the popup" from anything else,
 * including the map canvas. Every anchored popup carries it, so one listener
 * shape serves them all.
 */
const MAP_POPUP_DATA_ATTRIBUTE = "data-map-popup";

/**
 * arrowAboveStyle / arrowBelowStyle draw the 8x8 rotated square at the popup's
 * edge centered on the anchor pixel: above, the bottom-edge square (bottom + right
 * borders) reads as a downward arrow; below, the top-edge square (top + left
 * borders) reads as an upward arrow. The two visible borders match the paper's
 * border so the arrow continues the surface; Mantine has no anchored-arrow prop.
 * Hoisted so the placement flip swaps references rather than rebuilding either.
 */
const arrowAboveStyle = {
  backgroundColor: "var(--mantine-color-body)",
  borderBottom: "1px solid var(--mantine-color-default-border)",
  borderRight: "1px solid var(--mantine-color-default-border)",
  bottom: -4,
  height: 8,
  left: "50%",
  position: "absolute",
  transform: "translateX(-50%) rotate(45deg)",
  width: 8,
} satisfies CSSProperties;
const arrowBelowStyle = {
  backgroundColor: "var(--mantine-color-body)",
  borderLeft: "1px solid var(--mantine-color-default-border)",
  borderTop: "1px solid var(--mantine-color-default-border)",
  height: 8,
  left: "50%",
  position: "absolute",
  top: -4,
  transform: "translateX(-50%) rotate(45deg)",
  width: 8,
} satisfies CSSProperties;

/**
 * MapAnchoredPopupProps drive one popup anchored at a projected map pixel.
 * `point` is the container pixel (the tool that opened the popup projected it from
 * the coordinate). `client` backs the camera-move dismissal: pass null before the
 * map mounts and the popup skips that one trigger. `onClose` is the single
 * dismiss path all three triggers (camera move, Escape, outside pointerdown) call;
 * it is the caller's job to route it through the bus. `width` is the popup's fixed
 * width, so a readout popup and a two-action prompt can each size themselves.
 */
interface MapAnchoredPopupProps {
  children: ReactNode;
  client: MapClient | null;
  onClose: () => void;
  point: [number, number];
  width: number;
}

/**
 * MapAnchoredPopup is the shell every popup anchored to a map pixel renders in (the
 * right-click readout menu and the segment handle prompt), so the two cannot drift in
 * placement, chrome, or dismissal behaviour.
 *
 * It owns four things and nothing else:
 * - the absolute anchoring at `point` inside the studio root, with the popup's
 *   bottom edge at the pixel (downward arrow) flipping to its top edge at the
 *   pixel (upward arrow) when the anchor sits too high for the worst-case height
 *   to fit above, and the popup moved sideways to stay inside the root when the
 *   anchor sits near its left or right edge;
 * - the arrow that follows that flip, and stays on the anchor when the popup moved;
 * - the dismissal trio: the next camera move (a pan or zoom dismisses it, the way
 *   a native context menu closes when the view shifts beneath it), Escape (bound
 *   at the window so the key lands even with focus on the map canvas, and stopped
 *   there so the editing keymap and a pick under the popup never read the press
 *   that dismisses it), and an outside pointerdown on the CAPTURE phase, so a click
 *   anywhere outside (the map canvas included) dismisses before that click does
 *   anything else;
 * - the popup z-index, above the pegman drag ghost.
 *
 * Everything inside is the caller's: this renders `children` verbatim into a
 * bordered, padding-free Paper.
 */
export const MapAnchoredPopup = ({
  children,
  client,
  onClose,
  point,
  width,
}: MapAnchoredPopupProps) => {
  // Close on the next camera move so a pan or zoom dismisses the popup. The
  // subscription re-arms whenever the popup opens at a new pixel.
  useEffect(() => {
    if (!client) {
      return;
    }

    return client.onViewportChange(() => {
      onClose();
    });
  }, [client, onClose]);

  // Escape is the popup's while it is open, and nothing else's. The listener sits on the
  // window's capture phase and stops the key there, so no other Escape binding of the page runs
  // for the same press: the editing keymap would discard the draft under the popup, and a pick
  // would end. Another open popup hears it too, since a listener of the same phase on the same
  // target still runs. The latest `onClose` is read through a ref, so the listener attaches once.
  const onCloseRef = useLatestRef(onClose);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }

      event.stopPropagation();
      onCloseRef.current();
    };

    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onCloseRef]);

  // An outside click closes the popup. The capture phase is what makes a click on
  // the map canvas dismiss it BEFORE that click reaches the map's own handlers; a
  // click inside the popup (an action, a copy) is left to run. Pairing the close
  // with the canvas this way is why no separate map-click subscription is needed.
  // The press is read along its composed path: inside a shadow root, the document
  // sees its target as the root's host.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const inside = event
        .composedPath()
        .some((node) => node instanceof Element && node.hasAttribute(MAP_POPUP_DATA_ATTRIBUTE));
      if (!inside) {
        onClose();
      }
    };

    document.addEventListener("pointerdown", onPointerDown, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [onClose]);

  // The placement flips the popup BELOW the anchor when the anchor sits too high in
  // the viewport for the worst-case popup height to fit above; otherwise it sits
  // ABOVE. The arrow follows: pointing down when above, up when below.
  const placement: "above" | "below" =
    point[1] < MAP_POPUP_MAX_HEIGHT + MAP_POPUP_OFFSET ? "below" : "above";

  // The width of the root the popup is positioned in, read after each commit: one property
  // read, and a width that did not change renders nothing again. Null before the first read,
  // and in a document that lays nothing out.
  const popupRef = useRef<HTMLDivElement>(null);
  const [rootWidth, setRootWidth] = useState<number | null>(null);
  const anchorX = point[0];
  // oxlint-disable-next-line react/exhaustive-deps -- the width is read after every render on purpose, and one that did not change renders nothing again.
  useLayoutEffect(() => {
    const measured = popupRef.current?.offsetParent?.clientWidth ?? 0;
    setRootWidth(measured > 0 ? measured : null);
  });

  // Where the popup is centred, and how far from its middle the arrow sits to stay on the
  // anchor, as far as the popup's own sides allow.
  const centerX = popupCenterX(anchorX, width, rootWidth);
  const arrowReach = Math.max(0, width / 2 - MAP_POPUP_ARROW_INSET);
  const arrowShift = Math.max(-arrowReach, Math.min(anchorX - centerX, arrowReach));

  // The popup anchors at the pixel inside the studio root; left/top track the
  // anchor and the transform follows the placement. Memoized so a re-render at the
  // same anchor hands Paper a stable style reference.
  const popupStyle = useMemo<CSSProperties>(
    () => ({
      left: centerX,
      position: "absolute",
      top: point[1],
      // When above: the popup's bottom edge sits at the anchor, minus the offset
      // (so the downward arrow does not overlap the cursor). When below: its top
      // edge sits at the anchor, plus the offset.
      transform:
        placement === "above"
          ? `translate(-50%, calc(-100% - ${MAP_POPUP_OFFSET}px))`
          : `translate(-50%, ${MAP_POPUP_OFFSET}px)`,
      width,
      zIndex: MAP_POPUP_Z_INDEX,
    }),
    [centerX, placement, point, width],
  );

  // The arrow sits on the anchor: at the popup's middle where the popup is centred on it, and
  // off the middle by as much as the popup was moved.
  const arrowStyle = useMemo<CSSProperties>(() => {
    const base = placement === "above" ? arrowAboveStyle : arrowBelowStyle;
    if (arrowShift === 0) {
      return base;
    }

    return {
      ...base,
      left: `calc(50% ${arrowShift < 0 ? "-" : "+"} ${Math.abs(arrowShift)}px)`,
    };
  }, [arrowShift, placement]);

  return (
    // mantine:exempt, see popupStyle: anchored against a projected map pixel
    // inside the studio root, flipping above/below so it always fits, at a fixed
    // width and the popup zIndex (above the pegman ghost at 1000).
    <Paper
      {...{ [MAP_POPUP_DATA_ATTRIBUTE]: true }}
      p={0}
      ref={popupRef}
      shadow="md"
      style={popupStyle}
      withBorder
    >
      {children}

      {/* mantine:exempt, see arrowAboveStyle / arrowBelowStyle: the 8x8 rotated
          square at the popup's edge reads as a downward arrow when the popup sits
          above and an upward arrow when it flips below; its two visible borders match
          the paper's withBorder so the arrow continues the surface. */}
      <Box style={arrowStyle} />
    </Paper>
  );
};
