import type { MapClient, MapPointerMove } from "@mountaya/elements/editor";
import type { EditTooltipTone } from "@mountaya/studio";

/**
 * The DOM half of the editing tooltip: the node, its placement, and its colours.
 *
 * What it SAYS lives in `@mountaya/studio`'s `edit/rules/editTooltip.ts`: pure functions that
 * map an authoring state onto a line. This file builds an element, measures it, writes it
 * once per animation frame and paints it in Mantine's palette variables, none of which a
 * Flutter or Swift port reuses. The caller passes the text in as a closure, so the controller
 * is text-shape agnostic and the two halves never need to know each other's vocabulary.
 */

/**
 * TOOLTIP_OFFSET_PX is the pixel gap between the cursor and the
 * cursor-following tooltip on both axes. The default placement is offset
 * down-and-right; the flip uses the same gap mirrored to the left so the
 * visual distance from the cursor stays constant whichever side the tooltip
 * lands on.
 */
const TOOLTIP_OFFSET_PX = 12;

/**
 * tooltipToneBackground maps a tone onto the background it paints.
 *
 * Mantine's palette variables are read directly because the tooltip is a hand-built DOM node
 * outside the React tree, so there is no component to take a `color` prop.
 *
 * Every one carries a FALLBACK, and that is the half that matters here: this package ships no
 * design system, so a consumer who never installed Mantine has none of these variables defined,
 * and an undefined custom property makes the declaration invalid rather than loud, so the
 * tooltip loses its background and nothing anywhere disagrees. The fallbacks are
 * Mantine's own values, so a consumer who DOES have it is unaffected and can still retheme
 * through the variable.
 */
const tooltipToneBackground: Record<EditTooltipTone, string> = {
  info: "var(--mantine-color-blue-6, #228be6)",
  limit: "var(--mantine-color-red-6, #fa5252)",
  warning: "var(--mantine-color-orange-6, #fd7e14)",
};

/**
 * AttachEditTooltipOptions wire the cursor-following tooltip onto the studio
 * root. `root` is the positioned ancestor the tooltip lives inside (the
 * studio's EDITOR_ROOT_ATTRIBUTE-marked element); `client` is the map seam the
 * tooltip subscribes to for pointer moves; `getText` is called per
 * animation frame to read the latest primary line (the caller's pure-text
 * function, such as `segmentEditTooltipContent(...).primary` or
 * `waypointEditTooltipText(...)`); `hintText` is the optional secondary line
 * (null = single-line tooltip); `getTone` is the optional per-frame colour
 * register, defaulting to the instructional `info` blue for the families whose
 * tooltip never changes register.
 */
interface AttachEditTooltipOptions {
  client: MapClient;
  getText: () => string;
  getTone?: (() => EditTooltipTone) | undefined;
  hintText: string | null;
  root: HTMLElement;
}

/**
 * EditTooltipController is the returned handle: `setHintText` refreshes the
 * secondary line (called when the i18n locale flips so the open tooltip
 * relabels without remounting), `detach` tears the tooltip down (removes the
 * node, releases the pointer subscriptions, and cancels any in-flight rAF).
 */
export interface EditTooltipController {
  detach: () => void;
  setHintText: (text: string | null) => void;
}

/**
 * attachEditTooltip mounts a cursor-following tooltip inside the studio root
 * and keeps it tracking the pointer through the map's pointer-move seam.
 * Every editing surface calls it; the difference is the `getText` closure the
 * caller passes, since the controller is text-shape agnostic. Mechanics:
 *
 * - The tooltip node is appended under `root` so a container pixel from the
 *   pointer-move seam maps straight onto its `left` / `top` (the map fills
 *   the root).
 * - Pointer moves are coalesced via `requestAnimationFrame` so a burst of
 *   moves becomes one DOM write per frame; the latest pixel + the latest
 *   primary string land together in `writeTooltip`.
 * - The flip-to-left rule fires when the default right-of-cursor offset
 *   plus the tooltip's measured width would exceed the studio root's width,
 *   so a long string near the right edge never causes horizontal scroll.
 * - The pointer leaving the canvas hides the tooltip; the next move
 *   re-seeds the position.
 *
 * Returns an EditTooltipController; the caller drives `setHintText` on
 * locale changes and calls `detach` on teardown.
 */
export const attachEditTooltip = (options: AttachEditTooltipOptions): EditTooltipController => {
  const { client, getText, getTone, hintText, root } = options;

  const tooltip = document.createElement("div");
  tooltip.dataset.editTooltip = "";
  tooltip.style.position = "absolute";
  tooltip.style.pointerEvents = "none";
  tooltip.style.zIndex = "3";
  tooltip.style.display = "none";
  // Fallbacks for the same reason the tone table carries them: without Mantine these resolve
  // to nothing, and a tooltip with no padding, no radius, no colour and no shadow is one a
  // reader cannot read. `--mantine-spacing-xxs` is not in Mantine's own scale (it is a step
  // applications add), so that one is undefined for most consumers who DO have Mantine.
  tooltip.style.padding = "var(--mantine-spacing-xxs, 0.25rem) var(--mantine-spacing-xs, 0.625rem)";
  tooltip.style.borderRadius = "var(--mantine-radius-sm, 0.25rem)";
  tooltip.style.background = tooltipToneBackground.info;
  tooltip.style.color = "var(--mantine-color-white, #fff)";
  tooltip.style.fontSize = "var(--mantine-font-size-xs, 0.75rem)";
  tooltip.style.boxShadow =
    "var(--mantine-shadow-sm, 0 1px 3px rgba(0, 0, 0, 0.05), 0 10px 15px -5px rgba(0, 0, 0, 0.05))";
  tooltip.style.whiteSpace = "nowrap";

  const primary = document.createElement("div");
  const hint = document.createElement("div");
  hint.dataset.editTooltipHint = "";
  hint.style.opacity = "0.85";
  if (hintText === null) {
    hint.style.display = "none";
  } else {
    hint.textContent = hintText;
  }

  tooltip.append(primary, hint);
  root.append(tooltip);

  let lastPoint: [number, number] | null = null;
  let frame: number | null = null;
  // The tone currently painted, so a frame that did not change register skips the
  // style write.
  let lastTone: EditTooltipTone = "info";
  // The primary text written last, and the tooltip's width measured with it. The text of a
  // segment, waypoint, zone or origin edit holds still between moves, so a frame writes it and
  // measures the node only when it changed, or when the hint did: a measurement after a write
  // forces a layout, once per frame for as long as the pointer moves.
  let lastText: string | null = null;
  let measuredWidth: number | null = null;

  const writeTooltip = (): void => {
    frame = null;
    if (!lastPoint) {
      return;
    }

    // The root's width is read ahead of every write of the frame, so the read finds the layout
    // the last frame left and forces none.
    const rootWidth = root.clientWidth;

    const text = getText();
    if (text !== lastText) {
      lastText = text;
      primary.textContent = text;
      measuredWidth = null;
    }

    const tone = getTone?.() ?? "info";
    if (tone !== lastTone) {
      lastTone = tone;
      tooltip.style.background = tooltipToneBackground[tone];
    }

    // Reveal the node before measuring so offsetWidth is non-zero, then flip
    // the placement when the default right-of-cursor offset plus the
    // tooltip's own width would push past the studio root and cause
    // horizontal scroll. The studio root, not the viewport, is the bound
    // that matters: the tooltip writes pixel offsets into its absolute
    // coord space and a panel sitting outside the root is not where the
    // tooltip ever lives.
    if (tooltip.style.display !== "block") {
      tooltip.style.display = "block";
    }
    measuredWidth ??= tooltip.offsetWidth;
    const flipLeft = lastPoint[0] + TOOLTIP_OFFSET_PX + measuredWidth > rootWidth;
    tooltip.style.transform = flipLeft
      ? `translate(calc(-100% - ${TOOLTIP_OFFSET_PX}px), ${TOOLTIP_OFFSET_PX}px)`
      : `translate(${TOOLTIP_OFFSET_PX}px, ${TOOLTIP_OFFSET_PX}px)`;
    tooltip.style.left = `${lastPoint[0]}px`;
    tooltip.style.top = `${lastPoint[1]}px`;
  };

  const detachPointer = client.onPointerMove((move: MapPointerMove) => {
    lastPoint = move.point;
    if (frame === null) {
      frame = requestAnimationFrame(writeTooltip);
    }
  });

  // Hide the tooltip the moment the pointer leaves the map canvas: the move
  // stream stops emitting, so without this the node would stay glued to
  // the last pixel even when the pointer is over a panel or has exited the
  // studio. Nulling lastPoint makes any racing animation-frame write a
  // no-op until a fresh move re-seeds the position.
  const detachPointerLeave = client.onPointerLeave(() => {
    tooltip.style.display = "none";
    lastPoint = null;
  });

  return {
    detach: () => {
      detachPointer();
      detachPointerLeave();
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
      tooltip.remove();
    },
    setHintText: (text: string | null) => {
      measuredWidth = null;
      if (text === null) {
        hint.style.display = "none";

        return;
      }

      hint.style.display = "";
      hint.textContent = text;
    },
  };
};
